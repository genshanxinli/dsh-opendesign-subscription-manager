import type { Context } from '@deepseek-ai/cordis';
import { type LlmModelInfo } from '@deepseek-ai/dsh-llm';
import { type PluginOptions } from './config.ts';
import { QuotaManager, type QuotaSnapshot } from './quota.ts';
import type { SubscriptionRouter } from './router.ts';
import type { OpenDesignLlmAdapter } from './adapter.ts';
import type { UsageStore } from './usage-store.ts';
export interface SubscriptionStatusView {
    readonly id: string;
    readonly name: string;
    readonly enabled: boolean;
    readonly weight: number;
    readonly effectiveWeight: number;
    readonly baseUrl: string;
    readonly protocol: string;
    readonly apiKeyRef: string;
    readonly apiKeyConfigured: boolean;
    readonly apiKeyPreview?: string;
    readonly workspaceId?: string;
    readonly sessionTokenRef?: string;
    readonly sessionTokenConfigured: boolean;
    readonly quotaUrl?: string;
    readonly quota: QuotaSnapshot;
    readonly inCooldown: boolean;
    readonly cooldownRemainingMs: number;
    readonly pinnedSessions: number;
    readonly activeConcurrency: number;
    readonly maxConcurrency: number;
    readonly stats: {
        readonly requests: number;
        readonly failures: number;
        readonly consecutiveFailures: number;
        readonly lastError?: string;
        readonly cacheReadTokens: number;
        readonly cacheWriteTokens: number;
        readonly inputTokens: number;
        readonly outputTokens: number;
        readonly cacheHitRatio: number;
    };
}
export interface OpenDesignStatusPayload {
    readonly providerId: 'opendesign';
    readonly providerName: string;
    readonly cacheTtlMs: number;
    readonly activeAffinityCount: number;
    readonly models: readonly LlmModelInfo[];
    readonly subscriptions: readonly SubscriptionStatusView[];
    readonly diagnostics: CatalogDiagnosticsView;
    readonly warnings: readonly string[];
}
export interface CatalogDiagnosticsView {
    readonly hasRemoteCatalog: boolean;
    readonly lastAttemptAt: number;
    readonly cachedModelCount: number;
    readonly discoveryErrors: Readonly<Record<string, string>>;
}
export interface HttpApiDeps {
    ctx: Context;
    getOptions: () => PluginOptions;
    quotaManager: QuotaManager;
    router: SubscriptionRouter;
    adapter: OpenDesignLlmAdapter;
    usageStore?: UsageStore;
    describeSecret: (ref: string) => Promise<{
        configured: boolean;
        preview?: string;
    }>;
    resolveSecret: (ref: string) => Promise<string | undefined>;
    setSecret: (ref: string, value: string) => Promise<void>;
    unsetSecret: (ref: string) => Promise<void>;
}
export declare function buildStatusPayload(deps: HttpApiDeps): Promise<OpenDesignStatusPayload>;
export declare function registerHttpApi(deps: HttpApiDeps): () => void;
