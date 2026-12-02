import { createHash } from 'node:crypto'
import type { GenerateOptions, TokenUsage } from '@deepseek-ai/dsh-llm'
import { resolveSubscriptionMaxConcurrency, type PluginOptions, type SubscriptionConfigEntry } from './config.ts'
import type { QuotaManager, QuotaSnapshot } from './quota.ts'

export type SelectionReason = 'cache-hit' | 'weighted-quota' | 'subagent-priority' | 'failover-fallback'

const SUBAGENT_PURPOSE_RE = /(?:sub[-_]?agent|child[-_]?agent|delegate|worker|spawn|background|auxiliary|helper|agent[-_]?task)/i

export function isSubagentRequest(
  request: Pick<GenerateOptions<string>, 'purpose' | 'sessionId'>,
  hasActiveSiblingForSession = false,
): boolean {
  if (hasActiveSiblingForSession) return true
  const purpose = typeof request.purpose === 'string' ? request.purpose.trim() : ''
  return purpose !== '' && SUBAGENT_PURPOSE_RE.test(purpose)
}

export interface AffinityEntry {
  readonly key: string
  readonly subscriptionId: string
  readonly model: string
  readonly prefixHash: string
  readonly createdAt: number
  lastUsedAt: number
  expiresAt: number
  hitCount: number
}

export interface SubscriptionRuntimeStats {
  readonly subscriptionId: string
  requests: number
  activeRequests: number
  failures: number
  consecutiveFailures: number
  cooldownUntil: number
  lastError?: string
  cacheReadTokens: number
  cacheWriteTokens: number
  inputTokens: number
  outputTokens: number
}

export interface RoutingCandidateInfo {
  readonly subscription: SubscriptionConfigEntry
  readonly quota: QuotaSnapshot
  readonly effectiveWeight: number
  readonly dispatchPriority: number
  readonly inCooldown: boolean
  readonly cooldownRemainingMs: number
  readonly activeConcurrency: number
  readonly maxConcurrency: number
}

export interface SelectionResult {
  readonly subscription: SubscriptionConfigEntry
  readonly reason: SelectionReason
  readonly sessionKey: string
  readonly prefixHash: string
  readonly effectiveWeight: number
}

export interface SubscriptionRouterOptions {
  quotaManager: QuotaManager
  now?: () => number
  random?: () => number
}

function stableTextOfContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const b = block as { type?: unknown; text?: unknown }
    if (b.type === 'text' && typeof b.text === 'string') {
      parts.push(b.text)
    } else if (b.type === 'image') {
      parts.push('[image]')
    } else if (b.type === 'file') {
      parts.push('[file]')
    }
  }
  return parts.join('\n')
}

/**
 * Compute a stable prefix fingerprint from the system prompt and leading user turn.
 * If compaction rewrites/truncates the leading context, the fingerprint changes so
 * cache affinity breaks cleanly rather than sticking to a cold cache.
 */
export function computePrefixHash(options: Pick<GenerateOptions, 'system' | 'messages'>): string {
  const hash = createHash('sha256')
  if (options.system) {
    hash.update('sys:').update(options.system.slice(0, 2048)).update('\0')
  }
  const leading = options.messages.slice(0, 2)
  for (const msg of leading) {
    hash.update(msg.role).update(':').update(stableTextOfContent(msg.content).slice(0, 1024)).update('\0')
  }
  return hash.digest('hex').slice(0, 24)
}

export function sessionRoutingKey(
  options: Pick<GenerateOptions, 'sessionId' | 'model' | 'system' | 'messages'>,
  prefixHash: string,
): string {
  const scope = options.sessionId ? `s:${options.sessionId}` : `p:${prefixHash}`
  return `${scope}::${options.model}`
}

export class SubscriptionRouter {
  private readonly quotaManager: QuotaManager
  private readonly now: () => number
  private readonly random: () => number
  private readonly affinity = new Map<string, AffinityEntry>()
  private readonly stats = new Map<string, SubscriptionRuntimeStats>()
  private readonly activeSessions = new Map<string, number>()
  private readonly capacityWaiters = new Set<() => void>()

