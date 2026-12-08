// Shared judgement of a value that was found by the name it is given (`password: ...`,
// `Authorization: Bearer ...`, `?api_key=...`) rather than by its own shape. The name says
// "a secret goes here"; these checks decide whether what is there is one, or a placeholder,
// a template, a path, a variable or a word.

// What documentation and templates put where the secret will go.
const PLACEHOLDER =
  /^(?:[$<{[%*.]|your|my[_-]|nil$|null$|none$|true$|false$|undefined$)|example|dummy|placeholder|change_?me|replace|redacted|sample/i
// A run of x's written for a secret is in one case (`sk-xxxx`, `ghp_XXXX`). Four x's in mixed case
// come up in random base64 about once in a million characters, in a JWT's signature or a long
// key, and those are secrets.
const X_RUN = /xxxx|XXXX/

/** True when `value` is what documentation or a template writes where a secret goes. */
export function isPlaceholder(value: string): boolean {
  return PLACEHOLDER.test(value) || X_RUN.test(value)
}

// Template syntax anywhere in the value: `${TOKEN}`, `{{ vault.pw }}`, `%(pw)s`, `#{pw}`, `%s`.
const TEMPLATE = /\$\{|\{\{|%\(|#\{|%[sd]\b/

// A filesystem path or a resource name is a location, not a secret: `PWD=/home/me/x1`,
// `PASSWORD_FILE=/run/secrets/db`, `--secret=projects/p1/secrets/db/versions/2`.
const PATH = /^(?:~|\.{1,2})?(?:\/[\w.@-]{1,40})+\/?$|^[A-Za-z]:\\|^[\w.@-]+(?:\/[\w.@-]+){2,}\/?$/

// A value that names what it is is an example or a reference: `password123`, `newtoken123`,
// `V1SecretVolumeSource`, `OAUTH2-CLIENT-SECRET`, `oauth_token=...`. In third-party code these
// are most of what is left after the other checks.
// Also the leet spellings documentation and tests use (`P4ssword`, `p4ssw0rd`).
const NAMES_ITSELF = /pass(?:word|wd)|p[a4@]ss?w[o0]r?d|secret|token|credential|api_?key|private_?key/i

// A constant's name is a reference to the value, not the value: `TEST_ENCRYPTION_KEY1`.
const CONSTANT_CASE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/

// An identifier, a version or a number, not a secret: `T1098.001`, `2.5.1`, `v20`, a count, a port.
const NUMBERED = /^[A-Za-z]?[\d.:_-]+$/

// An escaped byte string from generated code: `\x01*\x12\xc1`.
const ESCAPES = /\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}/

// Credentials printed in RFCs and vendor docs, copied into countless READMEs and tests. The last
// two are the test keys in Stripe's API reference (secret and publishable).
const DOC_EXAMPLES =
  /s6BhdRkqt3|gX1fBat3bV|2YotnFZFEjr1zCsicMWpAA|tGzv3JOkF0XG5Qx2TlKWIA|mF_9\.B5f-4\.1JqM|SplxlOBeZQQYbYS6WxSbIA|AKIAIOSFODNN7EXAMPLE|wJalrXUtnFEMI\/K7MDENG|4eC39HqLyjWDarjtT1zdp7dc|TYooMQauvdEDq54NiTphI7jx/

// The passwords test setups and default installs use: one of these words, then digits or nothing
// (`test1234`, `admin123`, `qwerty123`, `welcome1`, `password1`). A test's compose file or a
// tutorial sets them, and a value anyone would try first is no secret to leak. A value that only
// starts with one (`test1234Zk9`) is someone's choice and stays.
const DEFAULT_PASSWORD = /^(?:test(?:ing)?|demo|admin|root|guest|user|default|qwerty|letmein|welcome|dev|local|pass(?:word)?|secret|changeme)\d{0,8}$/i

/** True when `value` is a test or default password: a common word and digits. */
export function isDefaultPassword(value: string): boolean {
  return DEFAULT_PASSWORD.test(value)
}

// A URL is not a secret by itself; credentials inside one are db_connection_string's.
const URL = /^[a-z][a-z0-9+.-]*:\/\//i

// Secret material carries a digit, or is long base64 with its + / = characters. A value without
// either is a word, an identifier or a sentence fragment (`required`, `SECRET_KEY_BASE`,
// `?InterpolationInTemplate`); that costs a secret made only of letters and punctuation, the trade
// env_secret makes too. Requiring only "a digit or a symbol" lets minified code through.
const SHAPE = /[0-9]/
// 16 or more characters with the padding: a Kubernetes secret's `password: VHJhQjNkRTUheDk=`.
const BASE64ISH = /^(?=.{16})[A-Za-z0-9+/]+={0,2}$/

// A reference to a value, not a value: `options?.credentials`, `this.#request.token`,
// `_step18.value`, `config.api.key`, `api.example.com`. A JWT has the same dotted shape and is not one.
const MEMBER_CHAIN = /^[A-Za-z_$#][\w$#]*(?:\??\.#?[A-Za-z_$][\w$]*)+$/

// Random bytes in base64 hold a `/` as often as any other character, so a key with two of them
// reads like a path (`E/8TCf/D/xkWgBkQHhQZCRUWoJ8ZCAAf`). A path is made of words; 16 or more
// characters of the standard alphabet, a multiple of four long, with both cases and a digit, are
// the encoding.
function isBase64Bytes(value: string): boolean {
  return BASE64ISH.test(value) && value.length % 4 === 0 && /[a-z]/.test(value) && /[A-Z]/.test(value) && SHAPE.test(value)
}

/** True when `value` is a filesystem path or a resource name: a location, not a secret. */
export function isPath(value: string): boolean {
  return PATH.test(value) && !isBase64Bytes(value)
}

// Base64 of a password with no digit in its encoding and no padding (`SHJiITEtJUEhdzVw`, a
// Kubernetes secret's `password:`) is still secret material when what it encodes has a digit.
function encodesSecretShape(value: string): boolean {
  const decoded = fromBase64(value)
  return decoded !== null && /^[\x20-\x7e]+$/.test(decoded) && SHAPE.test(decoded)
}

/** True when `value` holds a credential printed in an RFC or vendor documentation. */
export function isDocExample(value: string): boolean {
  return DOC_EXAMPLES.test(value)
}

/** True when `value` looks like real secret material rather than a stand-in for one. */
export function isSecretValue(value: string, minLength = 8): boolean {
  if (value.length < minLength) return false
  if (/\s/.test(value)) return false
  if (isPlaceholder(value) || isDefaultPassword(value) || TEMPLATE.test(value)) return false
  if (isPath(value) || URL.test(value)) return false
  if (NAMES_ITSELF.test(value) || CONSTANT_CASE.test(value) || NUMBERED.test(value) || ESCAPES.test(value)) return false
  if (isDocExample(value)) return false
  if (/^(.)\1+$/.test(value)) return false // one character repeated
  if (MEMBER_CHAIN.test(value) && !value.startsWith('eyJ')) return false
  if (BASE64ISH.test(value) && namesItselfEncoded(value)) return false
  return SHAPE.test(value) || (BASE64ISH.test(value) && (/[+/=]/.test(value) || encodesSecretShape(value)))
}

// Base64 of readable text that names itself: `bm90IG15IHJlYWwgcGFzc3dvcmQ=` is "not my real password".
function namesItselfEncoded(value: string): boolean {
  const decoded = fromBase64(value)
  return decoded !== null && /^[\x20-\x7e]+$/.test(decoded) && (NAMES_ITSELF.test(decoded) || isPlaceholder(decoded))
}

/**
 * True when a lower-case value was typed by running fingers over the home row, the way
 * documentation makes up a token (`sdf0o9823sjdfsdf`, `lsdkfol23w54jlksdef`). About a quarter of a
 * random lower-case token is home-row letters; half or more means it was typed. Only for tokens:
 * a password made of words reaches half often enough (`flashgold7`).
 *
 * Hex is not typed: a, d and f are half of its letters, and a random 32-digit key reaches half
 * about once in 16,000 (`5be53ddaadcaa762ed0dfdf2cffa688a`). A typed value has s, g, h, j, k or l.
 */
export function isKeyboardMash(value: string): boolean {
  if (/[A-Z]/.test(value) || /^[0-9a-f]+$/.test(value)) return false
  return (value.match(/[asdfghjkl]/g)?.length ?? 0) * 2 >= value.length
}

// Names repeat (every `password:` of a config dump), and splitting one takes five regex passes:
// the split is kept for the last WORDS_KEPT names. The arrays are shared, so callers only read them.
const WORDS_KEPT = 4096
const splitNames = new Map<string, readonly string[]>()

/** Split an identifier into lower-case words: `nextPageToken` -> next, page, token. */
export function words(name: string): readonly string[] {
  const kept = splitNames.get(name)
  if (kept !== undefined) return kept
  const split = name
    .replace(/pass[ _-]word/gi, 'password')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== '')
  if (splitNames.size >= WORDS_KEPT) splitNames.clear()
  splitNames.set(name, split)
  return split
}

// The last word of a name that holds a secret.
const SECRET_WORD = new Set([
  'password', 'passwd', 'passphrase', 'passcode', 'pwd', 'secret', 'token', 'credential', 'credentials', 'apikey', 'salt',
])
// `key` (and `base`, `pass`, `pw`) hold a secret only with a qualifier: `api_key`, `secret_key_base`, `db_pass`.
// A bare `key`, `primary_key` or `cache_key` does not.
const KEY_QUALIFIER = new Set([
  'api', 'access', 'secret', 'private', 'auth', 'signing', 'sign', 'encryption', 'encrypt', 'master', 'client', 'license',
  'session', 'subscription', 'app', 'account', 'service', 'storage', 'admin', 'sas', 'webhook', 'hmac', 'jwt', 'shared',
  'nonce', 'logged', 'secure',
])
// Any of these words in the name makes it about a secret, not the secret: `max_tokens`,
// `token_type`, `password_hash`, `secretName`, `nextPageToken`, `password_min_length`.
const NOT_THE_SECRET = new Set([
  'max', 'min', 'num', 'next', 'page', 'continuation', 'pagination', 'prompt', 'completion', 'cached', 'total', 'input',
  'output', 'reasoning', 'is', 'has', 'use', 'show', 'enable', 'enabled', 'forgot', 'reset', 'type', 'hash', 'hashed',
  'name', 'id', 'ref', 'url', 'uri', 'endpoint', 'path', 'file', 'length', 'count', 'limit', 'ttl', 'expiry', 'expires',
  'expiration', 'policy', 'hint', 'label', 'placeholder', 'field', 'regex', 'pattern', 'format', 'header', 'param',
  'prefix', 'mode', 'required', 'validation', 'validator', 'strength', 'provider', 'manager', 'class', 'kind', 'size',
  'index', 'location', 'source', 'version', 'template', 'store', 'dir', 'timeout', 'duration', 'lifetime', 'usage',
  'public', 'csrf', 'xsrf', 'idempotency', 'cache', 'partition', 'sort', 'primary', 'foreign',
])

// Words that, said just before a secret's name, make the phrase about the secret: "next page
// token", "max tokens", "public key".
const PHRASE_ABOUT = new Set([
  'max', 'min', 'num', 'next', 'page', 'continuation', 'pagination', 'prompt', 'completion', 'cached', 'total', 'input',
  'output', 'reasoning', 'reset', 'public', 'csrf', 'xsrf', 'idempotency', 'cache', 'partition', 'sort', 'primary', 'foreign',
])

/** True when a word, said before a secret's name, makes the phrase about the secret. */
export function isAboutWord(word: string): boolean {
  return PHRASE_ABOUT.has(word.toLowerCase())
}

// Passwords may be short; tokens, keys and secrets are not, and the short ones with those names
// were documentation's keyboard-mash examples (`'access_token': 'sdlfkj452'`).
const PASSWORD_WORD = new Set(['password', 'passwd', 'pwd', 'passphrase', 'passcode', 'pass', 'pw'])

/** The shortest value that counts for a name: 8 for a password, 16 for a token, key or secret. */
export function minLengthFor(name: string): number {
  const w = words(name)
  return PASSWORD_WORD.has(w[w.length - 1]!) ? 8 : 16
}

/** True when a key or header name says its value is a secret. */
export function isSecretName(name: string): boolean {
  const w = words(name)
  if (w.length === 0 || w.some((x) => NOT_THE_SECRET.has(x))) return false
  const last = w[w.length - 1]!
  const qualified = w.slice(0, -1)
  // a client token (AWS ClientToken, Datadog, Facebook) is an idempotency key or ships to browsers
  if (last === 'token' && qualified.includes('client')) return false
  if (SECRET_WORD.has(last)) return true
  if (last === 'key') return qualified.some((x) => KEY_QUALIFIER.has(x))
  if (last === 'base') return qualified.includes('secret')
  return (last === 'pass' || last === 'pw') && qualified.length > 0
}

/**
 * True when `decoded` is a `user:password` pair, printable, and not a documentation example
 * (`username:password`, `Aladdin:open sesame`, the RFC 6749 client).
 */
export function isCredentialPair(decoded: string): boolean {
  const colon = decoded.indexOf(':')
  if (colon < 1 || colon === decoded.length - 1) return false
  if (!/^[\x20-\x7e]+$/.test(decoded)) return false
  return !isDocExample(decoded) && !/^(?:user(?:name)?|admin|test|foo|aladdin):(?:pass(?:word)?|secret|test|bar|open sesame)$/i.test(decoded)
}

// The characters of standard and URL-safe base64.
const B64_CHAR = new Uint8Array(128)
for (let c = 0; c < 128; c++) B64_CHAR[c] = /[A-Za-z0-9+/_-]/.test(String.fromCharCode(c)) ? 1 : 0

/**
 * The maximal runs of `min` or more base64 characters (standard or URL-safe), each with its `=`
 * padding, as [start, end). A run followed by more padding than base64 has is left out. A loop
 * over a table, not a regex: a regex tries every position inside every word of prose.
 */
export function base64Runs(text: string, min: number): Array<[number, number]> {
  const out: Array<[number, number]> = []
  const n = text.length
  let start = -1
  for (let i = 0; i <= n; i++) {
    const c = i < n ? text.charCodeAt(i) : 0
    if (c < 128 && B64_CHAR[c] === 1) {
      if (start === -1) start = i
      continue
    }
    if (start !== -1 && i - start >= min) {
      let end = i
      while (end - i < 2 && text.charCodeAt(end) === 61) end++
      if (text.charCodeAt(end) !== 61) out.push([start, end])
    }
    start = -1
  }
  return out
}

const B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

/** Decode standard or URL-safe base64 to a string of bytes (one char per byte), or null if it is not base64. */
export function fromBase64(input: string): string | null {
  const s = input.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')
  if (s.length % 4 === 1 || !/^[A-Za-z0-9+/]*$/.test(s)) return null
  let out = ''
  let bits = 0
  let acc = 0
  for (const ch of s) {
    acc = (acc << 6) | B64_ALPHABET.indexOf(ch)
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out += String.fromCharCode((acc >> bits) & 0xff)
    }
  }
  return out
}
