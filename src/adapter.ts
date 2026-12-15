import { randomUUID } from 'node:crypto'
import {
  LlmAdapter,
  LlmError,
  resolveRetryPolicy,
  type GenerateOptions,
  type LlmModelInfo,
  type LlmProviderInfo,
  type LlmResolvedModelInfo,
  type ReasoningEffortId,
  type ResolvedRetryPolicy,
  type StreamChunk,
  type TokenUsage,
} from '@deepseek-ai/dsh-llm'
import type { ModelConfigEntry, ModelPricing, PluginOptions, ProtocolKind } from './config.ts'
import { lookupFallbackModelMetadata, lookupFallbackPricing, resolveProtocolForRequest, resolveSubscriptionBaseUrl } from './config.ts'
import type { AttachmentStoreLike, ResolvedImageContext } from './protocols/images.ts'
import { MAX_REQUEST_IMAGE_BYTES, resolveRequestImages } from './protocols/images.ts'
import type { QuotaManager, ResolveSecret } from './quota.ts'
import { isTransientFailureSignal, type FailureContext, type SubscriptionRouter } from './router.ts'
import {
  DEFAULT_REASONING_EFFORTS,
  discoverUnifiedModels,
  isKnownMultimodalModelId,
  MODEL_DISCOVERY_TIMEOUT_MS,
  PROVIDER_ID,
  toInputModalities,
} from './protocols/discovery.ts'
import { streamOpenAiCompletions } from './protocols/openai-completions.ts'
import { streamOpenAiResponses } from './protocols/openai-responses.ts'
import { streamAnthropicMessages } from './protocols/anthropic-messages.ts'
import {
  abortableSleep,
  extractHeaderMeta,
  extractTransientRetryDelayMs,
  isRetryableFailoverError,
  parseRetryAfterMs,
  type UpstreamCostMeta,
} from './protocols/sse.ts'
import { calculateCost, resolveSessionGroup, snapshotQuotaAtCall, type UsageRecord, type UsageStatus, type UsageStore, type UsageTokenMetrics } from './usage-store.ts'
import type { SessionContextMetadata } from './session-meta.ts'

export interface OpenDesignAdapterDeps {
  getOptions: () => PluginOptions
  resolveSecret: ResolveSecret
  quotaManager: QuotaManager
  router: SubscriptionRouter
  usageStore?: UsageStore
  resolveSessionContext?: (sessionId: string) => SessionContextMetadata | undefined
  getAttachments?: () => AttachmentStoreLike | undefined
  mapHostPath?: (hostPath: string) => string | undefined
  fetchImpl?: typeof fetch
  onLog?: (level: 'info' | 'warn', message: string) => void
  onModelsUpdated?: () => void
  catalogCacheTtlMs?: number
  discoveryTimeoutMs?: number
  maxTransientRetries?: number
  sleepImpl?: (ms: number, signal?: AbortSignal) => Promise<void>
  now?: () => number
}

const DEFAULT_CATALOG_CACHE_TTL_MS = 5 * 60_000
const FAILURE_RETRY_COOLDOWN_MS = 10_000
const DEFAULT_MAX_TRANSIENT_RETRIES = 2

/**
 * Transport/gateway faults that say nothing about the subscription's health. Marking them
 * transient keeps the router from purging every affinity pin the subscription holds, which
 * would cool all other live sessions down and burn their prompt cache.
 */
export function isTransientAdapterFailure(
  error: unknown,
  statusCode: number | undefined,
  aborted: boolean,
): boolean {
  // A caller-side abort is not an upstream fault; it must not be reclassified as transient.
  if (aborted) return false
  // Credential/quota rejections are subscription-level even when they look like timeouts.
  if (statusCode === 401 || statusCode === 402 || statusCode === 403) return false
  if (statusCode === 408 || statusCode === 502 || statusCode === 503 || statusCode === 504) return true
  const message = error instanceof Error ? error.message : String(error)
  if (isTransientFailureSignal({ message, ...(statusCode !== undefined ? { statusCode } : {}) })) return true
  // Transport faults the message regex misses ("fetch failed", "other side closed",
  // "connection reset") are already recognised by the retry-delay extractor; a 429 with a
  // concurrency hint stays a rate-limit problem, not a transport blip.
  return statusCode !== 429 && extractTransientRetryDelayMs(error) !== undefined
}

