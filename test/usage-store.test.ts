import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GenerateOptions, MessageId } from '@deepseek-ai/dsh-llm'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions, type SubscriptionConfigEntry } from '../src/config.ts'
import { parseRemotePricing } from '../src/protocols/discovery.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import { OpenDesignLlmAdapter } from '../src/adapter.ts'
import { SessionMetadataResolver, type SessionLike } from '../src/session-meta.ts'
import {
  UsageStore,
  calculateCost,
  parseRemoteBillingUsagePayload,
  type UsageRecord,
} from '../src/usage-store.ts'

function makeOptions(
  subs: SubscriptionConfigEntry[],
  overrides: Partial<PluginOptions> = {},
): PluginOptions {
  return {
    providerName: 'OpenDesign',
    defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
    defaultProtocol: 'openai-completions',
    quotaApiBaseUrl: 'https://amr-api.open-design.ai',
    cacheTtlMs: 300_000,
    cooldownBaseMs: 60_000,
    cooldownMaxMs: 900_000,
    quotaPollIntervalMs: 120_000,
    usageTrackingEnabled: true,
    usageLogDir: '',
    usageRetentionDays: 30,
    usageMaxRecords: 10_000,
    defaultModels: DEFAULT_OPENDESIGN_MODELS,
    subscriptions: subs,
    ...overrides,
  }
}

function makeTempLogFile(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'od-usage-test-'))
  return { dir, file: join(dir, 'records.jsonl') }
}

