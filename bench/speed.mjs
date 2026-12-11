// How fast Contextia is, next to gitleaks and TruffleHog on the same files, and how long it takes
// to check one prompt.
//
//   npm run bench:speed [-- --runs 6] [-- --mb 30]
//
// The files are real code: the JavaScript, TypeScript, JSON and Markdown in this repository's
// node_modules after `npm ci`, taken in path order up to --mb megabytes and copied flat into a
// temporary folder, so every tool reads the same files and none of them skips a node_modules
// folder. gitleaks and trufflehog are found on the PATH, or through GITLEAKS and TRUFFLEHOG; a
// tool that is missing is left out. TruffleHog runs with --no-verification, so nothing is sent.
//
// Wall time is what you wait. CPU time is the sum over every core the tool used; it needs bash
// (Linux, macOS, Git Bash), and is left out without it. Each figure is the median of --runs runs,
// after one run that is not counted, so every tool reads the files from the cache.

import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { cpus, tmpdir } from 'node:os'
import { basename, delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : fallback
}
const runs = Number(arg('--runs', '6'))
const limit = Number(arg('--mb', '30')) * 1_000_000

function which(name, envName) {
  const fromEnv = process.env[envName]
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    for (const p of [join(dir, name), join(dir, `${name}.exe`)]) if (existsSync(p)) return p
  }
  return null
}

// ---- the files ----------------------------------------------------------------------------

const WANT = /\.(m?js|cjs|ts|json|md)$/
function collect(dir, out) {
  for (const e of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const full = join(dir, e.name)
    if (e.isDirectory()) collect(full, out)
    else if (e.isFile() && WANT.test(e.name)) out.push(full)
  }
}
const all = []
collect(join(root, 'node_modules'), all)
const box = mkdtempSync(join(tmpdir(), 'contextia-speed-'))
const corpus = join(box, 'files')
mkdirSync(corpus)
let bytes = 0
let count = 0
for (const f of all) {
  const size = statSync(f).size
  if (size > 2_000_000) continue
  if (bytes + size > limit) break
  copyFileSync(f, join(corpus, `${String(count).padStart(5, '0')}-${basename(f)}`))
  bytes += size
  count++
}

// ---- the tools ----------------------------------------------------------------------------

const cli = join(root, 'packages/cli/dist/cli.js')
if (!existsSync(cli)) {
  console.error('Build the CLI first: npm run build --workspace @sbr0nch/contextia')
  process.exit(2)
}
const gitleaks = which('gitleaks', 'GITLEAKS')
const trufflehog = which('trufflehog', 'TRUFFLEHOG')
const tools = [
  { name: 'Contextia', argv: [process.execPath, cli, 'scan', corpus] },
  gitleaks && { name: 'gitleaks', argv: [gitleaks, 'dir', corpus, '--no-banner', '--exit-code', '0', '--log-level', 'error'] },
  trufflehog && { name: 'TruffleHog, no verification', argv: [trufflehog, 'filesystem', corpus, '--no-verification', '--no-update', '--json'] },
].filter(Boolean)

const bash = spawnSync('bash', ['-c', 'echo ok'], { encoding: 'utf8' }).stdout?.trim() === 'ok'
const quote = (s) => `'${s.replace(/'/g, `'\\''`)}'`

/** One run: wall seconds, and CPU seconds (user + system, every core) when bash can say. */
function once(argv) {
  if (bash) {
    const r = spawnSync('bash', ['-c', `TIMEFORMAT='%R %U %S'; { time ${argv.map(quote).join(' ')} >/dev/null 2>&1 ; } 2>&1`], { encoding: 'utf8' })
    const [wall, user, sys] = r.stdout.trim().split(/\s+/).slice(-3).map(Number)
    return { wall, cpu: user + sys }
  }
  const t0 = process.hrtime.bigint()
  spawnSync(argv[0], argv.slice(1), { stdio: 'ignore' })
  return { wall: Number(process.hrtime.bigint() - t0) / 1e9, cpu: NaN }
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]
const results = []
try {
  for (const t of tools) {
    once(t.argv)
    const r = Array.from({ length: runs }, () => once(t.argv))
    results.push({ name: t.name, wall: median(r.map((x) => x.wall)), cpu: median(r.map((x) => x.cpu)) })
  }
} finally {
  rmSync(box, { recursive: true, force: true })
}

// ---- one prompt ---------------------------------------------------------------------------

const engine = await import(join(root, 'packages/engine/dist/index.js'))
const prose = 'Here is the error I get when the deploy script runs, can you tell me what is wrong? The service starts, then the health check fails after 30 seconds and the container restarts. '
const code = 'function handler(req, res) {\n  const user = await db.users.find({ id: req.params.id })\n  if (!user) return res.status(404).json({ error: "not found" })\n  res.json(user)\n}\n'
const token = 'gh' + 'p_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
function prompt(size) {
  let t = ''
  for (let i = 0; t.length < size; i++) t += i % 2 === 0 ? prose : code
  return `${t.slice(0, size / 2)}\nGITHUB_TOKEN=${token}\n${t.slice(size / 2, size)}`
}
const prompts = []
for (const size of [2_000, 10_000, 100_000]) {
  const text = prompt(size)
  const n = size >= 100_000 ? 100 : 1000
  for (let i = 0; i < 20; i++) engine.detect(text)
  const ms = []
  for (let i = 0; i < n; i++) {
    const t0 = process.hrtime.bigint()
    const found = engine.detect(text)
    ms.push(Number(process.hrtime.bigint() - t0) / 1e6)
    if (!found.some((f) => f.type === 'github_token')) throw new Error('the planted token was not found')
  }
  prompts.push({ size, ms: median(ms) })
}

// ---- the report ---------------------------------------------------------------------------

const fmt = (x, d = 2) => (Number.isNaN(x) ? 'n/a' : x.toFixed(d))
console.log(`\n${count} files, ${(bytes / 1e6).toFixed(1)} MB, on ${cpus().length} cores (${cpus()[0]?.model ?? 'unknown CPU'}), Node ${process.versions.node}, median of ${runs} runs\n`)
console.log('| Tool | Wall time (s) | CPU time, every core (s) |')
console.log('|---|---:|---:|')
for (const r of results) console.log(`| ${r.name} | ${fmt(r.wall)} | ${fmt(r.cpu)} |`)
if (!gitleaks) console.log('\ngitleaks was not found: set GITLEAKS or put it on the PATH.')
if (!trufflehog) console.log('TruffleHog was not found: set TRUFFLEHOG or put it on the PATH.')
console.log('\n| One prompt (default detectors) | Median |')
console.log('|---|---:|')
for (const p of prompts) console.log(`| ${p.size.toLocaleString('en')} characters | ${fmt(p.ms, 2)} ms |`)
const out = arg('--json', undefined)
if (out) (await import('node:fs')).writeFileSync(out, JSON.stringify({ files: count, bytes, cores: cpus().length, node: process.versions.node, runs, results, prompts }, null, 2))
