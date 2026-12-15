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
export interface ModelFamilyRule {
    readonly pattern: RegExp;
    readonly defaults: Omit<ModelConfigEntry, 'id' | 'name'>;
}
/**
 * Family-level metadata templates used as a fill-only fallback when neither upstream
 * `/v1/models` nor exact-ID `defaultModels` supplies `contextWindow` / `maxTokens` / etc.
 * Ordered from most specific to most general so dated snapshots and variants (e.g.
 * `deepseek-v4.1-flash-1214`, `deepseek-v4.1-flash-eco`, future `-MMDD` releases)
 * automatically inherit the right output cap instead of silently omitting `max_tokens`.
 */
export declare const MODEL_FAMILY_DEFAULTS: readonly ModelFamilyRule[];
/**
 * Resolve fill-only fallback metadata for a model ID without injecting extra models into
 * the catalog. Precedence (field-by-field, fill-only):
 * 1. Exact ID in user-configured `defaultModels`
 * 2. Longest `<baseId>-` prefix match in user-configured `defaultModels`
 * 3. Exact ID in built-in `DEFAULT_OPENDESIGN_MODELS` (immune to stale YAML snapshots)
 * 4. Longest `<baseId>-` prefix match in built-in `DEFAULT_OPENDESIGN_MODELS`
 * 5. First matching rule in `MODEL_FAMILY_DEFAULTS`
 */
export declare function lookupFallbackModelMetadata(modelId: string, configuredDefaults?: readonly ModelConfigEntry[]): Partial<Omit<ModelConfigEntry, 'id' | 'name'>> | undefined;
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
