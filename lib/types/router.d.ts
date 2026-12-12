import type { GenerateOptions, TokenUsage, ToolSchema } from '@deepseek-ai/dsh-llm';
import { type PluginOptions, type SubscriptionConfigEntry } from './config.ts';
import type { QuotaManager, QuotaSnapshot } from './quota.ts';
export type SelectionReason = 'cache-hit' | 'weighted-quota' | 'subagent-priority' | 'failover-fallback';
export declare function isBackgroundAuxiliaryPurpose(purpose?: string): boolean;
export declare function isSubagentRequest(request: Pick<GenerateOptions<string>, 'purpose' | 'sessionId'>, hasActiveSiblingForSession?: boolean): boolean;
/**
 * Affinity slots of background sidecars live in their own namespace so a sidecar
 * (timeline report, memory maintenance, session title, compaction, ...) can never
 * overwrite the prefix pin of the conversation turn that spawned it. Two sidecars
 * that share a purpose still get their own slot per prefix, so repeated sidecar
 * prefixes keep hitting their own warm pin.
 */
export declare function auxiliaryAffinitySlot(purpose: string, baseKey: string, prefixHash: string): string;
export interface AffinityEntry {
    readonly key: string;
    readonly subscriptionId: string;
    readonly model: string;
    readonly prefixHash: string;
    readonly createdAt: number;
    lastUsedAt: number;
    expiresAt: number;
    hitCount: number;
}
/**
 * Optional failure context. Every field is optional so existing call sites keep
 * their exact behavior when they pass nothing.
 */
export interface FailureContext {
    /** Affinity slot of the request that just failed (as returned by `selectSubscription`). */
    sessionKey?: string;
    /** Caller already knows the error is a transient transport/gateway fault. */
    transient?: boolean;
    /** HTTP status observed by the caller, when the transport surfaced one. */
    statusCode?: number;
}
export interface SubscriptionRuntimeStats {
    readonly subscriptionId: string;
    requests: number;
    activeRequests: number;
    failures: number;
    consecutiveFailures: number;
    cooldownUntil: number;
    lastError?: string;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    inputTokens: number;
    outputTokens: number;
}
export interface RoutingCandidateInfo {
    readonly subscription: SubscriptionConfigEntry;
    readonly quota: QuotaSnapshot;
    readonly effectiveWeight: number;
    readonly dispatchPriority: number;
    readonly inCooldown: boolean;
    readonly cooldownRemainingMs: number;
    readonly activeConcurrency: number;
    readonly maxConcurrency: number;
}
export interface SelectionResult {
    readonly subscription: SubscriptionConfigEntry;
    readonly reason: SelectionReason;
    readonly sessionKey: string;
    readonly prefixHash: string;
    readonly effectiveWeight: number;
}
export interface SubscriptionRouterOptions {
    quotaManager: QuotaManager;
    now?: () => number;
    random?: () => number;
}
/**
 * Hard cap on the affinity map. Auxiliary slots embed the prefix hash in their key, so a
 * long-running process with a large `cacheTtlMs` could otherwise grow the map without bound
 * (every sidecar purpose/prefix pair adds an entry that only expires on TTL).
 */
export declare const MAX_AFFINITY_ENTRIES = 512;
export declare function isTransientFailureSignal(failure: FailureContext & {
    message?: string;
}): boolean;
export declare function isHardSubscriptionFailure(failure: FailureContext & {
    message?: string;
}): boolean;
/**
 * Compute a stable prefix fingerprint from the system prompt and leading user turn.
 * If compaction rewrites/truncates the leading context, the fingerprint changes so
 * cache affinity breaks cleanly rather than sticking to a cold cache.
 */
export declare function computePrefixHash(options: Pick<GenerateOptions, 'system' | 'messages'> & {
    tools?: readonly ToolSchema[];
}): string;
export declare function sessionRoutingKey(options: Pick<GenerateOptions, 'sessionId' | 'model' | 'system' | 'messages'>, prefixHash: string): string;
/**
 * Affinity slot actually used by a request: conversation turns keep the historical
 * `sessionRoutingKey` shape verbatim, while background sidecars are redirected into
 * the purpose-namespaced auxiliary slot so they cannot clobber the main pin.
 */
export declare function affinitySlotForKey(request: Pick<GenerateOptions<string>, 'sessionId' | 'model' | 'system' | 'messages' | 'purpose'>, baseKey: string, prefixHash: string): string;
export declare class SubscriptionRouter {
    private readonly quotaManager;
    private readonly now;
    private readonly random;
    private readonly affinity;
    private readonly stats;
    private readonly activeSessions;
    private readonly capacityWaiters;
    constructor(options: SubscriptionRouterOptions);
    getStats(subscriptionId: string): SubscriptionRuntimeStats;
    activeAffinityCount(now?: number): number;
    activeAffinityCountFor(subscriptionId: string, now?: number): number;
    activeConcurrencyFor(subscriptionId: string): number;
    hasActiveSession(sessionId: string): boolean;
    beginRequest(subscriptionId: string, sessionId?: string, purpose?: string): number;
    endRequest(subscriptionId: string, sessionId?: string, purpose?: string): number;
    hasAvailableCapacity(options: PluginOptions, excludeIds?: ReadonlySet<string>): boolean;
    waitForAvailableCapacity(options: PluginOptions, excludeIds: ReadonlySet<string> | undefined, timeoutMs: number, signal?: AbortSignal): Promise<boolean>;
    private pruneExpiredAffinity;
    /**
     * Keep the affinity map bounded. Expired pins go first (they are worthless anyway); if the
     * map is still over the cap, the least-recently-used pins are evicted. O(n) on an overflow
     * only — the common path is a single size comparison.
     */
    private enforceAffinityLimit;
    evaluateCandidates(options: PluginOptions, excludeIds?: ReadonlySet<string>): RoutingCandidateInfo[];
    selectSubscription(request: Pick<GenerateOptions<string>, 'sessionId' | 'model' | 'system' | 'messages' | 'purpose' | 'tools'>, options: PluginOptions, excludeIds?: ReadonlySet<string>): SelectionResult | undefined;
    recordAttempt(subscriptionId: string): void;
    recordSuccess(subscriptionId: string, sessionKey: string, model: string, prefixHash: string, options: PluginOptions, usage?: TokenUsage): void;
    recordFailure(subscriptionId: string, message: string, options: PluginOptions, retryAfterMs?: number, status?: number, failure?: FailureContext): void;
    clearCooldown(subscriptionId: string): void;
}
