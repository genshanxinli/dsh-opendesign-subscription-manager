import { LlmAdapter, type GenerateOptions, type LlmModelInfo, type LlmProviderInfo, type LlmResolvedModelInfo, type ResolvedRetryPolicy, type StreamChunk } from '@deepseek-ai/dsh-llm';
import type { PluginOptions } from './config.ts';
import type { AttachmentStoreLike } from './protocols/images.ts';
import type { QuotaManager, ResolveSecret } from './quota.ts';
import { type SubscriptionRouter } from './router.ts';
import { type UsageStore } from './usage-store.ts';
import type { SessionContextMetadata } from './session-meta.ts';
export interface OpenDesignAdapterDeps {
    getOptions: () => PluginOptions;
    resolveSecret: ResolveSecret;
    quotaManager: QuotaManager;
    router: SubscriptionRouter;
    usageStore?: UsageStore;
    resolveSessionContext?: (sessionId: string) => SessionContextMetadata | undefined;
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
/**
 * Transport/gateway faults that say nothing about the subscription's health. Marking them
 * transient keeps the router from purging every affinity pin the subscription holds, which
 * would cool all other live sessions down and burn their prompt cache.
 */
export declare function isTransientAdapterFailure(error: unknown, statusCode: number | undefined, aborted: boolean): boolean;
/**
 * Hosts sometimes hand the adapter a fully qualified model id (`opendesign/<model>`)
 * because the runtime advertises provider-qualified ids in some surfaces. Upstream only
 * knows the bare id, so the prefix must be stripped before any catalog lookup or HTTP
 * request — otherwise every turn 404s. Only a leading `PROVIDER_ID/` is removed; real
 * vendor slashes (`meta-llama/Llama-3-70B`) stay untouched.
 */
export declare function normalizeModelId(model: string): string;
export declare class OpenDesignLlmAdapter extends LlmAdapter {
    private readonly deps;
    private readonly catalogCacheTtlMs;
    private readonly discoveryTimeoutMs;
    private readonly now;
    private cachedModels;
    private cachedMeta;
    private lastGoodRemoteBySub;
    private lastRemoteErrors;
    private hasRemoteCatalog;
    private cacheFetchedAt;
    private lastAttemptAt;
    private catalogSignature;
    private inflightDiscovery;
    private warnedMissingMaxTokens;
    constructor(deps: OpenDesignAdapterDeps);
    invalidateModelCache(): void;
    /**
     * Per-subscription model-discovery failures from the most recent attempt.
     * Used by the HTTP API to surface "refresh did nothing" instead of silently
     * returning the built-in default catalog.
     */
    catalogDiagnostics(): {
        hasRemoteCatalog: boolean;
        lastAttemptAt: number;
        cachedModelCount: number;
        errors: ReadonlyMap<string, string>;
    };
    providerInfo(provider: string): LlmProviderInfo;
    /**
     * Provider-owned model-request retry policy. `undefined` keeps the runtime's
     * normal policy (five retries); `mode: 'always'` retries every failure until
     * success, cancellation, or disposal. An unusable configuration degrades to
     * the runtime default instead of failing provider registration.
     */
    providerRetryPolicy(_provider: string): ResolvedRetryPolicy | undefined;
    private runDiscovery;
    private ensureCatalog;
    listModels(provider: string): Promise<readonly LlmModelInfo[]>;
    refreshModels(_signal?: AbortSignal): Promise<readonly LlmModelInfo[]>;
    resolveModel(provider: string, model: string, _signal?: AbortSignal): Promise<LlmResolvedModelInfo>;
    imageRequestTarget(_provider: string, _model: string, image: Parameters<LlmAdapter['imageRequestTarget']>[2]): ReturnType<LlmAdapter['imageRequestTarget']>;
    private getModelPricing;
    private streamProtocol;
    stream(rawOptions: GenerateOptions): AsyncIterable<StreamChunk>;
}
