// Realistic files with planted fake secrets, for realistic.test.ts and the CLI's windowed scan test.
//
// The detector fixtures test one detector at a time in short contexts. Real files put many secrets
// of different kinds next to each other, in many formats, with values whose length differs from
// the vendor's usual one. This module builds such files from a seed, and records where each
// planted secret and each look-alike (a hash, a UUID, a placeholder) is, so a test can check what
// the engine reports against what is there.
//
// Vendor tokens are made from each detector's own positive fixtures, so every value is one the
// detector reads on its own: each character of a fixture is replaced by one the detector still
// accepts at that place, and the length is varied where the detector allows it. Nothing here is a
// real credential, and no whole credential-shaped literal is written in this file.

import type { Detector } from '../src/types.js'

// ---------------------------------------------------------------------------------------------
// randomness

/** mulberry32: small, fast, and the same on every machine. */
export class Rng {
  private a: number
  constructor(seed: number) {
    this.a = seed >>> 0
  }
  next(): number {
    this.a = (this.a + 0x6d2b79f5) >>> 0
    let t = this.a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  /** An integer in [lo, hi]. */
  int(lo: number, hi: number): number {
    return lo + Math.floor(this.next() * (hi - lo + 1))
  }
  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)]!
  }
  chance(p: number): boolean {
    return this.next() < p
  }
  str(alphabet: string, n: number): string {
    let s = ''
    for (let i = 0; i < n; i++) s += alphabet[Math.floor(this.next() * alphabet.length)]
    return s
  }
  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1))
      ;[items[i], items[j]] = [items[j]!, items[i]!]
    }
    return items
  }
}

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const LOWER = 'abcdefghijklmnopqrstuvwxyz'
const DIGIT = '0123456789'
const ALNUM = UPPER + LOWER + DIGIT
const HEX = '0123456789abcdef'
const B64 = ALNUM + '+/'
const B64URL = ALNUM + '-_'

const b64 = (s: string): string => Buffer.from(s, 'latin1').toString('base64')

// ---------------------------------------------------------------------------------------------
// what a file records

/** Where a planted secret is and what it is. */
export interface Planted {
  start: number
  end: number
  /** The detector the value was made for, or the kind of value for a secret found by its name. */
  source: string
  /** A group of sources, for reporting recall. */
  family: string
  /** True when the value itself spans lines: a key block, or a token wrapped by a terminal. */
  multiline: boolean
  /**
   * False when the engine is not expected to find it, with `why`. Such a value is still a
   * secret: a finding on it is not a false positive, and it is counted apart.
   */
  expected: boolean
  why?: string
}

/** A value that looks like a secret and is not one. */
export interface Decoy {
  start: number
  end: number
  kind: string
}

export interface Doc {
  format: string
  text: string
  secrets: Planted[]
  decoys: Decoy[]
}

/** Builds a file piece by piece, keeping the offsets of secrets and decoys. */
class Builder {
  private parts: string[] = []
  private length = 0
  readonly secrets: Planted[] = []
  readonly decoys: Decoy[] = []
  constructor(
    readonly format: string,
    private readonly eol = '\n',
  ) {}

  private put(s: string): [number, number] {
    const text = this.eol === '\n' ? s : s.replace(/\n/g, this.eol)
    const start = this.length
    this.parts.push(text)
    this.length += text.length
    return [start, this.length]
  }

  /** Plain text: the rest of the file. */
  t(s: string): this {
    this.put(s)
    return this
  }

  /** A line of plain text and its line break. */
  line(s = ''): this {
    return this.t(s + '\n')
  }

  /** A planted secret. */
  s(v: Value): this {
    const [start, end] = this.put(v.text)
    this.secrets.push({
      start,
      end,
      source: v.source,
      family: v.family,
      multiline: v.text.includes('\n'),
      expected: v.expected ?? true,
      ...(v.why === undefined ? {} : { why: v.why }),
    })
    return this
  }

  /** A look-alike that is not a secret. */
  d(text: string, kind: string): this {
    const [start, end] = this.put(text)
    this.decoys.push({ start, end, kind })
    return this
  }

  /** Another file pasted inside this one, as it is. */
  embed(doc: Doc): this {
    const at = this.length
    this.parts.push(doc.text)
    this.length += doc.text.length
    for (const p of doc.secrets) this.secrets.push({ ...p, start: p.start + at, end: p.end + at })
    for (const d of doc.decoys) this.decoys.push({ ...d, start: d.start + at, end: d.end + at })
    return this
  }

  build(): Doc {
    return { format: this.format, text: this.parts.join(''), secrets: this.secrets, decoys: this.decoys }
  }
}

/** A secret value to plant: its text, and what it is. */
export interface Value {
  text: string
  source: string
  family: string
  expected?: boolean
  why?: string
}

// ---------------------------------------------------------------------------------------------
// vendor tokens from the detectors' fixtures

/** Per position of a fixture value, the characters the detector accepts there. */
interface Template {
  detector: string
  base: string
  /** `allowed[i]` is the set at position i; one character means the position is fixed. */
  allowed: string[]
  /** Length changes the detector accepts, made at the last variable position. */
  deltas: number[]
  /** Whether a value reads on its own, or needs `NAME=` before it. */
  name?: string
  ok: (value: string) => boolean
}

// The detectors whose tokens are only reported next to the vendor's name, and names that say it.
const VENDOR_NAMES: Record<string, string[]> = {
  azure_ad_client_secret: ['AZURE_CLIENT_SECRET', 'azure_client_secret'],
  elevenlabs_key: ['ELEVENLABS_API_KEY', 'elevenlabs_api_key'],
  stripe_test_key: ['STRIPE_SECRET_KEY', 'stripe_secret_key'],
  cohere_key: ['COHERE_API_KEY', 'cohere_api_key'],
  azure_devops_pat: ['AZURE_DEVOPS_PAT', 'AZDO_PAT'],
  okta_token: ['OKTA_API_TOKEN', 'okta_api_token'],
  ethereum_private_key: ['WALLET_PRIVATE_KEY', 'DEPLOYER_PRIVATE_KEY'],
}

// Detectors found by the name a value is given, not by its shape; their values are made below.
const BY_NAME = new Set([
  'env_secret',
  'secret_assignment',
  'http_auth_header',
  'session_cookie',
  'base64_credentials',
  'url_credential_param',
  'password_in_text',
  'aws_secret_access_key',
  'db_connection_string',
])

function exactly(d: Detector, context: (v: string) => string, offset: (v: string) => number) {
  return (value: string): boolean => {
    const text = context(value)
    const at = offset(value)
    return d.scan(text).some((m) => m.start === at && m.end === at + value.length)
  }
}

function template(d: Detector, base: string, name?: string): Template | null {
  const ok =
    name === undefined
      ? exactly(d, (v) => v, () => 0)
      : exactly(d, (v) => `${name}=${v}`, () => name.length + 1)
  if (!ok(base)) return null
  const allowed: string[] = []
  for (let i = 0; i < base.length; i++) {
    const c = base[i]!
    if (!/[A-Za-z0-9]/.test(c)) {
      allowed.push(c)
      continue
    }
    // Inside a run of one repeated character, past the first few, the set is the same as at
    // the previous position; a value that breaks a rule this misses is caught when it is made.
    if (i > 8 && c === base[i - 1] && i < base.length - 2) {
      allowed.push(allowed[i - 1]!)
      continue
    }
    let set = ''
    for (const x of ALNUM) if (x === c || ok(base.slice(0, i) + x + base.slice(i + 1))) set += x
    allowed.push(set)
  }
  let last = -1
  for (let i = allowed.length - 1; i >= 0; i--) {
    if (allowed[i]!.length > 1) {
      last = i
      break
    }
  }
  const deltas: number[] = []
  if (last !== -1) {
    for (let delta = -24; delta <= 120; delta += delta < -4 || delta > 8 ? 4 : 1) {
      if (delta === 0) continue
      const filler = allowed[last]![0]!
      const v = delta < 0 ? base.slice(0, last + 1 + delta) + base.slice(last + 1) : base.slice(0, last) + filler.repeat(delta) + base.slice(last)
      if (delta < 0 && last + 1 + delta < 1) continue
      if (ok(v)) deltas.push(delta)
    }
  }
  return { detector: d.id, base, allowed, deltas, ...(name === undefined ? {} : { name }), ok }
}

