import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, MessageId, StreamChunk, ToolSchema } from '@deepseek-ai/dsh-llm'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions } from '../src/config.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import { isTransientAdapterFailure, OpenDesignLlmAdapter } from '../src/adapter.ts'
import { resetPromptCacheKeySupportCache } from '../src/protocols/openai-completions.ts'

const OK_EVENTS = [
  'data: {"choices":[{"delta":{"content":"Pong"}}]}',
  'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":5,"total_tokens":105}}',
  'data: [DONE]',
]

function sseResponse(events: string[] = OK_EVENTS): Response {
  const payload = events.join('\n\n') + '\n\n'
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(payload))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

async function collect(iterable: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const out: StreamChunk[] = []
  for await (const chunk of iterable) out.push(chunk)
  return out
}

function makeOptions(subs = [{ id: 'sub-a', name: 'Sub A', enabled: true, apiKeyRef: 'K1', weight: 100 }]): PluginOptions {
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
    subscriptions: subs,
  }
}

function request(sessionId: string, extra: Partial<GenerateOptions> = {}): GenerateOptions {
  return {
    provider: 'opendesign',
    model: 'deepseek-v4.1-flash',
    sessionId: sessionId as GenerateOptions['sessionId'],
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

interface Harness {
  readonly adapter: OpenDesignLlmAdapter
  readonly router: SubscriptionRouter
  readonly bodies: string[]
}

function makeHarness(
  options: PluginOptions,
  onChat: (body: Record<string, unknown>, call: number) => Response,
): Harness {
  const bodies: string[] = []
  const qm = new QuotaManager({ resolveSecret: async () => undefined })
  qm.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.9, source: 'remote' })
  qm.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.9, source: 'remote' })
  const router = new SubscriptionRouter({ quotaManager: qm, random: () => 0 })
  const adapter = new OpenDesignLlmAdapter({
    getOptions: () => options,
    resolveSecret: async (ref) => (ref === 'K-none' ? undefined : 'sk-1'),
    quotaManager: qm,
    router,
    maxTransientRetries: 0,
    fetchImpl: (async (url: RequestInfo | URL, init?: RequestInit) => {
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'deepseek-v4.1-flash' }] })
      const raw = typeof init?.body === 'string' ? init.body : ''
      bodies.push(raw)
      return onChat(JSON.parse(raw) as Record<string, unknown>, bodies.length)
    }) as typeof fetch,
  })
  return { adapter, router, bodies }
}

const TOOL_A: ToolSchema = {
  name: 'read_file',
  description: 'Read a file',
  parameters: { type: 'object', properties: { path: { type: 'string' } } },
}

