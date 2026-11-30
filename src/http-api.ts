import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import { attributionHeaders, type LlmModelInfo } from '@deepseek-ai/dsh-llm'
import type { PluginOptions, SubscriptionConfigEntry } from './config.ts'
import { resolveSubscriptionBaseUrl } from './config.ts'
import type { QuotaManager, QuotaSnapshot } from './quota.ts'
import type { SubscriptionRouter } from './router.ts'
import type { OpenDesignLlmAdapter } from './adapter.ts'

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
}

export interface HttpApiDeps {
  ctx: Context
  getOptions: () => PluginOptions
  quotaManager: QuotaManager
  router: SubscriptionRouter
  adapter: OpenDesignLlmAdapter
  describeSecret: (ref: string) => Promise<{ configured: boolean; preview?: string }>
  resolveSecret: (ref: string) => Promise<string | undefined>
  setSecret: (ref: string, value: string) => Promise<void>
  unsetSecret: (ref: string) => Promise<void>
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > 1024 * 1024) throw new Error('Request body too large')
    chunks.push(buf)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  const parsed: unknown = JSON.parse(raw)
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('JSON body must be an object')
  }
  return parsed as Record<string, unknown>
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(payload)
}

export async function buildStatusPayload(deps: HttpApiDeps): Promise<OpenDesignStatusPayload> {
  const options = deps.getOptions()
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
  }
}

export function registerHttpApi(deps: HttpApiDeps): () => void {
  const webServer = deps.ctx.get('webServer')
  if (!webServer) return () => {}

  return webServer.register({
    kind: 'prefix',
    path: '/api/opendesign',
    auth: 'required',
    handler: async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://opendesign.local')
      const subpath = url.pathname.replace(/^\/api\/opendesign/, '') || '/'
      try {
        if (req.method === 'GET' && subpath === '/status') {
          sendJson(res, 200, await buildStatusPayload(deps))
          return
        }

        if (req.method === 'POST' && subpath === '/refresh') {
          const body = await readJsonBody(req)
          const subId = typeof body.subscriptionId === 'string' ? body.subscriptionId : undefined
          const options = deps.getOptions()
          if (subId) {
            const sub = options.subscriptions.find(s => s.id === subId)
            if (!sub) {
              sendJson(res, 404, { error: `Subscription "${subId}" not found` })
              return
            }
            deps.router.clearCooldown(sub.id)
            await deps.quotaManager.refreshOne(sub, options)
          } else {
            await deps.quotaManager.refreshAll(options)
          }
          deps.adapter.invalidateModelCache()
          await deps.adapter.refreshModels()
          deps.ctx.emit('llm/models-updated', 'opendesign')
          sendJson(res, 200, await buildStatusPayload(deps))
          return
        }

        if (req.method === 'POST' && subpath === '/clear-cooldown') {
          const body = await readJsonBody(req)
          const subId = typeof body.subscriptionId === 'string' ? body.subscriptionId : undefined
          if (!subId) {
            sendJson(res, 400, { error: 'subscriptionId is required' })
            return
          }
          deps.router.clearCooldown(subId)
          sendJson(res, 200, await buildStatusPayload(deps))
          return
        }

        if (req.method === 'POST' && subpath === '/credentials') {
          const body = await readJsonBody(req)
          const ref = typeof body.ref === 'string' ? body.ref.trim() : ''
          const value = typeof body.value === 'string' ? body.value.trim() : ''
          if (!ref) {
            sendJson(res, 400, { error: 'ref is required' })
            return
          }
          if (!value) {
            await deps.unsetSecret(ref)
          } else {
            await deps.setSecret(ref, value)
          }
          deps.adapter.invalidateModelCache()
          sendJson(res, 200, { ok: true, ref, configured: Boolean(value) })
          return
        }

        if (req.method === 'POST' && subpath === '/test') {
          const body = await readJsonBody(req)
          const subId = typeof body.subscriptionId === 'string' ? body.subscriptionId : ''
          const options = deps.getOptions()
          const sub = options.subscriptions.find(s => s.id === subId)
          if (!sub) {
            sendJson(res, 404, { error: `Subscription "${subId}" not found` })
            return
          }
          const apiKey = await deps.resolveSecret(sub.apiKeyRef)
          if (!apiKey) {
            sendJson(res, 400, { ok: false, error: `API key "${sub.apiKeyRef}" is not configured` })
            return
          }
          const baseUrl = resolveSubscriptionBaseUrl(sub, options)
          const modelsRes = await fetch(`${baseUrl}/models`, {
            headers: {
              ...attributionHeaders(),
              accept: 'application/json',
              authorization: `Bearer ${apiKey}`,
              'x-api-key': apiKey,
            },
          })
          const quotaSnap = await deps.quotaManager.refreshOne(sub, options)
          sendJson(res, 200, {
            ok: modelsRes.ok,
            inferenceStatus: modelsRes.status,
            quota: quotaSnap,
          })
          return
        }

        sendJson(res, 404, { error: 'Not found' })
      } catch (error) {
        sendJson(res, 500, {
          error: error instanceof Error ? error.message : String(error),
        })
      }
    },
  })
}
