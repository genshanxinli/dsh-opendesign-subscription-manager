import { Fragment, useCallback, useEffect, useState, type CSSProperties } from 'react'
import type { OpenDesignLocaleKey } from './locales.ts'

export type SessionOpenTarget =
  | string
  | {
      readonly parentSessionId: string
      readonly childSessionId: string
      readonly mode: 'one-shot' | 'continuable' | 'unknown'
    }

interface UsageRecordView {
  id: string
  timestamp: number
  sessionId?: string
  sessionGroup: string
  isUnassignedSession: boolean
  parentSessionId?: string
  rootSessionId?: string
  sessionOrigin?: string
  delegationDepth?: number
  subagentName?: string
  subagentLabel?: string
  sessionTitle?: string
  workspaceId?: string
  workspaceTitle?: string
  purpose?: string
  subscriptionId: string
  subscriptionName: string
  model: string
  reasoningEffort?: string
  protocol: string
  routingReason: string
  attempt: number
  isFailover: boolean
  status: 'success' | 'error' | 'aborted'
  httpStatus?: number
  error?: string
  durationMs: number
  ttftMs?: number
  usage: {
    inputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    outputTokens: number
    reasoningTokens: number
    totalTokens: number
    cacheHitRatio: number
  }
  cost: {
    total: number
    currency: string
    source: 'reconciled' | 'actual' | 'estimated' | 'unknown'
    walletChargedUsd?: number
    planContributionUsd?: number
    usageType?: string
  }
  quotaAtCall: {
    status: string
    remainingRatio: number
    remainingAmount?: number
    limitAmount?: number
    balanceUsd?: number
    planTier?: string
    windowLabel?: string
  }
}

interface UsageNodeMetricsView {
  firstSeenAt: number
  lastSeenAt: number
  requests: number
  successes: number
  failures: number
  aborts: number
  models: string[]
  subscriptions: string[]
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  reasoningTokens: number
  totalTokens: number
  cacheHitRatio: number
  totalCost: number
  walletChargedUsd: number
  planContributionUsd: number
  currency: string
}

interface SubagentSummaryView extends UsageNodeMetricsView {
  sessionId: string
  sessionGroup: string
  parentSessionId?: string
  rootSessionId?: string
  delegationDepth?: number
  subagentName?: string
  subagentLabel?: string
  subagentMode?: string
  sessionTitle?: string
  canOpen: boolean
}

interface SessionSummaryView extends UsageNodeMetricsView {
  sessionGroup: string
  sessionId?: string
  rootSessionId?: string
  isUnassignedSession: boolean
  purpose?: string
  sessionTitle?: string
  workspaceId?: string
  workspaceTitle?: string
  canOpen?: boolean
  own?: UsageNodeMetricsView
  children?: SubagentSummaryView[]
}

interface SubscriptionSummaryView {
  subscriptionId: string
  subscriptionName: string
  requests: number
  successes: number
  failures: number
  aborts: number
  models: string[]
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  reasoningTokens: number
  totalTokens: number
  cacheHitRatio: number
  totalCost: number
  walletChargedUsd: number
  planContributionUsd: number
  currency: string
}

interface ModelSummaryView {
  model: string
  requests: number
  successes: number
  failures: number
  aborts: number
  subscriptions: string[]
  inputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  outputTokens: number
  reasoningTokens: number
  totalTokens: number
  cacheHitRatio: number
  totalCost: number
  walletChargedUsd: number
  planContributionUsd: number
  currency: string
}

interface UsageOverviewView {
  totalRecordsInStore: number
  filteredCount: number
  totals: {
    requests: number
    successes: number
    failures: number
    aborts: number
    inputTokens: number
    cacheReadTokens: number
    cacheWriteTokens: number
    outputTokens: number
    reasoningTokens: number
    totalTokens: number
    cacheHitRatio: number
    totalCost: number
    walletChargedUsd: number
    planContributionUsd: number
    reconciledCost: number
    actualCost: number
    estimatedCost: number
    currency: string
    sessionCount: number
  }
  bySession: SessionSummaryView[]
  bySubscription: SubscriptionSummaryView[]
  byModel: ModelSummaryView[]
}

export interface OpenDesignUsageTabProps {
  readonly t: (key: OpenDesignLocaleKey, params?: Record<string, unknown>) => string
  readonly subscriptions: ReadonlyArray<{ id: string; name: string }>
  readonly models: ReadonlyArray<{ id: string; name: string }>
  readonly onOpenSession?: (target: SessionOpenTarget) => void
}

const cardStyle: CSSProperties = {
  border: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.25))',
  borderRadius: '10px',
  padding: '12px 14px',
  background: 'var(--dsw-color-bg-secondary, rgba(128, 128, 128, 0.05))',
}

const inputStyle: CSSProperties = {
  padding: '5px 8px',
  borderRadius: '6px',
  border: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))',
  background: 'var(--dsw-color-bg-primary, transparent)',
  color: 'inherit',
  fontSize: '12px',
}

