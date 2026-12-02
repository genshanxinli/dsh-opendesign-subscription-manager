import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import type { ModelPricing, PluginOptions, ProtocolKind, SubscriptionConfigEntry } from './config.ts'
import type { QuotaSnapshot, QuotaStatus, ResolveSecret } from './quota.ts'
import { formatSessionCookieHeader } from './quota.ts'
import { normalizeBaseUrl } from './config.ts'
import type { SelectionReason } from './router.ts'
import type { UpstreamCostMeta } from './protocols/sse.ts'
import type { SessionContextMetadata } from './session-meta.ts'

export type CostSource = 'reconciled' | 'actual' | 'estimated' | 'unknown'
export type UsageStatus = 'success' | 'error' | 'aborted'

export interface CostBreakdown {
  readonly input?: number
  readonly cacheRead?: number
  readonly cacheWrite?: number
  readonly output?: number
  readonly total: number
  readonly currency: string
  readonly source: CostSource
  readonly walletChargedUsd?: number
  readonly planContributionUsd?: number
  readonly planMultiplier?: number
  readonly usageType?: string
  readonly remoteUsageId?: string
}

export interface SubscriptionQuotaAtCall {
  readonly status: QuotaStatus
  readonly source: 'remote' | 'headers' | 'none'
  readonly remainingRatio: number
  readonly remainingAmount?: number
  readonly limitAmount?: number
  readonly balanceUsd?: number
  readonly currency?: string
  readonly planTier?: string
  readonly windowLabel?: string
}

export interface UsageTokenMetrics {
  readonly inputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly totalTokens: number
  readonly cacheHitRatio: number
}

export interface UsageRecord {
  readonly id: string
  readonly timestamp: number
  readonly sessionId?: string
  readonly sessionGroup: string
  readonly isUnassignedSession: boolean
  readonly parentSessionId?: string
  readonly rootSessionId?: string
  readonly sessionOrigin?: string
  readonly delegationDepth?: number
  readonly subagentName?: string
  readonly subagentLabel?: string
  readonly subagentMode?: string
  readonly sessionTitle?: string
  readonly workspaceId?: string
  readonly workspaceTitle?: string
  readonly purpose?: string
  readonly providerRequestId?: string
  readonly subscriptionId: string
  readonly subscriptionName: string
  readonly model: string
  readonly reasoningEffort?: string
  readonly protocol: ProtocolKind
  readonly routingReason: SelectionReason
  readonly attempt: number
  readonly isFailover: boolean
  readonly status: UsageStatus
  readonly httpStatus?: number
  readonly error?: string
  readonly durationMs: number
  readonly ttftMs?: number
  readonly usage: UsageTokenMetrics
  cost: CostBreakdown
  readonly quotaAtCall: SubscriptionQuotaAtCall
}

export interface RemoteBillingUsageEntry {
  readonly id: string
  readonly type: string
  readonly model: string
  readonly createdAt: number
  readonly inputTokens: number
  readonly outputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly listChargedUsd: number
  readonly walletChargedUsd: number
  readonly planContributionUsd?: number
  readonly planMultiplier?: number
  readonly usageType?: string
  readonly unitPrices?: ModelPricing
}

export interface SessionUsageNodeMetrics {
  readonly firstSeenAt: number
  readonly lastSeenAt: number
  readonly requests: number
  readonly successes: number
  readonly failures: number
  readonly aborts: number
  readonly models: readonly string[]
  readonly subscriptions: readonly string[]
  readonly inputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly totalTokens: number
  readonly cacheHitRatio: number
  readonly totalCost: number
  readonly walletChargedUsd: number
  readonly planContributionUsd: number
  readonly reconciledCost: number
  readonly actualCost: number
  readonly estimatedCost: number
  readonly currency: string
}

export interface SubagentUsageSummary extends SessionUsageNodeMetrics {
  readonly sessionId: string
  readonly sessionGroup: string
  readonly parentSessionId?: string
  readonly rootSessionId?: string
  readonly delegationDepth?: number
  readonly subagentName?: string
  readonly subagentLabel?: string
  readonly subagentMode?: string
  readonly sessionTitle?: string
  readonly canOpen: boolean
}

export interface SessionUsageSummary extends SessionUsageNodeMetrics {
  readonly sessionGroup: string
  readonly sessionId?: string
  readonly rootSessionId?: string
  readonly isUnassignedSession: boolean
  readonly purpose?: string
  readonly sessionTitle?: string
  readonly workspaceId?: string
  readonly workspaceTitle?: string
  readonly canOpen: boolean
  readonly own: SessionUsageNodeMetrics
  readonly children: readonly SubagentUsageSummary[]
}

export interface SubscriptionUsageSummary {
  readonly subscriptionId: string
  readonly subscriptionName: string
  readonly requests: number
  readonly successes: number
  readonly failures: number
  readonly aborts: number
  readonly models: readonly string[]
  readonly inputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly totalTokens: number
  readonly cacheHitRatio: number
  readonly totalCost: number
  readonly walletChargedUsd: number
  readonly planContributionUsd: number
  readonly currency: string
}

export interface ModelUsageSummary {
  readonly model: string
  readonly requests: number
  readonly successes: number
  readonly failures: number
  readonly aborts: number
  readonly subscriptions: readonly string[]
  readonly inputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly totalTokens: number
  readonly cacheHitRatio: number
  readonly totalCost: number
  readonly walletChargedUsd: number
  readonly planContributionUsd: number
  readonly currency: string
}

