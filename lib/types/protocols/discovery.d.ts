import { type LlmModelInfo } from '@deepseek-ai/dsh-llm';
import type { ModelConfigEntry, PluginOptions, SubscriptionConfigEntry } from '../config.ts';
import type { ResolveSecret } from '../quota.ts';
export declare const PROVIDER_ID = "opendesign";
export declare const DEFAULT_REASONING_EFFORTS: readonly string[];
export declare function fetchSubscriptionModels(sub: SubscriptionConfigEntry, options: PluginOptions, resolveSecret: ResolveSecret, fetchImpl?: typeof fetch, signal?: AbortSignal): Promise<ModelConfigEntry[]>;
/**
 * Aggregate and deduplicate models across all enabled subscriptions + configured overrides
 * into a single unified OpenDesign model list.
 */
export declare function discoverUnifiedModels(options: PluginOptions, resolveSecret: ResolveSecret, fetchImpl?: typeof fetch, signal?: AbortSignal): Promise<{
    models: LlmModelInfo[];
    metadataById: Map<string, ModelConfigEntry>;
}>;