/**
 * Hosts sometimes hand the adapter a fully qualified model id (`opendesign/<model>`)
 * because the runtime advertises provider-qualified ids in some surfaces. Upstream only
 * knows the bare id, so the prefix must be stripped before any catalog lookup or HTTP
 * request — otherwise every turn 404s. Only a leading `PROVIDER_ID/` is removed; real
 * vendor slashes (`meta-llama/Llama-3-70B`) stay untouched.
 */
export function normalizeModelId(model: string): string {
  const trimmed = model.trim()
  const prefix = `${PROVIDER_ID}/`
  if (trimmed.length <= prefix.length) return trimmed
  if (!trimmed.toLowerCase().startsWith(prefix)) return trimmed
  const bare = trimmed.slice(prefix.length)
  return bare === '' ? trimmed : bare
}

function computeCatalogSignature(
  models: readonly LlmModelInfo[],
  metadataById: ReadonlyMap<string, ModelConfigEntry>,
): string {
  return JSON.stringify(models.map((m) => {
    const meta = metadataById.get(m.id)
    return {
      id: m.id,
      name: m.name,
      inputModalities: m.inputModalities,
      contextWindow: meta?.contextWindow,
      maxTokens: meta?.maxTokens,
    }
  }))
}

export class OpenDesignLlmAdapter extends LlmAdapter {
  private readonly deps: OpenDesignAdapterDeps
  private readonly catalogCacheTtlMs: number
  private readonly discoveryTimeoutMs: number
  private readonly now: () => number
  private cachedModels: LlmModelInfo[] = []
  private cachedMeta = new Map<string, ModelConfigEntry>()
  private lastGoodRemoteBySub = new Map<string, ModelConfigEntry[]>()
  private lastRemoteErrors = new Map<string, string>()
  private hasRemoteCatalog = false
  private cacheFetchedAt = 0
  private lastAttemptAt = 0
  private catalogSignature = ''
  private inflightDiscovery: Promise<void> | undefined
  private warnedMissingMaxTokens = new Set<string>()

  constructor(deps: OpenDesignAdapterDeps) {
    super()
    this.deps = deps
    this.catalogCacheTtlMs = Math.max(1000, deps.catalogCacheTtlMs ?? DEFAULT_CATALOG_CACHE_TTL_MS)
    this.discoveryTimeoutMs = Math.max(100, deps.discoveryTimeoutMs ?? MODEL_DISCOVERY_TIMEOUT_MS)
    this.now = deps.now ?? (() => Date.now())
  }

  invalidateModelCache(): void {
    this.cacheFetchedAt = 0
    this.lastAttemptAt = 0
  }

  /**
   * Per-subscription model-discovery failures from the most recent attempt.
   * Used by the HTTP API to surface "refresh did nothing" instead of silently
   * returning the built-in default catalog.
   */
  catalogDiagnostics(): {
    hasRemoteCatalog: boolean
    lastAttemptAt: number
    cachedModelCount: number
    errors: ReadonlyMap<string, string>
  } {
    return {
      hasRemoteCatalog: this.hasRemoteCatalog,
      lastAttemptAt: this.lastAttemptAt,
      cachedModelCount: this.cachedModels.length,
      errors: this.lastRemoteErrors,
    }
  }

  override providerInfo(provider: string): LlmProviderInfo {
    const options = this.deps.getOptions()
    return {
      id: provider,
      name: provider === PROVIDER_ID ? (options.providerName || 'OpenDesign') : provider,
    }
  }

