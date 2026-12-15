import { attributionHeaders, type LlmModelInfo } from '@deepseek-ai/dsh-llm'
import type { ModelConfigEntry, ModelPricing, PluginOptions, SubscriptionConfigEntry } from '../config.ts'
import { lookupFallbackModelMetadata, resolveSubscriptionBaseUrl } from '../config.ts'
import type { ResolveSecret } from '../quota.ts'
import { resolveDirectFetch } from '../http-client.ts'

export const PROVIDER_ID = 'opendesign'

export const DEFAULT_REASONING_EFFORTS: readonly string[] = ['off', 'low', 'medium', 'high', 'max']

export const MODEL_DISCOVERY_TIMEOUT_MS = 10_000

export interface SubscriptionModelFetchResult {
  readonly subscriptionId: string
  readonly ok: boolean
  readonly models: ModelConfigEntry[]
  readonly error?: string
}

export interface DiscoverUnifiedModelsResult {
  models: LlmModelInfo[]
  metadataById: Map<string, ModelConfigEntry>
  remoteSuccessCount: number
  enabledSubscriptionCount: number
  remoteResults: SubscriptionModelFetchResult[]
}

function createTimeoutSignal(
  timeoutMs: number,
  parentSignal?: AbortSignal,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController()
  let onParentAbort: (() => void) | undefined

  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort(parentSignal.reason)
    } else {
      onParentAbort = () => controller.abort(parentSignal.reason)
      parentSignal.addEventListener('abort', onParentAbort, { once: true })
    }
  }

  const timer = setTimeout(() => {
    controller.abort(new Error(`Model discovery timed out after ${timeoutMs}ms`))
  }, Math.max(100, timeoutMs))
  timer.unref?.()

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer)
      if (parentSignal && onParentAbort) {
        parentSignal.removeEventListener('abort', onParentAbort)
      }
    },
  }
}

type NumericLike = number | string

export interface RemoteModelItem {
  id?: string
  name?: string
  display_name?: string
  enabled?: boolean
  context_length?: NumericLike
  context_window?: NumericLike
  contextWindow?: NumericLike
  max_context_length?: NumericLike
  max_context_tokens?: NumericLike
  max_input_tokens?: NumericLike
  input_token_limit?: NumericLike
  max_tokens?: NumericLike
  max_output_tokens?: NumericLike
  max_completion_tokens?: NumericLike
  output_token_limit?: NumericLike
  top_provider?: {
    context_length?: NumericLike
    max_completion_tokens?: NumericLike
  }
  limits?: {
    context?: NumericLike
    context_window?: NumericLike
    max_input_tokens?: NumericLike
    output?: NumericLike
    max_output_tokens?: NumericLike
  }
  input_modalities?: unknown
  modalities?: unknown
  supported_modalities?: unknown
  capabilities?: unknown
  supports_images?: unknown
  supports_vision?: unknown
  vision?: unknown
  multimodal?: unknown
  architecture?: {
    input_modalities?: unknown
    output_modalities?: unknown
    modality?: unknown
  }
  metadata?: {
    context_limit?: NumericLike
    context_window?: NumericLike
    context_length?: NumericLike
    context_budget?: NumericLike
    output_budget?: NumericLike
    max_output_tokens?: NumericLike
    input_modalities?: unknown
    modalities?: unknown
    capabilities?: unknown
    supports_images?: unknown
    supports_vision?: unknown
    vision?: unknown
    multimodal?: unknown
  }
  pricing?: Record<string, unknown>
}

function parseFiniteNum(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val) && val >= 0) return val
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val)
    if (Number.isFinite(n) && n >= 0) return n
  }
  return undefined
}

function pickPositiveInt(...values: unknown[]): number | undefined {
  for (const val of values) {
    const n = parseFiniteNum(val)
    if (n !== undefined && n > 0) {
      const floored = Math.floor(n)
      if (floored > 0) return floored
    }
  }
  return undefined
}

/**
 * Parse model pricing from either explicit per-1M-token fields (e.g. `input_per_1m`, `unitPrices.input`)
 * or per-token fields (e.g. OpenRouter/OpenDesign `prompt: "0.000003"` -> multiplied by 1,000,000).
 */
