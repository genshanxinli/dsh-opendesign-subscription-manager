import type { GenerateOptions, TokenUsage } from '@deepseek-ai/dsh-llm';
import { type PluginOptions, type SubscriptionConfigEntry } from './config.ts';
import type { QuotaManager, QuotaSnapshot } from './quota.ts';
export type SelectionReason = 'cache-hit' | 'weighted-quota' | 'subagent-priority' | 'failover-fallback';
export declare function isSubagentRequest(request: Pick<GenerateOptions<string>, 'purpose' | 'sessionId'>, hasActiveSiblingForSession?: boolean): boolean;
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
 * Compute a stable prefix fingerprint from the system prompt and leading user turn.
 * If compaction rewrites/truncates the leading context, the fingerprint changes so
 * cache affinity breaks cleanly rather than sticking to a cold cache.
 */
export declare function computePrefixHash(options: Pick<GenerateOptions, 'system' | 'messages'>): string;
export declare function sessionRoutingKey(options: Pick<GenerateOptions, 'sessionId' | 'model' | 'system' | 'messages'>, prefixHash: string): string;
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
    beginRequest(subscriptionId: string, sessionId?: string): number;
    endRequest(subscriptionId: string, sessionId?: string): number;
    hasAvailableCapacity(options: PluginOptions, excludeIds?: ReadonlySet<string>): boolean;
    waitForAvailableCapacity(options: PluginOptions, excludeIds: ReadonlySet<string> | undefined, timeoutMs: number, signal?: AbortSignal): Promise<boolean>;
    private pruneExpiredAffinity;
    evaluateCandidates(options: PluginOptions, excludeIds?: ReadonlySet<string>): RoutingCandidateInfo[];
    selectSubscription(request: Pick<GenerateOptions<string>, 'sessionId' | 'model' | 'system' | 'messages' | 'purpose'>, options: PluginOptions, excludeIds?: ReadonlySet<string>): SelectionResult | undefined;
    recordAttempt(subscriptionId: string): void;
    recordSuccess(subscriptionId: string, sessionKey: string, model: string, prefixHash: string, options: PluginOptions, usage?: TokenUsage): void;
    recordFailure(subscriptionId: string, message: string, options: PluginOptions, retryAfterMs?: number, status?: number): void;
    clearCooldown(subscriptionId: string): void;
}
