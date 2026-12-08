// Contextia next to gitleaks and TruffleHog, on the same text.
//
//   npm run build:engine
//   node bench/compare.mjs [--seed 1] [--runs 10] [--json results.json]
//
// gitleaks and trufflehog are found on the PATH, or through GITLEAKS and TRUFFLEHOG. A tool that
// is missing is left out of the table, with a line saying so.
//
// Each case of bench/corpus.mjs is written to its own file and every tool scans the same folder.
// A case counts as caught when the tool reports anything in its file; a negative counts as a
// false alarm the same way. Both tools run offline: gitleaks never calls out, and TruffleHog runs
// with --no-verification, so no generated key is ever sent to a vendor to be tried. They are run
// as programs only; their source was not read for this.
//
// Read the result for what it is. gitleaks and TruffleHog are built for repositories and their
// history; Contextia for what a person pastes into an AI. TruffleHog without verification gives
// up its main strength, telling a live key from a dead one. Personal data is outside what the
// other two look for, and is reported apart.

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname, basename, delimiter } from 'node:path'
import { fileURLToPath } from 'node:url'
import { corpus } from './corpus.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const engine = await import(join(root, 'packages/engine/dist/index.js'))
// a Map from word to its index, in order
const { BIP39 } = await import(join(root, 'packages/engine/dist/detectors/_bip39.js'))
const words = [...BIP39.keys()]

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}
const firstSeed = Number(arg('--seed', '1'))
const runs = Number(arg('--runs', '1'))
const jsonOut = arg('--json', undefined)

function which(name, envName) {
  const fromEnv = process.env[envName]
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    const p = join(dir, name)
    if (existsSync(p)) return p
  }
  return null
}

// A binary built from source may not know its version; GITLEAKS_VERSION / TRUFFLEHOG_VERSION say it.
function versionOf(out) {
  return /\d+\.\d+\.\d+/.exec(out)?.[0] ?? 'version unknown'
}

const ALL = { enabledDetectors: engine.detectors.map((d) => d.id) }
const tools = [
  { name: 'Contextia', note: 'default', scan: (dir, files) => flaggedBy(files, (t) => engine.detect(t).length > 0) },
  { name: 'Contextia --all', note: 'every detector', scan: (dir, files) => flaggedBy(files, (t) => engine.detect(t, ALL).length > 0) },
]
const gitleaks = which('gitleaks', 'GITLEAKS')
const trufflehog = which('trufflehog', 'TRUFFLEHOG')
const versions = {}
if (gitleaks) {
  versions.gitleaks = process.env.GITLEAKS_VERSION ?? versionOf(execFileSync(gitleaks, ['version'], { encoding: 'utf8' }))
  tools.push({
    name: 'gitleaks',
    note: 'default rules',
    scan: (dir) => {
      const report = join(dir, '..', 'gitleaks.json')
      spawnSync(gitleaks, ['dir', dir, '--report-format', 'json', '--report-path', report, '--exit-code', '0', '--no-banner', '--log-level', 'error'], { encoding: 'utf8' })
      return new Set(JSON.parse(readFileSync(report, 'utf8')).map((f) => basename(f.File)))
    },
  })
} else console.log('gitleaks not found (PATH or GITLEAKS): left out')
if (trufflehog) {
  const v = spawnSync(trufflehog, ['--version'], { encoding: 'utf8' })
  versions.trufflehog = process.env.TRUFFLEHOG_VERSION ?? versionOf(v.stdout + v.stderr)
  tools.push({
    name: 'TruffleHog',
    note: 'no verification',
    scan: (dir) => {
      const r = spawnSync(trufflehog, ['filesystem', dir, '--json', '--no-verification', '--no-update'], { encoding: 'utf8', maxBuffer: 64 << 20 })
      const hit = new Set()
      for (const line of r.stdout.split('\n')) {
        if (!line.startsWith('{')) continue
        const file = JSON.parse(line).SourceMetadata?.Data?.Filesystem?.file
        if (file) hit.add(basename(file))
      }
      return hit
    },
  })
} else console.log('trufflehog not found (PATH or TRUFFLEHOG): left out')

function flaggedBy(files, test) {
  return new Set(files.filter((f) => test(f.text)).map((f) => f.file))
}

