import { type RetryPolicyConfig } from '@deepseek-ai/dsh-llm';
import z from '@deepseek-ai/schemastery';
export type ProtocolKind = 'openai-completions' | 'anthropic-messages' | 'openai-responses';
export interface ModelPricing {
    inputPer1M?: number;
    cacheReadPer1M?: number;
    cacheWritePer1M?: number;
    outputPer1M?: number;
    currency?: string;
}
export interface ModelConfigEntry {
    id: string;
    name?: string;
    protocol?: ProtocolKind;
    contextWindow?: number;
    maxTokens?: number;
    supportsImages?: boolean;
    reasoningEfforts?: string[];
    pricing?: ModelPricing;
}
export declare const DEFAULT_MAX_CONCURRENCY = 10;
export interface SubscriptionConfigEntry {
    id: string;
    name: string;
    enabled: boolean;
    apiKeyRef: string;
    baseUrl?: string;
    protocol?: ProtocolKind;
    weight: number;
    maxConcurrency?: number;
    workspaceId?: string;
    sessionTokenRef?: string;
    quotaUrl?: string;
    quotaAuthHeader?: string;
    models?: ModelConfigEntry[];
}
export interface PluginOptions {
    providerName: string;
    defaultBaseUrl: string;
    defaultProtocol: ProtocolKind;
    quotaApiBaseUrl: string;
    cacheTtlMs: number;
    cooldownBaseMs: number;
    cooldownMaxMs: number;
    quotaPollIntervalMs: number;
    subagentPriorityDispatch?: boolean;
    /** Provider-owned model-request retry policy; omission uses normal mode with five retries. */
    retryPolicy?: RetryPolicyConfig;
    usageTrackingEnabled?: boolean;
    usageLogDir?: string;
    usageRetentionDays?: number;
    usageMaxRecords?: number;
    defaultModels: ModelConfigEntry[];
    subscriptions: SubscriptionConfigEntry[];
}
export declare const DEFAULT_OPENDESIGN_MODELS: ModelConfigEntry[];
/**
 * Fallback list prices for OpenDesign models, in USD per 1M tokens.
 *
 * The upstream `/v1/models` catalog publishes no price fields at all, so without
 * a local table every call would end up with `cost.source === 'unknown'` and the
 * usage tab would report `$0.00` for real traffic. These figures come from the
 * authoritative numbers OpenDesign returns for already-reconciled billing
 * entries (`unitPrices`), so they agree with what the account is actually
 * charged. Values learned from live billing reconciliation always win over this
 * table.
 */
export declare const FALLBACK_MODEL_PRICING: Record<string, ModelPricing>;
export declare function lookupFallbackPricing(modelId: string | undefined): ModelPricing | undefined;
export type Config = {
    [K in keyof PluginOptions]: PluginOptions[K] | {
        get(): PluginOptions[K];
    };
};
export declare const Config: z<Config>;
export declare function readPluginOptions(config: Config | PluginOptions): PluginOptions;
export declare function normalizeBaseUrl(url: string): string;
export declare function resolveSubscriptionBaseUrl(sub: SubscriptionConfigEntry, options: PluginOptions): string;
export declare function resolveSubscriptionMaxConcurrency(sub: Pick<SubscriptionConfigEntry, 'maxConcurrency'>): number;
export declare function resolveProtocolForRequest(sub: SubscriptionConfigEntry, modelId: string, options: PluginOptions): ProtocolKind;
