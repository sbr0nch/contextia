import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { CHECKERS, AWS, AWS_PAIR_DISTANCE, checkerFor, providers, signV4, signingKey, stsError as readStsError, stsProbe, amzDate, verifyFindings, type Candidate, type FetchLike } from '../src/verify.js'

// No test here reaches a real host: every request goes to the fetch passed in.

// Deterministic letters and digits, so no real credential is ever written down. Credential
// prefixes are joined from parts so that push protection does not read them as keys.
function tok(n: number, seed = 7): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  let s = ''
  let x = seed
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648
    s += abc[x % abc.length]
  }
  return s
}
const hex = (n: number, seed = 3): string => {
  let s = ''
  let x = seed
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) % 2147483648
    s += '0123456789abcdef'[x % 16]
  }
  return s
}

const AWS_ID = 'AKIAIOSFODNN7EXAMPLE'
const AWS_SECRET = 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'

interface Case {
  type: string
  value: string
  /** The documented endpoint, written out here rather than read from the code under test. */
  url: string
  method: 'GET' | 'POST'
  /** A body the provider sends with 200 for a working key. */
  ok?: string
  /** What a 403 means for this provider. */
  forbidden: 'live' | 'unknown'
}

const TG = '123456789' + ':' + tok(35, 11)
const CASES: Case[] = [
  { type: 'github_token', value: 'gh' + 'p_' + tok(36), url: 'https://api.github.com/rate_limit', method: 'GET', forbidden: 'unknown' },
  { type: 'github_token', value: 'github' + '_pat_' + tok(22) + '_' + tok(59, 5), url: 'https://api.github.com/rate_limit', method: 'GET', forbidden: 'unknown' },
  { type: 'gitlab_pat', value: 'gl' + 'pat-' + tok(20), url: 'https://gitlab.com/api/v4/personal_access_tokens/self', method: 'GET', forbidden: 'unknown' },
  { type: 'openai_key', value: 'sk-' + 'proj-' + tok(40), url: 'https://api.openai.com/v1/models', method: 'GET', forbidden: 'unknown' },
  { type: 'anthropic_key', value: 'sk-' + 'ant-' + 'api03-' + tok(40), url: 'https://api.anthropic.com/v1/models', method: 'GET', forbidden: 'unknown' },
  { type: 'stripe_live_key', value: 'sk' + '_live_' + tok(24), url: 'https://api.stripe.com/v1/balance', method: 'GET', forbidden: 'live' },
  { type: 'stripe_live_key', value: 'rk' + '_live_' + tok(24), url: 'https://api.stripe.com/v1/balance', method: 'GET', forbidden: 'live' },
  { type: 'stripe_test_key', value: 'sk' + '_test_' + tok(24), url: 'https://api.stripe.com/v1/balance', method: 'GET', forbidden: 'live' },
  { type: 'slack_token', value: 'xo' + 'xb-' + '1234567890-' + tok(24), url: 'https://slack.com/api/auth.test', method: 'POST', ok: '{"ok":true,"team":"t"}', forbidden: 'unknown' },
  { type: 'slack_token', value: 'xo' + 'xp-' + '1234567890-' + tok(24), url: 'https://slack.com/api/auth.test', method: 'POST', ok: '{"ok":true}', forbidden: 'unknown' },
  { type: 'sendgrid_key', value: 'SG' + '.' + tok(22) + '.' + tok(43, 9), url: 'https://api.sendgrid.com/v3/scopes', method: 'GET', forbidden: 'unknown' },
  { type: 'npm_token', value: 'npm' + '_' + tok(36), url: 'https://registry.npmjs.org/-/whoami', method: 'GET', forbidden: 'unknown' },
  { type: 'huggingface_token', value: 'hf' + '_' + tok(34), url: 'https://huggingface.co/api/whoami-v2', method: 'GET', forbidden: 'unknown' },
  { type: 'telegram_bot_token', value: TG, url: `https://api.telegram.org/bot${TG}/getMe`, method: 'GET', forbidden: 'unknown' },
  { type: 'discord_bot_token', value: 'M' + tok(25) + '.' + tok(6) + '.' + tok(30), url: 'https://discord.com/api/v10/users/@me', method: 'GET', forbidden: 'unknown' },
  { type: 'digitalocean_token', value: 'do' + 'p_v1_' + hex(64), url: 'https://api.digitalocean.com/v2/account', method: 'GET', forbidden: 'unknown' },
  { type: 'mailgun_key', value: 'key' + '-' + tok(32), url: 'https://api.mailgun.net/v4/domains', method: 'GET', forbidden: 'unknown' },
  { type: 'groq_key', value: 'gs' + 'k_' + tok(52), url: 'https://api.groq.com/openai/v1/models', method: 'GET', forbidden: 'unknown' },
  { type: 'notion_token', value: 'nt' + 'n_' + tok(44), url: 'https://api.notion.com/v1/users/me', method: 'GET', forbidden: 'unknown' },
  { type: 'notion_legacy_token', value: 'secret' + '_' + tok(43), url: 'https://api.notion.com/v1/users/me', method: 'GET', forbidden: 'unknown' },
  { type: 'linear_key', value: 'lin' + '_api_' + tok(40), url: 'https://api.linear.app/graphql', method: 'POST', ok: '{"data":{"viewer":{"id":"u1"}}}', forbidden: 'unknown' },
  { type: 'xai_key', value: 'xa' + 'i-' + tok(80), url: 'https://api.x.ai/v1/api-key', method: 'GET', ok: '{"api_key_blocked":false,"api_key_disabled":false,"team_blocked":false}', forbidden: 'unknown' },
  { type: 'openrouter_key', value: 'sk-' + 'or-v1-' + hex(64), url: 'https://openrouter.ai/api/v1/key', method: 'GET', forbidden: 'unknown' },
  { type: 'replicate_token', value: 'r8' + '_' + tok(37), url: 'https://api.replicate.com/v1/account', method: 'GET', forbidden: 'unknown' },
  { type: 'airtable_pat', value: 'pat' + tok(14) + '.' + tok(64, 13), url: 'https://api.airtable.com/v0/meta/whoami', method: 'GET', forbidden: 'unknown' },
  { type: 'doppler_token', value: 'dp' + '.pt.' + tok(43), url: 'https://api.doppler.com/v3/me', method: 'GET', forbidden: 'unknown' },
  { type: 'doppler_service_token', value: 'dp' + '.st.' + tok(43), url: 'https://api.doppler.com/v3/me', method: 'GET', forbidden: 'unknown' },
  { type: 'brevo_key', value: 'xkey' + 'sib-' + hex(64) + '-' + tok(16), url: 'https://api.brevo.com/v3/account', method: 'GET', forbidden: 'unknown' },
  { type: 'heroku_token', value: 'HR' + 'KU-' + tok(36), url: 'https://api.heroku.com/account', method: 'GET', forbidden: 'unknown' },
  { type: 'vercel_token', value: 'vc' + 'p_' + tok(30), url: 'https://api.vercel.com/v2/user', method: 'GET', forbidden: 'unknown' },
  { type: 'netlify_token', value: 'nf' + 'p_' + tok(36), url: 'https://api.netlify.com/api/v1/user', method: 'GET', forbidden: 'unknown' },
]

