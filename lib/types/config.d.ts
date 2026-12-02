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
    usageTrackingEnabled?: boolean;
    usageLogDir?: string;
    usageRetentionDays?: number;
    usageMaxRecords?: number;
    defaultModels: ModelConfigEntry[];
    subscriptions: SubscriptionConfigEntry[];
}
export declare const DEFAULT_OPENDESIGN_MODELS: ModelConfigEntry[];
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
