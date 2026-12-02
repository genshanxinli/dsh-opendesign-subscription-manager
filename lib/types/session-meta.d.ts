import type { Context } from '@deepseek-ai/cordis';
export type SubagentModeKind = 'one-shot' | 'continuable' | 'external' | 'unknown';
export interface SessionContextMetadata {
    readonly sessionId: string;
    readonly parentSessionId?: string;
    readonly rootSessionId?: string;
    readonly sessionOrigin?: string;
    readonly delegationDepth?: number;
    readonly subagentName?: string;
    readonly subagentLabel?: string;
    readonly subagentMode?: SubagentModeKind;
    readonly sessionTitle?: string;
    readonly workspaceId?: string;
    readonly workspaceTitle?: string;
    readonly cwd?: string;
    readonly exists?: boolean;
    readonly archived?: boolean;
    readonly canOpen?: boolean;
}
export interface SessionHeaderLike {
    readonly id?: string;
    readonly cwd?: string;
    readonly parentSession?: string;
    readonly origin?: string;
    readonly delegationDepth?: number;
    readonly createdAt?: number;
    readonly version?: number;
    readonly isSeeded?: boolean;
}
export interface SessionLike {
    readonly id: string;
    readonly header: SessionHeaderLike;
}
export interface SessionsServiceLike {
    get(id: string): SessionLike | undefined;
}
export interface SessionTitleSnapshotLike {
    readonly title?: string;
}
export interface SessionTitleServiceLike {
    get(session: SessionLike): SessionTitleSnapshotLike | undefined;
}
export interface SubagentCatalogEntryLike {
    readonly id: string;
    readonly mode?: SubagentModeKind;
    readonly label?: string;
    readonly name?: string;
}
export interface SubagentProjectionValueLike {
    readonly mode?: SubagentModeKind;
    readonly label?: string;
}
export interface ProjectionValuesLike {
    readonly title?: string | null | SessionTitleSnapshotLike;
    readonly subagent?: SubagentProjectionValueLike | null;
    readonly subagentCatalog?: readonly SubagentCatalogEntryLike[];
}
export interface ProjectionSnapshotLike {
    readonly values?: ProjectionValuesLike;
}
export interface SessionProjectionsServiceLike {
    snapshot(session: SessionLike, keys?: readonly string[]): ProjectionSnapshotLike;
}
export interface SessionProjectionCacheLike {
    cachedSnapshot(meta: SessionHeaderLike, keys?: readonly string[]): ProjectionSnapshotLike | undefined;
    cachedPredecessorTitle?(meta: SessionHeaderLike): ProjectionSnapshotLike | undefined;
}
export interface SessionObservationLike {
    readonly header: SessionHeaderLike;
    readonly projections?: ProjectionSnapshotLike;
    [Symbol.dispose]?(): void;
}
export interface SessionQueryServiceLike {
    readTitle?(sessionId: string, signal?: AbortSignal): Promise<SessionTitleSnapshotLike | undefined>;
    readTitleSnapshot?(sessionId: string, signal?: AbortSignal): Promise<{
        readonly header?: SessionHeaderLike;
        readonly title?: SessionTitleSnapshotLike;
    }>;
    observeSession?(sessionId: string, options?: {
        readonly signal?: AbortSignal;
        readonly projectionMode?: 'all' | 'none';
    }): Promise<SessionObservationLike>;
}
export interface SessionPersistenceSnapshotLike {
    readonly header: SessionHeaderLike;
}
export interface SessionPersistenceServiceLike {
    stat(id: string): Promise<SessionPersistenceSnapshotLike | undefined>;
}
export interface WorkspaceLike {
    readonly id: string;
    readonly path: string;
    readonly title: string;
    readonly sessionIds: readonly string[];
}
export interface WorkspaceRegistryLike {
    list(): readonly WorkspaceLike[];
    readonly archivedSessionIds?: readonly string[];
    resolveByPath?(path: string): Promise<WorkspaceLike | undefined>;
}
export interface SessionMetadataHost {
    getSessions?: () => SessionsServiceLike | undefined;
    getSessionTitle?: () => SessionTitleServiceLike | undefined;
    getSessionProjections?: () => SessionProjectionsServiceLike | undefined;
    getSessionProjectionCache?: () => SessionProjectionCacheLike | undefined;
    getSessionQuery?: () => SessionQueryServiceLike | undefined;
    getSessionPersistence?: () => SessionPersistenceServiceLike | undefined;
    getWorkspaceRegistry?: () => WorkspaceRegistryLike | undefined;
}
export declare function fallbackWorkspaceTitleFromCwd(cwd?: string): string | undefined;
export declare class SessionMetadataResolver {
    private readonly host;
    private readonly coldHeaders;
    private readonly coldTitles;
    private readonly coldSubagentInfo;
    private readonly coldCatalogs;
    private readonly resolvedWorkspaceByPath;
    private readonly inflight;
    constructor(host: SessionMetadataHost);
    onSessionTitleUpdated(sessionId: string, title?: string): void;
    onSubagentStart(info: {
        id?: string;
        parentSessionId?: string;
    }): void;
    invalidateSession(sessionId: string): void;
    invalidateWorkspaces(): void;
    private readHotTitle;
    private readHotSubagentInfo;
    private resolveWorkspaceSync;
    private resolveWorkspaceAsync;
    private isArchived;
    private traceHotRoot;
    resolveSync(sessionId: string): SessionContextMetadata | undefined;
    resolveAsync(sessionId: string): Promise<SessionContextMetadata | undefined>;
    private resolveInternal;
    private ensureColdHeader;
    private ensureColdTitle;
    private ensureColdSubagentInfo;
    private ensureParentCatalog;
    private resolveColdUncachedOrCached;
    resolveMany(sessionIds: Iterable<string>): Promise<Map<string, SessionContextMetadata>>;
}
export declare function createSessionMetadataResolver(ctx: Context): SessionMetadataResolver;
