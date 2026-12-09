import { describe, it, expect, afterEach, vi } from 'vitest'
import { createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { once } from 'node:events'
import { setTimeout as sleep } from 'node:timers/promises'
import { createProxyServer } from '../src/proxy.js'
import { FORMATS, anthropic, chat, responses, gemini, geminiArray, hasTools, every, inTurn, parseSse, type Format, type Slot } from './stream-formats.js'

// --reversible end to end, while the reply streams. A client talks to the proxy and the proxy to
// a fake upstream that answers in one of the four stream formats with the text it was sent
// (secrets already replaced by placeholders), written a few bytes at a time so that characters
// and events are cut between network chunks. The client must get the real values back, while
// the stream is still running, in a stream that stays well formed (the readers in
// stream-formats.ts check that).

const AWS = 'AKIAIOSFODNN7EXAMPLE'
const GH = 'gh' + 'p_' + 'aB3dE6gH9jK2mN5pQ8rS1tV4wX7yZ0cF3hL6'
const PEM = ['-----BEGIN RSA PRIVATE KEY-----', 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX', '-----END RSA PRIVATE KEY-----'].join('\n')
const DB_URL = 'postgres://admin:pa"ss\\word@db.example.com:5432/app'
// A value of the operator's own (--rules): a quote, a backslash, a line break, a tab, a control
// character, non-ASCII, an emoji, U+2028, and text that looks like a placeholder.
const ODD = 'q"uote\\back\nline\ttab\u0001ctl é€😀\u2028sep ⟨cx:2⟩ end'

/** A part of each value that must never reach the upstream. */
const TRACES = [AWS, GH, 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX', 'pa"ss\\word', 'q"uote']

// Five values, so five placeholders; the rest only looks like placeholders and stays as it is,
// and the text ends on the start of one, which the proxy keeps back until the text ends.
const TEXT =
  `Deploy with ${AWS} and ${GH}.\nThe key:\n${PEM}\nThe database ${DB_URL}, and ${ODD}. ` +
  'Not ours: ⟨cx:99⟩, ⟨cx:1x⟩, ⟨cx:10⟩, ⟨c, ⟨cx: and a lone ⟨. Café, 日本語, 😀. It ends on ⟨cx:1'

const open: Server[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(
    open.splice(0).map(
      (s) =>
        new Promise<void>((r) => {
          s.close(() => r())
          s.closeAllConnections()
        }),
    ),
  )
})

const listen = (s: Server): Promise<number> =>
  new Promise((r) => {
    open.push(s)
    s.listen(0, '127.0.0.1', () => r((s.address() as AddressInfo).port))
  })

async function proxyTo(upstreamPort: number): Promise<number> {
  return listen(
    createProxyServer({
      port: 0,
      mode: 'redact',
      reversible: true,
      signature: false,
      upstream: `http://127.0.0.1:${upstreamPort}`,
      custom: { values: [ODD], patterns: [] },
    }),
  )
}

const post = (port: number, f: Format, text: string, init: RequestInit = {}): Promise<Response> =>
  fetch(`http://127.0.0.1:${port}${f.path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(f.request(text)), ...init })

const contentType = (f: Format): string => (f.framing === 'sse' ? 'text/event-stream' : 'application/json')

type Answer = (f: Format, text: string, res: ServerResponse, req: IncomingMessage) => Promise<void>

/**
 * A fake upstream for every format (told apart by the request path). `seen` collects the user's
 * text as it arrived; `answer` writes the reply after the status line.
 */
function fake(seen: string[], answer: Answer): Server {
  return createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const c of req) chunks.push(c as Buffer)
    const f = FORMATS.find((x) => x.path === req.url)!
    const text = f.said(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
    seen.push(text)
    res.writeHead(200, { 'content-type': contentType(f) })
    await answer(f, text, res, req)
    if (!res.destroyed) res.end()
  })
}

const SIZES = [1, 2, 3, 5, 7, 11, 4]

/** Write bytes `from` to `to` of a stream a few at a time, a turn of the event loop apart, so characters and events are cut. */
async function trickle(res: ServerResponse, stream: Buffer, from = 0, to = stream.length, sizes = SIZES, pause = (): Promise<void> => new Promise((r) => setImmediate(r))): Promise<void> {
  for (let i = from, k = 0; i < to && !res.destroyed; k++) {
    const n = Math.min(to - i, sizes[k % sizes.length]!)
    res.write(stream.subarray(i, i + n))
    i += n
    await pause()
  }
}

/** The order in which slots stream when they take turns, one delta each. */
const takeTurns = (slots: Slot[]): number[] =>
  slots
    .flatMap((s, i) => s.deltas.map((_, k) => [k * slots.length + i, i] as const))
    .sort((a, b) => a[0] - b[0])
    .map(([, i]) => i)

/**
 * The fake model's reply to `text`: the text, and where the format streams tool calls, two calls
 * that write it to files, as JSON text. They take turns where the format lets them (Responses
 * sends one item after another); Gemini says it again as a thought.
 */
function reply(f: Format, text: string, size = 4): { slots: Slot[]; order: number[] } {
  const slots: Slot[] = [{ deltas: every(text, size) }]
  if (hasTools(f)) {
    slots.push({ deltas: every(JSON.stringify({ path: '.env', content: text }), size + 1), tool: 0 })
    slots.push({ deltas: every(JSON.stringify({ path: 'notes.md', content: text }), size + 2), tool: 1 })
  } else slots.push({ deltas: every(text, size + 2), thought: true })
  return { slots, order: f === responses ? inTurn(slots) : takeTurns(slots) }
}

/** What the client should read: each slot's text with the user's own values in it (the tool calls' JSON written with them). */
const expected = (f: Format, text: string): string[] => reply(f, text).slots.map((s) => s.deltas.join(''))

/** Answer with `reply`, a few bytes at a time. */
async function echo(f: Format, text: string, res: ServerResponse): Promise<void> {
  const { slots, order } = reply(f, text)
  await trickle(res, Buffer.from(f.build(slots, order)))
}

/** Read a reply until `until` holds for what has come so far. */
async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, until: (body: string) => boolean): Promise<string> {
  const decoder = new TextDecoder()
  let body = ''
  while (!until(body)) {
    const r = await reader.read()
    if (r.done) throw new Error(`the reply ended first: ${body}`)
    body += decoder.decode(r.value, { stream: true })
  }
  return body
}

/** Deltas a word at a time, with each placeholder cut in three. */
const words = (text: string): string[] => text.split(/(?<= )/).flatMap((w) => (/⟨cx:\d+⟩/.test(w) ? [w.slice(0, 2), w.slice(2, 5), w.slice(5)] : [w]))

function deferred<T = void>(): { promise: Promise<T>; resolve: (v: T) => void } {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

/** Whether `p` settles within `ms`. */
const within = (p: Promise<unknown>, ms: number): Promise<boolean> => Promise.race([p.then(() => true), sleep(ms).then(() => false)])

/** The text an event adds, in any of the formats, or ERROR for an event that reports one. */
function said(d: Record<string, any>): string | undefined {
  if (d['type'] === 'error' || d['type'] === 'response.failed' || d['error']) return 'ERROR'
  if (d['type'] === 'content_block_delta') return d['delta'].text
  if (typeof d['type'] === 'string' && d['type'].endsWith('.delta')) return d['delta']
  // (a chat stream opens with a chunk that gives the role and empty content)
  if (d['choices']) return d['choices'][0]?.delta?.role ? undefined : d['choices'][0]?.delta?.content
  if (d['candidates']) return d['candidates'][0]?.content?.parts?.map((p: { text: string }) => p.text).join('')
  return undefined
}

/** What each event of a reply adds, in order, for a stream that may have been cut off. */
function saidIn(f: Format, body: string): string[] {
  const events: Array<Record<string, any>> =
    f.framing === 'sse'
      ? parseSse(body).map((e) => JSON.parse(e.data))
      : // an array cut off does not parse: its complete text strings, in order
        [...body.matchAll(/"text": ?("(?:[^"\\]|\\.)*")/g)].map((m) => ({ candidates: [{ content: { parts: [{ text: JSON.parse(m[1]!) }] } }] }))
  return events.map(said).filter((t): t is string => t !== undefined)
}

describe('--reversible while the reply streams, in every format', () => {
  for (const f of FORMATS) {
    describe(f.name, () => {
      it('the client gets every value back, in the text and the tool calls, and the upstream sees only placeholders', async () => {
        const seen: string[] = []
        const port = await proxyTo(await listen(fake(seen, echo)))
        const res = await post(port, f, TEXT)
        expect(res.status).toBe(200)
        expect(res.headers.get('content-type')).toBe(contentType(f))
        expect(f.read(await res.text(), reply(f, TEXT).slots)).toEqual(expected(f, TEXT))
        expect(seen).toHaveLength(1)
        for (const t of TRACES) expect(seen[0]).not.toContain(t)
        for (let n = 1; n <= 5; n++) expect(seen[0]).toContain(`⟨cx:${n}⟩`)
        expect(seen[0]).not.toContain('⟨cx:6⟩')
      })

      it('sends a value on as soon as its placeholder is complete, before the upstream has finished', async () => {
        const gate = deferred<'client'>()
        let finished = false
        let opened: string | undefined
        const answer: Answer = async (f, text, res) => {
          const stream = Buffer.from(f.build([{ deltas: words(text) }]))
          const at = stream.indexOf('MARKER')
          await trickle(res, stream, 0, at)
          // the rest waits until the client has the value, or gives up after a while
          opened = await Promise.race([gate.promise, sleep(8000).then(() => 'timeout')])
          await trickle(res, stream, at)
          finished = true
        }
        const port = await proxyTo(await listen(fake([], answer)))
        const text = `First ${AWS} then MARKER and the rest of the answer.`
        const res = await post(port, f, text)
        const reader = res.body!.getReader()
        const decoder = new TextDecoder()
        let body = ''
        let early: boolean | undefined
        for (let r = await reader.read(); !r.done; r = await reader.read()) {
          body += decoder.decode(r.value, { stream: true })
          if (early === undefined && body.includes(AWS)) {
            early = !finished
            gate.resolve('client')
          }
        }
        expect(opened).toBe('client')
        expect(early).toBe(true)
        expect(f.read(body, [{ deltas: [] }])).toEqual([text])
      })

      it('passes a reply with no placeholder in it on byte for byte', async () => {
        // (a delta that ends in `⟨` would be kept back, and its text sent with the next delta)
        const slots: Slot[] = [{ deltas: every('plain, café 😀 "q" \\ / ⟩ \u0001 \u2028 日本語', 3) }]
        const stream = Buffer.from(f.build(slots))
        const port = await proxyTo(await listen(fake([], (_f, _t, res) => trickle(res, stream))))
        expect(await (await post(port, f, `key ${AWS}`)).text()).toBe(stream.toString())
      })

      it('sends what the upstream sent before its connection broke, the kept-back end included, and keeps serving', async () => {
        const answer: Answer = async (f, text, res) => {
          if (!text.startsWith('break')) return echo(f, text, res)
          const stream = Buffer.from(f.build([{ deltas: ['Use ', '⟨cx', ':1⟩ and ⟨cx', ' never sent', ' end'] }]))
          await trickle(res, stream, 0, stream.indexOf(' never sent'))
          await sleep(20)
          res.socket!.destroy()
        }
        const port = await proxyTo(await listen(fake([], answer)))
        const body = await (await post(port, f, `break ${AWS}`)).text()
        expect(saidIn(f, body)).toEqual(['Use ', '', `${AWS} and `, '⟨cx'])
        // the proxy is still there, and still restores
        const again = await post(port, f, `again ${AWS}`)
        expect(f.read(await again.text(), reply(f, '').slots)).toEqual(expected(f, `again ${AWS}`))
      })

      it('stops reading the upstream when the client hangs up, and keeps serving without a word on stderr', async () => {
        const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
        const closed = deferred()
        let finished = false
        const answer: Answer = async (f, text, res) => {
          if (!text.startsWith('slow')) return echo(f, text, res)
          res.on('close', () => closed.resolve())
          const stream = Buffer.from(f.build([{ deltas: words(text) }]))
          const at = stream.indexOf('MARKER')
          await trickle(res, stream, 0, at)
          await trickle(res, stream, at, stream.length, [1], () => sleep(5))
          finished = !res.destroyed
        }
        const port = await proxyTo(await listen(fake([], answer)))
        const abort = new AbortController()
        // the rest of this reply would take the upstream more than ten seconds to send
        const res = await post(port, f, `slow ${AWS} MARKER ${'and more '.repeat(250)}`, { signal: abort.signal })
        const reader = res.body!.getReader()
        await readUntil(reader, (body) => body.includes(AWS))
        abort.abort()
        await reader.read().catch(() => undefined)
        expect(await within(closed.promise, 5000), 'the upstream connection closes').toBe(true)
        expect(finished).toBe(false)
        const again = await post(port, f, `quick ${AWS}`)
        expect(f.read(await again.text(), reply(f, '').slots)).toEqual(expected(f, `quick ${AWS}`))
        expect(stderr.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('contextia'))).toEqual([])
      })
    })
  }
})

describe('--reversible, an error event in the middle of a stream', () => {
  const sse = (o: Record<string, unknown>, name?: string): string => `${name ? `event: ${name}\n` : ''}data: ${JSON.stringify(o)}\n\n`
  const part = (text: string): Record<string, unknown> => ({ candidates: [{ content: { parts: [{ text }], role: 'model' }, index: 0 }] })
  const geminiError = JSON.stringify({ error: { code: 503, message: 'The model is overloaded.', status: 'UNAVAILABLE' } })
  // each format's text deltas, and the error event that format sends in place of the rest
  const BROKEN: Array<[Format, (deltas: string[]) => string, string]> = [
    [
      anthropic,
      (ds) =>
        sse({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: 'claude-test' } }, 'message_start') +
        sse({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }, 'content_block_start') +
        ds.map((text) => sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }, 'content_block_delta')).join(''),
      sse({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'error'),
    ],
    [
      chat,
      (ds) => ds.map((content) => sse({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: 'gpt-test', choices: [{ index: 0, delta: { content }, finish_reason: null }] })).join(''),
      sse({ error: { message: 'The server had an error while processing your request.', type: 'server_error' } }),
    ],
    [
      responses,
      (ds) =>
        sse({ type: 'response.created', response: { id: 'resp_1', status: 'in_progress', output: [] } }, 'response.created') +
        ds.map((delta) => sse({ type: 'response.output_text.delta', item_id: 'msg_0', output_index: 0, content_index: 0, delta }, 'response.output_text.delta')).join(''),
      sse({ type: 'response.failed', response: { id: 'resp_1', status: 'failed', error: { code: 'server_error', message: 'failed' }, output: [] } }, 'response.failed'),
    ],
    [gemini, (ds) => ds.map((t) => sse(part(t))).join(''), `data: ${geminiError}\n\n`],
    [geminiArray, (ds) => '[' + ds.map((t) => `${JSON.stringify(part(t))},\n`).join(''), `${geminiError}]`],
  ]

  for (const [f, deltas, error] of BROKEN) {
    it(`${f.name}: the kept-back end goes out before the error, and the error as it came`, async () => {
      const bytes = Buffer.from(deltas(['Use ', '⟨cx', ':1⟩ and ⟨cx']) + error)
      const port = await proxyTo(await listen(fake([], (_f, _t, res) => trickle(res, bytes))))
      const body = await (await post(port, f, `key ${AWS}`)).text()
      const events = f.framing === 'sse' ? parseSse(body).map((e) => JSON.parse(e.data) as Record<string, any>) : (JSON.parse(body) as Array<Record<string, any>>)
      expect(events.map(said).filter((t) => t !== undefined)).toEqual(['Use ', '', `${AWS} and `, '⟨cx', 'ERROR'])
      expect(body.endsWith(error)).toBe(true)
    })
  }
})

describe('--reversible under load and pressure', () => {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  /** A distinct AWS-shaped key id for each stream. */
  const keyOf = (i: number): string => `AKIA${'QWERTYUIOPASDF'}${B32[i >> 5]}${B32[i & 31]}`

  it('50 streams at once, across the formats: each client gets its own value and no other', async () => {
    const seen: string[] = []
    // chunks of a few dozen bytes: still cut inside events and characters, with fewer writes
    const answer: Answer = async (f, text, res) => {
      const { slots, order } = reply(f, text)
      await trickle(res, Buffer.from(f.build(slots, order)), 0, undefined, [29, 61, 43])
    }
    const port = await proxyTo(await listen(fake(seen, answer)))
    const runs = Array.from({ length: 50 }, async (_, i) => {
      const f = FORMATS[i % FORMATS.length]!
      const text = `stream ${i}: use ${keyOf(i)} here, not ⟨cx:9${i}⟩, and ⟨cx:1`
      const res = await post(port, f, text)
      expect(f.read(await res.text(), reply(f, text).slots), `stream ${i}`).toEqual(expected(f, text))
    })
    await Promise.all(runs)
    expect(seen).toHaveLength(50)
    for (const s of seen) for (let i = 0; i < 50; i++) expect(s).not.toContain(keyOf(i))
  }, 30_000)

  it('drops a content-length the upstream sent, since the restored reply is longer', async () => {
    const up = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(c as Buffer)
      const text = anthropic.said(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>)
      const body = anthropic.build([{ deltas: every(text, 5) }])
      res.writeHead(200, { 'content-type': 'text/event-stream', 'content-length': Buffer.byteLength(body) })
      res.end(body)
    })
    const port = await proxyTo(await listen(up))
    const text = `key ${AWS} and more`
    const res = await post(port, anthropic, text)
    expect(res.headers.get('content-length')).toBeNull()
    expect(anthropic.read(await res.text(), [{ deltas: [] }])).toEqual([text])
  })

  for (const restored of [true, false]) {
    it(`reads from the upstream only as fast as the client takes the reply (${restored ? 'restored' : 'passed through'})`, async () => {
      const EVENT = Buffer.from(`data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x'.repeat(16_000) } })}\n\n`)
      const TOTAL = 3000 // 48 MB, more than every buffer between the two ends holds
      let written = 0
      const closed = deferred()
      const up = createServer(async (req, res) => {
        req.resume()
        await once(req, 'end')
        res.on('close', () => closed.resolve())
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        for (let i = 0; i < TOTAL && !res.destroyed; i++) {
          if (!res.write(EVENT)) {
            await new Promise<void>((r) => {
              const go = (): void => {
                res.off('drain', go)
                res.off('close', go)
                r()
              }
              res.on('drain', go)
              res.on('close', go)
            })
          }
          written++
        }
        res.end()
      })
      const port = await proxyTo(await listen(up))
      const req = request({ host: '127.0.0.1', port, method: 'POST', path: '/v1/messages', headers: { 'content-type': 'application/json' } })
      req.end(JSON.stringify(anthropic.request(restored ? `key ${AWS}` : 'no secret here')))
      const [res] = (await once(req, 'response')) as [IncomingMessage]
      res.pause()
      // wait until the upstream stops writing: half a second with nothing more taken from it
      let last = -1
      let still = 0
      for (let t = 0; t < 150 && still < 5; t++) {
        await sleep(100)
        still = written === last ? still + 1 : 0
        last = written
      }
      expect(still, 'the upstream is held back while the client reads nothing').toBe(5)
      expect(written).toBeLessThan(TOTAL / 2)
      req.destroy()
      expect(await within(closed.promise, 5000), 'the upstream connection closes when the client goes').toBe(true)
    }, 30_000)
  }
})

