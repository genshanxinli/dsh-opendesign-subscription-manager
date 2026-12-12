import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, MessageId, StreamChunk } from '@deepseek-ai/dsh-llm'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions } from '../src/config.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import { OpenDesignLlmAdapter } from '../src/adapter.ts'
import { discoverUnifiedModels } from '../src/protocols/discovery.ts'

function sseResponse(events: string[], status = 200, extraHeaders: Record<string, string> = {}): Response {
  const payload = events.join('\n\n') + '\n\n'
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload))
      controller.close()
    },
  })
  return new Response(stream, {
    status,
    headers: { 'content-type': 'text/event-stream', ...extraHeaders },
  })
}

async function collectChunks(iterable: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const out: StreamChunk[] = []
  for await (const chunk of iterable) out.push(chunk)
  return out
}

function baseRequest(model: string): GenerateOptions {
  return {
    provider: 'opendesign',
    model,
    sessionId: 'sess-proto' as GenerateOptions['sessionId'],
    system: 'Be concise.',
    messages: [
      {
        id: 'u1' as MessageId,
        role: 'user',
        content: [{ type: 'text', text: 'Ping' }],
        source: { kind: 'user' },
      },
    ],
  }
}

describe('Protocols, Failover & Unified Catalog', () => {
  it('merges and deduplicates models across multiple subscriptions into one opendesign list', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: [{ id: 'fallback-model', name: 'Fallback Model' }],
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
        { id: 's2', name: 'Sub 2', enabled: true, apiKeyRef: 'K2', weight: 100 },
      ],
    }

    const qm = new QuotaManager({ resolveSecret: async () => 'sk-x' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async ref => (ref === 'K1' ? 'sk-1' : 'sk-2'),
      quotaManager: qm,
      router,
      fetchImpl: async (_url, init) => {
        const auth = new Headers(init?.headers).get('authorization')
        if (auth === 'Bearer sk-1') {
          return Response.json({ data: [{ id: 'claude-sonnet-4-5' }, { id: 'deepseek-v4.1-flash' }] })
        }
        return Response.json({ data: [{ id: 'deepseek-v4.1-flash' }, { id: 'gpt-5' }] })
      },
    })

    const list = await adapter.listModels('opendesign')
    assert.deepEqual(
      list.map(m => `${m.provider}:${m.id}`),
      [
        'opendesign:claude-sonnet-4-5',
        'opendesign:deepseek-v4.1-flash',
        'opendesign:gpt-5',
        'opendesign:fallback-model',
      ],
    )
  })

  it('fails over immediately on 429 before first chunk and reports disjoint TokenUsage (openai-completions)', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: DEFAULT_OPENDESIGN_MODELS,
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
        { id: 's2', name: 'Sub 2', enabled: true, apiKeyRef: 'K2', weight: 100 },
      ],
    }

    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm, random: () => 0.01 })
    const calls: string[] = []

    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async ref => (ref === 'K1' ? 'sk-1' : 'sk-2'),
      quotaManager: qm,
      router,
      fetchImpl: async (_url, init) => {
        const auth = new Headers(init?.headers).get('authorization') ?? ''
        calls.push(auth)
        if (auth === 'Bearer sk-1') {
          return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
            status: 429,
            headers: { 'retry-after': '30' },
          })
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"Pong"}}]}',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1000,"completion_tokens":20,"total_tokens":1020,"prompt_tokens_details":{"cached_tokens":800}}}',
          'data: [DONE]',
        ])
      },
    })

    const chunks = await collectChunks(adapter.stream(baseRequest('deepseek-v4.1-flash')))
    assert.deepEqual(calls, ['Bearer sk-1', 'Bearer sk-2'])

    const text = chunks.filter(c => c.type === 'text-delta').map(c => c.text).join('')
    assert.equal(text, 'Pong')

    const usageChunk = chunks.find(c => c.type === 'usage')
    assert.ok(usageChunk && usageChunk.type === 'usage')
    // Disjoint contract: 1000 prompt_tokens - 800 cached_tokens = 200 uncached inputTokens
    assert.equal(usageChunk.usage.inputTokens, 200)
    assert.equal(usageChunk.usage.cacheReadTokens, 800)
    assert.equal(usageChunk.usage.outputTokens, 20)
    assert.equal(router.getStats('s2').cacheReadTokens, 800)
    assert.equal(router.getStats('s1').failures, 1)
  })

  it('supports anthropic-messages and openai-responses streaming protocols', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: DEFAULT_OPENDESIGN_MODELS,
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
      ],
    }

    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const hitEndpoints: string[] = []

    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-test',
      quotaManager: qm,
      router,
      fetchImpl: async (url) => {
        const u = String(url)
        hitEndpoints.push(u)
        if (u.endsWith('/messages')) {
          return sseResponse([
            'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":50,"cache_read_input_tokens":450,"cache_creation_input_tokens":100}}}',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Claude OK"}}',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}',
          ])
        }
        return sseResponse([
          'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"GPT OK"}',
          'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":300,"output_tokens":15,"input_tokens_details":{"cached_tokens":200}}}}',
        ])
      },
    })

    const claudeChunks = await collectChunks(adapter.stream(baseRequest('claude-sonnet-4-5')))
    const gptChunks = await collectChunks(adapter.stream(baseRequest('gpt-5')))

    assert.equal(hitEndpoints[0], 'https://amr-link.open-design.ai/v1/messages')
    assert.equal(hitEndpoints[1], 'https://amr-link.open-design.ai/v1/responses')

    assert.equal(claudeChunks.filter(c => c.type === 'text-delta').map(c => c.text).join(''), 'Claude OK')
    const claudeUsage = claudeChunks.find(c => c.type === 'usage')
    assert.ok(claudeUsage && claudeUsage.type === 'usage')
    assert.equal(claudeUsage.usage.inputTokens, 50)
    assert.equal(claudeUsage.usage.cacheReadTokens, 450)
    assert.equal(claudeUsage.usage.cacheWriteTokens, 100)

    assert.equal(gptChunks.filter(c => c.type === 'text-delta').map(c => c.text).join(''), 'GPT OK')
    const gptUsage = gptChunks.find(c => c.type === 'usage')
    assert.ok(gptUsage && gptUsage.type === 'usage')
    assert.equal(gptUsage.usage.inputTokens, 100)
    assert.equal(gptUsage.usage.cacheReadTokens, 200)
  })

  it('exposes reasoning efforts, metadata, and filters non-text models from OpenDesign /v1/models', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: [],
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
      ],
    }

    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: async () => Response.json({
        data: [
          {
            id: 'deepseek-v4.1-flash-eco',
            architecture: { input_modalities: ['text'], output_modalities: ['text'] },
            metadata: { context_limit: 1048000, output_budget: 128000 },
            enabled: true,
          },
          {
            id: 'magi-2',
            architecture: { input_modalities: ['text', 'image'], output_modalities: ['video'] },
            enabled: true,
          },
        ],
      }),
    })

    const list = await adapter.listModels('opendesign')
    assert.deepEqual(list.map(m => m.id), ['deepseek-v4.1-flash-eco'])
    assert.deepEqual(list[0]?.inputModalities, ['text', 'image'])

    const resolved = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash-eco')
    assert.equal(resolved.context?.contextWindow, 1048000)
    assert.equal(resolved.defaultMaxTokens, 128000)
    assert.deepEqual(resolved.inputModalities, ['text', 'image'])
    assert.deepEqual(
      resolved.reasoning?.efforts.map(e => e.id),
      ['off', 'low', 'medium', 'high', 'max'],
    )
    assert.equal(resolved.reasoning?.defaultEffort, 'max')
  })

  it('marks explicit text-only remote models as text-only and leaves unknown models undefined', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: [],
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
      ],
    }

    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: async () => Response.json({
        data: [
          {
            id: 'deepseek-v3',
            architecture: { input_modalities: ['text'], output_modalities: ['text'] },
            enabled: true,
          },
          {
            id: 'custom-unknown-model',
            enabled: true,
          },
        ],
      }),
    })

    const list = await adapter.listModels('opendesign')
    assert.deepEqual(list.find(m => m.id === 'deepseek-v3')?.inputModalities, ['text'])
    assert.equal(list.find(m => m.id === 'custom-unknown-model')?.inputModalities, undefined)

    const resolvedTextOnly = await adapter.resolveModel('opendesign', 'deepseek-v3')
    assert.deepEqual(resolvedTextOnly.inputModalities, ['text'])

    const resolvedUnknown = await adapter.resolveModel('opendesign', 'custom-unknown-model')
    assert.equal(resolvedUnknown.inputModalities, undefined)
  })

  it('detects image support from alternative remote metadata shapes', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: [],
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
      ],
    }

    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: async () => Response.json({
        data: [
          {
            id: 'custom-a',
            architecture: { modality: 'text+image->text' },
          },
          {
            id: 'custom-b',
            capabilities: { vision: true },
          },
          {
            id: 'custom-c',
            metadata: { supports_images: true },
          },
          {
            id: 'custom-d',
            architecture: { input_modalities: ['TEXT', 'IMAGE'] },
          },
        ],
      }),
    })

    const list = await adapter.listModels('opendesign')
    for (const id of ['custom-a', 'custom-b', 'custom-c', 'custom-d']) {
      assert.deepEqual(list.find(m => m.id === id)?.inputModalities, ['text', 'image'])
      const resolved = await adapter.resolveModel('opendesign', id)
      assert.deepEqual(resolved.inputModalities, ['text', 'image'])
    }
  })

  it('respects explicit user config supportsImages overrides over remote/heuristic detection', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: [],
      subscriptions: [
        {
          id: 's1',
          name: 'Sub 1',
          enabled: true,
          apiKeyRef: 'K1',
          weight: 100,
          models: [
            { id: 'deepseek-v4.1-flash-eco', supportsImages: false },
            { id: 'deepseek-v3', supportsImages: true },
          ],
        },
      ],
    }

    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: async () => Response.json({
        data: [
          {
            id: 'deepseek-v4.1-flash-eco',
            architecture: { input_modalities: ['text'], output_modalities: ['text'] },
          },
          {
            id: 'deepseek-v3',
            architecture: { input_modalities: ['text'], output_modalities: ['text'] },
          },
        ],
      }),
    })

    const list = await adapter.listModels('opendesign')
    assert.deepEqual(list.find(m => m.id === 'deepseek-v4.1-flash-eco')?.inputModalities, ['text'])
    assert.deepEqual(list.find(m => m.id === 'deepseek-v3')?.inputModalities, ['text', 'image'])

    const resolvedEco = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash-eco')
    assert.deepEqual(resolvedEco.inputModalities, ['text'])

    const resolvedV3 = await adapter.resolveModel('opendesign', 'deepseek-v3')
    assert.deepEqual(resolvedV3.inputModalities, ['text', 'image'])
  })

  it('encodes retained images as base64 multimodal blocks across anthropic-messages, openai-completions, and openai-responses', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: DEFAULT_OPENDESIGN_MODELS,
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
      ],
    }

    const imgBytes = Uint8Array.from([137, 80, 78, 71])
    const expectedBase64 = Buffer.from(imgBytes).toString('base64')
    const readIds: string[] = []
    const capturedBodies: Array<{ url: string; body: Record<string, unknown> }> = []

    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-img',
      quotaManager: qm,
      router,
      getAttachments: () => ({
        readImageRequest: async (ref) => {
          readIds.push(ref.attachmentId)
          return {
            data: imgBytes,
            mediaType: 'image/png',
            width: 800,
            height: 600,
            bytes: imgBytes.byteLength,
          }
        },
        imageHostPath: (ref) => `/host/attachments/${ref.attachmentId}`,
      }),
      mapHostPath: hostPath => hostPath.replace('/host/', '/sandbox/'),
      fetchImpl: async (url, init) => {
        const u = String(url)
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        capturedBodies.push({ url: u, body })
        if (u.endsWith('/messages')) {
          return sseResponse([
            'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":10}}}',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"OK"}}',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}',
          ])
        }
        if (u.endsWith('/responses')) {
          return sseResponse([
            'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"OK"}',
            'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":10,"output_tokens":2}}}',
          ])
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"OK"}}]}',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":2,"total_tokens":12}}',
          'data: [DONE]',
        ])
      },
    })

    const imgAttachment1 = {
      attachmentId: 'sha256:11111111aaaa',
      mediaType: 'image/png',
      width: 1024,
      height: 768,
      bytes: 2048,
      name: 'shot.png',
    } as never
    const imgAttachment2 = {
      attachmentId: 'sha256:22222222bbbb',
      mediaType: 'image/png',
      width: 640,
      height: 480,
      bytes: 1024,
      name: 'tool.png',
    } as never
    const offloadedAttachment = {
      attachmentId: 'sha256:33333333cccc',
      mediaType: 'image/png',
      width: 500,
      height: 400,
      bytes: 512,
      name: 'old.png',
    } as never

    const makeImageMessages = (): GenerateOptions['messages'] => [
      {
        id: 'u1' as MessageId,
        role: 'user',
        content: [
          { type: 'text', text: 'Look at this' },
          { type: 'image', attachment: imgAttachment1 },
          { type: 'image', attachment: offloadedAttachment, offloaded: true },
        ],
        source: { kind: 'user' },
      },
      {
        id: 'a1' as MessageId,
        role: 'assistant',
        content: [{ type: 'tool-call', id: 'call_1' as never, name: 'read_image', arguments: '{}' }],
        source: { kind: 'model', provider: 'opendesign', model: 'm' },
      },
      {
        id: 't1' as MessageId,
        role: 'tool',
        toolCallId: 'call_1' as never,
        content: [
          { type: 'text', text: 'Loaded image' },
          { type: 'image', attachment: imgAttachment2 },
        ],
        source: { kind: 'tool', callId: 'call_1' as never },
      },
    ]

    await collectChunks(adapter.stream({
      provider: 'opendesign',
      model: 'claude-sonnet-4-5',
      messages: makeImageMessages(),
    }))
    await collectChunks(adapter.stream({
      provider: 'opendesign',
      model: 'deepseek-v4.1-flash',
      messages: makeImageMessages(),
    }))
    await collectChunks(adapter.stream({
      provider: 'opendesign',
      model: 'gpt-5',
      messages: makeImageMessages(),
    }))

    // Offloaded image must never be read via readImageRequest
    assert.equal(readIds.includes('sha256:33333333cccc'), false)

    // 1. Anthropic Messages
    const anthropicMessages = capturedBodies[0]!.body.messages as Array<{ role: string; content: Array<Record<string, unknown>> }>
    const anthropicUser = anthropicMessages[0]!
    assert.equal(anthropicUser.role, 'user')
    assert.equal(anthropicUser.content[0]!.text, 'Look at this')
    assert.ok(String(anthropicUser.content[1]!.text).includes('/sandbox/attachments/sha256:11111111aaaa'))
    assert.deepEqual(anthropicUser.content[2], {
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: expectedBase64 },
    })
    assert.ok(String(anthropicUser.content[3]!.text).includes('image omitted to fit request image limits'))

    const anthropicToolResult = anthropicMessages[2]!.content[0] as { type: string; content: Array<Record<string, unknown>> }
    assert.equal(anthropicToolResult.type, 'tool_result')
    assert.deepEqual(anthropicToolResult.content[2], {
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: expectedBase64 },
    })

    // 2. OpenAI Chat Completions
    const chatMessages = capturedBodies[1]!.body.messages as Array<{ role: string; content: unknown }>
    const chatUser = chatMessages[0]!.content as Array<Record<string, unknown>>
    assert.deepEqual(chatUser[2], {
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${expectedBase64}` },
    })
    assert.equal(chatMessages[2]!.role, 'tool')
    assert.equal(typeof chatMessages[2]!.content, 'string')
    assert.equal(chatMessages[3]!.role, 'user')
    const chatFollowup = chatMessages[3]!.content as Array<Record<string, unknown>>
    assert.deepEqual(chatFollowup[1], {
      type: 'image_url',
      image_url: { url: `data:image/png;base64,${expectedBase64}` },
    })

    // 3. OpenAI Responses
    const responsesInput = capturedBodies[2]!.body.input as Array<Record<string, unknown>>
    const respUser = responsesInput[0]!.content as Array<Record<string, unknown>>
    assert.deepEqual(respUser[2], {
      type: 'input_image',
      image_url: `data:image/png;base64,${expectedBase64}`,
    })
    const respToolOut = responsesInput[2] as { type: string; output: Array<Record<string, unknown>> }
    assert.equal(respToolOut.type, 'function_call_output')
    assert.deepEqual(respToolOut.output[2], {
      type: 'input_image',
      image_url: `data:image/png;base64,${expectedBase64}`,
    })
  })

  it('degrades gracefully when attachments service is unavailable or readImageRequest fails', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: DEFAULT_OPENDESIGN_MODELS,
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
      ],
    }

    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    let sentBody: Record<string, unknown> | undefined

    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-img',
      quotaManager: qm,
      router,
      getAttachments: () => ({
        readImageRequest: async () => {
          throw new Error('ATTACHMENT_NOT_FOUND')
        },
      }),
      fetchImpl: async (_url, init) => {
        sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        return sseResponse([
          'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":5}}}',
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Fallback OK"}}',
          'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}',
        ])
      },
    })

    const chunks = await collectChunks(adapter.stream({
      provider: 'opendesign',
      model: 'claude-sonnet-4-5',
      messages: [
        {
          id: 'u1' as MessageId,
          role: 'user',
          content: [
            {
              type: 'image',
              attachment: {
                attachmentId: 'sha256:missing',
                mediaType: 'image/png',
                width: 100,
                height: 100,
                bytes: 100,
              } as never,
            },
          ],
          source: { kind: 'user' },
        },
      ],
    }))

    assert.equal(chunks.filter(c => c.type === 'text-delta').map(c => c.text).join(''), 'Fallback OK')
    const msgs = sentBody?.messages as Array<{ content: Array<{ type: string; text?: string }> }>
    assert.equal(msgs[0]!.content[0]!.type, 'text')
    assert.equal(msgs[0]!.content[0]!.text, '[image unavailable: sha256:missing]')
  })

  it('retries transient acp-proxy 503 circuit-open / upstream-reset on single subscription after probe delay', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: DEFAULT_OPENDESIGN_MODELS,
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
      ],
    }

    let fakeNow = 100_000
    const qm = new QuotaManager({ resolveSecret: async () => undefined, now: () => fakeNow })
    const router = new SubscriptionRouter({ quotaManager: qm, now: () => fakeNow })
    const sleepCalls: number[] = []
    let fetchCount = 0

    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      now: () => fakeNow,
      sleepImpl: async (ms) => {
        sleepCalls.push(ms)
        fakeNow += ms
      },
      fetchImpl: async () => {
        fetchCount += 1
        if (fetchCount === 1) {
          return new Response(
            JSON.stringify({
              error: {
                message: 'acp-proxy failure: upstream-reset <private-host> (circuit open, next probe +1s)',
              },
            }),
            { status: 503 },
          )
        }
        return sseResponse([
          'data: {"choices":[{"delta":{"content":"Recovered"}}]}',
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}',
          'data: [DONE]',
        ])
      },
    })

    const chunks = await collectChunks(adapter.stream(baseRequest('deepseek-v4.1-flash')))
    assert.equal(fetchCount, 2)
    assert.deepEqual(sleepCalls, [1200])
    assert.equal(chunks.filter(c => c.type === 'text-delta').map(c => c.text).join(''), 'Recovered')
    assert.equal(router.getStats('s1').cooldownUntil, 0)
    assert.equal(router.getStats('s1').consecutiveFailures, 0)
  })

  it('retries across all subscriptions when all hit transient 503 circuit-open, and stops after maxTransientRetries', async () => {
    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: DEFAULT_OPENDESIGN_MODELS,
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
        { id: 's2', name: 'Sub 2', enabled: true, apiKeyRef: 'K2', weight: 100 },
      ],
    }

    let fakeNow = 200_000
    const qm = new QuotaManager({ resolveSecret: async () => undefined, now: () => fakeNow })
    const router = new SubscriptionRouter({ quotaManager: qm, now: () => fakeNow, random: () => 0.01 })
    const sleepCalls: number[] = []
    let fetchCount = 0

    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async ref => (ref === 'K1' ? 'sk-1' : 'sk-2'),
      quotaManager: qm,
      router,
      maxTransientRetries: 1,
      now: () => fakeNow,
      sleepImpl: async (ms) => {
        sleepCalls.push(ms)
        fakeNow += ms
      },
      fetchImpl: async () => {
        fetchCount += 1
        return new Response(
          JSON.stringify({
            error: {
              message: 'acp-proxy failure: upstream-reset <private-host> (circuit open, next probe +1s)',
            },
          }),
          { status: 503 },
        )
      },
    })

    await assert.rejects(
      async () => collectChunks(adapter.stream(baseRequest('deepseek-v4.1-flash'))),
      /503: acp-proxy failure: upstream-reset/,
    )
    // Round 1 (s1 + s2) -> sleep 1200ms -> Round 2 (s1 + s2) -> throw
    assert.equal(fetchCount, 4)
    assert.deepEqual(sleepCalls, [1200])
  })

  it('preserves remote contextWindow/maxTokens over defaultModels, parses expanded metadata, and prioritizes sub.models', async () => {
    const legacyDefaults = DEFAULT_OPENDESIGN_MODELS.map(m => (
      m.id === 'deepseek-v4.1-flash'
        ? { ...m, contextWindow: 131072, maxTokens: 16384 }
        : { ...m }
    ))

    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: legacyDefaults,
      subscriptions: [
        {
          id: 's1',
          name: 'Sub 1',
          enabled: true,
          apiKeyRef: 'K1',
          weight: 100,
          models: [
            { id: 'gpt-5', contextWindow: 400000, maxTokens: 64000 },
          ],
        },
      ],
    }

    const hitEndpoints: string[] = []
    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: async (url) => {
        const u = String(url)
        hitEndpoints.push(u)
        if (u.endsWith('/models')) {
          return Response.json({
            data: [
              {
                id: 'deepseek-v4.1-flash',
                metadata: { context_limit: 1048000, output_budget: 128000 },
              },
              {
                id: 'claude-sonnet-4-5',
                context_window: '1000000',
                max_output_tokens: '64000',
              },
              {
                id: 'gateway-model',
                context_length: 256000,
                metadata: { context_budget: 65536 },
                top_provider: { max_completion_tokens: '32768' },
              },
              {
                id: 'gpt-5',
                context_window: 200000,
                max_output_tokens: 16384,
              },
            ],
          })
        }
        if (u.endsWith('/messages')) {
          return sseResponse([
            'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":10}}}',
            'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
            'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Anthropic OK"}}',
            'event: content_block_stop\ndata: {"type":"content_block_stop","index":0}',
            'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":2}}',
          ])
        }
        return sseResponse([
          'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Responses OK"}',
          'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":10,"output_tokens":2}}}',
        ])
      },
    })

    const list = await adapter.listModels('opendesign')
    assert.deepEqual(
      list.map(m => m.id),
      // Remote catalog ids first (discovery merge order), then built-in defaults still
      // missing from it: eco carries fallback pricing but no remote declaration here.
      ['deepseek-v4.1-flash', 'claude-sonnet-4-5', 'gateway-model', 'gpt-5', 'deepseek-v4.1-flash-eco'],
    )

    // Remote 1M metadata is NOT overwritten by legacy defaultModels (131072 / 16384)
    const flash = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash')
    assert.equal(flash.context?.contextWindow, 1048000)
    assert.equal(flash.defaultMaxTokens, 128000)

    // String context_window & max_output_tokens parsed, and defaultModels still fills missing protocol
    const claude = await adapter.resolveModel('opendesign', 'claude-sonnet-4-5')
    assert.equal(claude.context?.contextWindow, 1000000)
    assert.equal(claude.defaultMaxTokens, 64000)

    // context_length takes precedence over smaller metadata.context_budget, and top_provider.max_completion_tokens works
    const gateway = await adapter.resolveModel('opendesign', 'gateway-model')
    assert.equal(gateway.context?.contextWindow, 256000)
    assert.equal(gateway.defaultMaxTokens, 32768)

    // sub.models explicit override wins over both remote and defaultModels, while defaultModels fills missing protocol
    const gpt5 = await adapter.resolveModel('opendesign', 'gpt-5')
    assert.equal(gpt5.context?.contextWindow, 400000)
    assert.equal(gpt5.defaultMaxTokens, 64000)

    await collectChunks(adapter.stream(baseRequest('claude-sonnet-4-5')))
    await collectChunks(adapter.stream(baseRequest('gpt-5')))
    assert.ok(hitEndpoints.includes('https://amr-link.open-design.ai/v1/messages'))
    assert.ok(hitEndpoints.includes('https://amr-link.open-design.ai/v1/responses'))

    const discovered = await discoverUnifiedModels(
      options,
      async () => 'sk-1',
      async () => Response.json({
        data: [
          { id: 'deepseek-v4.1-flash', metadata: { context_limit: 1048000, output_budget: 128000 } },
          { id: 'claude-sonnet-4-5', context_window: '1000000' },
          { id: 'gpt-5', context_window: 200000, max_output_tokens: 16384 },
        ],
      }),
    )
    assert.equal(discovered.metadataById.get('deepseek-v4.1-flash')?.contextWindow, 1048000)
    assert.equal(discovered.metadataById.get('claude-sonnet-4-5')?.protocol, 'anthropic-messages')
    assert.equal(discovered.metadataById.get('claude-sonnet-4-5')?.contextWindow, 1000000)
    assert.equal(discovered.metadataById.get('claude-sonnet-4-5')?.maxTokens, 16384)
    assert.equal(discovered.metadataById.get('gpt-5')?.protocol, 'openai-responses')
    assert.equal(discovered.metadataById.get('gpt-5')?.contextWindow, 400000)
    assert.equal(discovered.metadataById.get('gpt-5')?.maxTokens, 64000)
  })

  it('fills missing maxTokens from defaultModels when remote omits maxTokens and emits onModelsUpdated when contextWindow changes', async () => {
    let remotePhase: 'initial' | 'updated' = 'initial'
    let updateEvents = 0

    const options: PluginOptions = {
      providerName: 'OpenDesign',
      defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
      defaultProtocol: 'openai-completions',
      quotaApiBaseUrl: 'https://amr-api.open-design.ai',
      cacheTtlMs: 300_000,
      cooldownBaseMs: 60_000,
      cooldownMaxMs: 900_000,
      quotaPollIntervalMs: 120_000,
      defaultModels: DEFAULT_OPENDESIGN_MODELS,
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
      ],
    }

    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      onModelsUpdated: () => { updateEvents += 1 },
      fetchImpl: async () => Response.json({
        data: [
          {
            id: 'deepseek-v4.1-flash',
            context_window: remotePhase === 'initial' ? 131072 : 1048000,
          },
        ],
      }),
    })

    await adapter.listModels('opendesign')
    const initialFlash = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash')
    assert.equal(initialFlash.context?.contextWindow, 131072)
    assert.equal(initialFlash.defaultMaxTokens, 128000)
    assert.equal(updateEvents, 0)

    remotePhase = 'updated'
    await adapter.refreshModels()
    const updatedFlash = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash')
    assert.equal(updatedFlash.context?.contextWindow, 1048000)
    assert.equal(updateEvents, 1)
  })
})
