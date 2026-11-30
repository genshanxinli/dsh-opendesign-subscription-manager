import {
  LlmAdapter,
  LlmError,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmProviderInfo,
  type LlmResolvedModelInfo,
  type ReasoningEffortId,
  type StreamChunk,
  type TokenUsage,
} from '@deepseek-ai/dsh-llm'
import type { ModelConfigEntry, PluginOptions, ProtocolKind } from './config.ts'
import { resolveProtocolForRequest, resolveSubscriptionBaseUrl } from './config.ts'
import type { QuotaManager, ResolveSecret } from './quota.ts'
import type { SubscriptionRouter } from './router.ts'
import { DEFAULT_REASONING_EFFORTS, discoverUnifiedModels, PROVIDER_ID } from './protocols/discovery.ts'
import { streamOpenAiCompletions } from './protocols/openai-completions.ts'
import { streamOpenAiResponses } from './protocols/openai-responses.ts'
import { streamAnthropicMessages } from './protocols/anthropic-messages.ts'
import { isRetryableFailoverError, parseRetryAfterMs } from './protocols/sse.ts'

export interface OpenDesignAdapterDeps {
  getOptions: () => PluginOptions
  resolveSecret: ResolveSecret
  quotaManager: QuotaManager
  router: SubscriptionRouter
  fetchImpl?: typeof fetch
  onLog?: (level: 'info' | 'warn', message: string) => void
}

const CATALOG_CACHE_TTL_MS = 60_000

export class OpenDesignLlmAdapter extends LlmAdapter {
  private readonly deps: OpenDesignAdapterDeps
  private cachedModels: LlmModelInfo[] = []
  private cachedMeta = new Map<string, ModelConfigEntry>()
  private cacheFetchedAt = 0
  private inflightDiscovery: Promise<void> | undefined

  constructor(deps: OpenDesignAdapterDeps) {
    super()
    this.deps = deps
  }

  invalidateModelCache(): void {
    this.cacheFetchedAt = 0
  }

  override providerInfo(provider: string): LlmProviderInfo {
    const options = this.deps.getOptions()
    return {
      id: provider,
      name: provider === PROVIDER_ID ? (options.providerName || 'OpenDesign') : provider,
    }
  }

  private async ensureCatalog(signal?: AbortSignal, force = false): Promise<void> {
    const now = Date.now()
    if (!force && this.cacheFetchedAt > 0 && now - this.cacheFetchedAt < CATALOG_CACHE_TTL_MS) {
      return
    }
    if (!this.inflightDiscovery) {
      this.inflightDiscovery = (async () => {
        try {
          const { models, metadataById } = await discoverUnifiedModels(
            this.deps.getOptions(),
            this.deps.resolveSecret,
            this.deps.fetchImpl,
            signal,
          )
          this.cachedModels = models
          this.cachedMeta = metadataById
          this.cacheFetchedAt = Date.now()
        } finally {
          this.inflightDiscovery = undefined
        }
      })()
    }
    await this.inflightDiscovery
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    if (provider !== PROVIDER_ID) return []
    await this.ensureCatalog()
    return this.cachedModels
  }

  async refreshModels(signal?: AbortSignal): Promise<readonly LlmModelInfo[]> {
    await this.ensureCatalog(signal, true)
    return this.cachedModels
  }

  override async resolveModel(
    provider: string,
    model: string,
    signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    await this.ensureCatalog(signal)
    const options = this.deps.getOptions()
    const meta = this.cachedMeta.get(model)
      ?? options.defaultModels.find(m => m.id === model)
      ?? options.subscriptions.flatMap(s => s.models ?? []).find(m => m.id === model)

    const efforts = meta?.reasoningEfforts ?? DEFAULT_REASONING_EFFORTS
    const effortLabels: Record<string, string> = {
      off: 'Off',
      low: 'Low',
      medium: 'Medium',
      high: 'High',
      max: 'Max',
    }
    const defaultEffort = efforts.includes('high')
      ? ('high' as ReasoningEffortId)
      : efforts.length > 0
        ? (efforts[0] as ReasoningEffortId)
        : undefined

    const resolved: LlmResolvedModelInfo = {
      provider,
      id: model,
      name: meta?.name ?? model,
      ...(meta?.contextWindow !== undefined ? { context: { contextWindow: meta.contextWindow } } : {}),
      ...(meta?.maxTokens !== undefined ? { defaultMaxTokens: meta.maxTokens } : {}),
      ...(meta?.supportsImages
        ? { inputModalities: ['text', 'image'] }
        : { inputModalities: ['text'] }),
      ...(efforts.length > 0
        ? {
            reasoning: {
              efforts: efforts.map(e => ({
                id: e as ReasoningEffortId,
                name: effortLabels[e] ?? e,
              })),
              ...(defaultEffort !== undefined ? { defaultEffort } : {}),
            },
          }
        : {}),
    }
    return resolved
  }

