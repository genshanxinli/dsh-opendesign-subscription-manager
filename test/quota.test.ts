import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions, type SubscriptionConfigEntry } from '../src/config.ts'
import { QuotaManager, formatSessionCookieHeader, parseRemoteQuotaPayload } from '../src/quota.ts'

const BASE_OPTS: PluginOptions = {
  providerName: 'OpenDesign',
  defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
  defaultProtocol: 'openai-completions',
  quotaApiBaseUrl: 'https://amr-api.open-design.ai',
  cacheTtlMs: 300_000,
  cooldownBaseMs: 60_000,
  cooldownMaxMs: 900_000,
  quotaPollIntervalMs: 120_000,
  defaultModels: DEFAULT_OPENDESIGN_MODELS,
  subscriptions: [],
}

describe('QuotaManager', () => {
  it('parses OpenDesign wallet/balance and billing/preflight tightest rolling window', () => {
    const snap = parseRemoteQuotaPayload(
      'sub-1',
      { data: { balance: 15, limit: 20, currency: 'USD' } },
      {
        allowed: true,
        windows: [
          { name: '5h', used: 80, limit: 100 },
          { name: '7d', used: 20, limit: 100 },
        ],
      },
      123456,
    )
    assert.equal(snap.status, 'ok')
    assert.equal(snap.remainingAmount, 15)
    assert.equal(snap.limitAmount, 20)
    assert.equal(snap.currency, 'USD')
    // Tightest ratio: min(15/20 = 0.75, 20/100 = 0.2) = 0.2
    assert.ok(Math.abs(snap.remainingRatio - 0.2) < 1e-9)
    assert.equal(snap.windowLabel, '5h')
  })

  it('gracefully degrades to unconfigured static weight when only inference apiKey is set', async () => {
    const sub: SubscriptionConfigEntry = {
      id: 'sub-key-only',
      name: 'Key Only',
      enabled: true,
      apiKeyRef: 'KEY_ONLY',
      weight: 100,
    }
    const qm = new QuotaManager({
      resolveSecret: async () => 'sk-test',
    })
    const snap = await qm.refreshOne(sub, BASE_OPTS)
    assert.equal(snap.status, 'unconfigured')
    assert.equal(snap.remainingRatio, 1)
    assert.equal(snap.source, 'none')
  })

  it('handles 401 from OpenDesign workspace quota endpoint without throwing', async () => {
    const sub: SubscriptionConfigEntry = {
      id: 'sub-ws',
      name: 'Workspace Sub',
      enabled: true,
      apiKeyRef: 'KEY_1',
      workspaceId: 'ws_123',
      sessionTokenRef: 'SESS_1',
      weight: 100,
    }
    const qm = new QuotaManager({
      resolveSecret: async () => 'bad-cookie',
      fetchImpl: async () => new Response('Unauthorized', { status: 401 }),
    })
    const snap = await qm.refreshOne(sub, BASE_OPTS)
    assert.equal(snap.status, 'auth_error')
    assert.equal(snap.remainingRatio, 1)
    assert.match(snap.error ?? '', /401/)
  })

  it('updates remainingRatio from inference rate-limit headers when unconfigured', () => {
    const qm = new QuotaManager({ resolveSecret: async () => undefined })
    const headers = new Headers({
      'x-ratelimit-remaining-requests': '30',
      'x-ratelimit-limit-requests': '100',
    })
    qm.observeResponseHeaders('sub-h', headers)
    const snap = qm.getSnapshot('sub-h')
    assert.equal(snap.status, 'ok')
    assert.equal(snap.source, 'headers')
    assert.ok(Math.abs(snap.remainingRatio - 0.3) < 1e-9)
  })

  it('parses real OpenDesign codingPlan 5h/7d windows and negative balanceUsd accurately', () => {
    const wallet = {
      balanceUsd: '-0.0095',
      workspaceId: 'ws_real',
    }
    const preflight = {
      schemaVersion: 1,
      balanceUsd: '-0.0095',
      codingPlan: {
        eligible: true,
        tier: 'go',
        windows: [
          {
            durationSeconds: 18000,
            usedCredits: '15276',
            limitCredits: '50000',
            remainingCredits: '34724',
            resetsAt: '2026-11-30T11:44:37.756Z',
          },
          {
            durationSeconds: 604800,
            usedCredits: '50000',
            limitCredits: '200000',
            remainingCredits: '150000',
            resetsAt: '2026-12-01T11:44:37.756Z',
          },
        ],
      },
    }

    const snap = parseRemoteQuotaPayload('sub-real', wallet, preflight, 1000)
    assert.equal(snap.status, 'ok')
    assert.equal(snap.planTier, 'go')
    assert.equal(snap.balanceUsd, -0.0095)
    assert.equal(snap.windows?.length, 2)
    assert.equal(snap.windows?.[0]?.label, '5h')
    assert.equal(snap.windows?.[1]?.label, '7d')
    assert.ok(Math.abs((snap.windows?.[0]?.remainingRatio ?? 0) - 34724 / 50000) < 1e-6)
    assert.ok(Math.abs((snap.windows?.[1]?.remainingRatio ?? 0) - 0.75) < 1e-6)
    assert.ok(Math.abs(snap.remainingRatio - 34724 / 50000) < 1e-6)
  })

  it('reports a zero ratio and keeps the previous one only when it was measured', async () => {
    const sub: SubscriptionConfigEntry = {
      id: 'sub-err',
      name: 'Error Sub',
      enabled: true,
      apiKeyRef: 'KEY_1',
      workspaceId: 'ws_err',
      sessionTokenRef: 'SESS_1',
      weight: 100,
    }
    const calls: string[] = []
    const qm = new QuotaManager({
      resolveSecret: async () => 'cookie',
      retries: 0,
      fetchImpl: async (input) => {
        calls.push(String(input))
        // DNS flake: the exact failure that used to produce `100% error`.
        throw Object.assign(new Error('getaddrinfo ENOTFOUND amr-api.open-design.ai'), { code: 'ENOTFOUND' })
      },
    })
    const snap = await qm.refreshOne(sub, BASE_OPTS)
    assert.equal(snap.status, 'error')
    // No previous measurement => no ratio is invented.
    assert.equal(snap.remainingRatio, 0)
    // One attempt per endpoint: retries are disabled and this is not transient-agnostic.
    assert.equal(calls.filter(u => u.includes('wallet/balance')).length, 1)
  })

  it('keeps the last measured ratio across a transient failure', async () => {
    const sub: SubscriptionConfigEntry = {
      id: 'sub-keep',
      name: 'Keep Sub',
      enabled: true,
      apiKeyRef: 'KEY_1',
      workspaceId: 'ws_keep',
      sessionTokenRef: 'SESS_1',
      weight: 100,
    }
    let fail = false
    const qm = new QuotaManager({
      resolveSecret: async () => 'cookie',
      retries: 0,
      fetchImpl: async (input) => {
        if (fail) throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })
        const url = String(input)
        if (url.includes('wallet/balance')) return Response.json({ data: { balance: 15, limit: 20 } })
        return Response.json({ allowed: true, windows: [{ name: '5h', used: 80, limit: 100 }] })
      },
    })
    const first = await qm.refreshOne(sub, BASE_OPTS)
    assert.equal(first.status, 'ok')
    assert.ok(Math.abs(first.remainingRatio - 0.2) < 1e-9)

    fail = true
    const second = await qm.refreshOne(sub, BASE_OPTS)
    assert.equal(second.status, 'error')
    assert.ok(Math.abs(second.remainingRatio - 0.2) < 1e-9)
  })

  it('retries transient DNS failures instead of blanking the quota panel', async () => {
    const sub: SubscriptionConfigEntry = {
      id: 'sub-retry',
      name: 'Retry Sub',
      enabled: true,
      apiKeyRef: 'KEY_1',
      workspaceId: 'ws_retry',
      sessionTokenRef: 'SESS_1',
      weight: 100,
    }
    let attempts = 0
    const qm = new QuotaManager({
      resolveSecret: async () => 'cookie',
      retries: 2,
      fetchImpl: async (input) => {
        attempts += 1
        // Fail the first two calls (wallet + preflight of attempt 1), then succeed.
        if (attempts <= 2) throw Object.assign(new Error('getaddrinfo EAI_AGAIN'), { code: 'EAI_AGAIN' })
        const url = String(input)
        if (url.includes('wallet/balance')) return Response.json({ data: { balance: 5, limit: 20 } })
        return Response.json({ allowed: true, windows: [{ name: '7d', used: 25, limit: 100 }] })
      },
    })
    const snap = await qm.refreshOne(sub, BASE_OPTS)
    assert.equal(snap.status, 'ok')
    assert.ok(attempts > 2)
  })

  it('does not retry permanent auth failures', async () => {
    const sub: SubscriptionConfigEntry = {
      id: 'sub-no-retry',
      name: 'No Retry Sub',
      enabled: true,
      apiKeyRef: 'KEY_1',
      workspaceId: 'ws_no_retry',
      sessionTokenRef: 'SESS_1',
      weight: 100,
    }
    const attempts: string[] = []
    const qm = new QuotaManager({
      resolveSecret: async () => 'cookie',
      retries: 2,
      fetchImpl: async (input) => {
        attempts.push(String(input))
        return new Response('Unauthorized', { status: 401 })
      },
    })
    const snap = await qm.refreshOne(sub, BASE_OPTS)
    assert.equal(snap.status, 'auth_error')
    // A 401 is not transient, so the wallet endpoint is hit exactly once.
    assert.equal(attempts.filter(u => u.includes('wallet/balance')).length, 1)
  })

  it('formats base64-padded session tokens with __Secure-better-auth.session_token prefix', () => {
    const tok = 'abc123.xyz+8TGSKweMx3mMC0LoXw='
    const header = formatSessionCookieHeader(tok)
    assert.equal(header, `__Secure-better-auth.session_token=${encodeURIComponent(tok)}`)
  })
})