describe('--reversible end to end, at random', () => {
  /** A small seeded generator, so a failure can be replayed. */
  function rng(seed: number): () => number {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it('random texts, values, delta and chunk sizes: the client reads the text it sent, in every format (40 streams)', async () => {
    const rand = rng(1208)
    const int = (n: number): number => Math.floor(rand() * n)
    const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!
    const answer: Answer = async (f, text, res, req) => {
      const size = Number(req.headers['x-delta'])
      const sizes = String(req.headers['x-chunks']).split(',').map(Number)
      const { slots, order } = reply(f, text, size)
      await trickle(res, Buffer.from(f.build(slots, order)), 0, undefined, sizes)
    }
    const seen: string[] = []
    const port = await proxyTo(await listen(fake(seen, answer)))
    const PIECES = [AWS, GH, PEM, DB_URL, ODD, 'word', 'café', '日本', '😀', '"q"', 'back\\slash', 'line\nbreak', '⟨', '⟨c', '⟨cx:', '⟩', 'cx:1⟩']
    for (let n = 0; n < 40; n++) {
      const f = FORMATS[n % FORMATS.length]!
      const text = Array.from({ length: 1 + int(12) }, () => (rand() < 0.2 ? `⟨cx:${50 + int(50)}⟩` : pick(PIECES))).join(' ')
      const size = 1 + int(9)
      const chunks = Array.from({ length: 1 + int(4) }, () => 1 + int(17)).join(',')
      const res = await post(port, f, text, { headers: { 'content-type': 'application/json', 'x-delta': String(size), 'x-chunks': chunks } })
      const label = `stream ${n} (${f.name}, deltas of ${size}, chunks of ${chunks}): ${JSON.stringify(text)}`
      expect(f.read(await res.text(), reply(f, text, size).slots), label).toEqual(reply(f, text, size).slots.map((s) => s.deltas.join('')))
      for (const t of TRACES) expect(seen[n], label).not.toContain(t)
    }
  }, 60_000)
})