const btnStyle: CSSProperties = {
  padding: '5px 10px',
  borderRadius: '6px',
  border: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))',
  background: 'var(--dsw-color-bg-tertiary, rgba(128, 128, 128, 0.12))',
  color: 'inherit',
  cursor: 'pointer',
  fontSize: '12px',
  fontWeight: 500,
}

const thStyle: CSSProperties = {
  textAlign: 'left',
  padding: '8px 8px',
  fontSize: '11px',
  opacity: 0.72,
  borderBottom: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.25))',
  whiteSpace: 'nowrap',
}

const tdStyle: CSSProperties = {
  padding: '8px 8px',
  fontSize: '12px',
  borderBottom: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.12))',
  verticalAlign: 'top',
}

function fmtNum(n: number): string {
  return n.toLocaleString()
}

function fmtUsd(n: number): string {
  if (n === 0) return '$0.00'
  if (n < 0.01) return `$${n.toFixed(4)}`
  return `$${n.toFixed(2)}`
}

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })
}

function fmtPct(ratio: number): string {
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`
}

/**
 * A call whose price is unknown has no amount to show. Rendering `$0.00` there
 * read as "this call was free", which is precisely how the usage tab ended up
 * claiming 4.4M input tokens cost nothing.
 */
function fmtCostAmount(cost: { total: number; source: string }): string {
  if (cost.source === 'unknown') return '—'
  return fmtUsd(cost.total)
}

/**
 * Quota is only meaningful for a measured snapshot. `unconfigured` has no
 * remote reading at all, and `error`/`auth_error` mean the last poll failed, so
 * printing a percentage there invented the `100% error` row.
 */
function fmtQuotaRatio(snap: { status: string; remainingRatio: number }): string | undefined {
  if (snap.status !== 'ok') return undefined
  return fmtPct(snap.remainingRatio)
}

function shortSessionId(id?: string): string {
  if (!id) return ''
  if (id.length <= 22) return id
  return `${id.slice(0, 14)}…${id.slice(-6)}`
}

const badgeStyle: CSSProperties = {
  display: 'inline-block',
  padding: '1px 6px',
  borderRadius: '4px',
  fontSize: '10px',
  fontWeight: 500,
  border: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.3))',
  background: 'var(--dsw-color-bg-tertiary, rgba(128, 128, 128, 0.1))',
  whiteSpace: 'nowrap',
}

const jumpBtnStyle: CSSProperties = {
  padding: '1px 7px',
  borderRadius: '4px',
  border: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))',
  background: 'transparent',
  color: 'inherit',
  cursor: 'pointer',
  fontSize: '10px',
  fontWeight: 500,
  whiteSpace: 'nowrap',
}

function buildFilterParams(args: {
  range: '24h' | '7d' | '30d' | 'all'
  subscriptionId: string
  model: string
  status: string
  search: string
  includeUnassigned: boolean
}): URLSearchParams {
  const sp = new URLSearchParams()
  const now = Date.now()
  if (args.range === '24h') sp.set('from', String(now - 86_400_000))
  else if (args.range === '7d') sp.set('from', String(now - 7 * 86_400_000))
  else if (args.range === '30d') sp.set('from', String(now - 30 * 86_400_000))
  if (args.subscriptionId) sp.set('subscriptionId', args.subscriptionId)
  if (args.model) sp.set('model', args.model)
  if (args.status) sp.set('status', args.status)
  if (args.search.trim()) sp.set('search', args.search.trim())
  if (!args.includeUnassigned) sp.set('includeUnassigned', 'false')
  return sp
}

export function OpenDesignUsageTab(props: OpenDesignUsageTabProps) {
  const { t, subscriptions, models, onOpenSession } = props

  const [range, setRange] = useState<'24h' | '7d' | '30d' | 'all'>('7d')
  const [subscriptionId, setSubscriptionId] = useState('')
  const [model, setModel] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')
  const [includeUnassigned, setIncludeUnassigned] = useState(true)
  const [subView, setSubView] = useState<'session' | 'subscription' | 'model'>('session')

  const [overview, setOverview] = useState<UsageOverviewView | null>(null)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [confirmClear, setConfirmClear] = useState(false)

  const [expandedSession, setExpandedSession] = useState<string | null>(null)
  const [expandedNode, setExpandedNode] = useState<string | null>(null)
  const [sessionRecords, setSessionRecords] = useState<Record<string, UsageRecordView[]>>({})
  const [loadingSession, setLoadingSession] = useState<string | null>(null)

  const loadUsage = useCallback(async () => {
    setLoading(true)
    try {
      const sp = buildFilterParams({
        range,
        subscriptionId,
        model,
        status: statusFilter,
        search,
        includeUnassigned,
      })
      const res = await fetch(`api/opendesign.usage?${sp.toString()}`, { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json() as UsageOverviewView
        setOverview(data)
        setSessionRecords({})
      }
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false)
    }
  }, [range, subscriptionId, model, statusFilter, search, includeUnassigned])

  useEffect(() => {
    void loadUsage()
  }, [loadUsage])

  const handleSyncBilling = async () => {
    setSyncing(true)
    setNotice(null)
    try {
      const res = await fetch('api/opendesign.usage.sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      const data = await res.json().catch(() => ({})) as {
        syncedSubscriptions?: number
        fetchedEntries?: number
        matchedRecords?: number
        learnedModels?: number
        errors?: string[]
        error?: string
      }
      if (!res.ok) {
        setNotice({ kind: 'err', text: data.error ?? `HTTP ${res.status}` })
      } else {
        const errSuffix = data.errors && data.errors.length > 0 ? ` (${data.errors.join('; ')})` : ''
        setNotice({
          kind: data.errors?.length ? 'err' : 'ok',
          text: `${t('usageSyncDone')}: ${data.fetchedEntries ?? 0} entries, ${data.matchedRecords ?? 0} matched, ${data.learnedModels ?? 0} models priced${errSuffix}`,
        })
        await loadUsage()
        setSessionRecords({})
      }
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setSyncing(false)
    }
  }

  const handleClear = async () => {
    if (!confirmClear) {
      setConfirmClear(true)
      setTimeout(() => setConfirmClear(false), 4000)
      return
    }
    setConfirmClear(false)
    const res = await fetch('api/opendesign.usage.clear', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    if (res.ok) {
      setExpandedSession(null)
      setExpandedNode(null)
      setSessionRecords({})
      await loadUsage()
    }
  }

  const fetchNodeRecords = async (cacheKey: string, query: { sessionGroup?: string; sessionId?: string; includeChildren?: boolean }) => {
    if (sessionRecords[cacheKey]) return
    setLoadingSession(cacheKey)
    try {
      const sp = buildFilterParams({
        range,
        subscriptionId,
        model,
        status: statusFilter,
        search,
        includeUnassigned: true,
      })
      if (query.sessionGroup) sp.set('sessionGroup', query.sessionGroup)
      if (query.sessionId) sp.set('sessionId', query.sessionId)
      if (query.includeChildren !== undefined) sp.set('includeChildren', String(query.includeChildren))
      const res = await fetch(`api/opendesign.usage.session?${sp.toString()}`, { cache: 'no-store' })
      if (res.ok) {
        const data = await res.json() as { records?: UsageRecordView[] }
        setSessionRecords(prev => ({ ...prev, [cacheKey]: data.records ?? [] }))
      }
    } finally {
      setLoadingSession(null)
    }
  }

  const toggleSession = async (s: SessionSummaryView) => {
    if (expandedSession === s.sessionGroup) {
      setExpandedSession(null)
      setExpandedNode(null)
      return
    }
    setExpandedSession(s.sessionGroup)
    setExpandedNode(null)
    const hasChildren = (s.children?.length ?? 0) > 0
    if (hasChildren) return
    const cacheKey = `group:${s.sessionGroup}`
    await fetchNodeRecords(cacheKey, {
      sessionGroup: s.sessionGroup,
      includeChildren: false,
    })
  }

  const toggleChildNode = async (cacheKey: string, query: { sessionGroup?: string; sessionId?: string }) => {
    if (expandedNode === cacheKey) {
      setExpandedNode(null)
      return
    }
    setExpandedNode(cacheKey)
    await fetchNodeRecords(cacheKey, query)
  }

  const triggerExport = (format: 'json' | 'csv') => {
    const sp = buildFilterParams({
      range,
      subscriptionId,
      model,
      status: statusFilter,
      search,
      includeUnassigned,
    })
    sp.set('format', format)
    const a = document.createElement('a')
    a.href = `api/opendesign.usage.export?${sp.toString()}`
    a.download = `opendesign-usage.${format}`
    a.click()
  }

  const totals = overview?.totals
  const successRate = totals && totals.requests > 0 ? totals.successes / totals.requests : 0

  const costBadgeLabel = (source: UsageRecordView['cost']['source']): string => {
    if (source === 'reconciled') return t('usageReconciledLabel')
    if (source === 'actual') return t('usageActualLabel')
    if (source === 'estimated') return t('usageEstimatedLabel')
    return t('usageUnknownCostHint')
  }

  const quotaStatusLabel = (status: string): string => {
    if (status === 'ok') return t('usageQuotaStatusOk')
    if (status === 'error') return t('usageQuotaStatusError')
    if (status === 'auth_error') return t('usageQuotaStatusAuthError')
    if (status === 'unconfigured') return t('usageQuotaStatusUnconfigured')
    return t('usageQuotaUnavailable')
  }

  const renderCallDetailsTable = (cacheKey: string) => {
    if (loadingSession === cacheKey) {
      return <div style={{ fontSize: '12px', opacity: 0.7 }}>Loading…</div>
    }
    const calls = sessionRecords[cacheKey]
    if (!calls || calls.length === 0) {
      return <div style={{ fontSize: '12px', opacity: 0.7 }}>{t('usageEmpty')}</div>
    }
    return (
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr>
            <th style={thStyle}>{t('usageCallTime')}</th>
            <th style={thStyle}>{t('usageCallModel')}</th>
            <th style={thStyle}>{t('usageCallSub')}</th>
            <th style={thStyle}>{t('usageCallStatus')}</th>
            <th style={thStyle}>{t('usageCallTokens')}</th>
            <th style={thStyle}>{t('usageCallCost')}</th>
            <th style={thStyle}>{t('usageCallQuota')}</th>
          </tr>
        </thead>
        <tbody>
          {calls.map((c) => (
            <tr key={c.id}>
              <td style={tdStyle}>{fmtTime(c.timestamp)}</td>
              <td style={tdStyle}>
                <div>{c.model}</div>
                <div style={{ fontSize: '10px', opacity: 0.7 }}>
                  {c.reasoningEffort ?? 'default'} · {c.protocol}
                </div>
              </td>
              <td style={tdStyle}>
                <div>{c.subscriptionName}</div>
                <div style={{ fontSize: '10px', opacity: 0.7 }}>
                  {c.routingReason}{c.isFailover ? ` · ${t('usageFailoverBadge')} #${c.attempt}` : ''}
                </div>
              </td>
              <td style={tdStyle}>
                <div style={{ color: c.status === 'success' ? '#22c55e' : '#ef4444' }}>
                  {c.status}{c.httpStatus ? ` (${c.httpStatus})` : ''}
                </div>
                <div style={{ fontSize: '10px', opacity: 0.7 }}>
                  {c.durationMs}ms{c.ttftMs !== undefined ? ` / TTFT ${c.ttftMs}ms` : ''}
                </div>
                {c.error && (
                  <div style={{ fontSize: '10px', color: '#ef4444', maxWidth: '220px', wordBreak: 'break-word' }}>
                    {c.error}
                  </div>
                )}
              </td>
              <td style={tdStyle}>
                <div>in {fmtNum(c.usage.inputTokens)} · read {fmtNum(c.usage.cacheReadTokens)}</div>
                <div style={{ fontSize: '10px', opacity: 0.75 }}>
                  write {fmtNum(c.usage.cacheWriteTokens)} · out {fmtNum(c.usage.outputTokens)}
                  {c.usage.reasoningTokens > 0 ? ` · reason ${fmtNum(c.usage.reasoningTokens)}` : ''}
                </div>
              </td>
              <td style={tdStyle}>
                <div>{fmtCostAmount(c.cost)} <span style={{ fontSize: '10px', opacity: 0.7 }}>({costBadgeLabel(c.cost.source)})</span></div>
                {c.cost.planContributionUsd !== undefined && (
                  <div style={{ fontSize: '10px', opacity: 0.75 }}>
                    {c.cost.usageType ?? 'plan'}: {fmtUsd(c.cost.planContributionUsd)}
                  </div>
                )}
              </td>
              <td style={tdStyle}>
                <div>
                  {fmtQuotaRatio(c.quotaAtCall) ?? <span style={{ opacity: 0.7 }}>{quotaStatusLabel(c.quotaAtCall.status)}</span>}
                  {fmtQuotaRatio(c.quotaAtCall) && c.quotaAtCall.windowLabel ? ` (${c.quotaAtCall.windowLabel})` : ''}
                </div>
                <div style={{ fontSize: '10px', opacity: 0.7 }}>
                  {c.quotaAtCall.planTier ? `${c.quotaAtCall.planTier} · ` : ''}
                  {c.quotaAtCall.balanceUsd !== undefined ? fmtUsd(c.quotaAtCall.balanceUsd) : quotaStatusLabel(c.quotaAtCall.status)}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    )
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
      {/* KPI Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '10px' }}>
        <div style={cardStyle}>
          <div style={{ fontSize: '11px', opacity: 0.72 }}>{t('usageTotalCost')}</div>
          <div style={{ fontSize: '18px', fontWeight: 700, marginTop: '4px' }}>
            {fmtUsd(totals?.totalCost ?? 0)}
          </div>
          <div style={{ fontSize: '11px', opacity: 0.75, marginTop: '4px' }}>
            {t('usageWalletDebit')}: {fmtUsd(totals?.walletChargedUsd ?? 0)} · {t('usagePlanDeducted')}: {fmtUsd(totals?.planContributionUsd ?? 0)}
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ fontSize: '11px', opacity: 0.72 }}>{t('usageRequestsLabel')}</div>
          <div style={{ fontSize: '18px', fontWeight: 700, marginTop: '4px' }}>
            {fmtNum(totals?.requests ?? 0)} <span style={{ fontSize: '12px', fontWeight: 500, opacity: 0.8 }}>({fmtPct(successRate)})</span>
          </div>
          <div style={{ fontSize: '11px', opacity: 0.75, marginTop: '4px' }}>
            {totals?.sessionCount ?? 0} sessions · {totals?.failures ?? 0} err / {totals?.aborts ?? 0} abort
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ fontSize: '11px', opacity: 0.72 }}>{t('usageTokensLabel')}</div>
          <div style={{ fontSize: '18px', fontWeight: 700, marginTop: '4px' }}>
            {fmtNum(totals?.totalTokens ?? 0)}
          </div>
          <div style={{ fontSize: '11px', opacity: 0.75, marginTop: '4px' }}>
            {t('usageUncachedInput')}: {fmtNum(totals?.inputTokens ?? 0)} · {t('usageCacheRead')}: {fmtNum(totals?.cacheReadTokens ?? 0)} · {t('usageOutput')}: {fmtNum(totals?.outputTokens ?? 0)}
          </div>
        </div>

        <div style={cardStyle}>
          <div style={{ fontSize: '11px', opacity: 0.72 }}>{t('cacheHitRate')}</div>
          <div style={{ fontSize: '18px', fontWeight: 700, marginTop: '4px' }}>
            {fmtPct(totals?.cacheHitRatio ?? 0)}
          </div>
          <div style={{ fontSize: '11px', opacity: 0.75, marginTop: '4px' }}>
            {t('usageCacheWrite')}: {fmtNum(totals?.cacheWriteTokens ?? 0)} · {t('usageReasoning')}: {fmtNum(totals?.reasoningTokens ?? 0)}
          </div>
        </div>
      </div>

      {notice && (
        <div
          style={{
            padding: '8px 12px',
            borderRadius: '6px',
            fontSize: '12px',
            background: notice.kind === 'ok' ? 'rgba(34, 197, 94, 0.14)' : 'rgba(239, 68, 68, 0.14)',
            border: `1px solid ${notice.kind === 'ok' ? 'rgba(34, 197, 94, 0.4)' : 'rgba(239, 68, 68, 0.4)'}`,
          }}
        >
          {notice.text}
        </div>
      )}

      {/* Filter & Action Toolbar */}
      <div style={{ ...cardStyle, display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
          <select style={inputStyle} value={range} onChange={e => setRange(e.target.value as typeof range)}>
            <option value="24h">{t('usageRange24h')}</option>
            <option value="7d">{t('usageRange7d')}</option>
            <option value="30d">{t('usageRange30d')}</option>
            <option value="all">{t('usageRangeAll')}</option>
          </select>

          <select style={inputStyle} value={subscriptionId} onChange={e => setSubscriptionId(e.target.value)}>
            <option value="">{t('usageAllSubscriptions')}</option>
            {subscriptions.map(s => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>

          <select style={inputStyle} value={model} onChange={e => setModel(e.target.value)}>
            <option value="">{t('usageAllModels')}</option>
            {models.map(m => (
              <option key={m.id} value={m.id}>{m.id}</option>
            ))}
          </select>

          <select style={inputStyle} value={statusFilter} onChange={e => setStatusFilter(e.target.value)}>
            <option value="">{t('usageAllStatuses')}</option>
            <option value="success">{t('usageStatusSuccess')}</option>
            <option value="error">{t('usageStatusError')}</option>
            <option value="aborted">{t('usageStatusAborted')}</option>
          </select>

          <input
            style={{ ...inputStyle, minWidth: '180px', flex: '1 1 180px' }}
            placeholder={t('usageSearchPlaceholder')}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={includeUnassigned}
              onChange={e => setIncludeUnassigned(e.target.checked)}
            />
            {t('usageIncludeUnassigned')}
          </label>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            <button type="button" style={btnStyle} onClick={() => void loadUsage()} disabled={loading}>
              {t('usageRefresh')}
            </button>
            <button type="button" style={btnStyle} onClick={() => void handleSyncBilling()} disabled={syncing}>
              {syncing ? t('usageSyncing') : t('usageSyncBilling')}
            </button>
            <button type="button" style={btnStyle} onClick={() => triggerExport('json')}>
              {t('usageExportJson')}
            </button>
            <button type="button" style={btnStyle} onClick={() => triggerExport('csv')}>
              {t('usageExportCsv')}
            </button>
            <button
              type="button"
              style={{
                ...btnStyle,
                color: confirmClear ? '#ef4444' : 'inherit',
                borderColor: confirmClear ? 'rgba(239, 68, 68, 0.5)' : undefined,
              }}
              onClick={() => void handleClear()}
            >
              {confirmClear ? t('usageClearConfirm') : t('usageClear')}
            </button>
          </div>
        </div>
      </div>

      {/* Sub-view switcher */}
      <div style={{ display: 'flex', gap: '6px' }}>
        {(['session', 'subscription', 'model'] as const).map((viewKey) => {
          const active = subView === viewKey
          const label = viewKey === 'session'
            ? t('usageViewSession')
            : viewKey === 'subscription'
              ? t('usageViewSubscription')
              : t('usageViewModel')
          return (
            <button
              key={viewKey}
              type="button"
              onClick={() => setSubView(viewKey)}
              style={{
                ...btnStyle,
                background: active ? 'var(--dsw-color-accent, #2563eb)' : btnStyle.background,
                color: active ? '#ffffff' : 'inherit',
                border: active ? 'none' : btnStyle.border,
              }}
            >
              {label}
            </button>
          )
        })}
      </div>

      {/* Tables */}
      <div style={{ ...cardStyle, overflowX: 'auto', padding: '8px 12px' }}>
        {subView === 'session' && (
          overview && overview.bySession.length > 0 ? (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={thStyle}>{t('usageSessionCol')}</th>
                  <th style={thStyle}>{t('usageModelsCol')}</th>
                  <th style={thStyle}>{t('usageSubsCol')}</th>
                  <th style={thStyle}>{t('requestsCount')}</th>
                  <th style={thStyle}>{t('usageTokensCol')}</th>
                  <th style={thStyle}>{t('cacheHitRate')}</th>
                  <th style={thStyle}>{t('usageCostCol')}</th>
                  <th style={thStyle}>{t('usageLastSeenCol')}</th>
                </tr>
              </thead>
              <tbody>
                {overview.bySession.map((s) => {
                  const isExpanded = expandedSession === s.sessionGroup
                  const children = s.children ?? []
                  const hasChildren = children.length > 0
                  const ownMetrics = s.own ?? s
                  const mainTitle = s.sessionTitle || s.sessionId || s.sessionGroup
                  const mainSessionId = s.sessionId ?? s.rootSessionId
                  const canJumpMain = Boolean(onOpenSession && !s.isUnassignedSession && mainSessionId)
                  const mainJumpDisabled = s.canOpen === false
                  const singleCacheKey = `group:${s.sessionGroup}`
                  const ownCacheKey = `own:${s.sessionGroup}`

                  return (
                    <Fragment key={s.sessionGroup}>
                      <tr
                        onClick={() => void toggleSession(s)}
                        style={{ cursor: 'pointer', background: isExpanded ? 'rgba(128, 128, 128, 0.08)' : undefined }}
                      >
                        <td style={tdStyle}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                            <span style={{ fontWeight: 600 }}>
                              {isExpanded ? '▾ ' : '▸ '}
                            </span>
                            {s.workspaceTitle && (
                              <span style={badgeStyle} title={s.workspaceId ?? s.workspaceTitle}>
                                {s.workspaceTitle}
                              </span>
                            )}
                            <span style={{ fontWeight: 600 }}>
                              {mainTitle}
                            </span>
                            {hasChildren && (
                              <span
                                style={{
                                  ...badgeStyle,
                                  background: 'rgba(37, 99, 235, 0.14)',
                                  borderColor: 'rgba(37, 99, 235, 0.35)',
                                }}
                              >
                                {t('usageSubagentsBadge', { count: children.length })}
                              </span>
                            )}
                            {canJumpMain && mainSessionId && (
                              <button
                                type="button"
                                disabled={mainJumpDisabled}
                                title={mainJumpDisabled ? t('usageSessionUnavailable') : t('usageOpenSession')}
                                style={{
                                  ...jumpBtnStyle,
                                  opacity: mainJumpDisabled ? 0.45 : 0.85,
                                  cursor: mainJumpDisabled ? 'not-allowed' : 'pointer',
                                }}
                                onClick={(e) => {
                                  e.stopPropagation()
                                  if (!mainJumpDisabled) onOpenSession?.(mainSessionId)
                                }}
                              >
                                {t('usageOpenSession')} ↗
                              </button>
                            )}
                          </div>
                          <div style={{ marginTop: '2px', fontSize: '10px', opacity: 0.65 }}>
                            {s.isUnassignedSession ? (
                              <span>{t('usageUnassignedBadge')}</span>
                            ) : s.sessionId ? (
                              <span style={{ fontFamily: 'monospace' }} title={s.sessionId}>
                                {shortSessionId(s.sessionId)}
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td style={tdStyle}>{s.models.join(', ')}</td>
                        <td style={tdStyle}>{s.subscriptions.join(', ')}</td>
                        <td style={tdStyle}>{s.requests} / {s.failures}</td>
                        <td style={tdStyle}>
                          {fmtNum(s.inputTokens)} / {fmtNum(s.cacheReadTokens)} / {fmtNum(s.outputTokens)}
                        </td>
                        <td style={tdStyle}>{fmtPct(s.cacheHitRatio)}</td>
                        <td style={tdStyle}>
                          <div>{fmtUsd(s.totalCost)}</div>
                          {s.planContributionUsd > 0 && (
                            <div style={{ fontSize: '10px', opacity: 0.75 }}>
                              Plan: {fmtUsd(s.planContributionUsd)}
                            </div>
                          )}
                        </td>
                        <td style={tdStyle}>{fmtTime(s.lastSeenAt)}</td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan={8} style={{ padding: '8px 12px', background: 'rgba(128, 128, 128, 0.04)' }}>
                            {!hasChildren ? (
                              renderCallDetailsTable(singleCacheKey)
                            ) : (
                              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                <thead>
                                  <tr>
                                    <th style={thStyle}>{t('usageSessionCol')}</th>
                                    <th style={thStyle}>{t('usageModelsCol')}</th>
                                    <th style={thStyle}>{t('usageSubsCol')}</th>
                                    <th style={thStyle}>{t('requestsCount')}</th>
                                    <th style={thStyle}>{t('usageTokensCol')}</th>
                                    <th style={thStyle}>{t('cacheHitRate')}</th>
                                    <th style={thStyle}>{t('usageCostCol')}</th>
                                    <th style={thStyle}>{t('usageLastSeenCol')}</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {/* Main conversation own calls */}
                                  <Fragment>
                                    <tr
                                      onClick={() => {
                                        if (ownMetrics.requests > 0) {
                                          void toggleChildNode(ownCacheKey, {
                                            ...(mainSessionId ? { sessionId: mainSessionId } : { sessionGroup: s.sessionGroup }),
                                          })
                                        }
                                      }}
                                      style={{
                                        cursor: ownMetrics.requests > 0 ? 'pointer' : 'default',
                                        background: expandedNode === ownCacheKey ? 'rgba(128, 128, 128, 0.08)' : undefined,
                                        opacity: ownMetrics.requests > 0 ? 1 : 0.6,
                                      }}
                                    >
                                      <td style={tdStyle}>
                                        <div style={{ fontWeight: 500 }}>
                                          {ownMetrics.requests > 0 ? (expandedNode === ownCacheKey ? '▾ ' : '▸ ') : '· '}
                                          {t('usageMainConversation')}
                                        </div>
                                      </td>
                                      <td style={tdStyle}>{ownMetrics.models.join(', ') || '-'}</td>
                                      <td style={tdStyle}>{ownMetrics.subscriptions.join(', ') || '-'}</td>
                                      <td style={tdStyle}>{ownMetrics.requests} / {ownMetrics.failures}</td>
                                      <td style={tdStyle}>
                                        {fmtNum(ownMetrics.inputTokens)} / {fmtNum(ownMetrics.cacheReadTokens)} / {fmtNum(ownMetrics.outputTokens)}
                                      </td>
                                      <td style={tdStyle}>{fmtPct(ownMetrics.cacheHitRatio)}</td>
                                      <td style={tdStyle}>
                                        <div>{fmtUsd(ownMetrics.totalCost)}</div>
                                        {ownMetrics.planContributionUsd > 0 && (
                                          <div style={{ fontSize: '10px', opacity: 0.75 }}>
                                            Plan: {fmtUsd(ownMetrics.planContributionUsd)}
                                          </div>
                                        )}
                                      </td>
                                      <td style={tdStyle}>
                                        {ownMetrics.lastSeenAt > 0 ? fmtTime(ownMetrics.lastSeenAt) : '-'}
                                      </td>
                                    </tr>
                                    {expandedNode === ownCacheKey && (
                                      <tr>
                                        <td colSpan={8} style={{ padding: '8px 16px', background: 'rgba(128, 128, 128, 0.05)' }}>
                                          {renderCallDetailsTable(ownCacheKey)}
                                        </td>
                                      </tr>
                                    )}
                                  </Fragment>

                                  {/* Child subagent rows */}
                                  {children.map((child) => {
                                    const childKey = `child:${child.sessionId}`
                                    const childExpanded = expandedNode === childKey
                                    const childLabel = child.subagentLabel || child.sessionTitle || shortSessionId(child.sessionId)
                                    const depth = child.delegationDepth ?? 1
                                    const canJumpChild = Boolean(onOpenSession)
                                    const childJumpDisabled = !child.canOpen
                                    const childTarget: SessionOpenTarget = child.parentSessionId
                                      ? {
                                          parentSessionId: child.parentSessionId,
                                          childSessionId: child.sessionId,
                                          mode:
                                            child.subagentMode === 'one-shot' || child.subagentMode === 'continuable'
                                              ? child.subagentMode
                                              : 'unknown',
                                        }
                                      : child.sessionId

                                    return (
                                      <Fragment key={child.sessionId}>
                                        <tr
                                          onClick={() => void toggleChildNode(childKey, { sessionId: child.sessionId })}
                                          style={{
                                            cursor: 'pointer',
                                            background: childExpanded ? 'rgba(128, 128, 128, 0.08)' : undefined,
                                          }}
                                        >
                                          <td style={{ ...tdStyle, paddingLeft: `${8 + Math.max(0, depth - 1) * 14}px` }}>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px' }}>
                                              <span>{childExpanded ? '▾ ' : '▸ '}</span>
                                              {depth > 1 && (
                                                <span style={{ fontSize: '10px', opacity: 0.6 }}>↳{depth}</span>
                                              )}
                                              <span style={badgeStyle}>
                                                {child.subagentName || t('usageSubagentFallback')}
                                              </span>
                                              <span style={{ fontWeight: 500 }}>{childLabel}</span>
                                              {canJumpChild && (
                                                <button
                                                  type="button"
                                                  disabled={childJumpDisabled}
                                                  title={childJumpDisabled ? t('usageSessionUnavailable') : t('usageOpenSession')}
                                                  style={{
                                                    ...jumpBtnStyle,
                                                    opacity: childJumpDisabled ? 0.45 : 0.85,
                                                    cursor: childJumpDisabled ? 'not-allowed' : 'pointer',
                                                  }}
                                                  onClick={(e) => {
                                                    e.stopPropagation()
                                                    if (!childJumpDisabled) onOpenSession?.(childTarget)
                                                  }}
                                                >
                                                  {t('usageOpenSession')} ↗
                                                </button>
                                              )}
                                            </div>
                                            <div style={{ marginTop: '2px', fontSize: '10px', opacity: 0.6, fontFamily: 'monospace' }} title={child.sessionId}>
                                              {shortSessionId(child.sessionId)}
                                            </div>
                                          </td>
                                          <td style={tdStyle}>{child.models.join(', ')}</td>
                                          <td style={tdStyle}>{child.subscriptions.join(', ')}</td>
                                          <td style={tdStyle}>{child.requests} / {child.failures}</td>
                                          <td style={tdStyle}>
                                            {fmtNum(child.inputTokens)} / {fmtNum(child.cacheReadTokens)} / {fmtNum(child.outputTokens)}
                                          </td>
                                          <td style={tdStyle}>{fmtPct(child.cacheHitRatio)}</td>
                                          <td style={tdStyle}>
                                            <div>{fmtUsd(child.totalCost)}</div>
                                            {child.planContributionUsd > 0 && (
                                              <div style={{ fontSize: '10px', opacity: 0.75 }}>
                                                Plan: {fmtUsd(child.planContributionUsd)}
                                              </div>
                                            )}
                                          </td>
                                          <td style={tdStyle}>{fmtTime(child.lastSeenAt)}</td>
                                        </tr>
                                        {childExpanded && (
                                          <tr>
                                            <td colSpan={8} style={{ padding: '8px 16px', background: 'rgba(128, 128, 128, 0.05)' }}>
                                              {renderCallDetailsTable(childKey)}
                                            </td>
                                          </tr>
                                        )}
                                      </Fragment>
                                    )
                                  })}
                                </tbody>
                              </table>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          ) : (
            <div style={{ fontSize: '12px', opacity: 0.7, padding: '8px' }}>{t('usageEmpty')}</div>
          )
        )}

        {subView === 'subscription' && (
          overview && overview.bySubscription.length > 0 ? (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={thStyle}>{t('usageSubsCol')}</th>
                  <th style={thStyle}>{t('usageModelsCol')}</th>
                  <th style={thStyle}>{t('requestsCount')}</th>
                  <th style={thStyle}>{t('usageTokensCol')}</th>
                  <th style={thStyle}>{t('cacheHitRate')}</th>
                  <th style={thStyle}>{t('usageCostCol')}</th>
                </tr>
              </thead>
              <tbody>
                {overview.bySubscription.map(s => (
                  <tr key={s.subscriptionId}>
                    <td style={tdStyle}><strong>{s.subscriptionName}</strong></td>
                    <td style={tdStyle}>{s.models.join(', ')}</td>
                    <td style={tdStyle}>{s.requests} / {s.failures}</td>
                    <td style={tdStyle}>{fmtNum(s.inputTokens)} / {fmtNum(s.cacheReadTokens)} / {fmtNum(s.outputTokens)}</td>
                    <td style={tdStyle}>{fmtPct(s.cacheHitRatio)}</td>
                    <td style={tdStyle}>
                      {fmtUsd(s.totalCost)}
                      {s.planContributionUsd > 0 ? ` (Plan: ${fmtUsd(s.planContributionUsd)})` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div style={{ fontSize: '12px', opacity: 0.7, padding: '8px' }}>{t('usageEmpty')}</div>
          )
        )}

        {subView === 'model' && (
          overview && overview.byModel.length > 0 ? (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr>
                  <th style={thStyle}>{t('usageModelsCol')}</th>
                  <th style={thStyle}>{t('usageSubsCol')}</th>
                  <th style={thStyle}>{t('requestsCount')}</th>
                  <th style={thStyle}>{t('usageTokensCol')}</th>
                  <th style={thStyle}>{t('cacheHitRate')}</th>
                  <th style={thStyle}>{t('usageCostCol')}</th>
                </tr>
              </thead>
              <tbody>
                {overview.byModel.map(m => (
                  <tr key={m.model}>
                    <td style={tdStyle}><strong>{m.model}</strong></td>
                    <td style={tdStyle}>{m.subscriptions.join(', ')}</td>
                    <td style={tdStyle}>{m.requests} / {m.failures}</td>
                    <td style={tdStyle}>{fmtNum(m.inputTokens)} / {fmtNum(m.cacheReadTokens)} / {fmtNum(m.outputTokens)}</td>
                    <td style={tdStyle}>{fmtPct(m.cacheHitRatio)}</td>
                    <td style={tdStyle}>
                      {fmtUsd(m.totalCost)}
                      {m.planContributionUsd > 0 ? ` (Plan: ${fmtUsd(m.planContributionUsd)})` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div style={{ fontSize: '12px', opacity: 0.7, padding: '8px' }}>{t('usageEmpty')}</div>
          )
        )}
      </div>
    </div>
  )
}
