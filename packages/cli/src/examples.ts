// Keys that providers print in their own documentation. They open nothing, and READMEs, SDK
// docs and test fixtures are full of them, so a hook that stopped every read of such a file
// would stop an agent from reading half of a normal repository. The hooks let them through in
// files and commands; a prompt the person types is still checked for them, so the hook can be
// tried with one. `contextia scan` and the browser extension still report them.
import type { Finding } from '@sbr0nch/contextia-engine'

// AWS: every key pair in the AWS documentation ends in EXAMPLE or EXAMPLEKEY
// (AKIAIOSFODNN7EXAMPLE, AKIAI44QH8DHBEXAMPLE, wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY).
const AWS_DOC = /^(?:A(?:KIA|SIA|IDA|ROA)[A-Z0-9]{4,}EXAMPLE|[A-Za-z0-9/+]{20,}EXAMPLEKEY)$/

// Stripe's published test keys, shown in its API reference to every reader.
const PUBLISHED = new Set(['sk_test_4eC39HqLyjWDarjtT1zdp7dc', 'pk_test_TYooMQauvdEDq54NiTphI7jx', 'rk_test_4eC39HqLyjWDarjtT1zdp7dc'])

// A value written as a stand-in: `AKIAXXXXXXXXXXXXXXXX`, `ghp_xxxxxxxxxxxxxxxxxxxx`, `sk-********`.
const FILLER = /(?:x{8,}|X{8,}|\*{6,}|0{12,}|\.{6,})/

/** The part of a finding that is the key: the value after `=` or `:` for a `NAME=value` match. */
function value(f: Finding): string {
  const m = f.match.trim()
  const eq = m.search(/[=:]\s*["']?[^\s"'=:]+["']?\s*$/)
  const v = eq > 0 && /^[A-Za-z_][\w.-]*\s*[=:]/.test(m) ? m.slice(eq + 1) : m
  return v.trim().replace(/^["']|["']$/g, '')
}

// jwt.io's sample token, and the ones copied from it with another signature or a shorter body:
// their subject is "1234567890" and their name "John Doe". READMEs paste them into curl examples.
function sampleJwt(v: string): boolean {
  const m = /eyJ[\w-]*\.(eyJ[\w-]*)\.[\w-]*/.exec(v)
  if (m === null) return false
  try {
    const body = JSON.parse(Buffer.from(m[1]!, 'base64url').toString('utf8')) as Record<string, unknown>
    return body['sub'] === '1234567890' || body['name'] === 'John Doe'
  } catch {
    return false
  }
}

// BIP39's test vectors for entropy of one repeated byte (00, 7f, 80, ff): `abandon ... about`,
// `legal winner thank year wave sausage worth useful legal ...`, `zoo ... wrong`. Their words
// repeat every word or every 8 words up to the last one; a phrase a wallet made does not.
function testVectorPhrase(f: Finding): boolean {
  if (f.type !== 'seed_phrase') return false
  const w = f.match.toLowerCase().match(/[a-z]+/g) ?? []
  return w.length >= 12 && [1, 8].some((p) => w.slice(p, -1).every((x, i) => x === w[i]))
}

/** True for a key published in a provider's documentation, or a placeholder written in its shape. */
export function isPublishedExample(f: Finding): boolean {
  if (testVectorPhrase(f)) return true
  const v = value(f)
  if (PUBLISHED.has(v)) return true
  if (AWS_DOC.test(v)) return true
  if (sampleJwt(f.match)) return true
  return FILLER.test(v)
}

/** The findings that are not documentation examples. */
export function withoutExamples<T extends Finding>(found: T[]): T[] {
  return found.filter((f) => !isPublishedExample(f))
}
