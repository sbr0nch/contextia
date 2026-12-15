import type { Detector, RawMatch, Severity } from '../types.js'
import { isSecretValue } from './_secret.js'

// Vendor tokens whose shape alone is shared with other strings: 40 letters and digits are also a
// hash, 64 hex digits are also a transaction id. Each is reported only when the vendor (or what
// the value is) is named just before it, on the same line or the one above: `COHERE_API_KEY=...`,
// `co.ClientV2("...")`, `ElevenLabs key: sk_...`, `private key: 0x...`; or just after it, on the
// same line or the one below (`... is the cohere key`). A line above or below that gives a value
// of its own (`WALLET_PRIVATE_KEY=...` under `CHECKSUM_SHA256=...`) names that value, not this one.
// Some of them also have a form that needs no name (`SSWS 00...` is always Okta); that form is
// reported anywhere.

/** How far before a token its vendor may be named, in characters, and how far after it; never past the next line. */
export const NAMED_BEFORE = 120
export const NAMED_AFTER = 60

// A line that gives a name a value of its own: `NAME=...`, `- NAME=...`, `name: ...`, `"name": ...`.
// A YAML block indicator (`private_key: |`) gives it the lines below, so it is not one.
const ASSIGNS = /^[ \t]*(?:export[ \t]+|-[ \t]+)?["']?[A-Za-z_][\w.-]{0,63}["']?[ \t]*[:=][ \t]*(?![|>][-+]?[ \t]*\r?$)\S/

/** True when `names` matches just before [start, end) or shortly after it. */
export function namedNear(text: string, start: number, end: number, names: RegExp): boolean {
  const before = text.slice(Math.max(0, start - NAMED_BEFORE), start).split('\n')
  const after = text.slice(end, end + NAMED_AFTER).split('\n')
  // The token's own line, and the line on each side of it unless that line assigns a value of its
  // own. A name two lines away is about another line: in a file pasted after a digest, the
  // `DEPLOYER_PRIVATE_KEY=` two lines below it is not the digest's name.
  const near = [before[before.length - 1]!, after[0]!]
  const above = before.length > 1 ? before[before.length - 2]! : ''
  const below = after.length > 1 ? after[1]! : ''
  if (!ASSIGNS.test(above)) near.unshift(above)
  if (!ASSIGNS.test(below)) near.push(below)
  // the line break keeps a name from being read across the token
  return names.test(near.join('\n'))
}

interface Spec {
  id: string
  label: string
  severity?: Severity
  rationale?: string
  /**
   * Reported anywhere. `hint` is text every match holds: a text without it (most texts) skips
   * the scan. `check`, when given, must also pass.
   */
  always?: { re: RegExp; hint: string; check?: (value: string) => boolean }
  /** Reported only when `names` matches within NAMED_BEFORE characters before it or NAMED_AFTER after it. */
  token: RegExp
  names: RegExp
  /** A further check on the token found next to a name. */
  check?: (value: string) => boolean
  fixtures: Detector['fixtures']
}

function vendor(spec: Spec): Detector {
  return {
    id: spec.id,
    label: spec.label,
    severity: spec.severity ?? 'critical',
    defaultEnabled: true,
    ...(spec.rationale === undefined ? {} : { rationale: spec.rationale }),
    scan(text) {
      const out: RawMatch[] = []
      if (spec.always !== undefined && text.includes(spec.always.hint)) {
        for (const m of text.matchAll(spec.always.re)) {
          if (spec.always.check !== undefined && !spec.always.check(m[0])) continue
          out.push({ start: m.index!, end: m.index! + m[0].length, match: m[0] })
        }
      }
      const always = out.slice()
      // a text that never names the vendor cannot hold a named token: skip the token scan
      if (spec.names.test(text)) {
        for (const m of text.matchAll(spec.token)) {
          const start = m.index!
          const end = start + m[0].length
          if (always.some((a) => a.start <= start && end <= a.end)) continue // inside the form that needs no name
          if (!namedNear(text, start, end, spec.names)) continue
          if (spec.check !== undefined && !spec.check(m[0])) continue
          out.push({ start, end, match: m[0] })
        }
      }
      return out.sort((a, b) => a.start - b.start)
    },
    fixtures: spec.fixtures,
  }
}

const rep = (s: string, n: number): string => s.repeat(n)
const MIXED40 = rep('Zk3pQ9wLx7', 4)

// Azure AD (Entra ID) client secrets: three characters, a digit, `Q~`, then 31 to 34 more. No
// other string has a digit and `Q~` there, so a random-looking one is reported with no name near
// it; one that is not random (`abc8Q~aaaa...`) is reported only next to a name.
const AZURE_AD_SECRET = /(?<![A-Za-z0-9_~.-])[A-Za-z0-9_~.]{3}\dQ~[A-Za-z0-9_~.-]{31,34}(?![A-Za-z0-9_~-])/g
const randomTail = (v: string): boolean => {
  const tail = v.slice(v.indexOf('Q~') + 2)
  return /[a-z]/.test(tail) && /[A-Z]/.test(tail) && /\d/.test(tail) && new Set(tail).size >= 12
}
export const azureAdClientSecret = vendor({
  id: 'azure_ad_client_secret',
  label: 'Azure AD (Entra ID) client secret',
  always: { re: AZURE_AD_SECRET, hint: 'Q~', check: randomTail },
  token: AZURE_AD_SECRET,
  names: /client[ _.-]?secret|azure|entra|\baad\b|tenant|app[ _.-]?registration|\bmsal\b/i,
  fixtures: {
    positives: [
      `AZURE_CLIENT_SECRET=abc8Q~${rep('Zk3p.Q9wL_', 3)}x7R`,
      `client secret: x.Y7Q~${rep('Zk3pQ9wLx7', 3)}a`,
      `abc8Q~${rep('Zk3pQ9wLx7', 3)}x7Rt`,
      `AZURE_CLIENT_SECRET=abc8Q~${'a'.repeat(34)}`,
    ],
    negatives: [`AZURE_CLIENT_SECRET=abc8Q~short`, 'a client secret is required', `abc8Q~${'a'.repeat(34)}`, `C:\\PROGRA~1\\Microsoft`],
  },
})

// ElevenLabs keys are `sk_` and 48 hex digits; so is a hash someone prefixed.
export const elevenlabsKey = vendor({
  id: 'elevenlabs_key',
  label: 'ElevenLabs API key',
  token: /\bsk_[a-f0-9]{48}(?!\w)/g,
  names: /eleven[ _-]?labs|xi-api-key/i,
  fixtures: {
    positives: [`ELEVENLABS_API_KEY=sk_${rep('0f3a9c1b7e2d4a5f', 3)}`, `curl -H "xi-api-key: sk_${rep('a1b2c3d4', 6)}"`],
    negatives: [`sk_${rep('0f3a9c1b7e2d4a5f', 3)}`, `ELEVENLABS_API_KEY=sk_${rep('0f3a9c1b', 5)}`, 'elevenlabs voices'],
  },
})

// The Stripe documentation's own test key, printed in every tutorial.
const STRIPE_DOC_KEY = '4eC39HqLyjWDarjtT1zdp7dc'

// A test-mode key reads and writes the test account only: a warning, not a leak of money. Other
// services use the same prefix (Clerk, Paystack), so the vendor is asked for by name.
export const stripeTestKey = vendor({
  id: 'stripe_test_key',
  label: 'Stripe test-mode secret key',
  severity: 'warning',
  rationale: 'A Stripe test-mode key reads and changes the test account: customers, payments and webhooks made for testing.',
  token: /\b[sr]k_test_[A-Za-z0-9]{16,}(?!\w)/g,
  names: /stripe/i,
  // and the filler a `.env.example` puts there: `sk_test_` and a row of `x`
  check: (value) => !value.includes(STRIPE_DOC_KEY) && !/x{4}/i.test(value) && !/^[sr]k_test_(.)\1+$/.test(value),
  fixtures: {
    positives: [`STRIPE_SECRET_KEY=sk_test_${rep('Zk3pQ9wL', 3)}`, `stripe.api_key = "rk_test_${rep('a1B2c3D4', 3)}"`],
    negatives: [
      `sk_test_${rep('Zk3pQ9wL', 3)}`,
      `stripe.api_key = "sk_test_${STRIPE_DOC_KEY}"`,
      'STRIPE_SECRET_KEY=sk_test_short',
      `STRIPE_SECRET_KEY=sk_test_${rep('x', 24)}`,
      `STRIPE_SECRET_KEY=sk_test_${rep('0', 24)}`,
      `stripe key: sk_test_51Hxxxx${rep('XXXX', 5)}`,
    ],
  },
})

// Cohere keys are 40 letters and digits, with nothing in front.
export const cohereKey = vendor({
  id: 'cohere_key',
  label: 'Cohere API key',
  token: /(?<![A-Za-z0-9_-])[A-Za-z0-9]{40}(?![A-Za-z0-9_-])/g,
  // the word itself, not inside another (`GoogleCloudAiplatformV1CoherenceInstance`)
  names: /(?<![a-z])cohere(?![a-z])|\bco\.Client(?:V2)?\b|\bCO_API_KEY\b/i,
  check: (value) => isSecretValue(value, 40) && /[a-z]/.test(value) && /[A-Z]/.test(value),
  fixtures: {
    positives: [`COHERE_API_KEY=${MIXED40}`, `co = cohere.ClientV2("${MIXED40}")`, `co.Client(api_key="${MIXED40}")`],
    negatives: [`MODEL_DIGEST=${MIXED40}`, `cohere commit ${rep('0f3a9c1b7e', 4)}`, `COHERE_API_KEY=${rep('zkpqwlxrtv', 4)}`, 'class GoogleCloudAiplatformV1CoherenceInstance(_messages.Message):'],
  },
})

// Azure DevOps personal access tokens: since July 2024, 84 characters with `AZDO` at 76 to 80,
// which is enough on its own; before that, 52 characters of base32.
export const azureDevopsPat = vendor({
  id: 'azure_devops_pat',
  label: 'Azure DevOps personal access token',
  always: { re: /\b[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4}(?!\w)/g, hint: 'AZDO' },
  token: /(?<![A-Za-z0-9_-])[a-z2-7]{52}(?![A-Za-z0-9_-])/g,
  names: /azure[ _-]?devops|azdo|\bado[ _-]?pat\b|dev\.azure\.com|visualstudio\.com|SYSTEM_ACCESSTOKEN|AZURE_DEVOPS/i,
  check: (value) => /[2-7]/.test(value),
  fixtures: {
    positives: [`${rep('Zk3pQ9wLx7', 7)}Zk3pQ9AZDO1a2B`, `AZDO_PAT=${rep('k3pq7wlx', 6)}m2x5`, `git clone https://pat:${rep('k3pq7wlx', 6)}m2x5@dev.azure.com/acme/app`],
    negatives: [`${rep('Zk3pQ9wLx7', 7)}Zk3pQ9AZDX1a2B`, `${rep('k3pq7wlx', 6)}m2x5`, `AZDO_PAT=${rep('kpqwlxmz', 6)}abcd`],
  },
})

// Okta API tokens are 42 characters starting with `00`, sent with the SSWS scheme.
export const oktaToken = vendor({
  id: 'okta_token',
  label: 'Okta API token',
  always: { re: /\bSSWS[ \t]+00[A-Za-z0-9_-]{40}(?![\w-])/g, hint: 'SSWS' },
  token: /(?<![A-Za-z0-9_-])00[A-Za-z0-9_-]{40}(?![A-Za-z0-9_-])/g,
  names: /okta/i,
  check: (value) => isSecretValue(value, 42),
  fixtures: {
    positives: [`Authorization: SSWS 00${rep('Zk3pQ9wLx7', 4)}`, `OKTA_API_TOKEN=00${rep('Zk3pQ9wL-7', 4)}`],
    negatives: [`SSWS 00${rep('Zk3pQ9wL', 3)}`, `ID=00${rep('Zk3pQ9wLx7', 4)}`, 'okta sign-in page'],
  },
})

// A 256-bit private key in hex is 64 hex digits, with or without `0x`, like a transaction hash,
// a block hash or a SHA-256 sum; only the words before it tell them apart.
export const ethereumPrivateKey = vendor({
  id: 'ethereum_private_key',
  label: 'Private key in hex (Ethereum and other wallets)',
  rationale: 'A wallet private key moves everything the wallet holds; it cannot be revoked, only emptied first.',
  token: /(?<![A-Za-z0-9])(?:0x)?[a-fA-F0-9]{64}(?![A-Za-z0-9])/g,
  names: /priv(?:ate)?[ _-]?key|wallet[ _-]?(?:key|secret)|signer[ _-]?key|deployer[ _-]?key|mnemonic|metamask/i,
  check: (value) => !/^(?:0x)?(.)\1+$/.test(value),
  fixtures: {
    positives: [
      `PRIVATE_KEY=0x${rep('4c0883a69102937d', 4)}`,
      `my metamask private key is ${rep('a1b2c3d4e5f60718', 4)}`,
      `deployer private key:\n${rep('4c0883a69102937d', 4)}`, // the line above
      `${rep('a1b2c3d4e5f60718', 4)}\n(the wallet key for staging)`, // the line below
      `signer:\n  private_key: |\n    ${rep('4c0883a69102937d', 4)}`, // a YAML block under its name
    ],
    negatives: [
      `tx 0x${rep('4c0883a69102937d', 4)}`,
      `sha256: ${rep('a1b2c3d4e5f60718', 4)}`,
      `PRIVATE_KEY=0x${'0'.repeat(64)}`,
      `image sha256:${rep('a1b2c3d4e5f60718', 4)}\n# settings\nDEPLOYER_PRIVATE_KEY=0x...`, // a name two lines below
      `PRIVATE_KEY=0x...\n# build\nsha256:${rep('a1b2c3d4e5f60718', 4)}`, // and two lines above
      `CHECKSUM_SHA256=${rep('a1b2c3d4e5f60718', 4)}\nWALLET_PRIVATE_KEY=0x...`, // a name that has a value of its own
      `WALLET_PRIVATE_KEY: 0x...\n  checksum: ${rep('a1b2c3d4e5f60718', 4)}`,
    ],
  },
})

export const vendorNamed: Detector[] = [
  azureAdClientSecret,
  elevenlabsKey,
  stripeTestKey,
  cohereKey,
  azureDevopsPat,
  oktaToken,
  ethereumPrivateKey,
]
