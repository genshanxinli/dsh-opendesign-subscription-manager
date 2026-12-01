import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { PluginOptions } from '../src/config.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import { OpenDesignLlmAdapter } from '../src/adapter.ts'

function makeOptions(overrides: Partial<PluginOptions> = {}): PluginOptions {
  return {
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
    ],
    ...overrides,
  }
}

describe('Catalog resilience & SWR', () => {
  it('preserves last-known-good remote models on transient 503/network failure after TTL expiry and recovers later', async () => {
    let clock = 1_000_000
    let mode: 'ok-1' | 'fail' | 'ok-2' = 'ok-1'
    let updateEvents = 0

    const options = makeOptions()
    const qm = new QuotaManager({ resolveSecret: async () => 'sk-1' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      catalogCacheTtlMs: 5_000,
      now: () => clock,
      onModelsUpdated: () => { updateEvents += 1 },
      fetchImpl: async () => {
        if (mode === 'fail') {
          return new Response('Service Unavailable', { status: 503 })
        }
        if (mode === 'ok-2') {
          return Response.json({ data: [{ id: 'claude-sonnet-4-5' }, { id: 'gpt-5' }, { id: 'gemini-3-pro' }] })
        }
        return Response.json({ data: [{ id: 'claude-sonnet-4-5' }, { id: 'gpt-5' }] })
      },
    })

    const initial = await adapter.listModels('opendesign')
    assert.deepEqual(
      initial.map(m => m.id),
      ['claude-sonnet-4-5', 'gpt-5', 'fallback-model'],
    )

    // Advance past TTL and simulate upstream 503
    clock += 10_000
    mode = 'fail'
    const refreshedOnFailure = await adapter.refreshModels()
    assert.deepEqual(
      refreshedOnFailure.map(m => m.id),
      ['claude-sonnet-4-5', 'gpt-5', 'fallback-model'],
    )
    assert.equal(updateEvents, 0)

    // Upstream recovers with an additional model
    clock += 15_000
    mode = 'ok-2'
    const recovered = await adapter.refreshModels()
    assert.deepEqual(
      recovered.map(m => m.id),
      ['claude-sonnet-4-5', 'gpt-5', 'gemini-3-pro', 'fallback-model'],
    )
    assert.equal(updateEvents, 1)
  })

  it('uses stale-while-revalidate on listModels() after TTL expiry without blocking on slow remote fetch', async () => {
    let clock = 1_000_000
    let fetchCount = 0
    let releaseSlowFetch!: () => void
    let updateEvents = 0

    const options = makeOptions()
    const qm = new QuotaManager({ resolveSecret: async () => 'sk-1' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      catalogCacheTtlMs: 5_000,
      now: () => clock,
      onModelsUpdated: () => { updateEvents += 1 },
      fetchImpl: async () => {
        fetchCount += 1
        if (fetchCount === 1) {
          return Response.json({ data: [{ id: 'claude-sonnet-4-5' }] })
        }
        await new Promise<void>((resolve) => {
          releaseSlowFetch = resolve
        })
        return Response.json({ data: [{ id: 'claude-sonnet-4-5' }, { id: 'gpt-5' }] })
      },
    })

    const first = await adapter.listModels('opendesign')
    assert.deepEqual(first.map(m => m.id), ['claude-sonnet-4-5', 'fallback-model'])

    // Expire TTL: listModels() should return immediately with stale cache while background fetch is pending
    clock += 10_000
    const staleImmediate = await adapter.listModels('opendesign')
    assert.deepEqual(staleImmediate.map(m => m.id), ['claude-sonnet-4-5', 'fallback-model'])
    assert.equal(fetchCount, 2)

    // Complete background fetch and verify notification + updated catalog
    releaseSlowFetch()
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.equal(updateEvents, 1)

    const updated = await adapter.listModels('opendesign')
    assert.deepEqual(updated.map(m => m.id), ['claude-sonnet-4-5', 'gpt-5', 'fallback-model'])
  })

  it('aborts hanging cold-start /models request at discoveryTimeoutMs, returns fallback, and recovers later', async () => {
    let clock = 1_000_000
    let attempt = 0

    const options = makeOptions()
    const qm = new QuotaManager({ resolveSecret: async () => 'sk-1' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      discoveryTimeoutMs: 120,
      now: () => clock,
      fetchImpl: async (_url, init) => {
        attempt += 1
        if (attempt === 1) {
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              reject(new DOMException('Aborted', 'AbortError'))
            }, { once: true })
          })
        }
        return Response.json({ data: [{ id: 'claude-sonnet-4-5' }] })
      },
    })

    const fallbackList = await adapter.listModels('opendesign')
    assert.deepEqual(fallbackList.map(m => m.id), ['fallback-model'])

    // Advance past failure retry cooldown (10s) and verify recovery
    clock += 15_000
    const recovered = await adapter.listModels('opendesign')
    assert.deepEqual(recovered.map(m => m.id), ['claude-sonnet-4-5', 'fallback-model'])
  })

  it('preserves Sub 2 last-known-good models when Sub 1 succeeds and Sub 2 fails on refresh', async () => {
    let clock = 1_000_000
    let failSub2 = false

    const options = makeOptions({
      defaultModels: [],
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
        { id: 's2', name: 'Sub 2', enabled: true, apiKeyRef: 'K2', weight: 100 },
      ],
    })
    const qm = new QuotaManager({ resolveSecret: async () => 'sk-x' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async ref => (ref === 'K1' ? 'sk-1' : 'sk-2'),
      quotaManager: qm,
      router,
      now: () => clock,
      fetchImpl: async (_url, init) => {
        const auth = new Headers(init?.headers).get('authorization')
        if (auth === 'Bearer sk-1') {
          return Response.json({ data: [{ id: 'claude-sonnet-4-5' }] })
        }
        if (failSub2) {
          return new Response('Gateway Timeout', { status: 504 })
        }
        return Response.json({ data: [{ id: 'gpt-5' }] })
      },
    })

    const initial = await adapter.listModels('opendesign')
    assert.deepEqual(initial.map(m => m.id), ['claude-sonnet-4-5', 'gpt-5'])

    clock += 10_000
    failSub2 = true
    const partialRefresh = await adapter.refreshModels()
    assert.deepEqual(partialRefresh.map(m => m.id), ['claude-sonnet-4-5', 'gpt-5'])
  })

  it('does not allow a caller AbortSignal on resolveModel() to abort or poison shared discovery', async () => {
    const options = makeOptions()
    const qm = new QuotaManager({ resolveSecret: async () => 'sk-1' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: async (_url, init) => {
        if (init?.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError')
        }
        await new Promise(resolve => setTimeout(resolve, 30))
        if (init?.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError')
        }
        return Response.json({ data: [{ id: 'claude-sonnet-4-5', metadata: { context_limit: 200000 } }] })
      },
    })

    const callerController = new AbortController()
    callerController.abort()

    const resolved = await adapter.resolveModel('opendesign', 'claude-sonnet-4-5', callerController.signal)
    assert.equal(resolved.context?.contextWindow, 200000)

    const listed = await adapter.listModels('opendesign')
    assert.deepEqual(listed.map(m => m.id), ['claude-sonnet-4-5', 'fallback-model'])
  })

  it('prunes stale remote models and falls back to defaultModels when all subscriptions are disabled', async () => {
    let enabled = true
    const options = (): PluginOptions => makeOptions({
      subscriptions: [
        { id: 's1', name: 'Sub 1', enabled, apiKeyRef: 'K1', weight: 100 },
      ],
    })
    const qm = new QuotaManager({ resolveSecret: async () => 'sk-1' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: async () => Response.json({ data: [{ id: 'claude-sonnet-4-5' }] }),
    })

    const active = await adapter.listModels('opendesign')
    assert.deepEqual(active.map(m => m.id), ['claude-sonnet-4-5', 'fallback-model'])

    enabled = false
    const disabled = await adapter.refreshModels()
    assert.deepEqual(disabled.map(m => m.id), ['fallback-model'])
  })
})
