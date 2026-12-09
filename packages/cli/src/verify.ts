// `contextia scan --verify`: ask each credential's own provider whether it still works.
//
// Nothing here runs unless the person passes --verify. Each check is one HTTPS request to a
// read-only "who am I" style endpoint of the provider that issued that kind of credential, at a
// host fixed in the table below and never taken from the scanned text. A value goes to its own
// provider only: a GitHub token is sent to api.github.com and nowhere else. Requests time out,
// run a few at a time, are made once per distinct value, are not retried, and never follow a
// redirect (a redirect would carry a header such as x-api-key to whatever host it names).
//
// The answer is one of three:
//   live      the provider accepted the credential
//   not_live  the provider rejected it (HTTP 401, or the provider's documented equivalent)
//   unknown   no check exists for this kind of value, or the answer did not say either way:
//             a timeout, a network error, a rate limit, a server error, or a refusal (HTTP 403)
//             that some providers also give to a valid key that lacks one permission.
//
// The engine package stays free of network code (packages/engine/test/no-network.test.ts);
// this module is the CLI's, and `fetch` is passed in so the tests never reach a real host.

import { createHash, createHmac } from 'node:crypto'

export type VerifyStatus = 'live' | 'not_live' | 'unknown'

export interface VerifyResult {
  status: VerifyStatus
  /** Who was asked, e.g. "GitHub"; null when no check exists for this kind of value. */
  provider: string | null
  /** The host that answered, or the hosts asked; null when no request was made. */
  host: string | null
  /** A short explanation in plain words. It never contains the value. */
  reason: string
}