function makeRecord(overrides: Partial<UsageRecord> = {}): UsageRecord {
  return {
    id: `rec-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: Date.now(),
    sessionId: 'sess-1',
    sessionGroup: 'sess-1',
    isUnassignedSession: false,
    subscriptionId: 'sub-a',
    subscriptionName: 'Sub A',
    model: 'deepseek-v4.1-flash',
    reasoningEffort: 'high',
    protocol: 'openai-completions',
    routingReason: 'weighted-quota',
    attempt: 1,
    isFailover: false,
    status: 'success',
    durationMs: 420,
    ttftMs: 120,
    usage: {
      inputTokens: 1000,
      cacheReadTokens: 4000,
      cacheWriteTokens: 0,
      outputTokens: 500,
      reasoningTokens: 0,
      totalTokens: 5500,
      cacheHitRatio: 0.8,
    },
    cost: {
      total: 0.001,
      currency: 'USD',
      source: 'estimated',
    },
    quotaAtCall: {
      status: 'ok',
      source: 'remote',
      remainingRatio: 0.75,
      planTier: 'pro',
    },
    ...overrides,
  }
}

describe('calculateCost & parseRemotePricing', () => {
  it('prioritizes upstream actual cost over estimated pricing', () => {
    const cost = calculateCost(
      { inputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1_000_000 },
      { inputPer1M: 0.3, outputPer1M: 1.2, currency: 'USD' },
      { cost: 0.0042, currency: 'USD', costBreakdown: { input: 0.001, output: 0.0032 } },
    )
    assert.equal(cost.source, 'actual')
    assert.equal(cost.total, 0.0042)
    assert.equal(cost.input, 0.001)
    assert.equal(cost.output, 0.0032)
  })

  it('estimates uncached input, cache read, cache write, and output separately', () => {
    const cost = calculateCost(
      {
        inputTokens: 100_000,
        cacheReadTokens: 500_000,
        cacheWriteTokens: 200_000,
        outputTokens: 50_000,
      },
      {
        inputPer1M: 0.3,
        cacheReadPer1M: 0.006,
        cacheWritePer1M: 0.3,
        outputPer1M: 1.2,
      },
    )
    assert.equal(cost.source, 'estimated')
    assert.equal(cost.input, 0.03)
    assert.equal(cost.cacheRead, 0.003)
    assert.equal(cost.cacheWrite, 0.06)
    assert.equal(cost.output, 0.06)
    assert.equal(cost.total, 0.153)
  })

  it('falls back to unknown when no pricing or upstream cost is available', () => {
    const cost = calculateCost({
      inputTokens: 500,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      outputTokens: 100,
    })
    assert.equal(cost.source, 'unknown')
    assert.equal(cost.total, 0)
  })

  it('parses both per-token and per-1M remote pricing payloads', () => {
    const perToken = parseRemotePricing({
      prompt: '0.000003',
      completion: '0.000015',
      input_cache_read: '0.0000003',
    })
    assert.deepEqual(perToken, {
      inputPer1M: 3,
      cacheReadPer1M: 0.3,
      outputPer1M: 15,
    })

    const per1M = parseRemotePricing({
      input: 0.3,
      output: 1.2,
      cacheRead: 0.006,
      cacheWrite: 0.3,
    })
    assert.deepEqual(per1M, {
      inputPer1M: 0.3,
      cacheReadPer1M: 0.006,
      cacheWritePer1M: 0.3,
      outputPer1M: 1.2,
    })
  })
})

describe('UsageStore persistence, billing reconciliation, and queries', () => {
  it('persists JSONL, ignores corrupt lines, and prunes by retention days and maxRecords', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      const now = 1_800_000_000_000
      const oldTs = now - 40 * 86_400_000
      const freshTs = now - 60_000

      writeFileSync(
        file,
        [
          JSON.stringify(makeRecord({ id: 'old-1', timestamp: oldTs })),
          '{corrupt json line',
          JSON.stringify(makeRecord({ id: 'fresh-1', timestamp: freshTs })),
        ].join('\n') + '\n',
        'utf8',
      )

      const store = new UsageStore({
        getOptions: () => makeOptions([], { usageRetentionDays: 30, usageMaxRecords: 100 }),
        logFilePath: file,
        now: () => now,
      })
      await store.load()
      const overview = store.query()
      assert.equal(overview.totalRecordsInStore, 1)
      assert.equal(overview.records[0]?.id, 'fresh-1')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reconciles OpenDesign /billing/usage entries and learns model unitPrices', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      const baseTs = Date.parse('2026-11-30T12:39:10.000Z')
      const store = new UsageStore({
        getOptions: () => makeOptions([]),
        logFilePath: file,
        now: () => baseTs + 5000,
      })
      await store.record(makeRecord({
        id: 'local-1',
        timestamp: baseTs,
        subscriptionId: 'sub-a',
        model: 'deepseek-v4.1-flash',
        usage: {
          inputTokens: 335, // uncached: 82895 - 82560
          cacheReadTokens: 82560,
          cacheWriteTokens: 0,
          outputTokens: 1152,
          reasoningTokens: 0,
          totalTokens: 84047,
          cacheHitRatio: 82560 / 82895,
        },
        cost: { total: 0, currency: 'USD', source: 'unknown' },
      }))

      const parsed = parseRemoteBillingUsagePayload({
        workspaceId: 'ws-sanitized',
        entries: [
          {
            id: 'workspace-usage:req-uuid-1',
            type: 'model_usage',
            amountUsd: '-0.0000',
            createdAt: '2026-11-30T12:39:15.307Z',
            listChargedUsd: '0.0020',
            model: 'deepseek-v4.1-flash',
            inputTokens: 82895,
            outputTokens: 1152,
            cacheReadTokens: 82560,
            cacheWriteTokens: null,
            usageType: 'design_plan',
            designPlanContribution: { multiplier: 0.5, amountUsd: '0.0010' },
            unitPrices: { input: 0.3, output: 1.2, cacheRead: 0.006, cacheWrite: 0.3 },
          },
        ],
        hasMore: false,
      })

      assert.equal(parsed.entries.length, 1)
      const res = await store.reconcileRemoteEntries('sub-a', parsed.entries)
      assert.equal(res.matched, 1)
      assert.equal(res.learnedModels, 1)
      assert.deepEqual(store.getLearnedPricing('deepseek-v4.1-flash'), {
        inputPer1M: 0.3,
        cacheReadPer1M: 0.006,
        cacheWritePer1M: 0.3,
        outputPer1M: 1.2,
        currency: 'USD',
      })

      const q = store.query()
      assert.equal(q.totals.totalCost, 0.002)
      assert.equal(q.totals.reconciledCost, 0.002)
      assert.equal(q.totals.walletChargedUsd, 0)
      assert.equal(q.totals.planContributionUsd, 0.001)
      assert.equal(q.records[0]?.cost.source, 'reconciled')
      assert.equal(q.records[0]?.cost.usageType, 'design_plan')

      // Reload from disk and verify reconciled cost persisted
      const reloaded = new UsageStore({
        getOptions: () => makeOptions([]),
        logFilePath: file,
        now: () => baseTs + 5000,
      })
      await reloaded.load()
      assert.equal(reloaded.query().records[0]?.cost.source, 'reconciled')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('reprices unknown historical records from the fallback price table on load', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      const unknownRecord = makeRecord({
        id: 'unpriced-1',
        model: 'deepseek-v4.1-flash',
        usage: { inputTokens: 1_000_000, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 1_000_000, reasoningTokens: 0 },
        cost: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0, currency: 'USD', source: 'unknown' },
      })
      writeFileSync(file, `${JSON.stringify(unknownRecord)}\n`, 'utf8')

      const store = new UsageStore({
        getOptions: () => makeOptions([]),
        logFilePath: file,
        getFallbackPricing: () => ({ inputPer1M: 0.3, cacheReadPer1M: 0.006, cacheWritePer1M: 0.3, outputPer1M: 1.2 }),
      })
      await store.load()

      const rec = store.query().records[0]!
      assert.equal(rec.cost.source, 'estimated')
      assert.ok(Math.abs(rec.cost.total - 1.5) < 1e-9)
      // The rewrite must be durable, not just in memory.
      const persisted = JSON.parse(readFileSync(file, 'utf8').trim()) as UsageRecord
      assert.equal(persisted.cost.source, 'estimated')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('leaves reconciled and failure records untouched when repricing history', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      const reconciled = makeRecord({
        id: 'recon-1',
        cost: { input: 0.1, cacheRead: 0, cacheWrite: 0, output: 0.2, total: 0.3, currency: 'USD', source: 'reconciled', walletChargedUsd: 0 },
      })
      const failed = makeRecord({
        id: 'fail-1',
        status: 'error',
        cost: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, total: 0, currency: 'USD', source: 'unknown' },
      })
      writeFileSync(file, `${JSON.stringify(reconciled)}\n${JSON.stringify(failed)}\n`, 'utf8')

      const store = new UsageStore({
        getOptions: () => makeOptions([]),
        logFilePath: file,
        getFallbackPricing: () => ({ inputPer1M: 0.3, cacheReadPer1M: 0.006, cacheWritePer1M: 0.3, outputPer1M: 1.2 }),
      })
      await store.load()

      const records = store.query().records
      assert.equal(records.find(r => r.id === 'recon-1')?.cost.source, 'reconciled')
      assert.equal(records.find(r => r.id === 'fail-1')?.cost.source, 'unknown')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('persists learned pricing so a restarted store keeps billing-derived rates', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      const first = new UsageStore({
        getOptions: () => makeOptions([], { usageRetentionDays: 0, usageMaxRecords: 0 }),
        logFilePath: file,
      })
      await first.load()
      first.learnPricing('claude-haiku-5.5', {
        inputPer1M: 0.1,
        cacheReadPer1M: 0.01,
        cacheWritePer1M: 0.125,
        outputPer1M: 0.5,
      })
      await first.flushWrites()

      const second = new UsageStore({
        getOptions: () => makeOptions([]),
        logFilePath: file,
      })
      // Simulates a fresh process: the in-memory map starts empty.
      await second.load()
      assert.deepEqual(second.getLearnedPricing('claude-haiku-5.5'), {
        inputPer1M: 0.1,
        cacheReadPer1M: 0.01,
        cacheWritePer1M: 0.125,
        outputPer1M: 0.5,
      })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aggregates by session/subscription/model, exports CSV/JSON, and clears records', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      const store = new UsageStore({
        getOptions: () => makeOptions([]),
        logFilePath: file,
      })
      await store.record(makeRecord({
        id: 'r1',
        sessionId: 's-1',
        sessionGroup: 's-1',
        subscriptionId: 'sub-a',
        subscriptionName: 'Sub A',
        model: 'deepseek-v4.1-flash',
        cost: { total: 0.01, currency: 'USD', source: 'estimated' },
      }))
      await store.record(makeRecord({
        id: 'r2',
        sessionId: undefined,
        sessionGroup: 'aux:title',
        isUnassignedSession: true,
        purpose: 'title',
        subscriptionId: 'sub-b',
        subscriptionName: 'Sub B',
        model: 'claude-sonnet-4-5',
        cost: { total: 0.02, currency: 'USD', source: 'actual' },
      }))

      const full = store.query()
      assert.equal(full.bySession.length, 2)
      assert.equal(full.bySubscription.length, 2)
      assert.equal(full.byModel.length, 2)
      assert.equal(full.totals.totalCost, 0.03)

      const onlyAssigned = store.query({ includeUnassigned: false })
      assert.equal(onlyAssigned.filteredCount, 1)
      assert.equal(onlyAssigned.bySession[0]?.sessionGroup, 's-1')

      const csv = store.exportRecords('csv')
      assert.ok(csv.includes('sessionGroup'))
      assert.ok(csv.includes('aux:title'))

      const cleared = await store.clear({ sessionGroup: 'aux:title' })
      assert.equal(cleared.removed, 1)
      assert.equal(cleared.remaining, 1)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('OpenDesignLlmAdapter usage instrumentation', () => {
  it('records failover failure attempt and subsequent success with session & purpose metadata', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      const subs: SubscriptionConfigEntry[] = [
        { id: 'sub-fail', name: 'Fail Sub', enabled: true, apiKeyRef: 'KEY_FAIL', weight: 100 },
        { id: 'sub-ok', name: 'OK Sub', enabled: true, apiKeyRef: 'KEY_OK', weight: 1 },
      ]
      const options = makeOptions(subs, {
        defaultModels: [
          {
            id: 'deepseek-v4.1-flash',
            pricing: { inputPer1M: 0.3, cacheReadPer1M: 0.006, outputPer1M: 1.2, currency: 'USD' },
          },
        ],
      })
      const quotaManager = new QuotaManager({ resolveSecret: async () => undefined })
      const router = new SubscriptionRouter({ quotaManager, random: () => 0.1 })
      const usageStore = new UsageStore({ getOptions: () => options, logFilePath: file })

      const fakeFetch: typeof fetch = async () => {
        const sse = [
          'data: {"id":"req-123","choices":[{"delta":{"content":"Hi"}}]}\n\n',
          'data: {"id":"req-123","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1000,"completion_tokens":100,"prompt_tokens_details":{"cached_tokens":800}}}\n\n',
          'data: [DONE]\n\n',
        ].join('')
        return new Response(sse, {
          status: 200,
          headers: { 'content-type': 'text/event-stream' },
        })
      }

      const adapter = new OpenDesignLlmAdapter({
        getOptions: () => options,
        resolveSecret: async (ref) => (ref === 'KEY_OK' ? 'sk-ok' : undefined),
        quotaManager,
        router,
        usageStore,
        fetchImpl: fakeFetch,
      })

      const req: GenerateOptions = {
        provider: 'opendesign',
        model: 'deepseek-v4.1-flash',
        reasoningEffort: 'high' as GenerateOptions['reasoningEffort'],
        sessionId: 'chat-session-42' as GenerateOptions['sessionId'],
        messages: [
          {
            id: 'm1' as MessageId,
            role: 'user',
            content: [{ type: 'text', text: 'hello' }],
            source: { kind: 'user' },
          },
        ],
      }

      const chunks = []
      for await (const chunk of adapter.stream(req)) {
        chunks.push(chunk)
      }
      assert.ok(chunks.some(c => c.type === 'finish'))

      // Wait briefly for fire-and-forget record() promise
      await new Promise(resolve => setTimeout(resolve, 20))

      const overview = usageStore.query()
      assert.equal(overview.filteredCount, 2)
      const sessionCalls = usageStore.getSessionRecords('chat-session-42')
      assert.equal(sessionCalls.length, 2)

      const okCall = sessionCalls.find(c => c.status === 'success')!
      const failCall = sessionCalls.find(c => c.status === 'error')!
      assert.equal(failCall.httpStatus, 401)
      assert.equal(failCall.cost.total, 0)
      assert.equal(okCall.isFailover, true)
      assert.equal(okCall.attempt, 2)
      assert.equal(okCall.providerRequestId, 'req-123')
      assert.equal(okCall.usage.inputTokens, 200)
      assert.equal(okCall.usage.cacheReadTokens, 800)
      assert.equal(okCall.usage.outputTokens, 100)
      assert.equal(okCall.cost.source, 'estimated')
      assert.ok(okCall.cost.total > 0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('captures session lineage, subagent info, title, and workspace snapshots via resolveSessionContext', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      const subs: SubscriptionConfigEntry[] = [
        { id: 'sub-ok', name: 'OK Sub', enabled: true, apiKeyRef: 'KEY_OK', weight: 10 },
      ]
      const options = makeOptions(subs)
      const quotaManager = new QuotaManager({ resolveSecret: async () => undefined })
      const router = new SubscriptionRouter({ quotaManager, random: () => 0.1 })
      const usageStore = new UsageStore({ getOptions: () => options, logFilePath: file })

      const fakeFetch: typeof fetch = async () => {
        const sse = [
          'data: {"id":"req-sub-1","choices":[{"delta":{"content":"Done"}}]}\n\n',
          'data: {"id":"req-sub-1","choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":100,"completion_tokens":20}}\n\n',
          'data: [DONE]\n\n',
        ].join('')
        return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } })
      }

      const adapter = new OpenDesignLlmAdapter({
        getOptions: () => options,
        resolveSecret: async () => 'sk-ok',
        quotaManager,
        router,
        usageStore,
        fetchImpl: fakeFetch,
        resolveSessionContext: (id) => ({
          sessionId: id,
          parentSessionId: 'session-root-1',
          rootSessionId: 'session-root-1',
          sessionOrigin: 'subagent',
          delegationDepth: 1,
          subagentName: 'agent-1',
          subagentLabel: 'Inspect logs',
          sessionTitle: 'Subagent task',
          workspaceId: 'ws-1',
          workspaceTitle: 'PLM-CLI',
        }),
      })

      const req: GenerateOptions = {
        provider: 'opendesign',
        model: 'deepseek-v4.1-flash',
        sessionId: 'child-uuid-1' as GenerateOptions['sessionId'],
        messages: [
          {
            id: 'm1' as MessageId,
            role: 'user',
            content: [{ type: 'text', text: 'check' }],
            source: { kind: 'user' },
          },
        ],
      }

      for await (const _chunk of adapter.stream(req)) {
        // consume
      }
      await new Promise(resolve => setTimeout(resolve, 20))

      const calls = usageStore.getSessionRecords('child-uuid-1', { sessionId: 'child-uuid-1' })
      assert.equal(calls.length, 1)
      assert.equal(calls[0]?.parentSessionId, 'session-root-1')
      assert.equal(calls[0]?.rootSessionId, 'session-root-1')
      assert.equal(calls[0]?.sessionOrigin, 'subagent')
      assert.equal(calls[0]?.delegationDepth, 1)
      assert.equal(calls[0]?.subagentName, 'agent-1')
      assert.equal(calls[0]?.subagentLabel, 'Inspect logs')
      assert.equal(calls[0]?.workspaceTitle, 'PLM-CLI')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('Subagent hierarchy rollup, metadata backfill, search & export', () => {
  it('rolls up nested subagents under root session while keeping own and side sessions separate', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      const t0 = 1_700_000_000_000
      const store = new UsageStore({
        getOptions: () => makeOptions([]),
        logFilePath: file,
        now: () => t0 + 10_000,
      })

      // Main session own calls (2)
      await store.record(makeRecord({
        id: 'm-1',
        timestamp: t0 + 1000,
        sessionId: 'root-1',
        sessionGroup: 'root-1',
        rootSessionId: 'root-1',
        sessionTitle: 'Fix login flow',
        workspaceId: 'ws-1',
        workspaceTitle: 'my-app',
        subscriptionId: 'sub-a',
        subscriptionName: 'Sub A',
        model: 'deepseek-v4.1-flash',
        usage: { inputTokens: 100, cacheReadTokens: 200, cacheWriteTokens: 0, outputTokens: 50, reasoningTokens: 0, totalTokens: 350, cacheHitRatio: 200 / 300 },
        cost: { total: 0.01, currency: 'USD', source: 'estimated' },
      }))

      // Level-1 subagent call
      await store.record(makeRecord({
        id: 'c1-1',
        timestamp: t0 + 2000,
        sessionId: 'sub-1',
        sessionGroup: 'sub-1',
        parentSessionId: 'root-1',
        rootSessionId: 'root-1',
        sessionOrigin: 'subagent',
        delegationDepth: 1,
        subagentName: 'agent-1',
        subagentLabel: 'Scan auth files',
        workspaceId: 'ws-1',
        workspaceTitle: 'my-app',
        subscriptionId: 'sub-b',
        subscriptionName: 'Sub B',
        model: 'claude-sonnet-4-5',
        status: 'error',
        usage: { inputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 20, reasoningTokens: 0, totalTokens: 320, cacheHitRatio: 0 },
        cost: { total: 0.02, currency: 'USD', source: 'actual' },
      }))

      // Level-2 nested subagent call (child of sub-1)
      await store.record(makeRecord({
        id: 'c2-1',
        timestamp: t0 + 3000,
        sessionId: 'sub-2',
        sessionGroup: 'sub-2',
        parentSessionId: 'sub-1',
        rootSessionId: 'root-1',
        sessionOrigin: 'subagent',
        delegationDepth: 2,
        subagentName: 'agent-2',
        subagentLabel: 'Parse JWT helper',
        workspaceId: 'ws-1',
        workspaceTitle: 'my-app',
        subscriptionId: 'sub-a',
        subscriptionName: 'Sub A',
        model: 'deepseek-v4.1-flash',
        usage: { inputTokens: 50, cacheReadTokens: 450, cacheWriteTokens: 0, outputTokens: 100, reasoningTokens: 0, totalTokens: 600, cacheHitRatio: 0.9 },
        cost: { total: 0.005, currency: 'USD', source: 'estimated' },
      }))

      // Side conversation (must NOT be merged into root-1)
      await store.record(makeRecord({
        id: 'side-1',
        timestamp: t0 + 4000,
        sessionId: 'side-1',
        sessionGroup: 'side-1',
        parentSessionId: 'root-1',
        rootSessionId: 'side-1',
        sessionOrigin: 'side',
        sessionTitle: 'Side question',
        workspaceTitle: 'my-app',
        cost: { total: 0.003, currency: 'USD', source: 'estimated' },
      }))

      const overview = store.query()
      assert.equal(overview.totals.sessionCount, 2)
      assert.equal(overview.bySession.length, 2)

      const rootSummary = overview.bySession.find(s => s.sessionGroup === 'root-1')!
      assert.ok(rootSummary)
      assert.equal(rootSummary.sessionTitle, 'Fix login flow')
      assert.equal(rootSummary.workspaceTitle, 'my-app')
      assert.equal(rootSummary.requests, 3)
      assert.equal(rootSummary.failures, 1)
      assert.equal(rootSummary.totalTokens, 350 + 320 + 600)
      assert.equal(rootSummary.totalCost, 0.035)
      assert.deepEqual([...rootSummary.models].sort(), ['claude-sonnet-4-5', 'deepseek-v4.1-flash'])
      assert.deepEqual([...rootSummary.subscriptions].sort(), ['Sub A', 'Sub B'])

      // Own breakdown
      assert.equal(rootSummary.own.requests, 1)
      assert.equal(rootSummary.own.totalTokens, 350)
      assert.equal(rootSummary.own.totalCost, 0.01)

      // Children breakdown consistency
      assert.equal(rootSummary.children.length, 2)
      assert.equal(rootSummary.children[0]?.sessionId, 'sub-1')
      assert.equal(rootSummary.children[0]?.subagentName, 'agent-1')
      assert.equal(rootSummary.children[0]?.subagentLabel, 'Scan auth files')
      assert.equal(rootSummary.children[0]?.delegationDepth, 1)
      assert.equal(rootSummary.children[1]?.sessionId, 'sub-2')
      assert.equal(rootSummary.children[1]?.parentSessionId, 'sub-1')
      assert.equal(rootSummary.children[1]?.delegationDepth, 2)

      const sumChildReq = rootSummary.children.reduce((n, c) => n + c.requests, 0)
      const sumChildTok = rootSummary.children.reduce((n, c) => n + c.totalTokens, 0)
      assert.equal(rootSummary.requests, rootSummary.own.requests + sumChildReq)
      assert.equal(rootSummary.totalTokens, rootSummary.own.totalTokens + sumChildTok)

      // Exact vs includeChildren queries
      assert.equal(store.getSessionRecords('root-1', { sessionId: 'root-1' }).length, 1)
      assert.equal(store.getSessionRecords('sub-1', { sessionId: 'sub-1' }).length, 1)
      assert.equal(store.getSessionRecords('root-1', { includeChildren: true }).length, 3)

      // Search by subagentLabel, subagentName, sessionTitle, workspaceTitle
      assert.equal(store.query({ search: 'Parse JWT' }).filteredCount, 1)
      assert.equal(store.query({ search: 'agent-1' }).filteredCount, 1)
      assert.equal(store.query({ search: 'Fix login' }).filteredCount, 1)
      assert.equal(store.query({ search: 'my-app' }).filteredCount, 4)

      // Export columns
      const csv = store.exportRecords('csv')
      const headerLine = csv.split('\r\n')[0]!
      for (const col of ['rootSessionId', 'parentSessionId', 'sessionOrigin', 'sessionTitle', 'workspaceTitle', 'subagentName', 'subagentLabel']) {
        assert.ok(headerLine.includes(col), `CSV missing column ${col}`)
      }
      assert.ok(csv.includes('Scan auth files'))
      assert.ok(csv.includes('Fix login flow'))
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('backfills cold legacy records via SessionMetadataResolver (projectionCache + persistence + query)', async () => {
    const { dir, file } = makeTempLogFile()
    try {
      // Legacy JSONL records without any lineage, title, or workspace fields
      writeFileSync(
        file,
        [
          JSON.stringify(makeRecord({
            id: 'old-main',
            sessionId: 'sess-main',
            sessionGroup: 'sess-main',
            cost: { total: 0.01, currency: 'USD', source: 'estimated' },
          })),
          JSON.stringify(makeRecord({
            id: 'old-sub',
            sessionId: 'child-uuid',
            sessionGroup: 'child-uuid',
            cost: { total: 0.02, currency: 'USD', source: 'estimated' },
          })),
        ].join('\n') + '\n',
        'utf8',
      )

      let observeCalls = 0
      const resolver = new SessionMetadataResolver({
        getSessions: () => ({ get: () => undefined }),
        getSessionPersistence: () => ({
          stat: async (id) => {
            if (id === 'sess-main') {
              return { header: { id: 'sess-main', cwd: '/work/proj-alpha' } }
            }
            if (id === 'child-uuid') {
              return {
                header: {
                  id: 'child-uuid',
                  origin: 'subagent',
                  parentSession: 'sess-main',
                  delegationDepth: 1,
                },
              }
            }
            return undefined
          },
        }),
        getSessionProjectionCache: () => ({
          cachedSnapshot: (header, keys) => {
            if (header.id === 'sess-main' && keys?.includes('title')) {
              return { values: { title: 'Cached Main Title' } }
            }
            return undefined
          },
        }),
        getSessionQuery: () => ({
          readTitle: async () => undefined,
          observeSession: async (id) => {
            observeCalls += 1
            if (id === 'child-uuid') {
              return {
                header: { id },
                projections: { values: { subagent: { mode: 'continuable', label: 'Audit DB' } } },
              }
            }
            if (id === 'sess-main') {
              return {
                header: { id },
                projections: {
                  values: {
                    subagentCatalog: [{ id: 'child-uuid', mode: 'continuable', label: 'Audit DB', name: 'db-auditor' }],
                  },
                },
              }
            }
            return { header: { id } }
          },
        }),
        getWorkspaceRegistry: () => ({
          list: () => [
            { id: 'ws-alpha', path: '/work/proj-alpha', title: 'proj-alpha', sessionIds: ['sess-main'] },
          ],
          archivedSessionIds: [],
        }),
      })

      const store = new UsageStore({
        getOptions: () => makeOptions([]),
        logFilePath: file,
        resolveSessionMetadata: id => resolver.resolveAsync(id),
        resolveSessionMetadataSync: id => resolver.resolveSync(id),
      })
      await store.load()

      const overview = await store.queryAsync()
      assert.equal(overview.bySession.length, 1)
      const root = overview.bySession[0]!
      assert.equal(root.sessionGroup, 'sess-main')
      assert.equal(root.sessionTitle, 'Cached Main Title')
      assert.equal(root.workspaceTitle, 'proj-alpha')
      assert.equal(root.canOpen, true)
      assert.equal(root.own.requests, 1)
      assert.equal(root.children.length, 1)
      assert.equal(root.children[0]?.subagentName, 'db-auditor')
      assert.equal(root.children[0]?.subagentLabel, 'Audit DB')
      assert.equal(root.children[0]?.canOpen, true)

      // Second query hits cache without re-observing disk
      const prevObserveCalls = observeCalls
      await store.queryAsync()
      assert.equal(observeCalls, prevObserveCalls)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('resolves hot session titles, workspace fallback from cwd, and archived canOpen=false', async () => {
    const hotMain: SessionLike = {
      id: 'hot-main',
      header: { id: 'hot-main', cwd: '/tmp/my-sandbox' },
    }
    const hotArchived: SessionLike = {
      id: 'hot-arch',
      header: { id: 'hot-arch', cwd: '/tmp/old-proj' },
    }
    let currentTitle = 'Initial Title'

    const resolver = new SessionMetadataResolver({
      getSessions: () => ({
        get: (id) => (id === 'hot-main' ? hotMain : id === 'hot-arch' ? hotArchived : undefined),
      }),
      getSessionProjections: () => ({
        snapshot: (s, keys) => {
          if (s.id === 'hot-main' && keys?.includes('title')) {
            return { values: { title: currentTitle } }
          }
          return { values: {} }
        },
      }),
      getWorkspaceRegistry: () => ({
        list: () => [],
        archivedSessionIds: ['hot-arch'],
      }),
    })

    const m1 = resolver.resolveSync('hot-main')!
    assert.equal(m1.sessionTitle, 'Initial Title')
    assert.equal(m1.workspaceTitle, 'my-sandbox')
    assert.equal(m1.canOpen, true)

    currentTitle = 'Updated LLM Title'
    resolver.onSessionTitleUpdated('hot-main', currentTitle)
    assert.equal(resolver.resolveSync('hot-main')?.sessionTitle, 'Updated LLM Title')

    const m2 = resolver.resolveSync('hot-arch')!
    assert.equal(m2.canOpen, false)
  })
})