  /**
   * Provider-owned model-request retry policy. `undefined` keeps the runtime's
   * normal policy (five retries); `mode: 'always'` retries every failure until
   * success, cancellation, or disposal. An unusable configuration degrades to
   * the runtime default instead of failing provider registration.
   */
  override providerRetryPolicy(_provider: string): ResolvedRetryPolicy | undefined {
    try {
      const configured = this.deps.getOptions().retryPolicy
      return configured === undefined
        ? undefined
        : resolveRetryPolicy(configured, 'opendesign: provider retryPolicy')
    } catch (error) {
      this.deps.onLog?.('warn', `invalid retryPolicy ignored: ${error instanceof Error ? error.message : String(error)}`)
      return undefined
    }
  }

  private async runDiscovery(emitOnChange: boolean): Promise<void> {
    if (!this.inflightDiscovery) {
      this.inflightDiscovery = (async () => {
        try {
          const options = this.deps.getOptions()
          const enabledIds = new Set(options.subscriptions.filter(s => s.enabled).map(s => s.id))
          for (const key of this.lastGoodRemoteBySub.keys()) {
            if (!enabledIds.has(key)) this.lastGoodRemoteBySub.delete(key)
          }

          // Never forward a caller's AbortSignal into shared discovery so one aborted
          // request cannot cancel/poison the catalog for other callers.
          const result = await discoverUnifiedModels(
            options,
            this.deps.resolveSecret,
            this.deps.fetchImpl,
            undefined,
            this.lastGoodRemoteBySub,
            this.discoveryTimeoutMs,
          )
          const now = this.now()
          this.lastAttemptAt = now

          for (const res of result.remoteResults) {
            if (res.ok && res.models.length > 0) {
              this.lastGoodRemoteBySub.set(res.subscriptionId, res.models)
              this.lastRemoteErrors.delete(res.subscriptionId)
            } else if (res.error) {
              this.lastRemoteErrors.set(res.subscriptionId, res.error)
              this.deps.onLog?.('warn', `Model discovery failed for subscription=${res.subscriptionId}: ${res.error}`)
            } else {
              this.lastRemoteErrors.delete(res.subscriptionId)
            }
          }

          if (result.enabledSubscriptionCount === 0) {
            this.cachedModels = result.models
            this.cachedMeta = result.metadataById
            this.hasRemoteCatalog = false
            this.cacheFetchedAt = now
          } else if (result.remoteSuccessCount > 0) {
            this.cachedModels = result.models
            this.cachedMeta = result.metadataById
            this.hasRemoteCatalog = true
            this.cacheFetchedAt = now
          } else {
            // All enabled remote subscriptions failed: preserve last-known-good models and keep cache stale
            // so subsequent refreshes after FAILURE_RETRY_COOLDOWN_MS can heal automatically.
            if (this.hasRemoteCatalog && this.cachedModels.length > 0) {
              if (result.models.length > 0) {
                this.cachedModels = result.models
                this.cachedMeta = result.metadataById
              }
            } else {
              this.cachedModels = result.models
              this.cachedMeta = result.metadataById
            }
          }

          const nextSignature = computeCatalogSignature(this.cachedModels, this.cachedMeta)
          for (const [id, meta] of this.cachedMeta.entries()) {
            if (meta.maxTokens !== undefined) {
              this.warnedMissingMaxTokens.delete(id)
            } else if (!this.warnedMissingMaxTokens.has(id)) {
              this.warnedMissingMaxTokens.add(id)
              this.deps.onLog?.(
                'warn',
                `Model "${id}" has no maxTokens from remote /models or family defaults; upstream default cap will apply`,
              )
            }
          }
          if (emitOnChange && this.catalogSignature !== '' && nextSignature !== this.catalogSignature) {
            this.deps.onModelsUpdated?.()
          }
          this.catalogSignature = nextSignature
        } finally {
          this.inflightDiscovery = undefined
        }
      })()
    }
    await this.inflightDiscovery
  }

