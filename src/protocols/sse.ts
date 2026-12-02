import { LlmError } from '@deepseek-ai/dsh-llm'
import type { BuiltinLlmFailureCode, ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm'

export interface SseEvent {
  event?: string
  data: string
}

export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncGenerator<SseEvent> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let eventName: string | undefined
  let dataLines: string[] = []

  const flush = (): SseEvent | undefined => {
    if (dataLines.length === 0) {
      eventName = undefined
      return undefined
    }
    const ev: SseEvent = {
      ...(eventName ? { event: eventName } : {}),
      data: dataLines.join('\n'),
    }
    eventName = undefined
    dataLines = []
    return ev
  }

  try {
    while (true) {
      if (signal?.aborted) break
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })

      let idx: number
      while ((idx = buffer.indexOf('\n')) !== -1) {
        let line = buffer.slice(0, idx)
        buffer = buffer.slice(idx + 1)
        if (line.endsWith('\r')) line = line.slice(0, -1)

        if (line === '') {
          const ev = flush()
          if (ev) yield ev
          continue
        }
        if (line.startsWith(':')) continue
        const colon = line.indexOf(':')
        const field = colon === -1 ? line : line.slice(0, colon)
        let val = colon === -1 ? '' : line.slice(colon + 1)
        if (val.startsWith(' ')) val = val.slice(1)
        if (field === 'event') eventName = val
        else if (field === 'data') dataLines.push(val)
      }
    }

    buffer += decoder.decode()
    if (buffer.length > 0) {
      for (const rawLine of buffer.split(/\r?\n/)) {
        if (rawLine === '') {
          const ev = flush()
          if (ev) yield ev
        } else if (rawLine.startsWith('data:')) {
          let val = rawLine.slice(5)
          if (val.startsWith(' ')) val = val.slice(1)
          dataLines.push(val)
        }
      }
    }
    const last = flush()
    if (last) yield last
  } finally {
    reader.releaseLock()
  }
}

export function parseRetryAfterMs(headers: Headers): number | undefined {
  const retryAfterMs = headers.get('retry-after-ms')
  if (retryAfterMs) {
    const num = Number(retryAfterMs)
    if (Number.isFinite(num) && num > 0) return num
  }
  const retryAfter = headers.get('retry-after')
  if (!retryAfter) return undefined
  const seconds = Number(retryAfter)
  if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000
  const dateMs = Date.parse(retryAfter)
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now()
    if (delta > 0) return delta
  }
  return undefined
}

export function mapHttpFailureCode(status: number): BuiltinLlmFailureCode {
  if (status === 401 || status === 403) return 'AUTH'
  if (status === 429) return 'RATE_LIMIT'
  if (status === 402) return 'QUOTA_EXCEEDED' as BuiltinLlmFailureCode
  if (status === 413) return 'CONTEXT_LENGTH_EXCEEDED' as BuiltinLlmFailureCode
  if (status >= 500) return 'SERVER_ERROR' as BuiltinLlmFailureCode
  return 'PROVIDER_ERROR' as BuiltinLlmFailureCode
}

export async function throwHttpLlmError(res: Response, label: string): Promise<never> {
  const retryAfterMs = parseRetryAfterMs(res.headers)
  let detail = `${res.status} ${res.statusText}`.trim()
  try {
    const text = await res.text()
    if (text) {
      try {
        const json = JSON.parse(text) as { error?: { message?: string } | string; message?: string }
        const msg = typeof json.error === 'string'
          ? json.error
          : json.error?.message ?? json.message
        if (msg) detail = `${res.status}: ${msg}`
      } catch {
        detail = `${res.status}: ${text.slice(0, 300)}`
      }
    }
  } catch {
    // ignore body read failures
  }
  const code = mapHttpFailureCode(res.status)
  throw new LlmError(`${label} failed (${detail})`, code, {
    status: res.status,
    ...(retryAfterMs === undefined ? {} : { providerRetryAfterMs: retryAfterMs }),
  })
}