function instance(r: Rng, t: Template, lengthen: boolean): string {
  for (let attempt = 0; attempt < 12; attempt++) {
    const chars = t.allowed.map((set, i) => (set.length > 1 ? r.pick([...set]) : t.base[i]!))
    let delta = 0
    if (lengthen && t.deltas.length > 0 && attempt < 8) delta = r.pick(t.deltas)
    let last = -1
    for (let i = chars.length - 1; i >= 0; i--) {
      if (t.allowed[i]!.length > 1) {
        last = i
        break
      }
    }
    if (delta < 0) chars.splice(last + 1 + delta, -delta)
    else if (delta > 0) chars.splice(last, 0, ...Array.from({ length: delta }, () => r.pick([...t.allowed[last]!])))
    const v = chars.join('')
    if (t.ok(v)) return v
  }
  return t.base
}

/** The vendor tokens of a set of detectors, ready to be varied. */
export class Tokens {
  /** Templates for values that read on their own, by detector. */
  readonly bare = new Map<string, Template[]>()
  /** Templates for values that need the vendor's name, by detector. */
  readonly named = new Map<string, Template[]>()
  /** Recovery phrases from the seed_phrase fixtures, planted as they are. */
  readonly phrases: string[] = []

  constructor(detectors: readonly Detector[]) {
    for (const d of detectors) {
      if (!d.defaultEnabled || BY_NAME.has(d.id)) continue
      for (const fixture of d.fixtures.positives) {
        const m = d.scan(fixture)[0]
        if (m === undefined || m.match.includes('\n')) continue
        // a recovery phrase is words, not a value a config file holds: chat pastes plant those
        if (/\s/.test(m.match)) {
          if (d.id === 'seed_phrase') this.phrases.push(m.match)
          continue
        }
        const names = VENDOR_NAMES[d.id]
        const t = names === undefined ? template(d, m.match) : template(d, m.match, names[0])
        if (t === null) continue
        const into = names === undefined ? this.bare : this.named
        into.set(d.id, [...(into.get(d.id) ?? []), t])
      }
    }
  }

  /** The ids of the detectors with bare tokens. */
  get ids(): string[] {
    return [...this.bare.keys()]
  }

  /** A token that reads on its own: any detector, or the one given. */
  token(r: Rng, id?: string): Value {
    const t = r.pick(this.bare.get(id ?? r.pick(this.ids))!)
    return { text: instance(r, t, r.chance(0.5)), source: t.detector, family: 'vendor token' }
  }

  /** A token that needs its vendor's name, and a name to give it. */
  vendorNamed(r: Rng): { value: Value; names: string[] } {
    const id = r.pick([...this.named.keys()])
    const t = r.pick(this.named.get(id)!)
    return { value: { text: instance(r, t, r.chance(0.5)), source: id, family: 'vendor token, named' }, names: VENDOR_NAMES[id]! }
  }
}

// ---------------------------------------------------------------------------------------------
// values found by their name

/** A password: letters, digits and a few symbols that need no quoting in any of the formats. */
// What the engine takes for a stand-in or a name rather than a value (_secret.ts PLACEHOLDER and
// NAMES_ITSELF): a random password that starts with `my-` or holds `token` is drawn again.
const STAND_IN = /^(?:my[_-]|your)|x{4}|example|dummy|placeholder|change_?me|replace|redacted|sample|pass(?:word|wd)|p[a4@]ss?w[o0]r?d|secret|token|credential|api_?key|private_?key/i

function password(r: Rng, min = 10, max = 20): string {
  for (;;) {
    const n = r.int(min, max)
    let s = r.pick([...UPPER + LOWER])
    while (s.length < n - 2) {
      const ch = r.chance(0.15) ? r.pick(['!', '%', '*', '_', '-', '+']) : r.pick([...ALNUM])
      // `%s` and `%d` read as a printf template, which the engine takes for a stand-in
      if (!(s.endsWith('%') && /[sd]/.test(ch))) s += ch
    }
    // a digit, and a letter of each case, so every name-based detector reads it as secret material
    s += r.pick([...DIGIT]) + r.pick([...LOWER])
    if (r.chance(0.5)) s = s[0]!.toUpperCase() + s.slice(1)
    if (!STAND_IN.test(s)) return s
  }
}

const opaque = (r: Rng, n = r.int(24, 48)): string => {
  for (;;) {
    const s = r.str(ALNUM, n)
    if (/\d/.test(s) && /[a-z]/.test(s) && /[A-Z]/.test(s)) return s
  }
}
const hex = (r: Rng, n: number): string => r.str(HEX, n)
const base64Key = (r: Rng, bytes = r.pick([24, 32, 48])): string => {
  for (;;) {
    const s = b64(r.str('\x00\x01\x02\x03\x04\x05\x06\x07\x08\x09\x0a\x0b\x0c\x0d\x0e\x0f\x10\x11\x12\x13\x14\x15\x16\x17\x18\x19\x1a\x1b\x1c\x1d\x1e\x1f\x80\x9f\xa0\xc3\xff', bytes))
    if (/\d/.test(s) && /[+/]/.test(s)) return s
  }
}
const b64url = (s: string): string => Buffer.from(s).toString('base64url')
const jwt = (r: Rng): string =>
  `${b64url(JSON.stringify({ alg: r.pick(['HS256', 'RS256']), typ: 'JWT' }))}.${b64url(
    JSON.stringify({ sub: opaque(r, 12), iat: 1765000000 + r.int(0, 9e6), exp: 1798000000 + r.int(0, 9e6), scope: r.pick(['read', 'deploy', 'admin']) }),
  )}.${r.str(B64URL, 43)}`

/** A value for a name that says it holds a password. */
export const passwordValue = (r: Rng): Value => ({ text: password(r), source: 'password', family: 'password' })

/** A value for a name that says it holds a key, a token or a secret. */
export function keyValue(r: Rng, tokens: Tokens): Value {
  const k = r.int(0, 5)
  if (k === 0) return { text: opaque(r), source: 'opaque key', family: 'named key' }
  if (k === 1) return { text: hex(r, r.pick([32, 40, 64])), source: 'hex key', family: 'named key' }
  if (k === 2) return { text: base64Key(r), source: 'base64 key', family: 'named key' }
  if (k === 3) return { text: jwt(r), source: 'jwt', family: 'named key' }
  return tokens.token(r)
}

// ---------------------------------------------------------------------------------------------
// private keys

const PEM_KINDS = ['RSA PRIVATE KEY', 'PRIVATE KEY', 'EC PRIVATE KEY', 'OPENSSH PRIVATE KEY', 'ENCRYPTED PRIVATE KEY', 'DSA PRIVATE KEY']

/** Random base64 of `n` characters, `n` a multiple of four, padded as an encoder pads it. */
function base64Body(r: Rng, n: number): string {
  const pad = r.pick([0, 0, 1, 2])
  return r.str(B64, n - pad) + '='.repeat(pad)
}

function wrap(s: string, width: number): string {
  const out: string[] = []
  for (let i = 0; i < s.length; i += width) out.push(s.slice(i, i + width))
  return out.join('\n')
}

/** A PEM private key with a random body, wrapped the way the tool that writes it wraps. */
export function pem(r: Rng): Value {
  const kind = r.pick(PEM_KINDS)
  const width = kind === 'OPENSSH PRIVATE KEY' ? 70 : r.pick([64, 64, 76])
  const body = kind === 'OPENSSH PRIVATE KEY' ? b64('openssh-key-v1\0') + base64Body(r, 4 * r.int(75, 425)) : base64Body(r, 4 * r.int(40, 400))
  const headers = kind === 'RSA PRIVATE KEY' && r.chance(0.2) ? `Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,${hex(r, 32).toUpperCase()}\n\n` : ''
  return { text: `-----BEGIN ${kind}-----\n${headers}${wrap(body, width)}\n-----END ${kind}-----`, source: 'private_key', family: 'private key' }
}

