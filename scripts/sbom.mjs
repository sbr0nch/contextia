// A software bill of materials for each thing a release ships, in CycloneDX JSON.
//
//   node scripts/sbom.mjs <out-dir>
//
// Written by `npm sbom` from the lockfile, without development dependencies: what the npm packages
// install and what the extension bundles, not the tools that build them. Two things npm gets wrong
// for a workspace are put right here: it names the root of the repository (private, version 0.0.0)
// as the subject of every file, and it names each package after its folder ("cli", "engine").
// Each file here is about one package, under its published name.

import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const outDir = process.argv[2]
if (!outDir) (console.error('usage: node scripts/sbom.mjs <out-dir>'), process.exit(2))

// npm is npm.cmd on Windows; under `npm run` its entry point is in npm_execpath, run it with node.
const npm = (args) =>
  process.env.npm_execpath
    ? execFileSync(process.execPath, [process.env.npm_execpath, ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20 })
    : execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 << 20, shell: process.platform === 'win32' })

const SHIPPED = [
  { workspace: '@sbr0nch/contextia-engine', dir: 'packages/engine', file: 'contextia-engine', type: 'library' },
  { workspace: '@sbr0nch/contextia', dir: 'packages/cli', file: 'contextia-cli', type: 'application' },
  { workspace: '@sbr0nch/contextia-extension', dir: 'packages/extension', file: 'contextia-extension', type: 'application' },
]

/** `pkg:npm/%40sbr0nch/contextia@2.3.0` → { group: '@sbr0nch', name: 'contextia' } */
function nameFromPurl(purl) {
  const m = /^pkg:npm\/(.+)@[^@]+$/.exec(purl ?? '')
  if (!m) return null
  const full = decodeURIComponent(m[1])
  const slash = full.startsWith('@') ? full.indexOf('/') : -1
  return slash > 0 ? { group: full.slice(0, slash), name: full.slice(slash + 1) } : { name: full }
}

mkdirSync(outDir, { recursive: true })
for (const p of SHIPPED) {
  const version = JSON.parse(readFileSync(join(root, p.dir, 'package.json'), 'utf8')).version
  const bom = JSON.parse(npm(['sbom', '--sbom-format', 'cyclonedx', '--omit', 'dev', '--workspace', p.workspace]))
  const rootRef = bom.metadata?.component?.['bom-ref']
  for (const c of bom.components ?? []) {
    const n = nameFromPurl(c.purl)
    if (n) {
      delete c.group
      Object.assign(c, n)
    }
  }
  const subjectRef = `${p.workspace}@${version}`
  const subject = (bom.components ?? []).find((c) => c['bom-ref'] === subjectRef)
  if (!subject) throw new Error(`${p.workspace}: npm sbom has no component ${subjectRef}`)
  subject.type = p.type
  bom.metadata.component = subject
  bom.components = bom.components.filter((c) => c !== subject)
  // The CLI and the extension are single bundles with the engine built in, so npm records no
  // dependency between them; say it, since the engine's code is in what they ship.
  const others = bom.components.map((c) => c['bom-ref'])
  bom.dependencies = (bom.dependencies ?? [])
    .filter((d) => d.ref !== rootRef)
    .map((d) => ({ ...d, dependsOn: d.ref === subjectRef ? others : (d.dependsOn ?? []).filter((r) => r !== rootRef) }))
  const file = join(outDir, `${p.file}-${version}.cdx.json`)
  writeFileSync(file, JSON.stringify(bom, null, 2) + '\n')
  const parts = bom.components.map((c) => `${c.group ? c.group + '/' : ''}${c.name}@${c.version}`)
  console.log(`${file}: ${p.workspace}@${version}, ${parts.length ? 'with ' + parts.join(', ') : 'no other component'}`)
}
