import { basename } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'

export type SubagentModeKind = 'one-shot' | 'continuable' | 'external' | 'unknown'

export interface SessionContextMetadata {
  readonly sessionId: string
  readonly parentSessionId?: string
  readonly rootSessionId?: string
  readonly sessionOrigin?: string
  readonly delegationDepth?: number
  readonly subagentName?: string
  readonly subagentLabel?: string
  readonly subagentMode?: SubagentModeKind
  readonly sessionTitle?: string
  readonly workspaceId?: string
  readonly workspaceTitle?: string
  readonly cwd?: string
  readonly exists?: boolean
  readonly archived?: boolean
  readonly canOpen?: boolean
}

export interface SessionHeaderLike {
  readonly id?: string
  readonly cwd?: string
  readonly parentSession?: string
  readonly origin?: string
  readonly delegationDepth?: number
  readonly createdAt?: number
  readonly version?: number
  readonly isSeeded?: boolean
}

export interface SessionLike {
  readonly id: string
  readonly header: SessionHeaderLike
}

export interface SessionsServiceLike {
  get(id: string): SessionLike | undefined
}

export interface SessionTitleSnapshotLike {
  readonly title?: string
}

export interface SessionTitleServiceLike {
  get(session: SessionLike): SessionTitleSnapshotLike | undefined
}

export interface SubagentCatalogEntryLike {
  readonly id: string
  readonly mode?: SubagentModeKind
  readonly label?: string
  readonly name?: string
}

export interface SubagentProjectionValueLike {
  readonly mode?: SubagentModeKind
  readonly label?: string
}

export interface ProjectionValuesLike {
  readonly title?: string | null | SessionTitleSnapshotLike
  readonly subagent?: SubagentProjectionValueLike | null
  readonly subagentCatalog?: readonly SubagentCatalogEntryLike[]
}

export interface ProjectionSnapshotLike {
  readonly values?: ProjectionValuesLike
}

export interface SessionProjectionsServiceLike {
  snapshot(session: SessionLike, keys?: readonly string[]): ProjectionSnapshotLike
}

export interface SessionProjectionCacheLike {
  cachedSnapshot(meta: SessionHeaderLike, keys?: readonly string[]): ProjectionSnapshotLike | undefined
  cachedPredecessorTitle?(meta: SessionHeaderLike): ProjectionSnapshotLike | undefined
}

export interface SessionObservationLike {
  readonly header: SessionHeaderLike
  readonly projections?: ProjectionSnapshotLike
  [Symbol.dispose]?(): void
}