/** A PEM key cut off before its END line, as a chat box or a terminal cuts it, after a few lines of its body. */
export function pemCut(r: Rng): Value {
  const full = pem(r).text.split('\n')
  // BEGIN, and the headers of an encrypted key with the blank line after them
  const head = full[1]!.startsWith('Proc-Type') ? 4 : 1
  const keep = full.slice(0, Math.min(full.length - 1, head + r.int(2, 7)))
  return { text: keep.join('\n'), source: 'private_key_partial', family: 'private key' }
}

export function pgp(r: Rng): Value {
  const body = wrap(base64Body(r, 4 * r.int(100, 300)), 64)
  return {
    text: `-----BEGIN PGP PRIVATE KEY BLOCK-----\n${r.chance(0.5) ? 'Comment: GPGTools\n' : ''}\n${body}\n=${r.str(B64, 4)}\n-----END PGP PRIVATE KEY BLOCK-----`,
    source: 'pgp_private_key',
    family: 'private key',
  }
}

export function putty(r: Rng): Value {
  const pub = wrap(r.str(B64, 68), 64).split('\n')
  const priv = wrap(base64Body(r, 4 * r.int(10, 50)), 64).split('\n')
  return {
    text: [
      `PuTTY-User-Key-File-3: ssh-ed25519`,
      'Encryption: none',
      `Comment: ${r.pick(['ed25519-key-20260102', 'deploy@ci', 'me@laptop'])}`,
      `Public-Lines: ${pub.length}`,
      ...pub,
      `Private-Lines: ${priv.length}`,
      ...priv,
      `Private-MAC: ${hex(r, 64)}`,
    ].join('\n'),
    source: 'putty_private_key',
    family: 'private key',
  }
}

// ---------------------------------------------------------------------------------------------
// what is not a secret

const WORDS = 'alpha bravo cedar delta ember fable grove harbor iris juniper kestrel lumen maple nectar orbit pine quartz raven sierra tundra umber vale willow yonder zephyr'.split(' ')
const word = (r: Rng): string => r.pick(WORDS)
const host = (r: Rng): string => r.pick(['api.acme-data.io', 'acme.io', 'app.northwind.dev', 'files.contoso-cdn.net', 'status.globex.cloud', 'hooks.initech.app'])
const semver = (r: Rng): string => `${r.int(0, 24)}.${r.int(0, 40)}.${r.int(0, 30)}`
const uuid = (r: Rng): string => `${hex(r, 8)}-${hex(r, 4)}-4${hex(r, 3)}-${r.pick(['8', '9', 'a', 'b'])}${hex(r, 3)}-${hex(r, 12)}`
const isoTime = (r: Rng): string =>
  `2026-${String(r.int(1, 12)).padStart(2, '0')}-${String(r.int(1, 28)).padStart(2, '0')}T${String(r.int(0, 23)).padStart(2, '0')}:${String(r.int(0, 59)).padStart(2, '0')}:${String(r.int(0, 59)).padStart(2, '0')}.${r.int(100, 999)}Z`

/** A look-alike and its kind. */
type Fake = [string, string]

function decoyValue(r: Rng): Fake {
  switch (r.int(0, 11)) {
    case 0:
      return [hex(r, 40), 'commit sha']
    case 1:
      return [hex(r, 64), 'sha256']
    case 2:
      return [uuid(r), 'uuid']
    case 3:
      return [`sha512-${r.str(B64, 86)}==`, 'integrity hash']
    case 4:
      return [r.pick(['', 'v']) + semver(r), 'version']
    case 5:
      return [`https://${host(r)}/v${r.int(1, 3)}/${word(r)}s?page=${r.int(1, 9)}&limit=${r.pick([20, 50, 100])}`, 'url without credentials']
    case 6:
      return [b64(JSON.stringify({ theme: r.pick(['dark', 'light']), locale: r.pick(['en-US', 'it-IT', 'de-DE']), pageSize: r.pick([25, 50]) })), 'base64 config']
    case 7:
      return [r.pick(['your-api-key-here', 'changeme', '${API_KEY}', '<TOKEN>', 'xxxxxxxxxxxxxxxx', '********', '{{ .Values.apiKey }}', 'REPLACE_ME']), 'placeholder']
    case 8:
      return [`sha256:${hex(r, 64)}`, 'image digest']
    case 9:
      return [hex(r, 32), 'trace id']
    case 10:
      return [`${r.int(100000000000, 999999999999)}`, 'account id']
    default:
      return [`${r.pick(['/var/lib', '/opt', '/etc', '/srv'])}/${word(r)}/${word(r)}-${r.int(1, 9)}.${r.pick(['json', 'yaml', 'conf'])}`, 'file path']
  }
}

// ---------------------------------------------------------------------------------------------
// formats

/** What a format builder is given. */
export interface Ctx {
  r: Rng
  tokens: Tokens
}

const ENV_SECRET_NAMES = [
  'DB_PASSWORD', 'POSTGRES_PASSWORD', 'REDIS_PASSWORD', 'MYSQL_ROOT_PASSWORD', 'ADMIN_PASSWORD', 'SMTP_PASSWORD', 'RABBITMQ_DEFAULT_PASS',
]
const ENV_KEY_NAMES = [
  'API_KEY', 'SECRET_KEY', 'JWT_SECRET', 'SESSION_SECRET', 'AUTH_TOKEN', 'ACCESS_TOKEN', 'CLIENT_SECRET', 'ENCRYPTION_KEY', 'SIGNING_KEY',
  'WEBHOOK_SECRET', 'MASTER_KEY', 'APP_SECRET', 'INTERNAL_API_TOKEN', 'SERVICE_ACCOUNT_TOKEN', 'PAYMENTS_API_KEY',
]
// Names for a token whose detector knows it by its shape: any name will do, including one that
// says nothing about a secret.
const ENV_TOKEN_NAMES = ['GITHUB_TOKEN', 'OPENAI_API_KEY', 'STRIPE_KEY', 'SLACK_BOT_TOKEN', 'NPM_TOKEN', 'HF_TOKEN', 'UPSTREAM', 'VENDOR_CRED', 'DEPLOY_HOOK', 'X_CONFIG']

/** A secret and a name for it, for formats that write `NAME=value` or `name: value`. */
function namedSecret(c: Ctx, style: 'env' | 'snake' | 'camel'): { name: string; value: Value } {
  const { r, tokens } = c
  const k = r.int(0, 9)
  let name: string
  let value: Value
  if (k <= 1) {
    name = r.pick(ENV_SECRET_NAMES)
    value = passwordValue(r)
  } else if (k <= 4) {
    name = r.pick(ENV_KEY_NAMES)
    value = keyValue(r, tokens)
  } else if (k === 5) {
    const v = tokens.vendorNamed(r)
    name = r.pick(v.names).toUpperCase()
    value = v.value
  } else {
    name = r.pick(ENV_TOKEN_NAMES)
    value = tokens.token(r)
  }
  return { name: restyle(name, style), value }
}

function restyle(name: string, style: 'env' | 'snake' | 'camel'): string {
  if (style === 'env') return name
  const lower = name.toLowerCase()
  if (style === 'snake') return lower
  return lower.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase())
}

