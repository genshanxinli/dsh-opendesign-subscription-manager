import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import { LlmRuntime, type GenerateOptions, type MessageId, type StreamChunk, type ToolSchema } from '@deepseek-ai/dsh-llm'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions } from '../src/config.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import { OpenDesignLlmAdapter, normalizeModelId } from '../src/adapter.ts'
import {
  buildPromptCacheKey,
  canonicalizeJson,
  isPromptCacheKeyRejection,
  isPromptCacheKeyUnsupported,
  resetPromptCacheKeySupportCache,
  streamOpenAiCompletions,
  type ProtocolCallContext,
} from '../src/protocols/openai-completions.ts'

function sseResponse(events: string[]): Response {
  const payload = events.join('\n\n') + '\n\n'
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload))
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  })
}

const OK_EVENTS = [
  'data: {"choices":[{"delta":{"content":"Pong"}}]}',
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":5,"total_tokens":105}}',
  'data: [DONE]',
]

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

async function collectChunks(iterable: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const out: StreamChunk[] = []
  for await (const chunk of iterable) out.push(chunk)
  return out
}

function baseRequest(model: string, extra: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: 'opendesign',
    model,
    sessionId: 'sess-cache' as GenerateOptions['sessionId'],
    system: 'Be concise.',
    messages: [
      {
        id: 'u1' as MessageId,
        role: 'user',
        content: [{ type: 'text', text: 'Ping' }],
        source: { kind: 'user' },
      },
    ],
    ...extra,
  }
}

interface CapturedRequests {
  readonly bodies: string[]
  readonly fetchImpl: typeof fetch
}

function capturingFetch(
  handler: (body: Record<string, unknown>, call: number) => Response,
): CapturedRequests {
  const bodies: string[] = []
  const fetchImpl = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const raw = typeof init?.body === 'string' ? init.body : ''
    bodies.push(raw)
    return handler(JSON.parse(raw) as Record<string, unknown>, bodies.length)
  }) as typeof fetch
  return { bodies, fetchImpl }
}

function protocolContext(
  fetchImpl: typeof fetch,
  overrides: Partial<ProtocolCallContext> = {},
): ProtocolCallContext {
  return {
    baseUrl: 'https://unit-test.open-design.ai/v1',
    apiKey: 'sk-test',
    model: 'deepseek-v4.1-flash',
    options: baseRequest('deepseek-v4.1-flash'),
    fetchImpl,
    ...overrides,
  }
}

function toolAlpha(reversed: boolean): ToolSchema {
  return {
    name: 'alpha',
    description: 'Alpha tool',
    parameters: reversed
      ? {
          required: ['a', 'b'],
          properties: {
            b: { description: 'b field', type: 'string' },
            a: { type: 'number' },
          },
          type: 'object',
        }
      : {
          type: 'object',
          properties: {
            a: { type: 'number' },
            b: { type: 'string', description: 'b field' },
          },
          required: ['a', 'b'],
        },
  }
}

function toolZulu(reversed: boolean): ToolSchema {
  return {
    name: 'zulu',
    description: 'Zulu tool',
    parameters: reversed
      ? {
          properties: {
            nested: { properties: { q: { type: 'number' }, p: { type: 'string' } }, type: 'object' },
            kind: { enum: ['k', 'j'], type: 'string' },
          },
          type: 'object',
        }
      : {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['k', 'j'] },
            nested: { type: 'object', properties: { p: { type: 'string' }, q: { type: 'number' } } },
          },
        },
  }
}

