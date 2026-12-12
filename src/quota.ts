import type { PluginOptions, SubscriptionConfigEntry } from './config.ts'
import { normalizeBaseUrl } from './config.ts'
import { resolveDirectFetch } from './http-client.ts'

export type QuotaStatus = 'ok' | 'unconfigured' | 'auth_error' | 'error'

export interface QuotaWindowSnapshot {
  readonly label: string
  readonly durationSeconds?: number
  readonly remainingRatio: number
  readonly remainingCredits?: number
  readonly limitCredits?: number
  readonly resetsAt?: number
}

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
  readonly planTier?: string
  readonly balanceUsd?: number
  readonly windows?: readonly QuotaWindowSnapshot[]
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
  /** Per-attempt timeout for account API calls. Defaults to 10s. */
  timeoutMs?: number
  /** Retry attempts for transient network/DNS failures. Defaults to 2. */
  retries?: number
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return 1
  return Math.max(0, Math.min(1, value))
}

export const QUOTA_FETCH_TIMEOUT_MS = 10_000
export const QUOTA_FETCH_RETRIES = 2
const QUOTA_RETRY_BASE_DELAY_MS = 400

/**
 * Network-level failures worth retrying. DNS lookups on this host flap
 * (`getaddrinfo ENOTFOUND`) for a few seconds at a time, which used to turn a
 * whole quota refresh into a permanent `error` snapshot.
 */
const TRANSIENT_ERROR_CODES = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'EAI_FAIL',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
])

function isTransientNetworkError(error: unknown): boolean {
  const err = error as { code?: unknown; cause?: { code?: unknown }; message?: unknown } | null
  if (!err) return false
  const code = typeof err.code === 'string' ? err.code : undefined
  const causeCode = typeof err.cause?.code === 'string' ? err.cause.code : undefined
  if ((code && TRANSIENT_ERROR_CODES.has(code)) || (causeCode && TRANSIENT_ERROR_CODES.has(causeCode))) return true
  const message = typeof err.message === 'string' ? err.message : ''
  return /getaddrinfo|EAI_AGAIN|ECONNRESET|socket hang up|timed out/i.test(message)
}

function combineSignals(timeoutMs: number, parent?: AbortSignal): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController()
  let onParentAbort: (() => void) | undefined
  if (parent) {
    if (parent.aborted) {
      controller.abort(parent.reason)
    } else {
      onParentAbort = () => controller.abort(parent.reason)
      parent.addEventListener('abort', onParentAbort, { once: true })
    }
  }
  const timer = setTimeout(() => {
    controller.abort(new Error(`Quota request timed out after ${timeoutMs}ms`))
  }, Math.max(100, timeoutMs))
  // Keep it ref'd: `cleanup()` always clears it, and an unref'd timer would let
  // the process exit while a hung request is still being awaited.
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      if (parent && onParentAbort) parent.removeEventListener('abort', onParentAbort)
    },
  }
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

function parseTimestampMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const asNum = Number(value)
    if (Number.isFinite(asNum)) {
      return asNum < 1e12 ? asNum * 1000 : asNum
    }
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function formatWindowLabel(win: Record<string, unknown>): string {
  const explicit = pickString(win, ['label', 'name', 'window', 'period'])
  if (explicit) return explicit
  const durationSeconds = pickNumber(win, ['durationSeconds', 'windowSeconds'])
  if (durationSeconds !== undefined && durationSeconds > 0) {
    if (durationSeconds % 86400 === 0) return `${durationSeconds / 86400}d`
    if (durationSeconds % 3600 === 0) return `${durationSeconds / 3600}h`
    return `${Math.round(durationSeconds / 60)}m`
  }
  return 'window'
}

/**
 * Format a stored session token or cookie string into a valid HTTP `Cookie` header.
 * Note: Better-Auth session tokens frequently end with base64 `=` padding, so
 * checking `token.includes('=')` alone is unsafe and breaks bare tokens.
 */
export function formatSessionCookieHeader(token: string): string {
  const trimmed = token.trim()
  if (/^(?:__Secure-)?better-auth\.session_token=/i.test(trimmed) || trimmed.includes(';')) {
    return trimmed
  }
  const encoded = trimmed.includes('%') ? trimmed : encodeURIComponent(trimmed)
  return `__Secure-better-auth.session_token=${encoded}`
}

