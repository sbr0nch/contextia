import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

// The CLI as a process, with every way out of it watched: fetch, TCP and TLS sockets, DNS.
// Without --verify, scanning text full of live-looking keys must not try any of them. With it,
// only fetch is used, once per key, to that key's own provider; the spy answers, so nothing
// leaves the machine during the test.

const here = fileURLToPath(new URL('.', import.meta.url))
let dir = ''
let cli = ''
let spy = ''

const SPY = `
import { appendFileSync } from 'node:fs'
import net from 'node:net'
import dns from 'node:dns'
import { syncBuiltinESMExports } from 'node:module'
const note = (s) => appendFileSync(process.env.CONTEXTIA_SPY_LOG, s + '\\n')
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0] // net.connect() passes its arguments normalized
  const o = first && typeof first === 'object' ? first : { port: first, host: args[1] }
  note('connect ' + (o.path ?? (o.host ?? 'localhost') + ':' + o.port))
  queueMicrotask(() => this.destroy(new Error('blocked by the test')))
  return this
}
for (const name of ['lookup', 'resolve', 'resolve4', 'resolve6']) {
  dns[name] = (host, ...rest) => {
    note('dns ' + host)
    const cb = rest.find((x) => typeof x === 'function')
    if (cb) queueMicrotask(() => cb(Object.assign(new Error('blocked by the test'), { code: 'ENOTFOUND' })))
  }
}
dns.promises.lookup = async (host) => {
  note('dns ' + host)
  throw Object.assign(new Error('blocked by the test'), { code: 'ENOTFOUND' })
}
syncBuiltinESMExports()
globalThis.fetch = async (url, init) => {
  note('fetch ' + url)
  if (process.env.CONTEXTIA_SPY_FETCH !== 'answer') throw new TypeError('fetch failed', { cause: Object.assign(new Error('blocked'), { code: 'ECONNREFUSED' }) })
  return new Response('{"message":"Bad credentials"}', { status: 401 })
}
`

const GH = 'gh' + 'p_' + 'R7kQ2mX9vL4tW8nB3cY6pF1sD5hJ0gZa2E4u'
const SLACK = 'xo' + 'xb-' + '1234567890-' + 'Q2mX9vL4tW8nB3cY6pF1sD5h'
const KEYS = `GITHUB_TOKEN=${GH}\nSLACK_BOT_TOKEN=${SLACK}\n[default]\naws_access_key_id = AKIAIOSFODNN7EXAMPLE\naws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY\n`

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cx-verify-'))
  cli = join(dir, 'cli.mjs')
  spy = join(dir, 'spy.mjs')
  writeFileSync(spy, SPY)
  writeFileSync(join(dir, 'keys.env'), KEYS)
  await build({
    entryPoints: [join(here, '../src/cli.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    outfile: cli,
    define: { __CONTEXTIA_VERSION__: '"0.0.0-test"' },
    logLevel: 'silent',
  })
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

function run(args: string[], env: Record<string, string> = {}): { status: number | null; out: string; err: string; log: string[] } {
  const log = join(dir, `log-${Math.random().toString(36).slice(2)}`)
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(spy).href, cli, ...args], {
    cwd: dir,
    encoding: 'utf8',
    input: '',
    env: { ...process.env, CONTEXTIA_SPY_LOG: log, NO_COLOR: '1', ...env },
  })
  const lines = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []
  return { status: r.status, out: r.stdout, err: r.stderr, log: lines }
}

describe('without --verify the CLI makes no request at all', () => {
  for (const args of [['scan', 'keys.env'], ['scan', '--json', 'keys.env'], ['scan', '--all', '--personal', '--explain', 'keys.env'], ['redact', 'keys.env'], ['list']]) {
    it(`contextia ${args.join(' ')}`, () => {
      const r = run(args)
      expect(r.log).toEqual([])
      expect(r.status).toBe(args[0] === 'scan' ? 1 : 0)
    })
  }

  it('the spy does see a request when one is made (it is not blind)', () => {
    const r = run(['scan', '--verify', 'keys.env'])
    expect(r.log.length).toBeGreaterThan(0)
  })
})

describe('with --verify, one fetch per key, each to its own provider', () => {
  it('asks GitHub, Slack and AWS STS once each, and nothing else', () => {
    const r = run(['scan', '--verify', '--json', 'keys.env'], { CONTEXTIA_SPY_FETCH: 'answer' })
    expect(r.log.sort()).toEqual(['fetch https://api.github.com/rate_limit', 'fetch https://slack.com/api/auth.test', 'fetch https://sts.amazonaws.com/'])
    const rows = JSON.parse(r.out) as Array<{ type: string; verify: { status: string; host: string | null } }>
    const status = (type: string): string[] => rows.filter((x) => x.type === type).map((x) => x.verify.status)
    expect(status('github_token')).toEqual(['not_live'])
    expect(status('slack_token')).toEqual(['not_live'])
    expect(status('aws_access_key_id')).toEqual(['not_live'])
    expect(status('aws_secret_access_key')).toEqual(['not_live'])
    expect(r.status).toBe(1)
    expect(r.out).not.toContain(GH)
  })

  it('--only-live with nothing live lists nothing and exits 0', () => {
    const r = run(['scan', '--only-live', '--json', 'keys.env'], { CONTEXTIA_SPY_FETCH: 'answer' })
    expect(JSON.parse(r.out)).toEqual([])
    expect(r.status).toBe(0)
    expect(r.err).toMatch(/0 live secrets \(\d+ found: 0 live/)
  })

  it('a provider that cannot be reached is unknown, and the scan still exits 1', () => {
    const r = run(['scan', '--verify', 'keys.env'])
    expect(r.out).toMatch(/github_token .* unknown: could not reach api\.github\.com \(ECONNREFUSED\)/)
    expect(r.status).toBe(1)
  })

  it('help documents --verify, and help all --only-live', () => {
    expect(run(['help']).out).toMatch(/--verify/)
    const r = run(['help', 'all'])
    expect(r.out).toMatch(/--verify/)
    expect(r.out).toMatch(/--only-live/)
  })

  it('the short help fits a screen and points to help all', () => {
    const r = run(['help'])
    expect(r.status).toBe(0)
    expect(r.out.split('\n').length).toBeLessThan(24)
    expect(r.out).toMatch(/contextia install /)
    expect(r.out).toMatch(/contextia help all/)
    expect(r.out).not.toMatch(/--reversible|hook <tool>/)
  })

  it.each([['proxy', '--help'], ['run', '-h'], ['scan', '--help']])('%s %s prints the help and starts nothing', (cmd, flag) => {
    const r = run([cmd, flag])
    expect(r.status).toBe(0)
    expect(r.out).toMatch(/--reversible/)
  })
})
