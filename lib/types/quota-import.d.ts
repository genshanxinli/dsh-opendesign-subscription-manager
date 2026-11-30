export interface DiscoveredWorkspace {
    readonly id: string;
    readonly name?: string;
    readonly isDefault?: boolean;
}
export interface ParsedQuotaImport {
    readonly sessionToken?: string;
    readonly workspaceId?: string;
    readonly quotaApiBaseUrl?: string;
    readonly quotaUrl?: string;
    readonly sourceFormat: 'curl' | 'json' | 'cookie' | 'token' | 'empty';
}
/**
 * Parse a pasted DevTools `Copy as cURL`, raw Cookie header, JSON snippet, or bare session token.
 */
export declare function parseQuotaImportInput(raw: string): ParsedQuotaImport;
/**
 * Attempt to automatically discover the user's OpenDesign workspace(s) using the imported session token.
 */
export declare function discoverWorkspaces(apiBase: string, sessionToken: string, fetchImpl?: typeof fetch, signal?: AbortSignal): Promise<DiscoveredWorkspace[]>;
