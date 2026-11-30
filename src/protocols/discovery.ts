import { attributionHeaders, type LlmModelInfo } from '@deepseek-ai/dsh-llm'
import type { ModelConfigEntry, PluginOptions, SubscriptionConfigEntry } from '../config.ts'
import { resolveSubscriptionBaseUrl } from '../config.ts'
import type { ResolveSecret } from '../quota.ts'

export const PROVIDER_ID = 'opendesign'

export const DEFAULT_REASONING_EFFORTS: readonly string[] = ['off', 'low', 'medium', 'high', 'max']

interface RemoteModelItem {
  id?: string
  name?: string
  display_name?: string
  enabled?: boolean
  context_length?: number
  max_tokens?: number
  architecture?: {
    input_modalities?: unknown
    output_modalities?: unknown
  }
  metadata?: {
    context_limit?: number
    context_budget?: number
    output_budget?: number
  }
}

function toLlmModelInfo(entry: ModelConfigEntry): LlmModelInfo {
  return {
    provider: PROVIDER_ID,
    id: entry.id,
    name: entry.name ?? entry.id,
    inputModalities: entry.supportsImages ? ['text', 'image'] : ['text'],
  }
}

export async function fetchSubscriptionModels(
  sub: SubscriptionConfigEntry,
  options: PluginOptions,
  resolveSecret: ResolveSecret,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<ModelConfigEntry[]> {
  const apiKey = await resolveSecret(sub.apiKeyRef)
  if (!apiKey) return []
  const baseUrl = resolveSubscriptionBaseUrl(sub, options)
  const headers: Record<string, string> = {
    ...attributionHeaders(),
    accept: 'application/json',
    authorization: `Bearer ${apiKey}`,
    'x-api-key': apiKey,
  }

  try {
    const res = await fetchImpl(`${baseUrl}/models`, { headers, signal })
    if (!res.ok) return []
    const payload = await res.json() as { data?: RemoteModelItem[] }
    if (!Array.isArray(payload.data)) return []
    return payload.data
      .filter((item) => {
        if (typeof item.id !== 'string' || item.id.trim() === '') return false
        if (item.enabled === false) return false
        const outs = item.architecture?.output_modalities
        if (Array.isArray(outs) && outs.length > 0 && !outs.includes('text')) return false
        return true
      })
      .map((item) => {
        const contextWindow = item.metadata?.context_limit
          ?? item.metadata?.context_budget
          ?? item.context_length
        const maxTokens = item.metadata?.output_budget ?? item.max_tokens
        const inputs = item.architecture?.input_modalities
        const supportsImages = Array.isArray(inputs) && inputs.includes('image')
        return {
          id: item.id!.trim(),
          name: item.display_name ?? item.name ?? item.id!.trim(),
          ...(typeof contextWindow === 'number' ? { contextWindow } : {}),
          ...(typeof maxTokens === 'number' ? { maxTokens } : {}),
          supportsImages,
          reasoningEfforts: [...DEFAULT_REASONING_EFFORTS],
        }
      })
  } catch {
    return []
  }
}

/**
 * Aggregate and deduplicate models across all enabled subscriptions + configured overrides
 * into a single unified OpenDesign model list.
 */
export async function discoverUnifiedModels(
  options: PluginOptions,
  resolveSecret: ResolveSecret,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<{ models: LlmModelInfo[]; metadataById: Map<string, ModelConfigEntry> }> {
  const merged = new Map<string, ModelConfigEntry>()

  const upsert = (entry: ModelConfigEntry): void => {
    const existing = merged.get(entry.id)
    if (!existing) {
      merged.set(entry.id, { ...entry })
    } else {
      merged.set(entry.id, {
        ...existing,
        ...entry,
        name: entry.name ?? existing.name,
        protocol: entry.protocol ?? existing.protocol,
        contextWindow: entry.contextWindow ?? existing.contextWindow,
        maxTokens: entry.maxTokens ?? existing.maxTokens,
        supportsImages: entry.supportsImages ?? existing.supportsImages,
        reasoningEfforts: entry.reasoningEfforts ?? existing.reasoningEfforts,
      })
    }
  }

  // 1. Query enabled subscriptions in parallel for remote /models catalog
  const enabledSubs = options.subscriptions.filter(s => s.enabled)
  const remoteResults = await Promise.all(
    enabledSubs.map(sub => fetchSubscriptionModels(sub, options, resolveSecret, fetchImpl, signal)),
  )
  for (const list of remoteResults) {
    for (const item of list) upsert(item)
  }

  // 2. Apply subscription-level custom models
  for (const sub of enabledSubs) {
    for (const item of sub.models ?? []) upsert(item)
  }

  // 3. Merge global defaultModels / overrides (preserving order if remote was empty)
  for (const item of options.defaultModels) upsert(item)

  const models = [...merged.values()].map(toLlmModelInfo)
  return { models, metadataById: merged }
}
