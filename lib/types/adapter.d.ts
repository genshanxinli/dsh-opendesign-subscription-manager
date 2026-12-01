import { LlmAdapter, type GenerateOptions, type LlmModelInfo, type LlmProviderInfo, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { PluginOptions } from './config.ts';
import type { AttachmentStoreLike } from './protocols/images.ts';
import type { QuotaManager, ResolveSecret } from './quota.ts';
import type { SubscriptionRouter } from './router.ts';
import { type UsageStore } from './usage-store.ts';
export interface OpenDesignAdapterDeps {
    getOptions: () => PluginOptions;
    resolveSecret: ResolveSecret;
    quotaManager: QuotaManager;
    router: SubscriptionRouter;
    usageStore?: UsageStore;
    getAttachments?: () => AttachmentStoreLike | undefined;
    mapHostPath?: (hostPath: string) => string | undefined;
    fetchImpl?: typeof fetch;
    onLog?: (level: 'info' | 'warn', message: string) => void;
    onModelsUpdated?: () => void;
    catalogCacheTtlMs?: number;
    discoveryTimeoutMs?: number;
    maxTransientRetries?: number;
    sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>;
    now?: () => number;
}
export declare class OpenDesignLlmAdapter extends LlmAdapter {
    private readonly deps;
    private readonly catalogCacheTtlMs;
    private readonly discoveryTimeoutMs;
    private readonly now;
    private cachedModels;
    private cachedMeta;
    private lastGoodRemoteBySub;
    private hasRemoteCatalog;
    private cacheFetchedAt;
    private lastAttemptAt;
    private catalogSignature;
    private inflightDiscovery;
    constructor(deps: OpenDesignAdapterDeps);
    invalidateModelCache(): void;
    providerInfo(provider: string): LlmProviderInfo;
    private runDiscovery;
    private ensureCatalog;
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    refreshModels(_signal?: AbortSignal): Promise<readonly LlmModelInfo[]>;
    resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    imageRequestTarget(_provider: string, _model: string, image: Parameters<LlmAdapter['imageRequestTarget']>[2]): ReturnType<LlmAdapter['imageRequestTarget']>;
    private getModelPricing;
    private streamProtocol;
    stream(options: GenerateOptions): AsyncIterable<StreamChunk>;
}
