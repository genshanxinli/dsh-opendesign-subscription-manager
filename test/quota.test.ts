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

  it('formats base64-padded session tokens with __Secure-better-auth.session_token prefix', () => {
    const tok = 'abc123.xyz+8TGSKweMx3mMC0LoXw='
    const header = formatSessionCookieHeader(tok)
    assert.equal(header, `__Secure-better-auth.session_token=${encodeURIComponent(tok)}`)
  })
})