describe('openai-completions deterministic cache shaping', () => {
  it('emits byte-identical request bodies for shuffled tool order and shuffled schema keys', async () => {
    resetPromptCacheKeySupportCache()

    const canonicalBody = async (tools: ToolSchema[]): Promise<string> => {
      const captured = capturingFetch(() => sseResponse(OK_EVENTS))
      const options = baseRequest('deepseek-v4.1-flash', { tools })
      await collectChunks(streamOpenAiCompletions(protocolContext(captured.fetchImpl, { options })))
      assert.equal(captured.bodies.length, 1)
      return captured.bodies[0]!
    }

    const first = await canonicalBody([toolAlpha(false), toolZulu(false)])
    const second = await canonicalBody([toolZulu(true), toolAlpha(true)])

    assert.equal(first, second, 'tool order and key order must not change the serialized body')

    const parsed = JSON.parse(first) as { tools: Array<{ function: { name: string; parameters: unknown } }> }
    assert.deepEqual(parsed.tools.map(t => t.function.name), ['alpha', 'zulu'])
    assert.deepEqual(Object.keys(parsed.tools[0]!.function.parameters as object), ['properties', 'required', 'type'])
  })

  it('does not mutate caller-owned tool arrays or schema objects', async () => {
    resetPromptCacheKeySupportCache()
    const tools = [toolZulu(false), toolAlpha(false)]
    const before = JSON.stringify(tools)
    const captured = capturingFetch(() => sseResponse(OK_EVENTS))
    const options = baseRequest('deepseek-v4.1-flash', { tools })

    await collectChunks(streamOpenAiCompletions(protocolContext(captured.fetchImpl, { options })))

    assert.equal(JSON.stringify(tools), before)
    assert.deepEqual(tools.map(t => t.name), ['zulu', 'alpha'])
  })

  it('canonicalizeJson sorts keys recursively while preserving array order', () => {
    const canonical = canonicalizeJson({
      z: 1,
      a: { y: [3, 1, 2], b: { d: 4, c: 5 } },
    }) as Record<string, unknown>
    assert.deepEqual(Object.keys(canonical), ['a', 'z'])
    assert.deepEqual(Object.keys(canonical.a as object), ['b', 'y'])
    assert.deepEqual((canonical.a as { y: number[] }).y, [3, 1, 2])
    assert.deepEqual(Object.keys((canonical.a as { b: object }).b), ['c', 'd'])
  })

  it('canonicalizeJson survives a cyclic schema instead of overflowing the stack', () => {
    const node: Record<string, unknown> = { type: 'object', b: 2, a: 1 }
    node.self = node
    const canonical = canonicalizeJson(node) as Record<string, unknown>
    assert.deepEqual(Object.keys(canonical), ['a', 'b', 'self', 'type'])
    // The cycle is cut, so the node is still usable as a request payload.
    assert.equal(JSON.stringify(canonical).includes('"type":"object"'), true)

    const arr: unknown[] = [{ z: 1, a: 2 }]
    arr.push(arr)
    const canonicalArr = canonicalizeJson(arr) as unknown[]
    assert.deepEqual(Object.keys(canonicalArr[0] as object), ['a', 'z'])
    assert.equal(canonicalArr[1], '[circular]', 'a cyclic array element is replaced by a marker')

    // A shared (non-cyclic) sub-object is still canonicalized on every branch.
    const shared = { z: 1, a: 2 }
    const dag = canonicalizeJson({ left: shared, right: shared }) as Record<string, Record<string, unknown>>
    assert.deepEqual(Object.keys(dag.left!), ['a', 'z'])
    assert.deepEqual(Object.keys(dag.right!), ['a', 'z'])
  })
})

