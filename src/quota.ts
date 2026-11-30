import type { PluginOptions, SubscriptionConfigEntry } from './config.ts'
import { normalizeBaseUrl } from './config.ts'

export type QuotaStatus = 'ok' | 'unconfigured' | 'auth_error' | 'error'

export interface QuotaSnapshot {
  readonly subscriptionId: string
  readonly status: QuotaStatus
  /** Remaining ratio in [0, 1]. `1` when unconfigured (degrades to static baseWeight). */
  readonly remainingRatio: number
  /** Remaining balance/credits when reported by remote API. */
  readonly remainingAmount?: number
  /** Total/limit balance/credits when reported by remote API. */
  readonly limitAmount?: number
  readonly currency?: string
  readonly windowLabel?: string
  readonly resetAt?: number
  readonly lastUpdatedAt?: number
  readonly source: 'remote' | 'headers' | 'none'
  readonly error?: string
}

export type ResolveSecret = (ref: string) => Promise<string | undefined>

export interface QuotaManagerOptions {
  resolveSecret: ResolveSecret
  fetchImpl?: typeof fetch
  now?: () => number
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(0, Math.min(1, value))
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

function pickNumber(obj: Record<string, unknown>, keys: readonly string[]): number | undefined {
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'number' && Number.isFinite(val)) return val
    if (typeof val === 'string' && val.trim() !== '') {
      const parsed = Number(val)
      if (Number.isFinite(parsed)) return parsed
    }
  }
  return undefined
}

function pickString(obj: Record<string, unknown>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim() !== '') return val.trim()
  }
  return undefined
}

/**
 * Parse OpenDesign wallet/balance, billing/preflight, or generic quota JSON payloads.
 * Supports:
 * - `{ balance, limit }` / `{ remaining, total }` / `{ available, quota }`
 * - `{ data: { ... } }` envelopes
 * - `{ windows: [{ name, remainingRatio | used, limit, resetAt }] }`
 * - `{ allowed: false }` or `remaining <= 0` -> ratio 0
 */
export function parseRemoteQuotaPayload(
  subscriptionId: string,
  walletPayload: unknown,
  preflightPayload: unknown,
  now: number,
): QuotaSnapshot {
  const walletRoot = asRecord(walletPayload)
  const walletData = asRecord(walletRoot?.data) ?? walletRoot
  const preflightRoot = asRecord(preflightPayload)
  const preflightData = asRecord(preflightRoot?.data) ?? preflightRoot

  const combined: Record<string, unknown> = {
    ...walletData,
    ...preflightData,
  }

  let remainingAmount = pickNumber(combined, [
    'remaining', 'remainingBalance', 'remainingCredits', 'available', 'availableCredits',
    'balance', 'credits', 'walletBalance',
  ])
  let limitAmount = pickNumber(combined, [
    'limit', 'total', 'totalCredits', 'quota', 'planLimit', 'monthlyLimit', 'allowance',
  ])
  const usedAmount = pickNumber(combined, ['used', 'consumed', 'usage', 'spent'])

  if (remainingAmount === undefined && limitAmount !== undefined && usedAmount !== undefined) {
    remainingAmount = Math.max(0, limitAmount - usedAmount)
  }
  if (limitAmount === undefined && remainingAmount !== undefined && usedAmount !== undefined) {
    limitAmount = Math.max(remainingAmount, remainingAmount + usedAmount)
  }

  let ratio = pickNumber(combined, ['remainingRatio', 'remaining_ratio', 'ratio'])
  if (ratio !== undefined && ratio > 1 && ratio <= 100) {
    ratio = ratio / 100
  }

  // Check rolling windows (e.g. 5h / 7d coding plan quotas) and take the tightest remaining ratio.
  let windowLabel: string | undefined
  let resetAt: number | undefined
  const windowsRaw = combined.windows ?? combined.quotas ?? combined.limits
  if (Array.isArray(windowsRaw) && windowsRaw.length > 0) {
    let tightest = 1
    for (const item of windowsRaw) {
      const win = asRecord(item)
      if (!win) continue
      const wLimit = pickNumber(win, ['limit', 'total', 'max'])
      const wUsed = pickNumber(win, ['used', 'consumed'])
      let wRem = pickNumber(win, ['remaining', 'available'])
      if (wRem === undefined && wLimit !== undefined && wUsed !== undefined) {
        wRem = Math.max(0, wLimit - wUsed)
      }
      let wRatio = pickNumber(win, ['remainingRatio', 'remaining_ratio'])
      if (wRatio === undefined && wRem !== undefined && wLimit !== undefined && wLimit > 0) {
        wRatio = wRem / wLimit
      }
      if (wRatio !== undefined && wRatio < tightest) {
        tightest = clampRatio(wRatio)
        windowLabel = pickString(win, ['label', 'name', 'window', 'period'])
        const rawReset = pickNumber(win, ['resetAt', 'resetsAt', 'reset_at'])
        if (rawReset !== undefined) {
          resetAt = rawReset < 1e12 ? rawReset * 1000 : rawReset
        }
      }
    }
    ratio = ratio === undefined ? tightest : Math.min(clampRatio(ratio), tightest)
  }

  if (ratio === undefined) {
    if (remainingAmount !== undefined && limitAmount !== undefined && limitAmount > 0) {
      ratio = remainingAmount / limitAmount
    } else if (remainingAmount !== undefined) {
      ratio = remainingAmount > 0 ? 1 : 0
    } else {
      ratio = 1
    }
  }

  if (combined.allowed === false || combined.exhausted === true) {
    ratio = 0
  }

  const currency = pickString(combined, ['currency', 'unit'])
  const rawReset = pickNumber(combined, ['resetAt', 'resetsAt', 'reset_at'])
  if (resetAt === undefined && rawReset !== undefined) {
    resetAt = rawReset < 1e12 ? rawReset * 1000 : rawReset
  }

  return {
    subscriptionId,
    status: 'ok',
    remainingRatio: clampRatio(ratio),
    ...(remainingAmount === undefined ? {} : { remainingAmount }),
    ...(limitAmount === undefined ? {} : { limitAmount }),
    ...(currency === undefined ? {} : { currency }),
    ...(windowLabel === undefined ? {} : { windowLabel }),
    ...(resetAt === undefined ? {} : { resetAt }),
    lastUpdatedAt: now,
    source: 'remote',
  }
}

