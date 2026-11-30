import { LlmAdapter, type GenerateOptions, type LlmModelInfo, type LlmProviderInfo, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { PluginOptions } from './config.ts';
import type { QuotaManager, ResolveSecret } from './quota.ts';
import type { SubscriptionRouter } from './router.ts';
export interface OpenDesignAdapterDeps {
    getOptions: () => PluginOptions;
    resolveSecret: ResolveSecret;
    quotaManager: QuotaManager;
    router: SubscriptionRouter;
    fetchImpl?: typeof fetch;
    onLog?: (level: 'info' | 'warn', message: string) => void;
}
export declare class OpenDesignLlmAdapter extends LlmAdapter {
    private readonly deps;
    private cachedModels;
    private cachedMeta;
    private cacheFetchedAt;
    private inflightDiscovery;
    constructor(deps: OpenDesignAdapterDeps);
    invalidateModelCache(): void;
    providerInfo(provider: string): LlmProviderInfo;
    private ensureCatalog;
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    refreshModels(signal?: AbortSignal): Promise<readonly LlmModelInfo[]>;
    resolveModel(provider: string, model: string, signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    private streamProtocol;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
}