// Non-secret settings, some under names that mention a secret's word.
function envSetting(r: Rng, b: Builder, prefix = '', eq = '='): void {
  switch (r.int(0, 18)) {
    case 0:
      b.t(`${prefix}NODE_ENV${eq}`).t(r.pick(['production', 'development', 'staging']))
      break
    case 1:
      b.t(`${prefix}PORT${eq}${r.pick([3000, 8080, 8000, 5000])}`)
      break
    case 2:
      b.t(`${prefix}LOG_LEVEL${eq}${r.pick(['info', 'debug', 'warn'])}`)
      break
    case 3:
      b.t(`${prefix}APP_VERSION${eq}`).d(semver(r), 'version')
      break
    case 4:
      b.t(`${prefix}GIT_SHA${eq}`).d(hex(r, 40), 'commit sha')
      break
    case 5:
      b.t(`${prefix}API_BASE_URL${eq}`).d(`https://${host(r)}/v${r.int(1, 3)}`, 'url without credentials')
      break
    case 6:
      b.t(`${prefix}REQUEST_ID_PREFIX${eq}`).d(uuid(r), 'uuid')
      break
    case 7:
      b.t(`${prefix}${r.pick(['OPENAI_API_KEY', 'STRIPE_SECRET_KEY', 'API_KEY', 'DB_PASSWORD'])}${eq}`).d(r.pick(['your-api-key-here', 'changeme', '${API_KEY}', '<TOKEN>', 'REPLACE_ME']), 'placeholder')
      break
    case 8:
      b.t(`${prefix}TOKEN_TTL_SECONDS${eq}${r.pick([300, 3600, 86400])}`)
      break
    case 9:
      b.t(`${prefix}PASSWORD_MIN_LENGTH${eq}${r.int(8, 16)}`)
      break
    case 10:
      b.t(`${prefix}CACHE_DIR${eq}`).d(`/var/cache/${word(r)}`, 'file path')
      break
    case 11:
      b.t(`${prefix}FEATURE_FLAGS${eq}${word(r)},${word(r)},${word(r)}`)
      break
    case 12:
      b.t(`${prefix}CHECKSUM_SHA256${eq}`).d(hex(r, 64), 'sha256')
      break
    case 13:
      b.t(`${prefix}TIMEZONE${eq}Europe/Rome`)
      break
    case 14:
      b.t(`${prefix}NEXTAUTH_URL${eq}`).d(r.pick(['http://localhost:3000', `https://${host(r)}`]), 'url without credentials')
      break
    case 15:
      b.t(`${prefix}AUTH0_DOMAIN${eq}`).d(`${word(r)}.${r.pick(['eu', 'us'])}.auth0.com`, 'hostname')
      break
    case 16:
      b.t(`${prefix}GOOGLE_APPLICATION_CREDENTIALS${eq}`).d(`/var/secrets/google/${word(r)}-sa.json`, 'file path')
      break
    case 17:
      b.t(`${prefix}OAUTH_TOKEN_URL${eq}`).d(`https://auth.${host(r)}/oauth2/v${r.int(1, 2)}/token`, 'url without credentials')
      break
    default:
      b.t(`${prefix}SENTRY_DSN${eq}`).d(`https://${hex(r, 32)}@o${r.int(100000, 999999)}.ingest.sentry.io/${r.int(1000000, 9999999)}`, 'sentry dsn')
  }
}

function connectionString(r: Rng): Value {
  const scheme = r.pick(['postgres', 'postgresql', 'mysql', 'mongodb', 'redis', 'amqp', 'mongodb+srv'])
  const user = r.pick(['app', 'admin', 'svc_api', 'root', 'deploy'])
  const port = { postgres: 5432, postgresql: 5432, mysql: 3306, mongodb: 27017, redis: 6379, amqp: 5672, 'mongodb+srv': 0 }[scheme]!
  const h = scheme === 'mongodb+srv' ? `cluster0.${r.str(LOWER + DIGIT, 5)}.mongodb.net` : r.pick(['db', 'db.internal', '10.0.3.17', 'prod-db.cluster-c9x.eu-west-1.rds.amazonaws.com', 'cache'])
  const text = `${scheme}://${scheme === 'redis' && r.chance(0.5) ? '' : user}:${password(r)}@${h}${port ? `:${port}` : ''}`
  return { text, source: 'connection string', family: 'connection string' }
}

function envFile(c: Ctx): Doc {
  const { r } = c
  const crlf = r.chance(0.2)
  const b = new Builder('.env', crlf ? '\r\n' : '\n')
  const exported = r.chance(0.25)
  b.line(r.pick(['# Application settings', '# copy to .env.local and fill in', `# generated ${isoTime(r).slice(0, 10)}`, '# --- runtime ---']))
  const n = r.int(4, 14)
  for (let i = 0; i < n; i++) {
    const lead = exported ? 'export ' : ''
    const roll = r.int(0, 9)
    if (roll < 4) {
      const { name, value } = namedSecret(c, 'env')
      const q = r.pick(['', '', '"', "'"])
      b.t(`${lead}${name}=${q}`).s(value).t(q)
    } else if (roll === 4) {
      b.t(`${lead}${r.pick(['DATABASE_URL', 'REDIS_URL', 'MONGO_URI', 'AMQP_URL'])}=`).s(connectionString(r)).t(`/${r.pick(['app', '0', 'prod', ''])}`)
    } else if (roll === 6 && r.chance(0.2)) {
      const value = r.str(UPPER + LOWER, r.int(10, 16))
      b.t(`${lead}${r.pick(ENV_SECRET_NAMES)}=`).s({ text: value, source: 'password, letters only', family: 'password', expected: false, why: 'letters only, read as a word: the trade every name-based detector makes' })
    } else if (roll === 5 && r.chance(0.5)) {
      b.t(`${lead}AWS_ACCESS_KEY_ID=`).s(c.tokens.token(r, 'aws_access_key_id')).line()
      b.t(`${lead}AWS_SECRET_ACCESS_KEY=`).s({ text: r.str(B64, 40), source: 'aws secret key', family: 'aws pair' })
    } else {
      envSetting(r, b, lead)
    }
    if (r.chance(0.15)) b.t(' '.repeat(r.int(1, 3))) // trailing spaces
    if (r.chance(0.1)) b.t(` # ${word(r)}`)
    b.line()
    if (r.chance(0.15)) b.line()
    if (r.chance(0.1)) b.line(`# ${word(r)} ${word(r)}`)
  }
  return b.build()
}

function yamlScalar(r: Rng): string {
  return r.pick(['', '', '"', "'"])
}

function dockerCompose(c: Ctx): Doc {
  const { r } = c
  const b = new Builder('docker-compose.yml')
  b.line(r.chance(0.5) ? 'version: "3.9"' : '# docker compose up -d').line('services:')
  b.line('  db:').t('    image: postgres:').d(`${r.int(13, 17)}.${r.int(0, 6)}-alpine`, 'version').line()
  b.line('    environment:').line('      POSTGRES_USER: app')
  // a compose file for tests sets a password anyone would guess
  if (r.chance(0.25)) b.t('      POSTGRES_PASSWORD: ').d(`${r.pick(['test', 'admin', 'root', 'demo'])}${r.int(1, 9999)}`, 'test password').line()
  else b.t('      POSTGRES_PASSWORD: ').s(passwordValue(r)).line()
  b.line('      POSTGRES_DB: app').line('    volumes:').line('      - pgdata:/var/lib/postgresql/data')
  b.line('  api:')
  if (r.chance(0.5)) b.t('    image: ghcr.io/acme/api@').d(`sha256:${hex(r, 64)}`, 'image digest').line()
  else b.t('    image: ghcr.io/acme/api:').d(semver(r), 'version').line()
  b.line('    depends_on: [db]').line('    ports:').line(`      - "${r.pick([8080, 3000])}:${r.pick([8080, 3000])}"`)
  b.line('    environment:')
  const list = r.chance(0.5)
  const n = r.int(2, 6)
  for (let i = 0; i < n; i++) {
    const roll = r.int(0, 5)
    if (roll <= 2) {
      const { name, value } = namedSecret(c, 'env')
      if (list) b.t(`      - ${name}=`).s(value).line()
      else {
        const q = yamlScalar(r)
        b.t(`      ${name}: ${q}`).s(value).line(q)
      }
    } else if (roll === 3) {
      b.t(list ? '      - DATABASE_URL=' : '      DATABASE_URL: ').s(connectionString(r)).line('/app')
    } else if (roll === 4) {
      const url = r.pick(['postgres://app:${POSTGRES_PASSWORD}@db:5432/app', 'postgres://postgres:postgres@db:5432/app', 'redis://:password@redis:6379/0', 'mysql://root:example@mysql:3306/app'])
      b.t(list ? '      - DATABASE_URL=' : '      DATABASE_URL: ').d(url, 'placeholder').line()
    } else {
      b.t(list ? '      - ' : '      ')
      envSetting(r, b, '', list ? '=' : ': ')
      b.line()
    }
  }
  b.line('volumes:').line('  pgdata: {}')
  return b.build()
}

