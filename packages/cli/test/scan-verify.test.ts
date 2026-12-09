import { describe, it, expect } from 'vitest'
import type { Finding } from '@sbr0nch/contextia-engine'
import { verifiedScan, type VerifiedScanInput } from '../src/scan-verify.js'
import { styleFor } from '../src/style.js'
import type { FetchLike } from '../src/verify.js'

// The output of `contextia scan --verify`, with a fetch that answers by host: no request leaves.

const GH_LIVE = 'gh' + 'p_' + 'R7kQ2mX9vL4tW8nB3cY6pF1sD5hJ0gZa2E4u'
const GH_DEAD = 'gh' + 'p_' + 'Z1aQ8wE4rT6yU2iO9pA3sD7fG5hJ0kL1zX2c'
const NPM = 'npm' + '_' + 'a8F3kL0pQ9wE2rT7yU1iO4pA6sD5fG8hJ3kL'
const PEM = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0Z3VS5JJcds3xfn/ygWyF8PbnGy0AHB7MaQnVjIzx8rZvL6\n-----END RSA PRIVATE KEY-----'

const FILES = [
  { name: 'a.env', text: `GITHUB_TOKEN=${GH_LIVE}\nOLD=${GH_DEAD}\n` },
  { name: 'b.txt', text: `${PEM}\nnpm token ${NPM}\n` },
  { name: 'clean.txt', text: 'nothing here\n' },
]

// GitHub says the first token works and the second does not; npm does not answer in time.
const fetchByValue: FetchLike = async (url, init) => {
  const auth = (init.headers as Record<string, string>)['authorization'] ?? ''
  if (url.startsWith('https://api.github.com/')) return new Response('{}', { status: auth.includes(GH_LIVE) ? 200 : 401 })
  if (url.startsWith('https://registry.npmjs.org/')) return new Response('', { status: 503 })
  throw new Error(`unexpected request to ${url}`)
}

const identity = <T extends Finding>(f: T[]): T[] => f
// The CLI's rule for its styled view: one finding per span, the vendor's over "Secret in KEY=value".
const onePerSpan = <T extends Finding>(found: T[]): T[] =>
  found.filter((f) => f.type !== 'env_secret' || !found.some((g) => g !== f && g.start === f.start && g.end === f.end))

async function run(over: Partial<VerifiedScanInput> = {}): Promise<{ code: number; out: string; err: string }> {
  let out = ''
  let err = ''
  const code = await verifiedScan({
    files: FILES,
    config: {},
    json: false,
    explain: false,
    onlyLive: false,
    style: styleFor({ isTTY: false }, {}),
    version: '0.0.0-test',
    onePerSpan: identity,
    verify: { fetch: fetchByValue },
    stdout: (s) => void (out += s),
    stderr: (s) => void (err += s),
    ...over,
  })
  return { code, out, err }
}