describe('openai-completions prompt_cache_key injection & 400 downgrade', () => {
  it('derives a main-turn key from sessionId and a separate sidecar key from purpose', () => {
    assert.equal(buildPromptCacheKey('sess-1'), 'dsh:sess-1')
    assert.equal(buildPromptCacheKey('sess-1', 'session-title'), 'dsh:sess-1:session-title')
    assert.equal(buildPromptCacheKey(undefined), undefined)
    assert.equal(buildPromptCacheKey('   '), undefined)
    assert.notEqual(buildPromptCacheKey('sess-1'), buildPromptCacheKey('sess-1', 'session-title'))
  })

  it('injects prompt_cache_key for session requests and omits it without a session', async () => {
    resetPromptCacheKeySupportCache()

    const withSession = capturingFetch(() => sseResponse(OK_EVENTS))
    await collectChunks(streamOpenAiCompletions(protocolContext(withSession.fetchImpl)))
    const body = JSON.parse(withSession.bodies[0]!) as Record<string, unknown>
    assert.equal(body.prompt_cache_key, 'dsh:sess-cache')

    const sidecar = capturingFetch(() => sseResponse(OK_EVENTS))
    await collectChunks(streamOpenAiCompletions(protocolContext(sidecar.fetchImpl, {
      options: baseRequest('deepseek-v4.1-flash', { purpose: 'session-title' }),
    })))
    assert.equal((JSON.parse(sidecar.bodies[0]!) as Record<string, unknown>).prompt_cache_key, 'dsh:sess-cache:session-title')

    const anonymous = capturingFetch(() => sseResponse(OK_EVENTS))
    await collectChunks(streamOpenAiCompletions(protocolContext(anonymous.fetchImpl, {
      options: baseRequest('deepseek-v4.1-flash', { sessionId: undefined }),
    })))
    const anonBody = JSON.parse(anonymous.bodies[0]!) as Record<string, unknown>
    assert.equal(anonBody.prompt_cache_key, undefined)
    assert.equal('prompt_cache_key' in anonBody, false)
  })

  it('strips prompt_cache_key and retries once on an unsupported-field 400, remembering the endpoint', async () => {
    resetPromptCacheKeySupportCache()
    const baseUrl = 'https://cache-key-reject.open-design.ai/v1'

    const captured = capturingFetch((body, call) => {
      if (body.prompt_cache_key !== undefined) {
        return jsonResponse(
          { error: { message: 'Unrecognized request argument supplied: prompt_cache_key' } },
          400,
        )
      }
      assert.equal(call, 2)
      return sseResponse(OK_EVENTS)
    })

    const chunks = await collectChunks(streamOpenAiCompletions(protocolContext(captured.fetchImpl, { baseUrl })))
    assert.equal(captured.bodies.length, 2)
    assert.equal((JSON.parse(captured.bodies[0]!) as Record<string, unknown>).prompt_cache_key, 'dsh:sess-cache')
    assert.equal('prompt_cache_key' in JSON.parse(captured.bodies[1]!) as Record<string, unknown>, false)
    assert.equal(chunks.filter(c => c.type === 'text-delta').map(c => c.text).join(''), 'Pong')
    assert.equal(isPromptCacheKeyUnsupported(baseUrl), true)

    // Second request to the same endpoint must not re-send the field at all.
    const followUp = capturingFetch(() => sseResponse(OK_EVENTS))
    await collectChunks(streamOpenAiCompletions(protocolContext(followUp.fetchImpl, { baseUrl })))
    assert.equal(followUp.bodies.length, 1)
    assert.equal('prompt_cache_key' in JSON.parse(followUp.bodies[0]!) as Record<string, unknown>, false)
  })

  it('does not downgrade unrelated 400 errors', async () => {
    resetPromptCacheKeySupportCache()
    const baseUrl = 'https://cache-key-other-400.open-design.ai/v1'
    const captured = capturingFetch(() => jsonResponse({ error: { message: 'Invalid model name' } }, 400))

    await assert.rejects(
      collectChunks(streamOpenAiCompletions(protocolContext(captured.fetchImpl, { baseUrl }))),
      /Invalid model name/,
    )
    assert.equal(captured.bodies.length, 1)
    assert.equal(isPromptCacheKeyUnsupported(baseUrl), false)
  })

  it('never blacklists the endpoint for a bad prompt_cache_key VALUE', async () => {
    resetPromptCacheKeySupportCache()
    // "Invalid ... expected string" blames the value, not the field. Treating it as
    // "unsupported" would permanently disable the cache key for the whole process.
    const rejections = [
      "Invalid 'prompt_cache_key': expected string, got number",
      'prompt_cache_key must be at most 64 characters long',
      'unexpected value for prompt_cache_key: too long',
    ]
    for (const message of rejections) {
      const baseUrl = `https://cache-key-bad-value-${rejections.indexOf(message)}.open-design.ai/v1`
      const captured = capturingFetch(() => jsonResponse({ error: { message } }, 400))

      await assert.rejects(
        collectChunks(streamOpenAiCompletions(protocolContext(captured.fetchImpl, { baseUrl }))),
        (err: Error) => err.message.includes('prompt_cache_key'),
      )
      assert.equal(captured.bodies.length, 1, `must not retry for: ${message}`)
      assert.equal(isPromptCacheKeyUnsupported(baseUrl), false, `must not blacklist for: ${message}`)
    }
  })

  it('still downgrades every "unknown field" phrasing', () => {
    for (const message of [
      'Unrecognized request argument supplied: prompt_cache_key',
      'unsupported parameter: prompt_cache_key',
      'prompt_cache_key is not supported by this model',
      'unknown field prompt_cache_key',
      'extra field prompt_cache_key',
      'unexpected field prompt_cache_key',
      'prompt_cache_key is not permitted here',
      'prompt_cache_key is not allowed by this gateway',
    ]) {
      assert.equal(isPromptCacheKeyRejection(400, message), true, message)
    }
    // Value-shaped complaints stay un-downgraded even though they name the field.
    for (const message of [
      "Invalid 'prompt_cache_key': expected string",
      'prompt_cache_key must be <= 64 characters',
      'unexpected value for prompt_cache_key',
      'invalid prompt_cache_key format',
    ]) {
      assert.equal(isPromptCacheKeyRejection(400, message), false, message)
    }
  })
})