  private async ensureCatalog(force = false): Promise<void> {
    const now = this.now()
    if (!force && this.cacheFetchedAt > 0 && now - this.cacheFetchedAt < this.catalogCacheTtlMs) {
      return
    }
    const enabledCount = this.deps.getOptions().subscriptions.filter(s => s.enabled).length
    if (!force && enabledCount > 0 && this.hasRemoteCatalog && this.cachedModels.length > 0) {
      // Stale-while-revalidate: serve warm cached models immediately and refresh in background.
      if (!this.inflightDiscovery && (this.cacheFetchedAt === 0 || now - this.lastAttemptAt >= FAILURE_RETRY_COOLDOWN_MS)) {
        void this.runDiscovery(true).catch(() => undefined)
      }
      return
    }
    if (!force && enabledCount > 0 && this.cachedModels.length > 0 && now - this.lastAttemptAt < FAILURE_RETRY_COOLDOWN_MS) {
      return
    }
    await this.runDiscovery(force)
  }

  override async listModels(provider: string): Promise<readonly LlmModelInfo[]> {
    if (provider !== PROVIDER_ID) return []
    await this.ensureCatalog(false)
    return this.cachedModels
  }

  async refreshModels(_signal?: AbortSignal): Promise<readonly LlmModelInfo[]> {
    await this.runDiscovery(true)
    return this.cachedModels
  }

