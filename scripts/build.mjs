import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))

rmSync(resolve(root, 'lib'), { recursive: true, force: true })
mkdirSync(resolve(root, 'lib'), { recursive: true })

// 1. Emit TypeScript declarations
execFileSync('npx', ['tsc', '--emitDeclarationOnly'], {
  cwd: root,
  stdio: 'inherit',
})

// 2. Build Host entry (ESM)
await build({
  entryPoints: [resolve(root, 'src/index.ts')],
  outfile: resolve(root, 'lib/index.js'),
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  sourcemap: true,
  external: [
    'node:*',
    '@deepseek-ai/*',
  ],
  logLevel: 'info',
})

// 3. Build Client entry wrapped in dsh's window.__ModuleLoader__.load(...)
const clientExternals = [
  'react',
  'react/jsx-runtime',
  '@deepseek-ai/dsh-client-ui-primitives/client',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-locale/client',
  '@deepseek-ai/dsh-client-ui-settings/client',
  '@deepseek-ai/dsh-client-ui-plugin-manager/client',
  '@deepseek-ai/dsh-client-ui-slots/client',
  '@deepseek-ai/dsh-api-remotes/client',
]

const result = await build({
  entryPoints: [resolve(root, 'src/client/index.ts')],
  outfile: resolve(root, 'lib/client.js'),
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  sourcemap: 'linked',
  external: clientExternals,
  logLevel: 'info',
})

const jsFile = result.outputFiles.find(file => file.path.endsWith('.js'))
const mapFile = result.outputFiles.find(file => file.path.endsWith('.js.map'))
if (!jsFile) throw new Error('Expected esbuild to emit lib/client.js')

const wrapped = [
  `window.__ModuleLoader__.load({id:${JSON.stringify(pkg.name)},factory:require=>{var module={exports:{}};var exports=module.exports;`,
  jsFile.text.replace(/\/\/# sourceMappingURL=.*$/m, ''),
  `return module.exports}});`,
  mapFile ? `\n//# sourceMappingURL=client.js.map\n` : '\n',
].join('')

writeFileSync(resolve(root, 'lib/client.js'), wrapped, 'utf8')
if (mapFile) {
  writeFileSync(resolve(root, 'lib/client.js.map'), mapFile.text, 'utf8')
}