/** A finding as the scan reports it: detector id, the matched text, and where it sits. */
export interface Candidate {
  type: string
  match: string
  start: number
  end: number
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export interface VerifyOptions {
  /** Defaults to the global fetch. Tests pass their own. */
  fetch?: FetchLike | undefined
  /** Requests in flight at once. Default 4. */
  concurrency?: number | undefined
  /** Per request, connect to last byte. Default 10 seconds. */
  timeoutMs?: number | undefined
  /** Sent as User-Agent. GitHub refuses requests without one. */
  userAgent?: string | undefined
  /** The clock used to sign AWS requests. */
  now?: (() => Date) | undefined
}

// --- how an answer is read ---------------------------------------------------------------

interface Answer {
  status: number
  host: string
  /** The body as text, at most 256 KB; read only by the checkers that need it. */
  text(): Promise<string>
}

type Verdict = Pick<VerifyResult, 'status' | 'reason'>
type Judge = (answer: Answer) => Verdict | Promise<Verdict>

interface Probe {
  url: string
  method?: 'GET' | 'POST'
  headers: Record<string, string>
  body?: string
  judge: Judge
}

/** What a 403 means for a provider: most give it to a valid key that lacks one permission too. */
type Forbidden = 'live' | 'unknown'

/**
 * The common reading: 2xx accepted, 401 rejected, everything else says nothing for certain.
 * `forbidden` is 'live' only where the provider documents 403 as "valid key, missing permission".
 */
function byStatus(forbidden: Forbidden = 'unknown', extraRejected: number[] = []): Judge {
  return ({ status, host }) => {
    if (status >= 200 && status < 300) return { status: 'live', reason: `accepted by ${host}` }
    if (status === 401 || extraRejected.includes(status)) return { status: 'not_live', reason: `rejected by ${host} (HTTP ${status})` }
    if (status === 403 && forbidden === 'live') {
      return { status: 'live', reason: `accepted by ${host}, without permission for this read (HTTP 403)` }
    }
    return otherStatus(status, host)
  }
}

function otherStatus(status: number, host: string): Verdict {
  if (status === 429) return { status: 'unknown', reason: `rate limited by ${host} (HTTP 429)` }
  if (status >= 500) return { status: 'unknown', reason: `${host} had an error (HTTP ${status})` }
  if (status >= 300 && status < 400) return { status: 'unknown', reason: `${host} answered with a redirect, which is not followed (HTTP ${status})` }
  if (status === 403) return { status: 'unknown', reason: `refused by ${host} (HTTP 403), which can also mean a valid key without permission` }
  return { status: 'unknown', reason: `${host} answered HTTP ${status}` }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

// --- the checkers ------------------------------------------------------------------------

/** Why a value of a known type is not checked, e.g. a refresh token that a check would spend. */
interface Skip {
  skip: string
}

export interface Checker {
  /** Stable id, used to de-duplicate requests. */
  id: string
  provider: string
  /** Every host this checker may send to. A request to any other host is refused before it is made. */
  hosts: string[]
  /** The endpoint's documentation. */
  docs: string
  /** The engine detector ids whose findings this checker reads. */
  types: string[]
  /** Added to a "not live" reason where a rejection has a known innocent cause. */
  notLiveNote?: string
  probes(value: string): Probe[] | Skip
}

const bearer = (v: string): Record<string, string> => ({ authorization: `Bearer ${v}` })

/** A single GET read with the common judge. */
function get(url: string, headers: Record<string, string>, judge: Judge = byStatus()): Probe[] {
  return [{ url, headers, judge }]
}

// Each entry names the endpoint's documentation. A provider is listed only when it has an
// endpoint that reads and changes nothing, answers for every key of the kinds sent to it, and
// says clearly when a key is rejected.
export const CHECKERS: Checker[] = [
  {
    id: 'github',
    provider: 'GitHub',
    hosts: ['api.github.com'],
    // Works for every token kind, including app installation tokens that /user refuses, and
    // does not count against the rate limit.
    docs: 'https://docs.github.com/en/rest/rate-limit/rate-limit#get-rate-limit-status-for-the-authenticated-user',
    types: ['github_token'],
    probes(v) {
      if (v.startsWith('ghr_')) return { skip: 'a GitHub refresh token can only be checked by spending it' }
      return get('https://api.github.com/rate_limit', { ...bearer(v), accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' })
    },
  },
  {
    id: 'gitlab',
    provider: 'GitLab',
    hosts: ['gitlab.com'],
    docs: 'https://docs.gitlab.com/api/personal_access_tokens/#self-inform',
    types: ['gitlab_pat'],
    notLiveNote: 'a token from a self-managed GitLab is rejected there too',
    probes: (v) => get('https://gitlab.com/api/v4/personal_access_tokens/self', { 'private-token': v }),
  },
  {
    id: 'openai',
    provider: 'OpenAI',
    hosts: ['api.openai.com'],
    docs: 'https://developers.openai.com/api/reference/resources/models/methods/list',
    types: ['openai_key'],
    probes(v) {
      if (v.startsWith('sk-admin-')) return { skip: 'an OpenAI admin key is not accepted by the models list' }
      // 403 is also the answer from a country the API does not serve: unknown, not rejected.
      return get('https://api.openai.com/v1/models', bearer(v))
    },
  },
  {
    id: 'anthropic',
    provider: 'Anthropic',
    hosts: ['api.anthropic.com'],
    docs: 'https://platform.claude.com/docs/en/api/models/list',
    types: ['anthropic_key'],
    probes(v) {
      // Admin keys and Claude sign-in tokens share the sk-ant- prefix but are refused by this
      // endpoint even when valid, so only plain API keys are asked about.
      if (!v.startsWith('sk-ant-api')) return { skip: 'only Anthropic API keys (sk-ant-api) are checked, not admin keys or sign-in tokens' }
      return get('https://api.anthropic.com/v1/models', { 'x-api-key': v, 'anthropic-version': '2023-06-01' })
    },
  },
  {
    id: 'stripe',
    provider: 'Stripe',
    hosts: ['api.stripe.com'],
    // Stripe documents 401 as "no valid API key" and 403 as "the key doesn't have permissions":
    // a restricted key without balance access is a working key.
    docs: 'https://docs.stripe.com/api/balance/balance_retrieve',
    types: ['stripe_live_key', 'stripe_test_key'],
    probes(v) {
      if (!/^[sr]k_(live|test)_/.test(v)) return { skip: 'a Stripe publishable key is meant to be public and is not checked' }
      return get('https://api.stripe.com/v1/balance', bearer(v), byStatus('live'))
    },
  },
  {
    id: 'slack',
    provider: 'Slack',
    hosts: ['slack.com'],
    docs: 'https://docs.slack.dev/reference/methods/auth.test',
    types: ['slack_token'],
    probes(v) {
      if (!/^xox[bp]-/.test(v)) return { skip: 'only Slack bot and user tokens (xoxb-, xoxp-) are checked' }
      return [
        {
          url: 'https://slack.com/api/auth.test',
          method: 'POST',
          headers: { ...bearer(v), 'content-type': 'application/x-www-form-urlencoded' },
          body: '',
          // Slack answers 200 either way and says which in the body.
          async judge(a) {
            if (a.status !== 200) return byStatus()(a)
            const body = parseJson(await a.text())
            if (isObject(body) && body['ok'] === true) return { status: 'live', reason: `accepted by ${a.host}` }
            const error = isObject(body) && typeof body['error'] === 'string' ? body['error'] : ''
            if (['invalid_auth', 'not_authed', 'token_revoked', 'token_expired', 'account_inactive'].includes(error)) {
              return { status: 'not_live', reason: `rejected by ${a.host} (${error})` }
            }
            return { status: 'unknown', reason: `${a.host} answered ${error ? `"${error.slice(0, 40)}"` : 'something unexpected'}` }
          },
        },
      ]
    },
  },
  {
    id: 'sendgrid',
    provider: 'SendGrid',
    hosts: ['api.sendgrid.com', 'api.eu.sendgrid.com'],
    // The EU host serves keys of EU regional subusers; it is asked only when the global one
    // rejects the key.
    docs: 'https://www.twilio.com/docs/sendgrid/api-reference/api-key-permissions/retrieve-a-list-of-scopes-for-which-this-user-has-access',
    types: ['sendgrid_key'],
    probes: (v) => [
      { url: 'https://api.sendgrid.com/v3/scopes', headers: bearer(v), judge: byStatus() },
      { url: 'https://api.eu.sendgrid.com/v3/scopes', headers: bearer(v), judge: byStatus() },
    ],
  },
  {
    id: 'npm',
    provider: 'npm',
    hosts: ['registry.npmjs.org'],
    // The endpoint `npm whoami` calls for a token.
    docs: 'https://docs.npmjs.com/cli/v10/commands/npm-whoami',
    types: ['npm_token'],
    probes: (v) => get('https://registry.npmjs.org/-/whoami', bearer(v)),
  },
  {
    id: 'huggingface',
    provider: 'Hugging Face',
    hosts: ['huggingface.co'],
    docs: 'https://huggingface.co/.well-known/openapi.md (GET /api/whoami-v2)',
    types: ['huggingface_token'],
    probes: (v) => get('https://huggingface.co/api/whoami-v2', bearer(v)),
  },
  {
    id: 'telegram',
    provider: 'Telegram',
    hosts: ['api.telegram.org'],
    // The Bot API takes the token in the path; it is the only form it accepts. 404 is its
    // answer for a token it does not know.
    docs: 'https://core.telegram.org/bots/api#getme',
    types: ['telegram_bot_token'],
    probes(v) {
      if (!/^\d{8,10}:[A-Za-z0-9_-]{35}$/.test(v)) return { skip: 'not in the exact shape of a Telegram bot token' }
      return get(`https://api.telegram.org/bot${v}/getMe`, {}, byStatus('unknown', [404]))
    },
  },
  {
    id: 'discord',
    provider: 'Discord',
    hosts: ['discord.com'],
    docs: 'https://docs.discord.com/developers/resources/user#get-current-user',
    types: ['discord_bot_token'],
    probes: (v) => get('https://discord.com/api/v10/users/@me', { authorization: `Bot ${v}` }),
  },
  {
    id: 'digitalocean',
    provider: 'DigitalOcean',
    hosts: ['api.digitalocean.com'],
    docs: 'https://docs.digitalocean.com/reference/api/reference/account/',
    types: ['digitalocean_token'],
    probes(v) {
      if (v.startsWith('dor_')) return { skip: 'a DigitalOcean refresh token can only be checked by spending it' }
      return get('https://api.digitalocean.com/v2/account', bearer(v))
    },
  },
  {
    id: 'mailgun',
    provider: 'Mailgun',
    hosts: ['api.mailgun.net', 'api.eu.mailgun.net'],
    // An account in the EU region is served by the EU host, asked only when the US one rejects.
    docs: 'https://documentation.mailgun.com/docs/mailgun/api-reference/send/mailgun/domains/get-v4-domains',
    types: ['mailgun_key'],
    probes(v) {
      const auth = { authorization: `Basic ${Buffer.from(`api:${v}`).toString('base64')}` }
      return [
        { url: 'https://api.mailgun.net/v4/domains', headers: auth, judge: byStatus() },
        { url: 'https://api.eu.mailgun.net/v4/domains', headers: auth, judge: byStatus() },
      ]
    },
  },
  {
    id: 'groq',
    provider: 'Groq',
    hosts: ['api.groq.com'],
    docs: 'https://console.groq.com/docs/api-reference#models-list',
    types: ['groq_key'],
    probes: (v) => get('https://api.groq.com/openai/v1/models', bearer(v)),
  },
  {
    id: 'notion',
    provider: 'Notion',
    hosts: ['api.notion.com'],
    docs: 'https://developers.notion.com/reference/get-self',
    types: ['notion_token', 'notion_legacy_token'],
    probes: (v) => get('https://api.notion.com/v1/users/me', { ...bearer(v), 'notion-version': '2026-03-11' }),
  },
  {
    id: 'linear',
    provider: 'Linear',
    hosts: ['api.linear.app'],
    // A personal key goes in Authorization without "Bearer". GraphQL reports a refused key in
    // the body's errors, whatever the HTTP status.
    docs: 'https://linear.app/developers/graphql#authentication',
    types: ['linear_key'],
    probes: (v) => [
      {
        url: 'https://api.linear.app/graphql',
        method: 'POST',
        headers: { authorization: v, 'content-type': 'application/json' },
        body: JSON.stringify({ query: '{ viewer { id } }' }),
        async judge(a) {
          if (a.status === 429 || a.status >= 500) return otherStatus(a.status, a.host)
          const body = parseJson(await a.text())
          const data = isObject(body) && isObject(body['data']) ? body['data'] : undefined
          if (a.status === 200 && data && isObject(data['viewer']) && typeof data['viewer']['id'] === 'string') {
            return { status: 'live', reason: `accepted by ${a.host}` }
          }
          const errors = isObject(body) && Array.isArray(body['errors']) ? body['errors'] : []
          const refused = errors.some((e) => {
            const ext = isObject(e) && isObject(e['extensions']) ? e['extensions'] : {}
            return ext['code'] === 'AUTHENTICATION_ERROR' || ext['type'] === 'authentication error'
          })
          if (refused || a.status === 401) return { status: 'not_live', reason: `rejected by ${a.host} (authentication error)` }
          return otherStatus(a.status, a.host)
        },
      },
    ],
  },
  {
    id: 'xai',
    provider: 'xAI',
    hosts: ['api.x.ai'],
    // Describes the key that calls it, including whether it is disabled or blocked.
    docs: 'https://docs.x.ai/developers/rest-api-reference/inference/other',
    types: ['xai_key'],
    probes: (v) => [
      {
        url: 'https://api.x.ai/v1/api-key',
        headers: bearer(v),
        async judge(a) {
          if (a.status !== 200) return byStatus()(a)
          const body = parseJson(await a.text())
          if (isObject(body) && (body['api_key_blocked'] === true || body['api_key_disabled'] === true || body['team_blocked'] === true)) {
            return { status: 'not_live', reason: `${a.host} says the key is disabled or blocked` }
          }
          return { status: 'live', reason: `accepted by ${a.host}` }
        },
      },
    ],
  },
  {
    id: 'openrouter',
    provider: 'OpenRouter',
    hosts: ['openrouter.ai'],
    docs: 'https://openrouter.ai/docs/api/reference/limits',
    types: ['openrouter_key'],
    probes: (v) => get('https://openrouter.ai/api/v1/key', bearer(v)),
  },
  {
    id: 'replicate',
    provider: 'Replicate',
    hosts: ['api.replicate.com'],
    docs: 'https://replicate.com/docs/reference/http#account.get',
    types: ['replicate_token'],
    probes: (v) => get('https://api.replicate.com/v1/account', bearer(v)),
  },
  {
    id: 'airtable',
    provider: 'Airtable',
    hosts: ['api.airtable.com'],
    // "No scopes are required for this endpoint."
    docs: 'https://airtable.com/developers/web/api/get-user-id-scopes',
    types: ['airtable_pat'],
    probes: (v) => get('https://api.airtable.com/v0/meta/whoami', bearer(v)),
  },
  {
    id: 'doppler',
    provider: 'Doppler',
    hosts: ['api.doppler.com'],
    docs: 'https://docs.doppler.com/reference/auth-me',
    types: ['doppler_token', 'doppler_service_token'],
    probes(v) {
      if (!/^dp\.(pt|st|ct|sa)\./.test(v)) return { skip: 'only Doppler personal, service, CLI and service account tokens are checked' }
      return get('https://api.doppler.com/v3/me', bearer(v))
    },
  },
  {
    id: 'brevo',
    provider: 'Brevo',
    hosts: ['api.brevo.com'],
    docs: 'https://developers.brevo.com/reference/get-account',
    types: ['brevo_key'],
    probes: (v) => get('https://api.brevo.com/v3/account', { 'api-key': v }),
  },
  {
    id: 'heroku',
    provider: 'Heroku',
    hosts: ['api.heroku.com'],
    docs: 'https://devcenter.heroku.com/articles/platform-api-reference#account-info',
    types: ['heroku_token'],
    probes: (v) => get('https://api.heroku.com/account', { ...bearer(v), accept: 'application/vnd.heroku+json; version=3' }),
  },
  {
    id: 'vercel',
    provider: 'Vercel',
    hosts: ['api.vercel.com'],
    docs: 'https://vercel.com/docs/rest-api/reference/endpoints/user/get-the-user',
    types: ['vercel_token'],
    probes: (v) => [
      {
        url: 'https://api.vercel.com/v2/user',
        headers: bearer(v),
        // Vercel answers an unknown token with 403 and `invalidToken: true`; a 403 without it
        // is a token that may lack permission, so it stays unknown.
        async judge(a) {
          if (a.status !== 403) return byStatus()(a)
          const body = parseJson(await a.text())
          const error = isObject(body) && isObject(body['error']) ? body['error'] : {}
          if (error['invalidToken'] === true) return { status: 'not_live', reason: `rejected by ${a.host} (invalid token)` }
          return otherStatus(a.status, a.host)
        },
      },
    ],
  },
  {
    id: 'netlify',
    provider: 'Netlify',
    hosts: ['api.netlify.com'],
    docs: 'https://open-api.netlify.com/#tag/user/operation/getCurrentUser',
    types: ['netlify_token'],
    probes(v) {
      if (!/^nf[po]_/.test(v)) return { skip: 'only Netlify personal and OAuth tokens (nfp_, nfo_) are checked' }
      return get('https://api.netlify.com/api/v1/user', bearer(v))
    },
  },
]

// AWS is its own case: a key ID alone cannot be checked, and the secret beside it has no
// prefix. They are paired by distance in the same text, then signed into one STS
// GetCallerIdentity request, which needs no permission ("No permissions are required to
// perform this operation").
export const AWS = {
  id: 'aws',
  provider: 'AWS',
  hosts: ['sts.amazonaws.com'],
  docs: 'https://docs.aws.amazon.com/STS/latest/APIReference/API_GetCallerIdentity.html',
  types: ['aws_access_key_id', 'aws_secret_access_key'],
} as const

/** How far apart, in characters, a key ID and a secret may be and still be read as one pair. */
export const AWS_PAIR_DISTANCE = 1000

const BY_TYPE = new Map<string, Checker>()
for (const c of CHECKERS) for (const t of c.types) BY_TYPE.set(t, c)

/** The checker for a detector id, or undefined when there is none. */
export function checkerFor(type: string): Checker | undefined {
  return BY_TYPE.get(type)
}

/** Every provider that can be asked, with the hosts it is asked at and its documentation. */
export function providers(): Array<{ provider: string; hosts: string[]; docs: string; types: string[] }> {
  return [...CHECKERS, AWS].map(({ provider, hosts, docs, types }) => ({ provider, hosts: [...hosts], docs, types: [...types] }))
}

// --- AWS Signature Version 4, with node:crypto -------------------------------------------

const sha256hex = (data: string): string => createHash('sha256').update(data, 'utf8').digest('hex')
const hmac = (key: Buffer | string, data: string): Buffer => createHmac('sha256', key).update(data, 'utf8').digest()

/** RFC 3986 encoding, as SigV4 wants it: everything but A-Z a-z 0-9 - _ . ~ */
function uriEncode(s: string): string {
  return encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)
}

export interface SignInput {
  method: string
  /** The path, already in its canonical form ('/' for STS). */
  path: string
  /** The query string without '?', in any order. */
  query?: string
  /** Every header to sign, host and x-amz-date included. */
  headers: Record<string, string>
  body: string
  accessKeyId: string
  secretAccessKey: string
  region: string
  service: string
  /** YYYYMMDDTHHMMSSZ, the same value as the x-amz-date header. */
  amzDate: string
}

export interface Signed {
  canonicalRequest: string
  stringToSign: string
  signature: string
  authorization: string
}

/** The signing key: HMAC chain over date, region, service and the fixed terminator. */
export function signingKey(secretAccessKey: string, date: string, region: string, service: string): Buffer {
  return hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, date), region), service), 'aws4_request')
}

