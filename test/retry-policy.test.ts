import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Config, readPluginOptions, type PluginOptions } from '../src/config.ts'
import { QuotaManager } from '../src/quota.ts'
import { SubscriptionRouter } from '../src/router.ts'
import { OpenDesignLlmAdapter } from '../src/adapter.ts'

function makeOptions(overrides: Partial<PluginOptions> = {}): PluginOptions {
  return {
    providerName: 'OpenDesign',
    defaultBaseUrl: 'https://amr-link.open-design.ai/v1',
    defaultProtocol: 'openai-completions',
    quotaApiBaseUrl: 'https://amr-api.open-design.ai',
    cacheTtlMs: 300_000,
    cooldownBaseMs: 60_000,
    cooldownMaxMs: 900_000,
    quotaPollIntervalMs: 120_000,
    defaultModels: [{ id: 'fallback-model', name: 'Fallback Model' }],
    subscriptions: [
      { id: 's1', name: 'Sub 1', enabled: true, apiKeyRef: 'K1', weight: 100 },
    ],
    ...overrides,
  }
}

function makeAdapter(options: PluginOptions): OpenDesignLlmAdapter {
  const quotaManager = new QuotaManager({ resolveSecret: async () => 'sk-1' })
  const router = new SubscriptionRouter({ quotaManager })
  return new OpenDesignLlmAdapter({
    getOptions: () => options,
    resolveSecret: async () => 'sk-1',
    quotaManager,
    router,
  })
}

describe('provider retry policy', () => {
  it('leaves the runtime default in place when nothing is configured', () => {
    assert.equal(makeAdapter(makeOptions()).providerRetryPolicy('opendesign'), undefined)
  })

  it('resolves unbounded retries for mode "always"', () => {
    const policy = makeAdapter(makeOptions({ retryPolicy: { mode: 'always' } })).providerRetryPolicy('opendesign')
    assert.deepEqual(policy, {
      mode: 'always',
      initialDelayMs: 500,
      maxDelayMs: 10_000,
      jitterRatio: 0.1,
    })
  })

  it('passes an explicit normal maxRetries through', () => {
    const policy = makeAdapter(makeOptions({ retryPolicy: { mode: 'normal', maxRetries: 20 } }))
      .providerRetryPolicy('opendesign')
    assert.equal(policy?.mode, 'normal')
    assert.equal(policy.mode === 'normal' ? policy.maxRetries : undefined, 20)
  })

  it('keeps custom backoff bounds', () => {
    const policy = makeAdapter(makeOptions({
      retryPolicy: { mode: 'always', backoff: { initialDelayMs: 1_000, maxDelayMs: 30_000, jitterRatio: 0 } },
    })).providerRetryPolicy('opendesign')
    assert.deepEqual(policy, {
      mode: 'always',
      initialDelayMs: 1_000,
      maxDelayMs: 30_000,
      jitterRatio: 0,
    })
  })

  it('degrades to the runtime default and warns on an unusable policy', () => {
    const warnings: string[] = []
    const options = makeOptions({ retryPolicy: { mode: 'always', bogus: true } as never })
    const quotaManager = new QuotaManager({ resolveSecret: async () => 'sk-1' })
    const router = new SubscriptionRouter({ quotaManager })
    const adapter = new OpenDesignLlmAdapter({
      getOptions: () => options,
      resolveSecret: async () => 'sk-1',
      quotaManager,
      router,
      onLog: (level, message) => {
        if (level === 'warn') warnings.push(message)
      },
    })
    assert.equal(adapter.providerRetryPolicy('opendesign'), undefined)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /invalid retryPolicy ignored/)
  })

  it('reads retryPolicy out of the live volatile configuration', () => {
    const parsed = Config({ retryPolicy: { mode: 'always' } })
    const options = readPluginOptions(parsed)
    assert.deepEqual(options.retryPolicy, {
      mode: 'always',
      backoff: { initialDelayMs: 500, maxDelayMs: 10_000, jitterRatio: 0.1 },
    })
    assert.equal(readPluginOptions(Config({})).retryPolicy, undefined)
  })
})
