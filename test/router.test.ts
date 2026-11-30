import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { GenerateOptions, MessageId } from '@deepseek-ai/dsh-llm'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions, type SubscriptionConfigEntry } from '../src/config.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter, computePrefixHash, sessionRoutingKey } from '../src/router.ts'

function makeSub(id: string, weight: number, enabled = true): SubscriptionConfigEntry {
  return {
    id,
    name: id,
    enabled,
    apiKeyRef: `${id.toUpperCase()}_KEY`,
    weight,
  }
}

function makeOptions(subs: SubscriptionConfigEntry[], cacheTtlMs = 300_000): PluginOptions {
  return {
    providerName: 'OpenDesign',
    defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
    defaultProtocol: 'openai-completions',
    quotaApiBaseUrl: 'https://amr-api.open-design.ai',
    cacheTtlMs,
    cooldownBaseMs: 60_000,
    cooldownMaxMs: 900_000,
    quotaPollIntervalMs: 120_000,
    defaultModels: DEFAULT_OPENDESIGN_MODELS,
    subscriptions: subs,
  }
}

function makeRequest(sessionId: string | undefined, userText: string, model = 'deepseek-v4.1-flash'): GenerateOptions {
  return {
    provider: 'opendesign',
    model,
    ...(sessionId ? { sessionId: sessionId as GenerateOptions['sessionId'] } : {}),
    system: 'You are helpful.',
    messages: [
      {
        id: 'm1' as MessageId,
        role: 'user',
        content: [{ type: 'text', text: userText }],
        source: { kind: 'user' },
      },
    ],
  }
}

describe('SubscriptionRouter', () => {
  it('prioritizes cache affinity within TTL even when another subscription has higher quota', () => {
    let clock = 1_000_000
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.2, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.95, source: 'remote' })

    // Force initial pick to sub-a (random = 0.01)
    let rand = 0.01
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => rand })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)], 300_000)
    const req = makeRequest('sess-1', 'hello world')

    const first = router.selectSubscription(req, opts)
    assert.equal(first?.subscription.id, 'sub-a')
    assert.equal(first?.reason, 'weighted-quota')

    router.recordSuccess('sub-a', first!.sessionKey, req.model, first!.prefixHash, opts, {
      inputTokens: 100,
      outputTokens: 50,
      cacheReadTokens: 400,
    })

    // Even if random would pick sub-b (rand = 0.99), cache-hit keeps sub-a pinned within TTL
    rand = 0.99
    clock += 120_000
    const second = router.selectSubscription(req, opts)
    assert.equal(second?.subscription.id, 'sub-a')
    assert.equal(second?.reason, 'cache-hit')

    // Advancing past TTL expires affinity and selects higher-weighted sub-b
    clock += 300_001
    const third = router.selectSubscription(req, opts)
    assert.equal(third?.subscription.id, 'sub-b')
    assert.equal(third?.reason, 'weighted-quota')
  })

  it('breaks cache affinity when leading prefix changes (e.g. after compaction)', () => {
    let clock = 1_000_000
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.1, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.9, source: 'remote' })

    let rand = 0.01
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => rand })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

    const req1 = makeRequest('sess-compact', 'initial prompt')
    const first = router.selectSubscription(req1, opts)!
    router.recordSuccess(first.subscription.id, first.sessionKey, req1.model, first.prefixHash, opts)

    rand = 0.99
    const reqCompacted = makeRequest('sess-compact', 'compacted summary prompt')
    const next = router.selectSubscription(reqCompacted, opts)!
    assert.equal(next.reason, 'weighted-quota')
    assert.equal(next.subscription.id, 'sub-b')
  })

  it('distributes selections proportionally to baseWeight * remainingQuotaRatio', () => {
    const quota = new QuotaManager({ resolveSecret: async () => undefined })
    // sub-a effective = 100 * 0.25 = 25; sub-b effective = 100 * 0.75 = 75 -> 25% vs 75%
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.25, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.75, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-c', status: 'ok', remainingRatio: 0, source: 'remote' })

    let idx = 0
    const router = new SubscriptionRouter({
      quotaManager: quota,
      random: () => {
        const val = (idx + 0.5) / 100
        idx = (idx + 1) % 100
        return val
      },
    })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100), makeSub('sub-c', 100)])

    const counts: Record<string, number> = { 'sub-a': 0, 'sub-b': 0, 'sub-c': 0 }
    for (let i = 0; i < 100; i += 1) {
      const sel = router.selectSubscription(makeRequest(`s-${i}`, `msg-${i}`), opts)!
      counts[sel.subscription.id] += 1
    }
    assert.equal(counts['sub-a'], 25)
    assert.equal(counts['sub-b'], 75)
    assert.equal(counts['sub-c'], 0)
  })

  it('cools down failing subscriptions and immediately routes elsewhere', () => {
    let clock = 5_000_000
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => 0.1 })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])
    const req = makeRequest('sess-failover', 'hi')

    const first = router.selectSubscription(req, opts)!
    router.recordSuccess(first.subscription.id, first.sessionKey, req.model, first.prefixHash, opts)
    router.recordFailure('sub-a', '429 rate limited', opts, 45_000, 429)

    // Pin dropped and sub-a in cooldown -> sub-b selected
    const second = router.selectSubscription(req, opts)!
    assert.equal(second.subscription.id, 'sub-b')
    assert.equal(second.reason, 'weighted-quota')

    // After cooldown expires, sub-a becomes eligible again
    clock += 46_000
    const candidates = router.evaluateCandidates(opts)
    const subA = candidates.find(c => c.subscription.id === 'sub-a')!
    assert.equal(subA.inCooldown, false)
    assert.equal(subA.effectiveWeight, 100)
  })

  it('keeps distinct routing keys for different models in the same session', () => {
    const req1 = makeRequest('s-multi', 'hi', 'deepseek-v4.1-flash')
    const req2 = makeRequest('s-multi', 'hi', 'claude-sonnet-4-5')
    const h = computePrefixHash(req1)
    assert.notEqual(sessionRoutingKey(req1, h), sessionRoutingKey(req2, h))
  })
})