export function parseRemotePricing(raw: unknown): ModelPricing | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const obj = raw as Record<string, unknown>

  const pickPer1M = (per1MKeys: readonly string[], perTokenKeys: readonly string[]): number | undefined => {
    for (const k of per1MKeys) {
      const n = parseFiniteNum(obj[k])
      if (n !== undefined) return n
    }
    for (const k of perTokenKeys) {
      const n = parseFiniteNum(obj[k])
      if (n !== undefined) {
        return n < 0.05 ? Number((n * 1_000_000).toPrecision(8)) : n
      }
    }
    return undefined
  }

  const inputPer1M = pickPer1M(['input_per_1m', 'inputPer1M', 'prompt_per_1m', 'input'], ['prompt', 'input_token', 'inputTokens'])
  const outputPer1M = pickPer1M(['output_per_1m', 'outputPer1M', 'completion_per_1m', 'output'], ['completion', 'output_token', 'outputTokens'])
  const cacheReadPer1M = pickPer1M(
    ['cache_read_per_1m', 'cacheReadPer1M', 'cached_input_per_1m', 'cacheRead'],
    ['input_cache_read', 'cache_read', 'cached_prompt'],
  )
  const cacheWritePer1M = pickPer1M(
    ['cache_write_per_1m', 'cacheWritePer1M', 'cache_creation_per_1m', 'cacheWrite'],
    ['input_cache_write', 'cache_write', 'cache_creation'],
  )
  const currency = typeof obj.currency === 'string' && obj.currency.trim() !== '' ? obj.currency.trim() : undefined

  if (
    inputPer1M === undefined
    && outputPer1M === undefined
    && cacheReadPer1M === undefined
    && cacheWritePer1M === undefined
  ) {
    return undefined
  }

  return {
    ...(inputPer1M !== undefined ? { inputPer1M } : {}),
    ...(cacheReadPer1M !== undefined ? { cacheReadPer1M } : {}),
    ...(cacheWritePer1M !== undefined ? { cacheWritePer1M } : {}),
    ...(outputPer1M !== undefined ? { outputPer1M } : {}),
    ...(currency ? { currency } : {}),
  }
}

const KNOWN_MULTIMODAL_PATTERNS: readonly RegExp[] = [
  /^deepseek-v4\b/,
  /^claude-(?:3|4|sonnet|opus|haiku)\b/,
  /^gpt-(?:4o|4\.1|4-vision|4-turbo|5)\b/,
  /^o[134](?:$|[-._])/,
  /^gemini-(?!.*embedding)/,
  /^qwen.*-vl\b/,
  /^glm-4(?:\.5)?v\b/,
  /^kimi-vl\b/,
  /^pixtral\b/,
  /^llava\b/,
  /^internvl\b/,
  /^minicpm-v\b/,
  /^step-1v\b/,
  /^doubao.*vision\b/,
  /^grok-(?:2-vision|3|4)\b/,
]

export function toInputModalities(
  supportsImages: boolean | undefined,
): readonly ('text' | 'image')[] | undefined {
  if (supportsImages === true) return ['text', 'image']
  if (supportsImages === false) return ['text']
  return undefined
}

export function isKnownMultimodalModelId(modelId: string): boolean {
  const trimmed = modelId.trim().toLowerCase()
  if (!trimmed) return false
  const slashIdx = trimmed.lastIndexOf('/')
  const normalized = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed
  if (/^o1-mini\b/.test(normalized)) return false
  return KNOWN_MULTIMODAL_PATTERNS.some(pattern => pattern.test(normalized))
}

function hasImageKeyword(value: string): boolean {
  return value.includes('image') || value.includes('vision') || value.includes('multimodal')
}

function inspectModalityValue(val: unknown): boolean | undefined {
  if (val === undefined || val === null) return undefined
  if (typeof val === 'boolean') return val

  if (typeof val === 'string') {
    const inputSide = val.split('->')[0].trim().toLowerCase()
    if (!inputSide) return undefined
    if (hasImageKeyword(inputSide)) return true
    if (inputSide.includes('text')) return false
    return undefined
  }

  if (Array.isArray(val)) {
    const items = val
      .filter((entry): entry is string => typeof entry === 'string')
      .map(entry => entry.trim().toLowerCase())
      .filter(Boolean)
    if (items.length === 0) return undefined
    if (items.some(hasImageKeyword)) return true
    return false
  }

  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>
    let sawFalse = false

    for (const nestedKey of ['input', 'input_modalities'] as const) {
      const res = inspectModalityValue(obj[nestedKey])
      if (res === true) return true
      if (res === false) sawFalse = true
    }

    for (const boolKey of [
      'image',
      'images',
      'input_image',
      'vision',
      'supports_images',
      'supports_vision',
      'multimodal',
    ] as const) {
      if (typeof obj[boolKey] === 'boolean') {
        if (obj[boolKey] === true) return true
        sawFalse = true
      }
    }

    return sawFalse ? false : undefined
  }

  return undefined
}

