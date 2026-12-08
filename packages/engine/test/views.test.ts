import { describe, it, expect } from 'vitest'
import { detect, mergeReadings } from '../src/detect.js'
import { redact } from '../src/redact.js'
import type { Finding } from '../src/types.js'
import { compose, decodedRuns, DECODE_BUDGET, normalized, rejoined } from '../src/views.js'

// Secrets pasted in a form the detectors do not read: with invisible characters, look-alike
// characters, split or wrapped, or encoded. Each is found on the original text, at the span the
// user would select to remove it.

const b64 = (s: string) => Buffer.from(s, 'latin1').toString('base64')
const BODY = 'Ab3dE5fG7h'.repeat(5) // 50 characters, mixed case and digits
const TOKEN = `sk-proj-${BODY}`
const LONG = `sk-proj-${'Ab3dE5fG7h'.repeat(12)}` // as long as OpenAI's project keys are
const found = (text: string, type: string) => detect(text).filter((f) => f.type === type)

describe('normalized reading', () => {
  it('finds a token with a zero-width space inside, whole, on the original text', () => {
    const text = `key: sk-proj-${BODY.slice(0, 20)}​${BODY.slice(20)} ok`
    const f = found(text, 'openai_key')
    expect(f).toHaveLength(1)
    expect(f[0]!.match).toBe(`sk-proj-${BODY.slice(0, 20)}​${BODY.slice(20)}`)
    expect(text.slice(f[0]!.start, f[0]!.end)).toBe(f[0]!.match)
  })

  it('finds a token with a soft hyphen, a word joiner and a byte-order mark', () => {
    for (const ch of ['­', '⁠', '﻿', '‌', '‍']) {
      const text = `sk-proj-${BODY.slice(0, 10)}${ch}${BODY.slice(10)}`
      expect(found(text, 'openai_key').map((f) => f.match), JSON.stringify(ch)).toEqual([text])
    }
  })

  it('reads full-width characters as ASCII', () => {
    const wide = [...TOKEN].map((c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)).join('')
    const f = found(`token ${wide}`, 'openai_key')
    expect(f.map((x) => x.match)).toEqual([wide])
  })

  it('reads a no-break space and curly quotes as a space and straight quotes', () => {
    expect(found('password: Tr5x9abQ2', 'secret_assignment').map((f) => f.match)).toEqual(['Tr5x9abQ2'])
    expect(found('“api_key”: “Zk3pQ9wLx7Rt2Vb8”', 'secret_assignment').map((f) => f.match)).toEqual([
      'Zk3pQ9wLx7Rt2Vb8',
    ])
  })

  it('reads curly single quotes as straight ones', () => {
    expect(found('\u2018password\u2019: \u2018Tr5x9abQ2\u2019', 'secret_assignment').map((f) => f.match)).toEqual(['Tr5x9abQ2'])
  })

  it('is not built for text without those characters', () => {
    expect(normalized('plain ascii text with a key: Tr5x9abQ2')).toBeNull()
    // a no-break space far from any word that names a secret, after one that is
    expect(normalized(`token ${'y'.repeat(300)} a\u00a0b`)).toBeNull()
    expect(normalized(`token ${'y'.repeat(300)} a\u00a0b password\u00a0x`)!.local).toEqual([308, 319])
  })
})