function k8sSecret(c: Ctx): Doc {
  const { r } = c
  const b = new Builder('k8s secret')
  b.line('apiVersion: v1').line('kind: Secret').line('metadata:').line(`  name: ${word(r)}-credentials`).line(`  namespace: ${r.pick(['prod', 'staging', 'default'])}`)
  b.line('  labels:').line(`    app.kubernetes.io/version: "${semver(r)}"`).t('    pipeline/commit: "').d(hex(r, 40), 'commit sha').line('"')
  b.line('type: Opaque')
  if (r.chance(0.7)) {
    b.line('data:')
    b.t('  username: ').d(b64(r.pick(['app', 'admin', 'deploy'])), 'base64 config').line()
    const n = r.int(1, 3)
    for (let i = 0; i < n; i++) {
      const k = r.int(0, 3)
      if (k === 0) {
        b.t('  password: ').s({ ...passwordValue(r), text: b64(password(r)), source: 'base64 password' }).line()
      } else if (k === 1) {
        const t = c.tokens.token(r)
        b.t(`  ${r.pick(['api-key', 'API_TOKEN', 'token', 'secret-key'])}: `).s({ ...t, text: b64(t.text), family: 'encoded token' }).line()
      } else if (k === 2) {
        const key = pem(r)
        b.t('  tls.key: ').s({ ...key, text: b64(key.text + '\n'), family: 'encoded private key' }).line()
      } else {
        b.t('  config.json: ').d(b64(JSON.stringify({ region: 'eu-west-1', retries: r.int(1, 5), endpoint: `https://${host(r)}` })), 'base64 config').line()
      }
    }
  }
  if (r.chance(0.6)) {
    b.line('stringData:')
    const n = r.int(1, 3)
    for (let i = 0; i < n; i++) {
      const { name, value } = namedSecret(c, r.chance(0.5) ? 'env' : 'snake')
      const q = yamlScalar(r)
      b.t(`  ${name}: ${q}`).s(value).line(q)
    }
  }
  if (r.chance(0.5)) {
    b.line('---').line('apiVersion: v1').line('kind: ConfigMap').line('metadata:').line(`  name: ${word(r)}-config`).line('data:')
    b.line(`  LOG_LEVEL: ${r.pick(['info', 'debug'])}`).t('  API_URL: ').d(`https://${host(r)}/v2`, 'url without credentials').line()
    b.t('  BUILD_ID: "').d(uuid(r), 'uuid').line('"')
    b.line('  app.yaml: |').line('    server:').line(`      port: ${r.pick([8080, 9090])}`).line(`      readTimeout: ${r.int(5, 60)}s`)
    if (r.chance(0.4)) {
      const { name, value } = namedSecret(c, 'snake')
      b.t(`  ${name}: `).s(value).line()
    }
  }
  return b.build()
}

function terraform(c: Ctx): Doc {
  const { r } = c
  const vars = r.chance(0.5)
  const b = new Builder(vars ? 'terraform.tfvars' : 'main.tf')
  if (vars) {
    b.line(`region         = "${r.pick(['eu-west-1', 'us-east-1'])}"`).line(`environment    = "${r.pick(['prod', 'staging'])}"`).line(`instance_count = ${r.int(1, 6)}`)
    const n = r.int(1, 4)
    for (let i = 0; i < n; i++) {
      if (r.chance(0.5)) b.t(`${r.pick(['db_password', 'admin_password', 'rds_master_password'])} = "`).s(passwordValue(r)).line('"')
      else b.t(`${r.pick(['cloudflare_api_token', 'datadog_api_key', 'github_token', 'pagerduty_token', 'vault_token'])} = "`).s(keyValue(r, c.tokens)).line('"')
    }
    b.line('tags = {').line(`  team    = "${word(r)}"`).t('  commit  = "').d(hex(r, 40), 'commit sha').line('"').line('}')
    return b.build()
  }
  b.line('terraform {').line('  required_version = ">= 1.6.0"').line('  required_providers {').line('    aws = {').line('      source  = "hashicorp/aws"').line(`      version = "~> ${r.int(4, 5)}.${r.int(0, 80)}"`).line('    }').line('  }')
  b.line('  backend "s3" {').line(`    bucket = "acme-tf-state"`).line(`    key    = "prod/terraform.tfstate"`).line('  }').line('}').line()
  if (r.chance(0.6)) {
    b.line('provider "aws" {').line('  region     = "eu-west-1"')
    b.t('  access_key = "').s(c.tokens.token(r, 'aws_access_key_id')).line('"')
    b.t('  secret_key = "').s({ text: r.str(B64, 40), source: 'aws secret key', family: 'aws pair' }).line('"').line('}').line()
  }
  b.line('resource "aws_db_instance" "main" {').line(`  identifier     = "${word(r)}-prod"`).line('  engine         = "postgres"').line(`  engine_version = "${r.int(13, 16)}.${r.int(1, 9)}"`).line('  username       = "acme"')
  b.t('  password       = "').s(passwordValue(r)).line('"').line('  skip_final_snapshot = true').line('}').line()
  b.line('variable "db_password" {').line('  type      = string').line('  sensitive = true')
  if (r.chance(0.3)) b.t('  default   = "').s({ ...passwordValue(r), expected: false, why: "a variable's default: the name is the block's label, lines above" }).line('"')
  b.line('}')
  if (r.chance(0.5)) b.line().line('data "aws_caller_identity" "current" {}').t('# account ').d(`${r.int(100000000000, 999999999999)}`, 'account id').line()
  return b.build()
}

/** A JSON object of settings and secrets, written pretty or minified. */
function jsonConfig(c: Ctx): Doc {
  const { r } = c
  const pretty = r.chance(0.6)
  const b = new Builder(pretty ? 'config.json' : 'config.min.json')
  const ind = (n: number): string => (pretty ? '\n' + '  '.repeat(n) : '')
  const sp = pretty ? ' ' : ''
  const kv = (n: number, key: string): Builder => b.t(`${ind(n)}"${key}":${sp}`)
  b.t('{')
  kv(1, 'name').t(`"${word(r)}-service",`)
  kv(1, 'version').t('"').d(semver(r), 'version').t('",')
  kv(1, 'build').t('"').d(hex(r, 40), 'commit sha').t('",')
  kv(1, 'database').t('{')
  kv(2, 'host').t(`"${r.pick(['db.internal', 'localhost', '10.0.3.17'])}",`)
  kv(2, 'port').t(`${r.pick([5432, 3306])},`)
  kv(2, 'user').t('"app",')
  kv(2, r.pick(['password', 'pass', 'dbPassword'])).t('"').s(passwordValue(r)).t('"')
  b.t(`${ind(1)}},`)
  const n = r.int(1, 4)
  kv(1, 'integrations').t('{')
  for (let i = 0; i < n; i++) {
    const { name, value } = namedSecret(c, r.chance(0.5) ? 'camel' : 'snake')
    kv(2, `${word(r)}${i}`).t('{')
    kv(3, 'enabled').t('true,')
    kv(3, name).t('"').s(value).t('"')
    b.t(`${ind(2)}}${i < n - 1 ? ',' : ''}`)
  }
  b.t(`${ind(1)}},`)
  kv(1, 'requestId').t('"').d(uuid(r), 'uuid').t('",')
  kv(1, 'endpoint').t('"').d(`https://${host(r)}/v1/${word(r)}`, 'url without credentials').t('",')
  kv(1, 'apiKey').t('"').d(r.pick(['your-api-key-here', '${API_KEY}', '<TOKEN>']), 'placeholder').t('",')
  kv(1, 'integrity').t('"').d(`sha512-${r.str(B64, 86)}==`, 'integrity hash').t('"')
  b.t(pretty ? '\n}\n' : '}')
  return b.build()
}

