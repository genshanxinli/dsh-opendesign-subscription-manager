import { RetryPolicySchema, type RetryPolicyConfig } from '@deepseek-ai/dsh-llm'
import z from '@deepseek-ai/schemastery'

export type ProtocolKind = 'openai-completions' | 'anthropic-messages' | 'openai-responses'

export interface ModelPricing {
  inputPer1M?: number
  cacheReadPer1M?: number
  cacheWritePer1M?: number
  outputPer1M?: number
  currency?: string
}

export interface ModelConfigEntry {
  id: string
  name?: string
  protocol?: ProtocolKind
  contextWindow?: number
  maxTokens?: number
  supportsImages?: boolean
  reasoningEfforts?: string[]
  pricing?: ModelPricing
}

export const DEFAULT_MAX_CONCURRENCY = 10

export interface SubscriptionConfigEntry {
  id: string
  name: string
  enabled: boolean
  apiKeyRef: string
  baseUrl?: string
  protocol?: ProtocolKind
  weight: number
  maxConcurrency?: number
  workspaceId?: string
  sessionTokenRef?: string
  quotaUrl?: string
  quotaAuthHeader?: string
  models?: ModelConfigEntry[]
}

export interface PluginOptions {
  providerName: string
  defaultBaseUrl: string
  defaultProtocol: ProtocolKind
  quotaApiBaseUrl: string
  cacheTtlMs: number
  cooldownBaseMs: number
  cooldownMaxMs: number
  quotaPollIntervalMs: number
  subagentPriorityDispatch?: boolean
  /** Provider-owned model-request retry policy; omission uses normal mode with five retries. */
  retryPolicy?: RetryPolicyConfig
  usageTrackingEnabled?: boolean
  usageLogDir?: string
  usageRetentionDays?: number
  usageMaxRecords?: number
  defaultModels: ModelConfigEntry[]
  subscriptions: SubscriptionConfigEntry[]
}

const ModelPricingSchema = z.object({
  inputPer1M: z.number().min(0),
  cacheReadPer1M: z.number().min(0),
  cacheWritePer1M: z.number().min(0),
  outputPer1M: z.number().min(0),
  currency: z.string(),
})

const ProtocolSchema = z.union([
  z.const('openai-completions' as const),
  z.const('anthropic-messages' as const),
  z.const('openai-responses' as const),
])

const ModelConfigSchema = z.object({
  id: z.string().required(),
  name: z.string(),
  protocol: ProtocolSchema,
  contextWindow: z.number().min(1024),
  maxTokens: z.number().min(1),
  supportsImages: z.boolean(),
  reasoningEfforts: z.array(z.string()),
  pricing: ModelPricingSchema,
})

const SubscriptionConfigSchema = z.object({
  id: z.string().required(),
  name: z.string().default('OpenDesign Subscription'),
  enabled: z.boolean().default(true),
  apiKeyRef: z.string().required(),
  baseUrl: z.string(),
  protocol: ProtocolSchema,
  weight: z.number().min(0).max(10000).default(100),
  maxConcurrency: z.number().min(1).max(1000),
  workspaceId: z.string(),
  sessionTokenRef: z.string(),
  quotaUrl: z.string(),
  quotaAuthHeader: z.string(),
  models: z.array(ModelConfigSchema),
})

