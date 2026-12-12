import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { createGzip } from 'node:zlib'
import { directFetch, resolveDirectFetch } from '../src/http-client.ts'

function startServer(handler: http.RequestListener): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer(handler)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      })
    })
  })
}

test('performs a GET and parses JSON without globalThis.fetch', async () => {
  const originalFetch = globalThis.fetch
  let called = false
  globalThis.fetch = (() => {
    called = true
    throw new Error('global fetch must not be used')
  }) as typeof fetch
  const server = await startServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ data: [{ id: 'a' }, { id: 'b' }], path: req.url }))
  })
  try {
    const res = await directFetch(`${server.url}/models`, { headers: { authorization: 'Bearer x' } })
    assert.equal(res.ok, true)
    assert.equal(res.status, 200)
    const body = await res.json() as { data: unknown[]; path: string }
    assert.equal(body.data.length, 2)
    assert.equal(body.path, '/models')
    assert.equal(called, false)
  } finally {
    globalThis.fetch = originalFetch
    await server.close()
  }
})

test('sends request headers and reads response headers case-insensitively', async () => {
  let seenAuth: string | undefined
  let seenApiKey: string | undefined
  const server = await startServer((req, res) => {
    seenAuth = req.headers.authorization as string | undefined
    seenApiKey = req.headers['x-api-key'] as string | undefined
    res.writeHead(200, { 'X-Custom-Header': 'Value', 'content-type': 'application/json' })
    res.end('{}')
  })
  try {
    const res = await directFetch(`${server.url}/models`, {
      headers: { Authorization: 'Bearer secret', 'X-Api-Key': 'key-1' },
    })
    assert.equal(seenAuth, 'Bearer secret')
    assert.equal(seenApiKey, 'key-1')
    assert.equal(res.headers.get('x-custom-header'), 'Value')
    assert.equal(res.headers.get('X-CUSTOM-HEADER'), 'Value')
    assert.equal(res.headers.has('x-custom-header'), true)
    assert.equal(res.headers.get('missing'), null)
  } finally {
    await server.close()
  }
})

test('surfaces non-2xx responses as ok=false with status and text', async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'unauthorized' }))
  })
  try {
    const res = await directFetch(`${server.url}/models`)
    assert.equal(res.ok, false)
    assert.equal(res.status, 401)
    assert.match(await res.text(), /unauthorized/)
  } finally {
    await server.close()
  }
})

test('decodes gzip response bodies', async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(200, { 'content-encoding': 'gzip', 'content-type': 'application/json' })
    const gzip = createGzip()
    gzip.pipe(res)
    gzip.end(JSON.stringify({ data: [{ id: 'gz' }] }))
  })
  try {
    const res = await directFetch(`${server.url}/models`)
    const body = await res.json() as { data: Array<{ id: string }> }
    assert.equal(body.data[0]?.id, 'gz')
  } finally {
    await server.close()
  }
})

test('follows redirects and drops the body for 303', async () => {
  const seenMethods: string[] = []
  const server = await startServer((req, res) => {
    seenMethods.push(`${req.method} ${req.url}`)
    if (req.url === '/start') {
      res.writeHead(303, { location: '/final' })
      res.end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
  })
  try {
    const res = await directFetch(`${server.url}/start`, { method: 'POST', body: '{"x":1}' })
    assert.equal(res.status, 200)
    assert.deepEqual(seenMethods, ['POST /start', 'GET /final'])
    assert.deepEqual(await res.json(), { ok: true })
  } finally {
    await server.close()
  }
})

test('exposes the body as a web ReadableStream for SSE consumers', async () => {
  const server = await startServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write('data: {"delta":"a"}\n\n')
    res.end('data: [DONE]\n\n')
  })
  try {
    const res = await directFetch(`${server.url}/chat/completions`, { method: 'POST', body: '{}' })
    assert.ok(res.body)
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let text = ''
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
    assert.match(text, /\[DONE\]/)
  } finally {
    await server.close()
  }
})

test('rejects when the request is aborted', async () => {
  const server = await startServer((req, res) => {
    req.on('close', () => res.destroy())
  })
  try {
    const controller = new AbortController()
    const pending = directFetch(`${server.url}/slow`, { signal: controller.signal })
    controller.abort()
    await assert.rejects(pending)
  } finally {
    await server.close()
  }
})

test('resolveDirectFetch keeps an injected implementation and defaults to directFetch', () => {
  const injected = (async () => { throw new Error('injected') }) as unknown as typeof fetch
  assert.equal(resolveDirectFetch(injected), injected)
  assert.equal(resolveDirectFetch(), directFetch as unknown as typeof fetch)
})

test('lazily creates the web body so text()/json() still see every byte', async () => {
  const payload = { data: [{ id: 'lazy' }], size: 42 }
  const server = await startServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(payload))
  })
  try {
    const res = await directFetch(`${server.url}/models`)
    // Accessing the stream first used to drain the socket before text() ran.
    assert.ok(res.body)
    assert.deepEqual(await res.json(), payload)
    assert.equal(await res.text(), JSON.stringify(payload))
  } finally {
    await server.close()
  }
})

test('keeps concurrent responses independent (regression: stolen chunks)', async () => {
  const server = await startServer((req, res) => {
    const isWallet = req.url === '/wallet'
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify(isWallet
      ? { balanceUsd: '-0.0095', workspaceId: 'ws-1' }
      : { schemaVersion: 1, balanceUsd: '-0.0095', codingPlan: { tier: 'pro' } }))
  })
  try {
    const [wallet, preflight] = await Promise.all([
      directFetch(`${server.url}/wallet`),
      directFetch(`${server.url}/preflight`),
    ])
    const [walletText, preflightText] = await Promise.all([wallet.text(), preflight.text()])
    assert.ok(walletText.length > 0)
    assert.ok(preflightText.length > 0)
    assert.equal(JSON.parse(walletText).workspaceId, 'ws-1')
    assert.equal(JSON.parse(preflightText).schemaVersion, 1)
  } finally {
    await server.close()
  }
})