export interface UsageTotals {
  readonly requests: number
  readonly successes: number
  readonly failures: number
  readonly aborts: number
  readonly inputTokens: number
  readonly cacheReadTokens: number
  readonly cacheWriteTokens: number
  readonly outputTokens: number
  readonly reasoningTokens: number
  readonly totalTokens: number
  readonly cacheHitRatio: number
  readonly totalCost: number
  readonly walletChargedUsd: number
  readonly planContributionUsd: number
  readonly reconciledCost: number
  readonly actualCost: number
  readonly estimatedCost: number
  readonly currency: string
  readonly sessionCount: number
}

export interface UsageQueryFilter {
  readonly from?: number
  readonly to?: number
  readonly subscriptionId?: string
  readonly model?: string
  readonly sessionGroup?: string
  readonly status?: UsageStatus
  readonly includeUnassigned?: boolean
  readonly search?: string
  readonly limit?: number
  readonly offset?: number
}

export interface UsageOverviewPayload {
  readonly totalRecordsInStore: number
  readonly filteredCount: number
  readonly totals: UsageTotals
  readonly bySession: readonly SessionUsageSummary[]
  readonly bySubscription: readonly SubscriptionUsageSummary[]
  readonly byModel: readonly ModelUsageSummary[]
  readonly records: readonly UsageRecord[]
  readonly learnedModels: Record<string, ModelPricing>
}

export interface BillingSyncResult {
  readonly syncedSubscriptions: number
  readonly fetchedEntries: number
  readonly matchedRecords: number
  readonly learnedModels: number
  readonly errors: readonly string[]
}

export interface UsageStoreOptions {
  getOptions: () => PluginOptions
  logFilePath?: string
  now?: () => number
  onLog?: (level: 'info' | 'warn', message: string) => void
  resolveSessionMetadata?: (
    sessionId: string,
  ) => Promise<SessionContextMetadata | undefined> | SessionContextMetadata | undefined
  resolveSessionMetadataSync?: (sessionId: string) => SessionContextMetadata | undefined
}

export interface SessionRecordsQueryOptions
  extends Pick<UsageQueryFilter, 'from' | 'to' | 'subscriptionId' | 'model' | 'status' | 'search'> {
  readonly sessionId?: string
  readonly includeChildren?: boolean
}

const MS_PER_DAY = 86_400_000

function roundUsd(value: number): number {
  return Number(value.toFixed(8))
}

function asNonNegNum(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return val
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val)
    if (Number.isFinite(n) && n >= 0) return n
  }
  return undefined
}

function asSignedAbsUsd(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.abs(val)
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val)
    if (Number.isFinite(n)) return Math.abs(n)
  }
  return undefined
}

export function calculateCost(
  usage: Pick<UsageTokenMetrics, 'inputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'outputTokens'>,
  pricing?: ModelPricing,
  upstream?: UpstreamCostMeta,
): CostBreakdown {
  if (upstream?.cost !== undefined && Number.isFinite(upstream.cost)) {
    const bd = upstream.costBreakdown
    return {
      ...(bd?.input !== undefined ? { input: roundUsd(bd.input) } : {}),
      ...(bd?.cacheRead !== undefined ? { cacheRead: roundUsd(bd.cacheRead) } : {}),
      ...(bd?.cacheWrite !== undefined ? { cacheWrite: roundUsd(bd.cacheWrite) } : {}),
      ...(bd?.output !== undefined ? { output: roundUsd(bd.output) } : {}),
      total: roundUsd(upstream.cost),
      currency: upstream.currency ?? pricing?.currency ?? 'USD',
      source: 'actual',
    }
  }

  if (
    pricing && (
      pricing.inputPer1M !== undefined
      || pricing.cacheReadPer1M !== undefined
      || pricing.cacheWritePer1M !== undefined
      || pricing.outputPer1M !== undefined
    )
  ) {
    const inputRate = pricing.inputPer1M ?? 0
    const cacheReadRate = pricing.cacheReadPer1M ?? inputRate
    const cacheWriteRate = pricing.cacheWritePer1M ?? inputRate
    const outputRate = pricing.outputPer1M ?? 0

    const inputCost = (usage.inputTokens / 1_000_000) * inputRate
    const cacheReadCost = (usage.cacheReadTokens / 1_000_000) * cacheReadRate
    const cacheWriteCost = (usage.cacheWriteTokens / 1_000_000) * cacheWriteRate
    const outputCost = (usage.outputTokens / 1_000_000) * outputRate
    const total = inputCost + cacheReadCost + cacheWriteCost + outputCost

    return {
      input: roundUsd(inputCost),
      cacheRead: roundUsd(cacheReadCost),
      cacheWrite: roundUsd(cacheWriteCost),
      output: roundUsd(outputCost),
      total: roundUsd(total),
      currency: pricing.currency ?? 'USD',
      source: 'estimated',
    }
  }

  return {
    total: 0,
    currency: 'USD',
    source: 'unknown',
  }
}