  constructor(options: SubscriptionRouterOptions) {
    this.quotaManager = options.quotaManager
    this.now = options.now ?? (() => Date.now())
    this.random = options.random ?? (() => Math.random())
  }

  getStats(subscriptionId: string): SubscriptionRuntimeStats {
    let entry = this.stats.get(subscriptionId)
    if (!entry) {
      entry = {
        subscriptionId,
        requests: 0,
        activeRequests: 0,
        failures: 0,
        consecutiveFailures: 0,
        cooldownUntil: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        inputTokens: 0,
        outputTokens: 0,
      }
      this.stats.set(subscriptionId, entry)
    }
    return entry
  }

  activeAffinityCount(now = this.now()): number {
    this.pruneExpiredAffinity(now)
    return this.affinity.size
  }

  activeAffinityCountFor(subscriptionId: string, now = this.now()): number {
    this.pruneExpiredAffinity(now)
    let count = 0
    for (const entry of this.affinity.values()) {
      if (entry.subscriptionId === subscriptionId) count += 1
    }
    return count
  }

  activeConcurrencyFor(subscriptionId: string): number {
    return this.getStats(subscriptionId).activeRequests
  }

  beginRequest(subscriptionId: string, sessionId?: string): number {
    const stat = this.getStats(subscriptionId)
    stat.activeRequests += 1
    if (sessionId) {
      this.activeSessions.set(sessionId, (this.activeSessions.get(sessionId) ?? 0) + 1)
    }
    return stat.activeRequests
  }

  endRequest(subscriptionId: string, sessionId?: string): number {
    const stat = this.getStats(subscriptionId)
    stat.activeRequests = Math.max(0, stat.activeRequests - 1)
    if (sessionId) {
      const next = (this.activeSessions.get(sessionId) ?? 0) - 1
      if (next <= 0) this.activeSessions.delete(sessionId)
      else this.activeSessions.set(sessionId, next)
    }
    for (const wake of Array.from(this.capacityWaiters)) {
      wake()
    }
    return stat.activeRequests
  }

  hasAvailableCapacity(options: PluginOptions, excludeIds?: ReadonlySet<string>): boolean {
    const candidates = this.evaluateCandidates(options, excludeIds)
    const healthy = candidates.filter(c => !c.inCooldown && c.effectiveWeight > 0)
    if (healthy.length === 0) return true
    return healthy.some(c => c.activeConcurrency < c.maxConcurrency)
  }

  waitForAvailableCapacity(
    options: PluginOptions,
    excludeIds: ReadonlySet<string> | undefined,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    if (this.hasAvailableCapacity(options, excludeIds)) return Promise.resolve(true)
    if (signal?.aborted) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      let settled = false
      const finish = (available: boolean): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        this.capacityWaiters.delete(onSlotFreed)
        signal?.removeEventListener('abort', onAbort)
        resolve(available)
      }
      const onSlotFreed = (): void => {
        if (this.hasAvailableCapacity(options, excludeIds)) {
          finish(true)
        }
      }
      const onAbort = (): void => finish(false)
      const timer = setTimeout(() => finish(this.hasAvailableCapacity(options, excludeIds)), Math.max(0, timeoutMs))
      timer.unref?.()
      this.capacityWaiters.add(onSlotFreed)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  private pruneExpiredAffinity(now: number): void {
    for (const [key, entry] of this.affinity) {
      if (entry.expiresAt <= now) this.affinity.delete(key)
    }
  }