describe('rejoined reading', () => {
  it('joins a token split by a space after its prefix', () => {
    const text = `my key is sk- proj-${BODY}`
    expect(found(text, 'openai_key').map((f) => f.match)).toEqual([`sk- proj-${BODY}`])
    expect(found(`ghp_ ${'aB3'.repeat(12)}`, 'github_token').map((f) => f.match)).toEqual([`ghp_ ${'aB3'.repeat(12)}`])
  })

  it('joins a token broken onto the next line right after its prefix', () => {
    const text = `token: ghp_\n${'aB3'.repeat(12)}`
    expect(found(text, 'github_token').map((f) => f.match)).toEqual([`ghp_\n${'aB3'.repeat(12)}`])
  })

  it('joins a token wrapped at a terminal width', () => {
    const lead = 'export OPENAI_API_KEY="'
    const first = LONG.slice(0, 80 - lead.length)
    const text = `${lead}${first}\n${LONG.slice(first.length)}"\nnext line`
    const f = found(text, 'openai_key')
    expect(f.map((x) => x.match)).toEqual([`${first}\n${LONG.slice(first.length)}`])
  })

  it('joins a token continued with a backslash at the end of the line', () => {
    const text = `curl -H "Authorization: Bearer sk-proj-${BODY.slice(0, 20)}\\\n    ${BODY.slice(20)}" https://api.acme.io`
    const f = found(text, 'openai_key')
    expect(f.map((x) => x.match)).toEqual([`sk-proj-${BODY.slice(0, 20)}\\\n    ${BODY.slice(20)}`])
  })

  it('does not join a short line to the next, or two tokens on two lines', () => {
    expect(rejoined(`key: sk-proj-${BODY.slice(0, 24)}\nAb3dE5fG7h12`)).toBeNull()
    const two = `${TOKEN}${'x'.repeat(30)}\n${TOKEN}`
    expect(found(two, 'openai_key')).toHaveLength(2)
  })

  it('does not join what does not look like the rest of a token', () => {
    const long = `${'a'.repeat(60)} sk-proj-${BODY}`
    expect(rejoined(`${long}\nthe`)).toBeNull() // too short
    expect(rejoined(`${long}\nnextline`)).toBeNull() // a word: no digit, one case
    expect(rejoined(`${long}\nDONE`)).toBeNull() // capitals only: a word too
    expect(rejoined(`${long}\nStep2: see the docs`)).toBeNull() // a word that the line goes on from
    expect(rejoined(`${long}\\ next`)).toBeNull() // a backslash, then no line break
    expect(rejoined('sk- ')).toBeNull() // a prefix and nothing after it
    expect(rejoined('sk-abc def')).toBeNull() // a space after a word, not a prefix
  })

  it('does not join a line that starts with a capitalized word to a token that ends a long line', () => {
    // A log pasted after a request: the token ends its line, the stack trace starts the next one.
    const text = `Authorization: Bearer ${'eyJ'}hbGciOiJIUzI1NiJ9.${'eyJ'}zdWIiOiIxMjM0NTY3ODkwIn0.${BODY}\nTraceback (most recent call last):\n`
    expect(rejoined(text)).toBeNull()
    for (const f of detect(text)) expect(text.slice(f.start, f.end)).not.toContain('\n')
    // a capital inside the piece still reads as more of a token
    expect(rejoined(`${'a'.repeat(60)} sk-proj-${BODY}\nabcDefgh\n`)).not.toBeNull()
  })

  it('does not join a short word that the next line goes on after, as a command starts', () => {
    const long = `export DEPLOY_HOOK=${'whsec' + '_'}${BODY}`
    expect(rejoined(`${long}\nbase64 -d > key.pem <<'EOF'\n`)).toBeNull()
    expect(rejoined(`${long}\nutf8 text\n`)).toBeNull()
    // the same word alone on its line, or a longer piece with words after it, is joined
    expect(rejoined(`${long}\nab3d5f\n`)).not.toBeNull()
    expect(rejoined(`${long}\nab3d5f",\n`)).not.toBeNull() // the end of a quoted value
    expect(rejoined(`${long}\nab3d5f `)).not.toBeNull() // spaces, then the end of the text
    const lead = 'export OPENAI_API_KEY='
    const first = LONG.slice(0, 80 - lead.length)
    const text = `${lead}${first}\n${LONG.slice(first.length)} && npm start\n`
    expect(found(text, 'openai_key').map((f) => f.match)).toEqual([`${first}\n${LONG.slice(first.length)}`])
  })

  it('joins a Stripe publishable key wrapped at a terminal width', () => {
    const key = `${'pk' + '_live_'}${'Ab3dE5fG7h'.repeat(10)}`
    const lead = 'STRIPE_PUBLISHABLE_KEY='
    const first = key.slice(0, 80 - lead.length)
    const text = `${lead}${first}\n${key.slice(first.length)}\n`
    expect(found(text, 'stripe_live_key').map((f) => f.match)).toEqual([`${first}\n${key.slice(first.length)}`])
  })

  it('does not join the next assignment in a .env file to a key that ends its line', () => {
    // Keys shorter than real ones look cut off, and each line is long enough to look wrapped.
    const lines = [
      `OPENAI_API_KEY=sk-proj-${BODY}`,
      `STRIPE_SECRET_KEY=${'sk_' + 'live_'}51${BODY.slice(0, 60)}`,
      `SLACK_BOT_TOKEN=${'xox' + 'b-'}2187364519-4810293847561-${BODY.slice(0, 24)}`,
      `HF_TOKEN=${'hf' + '_'}${BODY.slice(0, 34)}`,
      `PADDED=${'a'.repeat(70)}`,
      `NEXT=${BODY.slice(0, 20)}==`,
    ]
    const text = lines.join('\n') + '\n'
    expect(rejoined(text)).toBeNull()
    for (const f of detect(text)) expect(text.slice(f.start, f.end)).not.toContain('\n')
    expect(redact(text, detect(text)).split('\n').map((l) => l.split('=')[0])).toEqual([...lines.map((l) => l.split('=')[0]), ''])
  })

  it('still joins a wrapped base64 piece that ends in padding', () => {
    const lead = 'export OPENAI_API_KEY="'
    const first = LONG.slice(0, 80 - lead.length)
    const text = `${lead}${first}\n${LONG.slice(first.length)}=="\n`
    expect(rejoined(text)).not.toBeNull()
  })

  it('joins across a Windows line end', () => {
    const lead = 'export OPENAI_API_KEY='
    const first = LONG.slice(0, 80 - lead.length)
    const text = `${lead}${first}\r\n${LONG.slice(first.length)}\r\n`
    expect(found(text, 'openai_key').map((f) => f.match)).toEqual([`${first}\r\n${LONG.slice(first.length)}`])
  })

  it('reads invisible characters and splits together', () => {
    const text = `sk-​ proj-${BODY}`
    expect(found(text, 'openai_key').map((f) => f.match)).toEqual([text])
  })
})