export function parseRemoteBillingUsagePayload(payload: unknown): {
  entries: RemoteBillingUsageEntry[]
  nextCursor?: string
  hasMore: boolean
} {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { entries: [], hasMore: false }
  }
  const root = payload as Record<string, unknown>
  const rawEntries = Array.isArray(root.entries)
    ? root.entries
    : Array.isArray(root.data)
      ? root.data
      : []

  const entries: RemoteBillingUsageEntry[] = []
  for (const item of rawEntries) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const obj = item as Record<string, unknown>
    const id = typeof obj.id === 'string' ? obj.id.trim() : ''
    if (!id) continue

    const type = typeof obj.type === 'string' ? obj.type.trim() : 'model_usage'
    const model = (typeof obj.model === 'string' && obj.model.trim())
      || (typeof obj.runtime === 'string' && obj.runtime.trim())
      || (typeof obj.detail === 'string' && obj.detail.trim())
      || ''
    if (!model) continue

    const timeStr = typeof obj.consumedAt === 'string'
      ? obj.consumedAt
      : typeof obj.createdAt === 'string'
        ? obj.createdAt
        : ''
    const createdAt = timeStr ? Date.parse(timeStr) : NaN
    if (!Number.isFinite(createdAt)) continue

    const inputTokens = asNonNegNum(obj.inputTokens) ?? 0
    const outputTokens = asNonNegNum(obj.outputTokens) ?? 0
    const cacheReadTokens = asNonNegNum(obj.cacheReadTokens) ?? 0
    const cacheWriteTokens = asNonNegNum(obj.cacheWriteTokens) ?? 0
    const listChargedUsd = asNonNegNum(obj.listChargedUsd) ?? asSignedAbsUsd(obj.amountUsd) ?? 0
    const walletChargedUsd = asSignedAbsUsd(obj.amountUsd) ?? 0
    const usageType = typeof obj.usageType === 'string' && obj.usageType.trim() !== '' ? obj.usageType.trim() : undefined

    let planContributionUsd: number | undefined
    let planMultiplier: number | undefined
    if (obj.designPlanContribution && typeof obj.designPlanContribution === 'object' && !Array.isArray(obj.designPlanContribution)) {
      const contrib = obj.designPlanContribution as Record<string, unknown>
      planContributionUsd = asNonNegNum(contrib.amountUsd)
      planMultiplier = asNonNegNum(contrib.multiplier)
    }

    let unitPrices: ModelPricing | undefined
    if (obj.unitPrices && typeof obj.unitPrices === 'object' && !Array.isArray(obj.unitPrices)) {
      const up = obj.unitPrices as Record<string, unknown>
      const inputPer1M = asNonNegNum(up.input)
      const outputPer1M = asNonNegNum(up.output)
      const cacheReadPer1M = asNonNegNum(up.cacheRead)
      const cacheWritePer1M = asNonNegNum(up.cacheWrite)
      if (
        inputPer1M !== undefined
        || outputPer1M !== undefined
        || cacheReadPer1M !== undefined
        || cacheWritePer1M !== undefined
      ) {
        unitPrices = {
          ...(inputPer1M !== undefined ? { inputPer1M } : {}),
          ...(cacheReadPer1M !== undefined ? { cacheReadPer1M } : {}),
          ...(cacheWritePer1M !== undefined ? { cacheWritePer1M } : {}),
          ...(outputPer1M !== undefined ? { outputPer1M } : {}),
          currency: 'USD',
        }
      }
    }

    entries.push({
      id,
      type,
      model,
      createdAt,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      listChargedUsd,
      walletChargedUsd,
      ...(planContributionUsd !== undefined ? { planContributionUsd } : {}),
      ...(planMultiplier !== undefined ? { planMultiplier } : {}),
      ...(usageType ? { usageType } : {}),
      ...(unitPrices ? { unitPrices } : {}),
    })
  }

  return {
    entries,
    ...(typeof root.nextCursor === 'string' && root.nextCursor ? { nextCursor: root.nextCursor } : {}),
    hasMore: root.hasMore === true,
  }
}

export function snapshotQuotaAtCall(snap: QuotaSnapshot): SubscriptionQuotaAtCall {
  return {
    status: snap.status,
    source: snap.source,
    remainingRatio: snap.remainingRatio,
    ...(snap.remainingAmount !== undefined ? { remainingAmount: snap.remainingAmount } : {}),
    ...(snap.limitAmount !== undefined ? { limitAmount: snap.limitAmount } : {}),
    ...(snap.balanceUsd !== undefined ? { balanceUsd: snap.balanceUsd } : {}),
    ...(snap.currency !== undefined ? { currency: snap.currency } : {}),
    ...(snap.planTier !== undefined ? { planTier: snap.planTier } : {}),
    ...(snap.windowLabel !== undefined ? { windowLabel: snap.windowLabel } : {}),
  }
}

export function resolveSessionGroup(sessionId?: string, purpose?: string): {
  sessionGroup: string
  isUnassignedSession: boolean
} {
  const trimmedSession = sessionId?.trim()
  if (trimmedSession) {
    return { sessionGroup: trimmedSession, isUnassignedSession: false }
  }
  const trimmedPurpose = purpose?.trim()
  return {
    sessionGroup: trimmedPurpose ? `aux:${trimmedPurpose}` : 'unassigned',
    isUnassignedSession: true,
  }
}

function csvCell(val: unknown): string {
  if (val === undefined || val === null) return ''
  const str = String(val)
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function expandHomeDir(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/') || p.startsWith('~\\')) {
    return join(homedir(), p.slice(2))
  }
  return p
}

export class UsageStore {
  private readonly getOptions: () => PluginOptions
  private readonly explicitLogFilePath?: string
  private readonly now: () => number
  private readonly onLog?: (level: 'info' | 'warn', message: string) => void

  private records: UsageRecord[] = []
  private readonly learnedPricing = new Map<string, ModelPricing>()
  private writeQueue: Promise<void> = Promise.resolve()

  constructor(options: UsageStoreOptions) {
    this.getOptions = options.getOptions
    this.explicitLogFilePath = options.logFilePath
    this.now = options.now ?? (() => Date.now())
    this.onLog = options.onLog
  }

  resolveLogFilePath(): string {
    if (this.explicitLogFilePath) return this.explicitLogFilePath
    const customDir = this.getOptions().usageLogDir?.trim()
    if (customDir) {
      return join(expandHomeDir(customDir), 'records.jsonl')
    }
    return join(homedir(), '.dsh', 'opendesign-usage', 'records.jsonl')
  }

