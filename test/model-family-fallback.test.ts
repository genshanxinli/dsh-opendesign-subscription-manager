import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  lookupFallbackModelMetadata,
  lookupFallbackPricing,
  type PluginOptions,
} from '../src/config.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import { OpenDesignLlmAdapter } from '../src/adapter.ts'

function makeStaleYamlOptions(): PluginOptions {
  // Simulates an outdated cordis.patch.yml snapshot that only has the original 3 models
  // (missing deepseek-v4.1-flash-1214 and deepseek-v4.1-flash-eco).
  return {
    providerName: 'OpenDesign',
    defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
    defaultProtocol: 'openai-completions',
    quotaApiBaseUrl: 'https://amr-api.open-design.ai',
    cacheTtlMs: 300_000,
    cooldownBaseMs: 60_000,
    cooldownMaxMs: 900_000,
    quotaPollIntervalMs: 120_000,
    defaultModels: [
      {
        id: 'deepseek-v4.1-flash',
        name: 'DeepSeek V4.1 Flash',
        contextWindow: 1048000,
        maxTokens: 128000,
        supportsImages: true,
        reasoningEfforts: ['off', 'low', 'medium', 'high', 'max'],
      },
      {
        id: 'claude-sonnet-4-5',
        name: 'Claude Sonnet 4.5',
        protocol: 'anthropic-messages',
        contextWindow: 200000,
        maxTokens: 16384,
      },
      {
        id: 'gpt-5',
        name: 'GPT-5',
        protocol: 'openai-responses',
        contextWindow: 272000,
        maxTokens: 32768,
      },
    ],
    subscriptions: [
      { id: 'sub-1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
    ],
  }
}

describe('Model family & prefix metadata fallback', () => {
  it('inherits 128K maxTokens and 1M contextWindow for dated/variant DeepSeek flash models even with stale defaultModels', async () => {
    const options = makeStaleYamlOptions()
    const qm = new QuotaManager({ resolveSecret: async () => 'sk-1' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: async () =>
        Response.json({
          data: [
            { id: 'deepseek-v4.1-flash-1214' },
            { id: 'deepseek-v4.1-flash-eco' },
            { id: 'deepseek-v4.1-flash-20270115' },
          ],
        }),
    })

    const listed = await adapter.listModels('opendesign')
    assert.ok(listed.some(m => m.id === 'deepseek-v4.1-flash-1214'))
    assert.ok(listed.some(m => m.id === 'deepseek-v4.1-flash-20270115'))

    for (const id of ['deepseek-v4.1-flash-1214', 'deepseek-v4.1-flash-eco', 'deepseek-v4.1-flash-20270115']) {
      const resolved = await adapter.resolveModel('opendesign', id)
      assert.equal(resolved.defaultMaxTokens, 128000, `${id} should inherit defaultMaxTokens=128000`)
      assert.equal(resolved.context?.contextWindow, 1048000, `${id} should inherit contextWindow=1048000`)
    }
  })

  it('preserves explicit remote max_output_tokens over family fallback', async () => {
    const options = makeStaleYamlOptions()
    const qm = new QuotaManager({ resolveSecret: async () => 'sk-1' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      fetchImpl: async () =>
        Response.json({
          data: [
            { id: 'deepseek-v4.1-flash-1214', max_output_tokens: 64000, context_window: 512000 },
          ],
        }),
    })

    const resolved = await adapter.resolveModel('opendesign', 'deepseek-v4.1-flash-1214')
    assert.equal(resolved.defaultMaxTokens, 64000)
    assert.equal(resolved.context?.contextWindow, 512000)
  })

  it('propagates user-configured base model overrides to dated variants via prefix matching', () => {
    const meta = lookupFallbackModelMetadata('deepseek-v4.1-flash-1214', [
      { id: 'deepseek-v4.1-flash', maxTokens: 96000, contextWindow: 1000000 },
    ])
    assert.equal(meta?.maxTokens, 96000)
    assert.equal(meta?.contextWindow, 1000000)
  })

  it('resolves fallback pricing for dated/variant model IDs via longest prefix match', () => {
    const p1214 = lookupFallbackPricing('deepseek-v4.1-flash-1214')
    const pFuture = lookupFallbackPricing('deepseek-v4.1-flash-20270115')
    assert.deepEqual(p1214, { inputPer1M: 0.3, cacheReadPer1M: 0.006, cacheWritePer1M: 0.3, outputPer1M: 1.2, currency: 'USD' })
    assert.deepEqual(pFuture, p1214)
    assert.equal(lookupFallbackPricing('unknown-brand-model-1'), undefined)
  })

  it('logs a deduplicated warning for unknown models without maxTokens and adds no phantom models', async () => {
    const warnings: string[] = []
    const options: PluginOptions = {
      ...makeStaleYamlOptions(),
      defaultModels: [],
    }
    const qm = new QuotaManager({ resolveSecret: async () => 'sk-1' })
    const router = new SubscriptionRouter({ quotaManager: qm })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager: qm,
      router,
      onLog: (level, msg) => {
        if (level === 'warn') warnings.push(msg)
      },
      fetchImpl: async () => Response.json({ data: [{ id: 'mystery-llm-x1' }] }),
    })

    const list = await adapter.listModels('opendesign')
    assert.deepEqual(list.map(m => m.id), ['mystery-llm-x1'])
    assert.equal(warnings.filter(w => w.includes('mystery-llm-x1')).length, 1)

    // Refreshing again should not spam duplicate warnings for the same model
    await adapter.refreshModels()
    assert.equal(warnings.filter(w => w.includes('mystery-llm-x1')).length, 1)
  })
})