describe('decoded reading', () => {
  it('finds a token inside base64, reported on the whole run', () => {
    const blob = b64(`OPENAI_API_KEY=${TOKEN}\n`)
    const text = `data: ${blob}`
    const f = found(text, 'openai_key')
    expect(f).toHaveLength(1)
    expect(f[0]!.match).toBe(blob)
    expect(f[0]!.label).toBe('OpenAI API key (base64-encoded)')
  })

  it('finds a private key inside base64 (a Kubernetes secret, a CI variable)', () => {
    const pem = `-----BEGIN RSA PRIVATE KEY-----\n${'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEXmXo1pPpBnDnOJ3Q3G7oK8wJ1Xz9a\n'.repeat(4)}-----END RSA PRIVATE KEY-----\n`
    const blob = b64(pem)
    const f = found(`tls.key: ${blob}`, 'private_key')
    expect(f.map((x) => x.match)).toEqual([blob])
  })

  it('finds a connection string inside URL encoding, on its exact span', () => {
    const encoded = 'postgres%3A%2F%2Fadmin%3ATr5x9abQ2%40db.acme.internal%3A5432%2Fapp'
    const text = `?redirect=${encoded}&x=1`
    const f = found(text, 'db_connection_string')
    expect(f).toHaveLength(1)
    expect(text.slice(f[0]!.start, f[0]!.end)).toBe(f[0]!.match)
    expect(f[0]!.match.startsWith('postgres%3A%2F%2F')).toBe(true)
    expect(f[0]!.label).toMatch(/\(URL-encoded\)$/)
  })

  it('reads only ASCII escapes, and leaves a run with none alone or too short', () => {
    expect(decodedRuns('caf%C3%A9%C3%A9%C3%A9 x')).toEqual([])
    expect(decodedRuns('a%41b c')).toEqual([])
    const [run] = decodedRuns('a%41bcdefgh')
    expect(run!.text).toBe('aAbcdefgh')
  })

  it('skips base64 that is bytes, too short, too long or all one case', () => {
    expect(decodedRuns('Zk3pQ9wLx7Rt2Vb8Nc4MaBcD')).toEqual([]) // bytes
    expect(decodedRuns(b64('short'))).toEqual([]) // under 16 characters
    expect(decodedRuns(b64('x'.repeat(7000)))).toEqual([]) // over 8192 characters
    expect(decodedRuns('ABCDEFGHIJKLMNOPQRSTUVWX')).toEqual([]) // one case: an identifier
    expect(decodedRuns('Zk3pQ9wLx7Rt2Vb8N')).toEqual([]) // a length base64 cannot have
    expect(decodedRuns(b64('only 7!'))).toEqual([]) // decodes to under 8 characters
  })

  it('stops decoding at its budget', () => {
    const blob = b64(`${'Hello World '.repeat(500)}`) // about 6,000 decoded characters
    const text = `${blob} `.repeat(Math.ceil((2 * DECODE_BUDGET) / 6000))
    const runs = decodedRuns(text)
    const total = runs.reduce((n, r) => n + r.text.length, 0)
    expect(total).toBeLessThanOrEqual(DECODE_BUDGET)
    expect(runs.length).toBeLessThan(Math.ceil((2 * DECODE_BUDGET) / 6000))
    const url = `${'%41'.repeat(DECODE_BUDGET + 10)}`
    expect(decodedRuns(url)).toEqual([])
  })

  it('finds what is encoded in text that also needed normalizing', () => {
    const blob = b64(`OPENAI_API_KEY=${TOKEN}\n`)
    const text = `caf\u00e9\u00a0\u200bdata: ${blob}`
    const f = found(text, 'openai_key')
    expect(f.map((x) => x.match)).toEqual([blob])
  })

  it('finds what is in the second of several encoded runs, on that run', () => {
    const first = b64('just some text, nothing secret in it')
    const second = b64(`OPENAI_API_KEY=${TOKEN}\n`)
    const text = `a: ${first}\nb: ${second}\nc: ${first}`
    const f = found(text, 'openai_key')
    expect(f.map((x) => text.slice(x.start, x.end))).toEqual([second])
  })

  it('does not join two decoded runs into one finding', () => {
    const lines = 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEXmXo1pPpBnDnOJ3Q3G7oK8wJ1Xz9a\n'.repeat(3)
    const head = b64(`-----BEGIN RSA PRIVATE KEY-----\n${lines}`)
    const tail = b64(`${lines}-----END RSA PRIVATE KEY-----\n`)
    // BEGIN in one run, END in the other: two blobs are two values, not one key
    expect(detect(`${head}\n${tail}`).filter((f) => f.type === 'private_key')).toEqual([])
  })

  it('decodes base64 wrapped at 76 or 64 columns as one run, so a key in it is found whole', () => {
    const pem = `-----BEGIN RSA PRIVATE KEY-----\n${'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEXmXo1pPpBnDnOJ3Q3G7oK8wJ1Xz9a\n'.repeat(6)}-----END RSA PRIVATE KEY-----\n`
    const wrap = (s: string, n: number) => s.match(new RegExp(`.{1,${n}}`, 'g'))!.join('\n')
    // `base64` output in a heredoc, and the same at 64 columns indented in a YAML block
    for (const [block, text] of [
      [wrap(b64(pem), 76), (b: string) => `base64 -d > id_rsa <<'EOF'\n${b}\nEOF\n`],
      [wrap(b64(pem), 64).replace(/\n/g, '\n    '), (b: string) => `key: |\n    ${b}\nnext: 1\n`],
    ] as const) {
      const f = found(text(block), 'private_key')
      expect(f.map((x) => x.match)).toEqual([block])
    }
  })

  it('ends wrapped base64 at a longer line, a padded one, or one whose length base64 cannot have', () => {
    const line = b64('a full line of text'.padEnd(57, '.'))
    expect(line).toHaveLength(76)
    const runs = (text: string) => decodedRuns(text).map((r) => r.span(0, 1))
    // two full lines and a short last one: one run; then `EOF` is left out
    expect(runs(`${line}\n${line}\n${b64('end')}\nEOF`)).toEqual([[0, 158]])
    expect(runs(`${line}\n${b64('end')}`)).toEqual([[0, 81]]) // the short line right after the first
    // lines under 60 characters are not read as wrapped
    const short = b64('a shorter line of text'.padEnd(42, '.'))
    expect(short).toHaveLength(56)
    expect(runs(`${short}\n${short}`)).toEqual([
      [0, 56],
      [57, 113],
    ])
    // a padded line ends it, and so does a line longer than the first
    expect(runs(`${b64('a padded line of text'.padEnd(56, '.'))}\n${line}`)).toEqual([
      [0, 76],
      [77, 153],
    ])
    expect(runs(`${line}\n${b64('a longer line of text'.padEnd(60, '.'))}`)).toHaveLength(2)
    // a word of four letters after a full last line is read once with it, then left out
    expect(runs(`${line}\n${line}\ndone`)).toEqual([[0, 153]])
    // wrapped bytes are read line by line, as before, and each line once
    const bytes = 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEXmXo1pPpBnDnOJ3Q3G7oK8wJ1Xz9a'
    expect(decodedRuns(`${bytes}\n${bytes}\n${bytes}`)).toEqual([])
  })

  it('leaves out a run with more padding than base64 has', () => {
    expect(decodedRuns(`${b64('hello world, twelve')}=`)).toEqual([])
    expect(decodedRuns(`${b64('hello world, twelve!')}===`)).toEqual([])
  })

  it('does not decode inside what it decoded', () => {
    const inner = b64(`OPENAI_API_KEY=${TOKEN}\n`)
    expect(found(b64(`blob: ${inner}`), 'openai_key')).toEqual([])
  })
})