  override async resolveModel(
    provider: string,
    model: string,
    _signal?: AbortSignal,
  ): Promise<LlmResolvedModelInfo> {
    await this.ensureCatalog(false)
    const modelId = normalizeModelId(model)
    const options = this.deps.getOptions()
    const baseMeta = this.cachedMeta.get(modelId)
      ?? options.defaultModels.find(m => m.id === modelId)
      ?? options.subscriptions.flatMap(s => s.models ?? []).find(m => m.id === modelId)
    const fallbackMeta = lookupFallbackModelMetadata(modelId, options.defaultModels)
    const meta: ModelConfigEntry | undefined = baseMeta || fallbackMeta
      ? {
          id: modelId,
          ...(baseMeta ?? {}),
          protocol: baseMeta?.protocol ?? fallbackMeta?.protocol,
          contextWindow: baseMeta?.contextWindow ?? fallbackMeta?.contextWindow,
          maxTokens: baseMeta?.maxTokens ?? fallbackMeta?.maxTokens,
          supportsImages: baseMeta?.supportsImages ?? fallbackMeta?.supportsImages,
          reasoningEfforts: baseMeta?.reasoningEfforts ?? fallbackMeta?.reasoningEfforts,
          pricing: baseMeta?.pricing ?? fallbackMeta?.pricing,
        }
      : undefined

    const efforts = meta?.reasoningEfforts ?? DEFAULT_REASONING_EFFORTS
    const effortLabels: Record<string, string> = {
      off: 'Off',
      low: 'Low',
      medium: 'Medium',
      high: 'High',
      max: 'Max',
    }
    const isDeepSeek = modelId.toLowerCase().startsWith('deepseek-')
    const defaultEffort = (isDeepSeek && efforts.includes('max'))
      ? ('max' as ReasoningEffortId)
      : efforts.includes('high')
        ? ('high' as ReasoningEffortId)
        : efforts.length > 0
          ? (efforts[0] as ReasoningEffortId)
          : undefined

    const supportsImages = meta?.supportsImages ?? (isKnownMultimodalModelId(modelId) ? true : undefined)
    const inputModalities = toInputModalities(supportsImages)

    const resolved: LlmResolvedModelInfo = {
      provider,
      // The runtime validates `resolved.id === model` verbatim (dsh-llm
      // `normalizeModelInfo` → INVALID_MODEL_INFO), so echo the caller's exact string
      // and keep the bare id internal. Stripping here would reject any caller that
      // still passes `opendesign/<model>`.
      id: model,
      name: meta?.name ?? modelId,
      ...(meta?.contextWindow !== undefined ? { context: { contextWindow: meta.contextWindow } } : {}),
      ...(meta?.maxTokens !== undefined ? { defaultMaxTokens: meta.maxTokens } : {}),
      ...(inputModalities ? { inputModalities: [...inputModalities] } : {}),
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

  override imageRequestTarget(
    _provider: string,
    _model: string,
    image: Parameters<LlmAdapter['imageRequestTarget']>[2],
  ): ReturnType<LlmAdapter['imageRequestTarget']> {
    const rawBytes = typeof image.bytes === 'number' && Number.isFinite(image.bytes) && image.bytes > 0
      ? image.bytes
      : MAX_REQUEST_IMAGE_BYTES
    const cappedBytes = Math.min(rawBytes, MAX_REQUEST_IMAGE_BYTES)
    return {
      width: image.width,
      height: image.height,
      maxImageBytes: cappedBytes,
      imageTargetBytes: cappedBytes,
    }
  }

  private getModelPricing(modelId: string, options: PluginOptions): ModelPricing | undefined {
    for (const sub of options.subscriptions) {
      const m = sub.models?.find(item => item.id === modelId)
      if (m?.pricing) return m.pricing
    }
    const def = options.defaultModels.find(item => item.id === modelId)
    if (def?.pricing) return def.pricing
    const learned = this.deps.usageStore?.getLearnedPricing(modelId)
    if (learned) return learned
    return this.cachedMeta.get(modelId)?.pricing ?? lookupFallbackPricing(modelId)
  }

  private streamProtocol(
    protocol: ProtocolKind,
    baseUrl: string,
    apiKey: string,
    options: GenerateOptions,
    subscriptionId: string,
    resolvedImages?: ResolvedImageContext,
    onCost?: (meta: UpstreamCostMeta) => void,
    onHeaderMeta?: (meta: UpstreamCostMeta) => void,
  ): AsyncIterable<StreamChunk> {
    const ctx = {
      baseUrl,
      apiKey,
      model: options.model,
      options,
      resolvedImages,
      fetchImpl: this.deps.fetchImpl,
      onHeaders: (headers: Headers) => {
        this.deps.quotaManager.observeResponseHeaders(subscriptionId, headers)
        const headerMeta = extractHeaderMeta(headers)
        if (headerMeta) onHeaderMeta?.(headerMeta)
        const retryMs = parseRetryAfterMs(headers)
        if (retryMs !== undefined) {
          this.deps.onLog?.('info', `Observed Retry-After=${retryMs}ms on ${subscriptionId}`)
        }
      },
      onCost,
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

  override async *stream(rawOptions: GenerateOptions): AsyncIterable<StreamChunk> {
    // Normalize once at the entry point so routing, protocol selection, the upstream
    // payload, and usage records all agree on the bare model id.
    const normalizedModel = normalizeModelId(rawOptions.model)
    const options: GenerateOptions = normalizedModel === rawOptions.model
      ? rawOptions
      : { ...rawOptions, model: normalizedModel }
    const pluginOptions = this.deps.getOptions()
    const enabledCount = pluginOptions.subscriptions.filter(s => s.enabled).length
    if (enabledCount === 0) {
      throw new LlmError(
        'No enabled OpenDesign subscriptions configured. Open Settings -> OpenDesign (or Plugins -> OpenDesign) to add an API key subscription.',
        'MISSING_CREDENTIAL',
      )
    }

    const resolvedImages = await resolveRequestImages({
      messages: options.messages,
      attachments: this.deps.getAttachments?.(),
      mapHostPath: this.deps.mapHostPath,
      getTarget: ref => this.imageRequestTarget(options.provider, options.model, ref),
      signal: options.signal,
      onWarn: msg => this.deps.onLog?.('warn', msg),
    })

    const maxTransientRetries = Math.max(0, this.deps.maxTransientRetries ?? DEFAULT_MAX_TRANSIENT_RETRIES)
    const sleep = this.deps.sleepImpl ?? abortableSleep
    const excluded = new Set<string>()
    let lastError: unknown
    let totalAttempt = 0
    let transientRetriesUsed = 0

    while (true) {
      if (options.signal?.aborted) {
        throw new LlmError('Request aborted', 'ABORTED')
      }

      if (!this.deps.router.hasAvailableCapacity(pluginOptions, excluded)) {
        this.deps.onLog?.('info', 'All healthy OpenDesign subscriptions are at max concurrency; waiting for a free slot')
        await this.deps.router.waitForAvailableCapacity(pluginOptions, excluded, 15_000, options.signal)
        if (options.signal?.aborted) {
          throw new LlmError('Request aborted', 'ABORTED')
        }
      }

      const selection = this.deps.router.selectSubscription(options, pluginOptions, excluded)
      if (!selection) {
        const retryDelayMs = transientRetriesUsed < maxTransientRetries
          ? extractTransientRetryDelayMs(lastError)
          : undefined
        if (retryDelayMs !== undefined && !options.signal?.aborted) {
          transientRetriesUsed += 1
          this.deps.onLog?.(
            'warn',
            `Transient upstream/proxy error across all subscriptions; retrying in ${retryDelayMs}ms (retry ${transientRetriesUsed}/${maxTransientRetries})`,
          )
          await sleep(retryDelayMs, options.signal)
          excluded.clear()
          continue
        }
        break
      }

      const { subscription, sessionKey, prefixHash, reason } = selection
      excluded.add(subscription.id)
      totalAttempt += 1
      const currentAttempt = totalAttempt
      this.deps.router.recordAttempt(subscription.id)

      const startedAt = Date.now()
      const protocol = resolveProtocolForRequest(subscription, options.model, pluginOptions)
      const sessionIdStr = options.sessionId ? String(options.sessionId) : undefined
      const initialSessionCtx = sessionIdStr ? this.deps.resolveSessionContext?.(sessionIdStr) : undefined
      const { sessionGroup, isUnassignedSession } = resolveSessionGroup(
        sessionIdStr,
        options.purpose ? String(options.purpose) : undefined,
      )
      let firstTokenAt: number | undefined
      let observedUsage: TokenUsage | undefined
      let upstreamCost: UpstreamCostMeta | undefined
      let providerRequestId: string | undefined
      let recorded = false

      const emitUsageRecord = (status: UsageStatus, httpStatus?: number, errorMsg?: string): void => {
        if (recorded || !this.deps.usageStore) return
        recorded = true
        const latestSessionCtx = sessionIdStr
          ? (this.deps.resolveSessionContext?.(sessionIdStr) ?? initialSessionCtx)
          : undefined
        const sessionCtx = latestSessionCtx ?? initialSessionCtx
        const finishedAt = Date.now()
        const inputTokens = observedUsage?.inputTokens ?? 0
        const cacheReadTokens = observedUsage?.cacheReadTokens ?? 0
        const cacheWriteTokens = observedUsage?.cacheWriteTokens ?? 0
        const outputTokens = observedUsage?.outputTokens ?? 0
        const reasoningTokens = observedUsage?.reasoningTokens ?? 0
        const totalTokens = observedUsage?.totalTokens
          ?? (inputTokens + cacheReadTokens + cacheWriteTokens + outputTokens)
        const promptTotal = inputTokens + cacheReadTokens + cacheWriteTokens
        const metrics: UsageTokenMetrics = {
          inputTokens,
          cacheReadTokens,
          cacheWriteTokens,
          outputTokens,
          reasoningTokens,
          totalTokens,
          cacheHitRatio: promptTotal > 0 ? cacheReadTokens / promptTotal : 0,
        }

        const pricing = status === 'success' ? this.getModelPricing(options.model, pluginOptions) : undefined
        const effectiveUpstream = status === 'success'
          ? upstreamCost
          : upstreamCost?.cost !== undefined
            ? upstreamCost
            : undefined
        const cost = calculateCost(metrics, pricing, effectiveUpstream)

        const record: UsageRecord = {
          id: randomUUID(),
          timestamp: startedAt,
          ...(sessionIdStr ? { sessionId: sessionIdStr } : {}),
          sessionGroup,
          isUnassignedSession,
          ...(sessionCtx?.parentSessionId ? { parentSessionId: sessionCtx.parentSessionId } : {}),
          ...(sessionCtx?.rootSessionId ? { rootSessionId: sessionCtx.rootSessionId } : {}),
          ...(sessionCtx?.sessionOrigin ? { sessionOrigin: sessionCtx.sessionOrigin } : {}),
          ...(sessionCtx?.delegationDepth !== undefined ? { delegationDepth: sessionCtx.delegationDepth } : {}),
          ...(sessionCtx?.subagentName ? { subagentName: sessionCtx.subagentName } : {}),
          ...(sessionCtx?.subagentLabel ? { subagentLabel: sessionCtx.subagentLabel } : {}),
          ...(sessionCtx?.subagentMode ? { subagentMode: sessionCtx.subagentMode } : {}),
          ...(sessionCtx?.sessionTitle ? { sessionTitle: sessionCtx.sessionTitle } : {}),
          ...(sessionCtx?.workspaceId ? { workspaceId: sessionCtx.workspaceId } : {}),
          ...(sessionCtx?.workspaceTitle ? { workspaceTitle: sessionCtx.workspaceTitle } : {}),
          ...(options.purpose ? { purpose: String(options.purpose) } : {}),
          ...(providerRequestId ? { providerRequestId } : {}),
          subscriptionId: subscription.id,
          subscriptionName: subscription.name || subscription.id,
          model: options.model,
          ...(options.reasoningEffort ? { reasoningEffort: String(options.reasoningEffort) } : {}),
          protocol,
          routingReason: reason,
          attempt: currentAttempt,
          isFailover: currentAttempt > 1,
          status,
          ...(httpStatus !== undefined ? { httpStatus } : {}),
          ...(errorMsg ? { error: errorMsg.slice(0, 500) } : {}),
          durationMs: Math.max(0, finishedAt - startedAt),
          ...(firstTokenAt !== undefined ? { ttftMs: Math.max(0, firstTokenAt - startedAt) } : {}),
          usage: metrics,
          cost,
          quotaAtCall: snapshotQuotaAtCall(this.deps.quotaManager.getSnapshot(subscription.id)),
        }
        void this.deps.usageStore.record(record).catch((err) => {
          this.deps.onLog?.('warn', `Failed to persist usage record: ${err instanceof Error ? err.message : String(err)}`)
        })
      }

      const apiKey = await this.deps.resolveSecret(subscription.apiKeyRef)
      if (!apiKey) {
        const msg = `Missing credential "${subscription.apiKeyRef}"`
        this.deps.router.recordFailure(
          subscription.id,
          msg,
          pluginOptions,
          undefined,
          401,
          // A missing credential is a subscription-level fault: pass the failing slot and
          // status so the router takes its hard-failure path (purge every pin of this
          // subscription) instead of guessing from the message text alone.
          { sessionKey, statusCode: 401 },
        )
        emitUsageRecord('error', 401, msg)
        lastError = new LlmError(
          `Missing API key for OpenDesign subscription "${subscription.name}" (ref: ${subscription.apiKeyRef})`,
          'MISSING_CREDENTIAL',
        )
        continue
      }

      const baseUrl = resolveSubscriptionBaseUrl(subscription, pluginOptions)
      this.deps.onLog?.(
        'info',
        `Routing model=${options.model} via sub=${subscription.id} (${reason}, protocol=${protocol})`,
      )

      let emittedOutput = false
      let finishedOk = false

      const mergeUpstreamMeta = (meta: UpstreamCostMeta): void => {
        if (meta.requestId && !providerRequestId) providerRequestId = meta.requestId
        if (meta.cost !== undefined || meta.costBreakdown) {
          upstreamCost = {
            ...upstreamCost,
            ...meta,
            ...(meta.costBreakdown ? { costBreakdown: { ...upstreamCost?.costBreakdown, ...meta.costBreakdown } } : {}),
          }
        }
      }

      const activeSessionId = options.sessionId ? String(options.sessionId) : undefined
      const activePurpose = options.purpose ? String(options.purpose) : undefined
      this.deps.router.beginRequest(subscription.id, activeSessionId, activePurpose)
      try {
        for await (const chunk of this.streamProtocol(
          protocol,
          baseUrl,
          apiKey,
          options,
          subscription.id,
          resolvedImages,
          mergeUpstreamMeta,
          mergeUpstreamMeta,
        )) {
          if (chunk.type === 'usage') {
            observedUsage = chunk.usage
          } else if (chunk.type === 'finish') {
            if (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted') {
              throw LlmError.fromFailure(chunk.reason.failure)
            }
            finishedOk = true
          } else {
            if (firstTokenAt === undefined) firstTokenAt = Date.now()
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
          emitUsageRecord('success')
        }
        return
      } catch (error) {
        lastError = error
        const retryAfterMs = error instanceof LlmError ? error.failure.providerRetryAfterMs : undefined
        const status = error instanceof LlmError ? error.failure.status : undefined
        const message = error instanceof Error ? error.message : String(error)
        const isAbort = options.signal?.aborted
          || (error instanceof LlmError && error.failure.code === 'ABORTED')
          || (error instanceof DOMException && error.name === 'AbortError')
        const transientDelayMs = !emittedOutput ? extractTransientRetryDelayMs(error) : undefined
        const effectiveRetryAfterMs = retryAfterMs ?? transientDelayMs
        // A caller-side abort (user cancel / ESC) is not a subscription fault: it says nothing
        // about the credentials or the upstream. Recording it would cool the subscription down
        // and — because an abort is deliberately not "transient" — take the hard-failure path
        // that purges every affinity pin this subscription holds, burning the prompt cache of
        // every other live session for a turn the user simply cancelled.
        if (!isAbort) {
          const failure: FailureContext = {
            sessionKey,
            ...(status !== undefined ? { statusCode: status } : {}),
            ...(isTransientAdapterFailure(error, status, isAbort) ? { transient: true } : {}),
          }
          this.deps.router.recordFailure(
            subscription.id,
            message,
            pluginOptions,
            effectiveRetryAfterMs,
            status,
            failure,
          )
        }
        emitUsageRecord(isAbort ? 'aborted' : 'error', status, message)

        // Only failover seamlessly before any content/block chunk has been yielded downstream.
        if (!isAbort && !emittedOutput && isRetryableFailoverError(error)) {
          if (excluded.size < enabledCount) {
            this.deps.onLog?.(
              'warn',
              `Failover from subscription=${subscription.id} after error (${message}); trying next weighted subscription`,
            )
            continue
          }
          if (transientDelayMs !== undefined && transientRetriesUsed < maxTransientRetries && !options.signal?.aborted) {
            continue
          }
        }
        throw error
      } finally {
        this.deps.router.endRequest(subscription.id, activeSessionId, activePurpose)
        if (!recorded && !finishedOk) {
          emitUsageRecord('aborted', undefined, 'Stream cancelled by caller')
        }
      }
    }

    if (lastError instanceof Error) throw lastError
    throw new LlmError('All OpenDesign subscriptions failed', 'PROVIDER_ERROR' as never)
  }
}
