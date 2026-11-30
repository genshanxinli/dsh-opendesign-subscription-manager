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