  getLearnedPricing(modelId: string): ModelPricing | undefined {
    return this.learnedPricing.get(modelId)
  }

  learnPricing(modelId: string, pricing: ModelPricing): boolean {
    const existing = this.learnedPricing.get(modelId)
    if (
      existing
      && existing.inputPer1M === pricing.inputPer1M
      && existing.cacheReadPer1M === pricing.cacheReadPer1M
      && existing.cacheWritePer1M === pricing.cacheWritePer1M
      && existing.outputPer1M === pricing.outputPer1M
    ) {
      return false
    }
    this.learnedPricing.set(modelId, pricing)
    return true
  }

  private enqueueWrite(task: () => Promise<void>): Promise<void> {
    this.writeQueue = this.writeQueue.then(task, task)
    return this.writeQueue
  }

  private pruneInMemory(now = this.now()): boolean {
    const opts = this.getOptions()
    const retentionDays = opts.usageRetentionDays ?? 30
    const maxRecords = Math.max(100, opts.usageMaxRecords ?? 10_000)
    const beforeLen = this.records.length

    if (retentionDays > 0) {
      const cutoff = now - retentionDays * MS_PER_DAY
      this.records = this.records.filter(r => r.timestamp >= cutoff)
    }
    if (this.records.length > maxRecords) {
      this.records = this.records.slice(this.records.length - maxRecords)
    }
    return this.records.length !== beforeLen
  }

  private async rewriteFileAtomic(): Promise<void> {
    const filePath = this.resolveLogFilePath()
    await mkdir(dirname(filePath), { recursive: true })
    const tmpPath = `${filePath}.${process.pid}.tmp`
    const content = this.records.length > 0
      ? `${this.records.map(r => JSON.stringify(r)).join('\n')}\n`
      : ''
    await writeFile(tmpPath, content, 'utf8')
    await rename(tmpPath, filePath)
  }