export class QuotaManager {
  private readonly snapshots = new Map<string, QuotaSnapshot>()
  private readonly resolveSecret: ResolveSecret
  private readonly fetchImpl: typeof fetch
  private readonly now: () => number

  constructor(options: QuotaManagerOptions) {
    this.resolveSecret = options.resolveSecret
    this.fetchImpl = options.fetchImpl ?? fetch
    this.now = options.now ?? (() => Date.now())
  }

  getSnapshot(subscriptionId: string): QuotaSnapshot {
    return this.snapshots.get(subscriptionId) ?? {
      subscriptionId,
      status: 'unconfigured',
      remainingRatio: 1,
      source: 'none',
    }
  }

  getAllSnapshots(subscriptions: readonly SubscriptionConfigEntry[]): QuotaSnapshot[] {
    return subscriptions.map(sub => this.getSnapshot(sub.id))
  }

  setSnapshot(snapshot: QuotaSnapshot): void {
    this.snapshots.set(snapshot.subscriptionId, snapshot)
  }

  /**
   * Update runtime rate-limit/remaining ratio from inference response headers
   * when remote account quota is not configured.
   */
  observeResponseHeaders(subscriptionId: string, headers: Headers): void {
    const remainingStr = headers.get('x-ratelimit-remaining-requests')
      ?? headers.get('x-ratelimit-remaining-tokens')
      ?? headers.get('anthropic-ratelimit-tokens-remaining')
    const limitStr = headers.get('x-ratelimit-limit-requests')
      ?? headers.get('x-ratelimit-limit-tokens')
      ?? headers.get('anthropic-ratelimit-tokens-limit')

    if (!remainingStr || !limitStr) return
    const remaining = Number(remainingStr)
    const limit = Number(limitStr)
    if (!Number.isFinite(remaining) || !Number.isFinite(limit) || limit <= 0) return

    const existing = this.snapshots.get(subscriptionId)
    if (existing?.source === 'remote' && existing.status === 'ok') {
      // Keep authoritative remote balance if available, unless headers hit 0.
      if (remaining > 0) return
    }

    this.snapshots.set(subscriptionId, {
      subscriptionId,
      status: 'ok',
      remainingRatio: clampRatio(remaining / limit),
      remainingAmount: remaining,
      limitAmount: limit,
      lastUpdatedAt: this.now(),
      source: 'headers',
    })
  }

  async refreshAll(options: PluginOptions, signal?: AbortSignal): Promise<QuotaSnapshot[]> {
    const tasks = options.subscriptions
      .filter(sub => sub.enabled)
      .map(sub => this.refreshOne(sub, options, signal))
    return Promise.all(tasks)
  }