function parseWindowEntries(windowsRaw: unknown): QuotaWindowSnapshot[] {
  if (!Array.isArray(windowsRaw)) return []
  const out: QuotaWindowSnapshot[] = []
  for (const item of windowsRaw) {
    const win = asRecord(item)
    if (!win) continue
    const durationSeconds = pickNumber(win, ['durationSeconds', 'windowSeconds'])
    const limitCredits = pickNumber(win, ['limitCredits', 'limit', 'total', 'max'])
    const usedCredits = pickNumber(win, ['usedCredits', 'used', 'consumed'])
    let remainingCredits = pickNumber(win, ['remainingCredits', 'remaining', 'available'])
    if (remainingCredits === undefined && limitCredits !== undefined && usedCredits !== undefined) {
      remainingCredits = Math.max(0, limitCredits - usedCredits)
    }
    let ratio = pickNumber(win, ['remainingRatio', 'remaining_ratio'])
    if (ratio !== undefined && ratio > 1 && ratio <= 100) ratio = ratio / 100
    if (ratio === undefined && remainingCredits !== undefined && limitCredits !== undefined && limitCredits > 0) {
      ratio = remainingCredits / limitCredits
    }
    if (ratio === undefined) continue
    const resetsAt = parseTimestampMs(win.resetsAt ?? win.resetAt ?? win.reset_at)
    out.push({
      label: formatWindowLabel(win),
      ...(durationSeconds !== undefined ? { durationSeconds } : {}),
      remainingRatio: clampRatio(ratio),
      ...(remainingCredits !== undefined ? { remainingCredits } : {}),
      ...(limitCredits !== undefined ? { limitCredits } : {}),
      ...(resetsAt !== undefined ? { resetsAt } : {}),
    })
  }
  return out
}