  evaluateCandidates(options: PluginOptions, excludeIds?: ReadonlySet<string>): RoutingCandidateInfo[] {
    const now = this.now()
    return options.subscriptions
      .filter(sub => sub.enabled && !excludeIds?.has(sub.id))
      .map((sub) => {
        const quota = this.quotaManager.getSnapshot(sub.id)
        const stat = this.getStats(sub.id)
        const cooldownRemainingMs = Math.max(0, stat.cooldownUntil - now)
        const inCooldown = cooldownRemainingMs > 0
        const ratio = quota.status === 'ok' ? quota.remainingRatio : 1
        const effectiveWeight = inCooldown || ratio <= 0 ? 0 : Math.max(0, sub.weight) * ratio
        const maxConcurrency = resolveSubscriptionMaxConcurrency(sub)
        const freeSlots = Math.max(0, maxConcurrency - stat.activeRequests)
        const freeRatio = maxConcurrency > 0 ? freeSlots / maxConcurrency : 0
        const dispatchPriority = effectiveWeight * freeRatio
        return {
          subscription: sub,
          quota,
          effectiveWeight,
          dispatchPriority,
          inCooldown,
          cooldownRemainingMs,
          activeConcurrency: stat.activeRequests,
          maxConcurrency,
        }
      })
  }

  selectSubscription(
    request: Pick<GenerateOptions<string>, 'sessionId' | 'model' | 'system' | 'messages' | 'purpose'>,
    options: PluginOptions,
    excludeIds?: ReadonlySet<string>,
  ): SelectionResult | undefined {
    const now = this.now()
    this.pruneExpiredAffinity(now)
    const prefixHash = computePrefixHash(request)
    const sessionKey = sessionRoutingKey(request, prefixHash)
    const candidates = this.evaluateCandidates(options, excludeIds)
    if (candidates.length === 0) return undefined

    const weighted = candidates.filter(c => c.effectiveWeight > 0)
    const availableWeighted = weighted.filter(c => c.activeConcurrency < c.maxConcurrency)

    const sessionIdStr = request.sessionId ? String(request.sessionId) : undefined
    const hasActiveSibling = Boolean(sessionIdStr && (this.activeSessions.get(sessionIdStr) ?? 0) > 0)
    const subagentPriorityEnabled = options.subagentPriorityDispatch !== false
    const isSubagent = subagentPriorityEnabled && isSubagentRequest(request, hasActiveSibling)

    // 0. Subagent priority dispatch: strictly prefer non-full subscriptions ranked by remaining quota * spare concurrency.
    if (isSubagent && weighted.length > 0) {
      const pool = availableWeighted.length > 0 ? [...availableWeighted] : [...weighted]
      pool.sort((a, b) => {
        if (b.dispatchPriority !== a.dispatchPriority) return b.dispatchPriority - a.dispatchPriority
        const utilA = a.maxConcurrency > 0 ? a.activeConcurrency / a.maxConcurrency : 1
        const utilB = b.maxConcurrency > 0 ? b.activeConcurrency / b.maxConcurrency : 1
        if (utilA !== utilB) return utilA - utilB
        return b.effectiveWeight - a.effectiveWeight
      })
      const chosen = pool[0]!
      return {
        subscription: chosen.subscription,
        reason: 'subagent-priority',
        sessionKey,
        prefixHash,
        effectiveWeight: chosen.effectiveWeight,
      }
    }

    // 1. Cache-first affinity check: highest priority to maximize KV cache hits and minimize token cost,
    // while overflowing to non-full subscriptions if the pinned subscription is already at capacity.
    const pinned = this.affinity.get(sessionKey)
    if (pinned && pinned.expiresAt > now && pinned.prefixHash === prefixHash && !excludeIds?.has(pinned.subscriptionId)) {
      const pinnedCandidate = candidates.find(c => c.subscription.id === pinned.subscriptionId)
      const pinnedHasCapacity = pinnedCandidate
        ? pinnedCandidate.activeConcurrency < pinnedCandidate.maxConcurrency || availableWeighted.length === 0
        : false
      if (pinnedCandidate && !pinnedCandidate.inCooldown && pinnedCandidate.effectiveWeight > 0 && pinnedHasCapacity) {
        return {
          subscription: pinnedCandidate.subscription,
          reason: 'cache-hit',
          sessionKey,
          prefixHash,
          effectiveWeight: pinnedCandidate.effectiveWeight,
        }
      }
    }

    // 2. Quota-weighted selection among healthy, non-exhausted subscriptions,
    // preferring non-full subscriptions and scaling weight by remaining concurrency headroom.
    const weightedPool = availableWeighted.length > 0 ? availableWeighted : weighted
    if (weightedPool.length > 0) {
      const useDispatchPriority = availableWeighted.length > 0
      const scoreOf = (item: RoutingCandidateInfo): number =>
        useDispatchPriority ? item.dispatchPriority : item.effectiveWeight
      const totalWeight = weightedPool.reduce((sum, item) => sum + scoreOf(item), 0)
      let threshold = this.random() * totalWeight
      let chosen = weightedPool[weightedPool.length - 1]!
      for (const candidate of weightedPool) {
        threshold -= scoreOf(candidate)
        if (threshold <= 0) {
          chosen = candidate
          break
        }
      }
      return {
        subscription: chosen.subscription,
        reason: 'weighted-quota',
        sessionKey,
        prefixHash,
        effectiveWeight: chosen.effectiveWeight,
      }
    }

    // 3. Soft fallback: if all subscriptions are in cooldown or weight=0 (but not explicitly excluded),
    // pick the one whose cooldown expires earliest, preferring non-zero remaining quota.
    const nonExhausted = candidates.filter(c => !(c.quota.status === 'ok' && c.quota.remainingRatio <= 0))
    const pool = nonExhausted.length > 0 ? nonExhausted : candidates
    pool.sort((a, b) => a.cooldownRemainingMs - b.cooldownRemainingMs || b.subscription.weight - a.subscription.weight)
    const fallback = pool[0]!
    return {
      subscription: fallback.subscription,
      reason: 'failover-fallback',
      sessionKey,
      prefixHash,
      effectiveWeight: fallback.effectiveWeight,
    }
  }

