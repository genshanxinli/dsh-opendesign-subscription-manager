import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/cordis-plugin-loader'
import { resolveCredentialRef, type CredentialRef } from '@deepseek-ai/dsh-credentials'
import type { ResolvedRetryPolicy } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-client-connection'
import { Config, lookupFallbackPricing, readPluginOptions, type PluginOptions } from './config.ts'
import { QuotaManager } from './quota.ts'
import { SubscriptionRouter } from './router.ts'
import { OpenDesignLlmAdapter } from './adapter.ts'
import { registerHttpApi } from './http-api.ts'
import { PROVIDER_ID } from './protocols/discovery.ts'
import type { AttachmentStoreLike } from './protocols/images.ts'
import { UsageStore } from './usage-store.ts'
import { createSessionMetadataResolver } from './session-meta.ts'

export {
  Config,
  DEFAULT_MAX_CONCURRENCY,
  DEFAULT_OPENDESIGN_MODELS,
  FALLBACK_MODEL_PRICING,
  lookupFallbackPricing,
  resolveSubscriptionMaxConcurrency,
} from './config.ts'
export {
  CONFIG_EXPORT_FORMAT,
  CONFIG_EXPORT_VERSION,
  buildConfigExportBundle,
  parseConfigImportBundle,
} from './config-transfer.ts'
export type { ExportedConfigBundle, ParsedConfigImport } from './config-transfer.ts'
export type {
  ModelConfigEntry,
  ModelPricing,
  PluginOptions,
  ProtocolKind,
  SubscriptionConfigEntry,
} from './config.ts'
export { QuotaManager, parseRemoteQuotaPayload } from './quota.ts'
export type { QuotaSnapshot, QuotaStatus } from './quota.ts'
export { SubscriptionRouter, computePrefixHash, isSubagentRequest, sessionRoutingKey } from './router.ts'
export type { AffinityEntry, RoutingCandidateInfo, SelectionReason, SelectionResult, SubscriptionRuntimeStats } from './router.ts'
export { OpenDesignLlmAdapter } from './adapter.ts'
export { PROVIDER_ID } from './protocols/discovery.ts'
export {
  SessionMetadataResolver,
  createSessionMetadataResolver,
  fallbackWorkspaceTitleFromCwd,
} from './session-meta.ts'
export type {
  SessionContextMetadata,
  SessionMetadataHost,
  SubagentModeKind,
} from './session-meta.ts'
export { UsageStore, calculateCost, parseRemoteBillingUsagePayload } from './usage-store.ts'
export type {
  BillingSyncResult,
  CostBreakdown,
  CostSource,
  ModelUsageSummary,
  RemoteBillingUsageEntry,
  SessionRecordsQueryOptions,
  SessionUsageNodeMetrics,
  SessionUsageSummary,
  SubagentUsageSummary,
  SubscriptionQuotaAtCall,
  SubscriptionUsageSummary,
  UsageOverviewPayload,
  UsageQueryFilter,
  UsageRecord,
  UsageStatus,
  UsageTokenMetrics,
  UsageTotals,
} from './usage-store.ts'

export const name = 'opendesign-subscriptions'
export const inject = ['llm']