describe('openai-completions DeepSeek native cache usage fallback', () => {
  it('falls back to prompt_cache_hit_tokens / prompt_cache_miss_tokens when cached_tokens is absent', async () => {
    resetPromptCacheKeySupportCache()
    const captured = capturingFetch(() => sseResponse([
      'data: {"choices":[{"delta":{"content":"Pong"}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1020,"completion_tokens":20,"total_tokens":1040,"prompt_cache_hit_tokens":800,"prompt_cache_miss_tokens":220}}',
      'data: [DONE]',
    ]))

    const chunks = await collectChunks(streamOpenAiCompletions(protocolContext(captured.fetchImpl)))
    const usageChunk = chunks.find(c => c.type === 'usage')
    assert.ok(usageChunk && usageChunk.type === 'usage')
    assert.equal(usageChunk.usage.cacheReadTokens, 800)
    assert.equal(usageChunk.usage.inputTokens, 220)
    assert.equal(usageChunk.usage.outputTokens, 20)
    assert.equal(usageChunk.usage.totalTokens, 1040)
  })

  it('prefers prompt_tokens_details.cached_tokens when both shapes are present', async () => {
    resetPromptCacheKeySupportCache()
    const captured = capturingFetch(() => sseResponse([
      'data: {"choices":[{"delta":{"content":"Pong"}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1000,"completion_tokens":20,"prompt_tokens_details":{"cached_tokens":800},"prompt_cache_hit_tokens":500,"prompt_cache_miss_tokens":500}}',
      'data: [DONE]',
    ]))

    const chunks = await collectChunks(streamOpenAiCompletions(protocolContext(captured.fetchImpl)))
    const usageChunk = chunks.find(c => c.type === 'usage')
    assert.ok(usageChunk && usageChunk.type === 'usage')
    assert.equal(usageChunk.usage.cacheReadTokens, 800)
    assert.equal(usageChunk.usage.inputTokens, 200)
  })

  it('clamps an over-reported cached count to prompt_tokens so cacheHitRatio cannot exceed 1', async () => {
    resetPromptCacheKeySupportCache()
    const captured = capturingFetch(() => sseResponse([
      'data: {"choices":[{"delta":{"content":"Pong"}}]}',
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":5,"total_tokens":105,"prompt_tokens_details":{"cached_tokens":5000}}}',
      'data: [DONE]',
    ]))

    const chunks = await collectChunks(streamOpenAiCompletions(protocolContext(captured.fetchImpl)))
    const usageChunk = chunks.find(c => c.type === 'usage')
    assert.ok(usageChunk && usageChunk.type === 'usage')
    assert.equal(usageChunk.usage.cacheReadTokens, 100, 'cached tokens must not exceed the prompt total')
    assert.equal(usageChunk.usage.inputTokens, 0)
    const promptTotal = usageChunk.usage.inputTokens + (usageChunk.usage.cacheReadTokens ?? 0)
    assert.ok((usageChunk.usage.cacheReadTokens ?? 0) / promptTotal <= 1)
  })
})

describe('adapter model id provider-prefix normalization', () => {
  function adapterOptions(): PluginOptions {
    return {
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
  }

  it('strips a leading provider/ prefix but keeps other slashes intact', () => {
    assert.equal(normalizeModelId('opendesign/deepseek-v4.1-flash'), 'deepseek-v4.1-flash')
    assert.equal(normalizeModelId('OpenDesign/deepseek-v4.1-flash'), 'deepseek-v4.1-flash')
    assert.equal(normalizeModelId('deepseek-v4.1-flash'), 'deepseek-v4.1-flash')
    assert.equal(normalizeModelId('meta-llama/Llama-3-70B'), 'meta-llama/Llama-3-70B')
    assert.equal(normalizeModelId('  opendesign/deepseek-v4.1-flash  '), 'deepseek-v4.1-flash')
    assert.equal(normalizeModelId('opendesign/'), 'opendesign/')
  })

  it('sends the normalized model id upstream and resolves it against the catalog', async () => {
    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const bodies: string[] = []

    const adapter = new OpenDesignLlmAdapter({
      getOptions: adapterOptions,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url).endsWith('/models')) return jsonResponse({ data: [{ id: 'deepseek-v4.1-flash' }] }, 200)
        bodies.push(typeof init?.body === 'string' ? init.body : '')
        return sseResponse(OK_EVENTS)
      }) as typeof fetch,
    })

    const resolved = await adapter.resolveModel('opendesign', 'opendesign/deepseek-v4.1-flash')
    // The runtime validates `resolved.id === model` verbatim (dsh-llm normalizeModelInfo →
    // INVALID_MODEL_INFO), so the echo must keep the caller's exact string even though the
    // bare id is what gets sent upstream and used for catalog lookups.
    assert.equal(resolved.id, 'opendesign/deepseek-v4.1-flash',
      'resolveModel echoes the requested id verbatim so INVALID_MODEL_INFO cannot fire')
    assert.equal(resolved.defaultMaxTokens, 128000,
      'the bare id still resolves against the catalog')

    await collectChunks(adapter.stream(baseRequest('opendesign/deepseek-v4.1-flash')))
    assert.equal(bodies.length, 1)
    assert.equal((JSON.parse(bodies[0]!) as Record<string, unknown>).model, 'deepseek-v4.1-flash')

    // Mixed-case prefix: the echo is byte-identical (contract `resolved.id === model`),
    // while the catalog lookup is still case-insensitive on the prefix.
    const upper = await adapter.resolveModel('opendesign', 'OpenDesign/deepseek-v4.1-flash')
    assert.equal(upper.id, 'OpenDesign/deepseek-v4.1-flash')
    assert.equal(upper.defaultMaxTokens, 128000, 'case-insensitive prefix still hits the catalog')
  })
})

