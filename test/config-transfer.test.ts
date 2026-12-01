import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  CONFIG_EXPORT_FORMAT,
  CONFIG_EXPORT_VERSION,
  buildConfigExportBundle,
  parseConfigImportBundle,
} from '../src/config-transfer.ts'
import { DEFAULT_OPENDESIGN_MODELS, type PluginOptions } from '../src/config.ts'
import { registerHttpApi } from '../src/http-api.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import type { OpenDesignLlmAdapter } from '../src/adapter.ts'

function makeSampleOptions(): PluginOptions {
  return {
    providerName: 'OpenDesign Pro',
    defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
    defaultProtocol: 'openai-completions',
    quotaApiBaseUrl: 'https://amr-api.open-design.ai',
    cacheTtlMs: 180_000,
    cooldownBaseMs: 30_000,
    cooldownMaxMs: 600_000,
    quotaPollIntervalMs: 60_000,
    usageTrackingEnabled: true,
    usageLogDir: '/tmp/od-usage',
    usageRetentionDays: 14,
    usageMaxRecords: 5000,
    defaultModels: DEFAULT_OPENDESIGN_MODELS,
    subscriptions: [
      {
        id: 'sub-1',
        name: 'Primary Account',
        enabled: true,
        apiKeyRef: 'OPENDESIGN_SUB_1_KEY',
        sessionTokenRef: 'OPENDESIGN_SUB_1_SESSION',
        workspaceId: 'ws_123',
        weight: 200,
        protocol: 'anthropic-messages',
      },
      {
        id: 'sub-2',
        name: 'Backup Account',
        enabled: false,
        apiKeyRef: 'OPENDESIGN_SUB_2_KEY',
        weight: 50,
      },
    ],
  }
}

