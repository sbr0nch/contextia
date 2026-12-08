#!/usr/bin/env node
// Install what npm would publish, into a clean project, and use it.
//
//   npm run test:pack
//
// Every published version of the engine from 0.1.0 to 2.0.2 was impossible to
// import. `exports` pointed at ./src/index.ts while `files` shipped only dist,
// and `exports` beats `main`, so every consumer got ERR_MODULE_NOT_FOUND. It
// went unnoticed for five releases because nothing here ever consumed the
// package the way a stranger does: the CLI bundles the engine from the
// workspace source at build time, and the tests import dist by absolute path,
// which bypasses `exports` entirely.
//
// So this packs the tarballs, installs them somewhere with no workspace to fall
// back on, and imports them by name.

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readdirSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const results = []
const record = (ok, name, detail = '') => results.push([ok, name, detail])

// npm is npm.cmd on Windows, which Node will not spawn without a shell. When run through
// `npm run` the real entry point is in npm_execpath: run it with node, the same everywhere.
const npm = (args, cwd) =>
  process.env.npm_execpath
    ? execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    : execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' })

const box = mkdtempSync(join(tmpdir(), 'contextia-pack-'))
try {
  // The plugin ships its own copy of the engine, vendor/engine.js, committed to the
  // repository. A fix to a detector that is not followed by a rebuild leaves
  // plugin users on the old engine while the packages carry the new one, so the
  // committed copy must be what a build produces now.
  const vendor = join(root, 'plugins/contextia/vendor/engine.js')
  const committedBundle = readFileSync(vendor)
  // The same holds for the read guard's bundle, vendor/hook.js, built from the CLI's hook code.
  const vendorHook = join(root, 'plugins/contextia/vendor/hook.js')
  const committedHook = readFileSync(vendorHook)

  // Build, then pack exactly what publish would send.
  npm(['run', 'build'], root)
  const current = Buffer.compare(committedBundle, readFileSync(vendor)) === 0
  record(
    current,
    'the plugin bundle (vendor/engine.js) is the current engine',
    current ? '' : 'stale: run `npm run build` and commit plugins/contextia/vendor/engine.js',
  )
  const hookCurrent = Buffer.compare(committedHook, readFileSync(vendorHook)) === 0
  record(
    hookCurrent,
    'the plugin read guard bundle (vendor/hook.js) is the current hook code',
    hookCurrent ? '' : 'stale: run `npm run build` and commit plugins/contextia/vendor/hook.js',
  )
  for (const pkg of ['packages/engine', 'packages/cli']) {
    npm(['pack', '--pack-destination', box], join(root, pkg))
  }
  const tarballs = readdirSync(box).filter((f) => f.endsWith('.tgz'))
  record(tarballs.length === 2, 'both packages pack', tarballs.join(', '))

  // The SBOM a release attaches: one file per shipped package, about that package, without the
  // tools that build it.
  const sboms = join(box, 'sbom')
  execFileSync(process.execPath, [join(root, 'scripts/sbom.mjs'), sboms], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const subjects = readdirSync(sboms).map((f) => {
    const bom = JSON.parse(readFileSync(join(sboms, f), 'utf8'))
    const c = bom.metadata.component
    const tools = (bom.components ?? []).filter((x) => /^(esbuild|typescript|vitest|playwright|happy-dom)$/.test(x.name))
    return `${c.group}/${c.name}@${c.version}${bom.bomFormat === 'CycloneDX' && tools.length === 0 ? '' : ' (wrong)'}`
  })
  const version = JSON.parse(readFileSync(join(root, 'packages/cli/package.json'), 'utf8')).version
  const want = ['contextia', 'contextia-engine', 'contextia-extension'].map((n) => `@sbr0nch/${n}@${version}`)
  record(want.every((w) => subjects.includes(w)) && subjects.length === 3, 'an SBOM for each shipped package, under its own name', subjects.join(', '))

  // A project with no workspace, no source tree, nothing to fall back on.
  const app = join(box, 'app')
  execFileSync('mkdir', ['-p', app])
  writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'app', type: 'module', private: true }))
  npm(['install', ...tarballs.map((t) => join(box, t)), '--no-audit', '--no-fund'], app)

  const engineDir = join(app, 'node_modules/@sbr0nch/contextia-engine')

  record(existsSync(engineDir), 'the engine installs')

  // Apache-2.0 asks whoever passes the code on to pass on LICENSE and NOTICE too, so both
  // packages carry the repository's copies, unchanged.
  const legal = ['LICENSE', 'NOTICE'].map((f) => [f, readFileSync(join(root, f))])
  const stale = ['contextia-engine', 'contextia'].flatMap((name) =>
    legal
      .filter(([f, text]) => {
        const shipped = join(app, 'node_modules/@sbr0nch', name, f)
        return !existsSync(shipped) || Buffer.compare(readFileSync(shipped), text) !== 0
      })
      .map(([f]) => `${name}/${f}`),
  )
  record(stale.length === 0, 'both packages ship the LICENSE and NOTICE of the repository', stale.length ? `missing or different: ${stale.join(', ')}` : '')

  // The thing that was broken: importing by name.
  writeFileSync(
    join(app, 'use.mjs'),
    `import { detect, redact, detectDetailed, detectors } from '@sbr0nch/contextia-engine'
const f = detect('deploy AKIAIOSFODNN7EXAMPLE now')
if (f.length !== 1) throw new Error('expected 1 finding, got ' + f.length)
const out = redact('deploy AKIAIOSFODNN7EXAMPLE now', f)
if (out.includes('AKIAIOSFODNN7EXAMPLE')) throw new Error('redact left the secret in place')
if (!detectDetailed('x').hasOwnProperty('truncated')) throw new Error('detectDetailed missing truncated')
if (!Array.isArray(detectors) || detectors.length === 0) throw new Error('no detectors exported')
console.log('ok ' + detectors.length)
`,
  )
  try {
    const out = execFileSync(process.execPath, ['use.mjs'], { cwd: app, encoding: 'utf8' })
    record(true, 'the engine imports by name and works', out.trim())
  } catch (e) {
    record(false, 'the engine imports by name and works', String(e.stderr ?? e.message).split('\n')[0])
  }

  // Types have to resolve to something that exists, or every TypeScript
  // consumer gets a red squiggle on the import line.
  try {
    const pkg = JSON.parse(execFileSync('cat', [join(engineDir, 'package.json')], { encoding: 'utf8' }))
    const typesPath = pkg.exports?.['.']?.types ?? pkg.types
    const ok = typeof typesPath === 'string' && existsSync(join(engineDir, typesPath))
    record(ok, 'the declared types file is actually shipped', `${typesPath}`)
    const importPath = pkg.exports?.['.']?.import ?? pkg.main
    const ok2 = typeof importPath === 'string' && existsSync(join(engineDir, importPath))
    record(ok2, 'the declared entry point is actually shipped', `${importPath}`)
  } catch (e) {
    record(false, 'the declared entry point is actually shipped', e.message)
  }

  // And the CLI has to run from the installed bin.
  try {
    // node_modules/.bin/contextia is a shell shim on Windows: run the file the package declares as its bin
    const installed = JSON.parse(readFileSync(join(app, 'node_modules', '@sbr0nch', 'contextia', 'package.json'), 'utf8'))
    const binFile = typeof installed.bin === 'string' ? installed.bin : installed.bin.contextia
    const out = execFileSync(process.execPath, [join(app, 'node_modules', '@sbr0nch', 'contextia', binFile), 'version'], {
      cwd: app,
      encoding: 'utf8',
    })
    record(/\d+\.\d+\.\d+/.test(out), 'the CLI bin runs when installed', out.trim())
  } catch (e) {
    record(false, 'the CLI bin runs when installed', String(e.stderr ?? e.message).split('\n')[0])
  }

  // `contextia hook` loads its code from dist/chunks, which the package must ship. A coding
  // agent runs it on every prompt: a prompt with AWS's example key must be blocked.
  try {
    const installed = JSON.parse(readFileSync(join(app, 'node_modules', '@sbr0nch', 'contextia', 'package.json'), 'utf8'))
    const binFile = typeof installed.bin === 'string' ? installed.bin : installed.bin.contextia
    const bin = join(app, 'node_modules', '@sbr0nch', 'contextia', binFile)
    const input = JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: app, prompt: 'deploy AKIAIOSFODNN7EXAMPLE now' })
    const r = spawnSync(process.execPath, [bin, 'hook', 'claude'], { cwd: app, input, encoding: 'utf8' })
    const ok = r.status === 2 && /"decision":"block"/.test(r.stdout) && !r.stdout.includes('AKIAIOSFODNN7EXAMPLE')
    const detail = ok ? '' : `exit ${r.status}: ${String(r.stderr || r.stdout).split('\n')[0]}`
    record(ok, 'the installed CLI answers a coding agent hook and blocks a secret', detail)
  } catch (e) {
    record(false, 'the installed CLI answers a coding agent hook and blocks a secret', String(e.message).split('\n')[0])
  }
} finally {
  rmSync(box, { recursive: true, force: true })
}

const line = '-'.repeat(70)
console.log(`\n${line}\nPackaging, as a consumer sees it\n${line}`)
for (const [ok, name, detail] of results) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `\n          ${detail}` : ''}`)
}
const failed = results.filter(([ok]) => !ok).length
console.log(failed ? `\n${failed} failed\n` : `\nall ${results.length} passed\n`)
process.exit(failed ? 1 : 0)