export function detectRemoteSupportsImages(
  item: RemoteModelItem,
  modelId: string,
): boolean | undefined {
  const candidates: unknown[] = [
    item.supports_images,
    item.supports_vision,
    item.vision,
    item.multimodal,
    item.metadata?.supports_images,
    item.metadata?.supports_vision,
    item.metadata?.vision,
    item.metadata?.multimodal,
    item.architecture?.input_modalities,
    item.architecture?.modality,
    item.input_modalities,
    item.modalities,
    item.supported_modalities,
    item.capabilities,
    item.metadata?.input_modalities,
    item.metadata?.modalities,
    item.metadata?.capabilities,
  ]

  let sawFalse = false
  for (const candidate of candidates) {
    const detected = inspectModalityValue(candidate)
    if (detected === true) return true
    if (detected === false) sawFalse = true
  }

  if (isKnownMultimodalModelId(modelId)) return true
  if (sawFalse) return false
  return undefined
}

function toLlmModelInfo(entry: ModelConfigEntry): LlmModelInfo {
  const inputModalities = toInputModalities(entry.supportsImages)
  return {
    provider: PROVIDER_ID,
    id: entry.id,
    name: entry.name ?? entry.id,
    ...(inputModalities ? { inputModalities: [...inputModalities] } : {}),
  }
}

export async function fetchSubscriptionModelsDetailed(
  sub: SubscriptionConfigEntry,
  options: PluginOptions,
  resolveSecret: ResolveSecret,
  fetchImpl: typeof fetch = resolveDirectFetch(),
  signal?: AbortSignal,
  timeoutMs = MODEL_DISCOVERY_TIMEOUT_MS,
): Promise<SubscriptionModelFetchResult> {
  const apiKey = await resolveSecret(sub.apiKeyRef)
  if (!apiKey) {
    return { subscriptionId: sub.id, ok: false, models: [], error: 'Missing API key' }
  }
  const baseUrl = resolveSubscriptionBaseUrl(sub, options)
  const headers: Record<string, string> = {
    ...attributionHeaders(),
    accept: 'application/json',
    authorization: `Bearer ${apiKey}`,
    'x-api-key': apiKey,
  }

  const { signal: timedSignal, cleanup } = createTimeoutSignal(timeoutMs, signal)
  try {
    const res = await fetchImpl(`${baseUrl}/models`, { headers, signal: timedSignal })
    if (!res.ok) {
      return { subscriptionId: sub.id, ok: false, models: [], error: `HTTP ${res.status}` }
    }
    const payload = await res.json() as { data?: RemoteModelItem[] }
    if (!Array.isArray(payload?.data)) {
      return { subscriptionId: sub.id, ok: false, models: [], error: 'Invalid /models payload' }
    }
    const models = payload.data
      .filter((item) => {
        if (typeof item.id !== 'string' || item.id.trim() === '') return false
        if (item.enabled === false) return false
        const outs = item.architecture?.output_modalities
        if (Array.isArray(outs) && outs.length > 0 && !outs.includes('text')) return false
        return true
      })
      .map((item) => {
        const id = item.id!.trim()
        const contextWindow = pickPositiveInt(
          item.metadata?.context_limit,
          item.metadata?.context_window,
          item.metadata?.context_length,
          item.context_window,
          item.contextWindow,
          item.context_length,
          item.max_context_length,
          item.max_context_tokens,
          item.max_input_tokens,
          item.input_token_limit,
          item.top_provider?.context_length,
          item.limits?.context,
          item.limits?.context_window,
          item.limits?.max_input_tokens,
          item.metadata?.context_budget,
        )
        const maxTokens = pickPositiveInt(
          item.metadata?.output_budget,
          item.metadata?.max_output_tokens,
          item.max_output_tokens,
          item.max_completion_tokens,
          item.max_tokens,
          item.output_token_limit,
          item.top_provider?.max_completion_tokens,
          item.limits?.output,
          item.limits?.max_output_tokens,
        )
        const supportsImages = detectRemoteSupportsImages(item, id)
        const pricing = parseRemotePricing(item.pricing)
        return {
          id,
          name: item.display_name ?? item.name ?? id,
          ...(contextWindow !== undefined ? { contextWindow } : {}),
          ...(maxTokens !== undefined ? { maxTokens } : {}),
          ...(supportsImages !== undefined ? { supportsImages } : {}),
          reasoningEfforts: [...DEFAULT_REASONING_EFFORTS],
          ...(pricing ? { pricing } : {}),
        }
      })

    if (models.length === 0) {
      return { subscriptionId: sub.id, ok: false, models: [], error: 'Empty /models response' }
    }
    return { subscriptionId: sub.id, ok: true, models }
  } catch (err) {
    return {
      subscriptionId: sub.id,
      ok: false,
      models: [],
      error: err instanceof Error ? err.message : String(err),
    }
  } finally {
    cleanup()
  }
}