  recordAttempt(subscriptionId: string): void {
    const stat = this.getStats(subscriptionId)
    stat.requests += 1
  }

  recordSuccess(
    subscriptionId: string,
    sessionKey: string,
    model: string,
    prefixHash: string,
    options: PluginOptions,
    usage?: TokenUsage,
  ): void {
    const now = this.now()
    const stat = this.getStats(subscriptionId)
    stat.consecutiveFailures = 0
    stat.cooldownUntil = 0
    stat.lastError = undefined
    if (usage) {
      stat.inputTokens += usage.inputTokens
      stat.outputTokens += usage.outputTokens
      stat.cacheReadTokens += usage.cacheReadTokens ?? 0
      stat.cacheWriteTokens += usage.cacheWriteTokens ?? 0
    }

    const existing = this.affinity.get(sessionKey)
    if (existing && existing.subscriptionId === subscriptionId && existing.prefixHash === prefixHash) {
      existing.lastUsedAt = now
      existing.expiresAt = now + options.cacheTtlMs
      existing.hitCount += 1
    } else {
      this.affinity.set(sessionKey, {
        key: sessionKey,
        subscriptionId,
        model,
        prefixHash,
        createdAt: now,
        lastUsedAt: now,
        expiresAt: now + options.cacheTtlMs,
        hitCount: 1,
      })
    }
  }

  recordFailure(
    subscriptionId: string,
    message: string,
    options: PluginOptions,
    retryAfterMs?: number,
    status?: number,
  ): void {
    const now = this.now()
    const stat = this.getStats(subscriptionId)
    stat.failures += 1
    stat.consecutiveFailures += 1
    stat.lastError = message

    const exponential = options.cooldownBaseMs * Math.pow(2, Math.min(4, stat.consecutiveFailures - 1))
    const baseCooldown = retryAfterMs !== undefined && retryAfterMs > 0
      ? retryAfterMs
      : status === 401 || status === 403
        ? options.cooldownMaxMs
        : exponential
    const duration = Math.min(options.cooldownMaxMs, Math.max(1000, baseCooldown))
    stat.cooldownUntil = now + duration

    // Drop affinity pins pointing to the failed subscription so next attempts switch cleanly.
    for (const [key, entry] of this.affinity) {
      if (entry.subscriptionId === subscriptionId) {
        this.affinity.delete(key)
      }
    }
  }

  clearCooldown(subscriptionId: string): void {
    const stat = this.getStats(subscriptionId)
    stat.consecutiveFailures = 0
    stat.cooldownUntil = 0
    stat.lastError = undefined
  }
}