  async refreshOne(
    sub: SubscriptionConfigEntry,
    options: PluginOptions,
    signal?: AbortSignal,
  ): Promise<QuotaSnapshot> {
    const now = this.now()
    const hasCustomUrl = Boolean(sub.quotaUrl?.trim())
    const hasWorkspace = Boolean(sub.workspaceId?.trim())
    const hasTokenRef = Boolean(sub.sessionTokenRef?.trim())

    if (!hasCustomUrl && (!hasWorkspace || !hasTokenRef)) {
      const existing = this.snapshots.get(sub.id)
      const fallback: QuotaSnapshot = existing?.source === 'headers'
        ? existing
        : {
            subscriptionId: sub.id,
            status: 'unconfigured',
            remainingRatio: 1,
            lastUpdatedAt: now,
            source: 'none',
          }
      this.snapshots.set(sub.id, fallback)
      return fallback
    }

    const token = hasTokenRef && sub.sessionTokenRef
      ? await this.resolveSecret(sub.sessionTokenRef)
      : await this.resolveSecret(sub.apiKeyRef)

    if (!token) {
      const snap: QuotaSnapshot = {
        subscriptionId: sub.id,
        status: 'auth_error',
        remainingRatio: 1,
        lastUpdatedAt: now,
        source: 'none',
        error: hasTokenRef
          ? `Missing session token credential "${sub.sessionTokenRef}"`
          : `Missing credential "${sub.apiKeyRef}"`,
      }
      this.snapshots.set(sub.id, snap)
      return snap
    }

    const headers: Record<string, string> = { accept: 'application/json' }
    if (sub.quotaAuthHeader?.trim()) {
      const headerName = sub.quotaAuthHeader.trim()
      headers[headerName] = headerName.toLowerCase() === 'authorization' && !token.startsWith('Bearer ')
        ? `Bearer ${token}`
        : token
    } else if (hasTokenRef) {
      headers.cookie = token.includes('__Secure-better-auth.session_token=')
        ? token
        : `__Secure-better-auth.session_token=${token}`
      headers.authorization = `Bearer ${token}`
    } else {
      headers.authorization = `Bearer ${token}`
    }

    try {
      if (hasCustomUrl && sub.quotaUrl) {
        const res = await this.fetchImpl(sub.quotaUrl.trim(), { headers, signal })
        if (res.status === 401 || res.status === 403) {
          const snap: QuotaSnapshot = {
            subscriptionId: sub.id,
            status: 'auth_error',
            remainingRatio: 1,
            lastUpdatedAt: now,
            source: 'none',
            error: `HTTP ${res.status} from quota endpoint`,
          }
          this.snapshots.set(sub.id, snap)
          return snap
        }
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} ${res.statusText}`.trim())
        }
        const payload: unknown = await res.json()
        const snap = parseRemoteQuotaPayload(sub.id, payload, undefined, now)
        this.snapshots.set(sub.id, snap)
        return snap
      }

      const apiBase = normalizeBaseUrl(options.quotaApiBaseUrl)
      const wsId = encodeURIComponent(sub.workspaceId!.trim())
      const [walletRes, preflightRes] = await Promise.all([
        this.fetchImpl(`${apiBase}/api/v1/workspaces/${wsId}/wallet/balance`, { headers, signal }),
        this.fetchImpl(`${apiBase}/api/v1/workspaces/${wsId}/billing/preflight`, { headers, signal }).catch(() => undefined),
      ])

      if (walletRes.status === 401 || walletRes.status === 403) {
        const snap: QuotaSnapshot = {
          subscriptionId: sub.id,
          status: 'auth_error',
          remainingRatio: 1,
          lastUpdatedAt: now,
          source: 'none',
          error: `HTTP ${walletRes.status}: session token rejected by OpenDesign account API`,
        }
        this.snapshots.set(sub.id, snap)
        return snap
      }
      if (!walletRes.ok) {
        throw new Error(`HTTP ${walletRes.status} from wallet/balance`)
      }

      const walletPayload: unknown = await walletRes.json()
      const preflightPayload: unknown = preflightRes?.ok ? await preflightRes.json() : undefined
      const snap = parseRemoteQuotaPayload(sub.id, walletPayload, preflightPayload, now)
      this.snapshots.set(sub.id, snap)
      return snap
    } catch (error) {
      const previous = this.snapshots.get(sub.id)
      const snap: QuotaSnapshot = {
        subscriptionId: sub.id,
        status: 'error',
        remainingRatio: previous?.remainingRatio ?? 1,
        ...(previous?.remainingAmount === undefined ? {} : { remainingAmount: previous.remainingAmount }),
        ...(previous?.limitAmount === undefined ? {} : { limitAmount: previous.limitAmount }),
        lastUpdatedAt: now,
        source: previous?.source ?? 'none',
        error: error instanceof Error ? error.message : String(error),
      }
      this.snapshots.set(sub.id, snap)
      return snap
    }
  }
}
