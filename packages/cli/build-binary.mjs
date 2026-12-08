// Builds the standalone `contextia` executable, which runs without Node.js installed.
//
//   node build-binary.mjs              # writes dist-bin/contextia-<os>-<arch>[.exe]
//   node build-binary.mjs --out FILE
//
// The CLI is bundled with esbuild into one CommonJS file (a single executable application
// runs a CommonJS main script and can require only built-in modules), then embedded in a copy
// of the Node.js binary that runs this script, as a Node single executable application:
// https://nodejs.org/api/single-executable-applications.html
//
// The binary is for the platform this runs on: the embedded code cache belongs to this Node
// binary, and macOS needs codesign. release.yml and binaries.yml therefore build each target on
// its own runner. Node's license is copied next to the binary as NODE-LICENSE.txt, because the
// binary contains Node.js and the libraries it ships with.

import * as esbuild from 'esbuild'
import { execFileSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

/** The esbuild options for the one-file CommonJS bundle; test/binary-bundle.test.ts checks them. */
export const BUNDLE = {
  entryPoints: [join(here, 'src/cli.ts')],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  legalComments: 'none',
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await build()

async function build() {
  const { version } = JSON.parse(readFileSync(join(here, 'package.json'), 'utf8'))
  const { inject } = createRequire(import.meta.url)('postject')
  const OS = { linux: 'linux', darwin: 'macos', win32: 'windows' }[process.platform] ?? process.platform
  const exe = process.platform === 'win32' ? '.exe' : ''
  const at = process.argv.indexOf('--out')
  const out = resolve(at > 0 ? process.argv[at + 1] : join(here, 'dist-bin', `contextia-${OS}-${process.arch}${exe}`))
  const work = join(dirname(out), `.build-${basename(out)}`)
  mkdirSync(work, { recursive: true })

  // 1. One file. The version is written in at build time, so the binary never reads package.json.
  const script = join(work, 'contextia.cjs')
  await esbuild.build({
    ...BUNDLE,
    target: `node${process.versions.node.split('.')[0]}`,
    outfile: script,
    define: { __CONTEXTIA_VERSION__: JSON.stringify(version) },
    logLevel: 'warning',
  })

  // 2. The blob Node runs at startup. The code cache makes startup faster; it is tied to this
  // Node binary, which is the one the blob goes into.
  const blob = join(work, 'contextia.blob')
  const seaConfig = join(work, 'sea-config.json')
  writeFileSync(seaConfig, JSON.stringify({ main: script, output: blob, disableExperimentalSEAWarning: true, useCodeCache: true }))
  execFileSync(process.execPath, ['--experimental-sea-config', seaConfig], { stdio: 'inherit' })

  // 3. A copy of this Node binary with the blob injected. On macOS the copy's signature is
  // removed first (injection would break it) and an ad-hoc signature is added after: Apple
  // silicon does not run unsigned code at all.
  rmSync(out, { force: true })
  copyFileSync(process.execPath, out)
  chmodSync(out, 0o755)
  if (process.platform === 'darwin') execFileSync('codesign', ['--remove-signature', out], { stdio: 'inherit' })
  await inject(out, 'NODE_SEA_BLOB', readFileSync(blob), {
    sentinelFuse: 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    ...(process.platform === 'darwin' ? { machoSegmentName: 'NODE_SEA' } : {}),
  })
  if (process.platform === 'darwin') execFileSync('codesign', ['--sign', '-', out], { stdio: 'inherit' })
  rmSync(work, { recursive: true, force: true })

  const license = [join(dirname(process.execPath), 'LICENSE'), join(dirname(dirname(process.execPath)), 'LICENSE')].find(existsSync)
  if (license) copyFileSync(license, join(dirname(out), 'NODE-LICENSE.txt'))
  else console.warn('contextia-cli: Node.js LICENSE not found next to this Node binary; NODE-LICENSE.txt not written')

  // 4. A binary that cannot say its own version is not shipped.
  const said = execFileSync(out, ['--version'], { encoding: 'utf8' }).trim()
  if (said !== `contextia ${version}`) throw new Error(`${out} --version printed "${said}", expected "contextia ${version}"`)
  const mb = (statSync(out).size / 1024 / 1024).toFixed(1)
  console.log(`contextia-cli: built ${out} (v${version}, Node ${process.versions.node}, ${mb} MB)`)
}
