import type { PluginOptions, SubscriptionConfigEntry } from './config.ts';
export type QuotaStatus = 'ok' | 'unconfigured' | 'auth_error' | 'error';
export interface QuotaSnapshot {
    readonly subscriptionId: string;
    readonly status: QuotaStatus;
    /** Remaining ratio in [0, 1]. `1` when unconfigured (degrades to static baseWeight). */
    readonly remainingRatio: number;
    /** Remaining balance/credits when reported by remote API. */
    readonly remainingAmount?: number;
    /** Total/limit balance/credits when reported by remote API. */
    readonly limitAmount?: number;
    readonly currency?: string;
    readonly windowLabel?: string;
    readonly resetAt?: number;
    readonly lastUpdatedAt?: number;
    readonly source: 'remote' | 'headers' | 'none';
    readonly error?: string;
}
export type ResolveSecret = (ref: string) => Promise<string | undefined>;
export interface QuotaManagerOptions {
    resolveSecret: ResolveSecret;
    fetchImpl?: typeof fetch;
    now?: () => number;
}
/**
 * Parse OpenDesign wallet/balance, billing/preflight, or generic quota JSON payloads.
 * Supports:
 * - `{ balance, limit }` / `{ remaining, total }` / `{ available, quota }`
 * - `{ data: { ... } }` envelopes
 * - `{ windows: [{ name, remainingRatio | used, limit, resetAt }] }`
 * - `{ allowed: false }` or `remaining <= 0` -> ratio 0
 */
export declare function parseRemoteQuotaPayload(subscriptionId: string, walletPayload: unknown, preflightPayload: unknown, now: number): QuotaSnapshot;
export declare class QuotaManager {
    private readonly snapshots;
    private readonly resolveSecret;
    private readonly fetchImpl;
    private readonly now;
    constructor(options: QuotaManagerOptions);
    getSnapshot(subscriptionId: string): QuotaSnapshot;
    getAllSnapshots(subscriptions: readonly SubscriptionConfigEntry[]): QuotaSnapshot[];
    setSnapshot(snapshot: QuotaSnapshot): void;
    /**
     * Update runtime rate-limit/remaining ratio from inference response headers
     * when remote account quota is not configured.
     */
    observeResponseHeaders(subscriptionId: string, headers: Headers): void;
    refreshAll(options: PluginOptions, signal?: AbortSignal): Promise<QuotaSnapshot[]>;
    refreshOne(sub: SubscriptionConfigEntry, options: PluginOptions, signal?: AbortSignal): Promise<QuotaSnapshot>;
}