function toml(c: Ctx): Doc {
  const { r } = c
  const b = new Builder('config.toml')
  b.line('# app config').line('[server]').line('host = "0.0.0.0"').line(`port = ${r.pick([8080, 8000])}`).line()
  b.line('[database]').t('url = "').s(connectionString(r)).line('/app"').t('password = "').s(passwordValue(r)).line('"').line(`pool_size = ${r.int(5, 50)}`).line()
  const n = r.int(1, 3)
  for (let i = 0; i < n; i++) {
    b.line(`[integrations.${word(r)}]`)
    const { name, value } = namedSecret(c, 'snake')
    const q = r.pick(['"', "'"])
    b.t(`${name} = ${q}`).s(value).line(q).line()
  }
  if (r.chance(0.5)) {
    b.line('[smtp]').line(`host = "smtp.${host(r)}"`)
    if (r.chance(0.6)) b.line('user = "mailer"').t('pass = "').s(passwordValue(r)).line('"').line()
    else b.t('pass = "').s({ ...passwordValue(r), expected: false, why: '`pass` with no user before it, which as often counts or flags' }).line('"').line()
  }
  b.line('[release]').t('version = "').d(semver(r), 'version').line('"').t('commit = "').d(hex(r, 40), 'commit sha').line('"')
  return b.build()
}

function ini(c: Ctx): Doc {
  const { r } = c
  if (r.chance(0.5)) {
    const b = new Builder('aws credentials')
    const profiles = r.int(1, 3)
    for (let i = 0; i < profiles; i++) {
      b.line(i === 0 ? '[default]' : `[profile ${word(r)}]`)
      b.t('aws_access_key_id = ').s(c.tokens.token(r, 'aws_access_key_id')).line()
      b.t('aws_secret_access_key = ').s({ text: r.str(B64, 40), source: 'aws secret key', family: 'aws pair' }).line()
      b.line(`region = ${r.pick(['eu-west-1', 'us-east-1', 'eu-central-1'])}`).line('output = json').line()
    }
    // a role assumed with those keys: an account id and an ARN, no secret
    b.line(`[profile ${word(r)}-admin]`).t('role_arn = arn:aws:iam::').d(`${r.int(100000000000, 999999999999)}`, 'account id').line(':role/admin')
    b.line('source_profile = default')
    return b.build()
  }
  const b = new Builder('my.cnf')
  b.line('[client]').line('user = root').t('password = ').s(passwordValue(r)).line().line('host = 127.0.0.1').line('port = 3306').line()
  b.line('[mysqld]').line('max_connections = 200').line('innodb_buffer_pool_size = 1G').t('datadir = ').d('/var/lib/mysql', 'file path').line()
  if (r.chance(0.5)) {
    b.line('[app]')
    const { name, value } = namedSecret(c, 'snake')
    b.t(`${name} = `).s(value).line()
  }
  return b.build()
}

function properties(c: Ctx): Doc {
  const { r } = c
  const b = new Builder('application.properties')
  b.line('# Database').line('spring.datasource.url=jdbc:postgresql://db:5432/app').line('spring.datasource.username=app')
  b.t(`spring.datasource.password${r.pick(['=', ' = ', ': '])}`).s(passwordValue(r)).line()
  b.line('! management').line('management.endpoints.web.exposure.include=health,info').line(`server.port=${r.pick([8080, 8443])}`)
  const n = r.int(1, 3)
  for (let i = 0; i < n; i++) {
    const k = r.int(0, 2)
    if (k === 0) b.t('app.jwt.secret=').s(keyValue(r, c.tokens)).line()
    else if (k === 1) b.t('mail.smtp.password=').s(passwordValue(r)).line()
    else b.t(`${word(r)}.api.key=`).s(keyValue(r, c.tokens)).line()
  }
  b.t('build.commit=').d(hex(r, 40), 'commit sha').line().t('build.version=').d(semver(r), 'version').line()
  return b.build()
}

function shellScript(c: Ctx): Doc {
  const { r, tokens } = c
  const b = new Builder('deploy.sh')
  b.line('#!/usr/bin/env bash').line('set -euo pipefail').line()
  b.line(`export AWS_REGION=${r.pick(['eu-west-1', 'us-east-1'])}`)
  b.t('API="').d(`https://${host(r)}/v1`, 'url without credentials').line('"')
  const n = r.int(2, 5)
  for (let i = 0; i < n; i++) {
    const k = r.int(0, 7)
    if (k === 0) {
      const { name, value } = namedSecret(c, 'env')
      const q = r.pick(['"', "'", ''])
      b.t(`export ${name}=${q}`).s(value).line(q)
    } else if (k === 1) {
      b.t('curl -fsS -H "Authorization: Bearer ').s(keyValue(r, tokens)).line(`" "$API/${word(r)}"`)
    } else if (k === 2) {
      if (r.chance(0.5)) b.line('curl -fsS -H "Authorization: Bearer $TOKEN" "$API/health"')
      else b.t('curl -u "$CI_USER:').d('$CI_PASSWORD', 'placeholder').line('" "$API/upload"')
    } else if (k === 3) {
      b.line(`cat > /etc/${word(r)}/.env <<EOF`)
      const { name, value } = namedSecret(c, 'env')
      b.t(`${name}=`).s(value).line()
      b.line(`LOG_LEVEL=info`).line('EOF')
    } else if (k === 4) {
      b.t(`curl -sS -X POST "https://${host(r)}/api?${r.pick(['api_key', 'access_token', 'token'])}=`).s({ text: opaque(r), source: 'url parameter', family: 'url parameter' }).line(`&q=${word(r)}"`)
    } else if (k === 5) {
      b.t('curl -u "deploy:').s(passwordValue(r)).line(`" "$API/upload"`)
    } else if (k === 6) {
      b.t(`docker pull ghcr.io/acme/${word(r)}@`).d(`sha256:${hex(r, 64)}`, 'image digest').line()
      b.line(`docker run --rm -u ${r.int(1000, 1999)}:${r.int(1000, 1999)} ghcr.io/acme/${word(r)} migrate`)
    } else {
      // `base64` wraps what it writes at 76 columns
      const key = pem(r)
      b.line(`base64 -d > ~/.ssh/${word(r)}_rsa <<'EOF'`).s({ ...key, text: wrap(b64(key.text + '\n'), 76), family: 'encoded private key' }).line().line('EOF')
    }
  }
  b.line('echo "done"')
  return b.build()
}

function source(c: Ctx): Doc {
  const { r, tokens } = c
  const lang = r.pick(['python', 'js', 'go'])
  const b = new Builder(`${lang} source`)
  const n = r.int(1, 4)
  if (lang === 'python') {
    b.line('import os').line('import requests').line()
    b.t('API_URL = "').d(`https://${host(r)}/v2`, 'url without credentials').line('"').line('TIMEOUT = 30')
    for (let i = 0; i < n; i++) {
      const { name, value } = namedSecret(c, r.chance(0.5) ? 'env' : 'snake')
      const q = r.pick(['"', "'"])
      b.t(`${name} = ${q}`).s(value).line(q)
    }
    b.line('DB_PASSWORD = os.environ["DB_PASSWORD"]').line()
    b.t('client = OpenAI(api_key="').s(tokens.token(r, 'openai_key')).line('")')
    b.line('def fetch(path):').line('    return requests.get(f"{API_URL}/{path}", timeout=TIMEOUT)')
  } else if (lang === 'js') {
    b.line("import express from 'express'").line().line('const config = {').line('  port: process.env.PORT || 3000,')
    for (let i = 0; i < n; i++) {
      const { name, value } = namedSecret(c, 'camel')
      const q = r.pick(['"', "'", '`'])
      b.t(`  ${name}: ${q}`).s(value).line(`${q},`)
    }
    b.line('  apiKey: process.env.API_KEY,').t("  buildId: '").d(uuid(r), 'uuid').line("',").line('}').line()
    if (r.chance(0.3)) {
      b.line("export const s3 = new S3Client({").line("  region: 'eu-west-1',").t("  credentials: { accessKeyId: '").s(tokens.token(r, 'aws_access_key_id'))
      b.t("', secretAccessKey: '").s({ text: r.str(B64, 40), source: 'aws secret key', family: 'aws pair' }).line("' },").line('})').line()
    }
    b.line('export default config')
  } else {
    b.line('package main').line().line('import "net/http"').line().line('const (').t('\tapiBase  = "').d(`https://${host(r)}`, 'url without credentials').line('"')
    for (let i = 0; i < n; i++) {
      const { name, value } = namedSecret(c, 'camel')
      b.t(`\t${name} = "`).s(value).line('"')
    }
    b.line(')').line().line('func main() {').line('\thttp.ListenAndServe(":8080", nil)').line('}')
  }
  return b.build()
}

