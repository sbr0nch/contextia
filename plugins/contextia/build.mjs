// Bundles the detection engine into vendor/engine.js, and the file-read guard into
// vendor/hook.js, so the plugin is self-contained: it needs only Node, no separately
// installed CLI. Regenerate after changing the engine or the hook code:
// `node plugins/contextia/build.mjs`.
import * as esbuild from 'esbuild'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const packages = join(here, '..', '..', 'packages')

await esbuild.build({
  entryPoints: [join(packages, 'engine', 'src', 'index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  legalComments: 'none',
  outfile: join(here, 'vendor', 'engine.js'),
})

// The same code as `contextia hook claude`. It imports the engine from ./engine.js beside it
// rather than carrying a second copy.
await esbuild.build({
  entryPoints: [join(packages, 'cli', 'src', 'hook.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node18',
  legalComments: 'none',
  outfile: join(here, 'vendor', 'hook.js'),
  plugins: [
    {
      name: 'vendored-engine',
      setup(build) {
        build.onResolve({ filter: /^@sbr0nch\/contextia-engine$/ }, () => ({ path: './engine.js', external: true }))
      },
    },
  ],
})
console.log('contextia plugin: bundled engine -> vendor/engine.js, read guard -> vendor/hook.js')