describe('adapter <-> router wiring (end-to-end)', () => {
  it('forwards the declared tool surface into routing so a tool change breaks the pin', async () => {
    const options = makeOptions([
      { id: 'sub-a', name: 'Sub A', enabled: true, apiKeyRef: 'K1', weight: 100 },
      { id: 'sub-b', name: 'Sub B', enabled: true, apiKeyRef: 'K2', weight: 1 },
    ])
    const harness = makeHarness(options, () => sseResponse())

    await collect(harness.adapter.stream(request('sess-tools', { tools: [TOOL_A] })))
    assert.equal(harness.router.activeAffinityCountFor('sub-a'), 1)

    // The adapter must have pinned the prefix *including* the tool surface: replaying the
    // same request (same tools) is a cache hit, while the same session without tools is not.
    const withTools = harness.router.selectSubscription(request('sess-tools', { tools: [TOOL_A] }), options)!
    assert.equal(withTools.reason, 'cache-hit')
    const withoutTools = harness.router.selectSubscription(request('sess-tools'), options)!
    assert.notEqual(withoutTools.reason, 'cache-hit', 'omitting tools must not reuse a tool-shaped pin')
    assert.notEqual(withoutTools.prefixHash, withTools.prefixHash)
  })

  it('marks a 502 transient so only the failing request loses its pin', async () => {
    const options = makeOptions()
    let failNext = false
    const harness = makeHarness(options, () => {
      if (failNext) {
        failNext = false
        return new Response('Bad Gateway', { status: 502 })
      }
      return sseResponse()
    })

    await collect(harness.adapter.stream(request('sess-warm')))
    assert.equal(harness.router.activeAffinityCountFor('sub-a'), 1)

    failNext = true
    await assert.rejects(collect(harness.adapter.stream(request('sess-cold'))), /502/)
    assert.equal(
      harness.router.activeAffinityCountFor('sub-a'),
      1,
      'the warm session must keep its pin through a transient gateway fault',
    )

    // The warm session still routes as a cache hit.
    harness.router.clearCooldown('sub-a')
    const warmAgain = await collect(harness.adapter.stream(request('sess-warm')))
    assert.ok(warmAgain.some(c => c.type === 'finish'))
  })

  it('treats a 401 as subscription-level and purges every pin of that subscription', async () => {
    const options = makeOptions()
    let failNext = false
    const harness = makeHarness(options, () => {
      if (failNext) {
        failNext = false
        return new Response(JSON.stringify({ error: { message: 'invalid api key' } }), {
          status: 401,
          headers: { 'content-type': 'application/json' },
        })
      }
      return sseResponse()
    })

    await collect(harness.adapter.stream(request('sess-warm-1')))
    await collect(harness.adapter.stream(request('sess-warm-2')))
    assert.equal(harness.router.activeAffinityCountFor('sub-a'), 2)

    failNext = true
    await assert.rejects(collect(harness.adapter.stream(request('sess-cold'))), /401/)
    assert.equal(harness.router.activeAffinityCountFor('sub-a'), 0)
  })

  it('does not cool the subscription or purge warm pins when the caller aborts (P0-1)', async () => {
    const options = makeOptions()
    const controller = new AbortController()
    let abortNext = false
    const harness = makeHarness(options, () => {
      if (abortNext) {
        abortNext = false
        // Real aborts surface as an AbortError from the transport, with the caller signal set.
        controller.abort()
        throw new DOMException('The operation was aborted.', 'AbortError')
      }
      return sseResponse()
    })

    await collect(harness.adapter.stream(request('sess-abort-warm-1')))
    await collect(harness.adapter.stream(request('sess-abort-warm-2')))
    assert.equal(harness.router.activeAffinityCountFor('sub-a'), 2)

    abortNext = true
    await assert.rejects(
      collect(harness.adapter.stream(request('sess-abort-cold', { signal: controller.signal }))),
      (err: unknown) => (err as { name?: string })?.name === 'AbortError',
    )

    // A user cancel is not a subscription failure: no cooldown, no failure counter, no purged pins.
    const stats = harness.router.getStats('sub-a')
    assert.equal(stats.consecutiveFailures, 0, 'an abort must not count as a subscription failure')
    assert.equal(stats.cooldownUntil, 0, 'an abort must not cool the subscription down')
    assert.equal(harness.router.activeAffinityCountFor('sub-a'), 2, 'an abort must not purge warm pins')
    assert.equal(harness.router.selectSubscription(request('sess-abort-warm-1'), options)!.reason, 'cache-hit')
    assert.equal(harness.router.selectSubscription(request('sess-abort-warm-2'), options)!.reason, 'cache-hit')
  })

  it('classifies aborts and auth rejections as non-transient', () => {
    assert.equal(isTransientAdapterFailure(new Error('Request aborted'), undefined, true), false)
    assert.equal(isTransientAdapterFailure(new Error('unauthorized'), 401, false), false)
    assert.equal(isTransientAdapterFailure(new Error('payment required'), 402, false), false)
    assert.equal(isTransientAdapterFailure(new Error('forbidden'), 403, false), false)
    assert.equal(isTransientAdapterFailure(new Error('bad gateway'), 502, false), true)
    assert.equal(isTransientAdapterFailure(new Error('request timeout'), 408, false), true)
    assert.equal(isTransientAdapterFailure(new Error('fetch failed'), undefined, false), true)
    assert.equal(isTransientAdapterFailure(new Error('read ECONNRESET'), undefined, false), true)
    assert.equal(isTransientAdapterFailure(new Error('400 invalid model'), 400, false), false)
    assert.equal(isTransientAdapterFailure(new Error('429 rate limited'), 429, false), false)
  })

  it('sends prompt_cache_key built from sessionId and purpose on the real request path', async () => {
    resetPromptCacheKeySupportCache()
    const options = makeOptions()
    const harness = makeHarness(options, () => sseResponse())

    await collect(harness.adapter.stream(request('sess-key')))
    const main = JSON.parse(harness.bodies[0]!) as Record<string, unknown>
    assert.equal(main.prompt_cache_key, 'dsh:sess-key')

    await collect(harness.adapter.stream(request('sess-key', { purpose: 'session-title' as GenerateOptions['purpose'] })))
    const sidecar = JSON.parse(harness.bodies[1]!) as Record<string, unknown>
    assert.equal(sidecar.prompt_cache_key, 'dsh:sess-key:session-title')

    const anonymous = request('sess-key', { sessionId: undefined })
    await collect(harness.adapter.stream(anonymous))
    assert.equal('prompt_cache_key' in (JSON.parse(harness.bodies[2]!) as Record<string, unknown>), false)
  })
})