function githubActions(c: Ctx): Doc {
  const { r, tokens } = c
  const b = new Builder('github actions')
  b.line('name: deploy').line('on:').line('  push:').line('    branches: [main]').line('permissions:').line('  contents: read').line('  id-token: write').line('jobs:').line('  deploy:').line('    runs-on: ubuntu-24.04').line('    env:')
  b.t('      NODE_VERSION: ').d(semver(r), 'version').line()
  b.t('      NPM_TOKEN: ').d('${{ secrets.NPM_TOKEN }}', 'placeholder').line()
  if (r.chance(0.7)) {
    const { name, value } = namedSecret(c, 'env')
    b.t(`      ${name}: `).s(value).line()
  }
  b.line('    steps:').t('      - uses: actions/checkout@').d(hex(r, 40), 'commit sha').line(' # v4.2.2')
  b.t('      - uses: actions/setup-node@').d(hex(r, 40), 'commit sha').line().line('        with:').line('          node-version: ${{ env.NODE_VERSION }}')
  b.line('      - run: npm ci').line('      - run: |')
  b.t('          curl -fsS -H "Authorization: Bearer ').s(keyValue(r, tokens)).line('" \\').line(`            https://${host(r)}/deploy`)
  return b.build()
}

function ciLog(c: Ctx): Doc {
  const { r, tokens } = c
  const b = new Builder('ci log')
  const ts = (): string => isoTime(r)
  b.line(`${ts()} ##[group]Run npm ci`).line(`${ts()} added ${r.int(200, 1400)} packages in ${r.int(5, 60)}s`).line(`${ts()} ##[endgroup]`)
  b.t(`${ts()} #7 [build 3/6] FROM docker.io/library/node:20-alpine@`).d(`sha256:${hex(r, 64)}`, 'image digest').line()
  b.t(`${ts()} HEAD is now at `).d(hex(r, 40), 'commit sha').line(` ${word(r)}: bump ${word(r)}`)
  const n = r.int(1, 4)
  for (let i = 0; i < n; i++) {
    const k = r.int(0, 6)
    if (k === 0) {
      const { name, value } = namedSecret(c, 'env')
      b.t(`${ts()} + export ${name}=`).s(value).line()
    } else if (k === 6) {
      // what `aws iam create-access-key` prints
      b.line(`${ts()} + aws iam create-access-key --user-name ci-${word(r)}`).line('{').line('    "AccessKey": {').line(`        "UserName": "ci-${word(r)}",`)
      b.t('        "AccessKeyId": "').s(tokens.token(r, 'aws_access_key_id')).line('",').line('        "Status": "Active",')
      b.t('        "SecretAccessKey": "').s({ text: r.str(B64, 40), source: 'aws secret key', family: 'aws pair' }).line('",')
      b.t('        "CreateDate": "').d(isoTime(r), 'timestamp').line('"').line('    }').line('}')
    } else if (k === 1) {
      b.t(`${ts()} > GET /v1/${word(r)} HTTP/1.1\n${ts()} > Authorization: Bearer `).s(keyValue(r, tokens)).line()
    } else if (k === 2) {
      b.t(`${ts()} Connecting to `).s(connectionString(r)).line(`/app ...`)
    } else if (k === 3) {
      b.line('Traceback (most recent call last):').line('  File "/app/main.py", line 12, in <module>').line('    resp.raise_for_status()')
      b.t(`requests.exceptions.HTTPError: 401 Client Error: Unauthorized for url: https://${host(r)}/v1/items?${r.pick(['api_key', 'access_token'])}=`).s({ text: opaque(r), source: 'url parameter', family: 'url parameter' }).line()
    } else if (k === 4) {
      b.line(`Error: connect ECONNREFUSED 127.0.0.1:5432`).line(`    at TCPConnectWrap.afterConnect [as oncomplete] (node:net:1555:16)`).line(`    at /home/runner/work/api/api/src/db.ts:${r.int(10, 300)}:${r.int(1, 40)}`)
    } else {
      b.t(`${ts()} request_id=`).d(uuid(r), 'uuid').t(' trace=').d(hex(r, 32), 'trace id').line(` status=${r.pick([200, 201, 404, 500])} duration_ms=${r.int(2, 900)}`)
    }
  }
  b.line(`${ts()} ##[error]Process completed with exit code 1.`)
  return b.build()
}

function csv(c: Ctx): Doc {
  const { r, tokens } = c
  const b = new Builder('csv export')
  if (r.chance(0.3)) {
    b.line('id,email,password,role,created_at')
    const n = r.int(2, 8)
    for (let i = 0; i < n; i++) {
      b.t(`${r.int(1, 9999)},${word(r)}.${word(r)}@acme.io,`)
      b.s({ ...passwordValue(r), expected: false, why: 'a password column: the name is in the header row, not next to the value' })
      b.line(`,${r.pick(['admin', 'member', 'viewer'])},${isoTime(r)}`)
    }
    return b.build()
  }
  b.line('id,name,plan,api_key,created_at,last_commit')
  const n = r.int(2, 10)
  for (let i = 0; i < n; i++) {
    b.t(`${r.int(1, 9999)},${word(r)} ${r.pick(['Ltd', 'Inc', 'GmbH', 'srl'])},${r.pick(['free', 'pro', 'team'])},`)
    if (r.chance(0.7)) b.s(tokens.token(r))
    else b.d(r.pick(['n/a', 'revoked', 'pending']), 'placeholder')
    b.t(`,${isoTime(r)},`).d(hex(r, 40), 'commit sha').line()
  }
  return b.build()
}

function markdown(c: Ctx): Doc {
  const { r, tokens } = c
  const b = new Builder('README.md')
  b.line(`# ${word(r)} API`).line().line('## Setup').line().line('1. Copy `.env.example` to `.env`.')
  b.t('2. Set `OPENAI_API_KEY=').d('your-api-key-here', 'placeholder').line('` and restart.').line()
  b.line('```bash')
  const { name, value } = namedSecret(c, 'env')
  b.t(`export ${name}=`).s(value).line()
  b.line(`npm run start -- --port ${r.pick([3000, 8080])}`).line('```').line()
  b.t('The service runs version ').d(semver(r), 'version').t(', built from ').d(hex(r, 40), 'commit sha').line('.').line()
  b.t('Inline example: `').s(tokens.token(r)).line('` (rotated since).').line()
  if (r.chance(0.5)) {
    b.line('```json').t('{ "endpoint": "').d(`https://${host(r)}/v1`, 'url without credentials').t('", "token": "').s(keyValue(r, tokens)).line('" }').line('```')
  }
  if (r.chance(0.3)) {
    // the key and the connection string documentation prints
    b.line().line('```js').t("const stripe = require('stripe')('").d(['sk', 'test', '4eC39HqLyjWDarjtT1zdp7dc'].join('_'), 'documentation key').line("')").line('```')
    b.t('Connect with `').d('postgresql://user:password@host/db', 'placeholder').line('`.')
  }
  return b.build()
}