  private streamProtocol(
    protocol: ProtocolKind,
    baseUrl: string,
    apiKey: string,
    options: GenerateOptions,
    subscriptionId: string,
  ): AsyncIterable<StreamChunk> {
    const ctx = {
      baseUrl,
      apiKey,
      model: options.model,
      options,
      fetchImpl: this.deps.fetchImpl,
      onHeaders: (headers: Headers) => {
        this.deps.quotaManager.observeResponseHeaders(subscriptionId, headers)
        const retryMs = parseRetryAfterMs(headers)
        if (retryMs !== undefined) {
          this.deps.onLog?.('info', `Observed Retry-After=${retryMs}ms on ${subscriptionId}`)
        }
      },
    }
    switch (protocol) {
      case 'anthropic-messages':
        return streamAnthropicMessages(ctx)
      case 'openai-responses':
        return streamOpenAiResponses(ctx)
      case 'openai-completions':
      default:
        return streamOpenAiCompletions(ctx)
    }
  }

  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const pluginOptions = this.deps.getOptions()
    const enabledCount = pluginOptions.subscriptions.filter(s => s.enabled).length
    if (enabledCount === 0) {
      throw new LlmError(
        'No enabled OpenDesign subscriptions configured. Open Settings -> OpenDesign (or Plugins -> OpenDesign) to add an API key subscription.',
        'MISSING_CREDENTIAL',
      )
    }

    const excluded = new Set<string>()
    let lastError: unknown

    for (let attempt = 0; attempt < enabledCount; attempt += 1) {
      if (options.signal?.aborted) {
        throw new LlmError('Request aborted', 'ABORTED')
      }

      const selection = this.deps.router.selectSubscription(options, pluginOptions, excluded)
      if (!selection) break

      const { subscription, sessionKey, prefixHash, reason } = selection
      excluded.add(subscription.id)
      this.deps.router.recordAttempt(subscription.id)

      const apiKey = await this.deps.resolveSecret(subscription.apiKeyRef)
      if (!apiKey) {
        this.deps.router.recordFailure(
          subscription.id,
          `Missing credential "${subscription.apiKeyRef}"`,
          pluginOptions,
          undefined,
          401,
        )
        lastError = new LlmError(
          `Missing API key for OpenDesign subscription "${subscription.name}" (ref: ${subscription.apiKeyRef})`,
          'MISSING_CREDENTIAL',
        )
        continue
      }

      const baseUrl = resolveSubscriptionBaseUrl(subscription, pluginOptions)
      const protocol = resolveProtocolForRequest(subscription, options.model, pluginOptions)
      this.deps.onLog?.(
        'info',
        `Routing model=${options.model} via sub=${subscription.id} (${reason}, protocol=${protocol})`,
      )

      let emittedOutput = false
      let observedUsage: TokenUsage | undefined
      let finishedOk = false

      try {
        for await (const chunk of this.streamProtocol(protocol, baseUrl, apiKey, options, subscription.id)) {
          if (chunk.type === 'usage') {
            observedUsage = chunk.usage
          } else if (chunk.type === 'finish') {
            if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
              throw LlmError.fromFailure(chunk.reason.failure)
            }
            finishedOk = true
          } else {
            emittedOutput = true
          }
          yield chunk
        }
        if (finishedOk) {
          this.deps.router.recordSuccess(
            subscription.id,
            sessionKey,
            options.model,
            prefixHash,
            pluginOptions,
            observedUsage,
          )
        }
        return
      } catch (error) {
        lastError = error
        const retryAfterMs = error instanceof LlmError ? error.failure.providerRetryAfterMs : undefined
        const status = error instanceof LlmError ? error.failure.status : undefined
        const message = error instanceof Error ? error.message : String(error)
        this.deps.router.recordFailure(subscription.id, message, pluginOptions, retryAfterMs, status)

        // Only failover seamlessly before any content/block chunk has been yielded downstream.
        if (!emittedOutput && isRetryableFailoverError(error) && attempt + 1 < enabledCount) {
          this.deps.onLog?.(
            'warn',
            `Failover from subscription=${subscription.id} after error (${message}); trying next weighted subscription`,
          )
          continue
        }
        throw error
      }
    }

    if (lastError instanceof Error) throw lastError
    throw new LlmError('All OpenDesign subscriptions failed', 'PROVIDER_ERROR' as never)
  }
}