/**
 * Parse OpenDesign wallet/balance, billing/preflight (`codingPlan`), or generic quota JSON payloads.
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

  const balanceUsd = pickNumber(combined, ['balanceUsd', 'walletBalanceUsd'])
  const codingPlan = asRecord(combined.codingPlan)
  const planTier = codingPlan ? pickString(codingPlan, ['tier', 'plan', 'name']) : undefined
  const codingPlanEligible = codingPlan?.eligible === true
  const codingWindows = parseWindowEntries(codingPlan?.windows)
  const genericWindows = codingWindows.length > 0
    ? codingWindows
    : parseWindowEntries(combined.windows ?? combined.quotas ?? combined.limits)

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

  let windowLabel: string | undefined
  let resetAt: number | undefined

  if (genericWindows.length > 0) {
    let tightest = genericWindows[0]!
    for (const w of genericWindows) {
      if (w.remainingRatio < tightest.remainingRatio) tightest = w
    }
    windowLabel = tightest.label
    resetAt = tightest.resetsAt
    ratio = ratio === undefined ? tightest.remainingRatio : Math.min(clampRatio(ratio), tightest.remainingRatio)
    if (codingPlanEligible && remainingAmount === undefined && tightest.remainingCredits !== undefined) {
      remainingAmount = tightest.remainingCredits
      limitAmount = tightest.limitCredits
    }
  }

  if (ratio === undefined) {
    if (remainingAmount !== undefined && limitAmount !== undefined && limitAmount > 0) {
      ratio = remainingAmount / limitAmount
    } else if (balanceUsd !== undefined) {
      ratio = balanceUsd > 0 ? 1 : 0
    } else if (remainingAmount !== undefined) {
      ratio = remainingAmount > 0 ? 1 : 0
    } else {
      ratio = 1
    }
  }

  if (combined.allowed === false || combined.exhausted === true) {
    if (!codingPlanEligible || genericWindows.every(w => w.remainingRatio <= 0)) {
      ratio = 0
    }
  }

  const currency = pickString(combined, ['currency', 'unit']) ?? (balanceUsd !== undefined && !codingPlanEligible ? 'USD' : undefined)
  if (resetAt === undefined) {
    resetAt = parseTimestampMs(combined.resetsAt ?? combined.resetAt ?? combined.reset_at)
  }

  return {
    subscriptionId,
    status: 'ok',
    remainingRatio: clampRatio(ratio),
    ...(remainingAmount === undefined ? {} : { remainingAmount }),
    ...(limitAmount === undefined ? {} : { limitAmount }),
    ...(currency === undefined ? {} : { currency }),
    ...(planTier === undefined ? {} : { planTier }),
    ...(balanceUsd === undefined ? {} : { balanceUsd }),
    ...(genericWindows.length > 0 ? { windows: genericWindows } : {}),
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
  private readonly timeoutMs: number
  private readonly retries: number

  constructor(options: QuotaManagerOptions) {
    this.resolveSecret = options.resolveSecret
    this.fetchImpl = resolveDirectFetch(options.fetchImpl)
    this.now = options.now ?? (() => Date.now())
    this.timeoutMs = options.timeoutMs ?? QUOTA_FETCH_TIMEOUT_MS
    this.retries = Math.max(0, options.retries ?? QUOTA_FETCH_RETRIES)
  }

  /**
   * Account API call with a hard per-attempt timeout and retries for transient
   * transport failures. Without this a single `getaddrinfo ENOTFOUND` blanked
   * the quota panel for a full poll interval and, worse, wrote `error` into the
   * snapshot that gets stamped onto every usage record.
   */
  private async fetchWithRetry(
    url: string,
    headers: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<Response> {
    let lastError: unknown
    for (let attempt = 0; attempt <= this.retries; attempt += 1) {
      if (signal?.aborted) throw signal.reason ?? new Error('Quota request aborted')
      const { signal: attemptSignal, cleanup } = combineSignals(this.timeoutMs, signal)
      try {
        return await this.fetchImpl(url, { headers, signal: attemptSignal })
      } catch (error) {
        lastError = error
        if (signal?.aborted) throw error
        if (attempt >= this.retries || !isTransientNetworkError(error)) throw error
        const delay = QUOTA_RETRY_BASE_DELAY_MS * (attempt + 1)
        // Not unref'd on purpose: an awaited timer must keep the loop alive,
        // otherwise a caller awaiting this promise can exit mid-backoff.
        await new Promise(resolve => setTimeout(resolve, delay))
      } finally {
        cleanup()
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError))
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
      headers.cookie = formatSessionCookieHeader(token)
    } else {
      headers.authorization = `Bearer ${token}`
    }

    try {
      if (hasCustomUrl && sub.quotaUrl) {
        const res = await this.fetchWithRetry(sub.quotaUrl.trim(), headers, signal)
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
        this.fetchWithRetry(`${apiBase}/api/v1/workspaces/${wsId}/wallet/balance`, headers, signal),
        this.fetchWithRetry(`${apiBase}/api/v1/workspaces/${wsId}/billing/preflight`, headers, signal).catch(() => undefined),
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
      // Never invent a healthy ratio on failure: the old code fell back to `1`,
      // which rendered as `100% error` and made a transport blip look like an
      // empty account. Keep a previously measured ratio only when we have one,
      // otherwise report 0 and let the UI show the status instead of a number.
      const fallbackRatio = previous?.status === 'ok' ? previous.remainingRatio : 0
      const snap: QuotaSnapshot = {
        subscriptionId: sub.id,
        status: 'error',
        remainingRatio: fallbackRatio,
        ...(previous?.remainingAmount === undefined ? {} : { remainingAmount: previous.remainingAmount }),
        ...(previous?.limitAmount === undefined ? {} : { limitAmount: previous.limitAmount }),
        ...(previous?.planTier === undefined ? {} : { planTier: previous.planTier }),
        ...(previous?.balanceUsd === undefined ? {} : { balanceUsd: previous.balanceUsd }),
        ...(previous?.windows === undefined ? {} : { windows: previous.windows }),
        lastUpdatedAt: now,
        source: previous?.source ?? 'none',
        error: error instanceof Error ? error.message : String(error),
      }
      this.snapshots.set(sub.id, snap)
      return snap
    }
  }
}
