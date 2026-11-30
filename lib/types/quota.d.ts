import type { PluginOptions, SubscriptionConfigEntry } from './config.ts';
export type QuotaStatus = 'ok' | 'unconfigured' | 'auth_error' | 'error';
export interface QuotaWindowSnapshot {
    readonly label: string;
    readonly durationSeconds?: number;
    readonly remainingRatio: number;
    readonly remainingCredits?: number;
    readonly limitCredits?: number;
    readonly resetsAt?: number;
}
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
    readonly planTier?: string;
    readonly balanceUsd?: number;
    readonly windows?: readonly QuotaWindowSnapshot[];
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
 * Format a stored session token or cookie string into a valid HTTP `Cookie` header.
 * Note: Better-Auth session tokens frequently end with base64 `=` padding, so
 * checking `token.includes('=')` alone is unsafe and breaks bare tokens.
 */
export declare function formatSessionCookieHeader(token: string): string;
/**
 * Parse OpenDesign wallet/balance, billing/preflight (`codingPlan`), or generic quota JSON payloads.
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
    observeResponseHeaders(subscriptionId: string, headers: Headers): void;
    refreshAll(options: PluginOptions, signal?: AbortSignal): Promise<QuotaSnapshot[]>;
    refreshOne(sub: SubscriptionConfigEntry, options: PluginOptions, signal?: AbortSignal): Promise<QuotaSnapshot>;
}