function npmrc(c: Ctx): Doc {
  const { r, tokens } = c
  const b = new Builder('.npmrc')
  b.line('registry=https://registry.npmjs.org/').line('@acme:registry=https://npm.pkg.github.com')
  b.t('//npm.pkg.github.com/:_authToken=').s(tokens.token(r, 'github_token')).line()
  if (r.chance(0.6)) b.t('//registry.npmjs.org/:_authToken=').s(tokens.token(r, 'npm_token')).line()
  else b.t('//registry.npmjs.org/:_authToken=').d('${NPM_TOKEN}', 'placeholder').line()
  if (r.chance(0.5)) b.t('//registry.acme.io/:_auth=').s({ text: b64(`ci:${password(r)}`), source: 'base64_credentials', family: 'base64 credentials' }).line()
  b.line('always-auth=true').line('save-exact=true')
  return b.build()
}

function netrc(c: Ctx): Doc {
  const { r, tokens } = c
  const b = new Builder('.netrc')
  b.line('machine github.com').line('  login octocat').t('  password ').s(tokens.token(r, 'github_token')).line()
  b.line('machine api.heroku.com').line('  login ops@acme.io').t('  password ').s(tokens.token(r, 'heroku_token')).line()
  b.t(`machine mirror.${host(r)} login anonymous password `).d(`${word(r)}@acme.io`, 'anonymous login').line()
  if (r.chance(0.5)) b.t(`machine db.${host(r)} login deploy password `).s(passwordValue(r)).line()
  else b.line(`machine ${host(r)}`).line('  login deploy').t('  password ').s(passwordValue(r)).line()
  return b.build()
}

function kubeconfig(c: Ctx): Doc {
  const { r } = c
  const b = new Builder('kubeconfig')
  const cert = b64(`-----BEGIN CERTIFICATE-----\n${wrap(r.str(B64, r.int(600, 1200)), 64)}\n-----END CERTIFICATE-----\n`)
  b.line('apiVersion: v1').line('clusters:').line('- cluster:').t('    certificate-authority-data: ').d(cert, 'certificate').line()
  b.line(`    server: https://${hex(r, 32).toUpperCase()}.gr7.eu-west-1.eks.amazonaws.com`).line('  name: prod')
  b.line('contexts:').line('- context:').line('    cluster: prod').line('    user: admin').line('  name: prod').line('current-context: prod').line('kind: Config').line('preferences: {}').line('users:').line('- name: admin').line('  user:')
  if (r.chance(0.5)) {
    b.t('    client-certificate-data: ').d(b64(`-----BEGIN CERTIFICATE-----\n${wrap(r.str(B64, 700), 64)}\n-----END CERTIFICATE-----\n`), 'certificate').line()
    const key = pem(r)
    b.t('    client-key-data: ').s({ ...key, text: b64(key.text + '\n'), family: 'encoded private key' }).line()
  } else {
    b.t('    token: ').s({ text: jwt(r), source: 'jwt', family: 'named key' }).line()
  }
  return b.build()
}

function sshConfig(c: Ctx): Doc {
  const { r } = c
  const b = new Builder('ssh config and key')
  b.line('$ cat ~/.ssh/config').line('Host bastion').line('  HostName 203.0.113.10').line('  User ec2-user').line('  IdentityFile ~/.ssh/bastion.pem').line('  ForwardAgent yes').line('Host *.internal').line('  ProxyJump bastion').line()
  b.t('$ cat ~/.ssh/known_hosts\ngithub.com ssh-ed25519 ').d(`AAAAC3NzaC1lZDI1NTE5AAAAI${r.str(B64, 43)}`, 'public key').line()
  b.line('$ cat ~/.ssh/bastion.pem')
  const k = r.int(0, 5)
  b.s(k <= 2 ? pem(r) : k === 3 ? pemCut(r) : k === 4 ? pgp(r) : putty(r)).line()
  b.line('$ ssh -v bastion').line(`debug1: Server host key: ssh-ed25519 SHA256:${r.str(B64, 43)}`)
  return b.build()
}

/** A message pasted into a chat, with snippets of other files in it. */
function chat(c: Ctx): Doc {
  const { r, tokens } = c
  const b = new Builder('chat paste')
  b.line(r.pick(['hey, my deploy keeps failing and I cannot see why.', 'Can you help me debug this? Here is everything.', 'quick question about our staging setup']))
  b.line()
  const parts = r.int(1, 3)
  for (let i = 0; i < parts; i++) {
    const inner = r.pick([envFile, shellScript, ciLog, jsonConfig, dockerCompose, k8sSecret])(c)
    b.line(r.pick(['my config:', 'the logs say:', 'and this is what I run:', 'here:'])).line('```').embed(inner)
    if (!inner.text.endsWith('\n')) b.line()
    b.line('```').line()
  }
  const k = r.int(0, 3)
  if (k === 0) b.t('btw the admin password is ').s({ ...passwordValue(r), source: 'password in a sentence' }).line(' in case you need it.')
  else if (k === 1) b.t('I also tried with this token: ').s(tokens.token(r)).line(' but same error.')
  else if (k === 3 && tokens.phrases.length > 0) b.t('my wallet recovery phrase is ').s({ text: r.pick(tokens.phrases), source: 'seed_phrase', family: 'recovery phrase' }).line(', is it safe?')
  else if (k === 2) {
    // a long token, wrapped by the terminal it was copied from
    const t = wrappable(r, tokens)
    if (t !== null) b.t(t.lead).s(t.value).line().line('(copied from the terminal)')
  }
  b.t('The build is ').d(hex(r, 40), 'commit sha').t(' on version ').d(semver(r), 'version').line('.')
  const [fake, kind] = decoyValue(r)
  b.t('It fails right after this one: ').d(fake, kind).line()
  return b.build()
}

// Prefixes the rejoined reading knows a split token by (views.ts PREFIX). A token with one of these,
// copied from a terminal 80 columns wide, comes back wrapped onto the next line.
const REJOINABLE = ['openai_key', 'github_token', 'slack_token', 'huggingface_token', 'npm_token', 'stripe_live_key', 'gitlab_pat', 'gitlab_token']

function wrappable(r: Rng, tokens: Tokens): { lead: string; value: Value } | null {
  const ids = REJOINABLE.filter((id) => tokens.bare.has(id))
  for (let attempt = 0; attempt < 8; attempt++) {
    const t = tokens.token(r, r.pick(ids))
    // a fixture's prefix varied into one no vendor issues (`kk_live_`) is not one the reading knows
    if (!/^(?:sk-|gh[pousr]_|github_pat_|gl[a-z]{2,6}-|xox[abeprs]-|xapp-|hf_|npm_|[prs]k_(?:live|test)_)/.test(t.text)) continue
    const lead = r.pick(['$ echo $TOKEN\n', 'export TOKEN=', 'TOKEN: '])
    const col = 80 - (lead.includes('\n') ? 0 : lead.length)
    if (t.text.length <= col + 4) continue
    const first = t.text.slice(0, col)
    const rest = t.text.slice(col)
    // The rejoined reading needs the rest to look like more of a token: a digit, or a capital
    // after its first character. A rest like `Kestrel` reads as a word that starts a line.
    if (!/\d/.test(rest) && !(/[a-z]/.test(rest) && /.[A-Z]/.test(rest))) continue
    return { lead, value: { ...t, text: `${first}\n${rest}`, family: 'vendor token, wrapped' } }
  }
  return null
}

/** Every format, by name. */
export const FORMATS: Record<string, (c: Ctx) => Doc> = {
  env: envFile,
  'docker-compose': dockerCompose,
  'k8s secret': k8sSecret,
  terraform,
  json: jsonConfig,
  toml,
  ini,
  properties,
  shell: shellScript,
  source,
  'github actions': githubActions,
  'ci log': ciLog,
  csv,
  markdown,
  npmrc,
  netrc,
  kubeconfig,
  'ssh config': sshConfig,
  chat,
}

/** `count` files from `seed`, cycling through the formats so each is equally represented. */
export function generate(seed: number, count: number, detectors: readonly Detector[]): Doc[] {
  const r = new Rng(seed)
  const c: Ctx = { r, tokens: new Tokens(detectors) }
  const names = Object.keys(FORMATS)
  return Array.from({ length: count }, (_, i) => FORMATS[names[i % names.length]!]!(c))
}

