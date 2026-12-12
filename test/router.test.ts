import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { GenerateOptions, MessageId } from '@deepseek-ai/dsh-llm'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions, type SubscriptionConfigEntry } from '../src/config.ts'
import { QuotaManager } from '../src/quota.ts'
import {
  MAX_AFFINITY_ENTRIES,
  SubscriptionRouter,
  auxiliaryAffinitySlot,
  computePrefixHash,
  isBackgroundAuxiliaryPurpose,
  sessionRoutingKey,
} from '../src/router.ts'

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

function makeRequest(
  sessionId: string | undefined,
  userText: string,
  model = 'deepseek-v4.1-flash',
  extras: { purpose?: string; tools?: GenerateOptions['tools'] } = {},
): GenerateOptions {
  return {
    provider: 'opendesign',
    model,
    ...(sessionId ? { sessionId: sessionId as GenerateOptions['sessionId'] } : {}),
    ...(extras.purpose ? { purpose: extras.purpose as GenerateOptions['purpose'] } : {}),
    ...(extras.tools ? { tools: extras.tools } : {}),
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

function makeTool(name: string, parameters: Record<string, unknown> = { type: 'object', properties: {} }) {
  return { name, description: `${name} tool`, parameters }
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

  it('tracks active concurrency and routes away from subscriptions at maxConcurrency', () => {
    const quota = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: quota, random: () => 0.01 })
    const subA: SubscriptionConfigEntry = { ...makeSub('sub-a', 100), maxConcurrency: 2 }
    const subB: SubscriptionConfigEntry = { ...makeSub('sub-b', 100), maxConcurrency: 10 }
    const opts = makeOptions([subA, subB])

    assert.equal(router.activeConcurrencyFor('sub-a'), 0)
    router.beginRequest('sub-a')
    router.beginRequest('sub-a')
    assert.equal(router.activeConcurrencyFor('sub-a'), 2)

    const candidates = router.evaluateCandidates(opts)
    assert.equal(candidates.find(c => c.subscription.id === 'sub-a')?.activeConcurrency, 2)
    assert.equal(candidates.find(c => c.subscription.id === 'sub-a')?.maxConcurrency, 2)
    assert.equal(candidates.find(c => c.subscription.id === 'sub-b')?.maxConcurrency, 10)

    // sub-a is at capacity (2/2), so even with random=0.01 it routes to sub-b
    const sel = router.selectSubscription(makeRequest('s-conc', 'hello'), opts)!
    assert.equal(sel.subscription.id, 'sub-b')

    router.endRequest('sub-a')
    assert.equal(router.activeConcurrencyFor('sub-a'), 1)
    router.endRequest('sub-a')
    router.endRequest('sub-a')
    assert.equal(router.activeConcurrencyFor('sub-a'), 0)
  })

  it('dispatches subagent requests by priority (remaining quota * spare concurrency) instead of piling on parent sub', () => {
    const quota = new QuotaManager({ resolveSecret: async () => undefined })
    // sub-a has slightly higher quota (85%) than sub-b (80%), both maxConcurrency=10
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.85, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.80, source: 'remote' })

    // Force random=0.01 (which would normally favor sub-a)
    const router = new SubscriptionRouter({ quotaManager: quota, random: () => 0.01 })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

    // Parent session is pinned to sub-a and currently in-flight, plus sub-a already has 6/10 active requests
    const parentReq = makeRequest('sess-parent', 'main task')
    router.recordSuccess('sub-a', sessionRoutingKey(parentReq, computePrefixHash(parentReq)), parentReq.model, computePrefixHash(parentReq), opts)
    for (let i = 0; i < 6; i += 1) {
      router.beginRequest('sub-a', i === 0 ? 'sess-parent' : `other-${i}`)
    }

    // Subagent with explicit purpose='subagent' picks sub-b (priority 80 * 1.0 = 80 > sub-a 85 * 0.4 = 34)
    const subagentReq: GenerateOptions = { ...makeRequest('sess-child-1', 'subtask'), purpose: 'subagent' as GenerateOptions['purpose'] }
    const sel1 = router.selectSubscription(subagentReq, opts)!
    assert.equal(sel1.subscription.id, 'sub-b')
    assert.equal(sel1.reason, 'subagent-priority')

    // A sibling turn sharing the parent sessionId with an unchanged prefix keeps the cache pin
    // while sub-a still has a free slot, because cache affinity now outranks subagent priority.
    const siblingSubagent = makeRequest('sess-parent', 'main task')
    const sel2 = router.selectSubscription(siblingSubagent, opts)!
    assert.equal(sel2.subscription.id, 'sub-a')
    assert.equal(sel2.reason, 'cache-hit')

    // Once the pinned subscription saturates (10/10), the sibling turn overflows to sub-b.
    for (let i = 6; i < 10; i += 1) {
      router.beginRequest('sub-a', `other-${i}`)
    }
    const sel3 = router.selectSubscription(siblingSubagent, opts)!
    assert.equal(sel3.subscription.id, 'sub-b')
    assert.equal(sel3.reason, 'subagent-priority')
  })

  it('keeps a subagent on its cache pin across turns and only overflows when the pin is unusable', () => {
    let clock = 2_000_000
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.6, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.6, source: 'remote' })
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => 0.01 })
    const opts = makeOptions([
      { ...makeSub('sub-a', 100), maxConcurrency: 2 },
      { ...makeSub('sub-b', 100), maxConcurrency: 10 },
    ])

    const childReq: GenerateOptions = {
      ...makeRequest('sess-child-multi', 'investigate the router'),
      purpose: 'subagent' as GenerateOptions['purpose'],
    }
    const first = router.selectSubscription(childReq, opts)!
    assert.equal(first.reason, 'subagent-priority')
    router.recordSuccess(first.subscription.id, first.sessionKey, childReq.model, first.prefixHash, opts)

    // Rounds 2 and 3 share session + prefix -> stable cache-hit on the same subscription.
    clock += 1_000
    const second = router.selectSubscription(childReq, opts)!
    assert.equal(second.reason, 'cache-hit')
    assert.equal(second.subscription.id, first.subscription.id)
    clock += 1_000
    const third = router.selectSubscription(childReq, opts)!
    assert.equal(third.reason, 'cache-hit')
    assert.equal(third.subscription.id, first.subscription.id)

    // A changed prefix fingerprint breaks the pin and falls back to subagent priority.
    const changedPrefix: GenerateOptions = {
      ...childReq,
      messages: makeRequest('sess-child-multi', 'compacted summary').messages,
    }
    const afterCompaction = router.selectSubscription(changedPrefix, opts)!
    assert.equal(afterCompaction.reason, 'subagent-priority')
    assert.notEqual(afterCompaction.prefixHash, first.prefixHash)

    // Re-pin, then saturate the pinned subscription -> smooth overflow to the healthy sibling.
    const repinned = router.selectSubscription(childReq, opts)!
    assert.equal(repinned.subscription.id, first.subscription.id)
    router.recordSuccess(repinned.subscription.id, repinned.sessionKey, childReq.model, repinned.prefixHash, opts)
    const pinnedId = repinned.subscription.id
    const otherId = pinnedId === 'sub-a' ? 'sub-b' : 'sub-a'
    router.beginRequest(pinnedId, 'sess-other-1')
    router.beginRequest(pinnedId, 'sess-other-2')
    const saturated = router.selectSubscription(childReq, opts)!
    assert.equal(saturated.reason, 'subagent-priority')
    assert.equal(saturated.subscription.id, otherId)
    router.endRequest(pinnedId, 'sess-other-1')
    router.endRequest(pinnedId, 'sess-other-2')

    // Cooldown on the pinned subscription drops affinity and reroutes to a healthy peer.
    router.recordFailure(pinnedId, '429 rate limited', opts, 30_000, 429)
    const cooledDown = router.selectSubscription(childReq, opts)!
    assert.notEqual(cooledDown.subscription.id, pinnedId)
    assert.equal(cooledDown.reason, 'subagent-priority')
  })

  it('keeps background auxiliary requests out of activeSessions so parent cache affinity survives', () => {
    const quota = new QuotaManager({ resolveSecret: async () => undefined })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.9, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.5, source: 'remote' })
    const router = new SubscriptionRouter({ quotaManager: quota, random: () => 0.01 })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

    const mainReq = makeRequest('sess-mixed', 'main turn')
    const pinned = router.selectSubscription(mainReq, opts)!
    assert.equal(pinned.subscription.id, 'sub-a')
    router.recordSuccess(pinned.subscription.id, pinned.sessionKey, mainReq.model, pinned.prefixHash, opts)

    // Only the main turn counts as an in-flight sibling.
    router.beginRequest('sub-a', 'sess-mixed')
    assert.equal(router.hasActiveSession('sess-mixed'), true)

    // Sidecars on the same session consume slots but never register as sibling turns.
    for (const purpose of ['memory-subagent', 'timeline-report', 'session-title', 'compaction']) {
      router.beginRequest('sub-b', 'sess-mixed', purpose)
    }
    const nextMain = router.selectSubscription(mainReq, opts)!
    assert.equal(nextMain.subscription.id, 'sub-a')
    assert.equal(nextMain.reason, 'cache-hit')

    for (const purpose of ['memory-subagent', 'timeline-report', 'session-title', 'compaction']) {
      router.endRequest('sub-b', 'sess-mixed', purpose)
    }
    router.endRequest('sub-a', 'sess-mixed')
    assert.equal(router.hasActiveSession('sess-mixed'), false)

    // Without any real sibling, a plain (purpose-less) request is not treated as a subagent,
    // but the affinity pin still wins: cache-hit rather than weighted rerouting.
    const afterIdle = router.selectSubscription(mainReq, opts)!
    assert.equal(afterIdle.reason, 'cache-hit')
    assert.equal(afterIdle.subscription.id, 'sub-a')
  })

  it('wakes up waiting requests as soon as a concurrency slot is released', async () => {
    const quota = new QuotaManager({ resolveSecret: async () => undefined })
    const router = new SubscriptionRouter({ quotaManager: quota })
    const opts = makeOptions([{ ...makeSub('sub-a', 100), maxConcurrency: 1 }])

    router.beginRequest('sub-a', 's1')
    assert.equal(router.hasAvailableCapacity(opts), false)

    const waitPromise = router.waitForAvailableCapacity(opts, undefined, 2000)
    setTimeout(() => router.endRequest('sub-a', 's1'), 20)
    const becameAvailable = await waitPromise
    assert.equal(becameAvailable, true)
    assert.equal(router.hasAvailableCapacity(opts), true)
  })

  it('isolates background sidecar affinity into a purpose-scoped slot (P0-1)', () => {
    let clock = 3_000_000
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.9, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.9, source: 'remote' })
    let rand = 0.01
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => rand })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

    // Sanity: the purposes used below are classified as background sidecars, not subagents.
    assert.equal(isBackgroundAuxiliaryPurpose('timeline-report'), true)
    assert.equal(isBackgroundAuxiliaryPurpose('memory-subagent'), true)
    assert.equal(isBackgroundAuxiliaryPurpose('subagent'), false)

    const mainReq = makeRequest('sess-p01', 'main turn prompt')
    const mainSel = router.selectSubscription(mainReq, opts)!
    assert.equal(mainSel.subscription.id, 'sub-a')
    router.recordSuccess(mainSel.subscription.id, mainSel.sessionKey, mainReq.model, mainSel.prefixHash, opts)
    const mainKey = mainSel.sessionKey

    // A sidecar on the same session/prefix must get its own slot, never the main slot.
    const sidecarReq = makeRequest('sess-p01', 'main turn prompt', 'deepseek-v4.1-flash', { purpose: 'timeline-report' })
    const sidecarSel = router.selectSubscription(sidecarReq, opts)!
    assert.notEqual(sidecarSel.sessionKey, mainKey)
    assert.equal(
      sidecarSel.sessionKey,
      auxiliaryAffinitySlot('timeline-report', sessionRoutingKey(sidecarReq, sidecarSel.prefixHash), sidecarSel.prefixHash),
    )
    // The sidecar succeeds (on the same or another subscription) — the main pin must survive.
    router.recordSuccess(sidecarSel.subscription.id, sidecarSel.sessionKey, sidecarReq.model, sidecarSel.prefixHash, opts)
    assert.equal(router.activeAffinityCountFor('sub-a', clock) + router.activeAffinityCountFor('sub-b', clock), 2)

    clock += 1_000
    rand = 0.99
    const nextMain = router.selectSubscription(mainReq, opts)!
    assert.equal(nextMain.sessionKey, mainKey)
    assert.equal(nextMain.reason, 'cache-hit')
    assert.equal(nextMain.subscription.id, 'sub-a')

    // The sidecar keeps its own pin too: repeated identical sidecar prefixes hit cache.
    const nextSidecar = router.selectSubscription(sidecarReq, opts)!
    assert.equal(nextSidecar.reason, 'cache-hit')
    assert.equal(nextSidecar.sessionKey, sidecarSel.sessionKey)
    assert.equal(nextSidecar.subscription.id, sidecarSel.subscription.id)

    // A different sidecar purpose never reuses another purpose's slot.
    const memoryReq = makeRequest('sess-p01', 'main turn prompt', 'deepseek-v4.1-flash', { purpose: 'memory-subagent' })
    const memorySel = router.selectSubscription(memoryReq, opts)!
    assert.notEqual(memorySel.sessionKey, sidecarSel.sessionKey)
    assert.notEqual(memorySel.sessionKey, mainKey)
  })

  it('keeps a main pin when a sidecar lands on the same subscription and prefix (P0-1)', () => {
    let clock = 4_000_000
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.9, source: 'remote' })
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => 0.01 })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

    const mainReq = makeRequest('sess-p01b', 'same prefix text')
    const mainSel = router.selectSubscription(mainReq, opts)!
    router.recordSuccess(mainSel.subscription.id, mainSel.sessionKey, mainReq.model, mainSel.prefixHash, opts)

    const sidecarReq = makeRequest('sess-p01b', 'same prefix text', 'deepseek-v4.1-flash', { purpose: 'session-title' })
    const sidecarSel = router.selectSubscription(sidecarReq, opts)!
    assert.equal(sidecarSel.subscription.id, mainSel.subscription.id)
    router.recordSuccess(sidecarSel.subscription.id, sidecarSel.sessionKey, sidecarReq.model, sidecarSel.prefixHash, opts)

    // Both entries coexist on the same subscription; the main slot was never rewritten.
    assert.equal(router.activeAffinityCountFor(mainSel.subscription.id, clock), 2)
    clock += 500
    const again = router.selectSubscription(mainReq, opts)!
    assert.equal(again.sessionKey, mainSel.sessionKey)
    assert.equal(again.reason, 'cache-hit')
    assert.equal(again.prefixHash, mainSel.prefixHash)
  })

  it('survives transient 502/503/504/timeout faults without cooling other sessions (P0-2)', () => {
    for (const scenario of [
      { label: '502', message: 'upstream 502 Bad Gateway', status: 502 },
      { label: '503', message: 'service unavailable', status: 503 },
      { label: '504', message: 'gateway timeout', status: 504 },
      { label: '408', message: 'request timeout', status: 408 },
      { label: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND amr-link.open-design.ai', status: undefined },
      { label: 'ECONNRESET', message: 'read ECONNRESET', status: undefined },
      { label: 'ETIMEDOUT', message: 'connect ETIMEDOUT 1.2.3.4:443', status: undefined },
      { label: 'upstream-reset', message: 'upstream-reset while streaming', status: undefined },
      { label: 'tunnel', message: 'tunnel connection dropped', status: undefined },
    ] as const) {
      let clock = 6_000_000
      const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
      quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.9, source: 'remote' })
      quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.9, source: 'remote' })
      const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => 0.01 })
      const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

      const reqOne = makeRequest('sess-warm-1', 'warm one')
      const selOne = router.selectSubscription(reqOne, opts)!
      router.recordSuccess('sub-a', selOne.sessionKey, reqOne.model, selOne.prefixHash, opts)
      const reqTwo = makeRequest('sess-warm-2', 'warm two')
      const selTwo = router.selectSubscription(reqTwo, opts)!
      router.recordSuccess('sub-a', selTwo.sessionKey, reqTwo.model, selTwo.prefixHash, opts)
      assert.equal(router.activeAffinityCountFor('sub-a', clock), 2, scenario.label)

      router.recordFailure('sub-a', scenario.message, opts, undefined, scenario.status, {
        sessionKey: selOne.sessionKey,
      })

      // Only the failing request's own pin is evicted; the other warm session keeps its pin.
      assert.equal(router.activeAffinityCountFor('sub-a', clock), 1, scenario.label)
      router.clearCooldown('sub-a')
      const warmed = router.selectSubscription(reqTwo, opts)!
      assert.equal(warmed.reason, 'cache-hit', scenario.label)
      assert.equal(warmed.sessionKey, selTwo.sessionKey, scenario.label)
    }
  })

  it('honours an explicit transient flag even without a matching message or status (P0-2)', () => {
    let clock = 7_000_000
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.9, source: 'remote' })
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => 0.01 })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

    const reqOne = makeRequest('sess-flag-1', 'flag one')
    const selOne = router.selectSubscription(reqOne, opts)!
    router.recordSuccess('sub-a', selOne.sessionKey, reqOne.model, selOne.prefixHash, opts)
    const reqTwo = makeRequest('sess-flag-2', 'flag two')
    const selTwo = router.selectSubscription(reqTwo, opts)!
    router.recordSuccess('sub-a', selTwo.sessionKey, reqTwo.model, selTwo.prefixHash, opts)

    router.recordFailure('sub-a', 'socket closed unexpectedly', opts, undefined, undefined, {
      sessionKey: selOne.sessionKey,
      transient: true,
    })
    assert.equal(router.activeAffinityCountFor('sub-a', clock), 1)
    router.clearCooldown('sub-a')
    assert.equal(router.selectSubscription(reqTwo, opts)!.reason, 'cache-hit')
  })

  it('still clears every pin of the subscription on hard auth/quota failures (P0-2)', () => {
    for (const status of [401, 402, 403]) {
      let clock = 8_000_000
      const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
      quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.9, source: 'remote' })
      quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.9, source: 'remote' })
      const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => 0.01 })
      const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

      const reqOne = makeRequest('sess-hard-1', 'hard one')
      const selOne = router.selectSubscription(reqOne, opts)!
      router.recordSuccess('sub-a', selOne.sessionKey, reqOne.model, selOne.prefixHash, opts)
      const reqTwo = makeRequest('sess-hard-2', 'hard two')
      const selTwo = router.selectSubscription(reqTwo, opts)!
      router.recordSuccess('sub-a', selTwo.sessionKey, reqTwo.model, selTwo.prefixHash, opts)

      router.recordFailure('sub-a', `auth/quota rejected (${status})`, opts, undefined, status, {
        sessionKey: selOne.sessionKey,
        transient: status === 502,
      })
      assert.equal(router.activeAffinityCountFor('sub-a', clock), 0, `status ${status}`)
    }
  })

  it('escalates to a subscription-wide pin purge when a transient fault hits the cooldown ceiling (P0-2)', () => {
    let clock = 9_000_000
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.9, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.9, source: 'remote' })
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => 0.01 })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

    const reqOne = makeRequest('sess-ceil-1', 'ceil one')
    const selOne = router.selectSubscription(reqOne, opts)!
    router.recordSuccess('sub-a', selOne.sessionKey, reqOne.model, selOne.prefixHash, opts)
    const reqTwo = makeRequest('sess-ceil-2', 'ceil two')
    const selTwo = router.selectSubscription(reqTwo, opts)!
    router.recordSuccess('sub-a', selTwo.sessionKey, reqTwo.model, selTwo.prefixHash, opts)

    // Same 502 signature, but the subscription reached cooldownMaxMs: treat it as subscription-level.
    router.recordFailure('sub-a', 'upstream 502 Bad Gateway', opts, opts.cooldownMaxMs, 502, {
      sessionKey: selOne.sessionKey,
    })
    assert.equal(router.activeAffinityCountFor('sub-a', clock), 0)
  })

  it('folds the tool surface into the prefix fingerprint and breaks a stale pin (P2-1)', () => {
    const base = makeRequest('sess-tools', 'tool turn')
    const legacyHash = (() => {
      const hash = createHash('sha256')
      hash.update('sys:').update('You are helpful.'.slice(0, 2048)).update('\0')
      hash.update('user:').update('tool turn').update('\0')
      return hash.digest('hex').slice(0, 24)
    })()

    // Backward compatible: omitting tools reproduces the previous fingerprint exactly.
    assert.equal(computePrefixHash(base), legacyHash)
    assert.equal(computePrefixHash({ ...base, tools: undefined }), legacyHash)

    const toolsA = [makeTool('read_file', { type: 'object', properties: { path: { type: 'string' } } })]
    const hashWithTools = computePrefixHash({ ...base, tools: toolsA })
    assert.notEqual(hashWithTools, legacyHash)

    // Stable under key reordering, sensitive to name/schema changes.
    const reordered = [{ properties: { path: { type: 'string' } }, type: 'object' }]
    assert.equal(computePrefixHash({ ...base, tools: [makeTool('read_file', reordered[0]!)] }), hashWithTools)
    assert.notEqual(computePrefixHash({ ...base, tools: [makeTool('write_file')] }), hashWithTools)
    assert.notEqual(
      computePrefixHash({ ...base, tools: [makeTool('read_file', { type: 'object', properties: {} })] }),
      hashWithTools,
    )
    assert.notEqual(computePrefixHash({ ...base, tools: [makeTool('read_file'), makeTool('write_file')] }), hashWithTools)

    // A tool-list change must break the affinity pin instead of pinning a cold cache.
    let clock = 10_000_000
    let rand = 0.01
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.1, source: 'remote' })
    quota.setSnapshot({ subscriptionId: 'sub-b', status: 'ok', remainingRatio: 0.9, source: 'remote' })
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => rand })
    const opts = makeOptions([makeSub('sub-a', 100), makeSub('sub-b', 100)])

    const withTools = makeRequest('sess-tools', 'tool turn', 'deepseek-v4.1-flash', { tools: toolsA })
    const first = router.selectSubscription(withTools, opts)!
    assert.equal(first.subscription.id, 'sub-a')
    router.recordSuccess(first.subscription.id, first.sessionKey, withTools.model, first.prefixHash, opts)

    clock += 1_000
    const sameTools = router.selectSubscription(withTools, opts)!
    assert.equal(sameTools.reason, 'cache-hit')
    assert.equal(sameTools.subscription.id, 'sub-a')

    // Tools changed (new tool added) -> different prefix -> reroute by quota instead of a cold cache-hit.
    const changedTools = makeRequest('sess-tools', 'tool turn', 'deepseek-v4.1-flash', {
      tools: [...toolsA, makeTool('write_file')],
    })
    rand = 0.5
    const afterToolChange = router.selectSubscription(changedTools, opts)!
    assert.notEqual(afterToolChange.prefixHash, first.prefixHash)
    assert.notEqual(afterToolChange.reason, 'cache-hit')
    assert.equal(afterToolChange.subscription.id, 'sub-b')
  })

  it('caps the affinity map and evicts the least-recently-used pin (P1-1)', () => {
    let clock = 12_000_000
    const quota = new QuotaManager({ resolveSecret: async () => undefined, now: () => clock })
    quota.setSnapshot({ subscriptionId: 'sub-a', status: 'ok', remainingRatio: 0.9, source: 'remote' })
    const router = new SubscriptionRouter({ quotaManager: quota, now: () => clock, random: () => 0.01 })
    const opts = makeOptions([makeSub('sub-a', 100)])

    const reqs = Array.from({ length: MAX_AFFINITY_ENTRIES }, (_, i) => makeRequest(`sess-cap-${i}`, `cap prompt ${i}`))
    for (const req of reqs) {
      clock += 100
      const sel = router.selectSubscription(req, opts)!
      router.recordSuccess(sel.subscription.id, sel.sessionKey, req.model, sel.prefixHash, opts)
    }
    assert.equal(router.activeAffinityCount(clock), MAX_AFFINITY_ENTRIES)

    // Refresh the oldest pin so it is no longer the LRU victim.
    clock += 100
    const touched = router.selectSubscription(reqs[0]!, opts)!
    assert.equal(touched.reason, 'cache-hit')
    router.recordSuccess(touched.subscription.id, touched.sessionKey, reqs[0]!.model, touched.prefixHash, opts)

    // One more distinct pin overflows the cap by exactly one entry.
    clock += 100
    const extra = makeRequest('sess-cap-overflow', 'cap overflow prompt')
    const extraSel = router.selectSubscription(extra, opts)!
    router.recordSuccess(extraSel.subscription.id, extraSel.sessionKey, extra.model, extraSel.prefixHash, opts)

    assert.equal(router.activeAffinityCount(clock), MAX_AFFINITY_ENTRIES, 'map must never exceed the hard cap')
    // The refreshed pin survives; its neighbour (now the oldest) was evicted instead.
    assert.equal(router.selectSubscription(reqs[0]!, opts)!.reason, 'cache-hit', 'refreshed pin must survive')
    assert.notEqual(router.selectSubscription(reqs[1]!, opts)!.reason, 'cache-hit', 'LRU pin must be evicted')
    assert.equal(router.selectSubscription(extra, opts)!.reason, 'cache-hit', 'newest pin must be retained')
  })
})