/** Sign a request with AWS Signature Version 4 (header form). */
export function signV4(input: SignInput): Signed {
  const query = (input.query ?? '')
    .split('&')
    .filter(Boolean)
    .map((pair) => {
      const eq = pair.indexOf('=')
      const k = decodeURIComponent(eq < 0 ? pair : pair.slice(0, eq))
      const v = eq < 0 ? '' : decodeURIComponent(pair.slice(eq + 1))
      return [uriEncode(k), uriEncode(v)] as const
    })
    .sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  const headers = Object.entries(input.headers)
    .map(([k, v]) => [k.toLowerCase(), v.trim().replace(/\s+/g, ' ')] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  const signedHeaders = headers.map(([k]) => k).join(';')
  const canonicalRequest = [
    input.method,
    input.path,
    query,
    headers.map(([k, v]) => `${k}:${v}\n`).join(''),
    signedHeaders,
    sha256hex(input.body),
  ].join('\n')
  const date = input.amzDate.slice(0, 8)
  const scope = `${date}/${input.region}/${input.service}/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', input.amzDate, scope, sha256hex(canonicalRequest)].join('\n')
  const signature = createHmac('sha256', signingKey(input.secretAccessKey, date, input.region, input.service)).update(stringToSign, 'utf8').digest('hex')
  const authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  return { canonicalRequest, stringToSign, signature, authorization }
}

/** 2015-08-30T12:36:00.000Z → 20150830T123600Z */
export function amzDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

const STS_BODY = 'Action=GetCallerIdentity&Version=2011-06-15'

/**
 * The error code and message in an STS answer. STS answers in XML, or in JSON when the request
 * accepts JSON: `{"Error":{"Code":"InvalidClientTokenId","Message":...}}`.
 */
export function stsError(text: string): { code: string; message: string } {
  const xml = /<Code>([^<]{1,80})<\/Code>/.exec(text)?.[1]
  if (xml !== undefined) return { code: xml, message: /<Message>([^<]{0,300})<\/Message>/.exec(text)?.[1] ?? '' }
  try {
    const j = JSON.parse(text) as { Error?: { Code?: unknown; Message?: unknown }; __type?: unknown; message?: unknown }
    const code = typeof j.Error?.Code === 'string' ? j.Error.Code : typeof j.__type === 'string' ? j.__type.replace(/^.*#/, '') : ''
    const message = typeof j.Error?.Message === 'string' ? j.Error.Message : typeof j.message === 'string' ? j.message : ''
    return { code: code.slice(0, 80), message: message.slice(0, 300) }
  } catch {
    return { code: '', message: '' }
  }
}

/** The STS GetCallerIdentity request for one key pair, signed for us-east-1 (the global endpoint). */
export function stsProbe(accessKeyId: string, secretAccessKey: string, now: Date): Probe {
  const date = amzDate(now)
  const headers = { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', host: 'sts.amazonaws.com', 'x-amz-date': date }
  const { authorization } = signV4({
    method: 'POST',
    path: '/',
    headers,
    body: STS_BODY,
    accessKeyId,
    secretAccessKey,
    region: 'us-east-1',
    service: 'sts',
    amzDate: date,
  })
  // fetch sets Host itself, from the URL, to the same value that was signed.
  const { host: _signedHost, ...sent } = headers
  return {
    url: 'https://sts.amazonaws.com/',
    method: 'POST',
    // XML is STS's own format; without this, fetch's `*/*` can get JSON back.
    headers: { ...sent, authorization, accept: 'text/xml' },
    body: STS_BODY,
    async judge(a) {
      if (a.status === 200) return { status: 'live', reason: `accepted by ${a.host}` }
      if (a.status !== 403 && a.status !== 400) return byStatus()(a)
      const text = await a.text()
      const { code, message } = stsError(text)
      if (code === 'InvalidClientTokenId') return { status: 'not_live', reason: `rejected by ${a.host}: AWS does not know this key ID, or it is inactive` }
      // The key ID exists but the secret beside it is not its secret; or the clock is off.
      if (code === 'SignatureDoesNotMatch' && !/expired|time/i.test(message)) {
        return { status: 'unknown', reason: `${a.host} knows this key ID, but the secret found with it does not match` }
      }
      return { status: 'unknown', reason: `${a.host} answered ${code || `HTTP ${a.status}`}${/expired|time/i.test(message) ? ': check this computer\'s clock' : ''}` }
    },
  }
}

// --- running the requests ----------------------------------------------------------------

const MAX_BODY = 256 * 1024

/**
 * Make one request and read the answer. A timeout, a network error or a judge that throws is
 * unknown; nothing is retried.
 */
interface RunOptions {
  fetch: FetchLike
  timeoutMs: number
  userAgent: string
}

async function ask(probe: Probe, allowed: readonly string[], opts: RunOptions): Promise<Verdict & { host: string }> {
  const url = new URL(probe.url)
  const host = url.host
  // Never anything but HTTPS to one of the checker's own hosts.
  if (url.protocol !== 'https:' || !allowed.includes(host)) {
    return { status: 'unknown', reason: `refused to send to ${host}: not a host of this provider`, host }
  }
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(Object.assign(new Error('timeout'), { timedOut: true }))
    }, opts.timeoutMs)
  })
  try {
    const work = (async (): Promise<Verdict> => {
      const res = await opts.fetch(probe.url, {
        method: probe.method ?? 'GET',
        headers: { 'user-agent': opts.userAgent, accept: 'application/json', ...probe.headers },
        ...(probe.body !== undefined ? { body: probe.body } : {}),
        redirect: 'manual',
        signal: controller.signal,
      })
      let read = false
      const answer: Answer = {
        status: res.status,
        host,
        async text() {
          read = true
          const t = await res.text()
          return t.length > MAX_BODY ? t.slice(0, MAX_BODY) : t
        },
      }
      const verdict = await probe.judge(answer)
      if (!read) await res.body?.cancel().catch(() => undefined)
      return verdict
    })()
    work.catch(() => undefined) // settled by the race below; keep a late rejection quiet
    return { ...(await Promise.race([work, timeout])), host }
  } catch (e) {
    const err = e as Error & { timedOut?: boolean; cause?: { code?: string } }
    if (err.timedOut) return { status: 'unknown', reason: `no answer from ${host} within ${Math.round(opts.timeoutMs / 100) / 10} s`, host }
    const code = err.cause?.code ?? (err as NodeJS.ErrnoException).code
    return { status: 'unknown', reason: `could not reach ${host}${code ? ` (${code})` : ''}`, host }
  } finally {
    clearTimeout(timer)
  }
}