describe('config-transfer', () => {
  it('exports full config bundle including subscriptions and resolved secrets', async () => {
    const secrets: Record<string, string> = {
      OPENDESIGN_SUB_1_KEY: 'sk-secret-1',
      OPENDESIGN_SUB_1_SESSION: 'sess-token-1',
    }
    const opts = makeSampleOptions()
    const bundle = await buildConfigExportBundle(opts, async ref => secrets[ref])

    assert.equal(bundle.format, CONFIG_EXPORT_FORMAT)
    assert.equal(bundle.version, CONFIG_EXPORT_VERSION)
    assert.ok(bundle.exportedAt)
    assert.deepEqual(bundle.config, opts)
    assert.deepEqual(bundle.credentials, {
      OPENDESIGN_SUB_1_KEY: 'sk-secret-1',
      OPENDESIGN_SUB_1_SESSION: 'sess-token-1',
    })
  })

  it('round-trips exported JSON through parseConfigImportBundle', async () => {
    const secrets: Record<string, string> = {
      OPENDESIGN_SUB_1_KEY: 'sk-secret-1',
      OPENDESIGN_SUB_1_SESSION: 'sess-token-1',
    }
    const opts = makeSampleOptions()
    const bundle = await buildConfigExportBundle(opts, async ref => secrets[ref])

    const parsed = parseConfigImportBundle(JSON.stringify(bundle))
    assert.deepEqual(parsed.config, opts)
    assert.deepEqual(parsed.credentials, secrets)
  })

  it('supports raw config object and inline subscription secrets', () => {
    const parsed = parseConfigImportBundle({
      providerName: 'Custom OD',
      subscriptions: [
        {
          id: 'my-sub',
          name: 'Inline Sub',
          apiKey: 'sk-inline-key',
          sessionToken: 'sess-inline',
          weight: 150,
        },
        {
          id: 'my-sub',
          name: 'Duplicate ID Sub',
          apiKeyRef: 'CUSTOM_KEY',
          weight: -10,
        },
      ],
    })

    assert.equal(parsed.config.providerName, 'Custom OD')
    assert.equal(parsed.config.subscriptions.length, 2)
    assert.equal(parsed.config.subscriptions[0]?.id, 'my-sub')
    assert.equal(parsed.config.subscriptions[0]?.apiKeyRef, 'OPENDESIGN_MY_SUB_KEY')
    assert.equal(parsed.config.subscriptions[0]?.sessionTokenRef, 'OPENDESIGN_MY_SUB_SESSION')
    assert.equal(parsed.config.subscriptions[1]?.id, 'my-sub-2')
    assert.equal(parsed.config.subscriptions[1]?.weight, 0)
    assert.deepEqual(parsed.credentials, {
      OPENDESIGN_MY_SUB_KEY: 'sk-inline-key',
      OPENDESIGN_MY_SUB_SESSION: 'sess-inline',
    })
  })

  it('rejects invalid format or missing config/subscriptions', () => {
    assert.throws(
      () => parseConfigImportBundle({ format: 'other-plugin', config: {} }),
      /Unsupported config format/,
    )
    assert.throws(
      () => parseConfigImportBundle({ foo: 'bar' }),
      /Invalid config file/,
    )
    assert.throws(
      () => parseConfigImportBundle('   '),
      /Config file is empty/,
    )
  })

  it('registers /api/opendesign.config.export and /api/opendesign.config.import HTTP routes', async () => {
    const routes = new Map<string, (req: Request) => Promise<Response>>()
    const secretStore = new Map<string, string>([
      ['OPENDESIGN_SUB_1_KEY', 'sk-existing-1'],
    ])
    const opts = makeSampleOptions()

    const mockCtx = {
      get: (name: string) => {
        if (name !== 'connection') return undefined
        return {
          fetch: {
            register: (entry: { path: string; fetch: (req: Request) => Promise<Response> }) => {
              routes.set(entry.path, entry.fetch)
              return () => routes.delete(entry.path)
            },
          },
        }
      },
      emit: () => {},
    }

    const quotaManager = new QuotaManager({ resolveSecret: async ref => secretStore.get(ref) })
    const router = new SubscriptionRouter({ quotaManager })
    let cacheInvalidated = 0
    const adapter = {
      listModels: async () => [],
      refreshModels: async () => [],
      invalidateModelCache: () => {
        cacheInvalidated += 1
      },
    } as unknown as OpenDesignLlmAdapter

    const dispose = registerHttpApi({
      ctx: mockCtx as never,
      getOptions: () => opts,
      quotaManager,
      router,
      adapter,
      describeSecret: async ref => ({ configured: secretStore.has(ref) }),
      resolveSecret: async ref => secretStore.get(ref),
      setSecret: async (ref, val) => {
        secretStore.set(ref, val)
      },
      unsetSecret: async (ref) => {
        secretStore.delete(ref)
      },
    })

    try {
      const exportHandler = routes.get('/api/opendesign.config.export')
      const importHandler = routes.get('/api/opendesign.config.import')
      assert.ok(exportHandler)
      assert.ok(importHandler)

      const exportRes = await exportHandler(new Request('http://localhost/api/opendesign.config.export'))
      assert.equal(exportRes.status, 200)
      assert.match(exportRes.headers.get('content-disposition') ?? '', /opendesign-config-\d{4}-\d{2}-\d{2}\.json/)
      const exportedJson = await exportRes.json() as {
        format: string
        config: PluginOptions
        credentials: Record<string, string>
      }
      assert.equal(exportedJson.format, CONFIG_EXPORT_FORMAT)
      assert.equal(exportedJson.credentials.OPENDESIGN_SUB_1_KEY, 'sk-existing-1')

      // Clear secret store and import back with an additional credential
      secretStore.clear()
      exportedJson.credentials.OPENDESIGN_SUB_2_KEY = 'sk-imported-2'

      const importRes = await importHandler(
        new Request('http://localhost/api/opendesign.config.import', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(exportedJson),
        }),
      )
      assert.equal(importRes.status, 200)
      const importBody = await importRes.json() as {
        ok: boolean
        subscriptionCount: number
        credentialCount: number
      }
      assert.equal(importBody.ok, true)
      assert.equal(importBody.subscriptionCount, 2)
      assert.equal(importBody.credentialCount, 2)
      assert.equal(secretStore.get('OPENDESIGN_SUB_1_KEY'), 'sk-existing-1')
      assert.equal(secretStore.get('OPENDESIGN_SUB_2_KEY'), 'sk-imported-2')
      assert.equal(cacheInvalidated, 1)

      // Invalid import payload returns 400
      const badRes = await importHandler(
        new Request('http://localhost/api/opendesign.config.import', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ format: 'wrong' }),
        }),
      )
      assert.equal(badRes.status, 400)
    } finally {
      dispose()
    }
  })
})