describe('findings from other readings and the plain reading', () => {
  it('leaves text that needs no other reading as it was', () => {
    const text = `OPENAI_API_KEY=${TOKEN}\npassword: Tr5x9abQ2`
    expect(normalized(text)).toBeNull()
    expect(rejoined(text)).toBeNull()
    expect(decodedRuns(text)).toEqual([])
  })

  it('does not report twice what the plain reading found', () => {
    const text = ` ${TOKEN} `
    expect(found(text, 'openai_key')).toHaveLength(1)
  })

  it('keeps the plain finding when another reading finds less of it', () => {
    // the plain reading takes the curly quotes into the value; the normalized one does not
    const text = 'password: “Tr5x9abQ2”'
    expect(found(text, 'secret_assignment').map((f) => f.match)).toEqual(['“Tr5x9abQ2”'])
  })

  it('merges by type and span', () => {
    const f = (type: string, start: number, end: number): Finding => ({
      id: `${type}:${start}:${end}`, type, label: type, severity: 'critical', start, end, match: '', rationale: '',
    })
    const plain = [f('a', 0, 10)]
    expect(mergeReadings(plain, [])).toBe(plain)
    const ids = (read: Finding[]) => mergeReadings([f('a', 0, 10)], read).map((x) => x.id).sort()
    expect(ids([f('a', 0, 10)])).toEqual(['a:0:10']) // the same finding
    expect(ids([f('b', 2, 5)])).toEqual(['a:0:10']) // inside a plain finding
    expect(ids([f('a', 5, 15)])).toEqual(['a:0:10']) // partly over one of its type
    expect(ids([f('a', 0, 20)])).toEqual(['a:0:20']) // covers one of its type: replaces it
    expect(ids([f('c', 8, 25)])).toEqual(['a:0:10', 'c:8:25']) // partly over another type
    expect(ids([f('a', 30, 40)])).toEqual(['a:0:10', 'a:30:40']) // elsewhere
  })

  it('applies the allowlist to what was decoded', () => {
    const blob = b64(`OPENAI_API_KEY=${TOKEN}\n`)
    expect(detect(blob, { allowlist: { values: [TOKEN] } }).filter((f) => f.type === 'openai_key')).toEqual([])
    expect(detect(blob, { allowlist: { values: [blob] } }).filter((f) => f.type === 'openai_key')).toEqual([])
  })

  it('applies the allowlist to the original text of a finding from another reading', () => {
    const text = `sk-proj-${BODY.slice(0, 10)}\u200b${BODY.slice(10)}`
    expect(detect(text, { allowlist: { values: [text] } }).filter((f) => f.type === 'openai_key')).toEqual([])
  })

  it('rescans near a space or a quote only close to it, also through a join', () => {
    const text = `password:\u00a0Tr5x9abQ2 and sk- proj-${BODY}`
    const types = detect(text).map((f) => [f.type, f.match])
    expect(types).toEqual([
      ['secret_assignment', 'Tr5x9abQ2'],
      ['openai_key', `sk- proj-${BODY}`],
    ])
  })

  it('reports what is near a change only, whole, and not cut at the edge of what was rescanned', () => {
    // a token far from the only change is the plain reading's, before or after it
    const far = 'y'.repeat(1000)
    expect(found(`${TOKEN} ${far}\u200b end`, 'openai_key').map((f) => f.match)).toEqual([TOKEN])
    expect(found(`a\u200b ${far} ${TOKEN}`, 'openai_key').map((f) => f.match)).toEqual([TOKEN])
    // a key too long for the rescanned span around its change is reported by the plain reading only
    const line = 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEXmXo1pPpBnDnOJ3Q3G7oK8wJ1Xz9a\n'
    const pem = `-----BEGIN RSA PRIVATE KEY-----\n\u200b${line.repeat(80)}`
    expect(found(pem, 'private_key_partial').map((f) => f.start)).toEqual([0])
    // a token that starts where the rescanned span starts, 4096 characters before the change
    const text = `${'z '.repeat(50)}${TOKEN} ${'y'.repeat(4096 - TOKEN.length - 1)}\u200b tail`
    expect(found(text, 'openai_key').map((f) => f.start)).toEqual([100])
  })

  it('maps changes through a join that removed them, and past several joins', () => {
    const text = `sk- proj-${BODY} and sk- proj-${BODY}\u200b and sk-\u200b proj-${BODY}`
    expect(found(text, 'openai_key').map((f) => f.match)).toEqual([
      `sk- proj-${BODY}`,
      `sk- proj-${BODY}`,
      `sk-\u200b proj-${BODY}`,
    ])
  })

  it('maps through two readings at once', () => {
    const norm = normalized('a​b sk- proj-x')!
    const joined = rejoined(norm.text)!
    const both = compose(joined, norm)
    expect(both.text).toBe('ab sk-proj-x')
    expect(both.span(3, 12)).toEqual([4, 14])
  })
})