/** Ask each probe in turn while the answer is "rejected"; the first other answer stands. */
async function runProbes(probes: Probe[], checker: { provider: string; hosts: readonly string[]; notLiveNote?: string | undefined }, opts: RunOptions): Promise<VerifyResult> {
  const rejectedBy: string[] = []
  let last: Verdict & { host: string } = { status: 'unknown', reason: 'no request was made', host: '' }
  for (const probe of probes) {
    last = await ask(probe, checker.hosts, opts)
    if (last.status !== 'not_live') return { ...last, provider: checker.provider }
    rejectedBy.push(last.host)
  }
  const reason = rejectedBy.length > 1 ? `rejected by ${rejectedBy.join(' and ')}` : last.reason
  return {
    status: 'not_live',
    provider: checker.provider,
    host: rejectedBy.join(', '),
    reason: checker.notLiveNote ? `${reason}; ${checker.notLiveNote}` : reason,
  }
}

/** Run `fn` over `items`, at most `n` at a time. */
async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(n, items.length)) }, async () => {
    while (next < items.length) await fn(items[next++] as T)
  })
  await Promise.all(workers)
}

const noCheck = (reason: string, provider: string | null = null): VerifyResult => ({ status: 'unknown', provider, host: null, reason })

interface Job {
  key: string
  run: () => Promise<VerifyResult>
}

