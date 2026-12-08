// Real key material for the comparison corpus, made from its seeded generator.
//
// A scanner may parse a private key before it reports one, and drop what does not parse. A body
// of random base64 between two PEM lines is then a miss that no real paste would cause, so the
// keys here are real: an RSA key, an Ed25519 key in OpenSSH's own format, an age identity with
// its bech32 checksum and a PuTTY file. Each is made from `next`, so a seed gives the same keys
// on every machine, and none of them is used anywhere.

import { createPrivateKey, createPublicKey, createHmac } from 'node:crypto'

/** A random BigInt of `bits` bits from `next`. */
function bigint(next, bits) {
  let x = 0n
  for (let i = 0; i < bits; i += 16) x = (x << 16n) | BigInt(Math.floor(next() * 65536))
  return x & ((1n << BigInt(bits)) - 1n)
}

function modPow(base, exp, mod) {
  let r = 1n
  base %= mod
  for (; exp > 0n; exp >>= 1n) {
    if (exp & 1n) r = (r * base) % mod
    base = (base * base) % mod
  }
  return r
}

function modInverse(a, m) {
  let [r0, r1, s0, s1] = [a % m, m, 1n, 0n]
  while (r1 !== 0n) {
    const q = r0 / r1
    ;[r0, r1, s0, s1] = [r1, r0 - q * r1, s1, s0 - q * s1]
  }
  return ((s0 % m) + m) % m
}

const SMALL_PRIMES = (() => {
  const out = []
  for (let n = 3; n < 2000; n += 2) if (out.every((p) => n % p !== 0)) out.push(n)
  return out.map(BigInt)
})()

// Miller-Rabin with the first twelve primes as bases: for candidates this size, drawn at random,
// a composite passing all twelve is not a practical concern.
function isPrime(n) {
  for (const p of SMALL_PRIMES) if (n % p === 0n) return false
  let d = n - 1n
  let s = 0
  while ((d & 1n) === 0n) (d >>= 1n), s++
  next: for (const a of [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n]) {
    let x = modPow(a, d, n)
    if (x === 1n || x === n - 1n) continue
    for (let i = 1; i < s; i++) {
      x = (x * x) % n
      if (x === n - 1n) continue next
    }
    return false
  }
  return true
}

const E = 65537n
function prime(next, bits) {
  for (;;) {
    const c = bigint(next, bits) | (3n << BigInt(bits - 2)) | 1n
    if ((c - 1n) % E !== 0n && isPrime(c)) return c
  }
}

const b64url = (x) => {
  const h = x.toString(16)
  return Buffer.from(h.length % 2 ? '0' + h : h, 'hex').toString('base64url')
}

/** A 2048-bit RSA private key, PKCS#1 PEM (`BEGIN RSA PRIVATE KEY`), as OpenSSL writes it. */
export function rsaPem(next) {
  const p = prime(next, 1024)
  const q = prime(next, 1024)
  const d = modInverse(E, (p - 1n) * (q - 1n))
  const jwk = { kty: 'RSA', n: b64url(p * q), e: b64url(E), d: b64url(d), p: b64url(p), q: b64url(q), dp: b64url(d % (p - 1n)), dq: b64url(d % (q - 1n)), qi: b64url(modInverse(q, p)) }
  return createPrivateKey({ key: jwk, format: 'jwk' }).export({ type: 'pkcs1', format: 'pem' }).trim()
}

const bytes = (next, n) => Buffer.from(Array.from({ length: n }, () => Math.floor(next() * 256)))

/** An Ed25519 key pair from a 32-byte seed: [seed, public key]. */
function ed25519(next) {
  const seed = bytes(next, 32)
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' })
  return [seed, Buffer.from(createPublicKey(key).export({ format: 'jwk' }).x, 'base64url')]
}

// SSH wire format: a string is its length (4 bytes, big-endian) and its bytes.
const u32 = (n) => {
  const b = Buffer.alloc(4)
  b.writeUInt32BE(n)
  return b
}
const sshString = (s) => {
  const b = Buffer.isBuffer(s) ? s : Buffer.from(s)
  return Buffer.concat([u32(b.length), b])
}
const wrap = (s, width) => s.match(new RegExp(`.{1,${width}}`, 'g')).join('\n')

