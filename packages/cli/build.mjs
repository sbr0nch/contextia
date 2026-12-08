import * as esbuild from 'esbuild'
import { chmod, readFile, rm } from 'node:fs/promises'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))

// dist/cli.js is the executable; the parts it loads on demand (the hook, the proxy, the engine)
// are chunks beside it, so `contextia hook` does not load the whole CLI on every prompt.
// Old chunks are removed first: the package ships everything in dist.
await rm('dist', { recursive: true, force: true })
await esbuild.build({
  entryPoints: { cli: 'src/main.ts' },
  bundle: true,
  splitting: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  outdir: 'dist',
  chunkNames: 'chunks/[name]-[hash]',
  banner: { js: '#!/usr/bin/env node' },
  define: { __CONTEXTIA_VERSION__: JSON.stringify(version) },
  legalComments: 'none',
})
await chmod('dist/cli.js', 0o755)
console.log(`contextia-cli: built dist/cli.js (v${version})`)