export const DEFAULT_OPENDESIGN_MODELS: ModelConfigEntry[] = [
  {
    id: 'deepseek-v4.1-flash',
    name: 'DeepSeek V4.1 Flash',
    contextWindow: 1048000,
    maxTokens: 128000,
    supportsImages: true,
    reasoningEfforts: ['off', 'low', 'medium', 'high', 'max'],
  },
  {
    // Eco shares flash's window, output cap, and effort ladder but trades reasoning depth
    // for latency. Without this entry the model still resolves (it has fallback pricing),
    // yet `defaultMaxTokens` stays undefined and no `max_tokens` is sent upstream.
    id: 'deepseek-v4.1-flash-eco',
    name: 'DeepSeek V4.1 Flash Eco',
    contextWindow: 1048000,
    maxTokens: 128000,
    supportsImages: true,
    reasoningEfforts: ['off', 'low', 'medium', 'high', 'max'],
  },
  {
    id: 'claude-sonnet-4-5',
    name: 'Claude Sonnet 4.5',
    protocol: 'anthropic-messages',
    contextWindow: 200000,
    maxTokens: 16384,
    supportsImages: true,
    reasoningEfforts: ['off', 'low', 'medium', 'high'],
  },
  {
    id: 'gpt-5',
    name: 'GPT-5',
    protocol: 'openai-responses',
    contextWindow: 272000,
    maxTokens: 32768,
    supportsImages: true,
    reasoningEfforts: ['low', 'medium', 'high'],
  },
]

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
export const FALLBACK_MODEL_PRICING: Record<string, ModelPricing> = {
  'deepseek-v4.1-flash': { inputPer1M: 0.3, cacheReadPer1M: 0.006, cacheWritePer1M: 0.3, outputPer1M: 1.2, currency: 'USD' },
  'deepseek-v4.1-flash-eco': { inputPer1M: 0.3, cacheReadPer1M: 0.006, cacheWritePer1M: 0.3, outputPer1M: 1.2, currency: 'USD' },
  'claude-haiku-5.5': { inputPer1M: 0.1, cacheReadPer1M: 0.01, cacheWritePer1M: 0.125, outputPer1M: 0.5, currency: 'USD' },
  'claude-sonnet-4-5': { inputPer1M: 3, cacheReadPer1M: 0.3, cacheWritePer1M: 3.75, outputPer1M: 15, currency: 'USD' },
  'gpt-5': { inputPer1M: 1.25, cacheReadPer1M: 0.125, cacheWritePer1M: 1.25, outputPer1M: 10, currency: 'USD' },
}

export interface ModelFamilyRule {
  readonly pattern: RegExp
  readonly defaults: Omit<ModelConfigEntry, 'id' | 'name'>
}

/**
 * Family-level metadata templates used as a fill-only fallback when neither upstream
 * `/v1/models` nor exact-ID `defaultModels` supplies `contextWindow` / `maxTokens` / etc.
 * Ordered from most specific to most general so dated snapshots and variants (e.g.
 * `deepseek-v4.1-flash-1214`, `deepseek-v4.1-flash-eco`, future `-MMDD` releases)
 * automatically inherit the right output cap instead of silently omitting `max_tokens`.
 */
export const MODEL_FAMILY_DEFAULTS: readonly ModelFamilyRule[] = [
  {
    pattern: /^deepseek-v4\.1-flash(?:$|-)/i,
    defaults: {
      contextWindow: 1048000,
      maxTokens: 128000,
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'medium', 'high', 'max'],
    },
  },
  {
    pattern: /^deepseek-v4(?:$|[.-])/i,
    defaults: {
      contextWindow: 1048000,
      maxTokens: 128000,
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'medium', 'high', 'max'],
    },
  },
  {
    pattern: /^deepseek-(?:v3|r1|chat|reasoner)(?:$|[.-])/i,
    defaults: {
      contextWindow: 131072,
      maxTokens: 65536,
      reasoningEfforts: ['off', 'low', 'medium', 'high', 'max'],
    },
  },
  {
    pattern: /^claude-sonnet-4(?:$|[.-])/i,
    defaults: {
      protocol: 'anthropic-messages',
      contextWindow: 200000,
      maxTokens: 16384,
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'medium', 'high'],
    },
  },
  {
    pattern: /^claude-haiku-5(?:$|[.-])/i,
    defaults: {
      contextWindow: 200000,
      maxTokens: 16384,
      supportsImages: true,
      reasoningEfforts: ['off', 'low', 'medium', 'high', 'max'],
    },
  },
  {
    pattern: /^gpt-5(?:$|[.-])/i,
    defaults: {
      protocol: 'openai-responses',
      contextWindow: 272000,
      maxTokens: 32768,
      supportsImages: true,
      reasoningEfforts: ['low', 'medium', 'high'],
    },
  },
]