/**
 * Verify the findings of a scan. `groups` holds the findings of each scanned file (or stdin);
 * the result has the same shape, one result per finding. Each distinct value is asked about
 * once, however many times it was found.
 */
export async function verifyFindings(groups: Candidate[][], options: VerifyOptions = {}): Promise<VerifyResult[][]> {
  const opts: RunOptions = {
    fetch: options.fetch ?? ((url: string, init: RequestInit) => fetch(url, init)),
    timeoutMs: options.timeoutMs ?? 10_000,
    userAgent: options.userAgent ?? 'contextia',
  }
  const now = options.now ?? (() => new Date())
  const jobs = new Map<string, Job>()
  const addJob = (key: string, run: () => Promise<VerifyResult>): string => {
    if (!jobs.has(key)) jobs.set(key, { key, run })
    return key
  }

  // Per finding: a job key, or a result known without asking.
  type Slot = { job: string } | { result: VerifyResult }
  const slots: Slot[][] = groups.map((findings) => {
    const out: Slot[] = findings.map((f) => {
      if (AWS.types.includes(f.type as (typeof AWS.types)[number])) return { result: noCheck('') } // filled below
      const checker = checkerFor(f.type)
      if (!checker) return { result: noCheck('no check for this kind of secret') }
      if (!/^[\x21-\x7e]+$/.test(f.match)) return { result: noCheck('the value has characters that cannot be sent as a credential', checker.provider) }
      const probes = checker.probes(f.match)
      if ('skip' in probes) return { result: noCheck(probes.skip, checker.provider) }
      return { job: addJob(`${checker.id}\0${f.match}`, () => runProbes(probes, checker, opts)) }
    })
    pairAws(findings, out, addJob, () => now(), opts)
    // A value found by a by-name detector (KEY=value) and by a vendor detector on the very
    // same characters gets the vendor check's answer under both names.
    const bySpan = new Map<string, string>()
    findings.forEach((f, i) => {
      const s = out[i]!
      if ('job' in s) bySpan.set(`${f.start}:${f.end}`, s.job)
    })
    findings.forEach((f, i) => {
      const s = out[i]!
      const job = bySpan.get(`${f.start}:${f.end}`)
      if ('result' in s && s.result.provider === null && job) out[i] = { job }
    })
    return out
  })

  const results = new Map<string, VerifyResult>()
  await pool([...jobs.values()], options.concurrency ?? 4, async (job) => {
    results.set(job.key, await job.run())
  })
  return slots.map((row) => row.map((s) => ('job' in s ? results.get(s.job)! : s.result)))
}

