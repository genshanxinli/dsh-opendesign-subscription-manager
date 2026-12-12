import http from 'node:http'
import https from 'node:https'
import { Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'

/**
 * A minimal `fetch`-compatible client built on `node:http` / `node:https`.
 *
 * Why this exists: the host process may install its own `globalThis.fetch`
 * replacement (for example a proxying/compression layer that rewrites or
 * tunnels outbound requests). Request paths that talk to the OpenDesign
 * catalog and account APIs must not inherit that behaviour — they are small
 * metadata calls whose failures silently empty the model catalog. Routing them
 * through this client keeps them on a plain socket with no interception.
 *
 * The surface mirrors the subset of `Response` this plugin consumes:
 * `ok`, `status`, `statusText`, `url`, `headers.get()`/`has()`/`forEach()`,
 * `text()`, `json()`, `arrayBuffer()` and `body` as a web `ReadableStream`.
 */

export interface DirectFetchInit {
  method?: string
  headers?: Record<string, string | number | undefined | null> | Array<[string, string]>
  body?: string | Uint8Array | null
  signal?: AbortSignal
  redirect?: 'follow' | 'manual' | 'error'
}

export interface DirectFetchHeaders {
  get(name: string): string | null
  has(name: string): boolean
  forEach(callback: (value: string, key: string) => void): void
  entries(): IterableIterator<[string, string]>
  keys(): IterableIterator<string>
  values(): IterableIterator<string>
  [Symbol.iterator](): IterableIterator<[string, string]>
  toJSON(): Record<string, string>
}

export interface DirectFetchResponse {
  readonly ok: boolean
  readonly status: number
  readonly statusText: string
  readonly url: string
  readonly redirected: boolean
  readonly headers: DirectFetchHeaders
  readonly body: ReadableStream<Uint8Array> | null
  text(): Promise<string>
  json(): Promise<unknown>
  arrayBuffer(): Promise<ArrayBuffer>
}

export interface DirectFetch {
  (input: string | URL, init?: DirectFetchInit): Promise<DirectFetchResponse>
}

const MAX_REDIRECTS = 5
const DEFAULT_FOLLOW_STATUSES = new Set([301, 302, 303, 307, 308])

function toHeaderRecord(
  headers: DirectFetchInit['headers'],
): Record<string, string> {
  const out: Record<string, string> = {}
  if (!headers) return out
  if (Array.isArray(headers)) {
    for (const [key, value] of headers) {
      if (value === undefined || value === null) continue
      out[key.toLowerCase()] = String(value)
    }
    return out
  }
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined || value === null) continue
    out[key.toLowerCase()] = String(value)
  }
  return out
}

function createHeaders(raw: http.IncomingHttpHeaders): DirectFetchHeaders {
  const normalized = new Map<string, string>()
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue
    normalized.set(key.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value))
  }
  const entries = (): IterableIterator<[string, string]> => normalized.entries()
  return {
    get: name => normalized.get(String(name).toLowerCase()) ?? null,
    has: name => normalized.has(String(name).toLowerCase()),
    forEach: (callback) => {
      for (const [key, value] of normalized) callback(value, key)
    },
    entries,
    keys: () => normalized.keys(),
    values: () => normalized.values(),
    [Symbol.iterator]: entries,
    toJSON: () => Object.fromEntries(normalized),
  }
}

function decodeBody(stream: Readable, encoding: string | undefined): Readable {
  const normalized = (encoding ?? '').trim().toLowerCase()
  if (normalized === 'gzip' || normalized === 'x-gzip') return stream.pipe(createGunzip())
  if (normalized === 'deflate') return stream.pipe(createInflate())
  if (normalized === 'br') return stream.pipe(createBrotliDecompress())
  return stream
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
  }
  return Buffer.concat(chunks)
}