function fillMissingMetadata(
  base: Partial<Omit<ModelConfigEntry, 'id' | 'name'>>,
  source: Partial<Omit<ModelConfigEntry, 'id' | 'name'>> | undefined,
): Partial<Omit<ModelConfigEntry, 'id' | 'name'>> {
  if (!source) return base
  return {
    protocol: base.protocol ?? source.protocol,
    contextWindow: base.contextWindow ?? source.contextWindow,
    maxTokens: base.maxTokens ?? source.maxTokens,
    supportsImages: base.supportsImages ?? source.supportsImages,
    reasoningEfforts: base.reasoningEfforts ?? source.reasoningEfforts,
    pricing: base.pricing ?? source.pricing,
  }
}

function findPrefixMatch(
  modelIdLower: string,
  entries: readonly ModelConfigEntry[],
): ModelConfigEntry | undefined {
  let best: ModelConfigEntry | undefined
  for (const entry of entries) {
    const candidate = entry.id.toLowerCase()
    if (modelIdLower.startsWith(`${candidate}-`)) {
      if (!best || candidate.length > best.id.length) best = entry
    }
  }
  return best
}

/**
 * Resolve fill-only fallback metadata for a model ID without injecting extra models into
 * the catalog. Precedence (field-by-field, fill-only):
 * 1. Exact ID in user-configured `defaultModels`
 * 2. Longest `<baseId>-` prefix match in user-configured `defaultModels`
 * 3. Exact ID in built-in `DEFAULT_OPENDESIGN_MODELS` (immune to stale YAML snapshots)
 * 4. Longest `<baseId>-` prefix match in built-in `DEFAULT_OPENDESIGN_MODELS`
 * 5. First matching rule in `MODEL_FAMILY_DEFAULTS`
 */
export function lookupFallbackModelMetadata(
  modelId: string,
  configuredDefaults: readonly ModelConfigEntry[] = [],
): Partial<Omit<ModelConfigEntry, 'id' | 'name'>> | undefined {
  const trimmed = modelId.trim()
  if (!trimmed) return undefined
  const lower = trimmed.toLowerCase()

  let acc: Partial<Omit<ModelConfigEntry, 'id' | 'name'>> = {}
  const exactConfigured = configuredDefaults.find(m => m.id.toLowerCase() === lower)
  acc = fillMissingMetadata(acc, exactConfigured)

  const prefixConfigured = findPrefixMatch(lower, configuredDefaults)
  acc = fillMissingMetadata(acc, prefixConfigured)

  const exactBuiltin = DEFAULT_OPENDESIGN_MODELS.find(m => m.id.toLowerCase() === lower)
  acc = fillMissingMetadata(acc, exactBuiltin)

  const prefixBuiltin = findPrefixMatch(lower, DEFAULT_OPENDESIGN_MODELS)
  acc = fillMissingMetadata(acc, prefixBuiltin)

  const family = MODEL_FAMILY_DEFAULTS.find(rule => rule.pattern.test(trimmed))
  acc = fillMissingMetadata(acc, family?.defaults)

  if (
    acc.protocol === undefined
    && acc.contextWindow === undefined
    && acc.maxTokens === undefined
    && acc.supportsImages === undefined
    && acc.reasoningEfforts === undefined
    && acc.pricing === undefined
  ) {
    return undefined
  }
  return acc
}

export function lookupFallbackPricing(modelId: string | undefined): ModelPricing | undefined {
  if (!modelId) return undefined
  const direct = FALLBACK_MODEL_PRICING[modelId]
  if (direct) return direct
  const lower = modelId.toLowerCase()
  for (const [id, pricing] of Object.entries(FALLBACK_MODEL_PRICING)) {
    if (id.toLowerCase() === lower) return pricing
  }
  let bestPrefix: { len: number; pricing: ModelPricing } | undefined
  for (const [id, pricing] of Object.entries(FALLBACK_MODEL_PRICING)) {
    const idLower = id.toLowerCase()
    if (lower.startsWith(`${idLower}-`)) {
      if (!bestPrefix || idLower.length > bestPrefix.len) {
        bestPrefix = { len: idLower.length, pricing }
      }
    }
  }
  return bestPrefix?.pricing
}

export type Config = {
  [K in keyof PluginOptions]: PluginOptions[K] | { get(): PluginOptions[K] }
}