/** Pair each AKIA key ID with the nearest secret in the same text and give both one STS job. */
function pairAws(
  findings: Candidate[],
  out: Array<{ job: string } | { result: VerifyResult }>,
  addJob: (key: string, run: () => Promise<VerifyResult>) => string,
  now: () => Date,
  opts: RunOptions,
): void {
  const ids = findings.map((f, i) => [f, i] as const).filter(([f]) => f.type === 'aws_access_key_id')
  const secrets = findings.map((f, i) => [f, i] as const).filter(([f]) => f.type === 'aws_secret_access_key')
  const distance = (a: Candidate, b: Candidate): number => Math.abs(a.start - b.start)
  // secret index → [distance, job] of every pair it is in
  const pairsOf = new Map<number, Array<[number, string]>>()
  for (const [id, i] of ids) {
    if (id.match.startsWith('ASIA')) {
      out[i] = { result: noCheck('a temporary AWS key: it works only with its session token, which is not checked', AWS.provider) }
      continue
    }
    if (!id.match.startsWith('AKIA')) {
      out[i] = { result: noCheck('an AWS identifier, not an access key', AWS.provider) }
      continue
    }
    const near = secrets
      .filter(([s]) => distance(id, s) <= AWS_PAIR_DISTANCE && /^[A-Za-z0-9/+]{40}$/.test(s.match))
      .sort(([a], [b]) => distance(id, a) - distance(id, b) || a.start - b.start)[0]
    if (!near) {
      out[i] = { result: noCheck('no AWS secret access key found next to this key ID', AWS.provider) }
      continue
    }
    const [secret, j] = near
    const job = addJob(`${AWS.id}\0${id.match}\0${secret.match}`, () => runProbes([stsProbe(id.match, secret.match, now())], AWS, opts))
    out[i] = { job }
    pairsOf.set(j, [...(pairsOf.get(j) ?? []), [distance(id, secret), job]])
  }
  for (const [, j] of secrets) {
    const pairs = (pairsOf.get(j) ?? []).sort((a, b) => a[0] - b[0])
    out[j] = pairs[0] ? { job: pairs[0][1] } : { result: noCheck('no AWS access key ID (AKIA) found next to this secret', AWS.provider) }
  }
}
