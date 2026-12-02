import {
  DEFAULT_OPENDESIGN_MODELS,
  type ModelConfigEntry,
  type PluginOptions,
  type ProtocolKind,
  type SubscriptionConfigEntry,
} from './config.ts'

export const CONFIG_EXPORT_FORMAT = 'dsh-opendesign-config' as const
export const CONFIG_EXPORT_VERSION = 1 as const

export interface ExportedConfigBundle {
  format: typeof CONFIG_EXPORT_FORMAT
  version: number
  exportedAt: string
  config: PluginOptions
  credentials: Record<string, string>
}

export interface ParsedConfigImport {
  config: PluginOptions
  credentials: Record<string, string>
}

const VALID_PROTOCOLS = new Set<ProtocolKind>([
  'openai-completions',
  'anthropic-messages',
  'openai-responses',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function sanitizeProtocol(value: unknown): ProtocolKind | undefined {
  return typeof value === 'string' && VALID_PROTOCOLS.has(value as ProtocolKind)
    ? (value as ProtocolKind)
    : undefined
}

function sanitizeModels(raw: unknown): ModelConfigEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const result: ModelConfigEntry[] = []
  for (const item of raw) {
    if (!isRecord(item)) continue
    const id = nonEmptyString(item.id)
    if (!id) continue
    const entry: ModelConfigEntry = { id }
    const name = nonEmptyString(item.name)
    if (name) entry.name = name
    const protocol = sanitizeProtocol(item.protocol)
    if (protocol) entry.protocol = protocol
    const contextWindow = finiteNumber(item.contextWindow)
    if (contextWindow !== undefined && contextWindow >= 1024) entry.contextWindow = contextWindow
    const maxTokens = finiteNumber(item.maxTokens)
    if (maxTokens !== undefined && maxTokens >= 1) entry.maxTokens = maxTokens
    if (typeof item.supportsImages === 'boolean') entry.supportsImages = item.supportsImages
    if (Array.isArray(item.reasoningEfforts)) {
      const efforts = item.reasoningEfforts.filter((e): e is string => typeof e === 'string' && e.trim() !== '')
      if (efforts.length > 0) entry.reasoningEfforts = efforts
    }
    if (isRecord(item.pricing)) {
      const p = item.pricing
      entry.pricing = {
        ...(finiteNumber(p.inputPer1M) !== undefined ? { inputPer1M: Math.max(0, finiteNumber(p.inputPer1M)!) } : {}),
        ...(finiteNumber(p.cacheReadPer1M) !== undefined ? { cacheReadPer1M: Math.max(0, finiteNumber(p.cacheReadPer1M)!) } : {}),
        ...(finiteNumber(p.cacheWritePer1M) !== undefined ? { cacheWritePer1M: Math.max(0, finiteNumber(p.cacheWritePer1M)!) } : {}),
        ...(finiteNumber(p.outputPer1M) !== undefined ? { outputPer1M: Math.max(0, finiteNumber(p.outputPer1M)!) } : {}),
        ...(nonEmptyString(p.currency) ? { currency: nonEmptyString(p.currency)! } : {}),
      }
    }
    result.push(entry)
  }
  return result
}

function makeSafeRefBase(id: string): string {
  const cleaned = id.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase()
  return `OPENDESIGN_${cleaned || 'SUB'}`
}

export async function buildConfigExportBundle(
  options: PluginOptions,
  resolveSecret: (ref: string) => Promise<string | undefined>,
): Promise<ExportedConfigBundle> {
  const refs = new Set<string>()
  for (const sub of options.subscriptions) {
    if (sub.apiKeyRef?.trim()) refs.add(sub.apiKeyRef.trim())
    if (sub.sessionTokenRef?.trim()) refs.add(sub.sessionTokenRef.trim())
  }

  const credentials: Record<string, string> = {}
  await Promise.all(
    Array.from(refs).map(async (ref) => {
      const val = await resolveSecret(ref)
      if (typeof val === 'string' && val.trim() !== '') {
        credentials[ref] = val
      }
    }),
  )

  return {
    format: CONFIG_EXPORT_FORMAT,
    version: CONFIG_EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    config: structuredClone(options),
    credentials,
  }
}

export function parseConfigImportBundle(
  input: unknown,
  fallbackDefaults?: Partial<PluginOptions>,
): ParsedConfigImport {
  let root: unknown = input
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (!trimmed) throw new Error('Config file is empty')
    root = JSON.parse(trimmed)
  }

  if (!isRecord(root)) {
    throw new Error('Config file must contain a JSON object')
  }

  let rawConfig: Record<string, unknown>
  let rawCredentials: Record<string, unknown> = {}

  if ('config' in root && isRecord(root.config)) {
    if ('format' in root && root.format !== undefined && root.format !== CONFIG_EXPORT_FORMAT) {
      throw new Error(`Unsupported config format: ${String(root.format)}`)
    }
    rawConfig = root.config
    if (isRecord(root.credentials)) {
      rawCredentials = root.credentials
    }
  } else if ('subscriptions' in root || 'providerName' in root || 'defaultBaseUrl' in root) {
    rawConfig = root
    if (isRecord(root.credentials)) {
      rawCredentials = root.credentials
    }
  } else {
    throw new Error('Invalid config file: missing "config" or "subscriptions"')
  }

  const credentials: Record<string, string> = {}
  for (const [ref, val] of Object.entries(rawCredentials)) {
    const cleanRef = ref.trim()
    if (cleanRef && typeof val === 'string' && val.trim() !== '') {
      credentials[cleanRef] = val
    }
  }

  const rawSubs = Array.isArray(rawConfig.subscriptions) ? rawConfig.subscriptions : []
  const seenIds = new Set<string>()
  const subscriptions: SubscriptionConfigEntry[] = []

  for (let i = 0; i < rawSubs.length; i++) {
    const item = rawSubs[i]
    if (!isRecord(item)) continue

    let id = nonEmptyString(item.id) ?? `sub-${i + 1}`
    while (seenIds.has(id)) {
      id = `${id}-${i + 1}`
    }
    seenIds.add(id)

    const refBase = makeSafeRefBase(id)
    const apiKeyRef = nonEmptyString(item.apiKeyRef) ?? `${refBase}_KEY`
    const inlineApiKey = nonEmptyString(item.apiKey)
    if (inlineApiKey && !credentials[apiKeyRef]) {
      credentials[apiKeyRef] = inlineApiKey
    }

    const inlineSessionToken = nonEmptyString(item.sessionToken)
    let sessionTokenRef = nonEmptyString(item.sessionTokenRef)
    if (inlineSessionToken) {
      sessionTokenRef = sessionTokenRef ?? `${refBase}_SESSION`
      if (!credentials[sessionTokenRef]) {
        credentials[sessionTokenRef] = inlineSessionToken
      }
    }

    const weightRaw = finiteNumber(item.weight)
    const weight = weightRaw !== undefined ? Math.min(10000, Math.max(0, weightRaw)) : 100
    const maxConcurrencyRaw = finiteNumber(item.maxConcurrency)
    const maxConcurrency = maxConcurrencyRaw !== undefined
      ? Math.min(1000, Math.max(1, Math.floor(maxConcurrencyRaw)))
      : undefined
    const protocol = sanitizeProtocol(item.protocol)
    const models = sanitizeModels(item.models)

    subscriptions.push({
      id,
      name: nonEmptyString(item.name) ?? id,
      enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
      apiKeyRef,
      weight,
      ...(maxConcurrency !== undefined ? { maxConcurrency } : {}),
      ...(nonEmptyString(item.baseUrl) ? { baseUrl: nonEmptyString(item.baseUrl)! } : {}),
      ...(protocol ? { protocol } : {}),
      ...(nonEmptyString(item.workspaceId) ? { workspaceId: nonEmptyString(item.workspaceId)! } : {}),
      ...(sessionTokenRef ? { sessionTokenRef } : {}),
      ...(nonEmptyString(item.quotaUrl) ? { quotaUrl: nonEmptyString(item.quotaUrl)! } : {}),
      ...(nonEmptyString(item.quotaAuthHeader) ? { quotaAuthHeader: nonEmptyString(item.quotaAuthHeader)! } : {}),
      ...(models ? { models } : {}),
    })
  }

  const defaultModels = sanitizeModels(rawConfig.defaultModels)
    ?? fallbackDefaults?.defaultModels
    ?? DEFAULT_OPENDESIGN_MODELS

  const config: PluginOptions = {
    providerName: nonEmptyString(rawConfig.providerName) ?? fallbackDefaults?.providerName ?? 'OpenDesign',
    defaultBaseUrl: nonEmptyString(rawConfig.defaultBaseUrl) ?? fallbackDefaults?.defaultBaseUrl ?? 'https://amr-link.open-design.ai/v1',
    defaultProtocol: sanitizeProtocol(rawConfig.defaultProtocol) ?? fallbackDefaults?.defaultProtocol ?? 'openai-completions',
    quotaApiBaseUrl: nonEmptyString(rawConfig.quotaApiBaseUrl) ?? fallbackDefaults?.quotaApiBaseUrl ?? 'https://amr-api.open-design.ai',
    cacheTtlMs: Math.max(5000, finiteNumber(rawConfig.cacheTtlMs) ?? fallbackDefaults?.cacheTtlMs ?? 300_000),
    cooldownBaseMs: Math.max(1000, finiteNumber(rawConfig.cooldownBaseMs) ?? fallbackDefaults?.cooldownBaseMs ?? 60_000),
    cooldownMaxMs: Math.max(5000, finiteNumber(rawConfig.cooldownMaxMs) ?? fallbackDefaults?.cooldownMaxMs ?? 900_000),
    quotaPollIntervalMs: Math.max(10_000, finiteNumber(rawConfig.quotaPollIntervalMs) ?? fallbackDefaults?.quotaPollIntervalMs ?? 120_000),
    ...(typeof rawConfig.subagentPriorityDispatch === 'boolean'
      ? { subagentPriorityDispatch: rawConfig.subagentPriorityDispatch }
      : fallbackDefaults?.subagentPriorityDispatch !== undefined
        ? { subagentPriorityDispatch: fallbackDefaults.subagentPriorityDispatch }
        : {}),
    usageTrackingEnabled: typeof rawConfig.usageTrackingEnabled === 'boolean'
      ? rawConfig.usageTrackingEnabled
      : (fallbackDefaults?.usageTrackingEnabled ?? true),
    usageLogDir: typeof rawConfig.usageLogDir === 'string'
      ? rawConfig.usageLogDir.trim()
      : (fallbackDefaults?.usageLogDir ?? ''),
    usageRetentionDays: Math.max(0, finiteNumber(rawConfig.usageRetentionDays) ?? fallbackDefaults?.usageRetentionDays ?? 30),
    usageMaxRecords: Math.max(100, finiteNumber(rawConfig.usageMaxRecords) ?? fallbackDefaults?.usageMaxRecords ?? 10_000),
    defaultModels,
    subscriptions,
  }

  return { config, credentials }
}