const GROUPS = { config: 'Config files and code', http: 'Headers, links, webhooks', conn: 'Connection strings', vendor: 'Vendor tokens', keys: 'Key material', prose: 'Password in a sentence', pii: 'Personal data' }
const SECRET_GROUPS = ['config', 'http', 'conn', 'vendor', 'keys', 'prose']

// per run: for each tool, which cases it flagged
const perRun = []
let shape
for (let r = 0; r < runs; r++) {
  const seed = firstSeed + r
  const { positives, negatives } = corpus(seed, words)
  shape = { positives: positives.map(([g, n]) => [g, n]), negatives: negatives.map(([g, n]) => [g, n]) }
  const box = mkdtempSync(join(tmpdir(), 'contextia-bench-'))
  const dir = join(box, 'cases')
  execFileSync('mkdir', ['-p', dir])
  const files = [
    ...positives.map(([, , text], i) => ({ file: `p-${String(i).padStart(3, '0')}.txt`, text })),
    ...negatives.map(([, , text], i) => ({ file: `n-${String(i).padStart(3, '0')}.txt`, text })),
  ]
  for (const f of files) writeFileSync(join(dir, f.file), f.text + '\n')
  const result = {}
  for (const t of tools) result[t.name] = t.scan(dir, files)
  rmSync(box, { recursive: true, force: true })
  perRun.push({ seed, positives, negatives, result })
}

// totals over the runs, per group
const sumOver = (pick) => perRun.reduce((acc, run) => acc + pick(run), 0)
const caught = (tool, group) =>
  sumOver((run) => run.positives.filter(([g], i) => g === group && run.result[tool].has(`p-${String(i).padStart(3, '0')}.txt`)).length)
const alarms = (tool, group) =>
  sumOver((run) => run.negatives.filter(([g], i) => (group === undefined || g === group) && run.result[tool].has(`n-${String(i).padStart(3, '0')}.txt`)).length)
const size = (list, group) => shape[list].filter(([g]) => group === undefined || g === group).length

const names = tools.map((t) => t.name)
const avg = (n) => (runs === 1 ? String(n) : (n / runs).toFixed(1))
let md = `| | Cases | ${names.join(' | ')} |\n|---|---:|${names.map(() => '---:').join('|')}|\n`
for (const g of SECRET_GROUPS) md += `| ${GROUPS[g]} | ${size('positives', g)} | ${names.map((n) => avg(caught(n, g))).join(' | ')} |\n`
const secretTotal = SECRET_GROUPS.reduce((a, g) => a + size('positives', g), 0)
md += `| **Secrets caught** | **${secretTotal}** | ${names.map((n) => `**${avg(SECRET_GROUPS.reduce((a, g) => a + caught(n, g), 0))}**`).join(' | ')} |\n`
md += `| ${GROUPS.pii} | ${size('positives', 'pii')} | ${names.map((n) => avg(caught(n, 'pii'))).join(' | ')} |\n`
md += `| **False alarms** (of ${size('negatives')} harmless texts) | | ${names.map((n) => `**${avg(alarms(n))}**`).join(' | ')} |\n`

console.log(`\nSeeds ${firstSeed}${runs > 1 ? ` to ${firstSeed + runs - 1} (average of ${runs} runs)` : ''}; ${Object.entries(versions).map(([k, v]) => `${k} ${v}`).join(', ')}\n`)
console.log(md)

// what each tool missed and wrongly flagged, on the first run, for reading case by case
const first = perRun[0]
for (const n of names) {
  const missed = first.positives.filter(([g], i) => g !== 'pii' && !first.result[n].has(`p-${String(i).padStart(3, '0')}.txt`)).map(([, name]) => name)
  const wrong = first.negatives.filter((_, i) => first.result[n].has(`n-${String(i).padStart(3, '0')}.txt`)).map(([, name]) => name)
  console.log(`${n}: missed ${missed.length}${missed.length ? ` (${missed.join('; ')})` : ''}`)
  console.log(`${n}: false alarms ${wrong.length}${wrong.length ? ` (${wrong.join('; ')})` : ''}\n`)
}

if (jsonOut) {
  const cases = (list, prefix) =>
    first[list].map(([group, name], i) => ({ group, name, flaggedBy: names.filter((n) => first.result[n].has(`${prefix}-${String(i).padStart(3, '0')}.txt`)) }))
  writeFileSync(jsonOut, JSON.stringify({ seed: firstSeed, runs, versions, table: md, positives: cases('positives', 'p'), negatives: cases('negatives', 'n') }, null, 2) + '\n')
}