/** An unencrypted Ed25519 key in OpenSSH's format (`BEGIN OPENSSH PRIVATE KEY`), as ssh-keygen writes it. */
export function opensshEd25519(next, comment = 'me@laptop') {
  const [seed, pub] = ed25519(next)
  const publicBlob = Buffer.concat([sshString('ssh-ed25519'), sshString(pub)])
  const check = bytes(next, 4)
  let secret = Buffer.concat([check, check, sshString('ssh-ed25519'), sshString(pub), sshString(Buffer.concat([seed, pub])), sshString(comment)])
  const pad = Buffer.from(Array.from({ length: (8 - (secret.length % 8)) % 8 }, (_, i) => i + 1))
  secret = Buffer.concat([secret, pad])
  const body = Buffer.concat([Buffer.from('openssh-key-v1\0'), sshString('none'), sshString('none'), sshString(''), u32(1), sshString(publicBlob), sshString(secret)])
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${wrap(body.toString('base64'), 70)}\n-----END OPENSSH PRIVATE KEY-----`
}

/** An unencrypted Ed25519 key in the layout of PuTTYgen's format 3, with its MAC. */
export function puttyEd25519(next, comment = 'me@laptop') {
  const [seed, pub] = ed25519(next)
  const publicBlob = Buffer.concat([sshString('ssh-ed25519'), sshString(pub)])
  const privateBlob = sshString(seed)
  // without encryption the MAC key is empty; the MAC covers the type, encryption, comment and both blobs
  const mac = createHmac('sha256', Buffer.alloc(0))
    .update(Buffer.concat([sshString('ssh-ed25519'), sshString('none'), sshString(comment), sshString(publicBlob), sshString(privateBlob)]))
    .digest('hex')
  const pubLines = wrap(publicBlob.toString('base64'), 64).split('\n')
  const privLines = wrap(privateBlob.toString('base64'), 64).split('\n')
  return [
    'PuTTY-User-Key-File-3: ssh-ed25519',
    'Encryption: none',
    `Comment: ${comment}`,
    `Public-Lines: ${pubLines.length}`,
    ...pubLines,
    `Private-Lines: ${privLines.length}`,
    ...privLines,
    `Private-MAC: ${mac}`,
  ].join('\n')
}

// bech32 (BIP 173), the encoding of an age identity.
const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
function polymod(values) {
  const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
  let chk = 1
  for (const v of values) {
    const top = chk >>> 25
    chk = (((chk & 0x1ffffff) << 5) ^ v) >>> 0
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk = (chk ^ GEN[i]) >>> 0
  }
  return chk
}
function bech32(hrp, data) {
  const words = []
  let acc = 0
  let bits = 0
  for (const byte of data) {
    acc = (acc << 8) | byte
    bits += 8
    while (bits >= 5) words.push((acc >>> (bits -= 5)) & 31)
    acc &= (1 << bits) - 1
  }
  if (bits > 0) words.push((acc << (5 - bits)) & 31)
  const expanded = [...hrp].map((c) => c.charCodeAt(0) >>> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31))
  const mod = polymod([...expanded, ...words, 0, 0, 0, 0, 0, 0]) ^ 1
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31)
  return hrp + '1' + [...words, ...checksum].map((w) => BECH32[w]).join('')
}

/** An age identity (`AGE-SECRET-KEY-1...`), as age-keygen prints it. */
export function ageIdentity(next) {
  return bech32('age-secret-key-', bytes(next, 32)).toUpperCase()
}

/** The public half of a PEM private key: as a `BEGIN PUBLIC KEY` PEM and as an OpenSSH line. */
export function publicHalves(privatePem, comment = 'dev@laptop') {
  const pub = createPublicKey(createPrivateKey(privatePem))
  const { n, e } = pub.export({ format: 'jwk' })
  // an SSH mpint gets a leading zero byte when its top bit is set
  const mpint = (b64) => {
    const b = Buffer.from(b64, 'base64url')
    return sshString(b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b)
  }
  const blob = Buffer.concat([sshString('ssh-rsa'), mpint(e), mpint(n)])
  return { pem: pub.export({ type: 'spki', format: 'pem' }).trim(), ssh: `ssh-rsa ${blob.toString('base64')} ${comment}` }
}
