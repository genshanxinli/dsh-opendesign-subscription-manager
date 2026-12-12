import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import { attributionHeaders, type LlmModelInfo } from '@deepseek-ai/dsh-llm'
import { normalizeBaseUrl, resolveSubscriptionBaseUrl, resolveSubscriptionMaxConcurrency, type PluginOptions, type SubscriptionConfigEntry } from './config.ts'
import { buildConfigExportBundle, parseConfigImportBundle } from './config-transfer.ts'
import { resolveDirectFetch } from './http-client.ts'
import { QuotaManager, type QuotaSnapshot } from './quota.ts'
import { discoverWorkspaces, parseQuotaImportInput } from './quota-import.ts'
import type { SubscriptionRouter } from './router.ts'
import type { OpenDesignLlmAdapter } from './adapter.ts'
import type { UsageQueryFilter, UsageStatus, UsageStore } from './usage-store.ts'

export interface SubscriptionStatusView {
  readonly id: string
  readonly name: string
  readonly enabled: boolean
  readonly weight: number
  readonly effectiveWeight: number
  readonly baseUrl: string
  readonly protocol: string
  readonly apiKeyRef: string
  readonly apiKeyConfigured: boolean
  readonly apiKeyPreview?: string
  readonly workspaceId?: string
  readonly sessionTokenRef?: string
  readonly sessionTokenConfigured: boolean
  readonly quotaUrl?: string
  readonly quota: QuotaSnapshot
  readonly inCooldown: boolean
  readonly cooldownRemainingMs: number
  readonly pinnedSessions: number
  readonly activeConcurrency: number
  readonly maxConcurrency: number
  readonly stats: {
    readonly requests: number
    readonly failures: number
    readonly consecutiveFailures: number
    readonly lastError?: string
    readonly cacheReadTokens: number
    readonly cacheWriteTokens: number
    readonly inputTokens: number
    readonly outputTokens: number
    readonly cacheHitRatio: number
  }
}

export interface OpenDesignStatusPayload {
  readonly providerId: 'opendesign'
  readonly providerName: string
  readonly cacheTtlMs: number
  readonly activeAffinityCount: number
  readonly models: readonly LlmModelInfo[]
  readonly subscriptions: readonly SubscriptionStatusView[]
  readonly diagnostics: CatalogDiagnosticsView
  readonly warnings: readonly string[]
}

export interface CatalogDiagnosticsView {
  readonly hasRemoteCatalog: boolean
  readonly lastAttemptAt: number
  readonly cachedModelCount: number
  readonly discoveryErrors: Readonly<Record<string, string>>
}

export interface HttpApiDeps {
  ctx: Context
  getOptions: () => PluginOptions
  quotaManager: QuotaManager
  router: SubscriptionRouter
  adapter: OpenDesignLlmAdapter
  usageStore?: UsageStore
  describeSecret: (ref: string) => Promise<{ configured: boolean; preview?: string }>
  resolveSecret: (ref: string) => Promise<string | undefined>
  setSecret: (ref: string, value: string) => Promise<void>
  unsetSecret: (ref: string) => Promise<void>
}

async function readJsonBody(request: Request): Promise<Record<string, unknown>> {
  const raw = (await request.text()).trim()
  if (!raw) return {}
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('JSON body must be an object')
  }
  return parsed as Record<string, unknown>
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

function optionalNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function parseUsageQueryFilter(request: Request): UsageQueryFilter {
  const url = new URL(request.url, 'http://localhost')
  const sp = url.searchParams
  const num = (key: string): number | undefined => {
    const raw = sp.get(key)
    if (!raw) return undefined
    const parsed = Number(raw)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  const statusRaw = sp.get('status')
  const status: UsageStatus | undefined =
    statusRaw === 'success' || statusRaw === 'error' || statusRaw === 'aborted' ? statusRaw : undefined
  const includeUnassignedRaw = sp.get('includeUnassigned')
  const includeUnassigned = includeUnassignedRaw === 'false' || includeUnassignedRaw === '0' ? false : true

  return {
    ...(num('from') !== undefined ? { from: num('from') } : {}),
    ...(num('to') !== undefined ? { to: num('to') } : {}),
    ...(optionalNonEmptyString(sp.get('subscriptionId')) ? { subscriptionId: sp.get('subscriptionId')!.trim() } : {}),
    ...(optionalNonEmptyString(sp.get('model')) ? { model: sp.get('model')!.trim() } : {}),
    ...(optionalNonEmptyString(sp.get('sessionGroup')) ? { sessionGroup: sp.get('sessionGroup')!.trim() } : {}),
    ...(status ? { status } : {}),
    includeUnassigned,
    ...(optionalNonEmptyString(sp.get('search')) ? { search: sp.get('search')!.trim() } : {}),
    ...(num('limit') !== undefined ? { limit: num('limit') } : {}),
    ...(num('offset') !== undefined ? { offset: num('offset') } : {}),
  }
}

export async function buildStatusPayload(deps: HttpApiDeps): Promise<OpenDesignStatusPayload> {
  const options = deps.getOptions()
  const hasCredsService = Boolean(deps.ctx.get('credentials'))
  if (hasCredsService) {
    const staleMissing = options.subscriptions.filter((sub) => {
      if (!sub.enabled) return false
      const wantsQuota = Boolean(sub.quotaUrl?.trim() || (sub.workspaceId?.trim() && sub.sessionTokenRef?.trim()))
      if (!wantsQuota) return false
      const snap = deps.quotaManager.getSnapshot(sub.id)
      return snap.lastUpdatedAt === undefined || (snap.status === 'auth_error' && snap.error?.startsWith('Missing '))
    })
    if (staleMissing.length > 0) {
      await Promise.all(staleMissing.map(sub => deps.quotaManager.refreshOne(sub, options).catch(() => undefined)))
    }
  }
  const candidates = deps.router.evaluateCandidates(options)
  const models = await deps.adapter.listModels('opendesign').catch(() => [])

  const subscriptions: SubscriptionStatusView[] = await Promise.all(
    options.subscriptions.map(async (sub: SubscriptionConfigEntry) => {
      const candidate = candidates.find(c => c.subscription.id === sub.id)
      const quota = deps.quotaManager.getSnapshot(sub.id)
      const stat = deps.router.getStats(sub.id)
      const apiKeyDesc = sub.apiKeyRef ? await deps.describeSecret(sub.apiKeyRef) : { configured: false }
      const tokenDesc = sub.sessionTokenRef ? await deps.describeSecret(sub.sessionTokenRef) : { configured: false }
      const totalPromptTokens = stat.inputTokens + stat.cacheReadTokens + stat.cacheWriteTokens
      const cacheHitRatio = totalPromptTokens > 0 ? stat.cacheReadTokens / totalPromptTokens : 0

      return {
        id: sub.id,
        name: sub.name,
        enabled: sub.enabled,
        weight: sub.weight,
        effectiveWeight: candidate?.effectiveWeight ?? 0,
        baseUrl: resolveSubscriptionBaseUrl(sub, options),
        protocol: sub.protocol ?? options.defaultProtocol,
        apiKeyRef: sub.apiKeyRef,
        apiKeyConfigured: apiKeyDesc.configured,
        ...(apiKeyDesc.preview ? { apiKeyPreview: apiKeyDesc.preview } : {}),
        ...(sub.workspaceId ? { workspaceId: sub.workspaceId } : {}),
        ...(sub.sessionTokenRef ? { sessionTokenRef: sub.sessionTokenRef } : {}),
        sessionTokenConfigured: tokenDesc.configured,
        ...(sub.quotaUrl ? { quotaUrl: sub.quotaUrl } : {}),
        quota,
        inCooldown: candidate?.inCooldown ?? false,
        cooldownRemainingMs: candidate?.cooldownRemainingMs ?? 0,
        pinnedSessions: deps.router.activeAffinityCountFor(sub.id),
        activeConcurrency: deps.router.activeConcurrencyFor(sub.id),
        maxConcurrency: resolveSubscriptionMaxConcurrency(sub),
        stats: {
          requests: stat.requests,
          failures: stat.failures,
          consecutiveFailures: stat.consecutiveFailures,
          ...(stat.lastError ? { lastError: stat.lastError } : {}),
          cacheReadTokens: stat.cacheReadTokens,
          cacheWriteTokens: stat.cacheWriteTokens,
          inputTokens: stat.inputTokens,
          outputTokens: stat.outputTokens,
          cacheHitRatio,
        },
      }
    }),
  )

  return {
    providerId: 'opendesign',
    providerName: options.providerName || 'OpenDesign',
    cacheTtlMs: options.cacheTtlMs,
    activeAffinityCount: deps.router.activeAffinityCount(),
    models,
    subscriptions,
    diagnostics: buildCatalogDiagnostics(deps),
    warnings: collectWarnings(options, models, subscriptions, deps),
  }
}

function buildCatalogDiagnostics(deps: HttpApiDeps): CatalogDiagnosticsView {
  const raw = deps.adapter.catalogDiagnostics()
  return {
    hasRemoteCatalog: raw.hasRemoteCatalog,
    lastAttemptAt: raw.lastAttemptAt,
    cachedModelCount: raw.cachedModelCount,
    discoveryErrors: Object.fromEntries(raw.errors),
  }
}

/**
 * Human-readable reasons why a refresh produced no usable catalog. Without this
 * a failed refresh looks identical to a successful one: the payload simply
 * carries the built-in defaults and the UI reports success.
 */
function collectWarnings(
  options: PluginOptions,
  models: readonly LlmModelInfo[],
  subscriptions: readonly SubscriptionStatusView[],
  deps: HttpApiDeps,
): string[] {
  const warnings: string[] = []
  const enabled = subscriptions.filter(sub => sub.enabled)
  for (const sub of enabled) {
    const discoveryError = deps.adapter.catalogDiagnostics().errors.get(sub.id)
    if (discoveryError) warnings.push(`${sub.name}: /models 请求失败 — ${discoveryError}`)
    const quota = sub.quota
    if (quota.status === 'error' || quota.status === 'auth_error') {
      warnings.push(`${sub.name}: 额度获取失败 — ${quota.error ?? quota.status}`)
    }
  }
  if (models.length === 0) {
    warnings.push('当前没有任何可用模型：请检查 API Key、Base URL 与出网连通性')
  } else if (enabled.length > 0 && !deps.adapter.catalogDiagnostics().hasRemoteCatalog) {
    warnings.push(`仅显示 ${models.length} 个内置默认模型，远端目录未成功加载`)
  }
  if (options.subscriptions.every(sub => !sub.enabled)) {
    warnings.push('所有订阅均已停用')
  }
  return warnings
}

export function registerHttpApi(deps: HttpApiDeps): () => void {
  const connection = deps.ctx.get('connection')
  if (!connection) return () => {}

  const wrap = (handler: (request: Request) => Promise<Response>) => async (request: Request): Promise<Response> => {
    try {
      return await handler(request)
    } catch (error) {
      return jsonResponse(500, {
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  const disposers = [
    connection.fetch.register({
      path: '/api/opendesign.status',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: wrap(async () => jsonResponse(200, await buildStatusPayload(deps))),
    }),

    connection.fetch.register({
      path: '/api/opendesign.refresh',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request)
        const subId = optionalNonEmptyString(body.subscriptionId)
        const options = deps.getOptions()
        if (subId) {
          const sub = options.subscriptions.find(s => s.id === subId)
          if (!sub) return jsonResponse(404, { error: `Subscription "${subId}" not found` })
          deps.router.clearCooldown(sub.id)
          await deps.quotaManager.refreshOne(sub, options)
        } else {
          for (const sub of options.subscriptions) {
            deps.router.clearCooldown(sub.id)
          }
          await deps.quotaManager.refreshAll(options)
        }
        deps.adapter.invalidateModelCache()
        await deps.adapter.refreshModels()
        deps.ctx.emit('llm/models-updated', 'opendesign')
        return jsonResponse(200, await buildStatusPayload(deps))
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.clear-cooldown',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request)
        const subId = optionalNonEmptyString(body.subscriptionId)
        if (!subId) return jsonResponse(400, { error: 'subscriptionId is required' })
        deps.router.clearCooldown(subId)
        return jsonResponse(200, await buildStatusPayload(deps))
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.credentials',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request)
        const ref = optionalNonEmptyString(body.ref) ?? ''
        const value = optionalNonEmptyString(body.value) ?? ''
        if (!ref) return jsonResponse(400, { error: 'ref is required' })
        if (!value) {
          await deps.unsetSecret(ref)
        } else {
          await deps.setSecret(ref, value)
        }
        deps.adapter.invalidateModelCache()
        void deps.adapter.refreshModels().catch(() => undefined)
        return jsonResponse(200, { ok: true, ref, configured: Boolean(value) })
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.test',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request)
        const options = deps.getOptions()
        const subId = optionalNonEmptyString(body.subscriptionId)
        const savedSub = subId ? options.subscriptions.find(s => s.id === subId) : undefined

        const draftApiKey = optionalNonEmptyString(body.apiKey)
        const draftSessionToken = optionalNonEmptyString(body.sessionToken)
        const apiKeyRef = optionalNonEmptyString(body.apiKeyRef) ?? savedSub?.apiKeyRef
        const baseUrl = normalizeBaseUrl(
          optionalNonEmptyString(body.baseUrl)
          ?? (savedSub ? resolveSubscriptionBaseUrl(savedSub, options) : options.defaultBaseUrl),
        )

        const apiKey = draftApiKey ?? (apiKeyRef ? await deps.resolveSecret(apiKeyRef) : undefined)
        if (!apiKey) {
          return jsonResponse(400, {
            ok: false,
            error: apiKeyRef
              ? `API key "${apiKeyRef}" is not configured yet — enter an API key first`
              : 'Enter an API key first',
          })
        }

        const modelsRes = await resolveDirectFetch()(`${baseUrl}/models`, {
          headers: {
            ...attributionHeaders(),
            accept: 'application/json',
            authorization: `Bearer ${apiKey}`,
            'x-api-key': apiKey,
          },
        })
        let upstreamError: string | undefined
        let modelCount = 0
        if (!modelsRes.ok) {
          const errText = await modelsRes.text().catch(() => '')
          upstreamError = `HTTP ${modelsRes.status}${errText ? `: ${errText.slice(0, 200)}` : ''}`
        } else {
          const data = await modelsRes.json().catch(() => undefined) as { data?: unknown[] } | undefined
          modelCount = Array.isArray(data?.data) ? data.data.length : 0
        }

        const testSub: SubscriptionConfigEntry = {
          id: savedSub?.id ?? subId ?? 'draft-test',
          name: savedSub?.name ?? 'Draft',
          enabled: true,
          apiKeyRef: apiKeyRef ?? '__draft__',
          baseUrl,
          weight: savedSub?.weight ?? 100,
          workspaceId: optionalNonEmptyString(body.workspaceId) ?? savedSub?.workspaceId,
          sessionTokenRef: optionalNonEmptyString(body.sessionTokenRef) ?? savedSub?.sessionTokenRef,
          quotaUrl: optionalNonEmptyString(body.quotaUrl) ?? savedSub?.quotaUrl,
        }

        let quotaSnap: QuotaSnapshot
        if (draftSessionToken) {
          const tempQm = new QuotaManager({
            resolveSecret: async (ref) => {
              if (ref === testSub.sessionTokenRef || ref === testSub.apiKeyRef) return draftSessionToken
              return deps.resolveSecret(ref)
            },
          })
          quotaSnap = await tempQm.refreshOne(testSub, options)
        } else if (savedSub) {
          quotaSnap = await deps.quotaManager.refreshOne(testSub, options)
        } else {
          quotaSnap = {
            subscriptionId: testSub.id,
            status: 'unconfigured',
            remainingRatio: 1,
            source: 'none',
          }
        }

        return jsonResponse(200, {
          ok: modelsRes.ok,
          inferenceStatus: modelsRes.status,
          modelCount,
          ...(upstreamError ? { error: upstreamError } : {}),
          quota: quotaSnap,
        })
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.quota-import',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request)
        const raw = typeof body.raw === 'string' ? body.raw : ''
        const parsed = parseQuotaImportInput(raw)
        if (!parsed.sessionToken) {
          return jsonResponse(400, {
            ok: false,
            error: 'No session token or cookie found. In open-design.ai DevTools Network tab, right-click any API request -> Copy as cURL, then click import.',
          })
        }

        const options = deps.getOptions()
        const subId = optionalNonEmptyString(body.subscriptionId) ?? 'sub'
        const savedSub = options.subscriptions.find(s => s.id === subId)
        const tokenRef = optionalNonEmptyString(body.sessionTokenRef)
          ?? savedSub?.sessionTokenRef
          ?? `OPENDESIGN_${subId.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase()}_SESSION`

        await deps.setSecret(tokenRef, parsed.sessionToken)

        const apiBase = normalizeBaseUrl(
          optionalNonEmptyString(body.quotaApiBaseUrl)
          ?? parsed.quotaApiBaseUrl
          ?? options.quotaApiBaseUrl,
        )

        const workspaces = await discoverWorkspaces(apiBase, parsed.sessionToken)
        const resolvedWorkspaceId = parsed.workspaceId
          ?? optionalNonEmptyString(body.workspaceId)
          ?? savedSub?.workspaceId
          ?? workspaces[0]?.id

        let quota: QuotaSnapshot | undefined
        if (resolvedWorkspaceId || parsed.quotaUrl) {
          const probeSub: SubscriptionConfigEntry = {
            id: subId,
            name: savedSub?.name ?? subId,
            enabled: true,
            apiKeyRef: savedSub?.apiKeyRef ?? tokenRef,
            weight: savedSub?.weight ?? 100,
            ...(resolvedWorkspaceId ? { workspaceId: resolvedWorkspaceId } : {}),
            sessionTokenRef: tokenRef,
            ...(parsed.quotaUrl ? { quotaUrl: parsed.quotaUrl } : {}),
          }
          quota = await deps.quotaManager.refreshOne(probeSub, {
            ...options,
            quotaApiBaseUrl: apiBase,
          })
        }

        return jsonResponse(200, {
          ok: true,
          sourceFormat: parsed.sourceFormat,
          sessionTokenRef: tokenRef,
          ...(resolvedWorkspaceId ? { workspaceId: resolvedWorkspaceId } : {}),
          ...(parsed.quotaUrl ? { quotaUrl: parsed.quotaUrl } : {}),
          workspaces,
          ...(quota ? { quota } : {}),
        })
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.usage',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: 'Usage store not initialized' })
        const filter = parseUsageQueryFilter(request)
        return jsonResponse(200, await deps.usageStore.queryAsync(filter))
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.usage.session',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: 'Usage store not initialized' })
        const url = new URL(request.url, 'http://localhost')
        const sessionGroup = optionalNonEmptyString(url.searchParams.get('sessionGroup'))
        const sessionId = optionalNonEmptyString(url.searchParams.get('sessionId'))
        const target = sessionGroup ?? sessionId
        if (!target) return jsonResponse(400, { error: 'sessionGroup or sessionId is required' })
        const includeChildrenRaw = url.searchParams.get('includeChildren')
        const includeChildren = includeChildrenRaw === 'true' || includeChildrenRaw === '1'
          ? true
          : includeChildrenRaw === 'false' || includeChildrenRaw === '0'
            ? false
            : undefined
        const filter = parseUsageQueryFilter(request)
        return jsonResponse(200, {
          sessionGroup: target,
          ...(sessionId ? { sessionId } : {}),
          records: await deps.usageStore.getSessionRecordsAsync(target, {
            from: filter.from,
            to: filter.to,
            subscriptionId: filter.subscriptionId,
            model: filter.model,
            status: filter.status,
            search: filter.search,
            ...(sessionId ? { sessionId } : {}),
            ...(includeChildren !== undefined ? { includeChildren } : {}),
          }),
        })
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.usage.export',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: 'Usage store not initialized' })
        const url = new URL(request.url, 'http://localhost')
        const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json'
        const filter = parseUsageQueryFilter(request)
        const content = await deps.usageStore.exportRecordsAsync(format, filter)
        const dateTag = new Date().toISOString().slice(0, 10)
        return new Response(content, {
          status: 200,
          headers: {
            'content-type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8',
            'content-disposition': `attachment; filename="opendesign-usage-${dateTag}.${format}"`,
            'cache-control': 'no-store',
          },
        })
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.usage.clear',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: 'Usage store not initialized' })
        const body = await readJsonBody(request)
        const before = typeof body.before === 'number' && Number.isFinite(body.before) ? body.before : undefined
        const sessionGroup = optionalNonEmptyString(body.sessionGroup)
        const result = await deps.usageStore.clear(
          before !== undefined || sessionGroup ? { before, sessionGroup } : undefined,
        )
        return jsonResponse(200, { ok: true, ...result })
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.usage.sync',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        if (!deps.usageStore) return jsonResponse(503, { error: 'Usage store not initialized' })
        const body = await readJsonBody(request)
        const subId = optionalNonEmptyString(body.subscriptionId)
        const options = deps.getOptions()
        if (subId) {
          const sub = options.subscriptions.find(s => s.id === subId)
          if (!sub) return jsonResponse(404, { error: `Subscription "${subId}" not found` })
          const res = await deps.usageStore.syncSubscriptionBilling(sub, options, deps.resolveSecret)
          return jsonResponse(200, {
            ok: !res.error,
            syncedSubscriptions: 1,
            fetchedEntries: res.fetched,
            matchedRecords: res.matched,
            learnedModels: res.learnedModels,
            errors: res.error ? [res.error] : [],
          })
        }
        const result = await deps.usageStore.syncAllBilling(options, deps.resolveSecret)
        return jsonResponse(200, { ok: true, ...result })
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.config.export',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: wrap(async () => {
        const bundle = await buildConfigExportBundle(deps.getOptions(), deps.resolveSecret)
        const dateTag = new Date().toISOString().slice(0, 10)
        return new Response(JSON.stringify(bundle, null, 2), {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'content-disposition': `attachment; filename="opendesign-config-${dateTag}.json"`,
            'cache-control': 'no-store',
          },
        })
      }),
    }),

    connection.fetch.register({
      path: '/api/opendesign.config.import',
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: wrap(async (request) => {
        const body = await readJsonBody(request)
        let parsed
        try {
          parsed = parseConfigImportBundle(body, deps.getOptions())
        } catch (error) {
          return jsonResponse(400, {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          })
        }

        const credentialEntries = Object.entries(parsed.credentials)
        for (const [ref, value] of credentialEntries) {
          await deps.setSecret(ref, value)
        }
        deps.adapter.invalidateModelCache()
        return jsonResponse(200, {
          ok: true,
          config: parsed.config,
          subscriptionCount: parsed.config.subscriptions.length,
          credentialCount: credentialEntries.length,
        })
      }),
    }),
  ]

  return () => {
    for (const dispose of disposers) void dispose()
  }
}