function requestOnce(
  url: URL,
  init: DirectFetchInit,
): Promise<{ response: http.IncomingMessage; stream: Readable }> {
  const transport = url.protocol === 'http:' ? http : https
  const headers = toHeaderRecord(init.headers)
  const body = init.body
  if (body !== undefined && body !== null) {
    const buffer = typeof body === 'string' ? Buffer.from(body, 'utf8') : Buffer.from(body)
    if (headers['content-length'] === undefined) headers['content-length'] = String(buffer.length)
    return new Promise((resolve, reject) => {
      const req = transport.request(
        url,
        { method: init.method ?? 'POST', headers, signal: init.signal },
        (res) => resolve({ response: res, stream: decodeBody(res, res.headers['content-encoding']) }),
      )
      req.on('error', reject)
      req.end(buffer)
    })
  }
  return new Promise((resolve, reject) => {
    const req = transport.request(
      url,
      { method: init.method ?? 'GET', headers, signal: init.signal },
      (res) => resolve({ response: res, stream: decodeBody(res, res.headers['content-encoding']) }),
    )
    req.on('error', reject)
    req.end()
  })
}

function buildResponse(
  url: URL,
  response: http.IncomingMessage,
  stream: Readable,
): DirectFetchResponse {
  const status = response.statusCode ?? 0
  const headers = createHeaders(response.headers)
  let buffered: Buffer | undefined
  let webBody: ReadableStream<Uint8Array> | null = null
  const readBuffer = async (): Promise<Buffer> => {
    if (!buffered) buffered = await readAll(stream)
    return buffered
  }
  const result = {
    ok: status >= 200 && status < 300,
    status,
    statusText: response.statusMessage ?? '',
    url: url.toString(),
    redirected: false,
    headers,
    text: async () => (await readBuffer()).toString('utf8'),
    json: async () => JSON.parse((await readBuffer()).toString('utf8')) as unknown,
    arrayBuffer: async () => {
      const buffer = await readBuffer()
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer
    },
  }
  // `Readable.toWeb` subscribes to the node stream immediately and starts pulling
  // chunks. Building it eagerly would steal every byte from `text()`/`json()`,
  // which then resolve to an empty string and blow up JSON.parse. The body is
  // therefore created lazily, on first access, and cached afterwards.
  Object.defineProperty(result, 'body', {
    enumerable: true,
    configurable: true,
    get: () => {
      if (!webBody) webBody = Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>
      return webBody
    },
  })
  return result as DirectFetchResponse
}

/**
 * Perform one HTTP(S) request without going through `globalThis.fetch`.
 */
export const directFetch: DirectFetch = async function directFetchImpl(
  input: string | URL,
  init: DirectFetchInit = {},
): Promise<DirectFetchResponse> {
  const redirectMode = init.redirect ?? 'follow'
  let url = typeof input === 'string' ? new URL(input) : new URL(input.toString())
  let method = (init.method ?? 'GET').toUpperCase()
  let body = init.body

  for (let hop = 0; ; hop += 1) {
    const { response, stream } = await requestOnce(url, { ...init, method, body })
    const status = response.statusCode ?? 0
    const location = response.headers.location
    if (
      redirectMode === 'follow'
      && location
      && DEFAULT_FOLLOW_STATUSES.has(status)
      && hop < MAX_REDIRECTS
    ) {
      stream.resume()
      if (status === 303 || ((status === 301 || status === 302) && method === 'POST')) {
        method = 'GET'
        body = null
      }
      url = new URL(location, url)
      continue
    }
    if (redirectMode === 'error' && location && DEFAULT_FOLLOW_STATUSES.has(status)) {
      stream.resume()
      throw new Error(`unexpected redirect to ${location}`)
    }
    return buildResponse(url, response, stream)
  }
}

/** Alias kept for readability at call sites that previously used `fetch`. */
export const nodeFetch = directFetch

/**
 * Pick the HTTP implementation for outbound catalog/account calls.
 * An explicitly injected implementation always wins, so tests and host
 * integration code can override this client.
 */
export function resolveDirectFetch(impl?: typeof fetch): typeof fetch {
  if (impl) return impl
  return directFetch as unknown as typeof fetch
}
