import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { OpenDesignLocaleKey } from './locales.ts'
import { OpenDesignUsageTab, type SessionOpenTarget } from './OpenDesignUsageTab.tsx'

export type { SessionOpenTarget }

export type ProtocolKind = 'openai-completions' | 'anthropic-messages' | 'openai-responses'

export interface SubscriptionConfigDraft {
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
}

export interface PluginConfigDraft {
  providerName: string
  defaultBaseUrl: string
  defaultProtocol: ProtocolKind
  quotaApiBaseUrl: string
  cacheTtlMs: number
  cooldownBaseMs: number
  cooldownMaxMs: number
  quotaPollIntervalMs: number
  subagentPriorityDispatch: boolean
  usageTrackingEnabled: boolean
  usageLogDir: string
  usageRetentionDays: number
  usageMaxRecords: number
  subscriptions: SubscriptionConfigDraft[]
}

interface QuotaWindowView {
  label: string
  durationSeconds?: number
  remainingRatio: number
  remainingCredits?: number
  limitCredits?: number
  resetsAt?: number
}

interface QuotaStatusView {
  status: 'ok' | 'unconfigured' | 'auth_error' | 'error'
  remainingRatio: number
  remainingAmount?: number
  limitAmount?: number
  currency?: string
  planTier?: string
  balanceUsd?: number
  windows?: QuotaWindowView[]
  windowLabel?: string
  source: 'remote' | 'headers' | 'none'
  error?: string
}

interface SubscriptionStatusView {
  id: string
  name: string
  enabled: boolean
  weight: number
  effectiveWeight: number
  apiKeyConfigured: boolean
  apiKeyPreview?: string
  sessionTokenConfigured: boolean
  quota: QuotaStatusView
  inCooldown: boolean
  cooldownRemainingMs: number
  pinnedSessions: number
  activeConcurrency: number
  maxConcurrency: number
  stats: {
    requests: number
    failures: number
    cacheReadTokens: number
    cacheWriteTokens: number
    inputTokens: number
    outputTokens: number
    cacheHitRatio: number
    lastError?: string
  }
}

interface StatusPayload {
  providerId: string
  providerName: string
  cacheTtlMs: number
  diagnostics?: {
    hasRemoteCatalog: boolean
    lastAttemptAt: number
    cachedModelCount: number
    discoveryErrors: Record<string, string>
  }
  warnings?: string[]
  activeAffinityCount: number
  models: Array<{ id: string; name: string }>
  subscriptions: SubscriptionStatusView[]
}

export interface OpenDesignSettingsPanelProps {
  readonly view?: 'summary' | 'page'
  readonly close?: () => void
  readonly form?: ConfigForm<PluginConfigDraft>
  readonly t: (key: OpenDesignLocaleKey, params?: Record<string, unknown>) => string
  readonly storeCredential: (ref: string, value: string) => Promise<string | undefined>
  readonly removeCredential: (ref: string) => Promise<string | undefined>
  readonly onOpenSession?: (target: SessionOpenTarget) => void
}

const DEFAULT_CONFIG: PluginConfigDraft = {
  providerName: 'OpenDesign',
  defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
  defaultProtocol: 'openai-completions',
  quotaApiBaseUrl: 'https://amr-api.open-design.ai',
  cacheTtlMs: 300_000,
  cooldownBaseMs: 60_000,
  cooldownMaxMs: 900_000,
  quotaPollIntervalMs: 120_000,
  subagentPriorityDispatch: true,
  usageTrackingEnabled: true,
  usageLogDir: '',
  usageRetentionDays: 30,
  usageMaxRecords: 10_000,
  subscriptions: [],
}

const boxStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '16px',
  color: 'var(--dsw-color-text-primary, inherit)',
  fontSize: '13px',
}

const cardStyle: CSSProperties = {
  border: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.25))',
  borderRadius: '10px',
  padding: '14px 16px',
  background: 'var(--dsw-color-bg-secondary, rgba(128, 128, 128, 0.05))',
  display: 'flex',
  flexDirection: 'column',
  gap: '12px',
}

const inputStyle: CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  padding: '6px 10px',
  borderRadius: '6px',
  border: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))',
  background: 'var(--dsw-color-bg-primary, transparent)',
  color: 'inherit',
  fontSize: '13px',
}

const btnStyle: CSSProperties = {
  padding: '6px 12px',
  borderRadius: '6px',
  border: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.35))',
  background: 'var(--dsw-color-bg-tertiary, rgba(128, 128, 128, 0.12))',
  color: 'inherit',
  cursor: 'pointer',
  fontSize: '12px',
  fontWeight: 500,
}

const primaryBtnStyle: CSSProperties = {
  ...btnStyle,
  background: 'var(--dsw-color-accent, #2563eb)',
  color: '#ffffff',
  border: 'none',
}

function makeSubId(): string {
  return `sub-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function formatRatioPercent(ratio: number): string {
  return `${Math.round(Math.max(0, Math.min(1, ratio)) * 100)}%`
}

function formatResetCountdown(resetsAt?: number): string | undefined {
  if (!resetsAt) return undefined
  const diffMs = resetsAt - Date.now()
  if (diffMs <= 0) return '0m'
  const totalMin = Math.round(diffMs / 60_000)
  const days = Math.floor(totalMin / 1440)
  const hours = Math.floor((totalMin % 1440) / 60)
  const mins = totalMin % 60
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${mins}m`
  return `${mins}m`
}