  async load(): Promise<void> {
    const filePath = this.resolveLogFilePath()
    let raw: string
    try {
      raw = await readFile(filePath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        this.records = []
        return
      }
      throw error
    }

    const loaded: UsageRecord[] = []
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const parsed = JSON.parse(trimmed) as UsageRecord
        if (parsed && typeof parsed.id === 'string' && typeof parsed.timestamp === 'number') {
          loaded.push(parsed)
        }
      } catch {
        // Ignore malformed lines cleanly
      }
    }
    loaded.sort((a, b) => a.timestamp - b.timestamp)
    this.records = loaded
    const pruned = this.pruneInMemory()
    if (pruned) {
      await this.enqueueWrite(() => this.rewriteFileAtomic())
    }
  }

  async record(entry: UsageRecord): Promise<void> {
    const opts = this.getOptions()
    if (opts.usageTrackingEnabled === false) return

    this.records.push(entry)
    const maxRecords = Math.max(100, opts.usageMaxRecords ?? 10_000)
    const retentionDays = opts.usageRetentionDays ?? 30
    const needsRetentionPrune = retentionDays > 0
      && this.records.length > 0
      && this.records[0]!.timestamp < this.now() - retentionDays * MS_PER_DAY
    const needsCompaction = this.records.length > Math.ceil(maxRecords * 1.1) || needsRetentionPrune

    if (needsCompaction) {
      this.pruneInMemory()
      await this.enqueueWrite(() => this.rewriteFileAtomic())
      return
    }

    const filePath = this.resolveLogFilePath()
    const line = `${JSON.stringify(entry)}\n`
    await this.enqueueWrite(async () => {
      await mkdir(dirname(filePath), { recursive: true })
      await appendFile(filePath, line, 'utf8')
    })
  }

  async reconcileRemoteEntries(
    subscriptionId: string,
    entries: readonly RemoteBillingUsageEntry[],
  ): Promise<{ matched: number; learnedModels: number }> {
    let learnedModels = 0
    for (const entry of entries) {
      if (entry.unitPrices && this.learnPricing(entry.model, entry.unitPrices)) {
        learnedModels += 1
      }
    }

    const alreadyMatchedRemoteIds = new Set<string>()
    for (const rec of this.records) {
      if (rec.cost.remoteUsageId) alreadyMatchedRemoteIds.add(rec.cost.remoteUsageId)
    }

    let matched = 0
    for (const entry of entries) {
      if (entry.type !== 'model_usage') continue
      if (alreadyMatchedRemoteIds.has(entry.id)) continue

      const entryUuid = entry.id.startsWith('workspace-usage:')
        ? entry.id.slice('workspace-usage:'.length)
        : entry.id

      // 1. Exact requestId match
      let candidate: UsageRecord | undefined = this.records.find(
        r => r.subscriptionId === subscriptionId
          && r.status === 'success'
          && r.cost.source !== 'reconciled'
          && r.providerRequestId !== undefined
          && (r.providerRequestId === entryUuid || r.providerRequestId === entry.id),
      )

      // 2. Token + model + timestamp window match (±180s)
      if (!candidate) {
        let bestDelta = Infinity
        for (const r of this.records) {
          if (r.subscriptionId !== subscriptionId || r.status !== 'success') continue
          if (r.cost.source === 'reconciled') continue
          if (r.model !== entry.model) continue

          const deltaMs = Math.abs(entry.createdAt - r.timestamp)
          if (deltaMs > 180_000) continue

          const localTotalInput = r.usage.inputTokens + r.usage.cacheReadTokens
          const tokenMatch = (
            localTotalInput === entry.inputTokens
            && r.usage.outputTokens === entry.outputTokens
            && r.usage.cacheReadTokens === entry.cacheReadTokens
          ) || (
            r.usage.inputTokens === entry.inputTokens
            && r.usage.outputTokens === entry.outputTokens
            && r.usage.cacheReadTokens === entry.cacheReadTokens
          )
          if (!tokenMatch) continue

          if (deltaMs < bestDelta) {
            bestDelta = deltaMs
            candidate = r
          }
        }
      }

      if (candidate) {
        const uncachedCost = entry.unitPrices?.inputPer1M !== undefined
          ? roundUsd((candidate.usage.inputTokens / 1_000_000) * entry.unitPrices.inputPer1M)
          : candidate.cost.input
        const cacheReadCost = entry.unitPrices?.cacheReadPer1M !== undefined
          ? roundUsd((candidate.usage.cacheReadTokens / 1_000_000) * entry.unitPrices.cacheReadPer1M)
          : candidate.cost.cacheRead
        const cacheWriteCost = entry.unitPrices?.cacheWritePer1M !== undefined
          ? roundUsd((candidate.usage.cacheWriteTokens / 1_000_000) * entry.unitPrices.cacheWritePer1M)
          : candidate.cost.cacheWrite
        const outputCost = entry.unitPrices?.outputPer1M !== undefined
          ? roundUsd((candidate.usage.outputTokens / 1_000_000) * entry.unitPrices.outputPer1M)
          : candidate.cost.output

        candidate.cost = {
          ...(uncachedCost !== undefined ? { input: uncachedCost } : {}),
          ...(cacheReadCost !== undefined ? { cacheRead: cacheReadCost } : {}),
          ...(cacheWriteCost !== undefined ? { cacheWrite: cacheWriteCost } : {}),
          ...(outputCost !== undefined ? { output: outputCost } : {}),
          total: roundUsd(entry.listChargedUsd),
          currency: 'USD',
          source: 'reconciled',
          walletChargedUsd: roundUsd(entry.walletChargedUsd),
          ...(entry.planContributionUsd !== undefined ? { planContributionUsd: roundUsd(entry.planContributionUsd) } : {}),
          ...(entry.planMultiplier !== undefined ? { planMultiplier: entry.planMultiplier } : {}),
          ...(entry.usageType ? { usageType: entry.usageType } : {}),
          remoteUsageId: entry.id,
        }
        alreadyMatchedRemoteIds.add(entry.id)
        matched += 1
      }
    }

    if (matched > 0) {
      await this.enqueueWrite(() => this.rewriteFileAtomic())
    }
    return { matched, learnedModels }
  }

  async syncSubscriptionBilling(
    sub: SubscriptionConfigEntry,
    options: PluginOptions,
    resolveSecret: ResolveSecret,
    fetchImpl: typeof fetch = fetch,
    limit = 50,
    signal?: AbortSignal,
  ): Promise<{ fetched: number; matched: number; learnedModels: number; error?: string }> {
    const wsId = sub.workspaceId?.trim()
    const tokenRef = sub.sessionTokenRef?.trim()
    if (!wsId || !tokenRef) {
      return { fetched: 0, matched: 0, learnedModels: 0 }
    }

    const token = await resolveSecret(tokenRef)
    if (!token) {
      return { fetched: 0, matched: 0, learnedModels: 0, error: `Missing session token "${tokenRef}"` }
    }

    const apiBase = normalizeBaseUrl(options.quotaApiBaseUrl)
    const url = `${apiBase}/api/v1/workspaces/${encodeURIComponent(wsId)}/billing/usage?limit=${Math.max(1, Math.min(100, limit))}`
    try {
      const res = await fetchImpl(url, {
        headers: {
          accept: 'application/json',
          cookie: formatSessionCookieHeader(token),
          'x-vela-workspace-id': wsId,
        },
        signal,
      })
      if (!res.ok) {
        return { fetched: 0, matched: 0, learnedModels: 0, error: `HTTP ${res.status} from billing/usage` }
      }
      const payload: unknown = await res.json()
      const { entries } = parseRemoteBillingUsagePayload(payload)
      const { matched, learnedModels } = await this.reconcileRemoteEntries(sub.id, entries)
      return { fetched: entries.length, matched, learnedModels }
    } catch (error) {
      return {
        fetched: 0,
        matched: 0,
        learnedModels: 0,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  async syncAllBilling(
    options: PluginOptions,
    resolveSecret: ResolveSecret,
    fetchImpl: typeof fetch = fetch,
    limit = 50,
    signal?: AbortSignal,
  ): Promise<BillingSyncResult> {
    const eligible = options.subscriptions.filter(
      s => s.enabled && Boolean(s.workspaceId?.trim()) && Boolean(s.sessionTokenRef?.trim()),
    )
    if (eligible.length === 0) {
      return { syncedSubscriptions: 0, fetchedEntries: 0, matchedRecords: 0, learnedModels: 0, errors: [] }
    }

    const results = await Promise.all(
      eligible.map(async (sub) => ({
        sub,
        res: await this.syncSubscriptionBilling(sub, options, resolveSecret, fetchImpl, limit, signal),
      })),
    )

    let fetchedEntries = 0
    let matchedRecords = 0
    let learnedModels = 0
    const errors: string[] = []
    for (const item of results) {
      fetchedEntries += item.res.fetched
      matchedRecords += item.res.matched
      learnedModels += item.res.learnedModels
      if (item.res.error) {
        errors.push(`${item.sub.name}: ${item.res.error}`)
      }
    }
    if (matchedRecords > 0 || learnedModels > 0) {
      this.onLog?.('info', `Billing sync: matched=${matchedRecords}, learnedModels=${learnedModels}`)
    }
    return {
      syncedSubscriptions: eligible.length,
      fetchedEntries,
      matchedRecords,
      learnedModels,
      errors,
    }
  }

  private filterRecords(filter?: UsageQueryFilter): UsageRecord[] {
    const f = filter ?? {}
    const includeUnassigned = f.includeUnassigned !== false
    const needle = f.search?.trim().toLowerCase()

    return this.records.filter((r) => {
      if (f.from !== undefined && r.timestamp < f.from) return false
      if (f.to !== undefined && r.timestamp > f.to) return false
      if (f.subscriptionId && r.subscriptionId !== f.subscriptionId) return false
      if (f.model && r.model !== f.model) return false
      if (f.sessionGroup && r.sessionGroup !== f.sessionGroup) return false
      if (f.status && r.status !== f.status) return false
      if (!includeUnassigned && r.isUnassignedSession) return false
      if (needle) {
        const hay = `${r.sessionGroup} ${r.sessionId ?? ''} ${r.model} ${r.subscriptionName} ${r.subscriptionId} ${r.purpose ?? ''}`.toLowerCase()
        if (!hay.includes(needle)) return false
      }
      return true
    })
  }

  query(filter?: UsageQueryFilter): UsageOverviewPayload {
    const filtered = this.filterRecords(filter)
    const sortedDesc = [...filtered].sort((a, b) => b.timestamp - a.timestamp)

    let successes = 0
    let failures = 0
    let aborts = 0
    let inputTokens = 0
    let cacheReadTokens = 0
    let cacheWriteTokens = 0
    let outputTokens = 0
    let reasoningTokens = 0
    let totalTokens = 0
    let totalCost = 0
    let walletChargedUsd = 0
    let planContributionUsd = 0
    let reconciledCost = 0
    let actualCost = 0
    let estimatedCost = 0

    const sessionMap = new Map<string, {
      sessionGroup: string
      sessionId?: string
      isUnassignedSession: boolean
      purpose?: string
      firstSeenAt: number
      lastSeenAt: number
      requests: number
      successes: number
      failures: number
      aborts: number
      models: Set<string>
      subscriptions: Set<string>
      inputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
      outputTokens: number
      reasoningTokens: number
      totalTokens: number
      totalCost: number
      walletChargedUsd: number
      planContributionUsd: number
      reconciledCost: number
      actualCost: number
      estimatedCost: number
      currency: string
    }>()

    const subMap = new Map<string, {
      subscriptionId: string
      subscriptionName: string
      requests: number
      successes: number
      failures: number
      aborts: number
      models: Set<string>
      inputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
      outputTokens: number
      reasoningTokens: number
      totalTokens: number
      totalCost: number
      walletChargedUsd: number
      planContributionUsd: number
      currency: string
    }>()

    const modelMap = new Map<string, {
      model: string
      requests: number
      successes: number
      failures: number
      aborts: number
      subscriptions: Set<string>
      inputTokens: number
      cacheReadTokens: number
      cacheWriteTokens: number
      outputTokens: number
      reasoningTokens: number
      totalTokens: number
      totalCost: number
      walletChargedUsd: number
      planContributionUsd: number
      currency: string
    }>()

    for (const r of filtered) {
      if (r.status === 'success') successes += 1
      else if (r.status === 'error') failures += 1
      else aborts += 1

      inputTokens += r.usage.inputTokens
      cacheReadTokens += r.usage.cacheReadTokens
      cacheWriteTokens += r.usage.cacheWriteTokens
      outputTokens += r.usage.outputTokens
      reasoningTokens += r.usage.reasoningTokens
      totalTokens += r.usage.totalTokens

      totalCost += r.cost.total
      walletChargedUsd += r.cost.walletChargedUsd ?? (r.cost.source === 'reconciled' ? 0 : r.cost.total)
      planContributionUsd += r.cost.planContributionUsd ?? 0
      if (r.cost.source === 'reconciled') reconciledCost += r.cost.total
      else if (r.cost.source === 'actual') actualCost += r.cost.total
      else if (r.cost.source === 'estimated') estimatedCost += r.cost.total

      // Session aggregation
      let s = sessionMap.get(r.sessionGroup)
      if (!s) {
        s = {
          sessionGroup: r.sessionGroup,
          sessionId: r.sessionId,
          isUnassignedSession: r.isUnassignedSession,
          purpose: r.purpose,
          firstSeenAt: r.timestamp,
          lastSeenAt: r.timestamp,
          requests: 0,
          successes: 0,
          failures: 0,
          aborts: 0,
          models: new Set(),
          subscriptions: new Set(),
          inputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
          totalCost: 0,
          walletChargedUsd: 0,
          planContributionUsd: 0,
          reconciledCost: 0,
          actualCost: 0,
          estimatedCost: 0,
          currency: r.cost.currency || 'USD',
        }
        sessionMap.set(r.sessionGroup, s)
      }
      s.firstSeenAt = Math.min(s.firstSeenAt, r.timestamp)
      s.lastSeenAt = Math.max(s.lastSeenAt, r.timestamp)
      s.requests += 1
      if (r.status === 'success') s.successes += 1
      else if (r.status === 'error') s.failures += 1
      else s.aborts += 1
      s.models.add(r.model)
      s.subscriptions.add(r.subscriptionName || r.subscriptionId)
      s.inputTokens += r.usage.inputTokens
      s.cacheReadTokens += r.usage.cacheReadTokens
      s.cacheWriteTokens += r.usage.cacheWriteTokens
      s.outputTokens += r.usage.outputTokens
      s.reasoningTokens += r.usage.reasoningTokens
      s.totalTokens += r.usage.totalTokens
      s.totalCost += r.cost.total
      s.walletChargedUsd += r.cost.walletChargedUsd ?? (r.cost.source === 'reconciled' ? 0 : r.cost.total)
      s.planContributionUsd += r.cost.planContributionUsd ?? 0
      if (r.cost.source === 'reconciled') s.reconciledCost += r.cost.total
      else if (r.cost.source === 'actual') s.actualCost += r.cost.total
      else if (r.cost.source === 'estimated') s.estimatedCost += r.cost.total

      // Subscription aggregation
      let sub = subMap.get(r.subscriptionId)
      if (!sub) {
        sub = {
          subscriptionId: r.subscriptionId,
          subscriptionName: r.subscriptionName || r.subscriptionId,
          requests: 0,
          successes: 0,
          failures: 0,
          aborts: 0,
          models: new Set(),
          inputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
          totalCost: 0,
          walletChargedUsd: 0,
          planContributionUsd: 0,
          currency: r.cost.currency || 'USD',
        }
        subMap.set(r.subscriptionId, sub)
      }
      sub.requests += 1
      if (r.status === 'success') sub.successes += 1
      else if (r.status === 'error') sub.failures += 1
      else sub.aborts += 1
      sub.models.add(r.model)
      sub.inputTokens += r.usage.inputTokens
      sub.cacheReadTokens += r.usage.cacheReadTokens
      sub.cacheWriteTokens += r.usage.cacheWriteTokens
      sub.outputTokens += r.usage.outputTokens
      sub.reasoningTokens += r.usage.reasoningTokens
      sub.totalTokens += r.usage.totalTokens
      sub.totalCost += r.cost.total
      sub.walletChargedUsd += r.cost.walletChargedUsd ?? (r.cost.source === 'reconciled' ? 0 : r.cost.total)
      sub.planContributionUsd += r.cost.planContributionUsd ?? 0

      // Model aggregation
      let m = modelMap.get(r.model)
      if (!m) {
        m = {
          model: r.model,
          requests: 0,
          successes: 0,
          failures: 0,
          aborts: 0,
          subscriptions: new Set(),
          inputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
          reasoningTokens: 0,
          totalTokens: 0,
          totalCost: 0,
          walletChargedUsd: 0,
          planContributionUsd: 0,
          currency: r.cost.currency || 'USD',
        }
        modelMap.set(r.model, m)
      }
      m.requests += 1
      if (r.status === 'success') m.successes += 1
      else if (r.status === 'error') m.failures += 1
      else m.aborts += 1
      m.subscriptions.add(r.subscriptionName || r.subscriptionId)
      m.inputTokens += r.usage.inputTokens
      m.cacheReadTokens += r.usage.cacheReadTokens
      m.cacheWriteTokens += r.usage.cacheWriteTokens
      m.outputTokens += r.usage.outputTokens
      m.reasoningTokens += r.usage.reasoningTokens
      m.totalTokens += r.usage.totalTokens
      m.totalCost += r.cost.total
      m.walletChargedUsd += r.cost.walletChargedUsd ?? (r.cost.source === 'reconciled' ? 0 : r.cost.total)
      m.planContributionUsd += r.cost.planContributionUsd ?? 0
    }

    const totalPrompt = inputTokens + cacheReadTokens + cacheWriteTokens
    const bySession: SessionUsageSummary[] = [...sessionMap.values()]
      .map((s) => {
        const prompt = s.inputTokens + s.cacheReadTokens + s.cacheWriteTokens
        return {
          sessionGroup: s.sessionGroup,
          ...(s.sessionId ? { sessionId: s.sessionId } : {}),
          isUnassignedSession: s.isUnassignedSession,
          ...(s.purpose ? { purpose: s.purpose } : {}),
          firstSeenAt: s.firstSeenAt,
          lastSeenAt: s.lastSeenAt,
          requests: s.requests,
          successes: s.successes,
          failures: s.failures,
          aborts: s.aborts,
          models: [...s.models],
          subscriptions: [...s.subscriptions],
          inputTokens: s.inputTokens,
          cacheReadTokens: s.cacheReadTokens,
          cacheWriteTokens: s.cacheWriteTokens,
          outputTokens: s.outputTokens,
          reasoningTokens: s.reasoningTokens,
          totalTokens: s.totalTokens,
          cacheHitRatio: prompt > 0 ? s.cacheReadTokens / prompt : 0,
          totalCost: roundUsd(s.totalCost),
          walletChargedUsd: roundUsd(s.walletChargedUsd),
          planContributionUsd: roundUsd(s.planContributionUsd),
          reconciledCost: roundUsd(s.reconciledCost),
          actualCost: roundUsd(s.actualCost),
          estimatedCost: roundUsd(s.estimatedCost),
          currency: s.currency,
        }
      })
      .sort((a, b) => b.lastSeenAt - a.lastSeenAt)

    const bySubscription: SubscriptionUsageSummary[] = [...subMap.values()]
      .map((s) => {
        const prompt = s.inputTokens + s.cacheReadTokens + s.cacheWriteTokens
        return {
          subscriptionId: s.subscriptionId,
          subscriptionName: s.subscriptionName,
          requests: s.requests,
          successes: s.successes,
          failures: s.failures,
          aborts: s.aborts,
          models: [...s.models],
          inputTokens: s.inputTokens,
          cacheReadTokens: s.cacheReadTokens,
          cacheWriteTokens: s.cacheWriteTokens,
          outputTokens: s.outputTokens,
          reasoningTokens: s.reasoningTokens,
          totalTokens: s.totalTokens,
          cacheHitRatio: prompt > 0 ? s.cacheReadTokens / prompt : 0,
          totalCost: roundUsd(s.totalCost),
          walletChargedUsd: roundUsd(s.walletChargedUsd),
          planContributionUsd: roundUsd(s.planContributionUsd),
          currency: s.currency,
        }
      })
      .sort((a, b) => b.totalCost - a.totalCost || b.requests - a.requests)

    const byModel: ModelUsageSummary[] = [...modelMap.values()]
      .map((m) => {
        const prompt = m.inputTokens + m.cacheReadTokens + m.cacheWriteTokens
        return {
          model: m.model,
          requests: m.requests,
          successes: m.successes,
          failures: m.failures,
          aborts: m.aborts,
          subscriptions: [...m.subscriptions],
          inputTokens: m.inputTokens,
          cacheReadTokens: m.cacheReadTokens,
          cacheWriteTokens: m.cacheWriteTokens,
          outputTokens: m.outputTokens,
          reasoningTokens: m.reasoningTokens,
          totalTokens: m.totalTokens,
          cacheHitRatio: prompt > 0 ? m.cacheReadTokens / prompt : 0,
          totalCost: roundUsd(m.totalCost),
          walletChargedUsd: roundUsd(m.walletChargedUsd),
          planContributionUsd: roundUsd(m.planContributionUsd),
          currency: m.currency,
        }
      })
      .sort((a, b) => b.totalCost - a.totalCost || b.requests - a.requests)

    const offset = Math.max(0, filter?.offset ?? 0)
    const limit = Math.max(1, Math.min(500, filter?.limit ?? 100))

    return {
      totalRecordsInStore: this.records.length,
      filteredCount: filtered.length,
      totals: {
        requests: filtered.length,
        successes,
        failures,
        aborts,
        inputTokens,
        cacheReadTokens,
        cacheWriteTokens,
        outputTokens,
        reasoningTokens,
        totalTokens,
        cacheHitRatio: totalPrompt > 0 ? cacheReadTokens / totalPrompt : 0,
        totalCost: roundUsd(totalCost),
        walletChargedUsd: roundUsd(walletChargedUsd),
        planContributionUsd: roundUsd(planContributionUsd),
        reconciledCost: roundUsd(reconciledCost),
        actualCost: roundUsd(actualCost),
        estimatedCost: roundUsd(estimatedCost),
        currency: 'USD',
        sessionCount: bySession.length,
      },
      bySession,
      bySubscription,
      byModel,
      records: sortedDesc.slice(offset, offset + limit),
      learnedModels: Object.fromEntries(this.learnedPricing.entries()),
    }
  }

  getSessionRecords(sessionGroup: string, filter?: Pick<UsageQueryFilter, 'from' | 'to'>): UsageRecord[] {
    return this.filterRecords({
      ...filter,
      sessionGroup,
      includeUnassigned: true,
    }).sort((a, b) => b.timestamp - a.timestamp)
  }

  exportRecords(format: 'json' | 'csv', filter?: UsageQueryFilter): string {
    const sorted = this.filterRecords(filter).sort((a, b) => b.timestamp - a.timestamp)
    if (format === 'json') {
      return JSON.stringify(sorted, null, 2)
    }

    const headers = [
      'timestamp',
      'id',
      'sessionGroup',
      'sessionId',
      'purpose',
      'subscriptionId',
      'subscriptionName',
      'model',
      'reasoningEffort',
      'protocol',
      'routingReason',
      'attempt',
      'isFailover',
      'status',
      'httpStatus',
      'durationMs',
      'ttftMs',
      'inputTokens',
      'cacheReadTokens',
      'cacheWriteTokens',
      'outputTokens',
      'reasoningTokens',
      'totalTokens',
      'cacheHitRatio',
      'costTotal',
      'costSource',
      'costCurrency',
      'walletChargedUsd',
      'planContributionUsd',
      'usageType',
      'quotaPlanTier',
      'quotaRemainingRatio',
      'quotaBalanceUsd',
      'error',
    ]

    const lines = [headers.join(',')]
    for (const r of sorted) {
      lines.push([
        new Date(r.timestamp).toISOString(),
        r.id,
        r.sessionGroup,
        r.sessionId ?? '',
        r.purpose ?? '',
        r.subscriptionId,
        r.subscriptionName,
        r.model,
        r.reasoningEffort ?? '',
        r.protocol,
        r.routingReason,
        r.attempt,
        r.isFailover,
        r.status,
        r.httpStatus ?? '',
        r.durationMs,
        r.ttftMs ?? '',
        r.usage.inputTokens,
        r.usage.cacheReadTokens,
        r.usage.cacheWriteTokens,
        r.usage.outputTokens,
        r.usage.reasoningTokens,
        r.usage.totalTokens,
        r.usage.cacheHitRatio.toFixed(4),
        r.cost.total,
        r.cost.source,
        r.cost.currency,
        r.cost.walletChargedUsd ?? '',
        r.cost.planContributionUsd ?? '',
        r.cost.usageType ?? '',
        r.quotaAtCall.planTier ?? '',
        r.quotaAtCall.remainingRatio,
        r.quotaAtCall.balanceUsd ?? '',
        r.error ?? '',
      ].map(csvCell).join(','))
    }
    return `\uFEFF${lines.join('\r\n')}\r\n`
  }

  async clear(filter?: { before?: number; sessionGroup?: string }): Promise<{ removed: number; remaining: number }> {
    const beforeCount = this.records.length
    if (!filter || (filter.before === undefined && !filter.sessionGroup)) {
      this.records = []
    } else {
      this.records = this.records.filter((r) => {
        if (filter.sessionGroup && r.sessionGroup === filter.sessionGroup) return false
        if (filter.before !== undefined && r.timestamp < filter.before) return false
        return true
      })
    }
    await this.enqueueWrite(() => this.rewriteFileAtomic())
    return {
      removed: beforeCount - this.records.length,
      remaining: this.records.length,
    }
  }
}
