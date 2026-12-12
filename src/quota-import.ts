import { normalizeBaseUrl } from './config.ts'
import { formatSessionCookieHeader } from './quota.ts'
import { resolveDirectFetch } from './http-client.ts'

export interface DiscoveredWorkspace {
  readonly id: string
  readonly name?: string
  readonly isDefault?: boolean
}

export interface ParsedQuotaImport {
  readonly sessionToken?: string
  readonly workspaceId?: string
  readonly quotaApiBaseUrl?: string
  readonly quotaUrl?: string
  readonly sourceFormat: 'curl' | 'json' | 'cookie' | 'token' | 'empty'
}

const SESSION_COOKIE_NAMES = [
  '__Secure-better-auth.session_token',
  'better-auth.session_token',
  'session_token',
]

function unquoteShellToken(token: string): string {
  if (token.startsWith("$'") && token.endsWith("'") && token.length >= 3) {
    return token
      .slice(2, -1)
      .replace(/\\n/g, '\n')
      .replace(/\\r/g, '\r')
      .replace(/\\t/g, '\t')
      .replace(/\\'/g, "'")
      .replace(/\\\\/g, '\\')
  }
  if (token.startsWith("'") && token.endsWith("'") && token.length >= 2) {
    return token.slice(1, -1)
  }
  if (token.startsWith('"') && token.endsWith('"') && token.length >= 2) {
    return token.slice(1, -1).replace(/\\(["\\])/g, '$1')
  }
  return token
}

function tokenizeCurl(input: string): string[] {
  const normalized = input.replace(/\\\r?\n/g, ' ')
  const tokens: string[] = []
  let i = 0
  while (i < normalized.length) {
    while (i < normalized.length && /\s/.test(normalized[i]!)) i += 1
    if (i >= normalized.length) break

    let buf = ''
    if (normalized.startsWith("$'", i)) {
      let j = i + 2
      while (j < normalized.length) {
        if (normalized[j] === '\\' && j + 1 < normalized.length) {
          j += 2
          continue
        }
        if (normalized[j] === "'") {
          j += 1
          break
        }
        j += 1
      }
      tokens.push(unquoteShellToken(normalized.slice(i, j)))
      i = j
      continue
    }

    while (i < normalized.length && !/\s/.test(normalized[i]!)) {
      const ch = normalized[i]!
      if (ch === "'" || ch === '"') {
        const quote = ch
        let j = i + 1
        while (j < normalized.length) {
          if (quote === '"' && normalized[j] === '\\' && j + 1 < normalized.length) {
            j += 2
            continue
          }
          if (normalized[j] === quote) {
            j += 1
            break
          }
          j += 1
        }
        buf += unquoteShellToken(normalized.slice(i, j))
        i = j
      } else if (ch === '\\' && i + 1 < normalized.length) {
        buf += normalized[i + 1]
        i += 2
      } else {
        buf += ch
        i += 1
      }
    }
    if (buf.length > 0) tokens.push(buf)
  }
  return tokens
}

function extractSessionFromCookieString(cookieStr: string): string | undefined {
  const pairs = cookieStr
    .split(';')
    .map(part => part.trim())
    .filter(Boolean)

  for (const name of SESSION_COOKIE_NAMES) {
    for (const pair of pairs) {
      const eq = pair.indexOf('=')
      if (eq === -1) continue
      const k = pair.slice(0, eq).trim()
      const v = pair.slice(eq + 1).trim()
      if (k === name && v) {
        return decodeURIComponentIfSafe(v)
      }
    }
  }

  // If the pasted cookie string had `k=v` pairs without a known name, keep the raw cookie string
  // so downstream requests can still forward it verbatim.
  if (pairs.some(p => p.includes('='))) {
    return cookieStr.trim()
  }
  return undefined
}

function decodeURIComponentIfSafe(value: string): string {
  try {
    return value.includes('%') ? decodeURIComponent(value) : value
  } catch {
    return value
  }
}

function extractWorkspaceFromUrl(urlStr: string): { workspaceId?: string; apiBase?: string } {
  try {
    const parsed = new URL(urlStr)
    const match = /\/workspaces\/([^/?#\s]+)/.exec(parsed.pathname)
    const apiBase = parsed.origin.includes('open-design.ai')
      ? parsed.origin.replace('://open-design.ai', '://amr-api.open-design.ai')
      : parsed.origin
    return {
      ...(match?.[1] ? { workspaceId: decodeURIComponentIfSafe(match[1]) } : {}),
      apiBase,
    }
  } catch {
    return {}
  }
}

/**
 * Parse a pasted DevTools `Copy as cURL`, raw Cookie header, JSON snippet, or bare session token.
 */
export function parseQuotaImportInput(raw: string): ParsedQuotaImport {
  const trimmed = raw.trim()
  if (!trimmed) return { sourceFormat: 'empty' }

  // 1. JSON payload
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>
      const sessionToken = typeof obj.sessionToken === 'string'
        ? obj.sessionToken.trim()
        : typeof obj.token === 'string'
          ? obj.token.trim()
          : typeof obj.cookie === 'string'
            ? extractSessionFromCookieString(obj.cookie)
            : undefined
      const workspaceId = typeof obj.workspaceId === 'string' ? obj.workspaceId.trim() : undefined
      const quotaUrl = typeof obj.quotaUrl === 'string' ? obj.quotaUrl.trim() : undefined
      return {
        ...(sessionToken ? { sessionToken } : {}),
        ...(workspaceId ? { workspaceId } : {}),
        ...(quotaUrl ? { quotaUrl } : {}),
        sourceFormat: 'json',
      }
    } catch {
      // fall through
    }
  }

  // 2. Copy as cURL
  if (/^curl(?:\.exe)?\s+/i.test(trimmed)) {
    const tokens = tokenizeCurl(trimmed)
    let cookieValue: string | undefined
    let bearerValue: string | undefined
    let urlValue: string | undefined

    for (let i = 0; i < tokens.length; i += 1) {
      const tok = tokens[i]!
      if ((tok === '-H' || tok === '--header') && i + 1 < tokens.length) {
        const header = tokens[i + 1]!
        i += 1
        const colon = header.indexOf(':')
        if (colon !== -1) {
          const name = header.slice(0, colon).trim().toLowerCase()
          const val = header.slice(colon + 1).trim()
          if (name === 'cookie') cookieValue = val
          else if (name === 'authorization' && /^bearer\s+/i.test(val)) {
            bearerValue = val.replace(/^bearer\s+/i, '').trim()
          }
        }
      } else if ((tok === '-b' || tok === '--cookie') && i + 1 < tokens.length) {
        cookieValue = tokens[i + 1]
        i += 1
      } else if (/^https?:\/\//i.test(tok) && !urlValue) {
        urlValue = tok
      }
    }

    const sessionToken = (cookieValue ? extractSessionFromCookieString(cookieValue) : undefined) ?? bearerValue
    const urlInfo = urlValue ? extractWorkspaceFromUrl(urlValue) : {}
    return {
      ...(sessionToken ? { sessionToken } : {}),
      ...(urlInfo.workspaceId ? { workspaceId: urlInfo.workspaceId } : {}),
      ...(urlInfo.apiBase ? { quotaApiBaseUrl: urlInfo.apiBase } : {}),
      sourceFormat: 'curl',
    }
  }

  // 3. Raw Cookie header (`cookie: ...` or `k=v; k2=v2`)
  const withoutHeaderPrefix = trimmed.replace(/^cookie:\s*/i, '')
  if (withoutHeaderPrefix.includes('=')) {
    const sessionToken = extractSessionFromCookieString(withoutHeaderPrefix)
    if (sessionToken) {
      return { sessionToken, sourceFormat: 'cookie' }
    }
  }

  // 4. Bare token
  return {
    sessionToken: trimmed,
    sourceFormat: 'token',
  }
}

function collectWorkspacesFromPayload(payload: unknown, out: Map<string, DiscoveredWorkspace>): void {
  if (!payload || typeof payload !== 'object') return
  if (Array.isArray(payload)) {
    for (const item of payload) collectWorkspacesFromPayload(item, out)
    return
  }
  const obj = payload as Record<string, unknown>

  if (typeof obj.workspaceId === 'string' && obj.workspaceId.trim() !== '' && (
    'workspaceName' in obj || 'isDefault' in obj || 'role' in obj || 'lifecycleState' in obj
  )) {
    const id = obj.workspaceId.trim()
    const name = typeof obj.workspaceName === 'string' ? obj.workspaceName.trim() : undefined
    const isDefault = obj.isDefault === true
    if (!out.has(id)) out.set(id, { id, ...(name ? { name } : {}), ...(isDefault ? { isDefault } : {}) })
  }

  if (typeof obj.id === 'string' && obj.id.trim() !== '' && (
    'slug' in obj || 'role' in obj || 'plan' in obj || 'tier' in obj || 'workspaceName' in obj || 'name' in obj
  )) {
    const id = obj.id.trim()
    const name = typeof obj.name === 'string'
      ? obj.name.trim()
      : typeof obj.workspaceName === 'string'
        ? obj.workspaceName.trim()
        : undefined
    const isDefault = obj.isDefault === true
    if (!out.has(id)) out.set(id, { id, ...(name ? { name } : {}), ...(isDefault ? { isDefault } : {}) })
  }

  for (const key of ['workspaceId', 'defaultWorkspaceId', 'activeWorkspaceId']) {
    const val = obj[key]
    if (typeof val === 'string' && val.trim() !== '' && !out.has(val.trim())) {
      out.set(val.trim(), { id: val.trim() })
    }
  }

  for (const nestedKey of ['data', 'workspaces', 'items', 'workspace', 'activeWorkspace', 'user', 'session']) {
    if (nestedKey in obj && obj[nestedKey] && typeof obj[nestedKey] === 'object') {
      collectWorkspacesFromPayload(obj[nestedKey], out)
    }
  }
}

/**
 * Attempt to automatically discover the user's OpenDesign workspace(s) using the imported session token.
 */
export async function discoverWorkspaces(
  apiBase: string,
  sessionToken: string,
  fetchImpl: typeof fetch = resolveDirectFetch(),
  signal?: AbortSignal,
): Promise<DiscoveredWorkspace[]> {
  const base = normalizeBaseUrl(apiBase || 'https://amr-api.open-design.ai')
  const headers: Record<string, string> = {
    accept: 'application/json',
    cookie: formatSessionCookieHeader(sessionToken),
  }

  const candidatePaths = [
    '/api/v1/workspaces',
    '/api/v1/me',
    '/api/auth/get-session',
  ]

  const found = new Map<string, DiscoveredWorkspace>()
  for (const path of candidatePaths) {
    try {
      const res = await fetchImpl(`${base}${path}`, { headers, signal })
      if (!res.ok) continue
      const payload: unknown = await res.json().catch(() => undefined)
      collectWorkspacesFromPayload(payload, found)
      if (found.size > 0) break
    } catch {
      // try next candidate endpoint
    }
  }

  return [...found.values()].sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)))
}