const STS_OK = '<GetCallerIdentityResponse><GetCallerIdentityResult><Arn>arn:aws:iam::123456789012:user/Alice</Arn></GetCallerIdentityResult></GetCallerIdentityResponse>'
const stsError = (code: string, message = 'x'): string => `<ErrorResponse><Error><Type>Sender</Type><Code>${code}</Code><Message>${message}</Message></Error></ErrorResponse>`

interface Seen {
  url: string
  init: RequestInit
}

/** A fetch that answers every request with `status` and `body`, and records what was asked. */
function fake(answer: (url: string, init: RequestInit) => { status: number; body?: string } | Promise<{ status: number; body?: string }>): { fetch: FetchLike; seen: Seen[] } {
  const seen: Seen[] = []
  return {
    seen,
    fetch: async (url, init) => {
      seen.push({ url, init })
      const { status, body } = await answer(url, init)
      return new Response(status === 204 || (status >= 300 && status < 400 && !body) ? null : (body ?? '{}'), { status })
    },
  }
}

const one = (type: string, value: string): Candidate[][] => [[{ type, match: value, start: 0, end: value.length }]]
const awsText = (gap = ' secret='): Candidate[][] => {
  const text = `${AWS_ID}${gap}${AWS_SECRET}`
  return [
    [
      { type: 'aws_access_key_id', match: AWS_ID, start: 0, end: AWS_ID.length },
      { type: 'aws_secret_access_key', match: AWS_SECRET, start: text.indexOf(AWS_SECRET), end: text.length },
    ],
  ]
}