export async function fetchSubscriptionModels(
  sub: SubscriptionConfigEntry,
  options: PluginOptions,
  resolveSecret: ResolveSecret,
  fetchImpl: typeof fetch = resolveDirectFetch(),
  signal?: AbortSignal,
  timeoutMs = MODEL_DISCOVERY_TIMEOUT_MS,
): Promise<ModelConfigEntry[]> {
  const result = await fetchSubscriptionModelsDetailed(sub, options, resolveSecret, fetchImpl, signal, timeoutMs)
  return result.models
}

/**
 * Aggregate and deduplicate models across all enabled subscriptions + configured overrides
 * into a single unified OpenDesign model list.
 */
export async function discoverUnifiedModels(
  options: PluginOptions,
  resolveSecret: ResolveSecret,
  fetchImpl: typeof fetch = resolveDirectFetch(),
  signal?: AbortSignal,
  previousRemoteBySub?: ReadonlyMap<string, readonly ModelConfigEntry[]>,
  timeoutMs = MODEL_DISCOVERY_TIMEOUT_MS,
): Promise<DiscoverUnifiedModelsResult> {
  const merged = new Map<string, ModelConfigEntry>()

  const mergeEntry = (base: ModelConfigEntry, override: ModelConfigEntry): ModelConfigEntry => ({
    ...base,
    ...override,
    name: override.name ?? base.name,
    protocol: override.protocol ?? base.protocol,
    contextWindow: override.contextWindow ?? base.contextWindow,
    maxTokens: override.maxTokens ?? base.maxTokens,
    supportsImages: override.supportsImages ?? base.supportsImages,
    reasoningEfforts: override.reasoningEfforts ?? base.reasoningEfforts,
    pricing: override.pricing ?? base.pricing,
  })

  const upsert = (entry: ModelConfigEntry): void => {
    const existing = merged.get(entry.id)
    merged.set(entry.id, existing ? mergeEntry(existing, entry) : { ...entry })
  }

  const upsertDefaults = (entry: ModelConfigEntry): void => {
    const existing = merged.get(entry.id)
    merged.set(entry.id, existing ? mergeEntry(entry, existing) : { ...entry })
  }

  // 1. Query enabled subscriptions in parallel for remote /models catalog
  const enabledSubs = options.subscriptions.filter(s => s.enabled)
  const remoteResults = await Promise.all(
    enabledSubs.map(sub => fetchSubscriptionModelsDetailed(sub, options, resolveSecret, fetchImpl, signal, timeoutMs)),
  )
  let remoteSuccessCount = 0
  for (let i = 0; i < enabledSubs.length; i += 1) {
    const sub = enabledSubs[i]!
    const result = remoteResults[i]!
    if (result.ok && result.models.length > 0) {
      remoteSuccessCount += 1
      for (const item of result.models) upsert(item)
    } else {
      const prev = previousRemoteBySub?.get(sub.id)
      if (prev && prev.length > 0) {
        for (const item of prev) upsert(item)
      }
    }
  }

  // 2. Apply subscription-level custom models
  for (const sub of enabledSubs) {
    for (const item of sub.models ?? []) upsert(item)
  }

  // 3. Merge global defaultModels as fill-only fallbacks (preserving remote and sub.models fields)
  for (const item of options.defaultModels) upsertDefaults(item)

  // 4. Fill remaining missing metadata (e.g. maxTokens/contextWindow on dated snapshots like
  //    `deepseek-v4.1-flash-1214`) from prefix-matched user defaults, built-in defaults, and
  //    family rules without adding phantom entries to the model list.
  for (const [id, entry] of merged.entries()) {
    const fallback = lookupFallbackModelMetadata(id, options.defaultModels)
    if (!fallback) continue
    merged.set(id, {
      ...entry,
      protocol: entry.protocol ?? fallback.protocol,
      contextWindow: entry.contextWindow ?? fallback.contextWindow,
      maxTokens: entry.maxTokens ?? fallback.maxTokens,
      supportsImages: entry.supportsImages ?? fallback.supportsImages,
      reasoningEfforts: entry.reasoningEfforts ?? fallback.reasoningEfforts,
      pricing: entry.pricing ?? fallback.pricing,
    })
  }

  const models = [...merged.values()].map(toLlmModelInfo)
  return {
    models,
    metadataById: merged,
    remoteSuccessCount,
    enabledSubscriptionCount: enabledSubs.length,
    remoteResults,
  }
}