describe('scan --verify --json', () => {
  it('adds a verify field to every row, with status, provider, host and reason', async () => {
    const { code, out, err } = await run({ json: true })
    const rows = JSON.parse(out) as Array<{ file: string; type: string; preview: string; verify: { status: string; provider: string | null; host: string | null; reason: string } }>
    const by = (type: string, file: string): (typeof rows)[number]['verify'][] => rows.filter((r) => r.type === type && r.file === file).map((r) => r.verify)
    // the KEY=value finding on the same characters is the same secret: one row, under the vendor's name
    expect(by('env_secret', 'a.env')).toEqual([])
    expect(by('github_token', 'a.env')).toEqual([
      { status: 'live', provider: 'GitHub', host: 'api.github.com', reason: 'accepted by api.github.com' },
      { status: 'not_live', provider: 'GitHub', host: 'api.github.com', reason: 'rejected by api.github.com (HTTP 401)' },
    ])
    expect(by('npm_token', 'b.txt')).toEqual([{ status: 'unknown', provider: 'npm', host: 'registry.npmjs.org', reason: 'registry.npmjs.org had an error (HTTP 503)' }])
    expect(by('private_key', 'b.txt')).toEqual([{ status: 'unknown', provider: null, host: null, reason: 'no check for this kind of secret' }])
    // the same fields the plain --json has, and never the value
    for (const r of rows) expect(Object.keys(r)).toEqual(['file', 'line', 'col', 'type', 'severity', 'preview', 'rationale', 'verify'])
    expect(out).not.toContain(GH_LIVE)
    expect(out).not.toContain(NPM)
    expect(code).toBe(1)
    expect(err).toBe('\n4 secrets found: 1 live, 1 not live, 2 unknown\n')
  })

  it('--only-live lists the live rows only, exits 1 when there is one and 0 when there is none', async () => {
    const live = await run({ json: true, onlyLive: true })
    const rows = JSON.parse(live.out) as Array<{ verify: { status: string } }>
    expect(rows.map((r) => r.verify.status)).toEqual(['live'])
    expect(live.code).toBe(1)
    expect(live.err).toBe('\n1 live secret (4 found: 1 live, 1 not live, 2 unknown; only live ones listed)\n')

    const none = await run({ json: true, onlyLive: true, files: [FILES[0]!], verify: { fetch: async () => new Response('', { status: 401 }) } })
    expect(JSON.parse(none.out)).toEqual([])
    expect(none.code).toBe(0)
  })

  it('a clean input prints [] and exits 0 without asking anything', async () => {
    let asked = 0
    const r = await run({ json: true, files: [FILES[2]!], verify: { fetch: async () => (asked++, new Response('{}')) } })
    expect(JSON.parse(r.out)).toEqual([])
    expect(r.code).toBe(0)
    expect(asked).toBe(0)
  })

  it('--verify alone keeps the scan\'s exit code: 1 when anything was found, even if nothing is live', async () => {
    const r = await run({ json: true, files: [FILES[0]!], verify: { fetch: async () => new Response('', { status: 401 }) } })
    expect(r.code).toBe(1)
  })
})

describe('scan --verify, plain and styled text', () => {
  it('plain lines end with the status and the reason', async () => {
    const { out, err } = await run()
    expect(out.split('\n')).toEqual([
      'a.env:1:14  critical github_token             ghp_…2E4u  live: accepted by api.github.com',
      'a.env:2:5  critical github_token             ghp_…zX2c  not live: rejected by api.github.com (HTTP 401)',
      'b.txt:1:1  critical private_key              ----…----  unknown: no check for this kind of secret',
      'b.txt:4:11  critical npm_token                npm_…J3kL  unknown: registry.npmjs.org had an error (HTTP 503)',
      '',
    ])
    expect(err).toBe('\n4 secrets found: 1 live, 1 not live, 2 unknown\n')
  })

  it('--explain adds the reason a finding was flagged', async () => {
    const { out } = await run({ explain: true })
    expect(out).toMatch(/why: /)
  })

  it('the styled view marks each finding and says where the values went', async () => {
    const { out, code } = await run({ style: styleFor({ isTTY: true }, { FORCE_COLOR: '1' }), onePerSpan })
    const plain = out.replace(/\x1b\[[0-9;]*m/g, '')
    expect(plain).toMatch(/GitHub token {2}live accepted by api\.github\.com/)
    expect(plain).toMatch(/GitHub token {2}not live rejected by api\.github\.com/)
    expect(plain).not.toContain('Secret in KEY=value')
    expect(plain).toContain('4 secrets in 2 files. 1 live, 1 not live, 2 unknown.')
    expect(plain).toContain('Each value checked was sent only to its own provider; nothing else left this machine.')
    expect(plain).toContain('revoke it with its provider')
    expect(plain).not.toContain(GH_LIVE)
    expect(code).toBe(1)
  })

  it('the styled view says nothing was sent when no finding had a provider to ask', async () => {
    const { out } = await run({ style: styleFor({ isTTY: true }, { FORCE_COLOR: '1' }), files: [{ name: 'k.pem', text: PEM }] })
    expect(out.replace(/\x1b\[[0-9;]*m/g, '')).toContain('No value had a provider to ask, so nothing was sent.')
  })
})