describe('deepseek-v4.1-flash-eco output cap', () => {
  function ecoAdapter(bodies: string[]): OpenDesignLlmAdapter {
    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: qm })
    return new OpenDesignLlmAdapter({
      getOptions: () => ({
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
      }),
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
        // Empty remote catalog: eco must be served entirely from the built-in defaults.
        if (String(url).endsWith('/models')) return jsonResponse({ data: [] }, 200)
        bodies.push(typeof init?.body === 'string' ? init.body : '')
        return sseResponse(OK_EVENTS)
      }) as typeof fetch,
    })
  }

  it('exposes defaultMaxTokens 128000 so the runtime can materialize max_tokens', async () => {
    const adapter = ecoAdapter([])
    const eco = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash-eco')
    const flash = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash')
    assert.equal(eco.id, 'deepseek-v4.1-flash-eco')
    assert.equal(eco.defaultMaxTokens, 128000)
    // Assert parity with flash rather than a frozen ladder: the DeepSeek effort
    // vocabulary is owned by config.ts and may narrow when the gateway rejects a level.
    assert.deepEqual(
      eco.reasoning?.efforts.map(e => e.id),
      flash.reasoning?.efforts.map(e => e.id),
    )
    assert.ok(eco.reasoning?.efforts.length, 'eco must expose at least one reasoning effort')
  })

  it('sends max_tokens upstream once the runtime defaults it from resolveModel', async () => {
    const bodies: string[] = []
    const adapter = ecoAdapter(bodies)

    // Mirrors LlmRuntime.resolveCallWithInfo: an omitted caller maxTokens is filled from
    // the adapter's defaultMaxTokens before the request reaches the protocol layer.
    const resolved = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash-eco')
    assert.equal(resolved.defaultMaxTokens, 128000)

    await collectChunks(adapter.stream(baseRequest('deepseek-v4.1-flash-eco', {
      maxTokens: resolved.defaultMaxTokens,
    })))

    assert.equal(bodies.length, 1)
    const body = JSON.parse(bodies[0]!) as Record<string, unknown>
    assert.equal(body.model, 'deepseek-v4.1-flash-eco')
    assert.equal(body.max_tokens, 128000)
  })

  it('omits max_tokens when no cap is resolved (the pre-fix eco behavior)', async () => {
    const bodies: string[] = []
    const adapter = ecoAdapter(bodies)

    await collectChunks(adapter.stream(baseRequest('deepseek-v4.1-flash-eco')))

    assert.equal(bodies.length, 1)
    assert.equal('max_tokens' in (JSON.parse(bodies[0]!) as Record<string, unknown>), false)
  })

  it('lets the real LlmRuntime materialize max_tokens from the adapter default', async () => {
    const bodies: string[] = []
    const adapter = ecoAdapter(bodies)
    const ctx = new Context()
    const runtime = new LlmRuntime(ctx)
    runtime.registerAdapter(['opendesign'], adapter)

    // No caller maxTokens: the runtime itself must fill it from `defaultMaxTokens`.
    const config = await runtime.resolveCallConfig({ provider: 'opendesign', model: 'deepseek-v4.1-flash-eco' })
    assert.equal(config.maxTokens, 128000)

    await collectChunks(runtime.stream(baseRequest('deepseek-v4.1-flash-eco', { maxTokens: config.maxTokens })))
    assert.equal(bodies.length, 1)
    assert.equal((JSON.parse(bodies[0]!) as Record<string, unknown>).max_tokens, 128000)

    await runtime.dispose?.()
  })
})