export const Config = z.object({
  providerName: z.string().default('OpenDesign').volatile(),
  defaultBaseUrl: z.string().default('https://amr-link.open-design.ai/v1').volatile(),
  defaultProtocol: ProtocolSchema.default('openai-completions').volatile(),
  quotaApiBaseUrl: z.string().default('https://amr-api.open-design.ai').volatile(),
  cacheTtlMs: z.number().min(5000).default(300_000).volatile(),
  cooldownBaseMs: z.number().min(1000).default(60_000).volatile(),
  cooldownMaxMs: z.number().min(5000).default(900_000).volatile(),
  quotaPollIntervalMs: z.number().min(10_000).default(120_000).volatile(),
  subagentPriorityDispatch: z.boolean().default(true).volatile(),
  retryPolicy: RetryPolicySchema.volatile(),
  usageTrackingEnabled: z.boolean().default(true).volatile(),
  usageLogDir: z.string().default('').volatile(),
  usageRetentionDays: z.number().min(0).default(30).volatile(),
  usageMaxRecords: z.number().min(100).default(10_000).volatile(),
  defaultModels: z.array(ModelConfigSchema).default(DEFAULT_OPENDESIGN_MODELS).volatile(),
  subscriptions: z.array(SubscriptionConfigSchema).default([]).volatile(),
}) as unknown as z<Config>

function unwrapVolatile<T>(value: T | { get: () => T }): T {
  if (value !== null && typeof value === 'object' && 'get' in value && typeof (value as { get?: unknown }).get === 'function') {
    return (value as { get: () => T }).get()
  }
  return value as T
}

export function readPluginOptions(config: Config | PluginOptions): PluginOptions {
  const c = config as Record<string, unknown>
  return {
    providerName: unwrapVolatile(c.providerName as string),
    defaultBaseUrl: unwrapVolatile(c.defaultBaseUrl as string),
    defaultProtocol: unwrapVolatile(c.defaultProtocol as ProtocolKind),
    quotaApiBaseUrl: unwrapVolatile(c.quotaApiBaseUrl as string),
    cacheTtlMs: unwrapVolatile(c.cacheTtlMs as number),
    cooldownBaseMs: unwrapVolatile(c.cooldownBaseMs as number),
    cooldownMaxMs: unwrapVolatile(c.cooldownMaxMs as number),
    quotaPollIntervalMs: unwrapVolatile(c.quotaPollIntervalMs as number),
    subagentPriorityDispatch: unwrapVolatile(c.subagentPriorityDispatch as boolean) ?? true,
    retryPolicy: unwrapVolatile(c.retryPolicy as RetryPolicyConfig | undefined),
    usageTrackingEnabled: unwrapVolatile(c.usageTrackingEnabled as boolean) ?? true,
    usageLogDir: unwrapVolatile(c.usageLogDir as string) ?? '',
    usageRetentionDays: unwrapVolatile(c.usageRetentionDays as number) ?? 30,
    usageMaxRecords: unwrapVolatile(c.usageMaxRecords as number) ?? 10_000,
    defaultModels: unwrapVolatile(c.defaultModels as ModelConfigEntry[]) ?? DEFAULT_OPENDESIGN_MODELS,
    subscriptions: unwrapVolatile(c.subscriptions as SubscriptionConfigEntry[]) ?? [],
  }
}

export function normalizeBaseUrl(url: string): string {
  return url.trim().replace(/\/+$/, '')
}

export function resolveSubscriptionBaseUrl(sub: SubscriptionConfigEntry, options: PluginOptions): string {
  return normalizeBaseUrl(sub.baseUrl?.trim() ? sub.baseUrl : options.defaultBaseUrl)
}

export function resolveSubscriptionMaxConcurrency(sub: Pick<SubscriptionConfigEntry, 'maxConcurrency'>): number {
  const raw = sub.maxConcurrency
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 1) {
    return Math.min(1000, Math.floor(raw))
  }
  return DEFAULT_MAX_CONCURRENCY
}

export function resolveProtocolForRequest(
  sub: SubscriptionConfigEntry,
  modelId: string,
  options: PluginOptions,
): ProtocolKind {
  const subModel = sub.models?.find(m => m.id === modelId)
  if (subModel?.protocol) return subModel.protocol
  if (sub.protocol) return sub.protocol
  const globalModel = options.defaultModels.find(m => m.id === modelId)
  if (globalModel?.protocol) return globalModel.protocol
  return options.defaultProtocol
}
