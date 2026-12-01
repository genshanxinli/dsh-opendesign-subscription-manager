import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { GenerateOptions, MessageId } from '@deepseek-ai/dsh-llm'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions, type SubscriptionConfigEntry } from '../src/config.ts'
import { parseRemotePricing } from '../src/protocols/discovery.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import { OpenDesignLlmAdapter } from '../src/adapter.ts'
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
})