export function flattenText(blocks: readonly ContentBlock[]): string {
  const parts: string[] = []
  for (const block of blocks) {
    if (block.type === 'text') parts.push(block.text)
  }
  return parts.join('\n')
}

export function collectSystemText(options: Pick<GenerateOptions, 'system' | 'messages'>): string | undefined {
  const parts: string[] = []
  if (options.system?.trim()) parts.push(options.system)
  for (const msg of options.messages) {
    if (msg.role === 'system') {
      const txt = flattenText(msg.content)
      if (txt) parts.push(txt)
    }
  }
  return parts.length > 0 ? parts.join('\n\n') : undefined
}

export interface UpstreamCostMeta {
  readonly cost?: number
  readonly currency?: string
  readonly requestId?: string
  readonly costBreakdown?: {
    readonly input?: number
    readonly cacheRead?: number
    readonly cacheWrite?: number
    readonly output?: number
  }
}

function parseCostNum(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    if (Number.isFinite(n) && n >= 0) return n
  }
  return undefined
}

export function extractUsageCost(usageObj: unknown, requestId?: string): UpstreamCostMeta | undefined {
  if (!usageObj || typeof usageObj !== 'object' || Array.isArray(usageObj)) {
    return requestId ? { requestId } : undefined
  }
  const u = usageObj as Record<string, unknown>
  const details = (u.cost_details && typeof u.cost_details === 'object' && !Array.isArray(u.cost_details))
    ? u.cost_details as Record<string, unknown>
    : undefined

  const cost = parseCostNum(u.cost)
    ?? parseCostNum(u.total_cost)
    ?? parseCostNum(u.credits_used)
    ?? parseCostNum(details?.upstream_inference_cost)
    ?? parseCostNum(details?.total_cost)

  const input = parseCostNum(details?.input_cost ?? details?.upstream_inference_prompt_cost)
  const output = parseCostNum(details?.output_cost ?? details?.upstream_inference_completions_cost)
  const cacheRead = parseCostNum(details?.cache_read_cost)
  const cacheWrite = parseCostNum(details?.cache_write_cost)
  const currency = typeof u.currency === 'string' && u.currency.trim() !== '' ? u.currency.trim() : undefined

  const hasBreakdown = input !== undefined || output !== undefined || cacheRead !== undefined || cacheWrite !== undefined
  if (cost === undefined && !hasBreakdown && !requestId) return undefined

  return {
    ...(cost !== undefined ? { cost } : {}),
    ...(currency ? { currency } : {}),
    ...(requestId ? { requestId } : {}),
    ...(hasBreakdown
      ? {
          costBreakdown: {
            ...(input !== undefined ? { input } : {}),
            ...(cacheRead !== undefined ? { cacheRead } : {}),
            ...(cacheWrite !== undefined ? { cacheWrite } : {}),
            ...(output !== undefined ? { output } : {}),
          },
        }
      : {}),
  }
}

export function extractHeaderMeta(headers: Headers): UpstreamCostMeta | undefined {
  const cost = parseCostNum(headers.get('x-cost'))
    ?? parseCostNum(headers.get('x-usage-cost'))
    ?? parseCostNum(headers.get('x-request-cost'))
    ?? parseCostNum(headers.get('x-credits-used'))
    ?? parseCostNum(headers.get('x-opendesign-cost'))
  const currency = headers.get('x-cost-currency')?.trim() || undefined
  const requestId = headers.get('x-request-id')?.trim()
    || headers.get('request-id')?.trim()
    || undefined

  if (cost === undefined && !requestId) return undefined
  return {
    ...(cost !== undefined ? { cost } : {}),
    ...(currency ? { currency } : {}),
    ...(requestId ? { requestId } : {}),
  }
}