function formatUsd(amount: number): string {
  const sign = amount < 0 ? '-' : ''
  return `${sign}$${Math.abs(amount).toFixed(2)}`
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<{ ok: boolean; status: number; data?: T; text?: string }> {
  const res = await fetch(url, init)
  const text = await res.text()
  if (!text.trim()) {
    return { ok: res.ok, status: res.status }
  }
  try {
    const data = JSON.parse(text) as T
    return { ok: res.ok, status: res.status, data }
  } catch {
    return { ok: false, status: res.status, text: text.slice(0, 200) }
  }
}

export function OpenDesignSettingsPanel(props: OpenDesignSettingsPanelProps) {
  const { view = 'page', form, t, storeCredential } = props

  const [snapshot, setSnapshot] = useState(() => form?.getSnapshot())
  const [draft, setDraft] = useState<PluginConfigDraft>(() => ({
    ...DEFAULT_CONFIG,
    ...(form?.getSnapshot().value ?? {}),
    subscriptions: (form?.getSnapshot().value?.subscriptions ?? []).map(s => ({ ...s })),
  }))
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [status, setStatus] = useState<StatusPayload | null>(null)
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [secretInputs, setSecretInputs] = useState<Record<string, { apiKey?: string; sessionToken?: string }>>({})
  const [testingId, setTestingId] = useState<string | null>(null)
  const [expandedConfig, setExpandedConfig] = useState<Record<string, boolean>>({})
  const [expandedQuota, setExpandedQuota] = useState<Record<string, boolean>>({})
  const [quickImportOpen, setQuickImportOpen] = useState<Record<string, boolean>>({})
  const [quickImportText, setQuickImportText] = useState<Record<string, string>>({})
  const [importingId, setImportingId] = useState<string | null>(null)
  const [discoveredWs, setDiscoveredWs] = useState<Record<string, Array<{ id: string; name?: string }>>>({})
  const [activeTab, setActiveTab] = useState<'subscriptions' | 'usage'>('subscriptions')
  const [exporting, setExporting] = useState(false)
  const [importingConfig, setImportingConfig] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    if (!form) return
    return form.subscribe(() => {
      const nextSnap = form.getSnapshot()
      setSnapshot(nextSnap)
      if (!dirty && nextSnap.value) {
        setDraft({
          ...DEFAULT_CONFIG,
          ...nextSnap.value,
          subscriptions: (nextSnap.value.subscriptions ?? []).map(s => ({ ...s })),
        })
      }
    })
  }, [form, dirty])

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetchJson<StatusPayload>('api/opendesign.status', { cache: 'no-store' })
      if (res.ok && res.data) {
        setStatus(res.data)
      }
    } catch {
      // ignore transient offline state
    }
  }, [])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  useEffect(() => {
    if (view === 'summary' || activeTab !== 'subscriptions') return
    const timer = window.setInterval(() => {
      void loadStatus()
    }, 3000)
    return () => window.clearInterval(timer)
  }, [view, activeTab, loadStatus])

  const updateDraft = (patch: Partial<PluginConfigDraft>) => {
    setDraft(prev => ({ ...prev, ...patch }))
    setDirty(true)
    setNotice(null)
  }

  const updateSub = (index: number, patch: Partial<SubscriptionConfigDraft>) => {
    setDraft(prev => {
      const next = [...prev.subscriptions]
      const current = next[index]
      if (!current) return prev
      next[index] = { ...current, ...patch }
      return { ...prev, subscriptions: next }
    })
    setDirty(true)
    setNotice(null)
  }

  const addSubscription = () => {
    const id = makeSubId()
    const refBase = `OPENDESIGN_${id.replace(/[^a-zA-Z0-9]/g, '_').toUpperCase()}`
    setDraft(prev => ({
      ...prev,
      subscriptions: [
        ...prev.subscriptions,
        {
          id,
          name: `OpenDesign #${prev.subscriptions.length + 1}`,
          enabled: true,
          apiKeyRef: `${refBase}_KEY`,
          sessionTokenRef: `${refBase}_SESSION`,
          weight: 100,
        },
      ],
    }))
    setExpandedConfig(prev => ({ ...prev, [id]: true }))
    setDirty(true)
    setNotice(null)
  }

  const removeSubscription = (index: number) => {
    setDraft(prev => ({
      ...prev,
      subscriptions: prev.subscriptions.filter((_, i) => i !== index),
    }))
    setDirty(true)
  }

  const handleSave = async () => {
    if (!form || saving) return
    setSaving(true)
    setNotice(null)
    try {
      // 1. Persist any newly typed secrets into dsh credential store first
      for (const sub of draft.subscriptions) {
        const inputs = secretInputs[sub.id]
        if (inputs?.apiKey?.trim()) {
          const err = await storeCredential(sub.apiKeyRef, inputs.apiKey.trim())
          if (err) {
            const res = await fetchJson<{ error?: string }>('api/opendesign.credentials', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ref: sub.apiKeyRef, value: inputs.apiKey.trim() }),
            })
            if (!res.ok) throw new Error(res.data?.error ?? res.text ?? err)
          }
        }
        if (inputs?.sessionToken?.trim()) {
          const tokenRef = sub.sessionTokenRef?.trim() || `${sub.apiKeyRef}_SESSION`
          sub.sessionTokenRef = tokenRef
          const err = await storeCredential(tokenRef, inputs.sessionToken.trim())
          if (err) {
            const res = await fetchJson<{ error?: string }>('api/opendesign.credentials', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ ref: tokenRef, value: inputs.sessionToken.trim() }),
            })
            if (!res.ok) throw new Error(res.data?.error ?? res.text ?? err)
          }
        }
      }

      // 2. Clean empty optional strings before saving to Cordis settings
      const cleanedSubs = draft.subscriptions.map(sub => ({
        id: sub.id,
        name: sub.name.trim() || sub.id,
        enabled: sub.enabled,
        apiKeyRef: sub.apiKeyRef.trim(),
        weight: Number.isFinite(sub.weight) ? Math.max(0, sub.weight) : 100,
        ...(typeof sub.maxConcurrency === 'number' && Number.isFinite(sub.maxConcurrency) && sub.maxConcurrency >= 1
          ? { maxConcurrency: Math.min(1000, Math.floor(sub.maxConcurrency)) }
          : {}),
        ...(sub.baseUrl?.trim() ? { baseUrl: sub.baseUrl.trim() } : {}),
        ...(sub.protocol ? { protocol: sub.protocol } : {}),
        ...(sub.workspaceId?.trim() ? { workspaceId: sub.workspaceId.trim() } : {}),
        ...(sub.sessionTokenRef?.trim() ? { sessionTokenRef: sub.sessionTokenRef.trim() } : {}),
        ...(sub.quotaUrl?.trim() ? { quotaUrl: sub.quotaUrl.trim() } : {}),
      }))

      const ok = await form.mutate(
        [
          { op: 'set', path: ['providerName'], value: draft.providerName.trim() || 'OpenDesign' },
          { op: 'set', path: ['defaultBaseUrl'], value: draft.defaultBaseUrl.trim() || DEFAULT_CONFIG.defaultBaseUrl },
          { op: 'set', path: ['defaultProtocol'], value: draft.defaultProtocol },
          { op: 'set', path: ['quotaApiBaseUrl'], value: draft.quotaApiBaseUrl.trim() || DEFAULT_CONFIG.quotaApiBaseUrl },
          { op: 'set', path: ['cacheTtlMs'], value: Math.max(5000, draft.cacheTtlMs) },
          { op: 'set', path: ['quotaPollIntervalMs'], value: Math.max(10_000, draft.quotaPollIntervalMs) },
          { op: 'set', path: ['subagentPriorityDispatch'], value: draft.subagentPriorityDispatch },
          { op: 'set', path: ['usageTrackingEnabled'], value: draft.usageTrackingEnabled },
          { op: 'set', path: ['usageLogDir'], value: draft.usageLogDir.trim() },
          { op: 'set', path: ['usageRetentionDays'], value: Math.max(0, draft.usageRetentionDays) },
          { op: 'set', path: ['usageMaxRecords'], value: Math.max(100, draft.usageMaxRecords) },
          { op: 'set', path: ['subscriptions'], value: cleanedSubs },
        ],
        snapshot?.revision,
      )

      if (!ok) {
        const snap = form.getSnapshot()
        const reason = snap.status !== 'ready'
          ? `form status=${snap.status}`
          : !snap.writable
            ? 'settings are read-only'
            : 'host rejected values or revision conflict'
        setNotice({ kind: 'err', text: `${t('saveFailed')} (${reason})` })
        return
      }

      setSecretInputs({})
      setDirty(false)
      setNotice({ kind: 'ok', text: t('saveSuccess') })
      await fetchJson('api/opendesign.refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }).catch(() => undefined)
      await loadStatus()
    } catch (error) {
      setNotice({ kind: 'err', text: `${t('saveFailed')}: ${error instanceof Error ? error.message : String(error)}` })
    } finally {
      setSaving(false)
    }
  }

  const handleRefreshAll = async () => {
    setRefreshing(true)
    setNotice(null)
    try {
      const res = await fetchJson<StatusPayload & { error?: string }>('api/opendesign.refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      })
      if (res.ok && res.data) {
        const warnings = [...(res.data.warnings ?? [])]
        if (res.data.models.length === 0) {
          warnings.unshift(t('noModelsWarning'))
        }
        setStatus(res.data)
        if (warnings.length > 0) {
          setNotice({ kind: 'err', text: `${t('refreshWarnings')} ${warnings.join(' / ')}` })
        } else {
          setNotice({
            kind: 'ok',
            text: t('refreshDone')
              .replace('{models}', String(res.data.models.length))
              .replace('{subs}', String(res.data.subscriptions.length)),
          })
        }
      } else {
        setNotice({
          kind: 'err',
          text: res.data?.error ?? (res.text ? `HTTP ${res.status}: ${res.text}` : `HTTP ${res.status}`),
        })
      }
    } catch (error) {
      setNotice({ kind: 'err', text: error instanceof Error ? error.message : String(error) })
    } finally {
      setRefreshing(false)
    }
  }

  const handleTest = async (sub: SubscriptionConfigDraft) => {
    setTestingId(sub.id)
    setNotice(null)
    try {
      const secDraft = secretInputs[sub.id] ?? {}
      const res = await fetchJson<{ ok?: boolean; inferenceStatus?: number; modelCount?: number; error?: string }>('api/opendesign.test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          subscriptionId: sub.id,
          apiKeyRef: sub.apiKeyRef,
          ...(secDraft.apiKey?.trim() ? { apiKey: secDraft.apiKey.trim() } : {}),
          ...(sub.baseUrl?.trim() ? { baseUrl: sub.baseUrl.trim() } : { baseUrl: draft.defaultBaseUrl.trim() }),
          ...(sub.workspaceId?.trim() ? { workspaceId: sub.workspaceId.trim() } : {}),
          ...(sub.sessionTokenRef?.trim() ? { sessionTokenRef: sub.sessionTokenRef.trim() } : {}),
          ...(secDraft.sessionToken?.trim() ? { sessionToken: secDraft.sessionToken.trim() } : {}),
          ...(sub.quotaUrl?.trim() ? { quotaUrl: sub.quotaUrl.trim() } : {}),
        }),
      })
      if (res.ok && res.data?.ok) {
        const countText = res.data.modelCount !== undefined ? `, ${res.data.modelCount} models` : ''
        setNotice({ kind: 'ok', text: `${t('testPassed')} (HTTP ${res.data.inferenceStatus ?? 200}${countText})` })
      } else {
        const detail = res.data?.error
          ?? (res.text ? `HTTP ${res.status} (${res.text})` : `HTTP ${res.data?.inferenceStatus ?? res.status}`)
        setNotice({ kind: 'err', text: `${t('testFailed')}: ${detail}` })
      }
      await loadStatus()
    } catch (error) {
      setNotice({ kind: 'err', text: `${t('testFailed')}: ${error instanceof Error ? error.message : String(error)}` })
    } finally {
      setTestingId(null)
    }
  }

  const handleClearCooldown = async (subId: string) => {
    const res = await fetchJson<StatusPayload>('api/opendesign.clear-cooldown', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subscriptionId: subId }),
    })
    if (res.ok && res.data) setStatus(res.data)
  }

  const submitQuickImport = async (sub: SubscriptionConfigDraft, index: number, raw: string) => {
    if (!raw.trim()) {
      setNotice({ kind: 'err', text: `${t('quickImportFailed')}: ${t('quickImportClipboardDenied')}` })
      return
    }
    setImportingId(sub.id)
    setNotice(null)
    try {
      const res = await fetchJson<{
        ok?: boolean
        error?: string
        sessionTokenRef?: string
        workspaceId?: string
        quotaUrl?: string
        workspaces?: Array<{ id: string; name?: string }>
        quota?: QuotaStatusView
      }>('api/opendesign.quota-import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          subscriptionId: sub.id,
          sessionTokenRef: sub.sessionTokenRef,
          quotaApiBaseUrl: draft.quotaApiBaseUrl,
          raw,
        }),
      })
      if (!res.ok || !res.data?.ok) {
        const msg = res.data?.error ?? (res.text ? `HTTP ${res.status}: ${res.text}` : `HTTP ${res.status}`)
        setNotice({ kind: 'err', text: `${t('quickImportFailed')}: ${msg}` })
        return
      }
      updateSub(index, {
        ...(res.data.sessionTokenRef ? { sessionTokenRef: res.data.sessionTokenRef } : {}),
        ...(res.data.workspaceId ? { workspaceId: res.data.workspaceId } : {}),
        ...(res.data.quotaUrl ? { quotaUrl: res.data.quotaUrl } : {}),
      })
      if (res.data.workspaces && res.data.workspaces.length > 0) {
        setDiscoveredWs(prev => ({ ...prev, [sub.id]: res.data!.workspaces! }))
      }
      setQuickImportText(prev => ({ ...prev, [sub.id]: '' }))
      setExpandedQuota(prev => ({ ...prev, [sub.id]: true }))
      const wsInfo = res.data.workspaceId ? ` (Workspace: ${res.data.workspaceId})` : ''
      const quotaInfo = res.data.quota?.status === 'ok'
        ? ` · ${formatRatioPercent(res.data.quota.remainingRatio)}`
        : ''
      setNotice({ kind: 'ok', text: `${t('quickImportSuccess')}${wsInfo}${quotaInfo}` })
      await loadStatus()
    } catch (error) {
      setNotice({ kind: 'err', text: `${t('quickImportFailed')}: ${error instanceof Error ? error.message : String(error)}` })
    } finally {
      setImportingId(null)
    }
  }

  const handleClipboardImport = async (sub: SubscriptionConfigDraft, index: number) => {
    setQuickImportOpen(prev => ({ ...prev, [sub.id]: true }))
    try {
      const text = await navigator.clipboard.readText()
      if (!text.trim()) {
        setNotice({ kind: 'err', text: t('quickImportClipboardDenied') })
        return
      }
      setQuickImportText(prev => ({ ...prev, [sub.id]: text }))
      await submitQuickImport(sub, index, text)
    } catch {
      setNotice({ kind: 'err', text: t('quickImportClipboardDenied') })
    }
  }

  const handleExportConfig = async () => {
    if (exporting) return
    setExporting(true)
    setNotice(null)
    try {
      const res = await fetchJson<{
        format: string
        version: number
        exportedAt: string
        config: PluginConfigDraft & { defaultModels?: unknown[] }
        credentials: Record<string, string>
        error?: string
      }>('api/opendesign.config.export', { cache: 'no-store' })

      if (!res.ok || !res.data?.config) {
        throw new Error(res.data?.error ?? (res.text ? `HTTP ${res.status}: ${res.text}` : `HTTP ${res.status}`))
      }

      const bundle = res.data
      if (dirty || hasUnsavedSecrets) {
        const prevSubsById = new Map((bundle.config.subscriptions ?? []).map(s => [s.id, s]))
        const credentials = { ...(bundle.credentials ?? {}) }
        const mergedSubs = draft.subscriptions.map((sub) => {
          const inputs = secretInputs[sub.id]
          const tokenRef = sub.sessionTokenRef?.trim() || (inputs?.sessionToken?.trim() ? `${sub.apiKeyRef}_SESSION` : undefined)
          if (inputs?.apiKey?.trim() && sub.apiKeyRef.trim()) {
            credentials[sub.apiKeyRef.trim()] = inputs.apiKey.trim()
          }
          if (inputs?.sessionToken?.trim() && tokenRef) {
            credentials[tokenRef] = inputs.sessionToken.trim()
          }
          const prev = prevSubsById.get(sub.id) as (SubscriptionConfigDraft & { models?: unknown[] }) | undefined
          return {
            ...(prev?.models ? { models: prev.models } : {}),
            id: sub.id,
            name: sub.name.trim() || sub.id,
            enabled: sub.enabled,
            apiKeyRef: sub.apiKeyRef.trim(),
            weight: Number.isFinite(sub.weight) ? Math.max(0, sub.weight) : 100,
            ...(typeof sub.maxConcurrency === 'number' && Number.isFinite(sub.maxConcurrency) && sub.maxConcurrency >= 1
              ? { maxConcurrency: Math.min(1000, Math.floor(sub.maxConcurrency)) }
              : {}),
            ...(sub.baseUrl?.trim() ? { baseUrl: sub.baseUrl.trim() } : {}),
            ...(sub.protocol ? { protocol: sub.protocol } : {}),
            ...(sub.workspaceId?.trim() ? { workspaceId: sub.workspaceId.trim() } : {}),
            ...(tokenRef ? { sessionTokenRef: tokenRef } : {}),
            ...(sub.quotaUrl?.trim() ? { quotaUrl: sub.quotaUrl.trim() } : {}),
            ...(sub.quotaAuthHeader?.trim() ? { quotaAuthHeader: sub.quotaAuthHeader.trim() } : {}),
          }
        })
        bundle.config = {
          ...bundle.config,
          providerName: draft.providerName.trim() || 'OpenDesign',
          defaultBaseUrl: draft.defaultBaseUrl.trim() || DEFAULT_CONFIG.defaultBaseUrl,
          defaultProtocol: draft.defaultProtocol,
          quotaApiBaseUrl: draft.quotaApiBaseUrl.trim() || DEFAULT_CONFIG.quotaApiBaseUrl,
          cacheTtlMs: Math.max(5000, draft.cacheTtlMs),
          cooldownBaseMs: Math.max(1000, draft.cooldownBaseMs),
          cooldownMaxMs: Math.max(5000, draft.cooldownMaxMs),
          quotaPollIntervalMs: Math.max(10_000, draft.quotaPollIntervalMs),
          subagentPriorityDispatch: draft.subagentPriorityDispatch,
          usageTrackingEnabled: draft.usageTrackingEnabled,
          usageLogDir: draft.usageLogDir.trim(),
          usageRetentionDays: Math.max(0, draft.usageRetentionDays),
          usageMaxRecords: Math.max(100, draft.usageMaxRecords),
          subscriptions: mergedSubs,
        }
        bundle.credentials = credentials
      }

      const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const dateTag = new Date().toISOString().slice(0, 10)
      const a = document.createElement('a')
      a.href = url
      a.download = `opendesign-config-${dateTag}.json`
      a.click()
      URL.revokeObjectURL(url)
      setNotice({
        kind: 'ok',
        text: t('exportConfigSuccess', { count: bundle.config.subscriptions.length }),
      })
    } catch (error) {
      setNotice({
        kind: 'err',
        text: `${t('exportConfigFailed')}: ${error instanceof Error ? error.message : String(error)}`,
      })
    } finally {
      setExporting(false)
    }
  }

  const handleImportConfigFile = async (file: File) => {
    if (importingConfig) return
    setImportingConfig(true)
    setNotice(null)
    try {
      const rawText = await file.text()
      let parsedJson: unknown
      try {
        parsedJson = JSON.parse(rawText)
      } catch {
        throw new Error('Invalid JSON file')
      }

      const res = await fetchJson<{
        ok?: boolean
        error?: string
        config?: PluginConfigDraft & { defaultModels?: unknown[] }
        subscriptionCount?: number
        credentialCount?: number
      }>('api/opendesign.config.import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(parsedJson),
      })

      if (!res.ok || !res.data?.ok || !res.data.config) {
        throw new Error(res.data?.error ?? (res.text ? `HTTP ${res.status}: ${res.text}` : `HTTP ${res.status}`))
      }

      const imported = res.data.config
      if (form) {
        const ops: Array<{ op: 'set'; path: string[]; value: unknown }> = [
          { op: 'set', path: ['providerName'], value: imported.providerName },
          { op: 'set', path: ['defaultBaseUrl'], value: imported.defaultBaseUrl },
          { op: 'set', path: ['defaultProtocol'], value: imported.defaultProtocol },
          { op: 'set', path: ['quotaApiBaseUrl'], value: imported.quotaApiBaseUrl },
          { op: 'set', path: ['cacheTtlMs'], value: imported.cacheTtlMs },
          { op: 'set', path: ['cooldownBaseMs'], value: imported.cooldownBaseMs },
          { op: 'set', path: ['cooldownMaxMs'], value: imported.cooldownMaxMs },
          { op: 'set', path: ['quotaPollIntervalMs'], value: imported.quotaPollIntervalMs },
          { op: 'set', path: ['subagentPriorityDispatch'], value: imported.subagentPriorityDispatch ?? true },
          { op: 'set', path: ['usageTrackingEnabled'], value: imported.usageTrackingEnabled },
          { op: 'set', path: ['usageLogDir'], value: imported.usageLogDir },
          { op: 'set', path: ['usageRetentionDays'], value: imported.usageRetentionDays },
          { op: 'set', path: ['usageMaxRecords'], value: imported.usageMaxRecords },
          { op: 'set', path: ['subscriptions'], value: imported.subscriptions },
        ]
        if (Array.isArray(imported.defaultModels)) {
          ops.push({ op: 'set', path: ['defaultModels'], value: imported.defaultModels })
        }
        const ok = await form.mutate(ops as Parameters<typeof form.mutate>[0], snapshot?.revision)
        if (!ok) {
          throw new Error('Failed to persist imported settings to host')
        }
      }

      setDraft({
        ...DEFAULT_CONFIG,
        ...imported,
        subscriptions: (imported.subscriptions ?? []).map(s => ({ ...s })),
      })
      setSecretInputs({})
      setDirty(false)

      await fetchJson('api/opendesign.refresh', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      }).catch(() => undefined)
      await loadStatus()

      setNotice({
        kind: 'ok',
        text: t('importConfigSuccess', {
          subs: res.data.subscriptionCount ?? imported.subscriptions.length,
          creds: res.data.credentialCount ?? 0,
        }),
      })
    } catch (error) {
      setNotice({
        kind: 'err',
        text: `${t('importConfigFailed')}: ${error instanceof Error ? error.message : String(error)}`,
      })
    } finally {
      setImportingConfig(false)
    }
  }

  const totalEffectiveWeight = (status?.subscriptions ?? []).reduce((sum, s) => sum + s.effectiveWeight, 0)
  const hasUnsavedSecrets = Object.values(secretInputs).some(v => Boolean(v.apiKey?.trim() || v.sessionToken?.trim()))

  if (view === 'summary') {
    return <span>{t('summary')}</span>
  }

  return (
    <div style={boxStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '15px' }}>{t('title')}</h3>
          <p style={{ margin: '4px 0 0', opacity: 0.75, fontSize: '12px' }}>{t('summary')}</p>
        </div>
        {activeTab === 'subscriptions' && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              style={{ display: 'none' }}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) void handleImportConfigFile(file)
              }}
            />
            <button
              type="button"
              style={btnStyle}
              onClick={handleExportConfig}
              disabled={exporting || importingConfig}
            >
              {exporting ? t('exportingConfig') : t('exportConfig')}
            </button>
            <button
              type="button"
              style={btnStyle}
              onClick={() => fileInputRef.current?.click()}
              disabled={exporting || importingConfig}
            >
              {importingConfig ? t('importingConfig') : t('importConfig')}
            </button>
            <button type="button" style={btnStyle} onClick={handleRefreshAll} disabled={refreshing}>
              {refreshing ? t('refreshing') : t('refreshAll')}
            </button>
            <button type="button" style={primaryBtnStyle} onClick={addSubscription}>
              + {t('addSubscription')}
            </button>
          </div>
        )}
      </div>

      {/* Top Tab Switcher */}
      <div style={{ display: 'flex', gap: '8px', borderBottom: '1px solid var(--dsw-color-border-primary, rgba(128, 128, 128, 0.25))', paddingBottom: '8px' }}>
        {(['subscriptions', 'usage'] as const).map((tabKey) => {
          const isActive = activeTab === tabKey
          return (
            <button
              key={tabKey}
              type="button"
              onClick={() => setActiveTab(tabKey)}
              style={isActive ? primaryBtnStyle : btnStyle}
            >
              {tabKey === 'subscriptions' ? t('tabSubscriptions') : t('tabUsage')}
            </button>
          )
        })}
      </div>

      {activeTab === 'usage' ? (
        <OpenDesignUsageTab
          t={t}
          subscriptions={(status?.subscriptions ?? draft.subscriptions).map(s => ({ id: s.id, name: s.name }))}
          models={status?.models ?? []}
          onOpenSession={
            props.onOpenSession
              ? (target) => {
                  props.close?.()
                  props.onOpenSession?.(target)
                }
              : undefined
          }
        />
      ) : (
        <>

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

      {/* Global Routing Settings */}
      <div style={cardStyle}>
        <div style={{ fontWeight: 600 }}>{t('globalSettings')}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '10px' }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('providerName')}</span>
            <input
              style={inputStyle}
              value={draft.providerName}
              onChange={e => updateDraft({ providerName: e.target.value })}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('defaultBaseUrl')}</span>
            <input
              style={inputStyle}
              value={draft.defaultBaseUrl}
              onChange={e => updateDraft({ defaultBaseUrl: e.target.value })}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('defaultProtocol')}</span>
            <select
              style={inputStyle}
              value={draft.defaultProtocol}
              onChange={e => updateDraft({ defaultProtocol: e.target.value as ProtocolKind })}
            >
              <option value="openai-completions">OpenAI Completions (/chat/completions)</option>
              <option value="anthropic-messages">Anthropic Messages (/messages)</option>
              <option value="openai-responses">OpenAI Responses (/responses)</option>
            </select>
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('cacheTtlSec')}</span>
            <input
              type="number"
              min={5}
              style={inputStyle}
              value={Math.round(draft.cacheTtlMs / 1000)}
              onChange={e => updateDraft({ cacheTtlMs: Math.max(5, Number(e.target.value) || 300) * 1000 })}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('quotaPollSec')}</span>
            <input
              type="number"
              min={10}
              style={inputStyle}
              value={Math.round(draft.quotaPollIntervalMs / 1000)}
              onChange={e => updateDraft({ quotaPollIntervalMs: Math.max(10, Number(e.target.value) || 120) * 1000 })}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('quotaApiBaseUrl')}</span>
            <input
              style={inputStyle}
              value={draft.quotaApiBaseUrl}
              onChange={e => updateDraft({ quotaApiBaseUrl: e.target.value })}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('usageRetentionDays')}</span>
            <input
              type="number"
              min={0}
              style={inputStyle}
              value={draft.usageRetentionDays}
              onChange={e => updateDraft({ usageRetentionDays: Math.max(0, Number(e.target.value) || 0) })}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('usageMaxRecords')}</span>
            <input
              type="number"
              min={100}
              style={inputStyle}
              value={draft.usageMaxRecords}
              onChange={e => updateDraft({ usageMaxRecords: Math.max(100, Number(e.target.value) || 10_000) })}
            />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('usageLogDir')}</span>
            <input
              style={inputStyle}
              value={draft.usageLogDir}
              placeholder="~/.dsh/opendesign-usage"
              onChange={e => updateDraft({ usageLogDir: e.target.value })}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', alignSelf: 'end', paddingBottom: '6px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draft.subagentPriorityDispatch}
              onChange={e => updateDraft({ subagentPriorityDispatch: e.target.checked })}
            />
            <span style={{ fontSize: '12px' }}>{t('subagentPriorityDispatch')}</span>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', alignSelf: 'end', paddingBottom: '6px', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={draft.usageTrackingEnabled}
              onChange={e => updateDraft({ usageTrackingEnabled: e.target.checked })}
            />
            <span style={{ fontSize: '12px' }}>{t('usageTrackingEnabled')}</span>
          </label>
        </div>
      </div>

      {/* Subscriptions */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <div style={{ fontWeight: 600 }}>
          {t('subscriptionsTitle')} ({draft.subscriptions.length})
        </div>
        {draft.subscriptions.length === 0 && (
          <div style={{ ...cardStyle, opacity: 0.75 }}>{t('noSubscriptions')}</div>
        )}
        {draft.subscriptions.map((sub, index) => {
          const live = status?.subscriptions.find(s => s.id === sub.id)
          const sharePct = live && totalEffectiveWeight > 0
            ? Math.round((live.effectiveWeight / totalEffectiveWeight) * 100)
            : 0
          const isConfigExpanded = Boolean(expandedConfig[sub.id])
          const showAdvanced = expandedQuota[sub.id] ?? Boolean(sub.workspaceId || sub.quotaUrl)
          const secDraft = secretInputs[sub.id] ?? {}
          const activeConcurrency = live?.activeConcurrency ?? 0
          const maxConcurrency = live?.maxConcurrency ?? (sub.maxConcurrency && sub.maxConcurrency >= 1 ? Math.floor(sub.maxConcurrency) : 10)
          const concurrencyRatio = maxConcurrency > 0 ? activeConcurrency / maxConcurrency : 0
          const concurrencyFull = maxConcurrency > 0 && activeConcurrency >= maxConcurrency
          const concurrencyWarn = !concurrencyFull && concurrencyRatio >= 0.8
          const concurrencyActive = activeConcurrency > 0
          const concurrencyColor = concurrencyFull
            ? '#ef4444'
            : concurrencyWarn
              ? '#f59e0b'
              : concurrencyActive
                ? '#3b82f6'
                : 'inherit'
          const concurrencyBg = concurrencyFull
            ? 'rgba(239, 68, 68, 0.14)'
            : concurrencyWarn
              ? 'rgba(245, 158, 11, 0.14)'
              : concurrencyActive
                ? 'rgba(59, 130, 246, 0.14)'
                : 'rgba(128, 128, 128, 0.12)'
          const concurrencyBorder = concurrencyFull
            ? 'rgba(239, 68, 68, 0.4)'
            : concurrencyWarn
              ? 'rgba(245, 158, 11, 0.4)'
              : concurrencyActive
                ? 'rgba(59, 130, 246, 0.4)'
                : 'var(--dsw-color-border-primary, rgba(128, 128, 128, 0.3))'

          return (
            <div key={sub.id} style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <input
                    type="checkbox"
                    checked={sub.enabled}
                    onChange={e => updateSub(index, { enabled: e.target.checked })}
                  />
                  <strong
                    style={{ cursor: 'pointer', userSelect: 'none' }}
                    title={isConfigExpanded ? t('collapseConfig') : t('expandConfig')}
                    onClick={() => setExpandedConfig(prev => ({ ...prev, [sub.id]: !isConfigExpanded }))}
                  >
                    {sub.name || sub.id}
                  </strong>
                  <span style={{ fontSize: '11px', opacity: 0.7, padding: '2px 6px', borderRadius: '4px', border: '1px solid currentColor' }}>
                    {live?.apiKeyConfigured ? `${t('apiKeyConfigured')} (${live.apiKeyPreview ?? '••••'})` : t('apiKeyMissing')}
                  </span>
                  {live?.inCooldown && (
                    <span style={{ fontSize: '11px', color: '#ef4444', fontWeight: 600 }}>
                      {t('cooldown')} ({Math.ceil(live.cooldownRemainingMs / 1000)}s)
                    </span>
                  )}
                </div>
                <div
                  title={`${t('sessionConcurrency')}: ${activeConcurrency}/${maxConcurrency}`}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    fontSize: '12px',
                    fontWeight: 600,
                    padding: '3px 10px',
                    borderRadius: '999px',
                    color: concurrencyColor,
                    background: concurrencyBg,
                    border: `1px solid ${concurrencyBorder}`,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <span style={{ fontSize: '11px', fontWeight: 500, opacity: 0.8 }}>{t('sessionConcurrency')}</span>
                  <span>{activeConcurrency}/{maxConcurrency}</span>
                </div>
                <div style={{ display: 'flex', gap: '6px' }}>
                  {live?.inCooldown && (
                    <button type="button" style={btnStyle} onClick={() => handleClearCooldown(sub.id)}>
                      {t('clearCooldown')}
                    </button>
                  )}
                  <button
                    type="button"
                    style={btnStyle}
                    onClick={() => setQuickImportOpen(prev => ({ ...prev, [sub.id]: !prev[sub.id] }))}
                  >
                    {t('quickImportBtn')}
                  </button>
                  <button
                    type="button"
                    style={btnStyle}
                    onClick={() => handleTest(sub)}
                    disabled={testingId === sub.id}
                  >
                    {testingId === sub.id ? t('testing') : t('testSub')}
                  </button>
                  <button type="button" style={btnStyle} onClick={() => removeSubscription(index)}>
                    {t('deleteSub')}
                  </button>
                </div>
              </div>

              {/* Live Quota & Cache Telemetry */}
              {live && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '8px 10px', borderRadius: '6px', background: 'rgba(128,128,128,0.08)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', flexWrap: 'wrap', gap: '8px' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      {live.quota.planTier && (
                        <span style={{ fontSize: '11px', fontWeight: 600, padding: '1px 6px', borderRadius: '4px', background: 'rgba(34, 197, 94, 0.16)', color: '#22c55e', textTransform: 'uppercase' }}>
                          {live.quota.planTier}
                        </span>
                      )}
                      <span>
                        {live.quota.status === 'ok'
                          ? `${t('quotaOk')}: ${formatRatioPercent(live.quota.remainingRatio)}`
                          : live.quota.status === 'unconfigured'
                            ? t('quotaUnconfigured')
                            : live.quota.status === 'auth_error'
                              ? `${t('quotaAuthError')}: ${live.quota.error ?? ''}`
                              : `${t('quotaError')}: ${live.quota.error ?? ''}`}
                      </span>
                      {live.quota.balanceUsd !== undefined && (
                        <span style={{ opacity: 0.78 }}>
                          · Wallet {formatUsd(live.quota.balanceUsd)}
                        </span>
                      )}
                    </span>
                    <span>
                      {t('effectiveWeight')}: <strong>{live.effectiveWeight.toFixed(1)}</strong> ({sharePct}%)
                    </span>
                  </div>

                  {live.quota.windows && live.quota.windows.length > 0 ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                      {live.quota.windows.map(win => {
                        const resetStr = formatResetCountdown(win.resetsAt)
                        return (
                          <div key={win.label} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', opacity: 0.88 }}>
                              <span><strong>{win.label}</strong>: {formatRatioPercent(win.remainingRatio)}</span>
                              {resetStr && <span style={{ opacity: 0.7 }}>{resetStr}</span>}
                            </div>
                            <div style={{ height: '6px', borderRadius: '3px', background: 'rgba(128,128,128,0.2)', overflow: 'hidden' }}>
                              <div
                                style={{
                                  height: '100%',
                                  width: formatRatioPercent(win.remainingRatio),
                                  background: win.remainingRatio > 0.25 ? '#22c55e' : win.remainingRatio > 0.05 ? '#f59e0b' : '#ef4444',
                                  transition: 'width 0.2s ease',
                                }}
                              />
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <div style={{ height: '6px', borderRadius: '3px', background: 'rgba(128,128,128,0.2)', overflow: 'hidden' }}>
                      <div
                        style={{
                          height: '100%',
                          width: formatRatioPercent(live.quota.remainingRatio),
                          background: live.quota.remainingRatio > 0.25 ? '#22c55e' : live.quota.remainingRatio > 0.05 ? '#f59e0b' : '#ef4444',
                          transition: 'width 0.2s ease',
                        }}
                      />
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '16px', fontSize: '11px', opacity: 0.8, flexWrap: 'wrap' }}>
                    <span>{t('pinnedSessions')}: {live.pinnedSessions}</span>
                    <span>{t('cacheHitRate')}: {Math.round(live.stats.cacheHitRatio * 100)}% (read {live.stats.cacheReadTokens})</span>
                    <span>{t('requestsCount')}: {live.stats.requests} / {live.stats.failures}</span>
                  </div>
                </div>
              )}

              {quickImportOpen[sub.id] && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '10px 12px', borderRadius: '8px', border: '1px dashed var(--dsw-color-accent, #2563eb)', background: 'rgba(37, 99, 235, 0.06)' }}>
                  <div style={{ fontSize: '12px', opacity: 0.9 }}>{t('quickImportGuide')}</div>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      style={primaryBtnStyle}
                      disabled={importingId === sub.id}
                      onClick={() => handleClipboardImport(sub, index)}
                    >
                      {importingId === sub.id ? t('quickImporting') : t('quickImportClipboard')}
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    style={{ ...inputStyle, fontFamily: 'monospace', fontSize: '11px', resize: 'vertical' }}
                    placeholder={t('quickImportPlaceholder')}
                    value={quickImportText[sub.id] ?? ''}
                    onChange={e => setQuickImportText(prev => ({ ...prev, [sub.id]: e.target.value }))}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    {(discoveredWs[sub.id]?.length ?? 0) > 1 ? (
                      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px' }}>
                        <span>{t('discoveredWorkspaces')}:</span>
                        <select
                          style={{ ...inputStyle, width: 'auto' }}
                          value={sub.workspaceId ?? ''}
                          onChange={e => updateSub(index, { workspaceId: e.target.value })}
                        >
                          {discoveredWs[sub.id]!.map(ws => (
                            <option key={ws.id} value={ws.id}>
                              {ws.name ? `${ws.name} (${ws.id})` : ws.id}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : <span />}
                    <button
                      type="button"
                      style={btnStyle}
                      disabled={importingId === sub.id || !(quickImportText[sub.id] ?? '').trim()}
                      onClick={() => submitQuickImport(sub, index, quickImportText[sub.id] ?? '')}
                    >
                      {importingId === sub.id ? t('quickImporting') : t('quickImportApply')}
                    </button>
                  </div>
                </div>
              )}

              <div>
                <button
                  type="button"
                  style={{
                    ...btnStyle,
                    padding: '4px 10px',
                    fontSize: '12px',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                  }}
                  onClick={() => setExpandedConfig(prev => ({ ...prev, [sub.id]: !isConfigExpanded }))}
                >
                  <span>{isConfigExpanded ? '▾' : '▸'}</span>
                  <span>{isConfigExpanded ? t('collapseConfig') : t('expandConfig')}</span>
                </button>
              </div>

              {isConfigExpanded && (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px' }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <span style={{ fontSize: '12px', opacity: 0.8 }}>Name</span>
                      <input
                        style={inputStyle}
                        value={sub.name}
                        onChange={e => updateSub(index, { name: e.target.value })}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('apiKey')}</span>
                      <input
                        type="password"
                        style={inputStyle}
                        placeholder={t('apiKeyPlaceholder')}
                        value={secDraft.apiKey ?? ''}
                        onChange={(e) => {
                          const val = e.target.value
                          setSecretInputs(prev => ({ ...prev, [sub.id]: { ...prev[sub.id], apiKey: val } }))
                          setDirty(true)
                        }}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('weight')}</span>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        style={inputStyle}
                        value={sub.weight}
                        onChange={e => updateSub(index, { weight: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('maxConcurrency')}</span>
                      <input
                        type="number"
                        min={1}
                        max={1000}
                        style={inputStyle}
                        value={sub.maxConcurrency ?? 10}
                        onChange={e => updateSub(index, { maxConcurrency: Math.min(1000, Math.max(1, Math.floor(Number(e.target.value) || 10))) })}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('protocol')}</span>
                      <select
                        style={inputStyle}
                        value={sub.protocol ?? ''}
                        onChange={e => updateSub(index, { protocol: (e.target.value || undefined) as ProtocolKind | undefined })}
                      >
                        <option value="">{t('protocolInherit')}</option>
                        <option value="openai-completions">OpenAI Completions</option>
                        <option value="anthropic-messages">Anthropic Messages</option>
                        <option value="openai-responses">OpenAI Responses</option>
                      </select>
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                      <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('baseUrl')}</span>
                      <input
                        style={inputStyle}
                        placeholder={draft.defaultBaseUrl}
                        value={sub.baseUrl ?? ''}
                        onChange={e => updateSub(index, { baseUrl: e.target.value })}
                      />
                    </label>
                  </div>

                  <div>
                    <button
                      type="button"
                      style={{ ...btnStyle, padding: '4px 8px', fontSize: '11px' }}
                      onClick={() => setExpandedQuota(prev => ({ ...prev, [sub.id]: !showAdvanced }))}
                    >
                      {showAdvanced ? '▾ ' : '▸ '}
                      {t('advancedQuota')}
                    </button>
                    {showAdvanced && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '8px', marginTop: '8px' }}>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('workspaceId')}</span>
                          <input
                            style={inputStyle}
                            value={sub.workspaceId ?? ''}
                            onChange={e => updateSub(index, { workspaceId: e.target.value })}
                          />
                        </label>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('sessionToken')}</span>
                          <input
                            type="password"
                            style={inputStyle}
                            placeholder={t('sessionTokenPlaceholder')}
                            value={secDraft.sessionToken ?? ''}
                            onChange={(e) => {
                              const val = e.target.value
                              setSecretInputs(prev => ({ ...prev, [sub.id]: { ...prev[sub.id], sessionToken: val } }))
                              setDirty(true)
                            }}
                          />
                        </label>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          <span style={{ fontSize: '12px', opacity: 0.8 }}>{t('quotaUrl')}</span>
                          <input
                            style={inputStyle}
                            value={sub.quotaUrl ?? ''}
                            onChange={e => updateSub(index, { quotaUrl: e.target.value })}
                          />
                        </label>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          )
        })}
      </div>

      {/* Unified Model Catalog */}
      <div style={cardStyle}>
        <div style={{ fontWeight: 600 }}>{t('modelsTitle')}</div>
        {status && status.models.length > 0 ? (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
            {status.models.map(m => (
              <span
                key={m.id}
                style={{
                  fontSize: '12px',
                  padding: '3px 8px',
                  borderRadius: '999px',
                  border: '1px solid var(--dsw-color-border-primary, rgba(128,128,128,0.3))',
                }}
              >
                {m.name} <span style={{ opacity: 0.6 }}>({m.id})</span>
              </span>
            ))}
          </div>
        ) : (
          <span style={{ fontSize: '12px', opacity: 0.7 }}>{t('modelsEmpty')}</span>
        )}
      </div>

      {/* Save / Discard bar */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
        {dirty && (
          <button
            type="button"
            style={btnStyle}
            disabled={saving}
            onClick={() => {
              const current = form?.getSnapshot().value
              setDraft({
                ...DEFAULT_CONFIG,
                ...(current ?? {}),
                subscriptions: (current?.subscriptions ?? []).map(s => ({ ...s })),
              })
              setSecretInputs({})
              setDirty(false)
              setNotice(null)
            }}
          >
            {t('discard')}
          </button>
        )}
        <button
          type="button"
          style={{
            ...primaryBtnStyle,
            opacity: (!dirty && !hasUnsavedSecrets) || saving ? 0.5 : 1,
          }}
          disabled={(!dirty && !hasUnsavedSecrets) || saving}
          onClick={handleSave}
        >
          {saving ? t('saving') : t('saveSettings')}
        </button>
      </div>
        </>
      )}
    </div>
  )
}
