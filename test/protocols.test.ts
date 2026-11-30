import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, MessageId, StreamChunk } from '@deepseek-ai/dsh-llm'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions } from '../src/config.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import { OpenDesignLlmAdapter } from '../src/adapter.ts'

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

    const resolved = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash-eco')
    assert.equal(resolved.context?.contextWindow, 1048000)
    assert.equal(resolved.defaultMaxTokens, 128000)
    assert.deepEqual(resolved.inputModalities, ['text'])
    assert.deepEqual(
      resolved.reasoning?.efforts.map(e => e.id),
      ['off', 'low', 'medium', 'high', 'max'],
    )
    assert.equal(resolved.reasoning?.defaultEffort, 'high')
  })
})