export interface SessionQueryServiceLike {
  readTitle?(sessionId: string, signal?: AbortSignal): Promise<SessionTitleSnapshotLike | undefined>
  readTitleSnapshot?(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<{ readonly header?: SessionHeaderLike; readonly title?: SessionTitleSnapshotLike }>
  observeSession?(
    sessionId: string,
    options?: { readonly signal?: AbortSignal; readonly projectionMode?: 'all' | 'none' },
  ): Promise<SessionObservationLike>
}

export interface SessionPersistenceSnapshotLike {
  readonly header: SessionHeaderLike
}

export interface SessionPersistenceServiceLike {
  stat(id: string): Promise<SessionPersistenceSnapshotLike | undefined>
}

export interface WorkspaceLike {
  readonly id: string
  readonly path: string
  readonly title: string
  readonly sessionIds: readonly string[]
}

export interface WorkspaceRegistryLike {
  list(): readonly WorkspaceLike[]
  readonly archivedSessionIds?: readonly string[]
  resolveByPath?(path: string): Promise<WorkspaceLike | undefined>
}

export interface SessionMetadataHost {
  getSessions?: () => SessionsServiceLike | undefined
  getSessionTitle?: () => SessionTitleServiceLike | undefined
  getSessionProjections?: () => SessionProjectionsServiceLike | undefined
  getSessionProjectionCache?: () => SessionProjectionCacheLike | undefined
  getSessionQuery?: () => SessionQueryServiceLike | undefined
  getSessionPersistence?: () => SessionPersistenceServiceLike | undefined
  getWorkspaceRegistry?: () => WorkspaceRegistryLike | undefined
}

interface CachedColdHeader {
  readonly header?: SessionHeaderLike
  readonly exists: boolean
}

interface CachedSubagentDescriptor {
  readonly label?: string
  readonly mode?: SubagentModeKind
}

interface CachedCatalogChild {
  readonly name?: string
  readonly label?: string
  readonly mode?: SubagentModeKind
}

const MAX_ANCESTOR_DEPTH = 32

function normalizeNonEmpty(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

function extractTitleValue(value: unknown): string | undefined {
  if (typeof value === 'string') return normalizeNonEmpty(value)
  if (value && typeof value === 'object') {
    return normalizeNonEmpty((value as { title?: unknown }).title)
  }
  return undefined
}

export function fallbackWorkspaceTitleFromCwd(cwd?: string): string | undefined {
  const trimmed = normalizeNonEmpty(cwd)
  if (!trimmed) return undefined
  if (trimmed === '/') return '/'
  const cleaned = trimmed.replace(/[\\/]+$/, '')
  if (!cleaned) return '/'
  const base = basename(cleaned)
  return base || cleaned
}

function normalizeSubagentMode(value: unknown): SubagentModeKind | undefined {
  if (value === 'one-shot' || value === 'continuable' || value === 'external' || value === 'unknown') {
    return value
  }
  return undefined
}

export class SessionMetadataResolver {
  private readonly host: SessionMetadataHost
  private readonly coldHeaders = new Map<string, CachedColdHeader>()
  private readonly coldTitles = new Map<string, string | undefined>()
  private readonly coldSubagentInfo = new Map<string, CachedSubagentDescriptor>()
  private readonly coldCatalogs = new Map<string, Map<string, CachedCatalogChild>>()
  private readonly resolvedWorkspaceByPath = new Map<string, { workspaceId: string; workspaceTitle: string } | null>()
  private readonly inflight = new Map<string, Promise<SessionContextMetadata | undefined>>()

  constructor(host: SessionMetadataHost) {
    this.host = host
  }

  onSessionTitleUpdated(sessionId: string, title?: string): void {
    const id = normalizeNonEmpty(sessionId)
    if (!id) return
    const normalized = normalizeNonEmpty(title)
    if (normalized !== undefined) {
      this.coldTitles.set(id, normalized)
    } else {
      this.coldTitles.delete(id)
    }
  }

  onSubagentStart(info: { id?: string; parentSessionId?: string }): void {
    if (info.id) this.invalidateSession(info.id)
    if (info.parentSessionId) {
      this.coldCatalogs.delete(info.parentSessionId)
    }
  }

  invalidateSession(sessionId: string): void {
    const id = normalizeNonEmpty(sessionId)
    if (!id) return
    this.coldHeaders.delete(id)
    this.coldTitles.delete(id)
    this.coldSubagentInfo.delete(id)
    this.coldCatalogs.delete(id)
  }

  invalidateWorkspaces(): void {
    this.resolvedWorkspaceByPath.clear()
  }

  private readHotTitle(session: SessionLike): string | undefined {
    const projTitle = extractTitleValue(this.host.getSessionProjections?.()?.snapshot(session, ['title']).values?.title)
    if (projTitle) return projTitle

    const svcTitle = this.host.getSessionTitle?.()?.get(session)?.title
    return normalizeNonEmpty(svcTitle)
  }

  private readHotSubagentInfo(session: SessionLike): {
    label?: string
    mode?: SubagentModeKind
    name?: string
  } {
    const projections = this.host.getSessionProjections?.()
    const subagentVal = projections?.snapshot(session, ['subagent']).values?.subagent
    let label = normalizeNonEmpty(subagentVal?.label)
    let mode = normalizeSubagentMode(subagentVal?.mode)
    let name: string | undefined

    const parentId = normalizeNonEmpty(session.header.parentSession)
    if (parentId) {
      const parent = this.host.getSessions?.()?.get(parentId)
      if (parent) {
        const catalog = projections?.snapshot(parent, ['subagentCatalog']).values?.subagentCatalog
        const entry = catalog?.find(item => item.id === session.id)
        if (entry) {
          name = normalizeNonEmpty(entry.name)
          if (!label) label = normalizeNonEmpty(entry.label)
          if (!mode) mode = normalizeSubagentMode(entry.mode)
        }
      } else {
        const cachedCat = this.coldCatalogs.get(parentId)?.get(session.id)
        if (cachedCat) {
          name = cachedCat.name
          if (!label) label = cachedCat.label
          if (!mode) mode = cachedCat.mode
        }
      }
    }

    return { label, mode, name }
  }

  private resolveWorkspaceSync(rootSessionId: string, cwd?: string): {
    workspaceId?: string
    workspaceTitle?: string
  } {
    const registry = this.host.getWorkspaceRegistry?.()
    if (registry) {
      const workspaces = registry.list()
      const matched = workspaces.find(ws => ws.sessionIds.includes(rootSessionId))
      if (matched) {
        return { workspaceId: matched.id, workspaceTitle: matched.title }
      }
      const normCwd = normalizeNonEmpty(cwd)
      if (normCwd) {
        const cachedByPath = this.resolvedWorkspaceByPath.get(normCwd)
        if (cachedByPath) {
          return { workspaceId: cachedByPath.workspaceId, workspaceTitle: cachedByPath.workspaceTitle }
        }
        const byPath = workspaces.find(ws => ws.path === normCwd)
        if (byPath) {
          return { workspaceId: byPath.id, workspaceTitle: byPath.title }
        }
      }
    }
    const fallbackTitle = fallbackWorkspaceTitleFromCwd(cwd)
    return fallbackTitle ? { workspaceTitle: fallbackTitle } : {}
  }

  private async resolveWorkspaceAsync(rootSessionId: string, cwd?: string): Promise<{
    workspaceId?: string
    workspaceTitle?: string
  }> {
    const sync = this.resolveWorkspaceSync(rootSessionId, cwd)
    if (sync.workspaceId) return sync

    const registry = this.host.getWorkspaceRegistry?.()
    const normCwd = normalizeNonEmpty(cwd)
    if (registry?.resolveByPath && normCwd && !this.resolvedWorkspaceByPath.has(normCwd)) {
      const resolved = await registry.resolveByPath(normCwd).catch(() => undefined)
      if (resolved) {
        const entry = { workspaceId: resolved.id, workspaceTitle: resolved.title }
        this.resolvedWorkspaceByPath.set(normCwd, entry)
        return entry
      }
      this.resolvedWorkspaceByPath.set(normCwd, null)
    }

    return sync
  }

  private isArchived(sessionId: string, rootSessionId?: string): boolean {
    const archived = this.host.getWorkspaceRegistry?.()?.archivedSessionIds
    if (!archived || archived.length === 0) return false
    return archived.includes(sessionId) || (rootSessionId !== undefined && archived.includes(rootSessionId))
  }

  private traceHotRoot(session: SessionLike): {
    rootSessionId: string
    cwd?: string
  } {
    const sessions = this.host.getSessions?.()
    let currentId = session.id
    let currentHeader: SessionHeaderLike | undefined = session.header
    let cwd = normalizeNonEmpty(currentHeader.cwd)

    if (currentHeader.origin !== 'subagent') {
      return { rootSessionId: session.id, ...(cwd ? { cwd } : {}) }
    }

    const visited = new Set<string>([session.id])
    let steps = 0
    while (currentHeader?.origin === 'subagent' && steps < MAX_ANCESTOR_DEPTH) {
      steps += 1
      const parentId = normalizeNonEmpty(currentHeader.parentSession)
      if (!parentId || visited.has(parentId)) break
      visited.add(parentId)
      currentId = parentId

      const parentHot = sessions?.get(parentId)
      const parentHeader = parentHot?.header ?? this.coldHeaders.get(parentId)?.header
      if (!parentHeader) break
      currentHeader = parentHeader
      if (!cwd) cwd = normalizeNonEmpty(parentHeader.cwd)
    }

    return { rootSessionId: currentId, ...(cwd ? { cwd } : {}) }
  }

  resolveSync(sessionId: string): SessionContextMetadata | undefined {
    const id = normalizeNonEmpty(sessionId)
    if (!id) return undefined

    const session = this.host.getSessions?.()?.get(id)
    if (session) {
      const header = session.header
      const origin = normalizeNonEmpty(header.origin)
      const parentSessionId = normalizeNonEmpty(header.parentSession)
      const { rootSessionId, cwd } = this.traceHotRoot(session)
      const sessionTitle = this.readHotTitle(session)
      const isSubagent = origin === 'subagent'
      const subagentInfo = (isSubagent || parentSessionId) ? this.readHotSubagentInfo(session) : {}
      const workspace = this.resolveWorkspaceSync(rootSessionId, cwd)
      const archived = this.isArchived(id, rootSessionId)
      const canOpen = !archived && subagentInfo.mode !== 'external'

      if (sessionTitle) this.coldTitles.set(id, sessionTitle)
      this.coldHeaders.set(id, { header, exists: true })
      if (subagentInfo.label !== undefined || subagentInfo.mode !== undefined) {
        this.coldSubagentInfo.set(id, {
          ...(subagentInfo.label !== undefined ? { label: subagentInfo.label } : {}),
          ...(subagentInfo.mode !== undefined ? { mode: subagentInfo.mode } : {}),
        })
      }

      return {
        sessionId: id,
        ...(parentSessionId ? { parentSessionId } : {}),
        rootSessionId,
        ...(origin ? { sessionOrigin: origin } : {}),
        ...(typeof header.delegationDepth === 'number' ? { delegationDepth: header.delegationDepth } : {}),
        ...(subagentInfo.name ? { subagentName: subagentInfo.name } : {}),
        ...(subagentInfo.label ? { subagentLabel: subagentInfo.label } : {}),
        ...(subagentInfo.mode ? { subagentMode: subagentInfo.mode } : {}),
        ...(sessionTitle ? { sessionTitle } : {}),
        ...(workspace.workspaceId ? { workspaceId: workspace.workspaceId } : {}),
        ...(workspace.workspaceTitle ? { workspaceTitle: workspace.workspaceTitle } : {}),
        ...(cwd ? { cwd } : {}),
        exists: true,
        archived,
        canOpen,
      }
    }

    // Fallback to already-cached cold header/title without triggering I/O
    const cachedHeader = this.coldHeaders.get(id)
    if (!cachedHeader) return undefined
    const header = cachedHeader.header
    if (!header) {
      return {
        sessionId: id,
        exists: cachedHeader.exists,
        archived: this.isArchived(id),
        canOpen: false,
      }
    }

    const origin = normalizeNonEmpty(header.origin)
    const parentSessionId = normalizeNonEmpty(header.parentSession)
    let rootSessionId = id
    let cwd = normalizeNonEmpty(header.cwd)

    if (origin === 'subagent') {
      const visited = new Set<string>([id])
      let curHeader: SessionHeaderLike | undefined = header
      let steps = 0
      while (curHeader?.origin === 'subagent' && steps < MAX_ANCESTOR_DEPTH) {
        steps += 1
        const pId = normalizeNonEmpty(curHeader.parentSession)
        if (!pId || visited.has(pId)) break
        visited.add(pId)
        rootSessionId = pId
        const pHeader = this.host.getSessions?.()?.get(pId)?.header ?? this.coldHeaders.get(pId)?.header
        if (!pHeader) break
        curHeader = pHeader
        if (!cwd) cwd = normalizeNonEmpty(pHeader.cwd)
      }
    }

    const sessionTitle = this.coldTitles.get(id)
    const subInfo = this.coldSubagentInfo.get(id)
    const catInfo = parentSessionId ? this.coldCatalogs.get(parentSessionId)?.get(id) : undefined
    const subagentName = catInfo?.name
    const subagentLabel = subInfo?.label ?? catInfo?.label
    const subagentMode = subInfo?.mode ?? catInfo?.mode
    const workspace = this.resolveWorkspaceSync(rootSessionId, cwd)
    const archived = this.isArchived(id, rootSessionId)
    const canOpen = cachedHeader.exists && !archived && subagentMode !== 'external'

    return {
      sessionId: id,
      ...(parentSessionId ? { parentSessionId } : {}),
      rootSessionId,
      ...(origin ? { sessionOrigin: origin } : {}),
      ...(typeof header.delegationDepth === 'number' ? { delegationDepth: header.delegationDepth } : {}),
      ...(subagentName ? { subagentName } : {}),
      ...(subagentLabel ? { subagentLabel } : {}),
      ...(subagentMode ? { subagentMode } : {}),
      ...(sessionTitle ? { sessionTitle } : {}),
      ...(workspace.workspaceId ? { workspaceId: workspace.workspaceId } : {}),
      ...(workspace.workspaceTitle ? { workspaceTitle: workspace.workspaceTitle } : {}),
      ...(cwd ? { cwd } : {}),
      exists: cachedHeader.exists,
      archived,
      canOpen,
    }
  }

  async resolveAsync(sessionId: string): Promise<SessionContextMetadata | undefined> {
    const id = normalizeNonEmpty(sessionId)
    if (!id) return undefined

    // If hot, compute directly from memory and only do async workspace path fallback if needed
    const hot = this.host.getSessions?.()?.get(id)
    if (hot) {
      const syncMeta = this.resolveSync(id)
      if (!syncMeta) return undefined
      if (syncMeta.sessionOrigin === 'subagent' && syncMeta.parentSessionId) {
        // Ensure parent chain is resolved even if parent was evicted from memory
        const parentMeta = await this.resolveInternal(syncMeta.parentSessionId, new Set([id]))
        const effectiveRoot = parentMeta?.rootSessionId ?? syncMeta.rootSessionId ?? id
        const effectiveCwd = syncMeta.cwd ?? parentMeta?.cwd
        const ws = await this.resolveWorkspaceAsync(effectiveRoot, effectiveCwd)
        const catalogEntry = this.coldCatalogs.get(syncMeta.parentSessionId)?.get(id)
        const subagentName = syncMeta.subagentName ?? catalogEntry?.name
        const subagentLabel = syncMeta.subagentLabel ?? catalogEntry?.label
        const subagentMode = syncMeta.subagentMode ?? catalogEntry?.mode
        const archived = this.isArchived(id, effectiveRoot)
        return {
          ...syncMeta,
          rootSessionId: effectiveRoot,
          ...(effectiveCwd ? { cwd: effectiveCwd } : {}),
          ...(subagentName ? { subagentName } : {}),
          ...(subagentLabel ? { subagentLabel } : {}),
          ...(subagentMode ? { subagentMode } : {}),
          ...(ws.workspaceId ? { workspaceId: ws.workspaceId } : {}),
          ...(ws.workspaceTitle ? { workspaceTitle: ws.workspaceTitle } : {}),
          archived,
          canOpen: !archived && subagentMode !== 'external',
        }
      }
      if (!syncMeta.workspaceId && syncMeta.cwd) {
        const ws = await this.resolveWorkspaceAsync(syncMeta.rootSessionId ?? id, syncMeta.cwd)
        return {
          ...syncMeta,
          ...(ws.workspaceId ? { workspaceId: ws.workspaceId } : {}),
          ...(ws.workspaceTitle ? { workspaceTitle: ws.workspaceTitle } : {}),
        }
      }
      return syncMeta
    }

    return this.resolveInternal(id, new Set())
  }

  private async resolveInternal(
    id: string,
    visited: Set<string>,
  ): Promise<SessionContextMetadata | undefined> {
    if (visited.has(id) || visited.size >= MAX_ANCESTOR_DEPTH) return undefined
    visited.add(id)

    const existingInflight = this.inflight.get(id)
    if (existingInflight) return existingInflight

    const promise = this.resolveColdUncachedOrCached(id, visited).finally(() => {
      if (this.inflight.get(id) === promise) {
        this.inflight.delete(id)
      }
    })
    this.inflight.set(id, promise)
    return promise
  }

  private async ensureColdHeader(id: string): Promise<CachedColdHeader | undefined> {
    const hot = this.host.getSessions?.()?.get(id)
    if (hot) {
      const entry = { header: hot.header, exists: true }
      this.coldHeaders.set(id, entry)
      return entry
    }

    const cached = this.coldHeaders.get(id)
    if (cached !== undefined) return cached

    const persistence = this.host.getSessionPersistence?.()
    if (persistence) {
      const snap = await persistence.stat(id).catch(() => undefined)
      const entry: CachedColdHeader = snap
        ? { header: snap.header, exists: true }
        : { exists: false }
      this.coldHeaders.set(id, entry)
      return entry
    }

    const query = this.host.getSessionQuery?.()
    if (query?.readTitleSnapshot) {
      const res = await query.readTitleSnapshot(id).catch(() => undefined)
      if (res?.header) {
        const entry: CachedColdHeader = { header: res.header, exists: true }
        this.coldHeaders.set(id, entry)
        const title = normalizeNonEmpty(res.title?.title)
        if (title) this.coldTitles.set(id, title)
        return entry
      }
    }

    return undefined
  }

  private async ensureColdTitle(id: string, header?: SessionHeaderLike): Promise<string | undefined> {
    const hot = this.host.getSessions?.()?.get(id)
    if (hot) {
      const title = this.readHotTitle(hot)
      if (title) this.coldTitles.set(id, title)
      return title
    }

    if (this.coldTitles.has(id)) {
      return this.coldTitles.get(id)
    }

    let title: string | undefined
    const projCache = this.host.getSessionProjectionCache?.()
    if (header && projCache) {
      title = extractTitleValue(projCache.cachedSnapshot(header, ['title'])?.values?.title)
        ?? extractTitleValue(projCache.cachedPredecessorTitle?.(header)?.values?.title)
    }

    if (!title) {
      const query = this.host.getSessionQuery?.()
      if (query?.readTitle) {
        const snap = await query.readTitle(id).catch(() => undefined)
        title = normalizeNonEmpty(snap?.title)
      }
    }

    this.coldTitles.set(id, title)
    return title
  }

  private async ensureColdSubagentInfo(
    id: string,
    header: SessionHeaderLike,
  ): Promise<CachedSubagentDescriptor> {
    const cached = this.coldSubagentInfo.get(id)
    if (cached !== undefined) return cached

    const projCache = this.host.getSessionProjectionCache?.()
    const cachedSubagent = projCache?.cachedSnapshot(header, ['subagent'])?.values?.subagent
    if (cachedSubagent !== undefined) {
      const info: CachedSubagentDescriptor = {
        ...(normalizeNonEmpty(cachedSubagent?.label) ? { label: normalizeNonEmpty(cachedSubagent?.label) } : {}),
        ...(normalizeSubagentMode(cachedSubagent?.mode) ? { mode: normalizeSubagentMode(cachedSubagent?.mode) } : {}),
      }
      this.coldSubagentInfo.set(id, info)
      return info
    }

    const query = this.host.getSessionQuery?.()
    if (query?.observeSession) {
      const obs = await query.observeSession(id, { projectionMode: 'all' }).catch(() => undefined)
      if (obs) {
        try {
          const val = obs.projections?.values?.subagent
          const info: CachedSubagentDescriptor = {
            ...(normalizeNonEmpty(val?.label) ? { label: normalizeNonEmpty(val?.label) } : {}),
            ...(normalizeSubagentMode(val?.mode) ? { mode: normalizeSubagentMode(val?.mode) } : {}),
          }
          this.coldSubagentInfo.set(id, info)
          return info
        } finally {
          obs[Symbol.dispose]?.()
        }
      }
    }

    const empty: CachedSubagentDescriptor = {}
    this.coldSubagentInfo.set(id, empty)
    return empty
  }

  private async ensureParentCatalog(
    parentId: string,
    parentHeader?: SessionHeaderLike,
  ): Promise<Map<string, CachedCatalogChild> | undefined> {
    const hotParent = this.host.getSessions?.()?.get(parentId)
    if (hotParent) {
      const entries = this.host.getSessionProjections?.()?.snapshot(hotParent, ['subagentCatalog']).values?.subagentCatalog
      if (entries) {
        const map = new Map<string, CachedCatalogChild>()
        for (const entry of entries) {
          map.set(entry.id, {
            ...(normalizeNonEmpty(entry.name) ? { name: normalizeNonEmpty(entry.name) } : {}),
            ...(normalizeNonEmpty(entry.label) ? { label: normalizeNonEmpty(entry.label) } : {}),
            ...(normalizeSubagentMode(entry.mode) ? { mode: normalizeSubagentMode(entry.mode) } : {}),
          })
        }
        return map
      }
    }

    const cached = this.coldCatalogs.get(parentId)
    if (cached !== undefined) return cached

    const projCache = this.host.getSessionProjectionCache?.()
    const resolvedHeader = parentHeader ?? (await this.ensureColdHeader(parentId))?.header
    let entries = resolvedHeader
      ? projCache?.cachedSnapshot(resolvedHeader, ['subagentCatalog'])?.values?.subagentCatalog
      : undefined

    if (!entries) {
      const query = this.host.getSessionQuery?.()
      if (query?.observeSession) {
        const obs = await query.observeSession(parentId, { projectionMode: 'all' }).catch(() => undefined)
        if (obs) {
          try {
            entries = obs.projections?.values?.subagentCatalog
          } finally {
            obs[Symbol.dispose]?.()
          }
        }
      }
    }

    const map = new Map<string, CachedCatalogChild>()
    if (entries) {
      for (const entry of entries) {
        map.set(entry.id, {
          ...(normalizeNonEmpty(entry.name) ? { name: normalizeNonEmpty(entry.name) } : {}),
          ...(normalizeNonEmpty(entry.label) ? { label: normalizeNonEmpty(entry.label) } : {}),
          ...(normalizeSubagentMode(entry.mode) ? { mode: normalizeSubagentMode(entry.mode) } : {}),
        })
      }
    }
    this.coldCatalogs.set(parentId, map)
    return map
  }

  private async resolveColdUncachedOrCached(
    id: string,
    visited: Set<string>,
  ): Promise<SessionContextMetadata | undefined> {
    const headerRecord = await this.ensureColdHeader(id)
    if (!headerRecord) return undefined
    if (!headerRecord.exists || !headerRecord.header) {
      return {
        sessionId: id,
        exists: false,
        archived: this.isArchived(id),
        canOpen: false,
      }
    }

    const header = headerRecord.header
    const origin = normalizeNonEmpty(header.origin)
    const parentSessionId = normalizeNonEmpty(header.parentSession)
    const isSubagent = origin === 'subagent'

    const sessionTitle = await this.ensureColdTitle(id, header)

    let subagentName: string | undefined
    let subagentLabel: string | undefined
    let subagentMode: SubagentModeKind | undefined
    let rootSessionId = id
    let cwd = normalizeNonEmpty(header.cwd)

    if (isSubagent || parentSessionId) {
      const desc = await this.ensureColdSubagentInfo(id, header)
      subagentLabel = desc.label
      subagentMode = desc.mode

      if (parentSessionId) {
        const parentMeta = await this.resolveInternal(parentSessionId, visited)
        const parentHeader = this.coldHeaders.get(parentSessionId)?.header
        const catalog = await this.ensureParentCatalog(parentSessionId, parentHeader)
        const catEntry = catalog?.get(id)
        if (catEntry) {
          subagentName = catEntry.name
          if (!subagentLabel) subagentLabel = catEntry.label
          if (!subagentMode) subagentMode = catEntry.mode
        }
        if (isSubagent) {
          rootSessionId = parentMeta?.rootSessionId ?? parentSessionId
        }
        if (!cwd) cwd = parentMeta?.cwd
      }
    }

    const workspace = await this.resolveWorkspaceAsync(rootSessionId, cwd)
    const archived = this.isArchived(id, rootSessionId)
    const canOpen = headerRecord.exists && !archived && subagentMode !== 'external'

    return {
      sessionId: id,
      ...(parentSessionId ? { parentSessionId } : {}),
      rootSessionId,
      ...(origin ? { sessionOrigin: origin } : {}),
      ...(typeof header.delegationDepth === 'number' ? { delegationDepth: header.delegationDepth } : {}),
      ...(subagentName ? { subagentName } : {}),
      ...(subagentLabel ? { subagentLabel } : {}),
      ...(subagentMode ? { subagentMode } : {}),
      ...(sessionTitle ? { sessionTitle } : {}),
      ...(workspace.workspaceId ? { workspaceId: workspace.workspaceId } : {}),
      ...(workspace.workspaceTitle ? { workspaceTitle: workspace.workspaceTitle } : {}),
      ...(cwd ? { cwd } : {}),
      exists: true,
      archived,
      canOpen,
    }
  }

  async resolveMany(sessionIds: Iterable<string>): Promise<Map<string, SessionContextMetadata>> {
    const unique = new Set<string>()
    for (const raw of sessionIds) {
      const id = normalizeNonEmpty(raw)
      if (id) unique.add(id)
    }
    const entries = await Promise.all(
      [...unique].map(async (id) => [id, await this.resolveAsync(id)] as const),
    )
    const result = new Map<string, SessionContextMetadata>()
    for (const [id, meta] of entries) {
      if (meta) result.set(id, meta)
    }
    return result
  }
}

export function createSessionMetadataResolver(ctx: Context): SessionMetadataResolver {
  const getService = <T>(name: string): T | undefined =>
    (ctx as unknown as { get(key: string): T | undefined }).get(name)

  const resolver = new SessionMetadataResolver({
    getSessions: () => getService<SessionsServiceLike>('sessions'),
    getSessionTitle: () => getService<SessionTitleServiceLike>('sessionTitle'),
    getSessionProjections: () => getService<SessionProjectionsServiceLike>('sessionProjections'),
    getSessionProjectionCache: () => getService<SessionProjectionCacheLike>('sessionProjectionCache'),
    getSessionQuery: () => getService<SessionQueryServiceLike>('sessionQuery'),
    getSessionPersistence: () => getService<SessionPersistenceServiceLike>('sessionPersistence'),
    getWorkspaceRegistry: () => getService<WorkspaceRegistryLike>('workspaceRegistry'),
  })

  const onEvent = (
    ctx as unknown as {
      on(event: string, listener: (...args: unknown[]) => void): () => void
    }
  ).on.bind(ctx)

  onEvent('session/event', (sessionArg, eventArg) => {
    const session = sessionArg as SessionLike | undefined
    const event = eventArg as { type?: string; data?: { title?: string } } | undefined
    if (!session?.id || !event?.type) return
    if (event.type === 'session/title') {
      resolver.onSessionTitleUpdated(session.id, event.data?.title)
    } else if (event.type === 'subagent/descriptor' || event.type === 'subagent/catalog') {
      resolver.invalidateSession(session.id)
    }
  })

  onEvent('subagent/start', (infoArg) => {
    const info = infoArg as { id?: string; parentSessionId?: string } | undefined
    if (info) resolver.onSubagentStart(info)
  })

  onEvent('domain/changed', (changeArg) => {
    const change = changeArg as { domain?: string } | undefined
    if (change?.domain === 'workspace') {
      resolver.invalidateWorkspaces()
    }
  })

  return resolver
}