export function isRetryableFailoverError(error: unknown): boolean {
  if (error instanceof LlmError) {
    const status = error.failure.status
    if (status === 429 || status === 401 || status === 402 || status === 403) return true
    if (status !== undefined && status >= 500) return true
    return error.failure.code === 'RATE_LIMIT' || error.failure.code === 'AUTH'
  }
  if (error instanceof DOMException && error.name === 'AbortError') return false
  return true
}

const MAX_TRANSIENT_RETRY_DELAY_MS = 10_000
const DEFAULT_PROXY_RESET_RETRY_DELAY_MS = 1200
const DEFAULT_NETWORK_RESET_RETRY_DELAY_MS = 1000

const PROBE_DELAY_RE = /next\s+probe\s*\+\s*(\d+(?:\.\d+)?)\s*(ms|s)\b/i
const PROXY_TRANSIENT_RE = /\b(?:acp-proxy|upstream-reset|upstream\s+reset|circuit\s+open|bad\s+gateway|gateway\s+timeout)\b/i
const CONCURRENCY_TRANSIENT_RE = /(?:concurren|parallel|too\s+many\s+(?:active|in-?flight|concurrent)\s+(?:requests|sessions))/i
const NETWORK_RESET_RE = /\b(?:fetch\s+failed|econnreset|etimedout|epipe|socket\s+hang\s+up|other\s+side\s+closed|connection\s+reset)\b/i

/**
 * Extract a short retry delay (in ms) for transient proxy circuit-open / upstream-reset
 * or idle socket reset errors, so callers can recover automatically without failing the turn.
 */
export function extractTransientRetryDelayMs(error: unknown): number | undefined {
  if (error instanceof DOMException && error.name === 'AbortError') return undefined
  if (error instanceof LlmError) {
    if (error.failure.code === 'ABORTED') return undefined
    const msg = error.message || ''
    const probeMatch = PROBE_DELAY_RE.exec(msg)
    if (probeMatch) {
      const rawValue = Number(probeMatch[1])
      if (Number.isFinite(rawValue) && rawValue >= 0) {
        const unit = probeMatch[2]?.toLowerCase()
        const baseMs = unit === 'ms' ? rawValue : rawValue * 1000
        return Math.min(MAX_TRANSIENT_RETRY_DELAY_MS, Math.max(300, Math.round(baseMs) + 200))
      }
    }
    const status = error.failure.status
    if (status === 429 && CONCURRENCY_TRANSIENT_RE.test(msg)) {
      const retryAfter = error.failure.providerRetryAfterMs
      if (retryAfter !== undefined && retryAfter > 0 && retryAfter <= MAX_TRANSIENT_RETRY_DELAY_MS) {
        return Math.min(MAX_TRANSIENT_RETRY_DELAY_MS, Math.max(300, retryAfter + 100))
      }
      return 1500
    }
    if (status === 502 || status === 503 || status === 504) {
      const retryAfter = error.failure.providerRetryAfterMs
      if (retryAfter !== undefined && retryAfter > 0 && retryAfter <= MAX_TRANSIENT_RETRY_DELAY_MS) {
        return Math.min(MAX_TRANSIENT_RETRY_DELAY_MS, Math.max(300, retryAfter + 100))
      }
      if (status === 503 || PROXY_TRANSIENT_RE.test(msg)) {
        return DEFAULT_PROXY_RESET_RETRY_DELAY_MS
      }
    }
    return undefined
  }
  if (error instanceof Error) {
    const causeMsg = error.cause instanceof Error ? error.cause.message : ''
    const combined = `${error.message} ${causeMsg}`
    if (NETWORK_RESET_RE.test(combined)) {
      return DEFAULT_NETWORK_RESET_RETRY_DELAY_MS
    }
  }
  return undefined
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new LlmError('Request aborted', 'ABORTED'))
  }
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(new LlmError('Request aborted', 'ABORTED'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, Math.max(0, ms))
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