const headerOf = (init: RequestInit, name: string): string | undefined => (init.headers as Record<string, string>)[name]

describe('each checker reads the answer of its own provider', () => {
  it('covers every checker in the table, and every checker names its documentation', () => {
    const covered = new Set(CASES.map((c) => checkerFor(c.type)!.id))
    expect([...covered].sort()).toEqual(CHECKERS.map((c) => c.id).sort())
    for (const p of providers()) expect(p.docs, p.provider).toMatch(/^https:\/\/[a-z0-9.-]+\//)
  })

  for (const c of CASES) {
    describe(`${c.type} (${c.value.slice(0, 7)}...)`, () => {
      it('goes to exactly the documented endpoint, over HTTPS, with no redirect followed', async () => {
        const f = fake(() => ({ status: 200, body: c.ok ?? '{}' }))
        await verifyFindings(one(c.type, c.value), { fetch: f.fetch })
        expect(f.seen).toHaveLength(1)
        expect(f.seen[0]!.url).toBe(c.url)
        expect(f.seen[0]!.init.method).toBe(c.method)
        expect(f.seen[0]!.init.redirect).toBe('manual')
      })

      it('200 is live', async () => {
        const f = fake(() => ({ status: 200, body: c.ok ?? '{}' }))
        const r = (await verifyFindings(one(c.type, c.value), { fetch: f.fetch }))[0]![0]!
        expect(r).toMatchObject({ status: 'live', provider: checkerFor(c.type)!.provider, host: new URL(c.url).host })
      })

      it('401 is not live', async () => {
        const f = fake(() => ({ status: 401, body: '{"error":"bad"}' }))
        const r = (await verifyFindings(one(c.type, c.value), { fetch: f.fetch }))[0]![0]!
        expect(r.status).toBe('not_live')
        expect(r.reason).not.toContain(c.value)
      })

      it(`403 is ${c.forbidden}`, async () => {
        const f = fake(() => ({ status: 403, body: '{"error":"forbidden"}' }))
        const r = (await verifyFindings(one(c.type, c.value), { fetch: f.fetch }))[0]![0]!
        expect(r.status).toBe(c.forbidden)
      })

      for (const status of [429, 500, 502, 503]) {
        it(`${status} is unknown, asked once`, async () => {
          const f = fake(() => ({ status }))
          const r = (await verifyFindings(one(c.type, c.value), { fetch: f.fetch }))[0]![0]!
          expect(r.status).toBe('unknown')
          expect(f.seen).toHaveLength(1)
        })
      }

      it('a redirect is unknown and is not followed', async () => {
        const f = fake(() => ({ status: 302 }))
        const r = (await verifyFindings(one(c.type, c.value), { fetch: f.fetch }))[0]![0]!
        expect(r.status).toBe('unknown')
        expect(f.seen).toHaveLength(1)
      })

      it('a network error is unknown', async () => {
        const fetch: FetchLike = async () => {
          throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
        }
        const r = (await verifyFindings(one(c.type, c.value), { fetch }))[0]![0]!
        expect(r).toMatchObject({ status: 'unknown' })
        expect(r.reason).toContain('ECONNREFUSED')
      })

      it('no answer within the timeout is unknown, and the request is aborted', async () => {
        let aborted = false
        const fetch: FetchLike = (_url, init) =>
          new Promise((_, reject) =>
            init.signal!.addEventListener('abort', () => {
              aborted = true
              reject(new DOMException('aborted', 'AbortError'))
            }),
          )
        const r = (await verifyFindings(one(c.type, c.value), { fetch, timeoutMs: 30 }))[0]![0]!
        expect(r.status).toBe('unknown')
        expect(r.reason).toMatch(/no answer/)
        expect(aborted).toBe(true)
      })
    })
  }

  it('a fetch that ignores the abort still times out', async () => {
    const fetch: FetchLike = () => new Promise(() => undefined)
    const t0 = Date.now()
    const r = (await verifyFindings(one(CASES[0]!.type, CASES[0]!.value), { fetch, timeoutMs: 40 }))[0]![0]!
    expect(r.status).toBe('unknown')
    expect(Date.now() - t0).toBeLessThan(2000)
  })

  it('Slack: 200 with ok:false and a revoked or invalid token is not live; another error is unknown', async () => {
    const slack = CASES.find((c) => c.type === 'slack_token')!
    for (const error of ['invalid_auth', 'token_revoked', 'token_expired', 'account_inactive', 'not_authed']) {
      const f = fake(() => ({ status: 200, body: JSON.stringify({ ok: false, error }) }))
      expect((await verifyFindings(one(slack.type, slack.value), { fetch: f.fetch }))[0]![0]!.status).toBe('not_live')
    }
    const f = fake(() => ({ status: 200, body: '{"ok":false,"error":"ratelimited"}' }))
    expect((await verifyFindings(one(slack.type, slack.value), { fetch: f.fetch }))[0]![0]!.status).toBe('unknown')
  })

  it('Linear: an authentication error in the body is not live, whatever the status', async () => {
    const linear = CASES.find((c) => c.type === 'linear_key')!
    const body = JSON.stringify({ errors: [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }] })
    for (const status of [200, 400]) {
      const f = fake(() => ({ status, body }))
      expect((await verifyFindings(one(linear.type, linear.value), { fetch: f.fetch }))[0]![0]!.status).toBe('not_live')
    }
    const f = fake(() => ({ status: 400, body: '{"errors":[{"message":"bad query"}]}' }))
    expect((await verifyFindings(one(linear.type, linear.value), { fetch: f.fetch }))[0]![0]!.status).toBe('unknown')
    expect(headerOf(f.seen[0]!.init, 'authorization')).toBe(linear.value) // a personal key goes without "Bearer"
  })

  it('xAI: a key the provider reports disabled or blocked is not live', async () => {
    const xai = CASES.find((c) => c.type === 'xai_key')!
    for (const flag of ['api_key_blocked', 'api_key_disabled', 'team_blocked']) {
      const f = fake(() => ({ status: 200, body: JSON.stringify({ [flag]: true }) }))
      expect((await verifyFindings(one(xai.type, xai.value), { fetch: f.fetch }))[0]![0]!.status).toBe('not_live')
    }
  })

  it('Vercel: 403 with invalidToken is not live', async () => {
    const vercel = CASES.find((c) => c.type === 'vercel_token')!
    const f = fake(() => ({ status: 403, body: '{"error":{"code":"forbidden","invalidToken":true}}' }))
    expect((await verifyFindings(one(vercel.type, vercel.value), { fetch: f.fetch }))[0]![0]!.status).toBe('not_live')
  })

  it('Telegram: 404 (a token it does not know) is not live', async () => {
    const f = fake(() => ({ status: 404, body: '{"ok":false}' }))
    expect((await verifyFindings(one('telegram_bot_token', TG), { fetch: f.fetch }))[0]![0]!.status).toBe('not_live')
  })

  it('SendGrid and Mailgun ask their EU host only when the main one rejects the key', async () => {
    for (const c of CASES.filter((x) => x.type === 'sendgrid_key' || x.type === 'mailgun_key')) {
      const both = fake(() => ({ status: 401 }))
      const r = (await verifyFindings(one(c.type, c.value), { fetch: both.fetch }))[0]![0]!
      expect(r.status).toBe('not_live')
      expect(both.seen.map((s) => new URL(s.url).host)).toEqual(checkerFor(c.type)!.hosts)
      expect(r.reason).toContain(' and ')
      const eu = fake((url) => ({ status: new URL(url).host.includes('.eu.') ? 200 : 401 }))
      expect((await verifyFindings(one(c.type, c.value), { fetch: eu.fetch }))[0]![0]!.status).toBe('live')
      const once = fake(() => ({ status: 500 }))
      await verifyFindings(one(c.type, c.value), { fetch: once.fetch })
      expect(once.seen).toHaveLength(1) // an error is not a rejection: no second host, no retry
    }
  })

  it('sends each credential the way its provider documents', async () => {
    const f = fake(() => ({ status: 200 }))
    const pick = async (type: string): Promise<Seen> => {
      const c = CASES.find((x) => x.type === type)!
      f.seen.length = 0
      await verifyFindings(one(type, c.value), { fetch: f.fetch })
      return f.seen[0]!
    }
    const v = (type: string): string => CASES.find((x) => x.type === type)!.value
    expect(headerOf((await pick('github_token')).init, 'authorization')).toBe(`Bearer ${v('github_token')}`)
    expect(headerOf((await pick('gitlab_pat')).init, 'private-token')).toBe(v('gitlab_pat'))
    const anthropic = (await pick('anthropic_key')).init
    expect(headerOf(anthropic, 'x-api-key')).toBe(v('anthropic_key'))
    expect(headerOf(anthropic, 'anthropic-version')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(headerOf((await pick('discord_bot_token')).init, 'authorization')).toBe(`Bot ${v('discord_bot_token')}`)
    expect(headerOf((await pick('brevo_key')).init, 'api-key')).toBe(v('brevo_key'))
    expect(headerOf((await pick('mailgun_key')).init, 'authorization')).toBe(`Basic ${Buffer.from(`api:${v('mailgun_key')}`).toString('base64')}`)
    expect(headerOf((await pick('notion_token')).init, 'notion-version')).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(headerOf((await pick('heroku_token')).init, 'accept')).toBe('application/vnd.heroku+json; version=3')
    expect(headerOf((await pick('github_token')).init, 'user-agent')).toBeTruthy()
  })
})

describe('what is not checked makes no request', () => {
  const skipped: Array<[string, string, string]> = [
    ['github_token', 'gh' + 'r_' + tok(36), 'GitHub refresh token'],
    ['stripe_live_key', 'pk' + '_live_' + tok(24), 'publishable'],
    ['anthropic_key', 'sk-' + 'ant-' + 'admin01-' + tok(40), 'only Anthropic API keys'],
    ['openai_key', 'sk-' + 'admin-' + tok(40), 'admin key'],
    ['slack_token', 'xa' + 'pp-' + '1-' + tok(30), 'only Slack bot and user tokens'],
    ['digitalocean_token', 'do' + 'r_v1_' + hex(64), 'refresh token'],
    ['doppler_service_token', 'dp' + '.scim.' + tok(43), 'only Doppler'],
    ['netlify_token', 'nf' + 'c_' + tok(36), 'only Netlify'],
    ['telegram_bot_token', '12345' + ':' + tok(35), 'exact shape'],
  ]
  for (const [type, value, why] of skipped) {
    it(`${type}: ${why}`, async () => {
      const f = fake(() => ({ status: 200 }))
      const r = (await verifyFindings(one(type, value), { fetch: f.fetch }))[0]![0]!
      expect(f.seen).toHaveLength(0)
      expect(r).toMatchObject({ status: 'unknown', host: null, provider: checkerFor(type)!.provider })
      expect(r.reason).toContain(why)
    })
  }

  it('a detector with no checker (a private key, a password) is unknown, with no request', async () => {
    const f = fake(() => ({ status: 200 }))
    const res = await verifyFindings([[{ type: 'private_key', match: '-----BEGIN PRIVATE KEY-----', start: 0, end: 27 }, { type: 'password_in_text', match: 'hunter22hunter', start: 40, end: 54 }]], { fetch: f.fetch })
    expect(f.seen).toHaveLength(0)
    expect(res[0]!.map((r) => r.status)).toEqual(['unknown', 'unknown'])
    expect(res[0]![0]!.reason).toBe('no check for this kind of secret')
  })

  it('a value with a space or a line break in it is never put in a header', async () => {
    const f = fake(() => ({ status: 200 }))
    const r = (await verifyFindings(one('npm_token', 'npm' + '_' + tok(10) + '\r\nX: y'), { fetch: f.fetch }))[0]![0]!
    expect(f.seen).toHaveLength(0)
    expect(r.status).toBe('unknown')
  })
})

describe('one provider never sees another provider\'s credential', () => {
  it('every request carries only credentials of the host it goes to, and the AWS secret is never sent', async () => {
    const f = fake((url) => ({ status: 401, body: url.includes('sts.') ? stsError('InvalidClientTokenId') : '{}' }))
    const groups: Candidate[][] = [CASES.map((c, i) => ({ type: c.type, match: c.value, start: i * 1000, end: i * 1000 + c.value.length })), ...awsText()]
    await verifyFindings(groups, { fetch: f.fetch, concurrency: 8 })
    expect(f.seen.length).toBeGreaterThanOrEqual(CASES.length + 1)
    for (const { url, init } of f.seen) {
      const host = new URL(url).host
      expect(url.startsWith('https://')).toBe(true)
      const headers = Object.values(init.headers as Record<string, string>)
      const decoded = headers.map((h) => (h.startsWith('Basic ') ? Buffer.from(h.slice(6), 'base64').toString('utf8') : h))
      const carried = [url, ...headers, ...decoded, String(init.body ?? '')].join('\n')
      for (const c of CASES) {
        if (carried.includes(c.value)) expect(checkerFor(c.type)!.hosts, `${c.type} sent to ${host}`).toContain(host)
      }
      expect(carried).not.toContain(AWS_SECRET)
      if (carried.includes(AWS_ID)) expect(host).toBe('sts.amazonaws.com')
    }
  })

  it('every probe of every checker is HTTPS to one of the checker\'s own hosts', () => {
    for (const c of CASES) {
      const checker = checkerFor(c.type)!
      const probes = checker.probes(c.value)
      if ('skip' in probes) throw new Error(`${c.type} skipped its own sample`)
      for (const p of probes) {
        const u = new URL(p.url)
        expect(u.protocol).toBe('https:')
        expect(checker.hosts).toContain(u.host)
      }
    }
    expect(AWS.hosts).toEqual(['sts.amazonaws.com'])
  })
})

describe('requests are few: de-duplicated, a few at a time', () => {
  it('the same value found many times is asked about once, and every finding gets the answer', async () => {
    const c = CASES[0]!
    const f = fake(() => ({ status: 200 }))
    const at = (start: number): Candidate => ({ type: c.type, match: c.value, start, end: start + c.value.length })
    const res = await verifyFindings([[at(0), at(100)], [at(5)], []], { fetch: f.fetch })
    expect(f.seen).toHaveLength(1)
    expect(res.map((row) => row.map((r) => r.status))).toEqual([['live', 'live'], ['live'], []])
  })

  it('a finding by name on the same characters as a vendor finding shares its answer, without a second request', async () => {
    const c = CASES[0]!
    const f = fake(() => ({ status: 401 }))
    const res = await verifyFindings([[{ type: 'env_secret', match: c.value, start: 4, end: 4 + c.value.length }, { type: c.type, match: c.value, start: 4, end: 4 + c.value.length }]], { fetch: f.fetch })
    expect(f.seen).toHaveLength(1)
    expect(res[0]!.map((r) => r.status)).toEqual(['not_live', 'not_live'])
  })

  for (const limit of [1, 3, 4]) {
    it(`never more than ${limit} in flight`, async () => {
      let now = 0
      let max = 0
      const fetch: FetchLike = async () => {
        now++
        max = Math.max(max, now)
        await new Promise((r) => setTimeout(r, 15))
        now--
        return new Response('{}', { status: 200 })
      }
      const values = Array.from({ length: 12 }, (_, i) => 'gh' + 'p_' + tok(36, i + 100))
      const res = await verifyFindings([values.map((v, i) => ({ type: 'github_token', match: v, start: i * 50, end: i * 50 + v.length }))], { fetch, concurrency: limit })
      expect(max).toBe(limit)
      expect(res[0]!.every((r) => r.status === 'live')).toBe(true)
    })
  }

  it('the default is 4 at a time', async () => {
    let now = 0
    let max = 0
    const fetch: FetchLike = async () => {
      max = Math.max(max, ++now)
      await new Promise((r) => setTimeout(r, 10))
      now--
      return new Response('{}', { status: 200 })
    }
    const values = Array.from({ length: 10 }, (_, i) => 'gh' + 'p_' + tok(36, i + 300))
    await verifyFindings([values.map((v, i) => ({ type: 'github_token', match: v, start: i * 50, end: i * 50 + v.length }))], { fetch })
    expect(max).toBe(4)
  })
})

describe('AWS: a key ID and its secret, signed into one STS GetCallerIdentity request', () => {
  const NOW = new Date('2026-12-08T10:00:00Z')

  it('pairs the key ID with the secret next to it and sends one signed POST to sts.amazonaws.com', async () => {
    const f = fake(() => ({ status: 200, body: STS_OK }))
    const res = await verifyFindings(awsText(), { fetch: f.fetch, now: () => NOW })
    expect(f.seen).toHaveLength(1)
    const { url, init } = f.seen[0]!
    expect(url).toBe('https://sts.amazonaws.com/')
    expect(init.method).toBe('POST')
    expect(init.body).toBe('Action=GetCallerIdentity&Version=2011-06-15')
    expect(headerOf(init, 'x-amz-date')).toBe('20261208T100000Z')
    const expected = signV4({
      method: 'POST',
      path: '/',
      headers: { 'content-type': 'application/x-www-form-urlencoded; charset=utf-8', host: 'sts.amazonaws.com', 'x-amz-date': '20261208T100000Z' },
      body: 'Action=GetCallerIdentity&Version=2011-06-15',
      accessKeyId: AWS_ID,
      secretAccessKey: AWS_SECRET,
      region: 'us-east-1',
      service: 'sts',
      amzDate: '20261208T100000Z',
    })
    expect(headerOf(init, 'authorization')).toBe(expected.authorization)
    expect(headerOf(init, 'authorization')).toMatch(new RegExp(`^AWS4-HMAC-SHA256 Credential=${AWS_ID}/20261208/us-east-1/sts/aws4_request, SignedHeaders=content-type;host;x-amz-date, Signature=[0-9a-f]{64}$`))
    expect(res[0]!.map((r) => r.status)).toEqual(['live', 'live'])
  })

  it('InvalidClientTokenId is not live; a secret that is not the key\'s is unknown; a clock error is unknown', async () => {
    const answers: Array<[number, string, string]> = [
      [403, stsError('InvalidClientTokenId', 'The security token included in the request is invalid.'), 'not_live'],
      [403, stsError('SignatureDoesNotMatch', 'The request signature we calculated does not match the signature you provided.'), 'unknown'],
      [403, stsError('SignatureDoesNotMatch', 'Signature expired: 20261208T100000Z is now earlier than 20261208T101000Z'), 'unknown'],
      [403, stsError('AccessDenied'), 'unknown'],
      [401, '', 'not_live'],
      [429, '', 'unknown'],
      [500, '', 'unknown'],
    ]
    for (const [status, body, want] of answers) {
      const f = fake(() => ({ status, body }))
      const res = await verifyFindings(awsText(), { fetch: f.fetch, now: () => NOW })
      expect(res[0]!.map((r) => r.status), body).toEqual([want, want])
    }
    const clock = fake(() => ({ status: 403, body: stsError('SignatureDoesNotMatch', 'Signature expired: 20261208T100000Z is now earlier than x') }))
    expect((await verifyFindings(awsText(), { fetch: clock.fetch, now: () => NOW }))[0]![0]!.reason).toMatch(/clock/)
  })

  it('makes no request for a key ID without a secret, a temporary key, or a secret without an AKIA key ID', async () => {
    const f = fake(() => ({ status: 200, body: STS_OK }))
    const temp = 'ASIA' + 'J4ZEXAMPLE7QABCD'
    const res = await verifyFindings(
      [
        [{ type: 'aws_access_key_id', match: AWS_ID, start: 0, end: 20 }],
        [
          { type: 'aws_access_key_id', match: temp, start: 0, end: 20 },
          { type: 'aws_secret_access_key', match: AWS_SECRET, start: 21, end: 61 },
        ],
      ],
      { fetch: f.fetch, now: () => NOW },
    )
    expect(f.seen).toHaveLength(0)
    expect(res[0]![0]!.reason).toMatch(/no AWS secret access key/)
    expect(res[1]![0]!.reason).toMatch(/temporary/)
    expect(res[1]![1]!.reason).toMatch(/no AWS access key ID/)
  })

  it(`does not pair a secret more than ${AWS_PAIR_DISTANCE} characters away`, async () => {
    const f = fake(() => ({ status: 200, body: STS_OK }))
    await verifyFindings(awsText(' '.repeat(AWS_PAIR_DISTANCE + 5)), { fetch: f.fetch, now: () => NOW })
    expect(f.seen).toHaveLength(0)
  })

  it('two profiles: each key ID is signed with its own nearest secret', async () => {
    const id2 = 'AKIA' + 'Z7XQ3EXAMPLE2DEF'
    const secret2 = 'Ab3dEf01'.repeat(5)
    const text = `[a]\nid=${AWS_ID}\nkey=${AWS_SECRET}\n\n[b]\nid=${id2}\nkey=${secret2}\n`
    const at = (s: string): number => text.indexOf(s)
    const f = fake(() => ({ status: 200, body: STS_OK }))
    await verifyFindings(
      [
        [
          { type: 'aws_access_key_id', match: AWS_ID, start: at(AWS_ID), end: at(AWS_ID) + 20 },
          { type: 'aws_secret_access_key', match: AWS_SECRET, start: at(AWS_SECRET), end: at(AWS_SECRET) + 40 },
          { type: 'aws_access_key_id', match: id2, start: at(id2), end: at(id2) + 20 },
          { type: 'aws_secret_access_key', match: secret2, start: at(secret2), end: at(secret2) + 40 },
        ],
      ],
      { fetch: f.fetch, now: () => NOW },
    )
    expect(f.seen).toHaveLength(2)
    const sign = (id: string, secret: string): string => stsProbe(id, secret, NOW).headers['authorization']!
    expect(f.seen.map((s) => headerOf(s.init, 'authorization')).sort()).toEqual([sign(AWS_ID, AWS_SECRET), sign(id2, secret2)].sort())
  })
})

describe('AWS Signature Version 4 matches the published test vectors', () => {
  // From the AWS SigV4 test suite (aws-c-auth, tests/aws-signing-test-suite/v4) and the
  // "deriving the signing key" example in the AWS documentation.
  const base = {
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    service: 'service',
    amzDate: '20150830T123600Z',
  }

  it('get-vanilla', () => {
    const s = signV4({ ...base, method: 'GET', path: '/', headers: { host: 'example.amazonaws.com', 'x-amz-date': '20150830T123600Z' }, body: '' })
    expect(s.canonicalRequest).toBe('GET\n/\n\nhost:example.amazonaws.com\nx-amz-date:20150830T123600Z\n\nhost;x-amz-date\ne3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(s.stringToSign).toBe('AWS4-HMAC-SHA256\n20150830T123600Z\n20150830/us-east-1/service/aws4_request\nbb579772317eb040ac9ed261061d46c1f17a8133879d6129b6e1c25292927e63')
    expect(s.signature).toBe('5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31')
    expect(s.authorization).toBe('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31')
  })

  it('get-vanilla-query-order-key-case', () => {
    const s = signV4({ ...base, method: 'GET', path: '/', query: 'Param2=value2&Param1=value1', headers: { host: 'example.amazonaws.com', 'x-amz-date': '20150830T123600Z' }, body: '' })
    expect(s.stringToSign.split('\n')[3]).toBe('816cd5b414d056048ba4f7c5386d6e0533120fb1fcfa93762cf0fc39e2cf19e0')
    expect(s.signature).toBe('b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500')
  })

  it('post-x-www-form-urlencoded', () => {
    const body = 'Param1=value1'
    const s = signV4({
      ...base,
      method: 'POST',
      path: '/',
      headers: {
        'Content-Length': '13',
        'Content-Type': 'application/x-www-form-urlencoded',
        Host: 'example.amazonaws.com',
        'X-Amz-Content-Sha256': createHash('sha256').update(body).digest('hex'),
        'X-Amz-Date': '20150830T123600Z',
      },
      body,
    })
    expect(s.stringToSign.split('\n')[3]).toBe('b1edd1d03544c25390e32085d55b57acc9a3961bb59415ff86c45c3d89d16cfb')
    expect(s.signature).toBe('d3875051da38690788ef43de4db0d8f280229d82040bfac253562e56c3f20e0b')
  })

  it('derives the documented signing key', () => {
    expect(signingKey('wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY', '20120215', 'us-east-1', 'iam').toString('hex')).toBe('f4780e2d9f65fa895f9c67b32ce1baf0b0d8a43505a000a1a9e090d414db404d')
  })

  it('formats the request time as AWS wants it', () => {
    expect(amzDate(new Date('2015-08-30T12:36:00.000Z'))).toBe('20150830T123600Z')
  })
})

describe('stsError', () => {
  it('reads the code and message from STS in XML and in JSON', () => {
    const xml = '<ErrorResponse><Error><Type>Sender</Type><Code>InvalidClientTokenId</Code><Message>The security token included in the request is invalid.</Message></Error></ErrorResponse>'
    expect(readStsError(xml)).toEqual({ code: 'InvalidClientTokenId', message: 'The security token included in the request is invalid.' })
    const json = JSON.stringify({ Error: { Code: 'SignatureDoesNotMatch', Message: 'Signature expired', Type: 'Sender' }, RequestId: 'x' })
    expect(readStsError(json)).toEqual({ code: 'SignatureDoesNotMatch', message: 'Signature expired' })
    expect(readStsError(JSON.stringify({ __type: 'com.amazon.coral.service#InvalidClientTokenId', message: 'bad' }))).toEqual({ code: 'InvalidClientTokenId', message: 'bad' })
    expect(readStsError('<html>')).toEqual({ code: '', message: '' })
  })
})
