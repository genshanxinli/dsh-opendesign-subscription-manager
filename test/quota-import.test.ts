import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { discoverWorkspaces, parseQuotaImportInput } from '../src/quota-import.ts'

describe('quota-import', () => {
  it('parses Chrome/Firefox Copy as cURL with -H cookie and extracts workspaceId from URL', () => {
    const curl = [
      "curl 'https://amr-api.open-design.ai/api/v1/workspaces/ws_98765/wallet/balance' \\",
      "  -H 'accept: application/json' \\",
      "  -H 'cookie: foo=bar; __Secure-better-auth.session_token=tok_abc%2B123; theme=dark'",
    ].join('\n')

    const parsed = parseQuotaImportInput(curl)
    assert.equal(parsed.sourceFormat, 'curl')
    assert.equal(parsed.sessionToken, 'tok_abc+123')
    assert.equal(parsed.workspaceId, 'ws_98765')
    assert.equal(parsed.quotaApiBaseUrl, 'https://amr-api.open-design.ai')
  })

  it('parses cURL using -b cookie flag', () => {
    const curl = `curl 'https://open-design.ai/cloud/billing' -b '__Secure-better-auth.session_token=sess_xyz'`
    const parsed = parseQuotaImportInput(curl)
    assert.equal(parsed.sourceFormat, 'curl')
    assert.equal(parsed.sessionToken, 'sess_xyz')
    assert.equal(parsed.quotaApiBaseUrl, 'https://amr-api.open-design.ai')
  })

  it('parses raw cookie header and bare token', () => {
    const cookieRes = parseQuotaImportInput('cookie: a=1; __Secure-better-auth.session_token=raw_tok_1; b=2')
    assert.equal(cookieRes.sourceFormat, 'cookie')
    assert.equal(cookieRes.sessionToken, 'raw_tok_1')

    const bareRes = parseQuotaImportInput('bare_token_value')
    assert.equal(bareRes.sourceFormat, 'token')
    assert.equal(bareRes.sessionToken, 'bare_token_value')
  })

  it('auto-discovers workspaces from real OpenDesign items shape', async () => {
    const list = await discoverWorkspaces(
      'https://amr-api.open-design.ai',
      'sess_tok_with_padding=',
      async (url, init) => {
        assert.equal(String(url), 'https://amr-api.open-design.ai/api/v1/workspaces')
        const h = new Headers(init?.headers)
        assert.match(h.get('cookie') ?? '', /^__Secure-better-auth\.session_token=/)
        assert.equal(h.get('authorization'), null)
        return Response.json({
          items: [
            { workspaceId: 'ws_team', workspaceName: 'Team', isDefault: false },
            { workspaceId: 'ws_personal', workspaceName: 'Personal', isDefault: true },
          ],
        })
      },
    )
    assert.deepEqual(list, [
      { id: 'ws_personal', name: 'Personal', isDefault: true },
      { id: 'ws_team', name: 'Team' },
    ])
  })
})
