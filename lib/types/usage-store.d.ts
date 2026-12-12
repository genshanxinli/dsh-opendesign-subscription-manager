import type { ModelPricing, PluginOptions, ProtocolKind, SubscriptionConfigEntry } from './config.ts';
import type { QuotaSnapshot, QuotaStatus, ResolveSecret } from './quota.ts';
import type { SelectionReason } from './router.ts';
import type { UpstreamCostMeta } from './protocols/sse.ts';
import type { SessionContextMetadata } from './session-meta.ts';
export type CostSource = 'reconciled' | 'actual' | 'estimated' | 'unknown';
export type UsageStatus = 'success' | 'error' | 'aborted';
export interface CostBreakdown {
    readonly input?: number;
    readonly cacheRead?: number;
    readonly cacheWrite?: number;
    readonly output?: number;
    readonly total: number;
    readonly currency: string;
    readonly source: CostSource;
    readonly walletChargedUsd?: number;
    readonly planContributionUsd?: number;
    readonly planMultiplier?: number;
    readonly usageType?: string;
    readonly remoteUsageId?: string;
}
export interface SubscriptionQuotaAtCall {
    readonly status: QuotaStatus;
    readonly source: 'remote' | 'headers' | 'none';
    readonly remainingRatio: number;
    readonly remainingAmount?: number;
    readonly limitAmount?: number;
    readonly balanceUsd?: number;
    readonly currency?: string;
    readonly planTier?: string;
    readonly windowLabel?: string;
}
export interface UsageTokenMetrics {
    readonly inputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly outputTokens: number;
    readonly reasoningTokens: number;
    readonly totalTokens: number;
    readonly cacheHitRatio: number;
}
export interface UsageRecord {
    readonly id: string;
    readonly timestamp: number;
    readonly sessionId?: string;
    readonly sessionGroup: string;
    readonly isUnassignedSession: boolean;
    readonly parentSessionId?: string;
    readonly rootSessionId?: string;
    readonly sessionOrigin?: string;
    readonly delegationDepth?: number;
    readonly subagentName?: string;
    readonly subagentLabel?: string;
    readonly subagentMode?: string;
    readonly sessionTitle?: string;
    readonly workspaceId?: string;
    readonly workspaceTitle?: string;
    readonly purpose?: string;
    readonly providerRequestId?: string;
    readonly subscriptionId: string;
    readonly subscriptionName: string;
    readonly model: string;
    readonly reasoningEffort?: string;
    readonly protocol: ProtocolKind;
    readonly routingReason: SelectionReason;
    readonly attempt: number;
    readonly isFailover: boolean;
    readonly status: UsageStatus;
    readonly httpStatus?: number;
    readonly error?: string;
    readonly durationMs: number;
    readonly ttftMs?: number;
    readonly usage: UsageTokenMetrics;
    cost: CostBreakdown;
    readonly quotaAtCall: SubscriptionQuotaAtCall;
}
export interface RemoteBillingUsageEntry {
    readonly id: string;
    readonly type: string;
    readonly model: string;
    readonly createdAt: number;
    readonly inputTokens: number;
    readonly outputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly listChargedUsd: number;
    readonly walletChargedUsd: number;
    readonly planContributionUsd?: number;
    readonly planMultiplier?: number;
    readonly usageType?: string;
    readonly unitPrices?: ModelPricing;
}
export interface SessionUsageNodeMetrics {
    readonly firstSeenAt: number;
    readonly lastSeenAt: number;
    readonly requests: number;
    readonly successes: number;
    readonly failures: number;
    readonly aborts: number;
    readonly models: readonly string[];
    readonly subscriptions: readonly string[];
    readonly inputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly outputTokens: number;
    readonly reasoningTokens: number;
    readonly totalTokens: number;
    readonly cacheHitRatio: number;
    readonly totalCost: number;
    readonly walletChargedUsd: number;
    readonly planContributionUsd: number;
    readonly reconciledCost: number;
    readonly actualCost: number;
    readonly estimatedCost: number;
    readonly currency: string;
}
export interface SubagentUsageSummary extends SessionUsageNodeMetrics {
    readonly sessionId: string;
    readonly sessionGroup: string;
    readonly parentSessionId?: string;
    readonly rootSessionId?: string;
    readonly delegationDepth?: number;
    readonly subagentName?: string;
    readonly subagentLabel?: string;
    readonly subagentMode?: string;
    readonly sessionTitle?: string;
    readonly canOpen: boolean;
}
export interface SessionUsageSummary extends SessionUsageNodeMetrics {
    readonly sessionGroup: string;
    readonly sessionId?: string;
    readonly rootSessionId?: string;
    readonly isUnassignedSession: boolean;
    readonly purpose?: string;
    readonly sessionTitle?: string;
    readonly workspaceId?: string;
    readonly workspaceTitle?: string;
    readonly canOpen: boolean;
    readonly own: SessionUsageNodeMetrics;
    readonly children: readonly SubagentUsageSummary[];
}
export interface SubscriptionUsageSummary {
    readonly subscriptionId: string;
    readonly subscriptionName: string;
    readonly requests: number;
    readonly successes: number;
    readonly failures: number;
    readonly aborts: number;
    readonly models: readonly string[];
    readonly inputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly outputTokens: number;
    readonly reasoningTokens: number;
    readonly totalTokens: number;
    readonly cacheHitRatio: number;
    readonly totalCost: number;
    readonly walletChargedUsd: number;
    readonly planContributionUsd: number;
    readonly currency: string;
}
export interface ModelUsageSummary {
    readonly model: string;
    readonly requests: number;
    readonly successes: number;
    readonly failures: number;
    readonly aborts: number;
    readonly subscriptions: readonly string[];
    readonly inputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly outputTokens: number;
    readonly reasoningTokens: number;
    readonly totalTokens: number;
    readonly cacheHitRatio: number;
    readonly totalCost: number;
    readonly walletChargedUsd: number;
    readonly planContributionUsd: number;
    readonly currency: string;
}
export interface UsageTotals {
    readonly requests: number;
    readonly successes: number;
    readonly failures: number;
    readonly aborts: number;
    readonly inputTokens: number;
    readonly cacheReadTokens: number;
    readonly cacheWriteTokens: number;
    readonly outputTokens: number;
    readonly reasoningTokens: number;
    readonly totalTokens: number;
    readonly cacheHitRatio: number;
    readonly totalCost: number;
    readonly walletChargedUsd: number;
    readonly planContributionUsd: number;
    readonly reconciledCost: number;
    readonly actualCost: number;
    readonly estimatedCost: number;
    readonly currency: string;
    readonly sessionCount: number;
}
export interface UsageQueryFilter {
    readonly from?: number;
    readonly to?: number;
    readonly subscriptionId?: string;
    readonly model?: string;
    readonly sessionGroup?: string;
    readonly status?: UsageStatus;
    readonly includeUnassigned?: boolean;
    readonly search?: string;
    readonly limit?: number;
    readonly offset?: number;
}
export interface UsageOverviewPayload {
    readonly totalRecordsInStore: number;
    readonly filteredCount: number;
    readonly totals: UsageTotals;
    readonly bySession: readonly SessionUsageSummary[];
    readonly bySubscription: readonly SubscriptionUsageSummary[];
    readonly byModel: readonly ModelUsageSummary[];
    readonly records: readonly UsageRecord[];
    readonly learnedModels: Record<string, ModelPricing>;
}
export interface BillingSyncResult {
    readonly syncedSubscriptions: number;
    readonly fetchedEntries: number;
    readonly matchedRecords: number;
    readonly learnedModels: number;
    readonly errors: readonly string[];
}
export interface UsageStoreOptions {
    getOptions: () => PluginOptions;
    logFilePath?: string;
    now?: () => number;
    onLog?: (level: 'info' | 'warn', message: string) => void;
    /**
     * Static list-price lookup used as the last resort once a model has no
     * configured and no learned price. Supplying it is what keeps historical
     * `unknown` records repricable after the fact.
     */
    getFallbackPricing?: (modelId: string) => ModelPricing | undefined;
    resolveSessionMetadata?: (sessionId: string) => Promise<SessionContextMetadata | undefined> | SessionContextMetadata | undefined;
    resolveSessionMetadataSync?: (sessionId: string) => SessionContextMetadata | undefined;
}
export interface SessionRecordsQueryOptions extends Pick<UsageQueryFilter, 'from' | 'to' | 'subscriptionId' | 'model' | 'status' | 'search'> {
    readonly sessionId?: string;
    readonly includeChildren?: boolean;
}
export declare function calculateCost(usage: Pick<UsageTokenMetrics, 'inputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'outputTokens'>, pricing?: ModelPricing, upstream?: UpstreamCostMeta): CostBreakdown;
export declare function parseRemoteBillingUsagePayload(payload: unknown): {
    entries: RemoteBillingUsageEntry[];
    nextCursor?: string;
    hasMore: boolean;
};
export declare function snapshotQuotaAtCall(snap: QuotaSnapshot): SubscriptionQuotaAtCall;
export declare function resolveSessionGroup(sessionId?: string, purpose?: string): {
    sessionGroup: string;
    isUnassignedSession: boolean;
};
export declare class UsageStore {
    private readonly getOptions;
    private readonly explicitLogFilePath?;
    private readonly now;
    private readonly onLog?;
    private readonly resolveSessionMetadataFn?;
    private readonly resolveSessionMetadataSyncFn?;
    private readonly getFallbackPricingFn?;
    private records;
    private readonly learnedPricing;
    private readonly sessionMetaCache;
    private writeQueue;
    constructor(options: UsageStoreOptions);
    invalidateSessionMetadata(sessionId?: string): void;
    private getMetaSync;
    resolveMetadataForRecords(records?: readonly UsageRecord[]): Promise<void>;
    resolveLogFilePath(): string;
    /**
     * Sidecar holding prices learned from remote billing reconciliation. It lives
     * next to `records.jsonl` so a single usage directory stays self-contained.
     */
    resolvePricingFilePath(): string;
    getLearnedPricing(modelId: string): ModelPricing | undefined;
    learnPricing(modelId: string, pricing: ModelPricing): boolean;
    /**
     * Price for a model: learned from billing first (authoritative), then the
     * static list-price table. Returns undefined when neither is available.
     */
    resolvePricing(modelId: string | undefined): ModelPricing | undefined;
    private persistLearnedPricing;
    private loadLearnedPricing;
    /**
     * Reprice historical records that were written before any price was known.
     * Records already carrying a reconciled or actual cost keep their figures.
     * Returns the number of records whose cost changed.
     */
    repriceUnknownRecords(): number;
    private enqueueWrite;
    /** Await every queued disk write. Used by tests and shutdown paths. */
    flushWrites(): Promise<void>;
    private pruneInMemory;
    private rewriteFileAtomic;
    load(): Promise<void>;
    record(entry: UsageRecord): Promise<void>;
    reconcileRemoteEntries(subscriptionId: string, entries: readonly RemoteBillingUsageEntry[]): Promise<{
        matched: number;
        learnedModels: number;
    }>;
    syncSubscriptionBilling(sub: SubscriptionConfigEntry, options: PluginOptions, resolveSecret: ResolveSecret, fetchImpl?: typeof fetch, limit?: number, signal?: AbortSignal): Promise<{
        fetched: number;
        matched: number;
        learnedModels: number;
        error?: string;
    }>;
    syncAllBilling(options: PluginOptions, resolveSecret: ResolveSecret, fetchImpl?: typeof fetch, limit?: number, signal?: AbortSignal): Promise<BillingSyncResult>;
    private enrichRecord;
    private isSubagentRecord;
    private resolveRootGroup;
    private filterRecords;
    queryAsync(filter?: UsageQueryFilter): Promise<UsageOverviewPayload>;
    query(filter?: UsageQueryFilter): UsageOverviewPayload;
    getSessionRecordsAsync(sessionGroupOrId: string, options?: SessionRecordsQueryOptions): Promise<UsageRecord[]>;
    getSessionRecords(sessionGroupOrId: string, options?: SessionRecordsQueryOptions): UsageRecord[];
    exportRecordsAsync(format: 'json' | 'csv', filter?: UsageQueryFilter): Promise<string>;
    exportRecords(format: 'json' | 'csv', filter?: UsageQueryFilter): string;
    clear(filter?: {
        before?: number;
        sessionGroup?: string;
    }): Promise<{
        removed: number;
        remaining: number;
    }>;
}
