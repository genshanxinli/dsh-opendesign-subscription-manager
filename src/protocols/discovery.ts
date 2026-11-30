import { attributionHeaders, type LlmModelInfo } from '@deepseek-ai/dsh-llm'
import type { ModelConfigEntry, PluginOptions, SubscriptionConfigEntry } from '../config.ts'
import { resolveSubscriptionBaseUrl } from '../config.ts'
import type { ResolveSecret } from '../quota.ts'

export const PROVIDER_ID = 'opendesign'

function toLlmModelInfo(entry: ModelConfigEntry): LlmModelInfo {
  return {
    provider: PROVIDER_ID,
    id: entry.id,
    name: entry.name ?? entry.id,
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
    const payload = await res.json() as { data?: Array<{ id?: string; name?: string; display_name?: string; context_length?: number; max_tokens?: number }> }
    if (!Array.isArray(payload.data)) return []
    return payload.data
      .filter(item => typeof item.id === 'string' && item.id.trim() !== '')
      .map(item => ({
        id: item.id!.trim(),
        name: item.display_name ?? item.name ?? item.id!.trim(),
        ...(typeof item.context_length === 'number' ? { contextWindow: item.context_length } : {}),
        ...(typeof item.max_tokens === 'number' ? { maxTokens: item.max_tokens } : {}),
      }))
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
