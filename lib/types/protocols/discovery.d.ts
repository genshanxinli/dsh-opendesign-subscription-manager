import { type LlmModelInfo } from '@deepseek-ai/dsh-llm';
import type { ModelConfigEntry, ModelPricing, PluginOptions, SubscriptionConfigEntry } from '../config.ts';
import type { ResolveSecret } from '../quota.ts';
export declare const PROVIDER_ID = "opendesign";
export declare const DEFAULT_REASONING_EFFORTS: readonly string[];
export declare const MODEL_DISCOVERY_TIMEOUT_MS = 10000;
export interface SubscriptionModelFetchResult {
    readonly subscriptionId: string;
    readonly ok: boolean;
    readonly models: ModelConfigEntry[];
    readonly error?: string;
}
export interface DiscoverUnifiedModelsResult {
    models: LlmModelInfo[];
    metadataById: Map<string, ModelConfigEntry>;
    remoteSuccessCount: number;
    enabledSubscriptionCount: number;
    remoteResults: SubscriptionModelFetchResult[];
}
export interface RemoteModelItem {
    id?: string;
    name?: string;
    display_name?: string;
    enabled?: boolean;
    context_length?: number;
    max_tokens?: number;
    input_modalities?: unknown;
    modalities?: unknown;
    supported_modalities?: unknown;
    capabilities?: unknown;
    supports_images?: unknown;
    supports_vision?: unknown;
    vision?: unknown;
    multimodal?: unknown;
    architecture?: {
        input_modalities?: unknown;
        output_modalities?: unknown;
        modality?: unknown;
    };
    metadata?: {
        context_limit?: number;
        context_budget?: number;
        output_budget?: number;
        input_modalities?: unknown;
        modalities?: unknown;
        capabilities?: unknown;
        supports_images?: unknown;
        supports_vision?: unknown;
        vision?: unknown;
        multimodal?: unknown;
    };
    pricing?: Record<string, unknown>;
}
/**
 * Parse model pricing from either explicit per-1M-token fields (e.g. `input_per_1m`, `unitPrices.input`)
 * or per-token fields (e.g. OpenRouter/OpenDesign `prompt: "0.000003"` -> multiplied by 1,000,000).
 */
export declare function parseRemotePricing(raw: unknown): ModelPricing | undefined;
export declare function toInputModalities(supportsImages: boolean | undefined): readonly ('text' | 'image')[] | undefined;
export declare function isKnownMultimodalModelId(modelId: string): boolean;
export declare function detectRemoteSupportsImages(item: RemoteModelItem, modelId: string): boolean | undefined;
export declare function fetchSubscriptionModelsDetailed(sub: SubscriptionConfigEntry, options: PluginOptions, resolveSecret: ResolveSecret, fetchImpl?: typeof fetch, signal?: AbortSignal, timeoutMs?: number): Promise<SubscriptionModelFetchResult>;
export declare function fetchSubscriptionModels(sub: SubscriptionConfigEntry, options: PluginOptions, resolveSecret: ResolveSecret, fetchImpl?: typeof fetch, signal?: AbortSignal, timeoutMs?: number): Promise<ModelConfigEntry[]>;
/**
 * Aggregate and deduplicate models across all enabled subscriptions + configured overrides
 * into a single unified OpenDesign model list.
 */
export declare function discoverUnifiedModels(options: PluginOptions, resolveSecret: ResolveSecret, fetchImpl?: typeof fetch, signal?: AbortSignal, previousRemoteBySub?: ReadonlyMap<string, readonly ModelConfigEntry[]>, timeoutMs?: number): Promise<DiscoverUnifiedModelsResult>;