export function apply(ctx: Context, config: Config): void {
  const settingsNs = ctx.fiber.entry?.options.id ?? name
  const getOptions = (): PluginOptions => readPluginOptions(config)

  const toRef = (ref: string): CredentialRef => ref as CredentialRef

  const resolveSecret = async (ref: string): Promise<string | undefined> => {
    if (!ref.trim()) return undefined
    try {
      return await resolveCredentialRef(ctx, toRef(ref.trim()))
    } catch {
      return undefined
    }
  }

  const describeSecret = async (ref: string): Promise<{ configured: boolean; preview?: string }> => {
    const creds = ctx.get('credentials')
    if (creds && ref.trim()) {
      try {
        const info = await creds.describe(toRef(ref.trim()))
        return {
          configured: info.configured,
          ...(info.masked ? { preview: info.masked } : {}),
        }
      } catch {
        // fallback below
      }
    }
    const val = await resolveSecret(ref)
    if (!val) return { configured: false }
    const preview = val.length <= 8 ? '••••' : `${val.slice(0, 4)}…${val.slice(-4)}`
    return { configured: true, preview }
  }

  const setSecret = async (ref: string, value: string): Promise<void> => {
    const creds = ctx.get('credentials')
    if (!creds) throw new Error('dsh credentials service is not available')
    await creds.set(toRef(ref.trim()), value)
  }

  const unsetSecret = async (ref: string): Promise<void> => {
    const creds = ctx.get('credentials')
    if (!creds) return
    await creds.unset(toRef(ref.trim()))
  }

  const quotaManager = new QuotaManager({ resolveSecret })
  const router = new SubscriptionRouter({ quotaManager })
  const sessionMeta = createSessionMetadataResolver(ctx)
  const usageStore = new UsageStore({
    getOptions,
    getFallbackPricing: modelId => lookupFallbackPricing(modelId),
    resolveSessionMetadata: sessionId => sessionMeta.resolveAsync(sessionId),
    resolveSessionMetadataSync: sessionId => sessionMeta.resolveSync(sessionId),
    onLog: (level, message) => {
      if (level === 'warn') ctx.logger.warn(`[opendesign] ${message}`)
      else ctx.logger.info(`[opendesign] ${message}`)
    },
  })
  void usageStore.load().catch((error) => {
    ctx.logger.warn('[opendesign] failed to load usage history', error)
  })

  const adapter = new OpenDesignLlmAdapter({
    getOptions,
    resolveSecret,
    quotaManager,
    router,
    usageStore,
    resolveSessionContext: sessionId => sessionMeta.resolveSync(sessionId),
    getAttachments: () => ctx.get('attachments') as AttachmentStoreLike | undefined,
    mapHostPath: (hostPath: string) => {
      const fs = ctx.get('fs') as { processPathFromHostPath?(hostPath: string): string | undefined } | undefined
      return fs?.processPathFromHostPath?.(hostPath)
    },
    onLog: (level, message) => {
      if (level === 'warn') ctx.logger.warn(`[opendesign] ${message}`)
      else ctx.logger.info(`[opendesign] ${message}`)
    },
    onModelsUpdated: () => ctx.emit('llm/models-updated', PROVIDER_ID),
  })

  // Register settings schema integration without auto-generating duplicate generic form
  ctx.inject(['settings'], (child) => {
    child.effect(() => child.settings.configure({ auto: false }, ctx.fiber))
  })

  // Register single OpenDesign provider route & configurable provider entry.
  // A registration captures the provider-owned retry policy, so a live
  // retryPolicy change only takes effect after the route is re-registered.
  const registration = ctx.llm.registerAdapter([PROVIDER_ID], adapter)
  let registeredRetryPolicy = adapter.providerRetryPolicy(PROVIDER_ID)
  ctx.llm.registerConfigurableProviders([
    {
      provider: PROVIDER_ID,
      displayName: getOptions().providerName || 'OpenDesign',
      settingsNs,
      settingsPath: [],
    },
  ])

  // Expose live HTTP/IPC status, credential, and test endpoints via dsh-client-connection
  ctx.inject(['connection'], (connCtx) => {
    connCtx.effect(
      () => registerHttpApi({
        ctx: connCtx,
        getOptions,
        quotaManager,
        router,
        adapter,
        usageStore,
        describeSecret,
        resolveSecret,
        setSecret,
        unsetSecret,
      }),
      'opendesign-subscriptions: http-api',
    )
  })

  // Periodic background quota polling + refresh once credentials service is mounted
  let pollTimer: NodeJS.Timeout | undefined
  const runQuotaRefresh = async (): Promise<void> => {
    try {
      const opts = getOptions()
      await quotaManager.refreshAll(opts)
      await adapter.refreshModels().catch(() => undefined)
      await usageStore.syncAllBilling(opts, resolveSecret).catch(() => undefined)
    } catch (error) {
      ctx.logger.warn('[opendesign] periodic quota refresh failed', error)
    }
  }

  const schedulePolling = (): void => {
    if (pollTimer) clearInterval(pollTimer)
    const intervalMs = Math.max(10_000, getOptions().quotaPollIntervalMs)
    pollTimer = setInterval(() => {
      if (ctx.get('credentials')) void runQuotaRefresh()
    }, intervalMs)
    pollTimer.unref?.()
  }

  ctx.inject(['credentials'], (credCtx) => {
    void runQuotaRefresh()
    credCtx.on('credentials/reference-updated', (ref) => {
      const subs = getOptions().subscriptions
      if (subs.some(s => s.apiKeyRef === ref || s.sessionTokenRef === ref)) {
        adapter.invalidateModelCache()
        void runQuotaRefresh()
      }
    })
  })

  ctx.effect(() => {
    schedulePolling()
    return () => {
      if (pollTimer) clearInterval(pollTimer)
    }
  }, 'opendesign-subscriptions: quota-poller')

  // Invalidate model cache & refresh quotas whenever configuration changes live
  ctx.on('loader/volatile-update', () => {
    const nextRetryPolicy = adapter.providerRetryPolicy(PROVIDER_ID)
    if (!sameRetryPolicy(nextRetryPolicy, registeredRetryPolicy)) {
      registration.replace([PROVIDER_ID])
      registeredRetryPolicy = nextRetryPolicy
    }
    adapter.invalidateModelCache()
    ctx.emit('llm/models-updated', PROVIDER_ID)
    void runQuotaRefresh()
  })
}

/** Compare two resolved retry policies by their plain serialized form. */
function sameRetryPolicy(a: ResolvedRetryPolicy | undefined, b: ResolvedRetryPolicy | undefined): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}
