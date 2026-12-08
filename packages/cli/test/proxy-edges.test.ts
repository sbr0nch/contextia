import { describe, it, expect, afterEach, vi } from 'vitest'
import { request, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  textNodes,
  parseEventBatch,
  processKeys,
  processEveryString,
  configFor,
  createProxyServer,
  startProxy,
  type ProxyOptions,
} from '../src/proxy.js'
import { indexJson } from '../src/json.js'

// The edges of the proxy that the end-to-end tests pass through without looking: which strings
// count as conversation and which are left alone, what a browser batch may hold, what a blocked
// request says, what the proxy prints when it starts. Each case here was written against a
// change to the code that the rest of the suite let through (scripts/mutation.mjs).

const TOKEN = 'ghp_' + 'a'.repeat(36)
const B64 = 'QUJD'.repeat(50) // 200 characters of base64
const config = configFor()

/** Every string textNodes yields, as [path, value, prose]. */
const nodes = (body: unknown): Array<[string, string, boolean]> => [...textNodes(body)].map((n) => [n.path, n.get(), n.prose])
const values = (body: unknown): string[] => nodes(body).map(([, v]) => v)

describe('textNodes: what is conversation', () => {
  it('reads the conversational keys first, in a fixed order, whatever order the client wrote', () => {
    const body = { zeta: 'z', prompt: 'p', input: 'i', messages: ['m'], instructions: 'n', system: 's' }
    expect(values(body)).toEqual(['s', 'n', 'm', 'i', 'p', 'z'])
  })

  it('keeps prose along system, messages, content and text only', () => {
    const body = {
      model: 'claude',
      system: 'be brief',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'hello' }, { type: 'tool_result', content: 'file body' }] },
        { role: 'assistant', content: [{ type: 'tool_use', input: { path: 'a.txt' } }] },
        { role: 'tool', content: 'tool output' },
        { role: 'assistant', content: [{ type: 'tool_call', arguments: 'args' }] },
        { system: 'nested note', other: 'not prose' },
      ],
    }
    const prose = Object.fromEntries(nodes(body).map(([, v, p]) => [v, p]))
    expect(prose).toEqual({
      'be brief': true,
      user: false,
      text: false, // a block's type is a label, not conversation
      hello: true,
      tool_result: false,
      'file body': false,
      assistant: false,
      tool_use: false,
      'a.txt': false,
      tool: false,
      'tool output': false,
      tool_call: false,
      args: false,
      'nested note': true,
      'not prose': false,
      claude: false,
    })
  })
})

describe('textNodes: what is left alone', () => {
  it('skips the signed parts of thinking blocks, and reads the rest of the block', () => {
    const body = { messages: [{ content: [{ type: 'thinking', thinking: 'mulling', signature: 'sig', note: 'n1' }, { type: 'redacted_thinking', data: 'opaque', note: 'n2' }] }] }
    expect(values(body)).toEqual(['thinking', 'n1', 'redacted_thinking', 'n2'])
  })

  it('skips base64 media by its type, media type, MIME type or audio format', () => {
    for (const source of [
      { type: 'base64', data: B64 },
      { media_type: 'image/png', data: B64 },
      { mime_type: 'audio/wav', data: B64 },
      { media_type: 'application/pdf', data: B64 },
      { format: 'wav', data: B64 },
    ]) {
      expect(values({ source }), JSON.stringify(Object.keys(source))).not.toContain(B64)
    }
  })

  it('reads data that is not media: a text document, a look-alike media type, text with spaces', () => {
    for (const source of [
      { media_type: 'text/plain', data: B64 },
      { media_type: 'application/pdfx', data: B64 },
      { media_type: 'model/application/pdf', data: B64 },
      { media_type: 'text/x-image/png', data: B64 },
      { type: 'base64', data: 'short' },
    ]) {
      expect(values({ source }), source.media_type ?? 'short').toContain(source.data)
    }
    const spaced = 'hello world ' + B64
    expect(values({ source: { type: 'base64', data: spaced } })).toContain(spaced)
    const trailing = B64 + ' and then words'
    expect(values({ source: { type: 'base64', data: trailing } })).toContain(trailing)
  })

  it('reads the other keys of a media block', () => {
    expect(values({ source: { type: 'base64', media_type: 'image/png', data: B64, caption: 'a cat' } })).toEqual(['base64', 'image/png', 'a cat'])
  })

  it('skips a data URL only when the whole string is one', () => {
    const url = 'data:image/png;base64,' + B64
    expect(values({ image_url: url })).toEqual([])
    expect(values({ text: 'see ' + url })).toEqual(['see ' + url])
    expect(values({ text: url + ' and more' })).toEqual([url + ' and more'])
  })
})

describe('parseEventBatch: only counts get in', () => {
  const ok = { ts: 't', site: 's', detector: 'd', action: 'warn', count: 1 }
  it('accepts a well-formed batch', () => {
    expect(parseEventBatch({ events: [ok] })).toEqual([ok])
    expect(parseEventBatch({ events: [{ ...ok, count: 100000 }] })).toHaveLength(1)
  })
  it('refuses anything else, without throwing', () => {
    for (const body of [
      null,
      'events',
      { events: [] },
      { events: Array(1001).fill(ok) },
      { events: [null] },
      { events: ['warn'] },
      { events: [{ ...ok, action: 'delete' }] },
      { events: [{ ...ok, action: 3 }] },
      { events: [{ ...ok, count: 0 }] },
      { events: [{ ...ok, count: 1.5 }] },
      { events: [{ ...ok, count: 100001 }] },
      { events: [{ ...ok, count: '3' }] },
    ]) {
      expect(parseEventBatch(body), JSON.stringify(body)?.slice(0, 60)).toBeNull()
    }
  })
})

describe('reversible redaction of keys and of every string', () => {
  it('puts a numbered token in place of a secret used as a key, and remembers it', () => {
    const text = JSON.stringify({ [TOKEN]: 1, other: 2, again: { [TOKEN]: 3 } })
    const vault = new Map<string, string>()
    const { findings, edits } = processKeys(indexJson(text)!, 'redact', config, undefined, vault)
    expect(findings.length).toBe(1) // the same key is judged once
    expect([...edits.values()]).toEqual(['⟨cx:1⟩', '⟨cx:1⟩'])
    expect([...vault]).toEqual([['⟨cx:1⟩', TOKEN]])
  })

  it('gives every string its token, shadowed values included, and the same value the same token', () => {
    const OTHER = TOKEN.slice(0, -4) + 'Zz9Q'
    const text = `{"a":"one ${TOKEN}","a":"two ${TOKEN}","b":"three ${OTHER}"}`
    const vault = new Map<string, string>()
    const { findings, spans } = processEveryString(text, indexJson(text)!, 'redact', config, undefined, vault)
    expect(findings.length).toBe(3)
    expect(spans.map(([, , v]) => v)).toEqual(['one ⟨cx:1⟩', 'two ⟨cx:1⟩', 'three ⟨cx:2⟩'])
    expect([...vault.values()]).toEqual([TOKEN, OTHER])
  })

  it('in warn mode finds the same and rewrites nothing', () => {
    const text = `{"${TOKEN}":"x ${TOKEN}","${TOKEN}":"y"}`
    const index = indexJson(text)!
    expect(processKeys(index, 'warn', config).edits.size).toBe(0)
    expect(processEveryString(text, index, 'warn', config).spans).toEqual([])
  })
})

// A blocked request says why, with the limit it was held to
const open: Server[] = []
afterEach(async () => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  await Promise.all(open.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))))
})

async function serve(opts: Partial<ProxyOptions>): Promise<number> {
  const s = createProxyServer({ port: 0, mode: 'block', upstream: 'http://127.0.0.1:9', ...opts })
  open.push(s)
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()))
  return (s.address() as AddressInfo).port
}

function post(port: number, body: Buffer | string, headers: Record<string, string> = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: 'POST', path: '/v1/messages', headers: { 'content-type': 'application/json', ...headers } }, (res) => {
      let data = ''
      res.on('data', (c) => (data += c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: data }))
    })
    req.on('error', reject)
    req.end(body)
  })
}

describe('block mode: what an unscannable request is told', () => {
  const message = (r: { body: string }): string => (JSON.parse(r.body) as { error: { message: string } }).error.message

  it('names the scan cap in megabytes, to one decimal', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const port = await serve({ maxScanBytes: 1.5 * 1024 * 1024 })
    const r = await post(port, Buffer.alloc(1.6 * 1024 * 1024, 0x61))
    expect(r.status).toBe(403)
    expect(message(r)).toBe('Blocked by Contextia: request body could not be scanned (larger than the 1.5 MB scan cap). Block mode fails closed.')
  })

  it('says when the encoding is the reason', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const port = await serve({ maxScanBytes: 2 * 1024 * 1024 })
    const r = await post(port, 'not really compressed', { 'content-encoding': 'zstd-unknown' })
    expect(message(r)).toBe(
      'Blocked by Contextia: request body could not be scanned (unsupported content-encoding, or larger than the 2 MB scan cap once decompressed). Block mode fails closed.',
    )
  })

  it('says when the body is not JSON', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const port = await serve({})
    const r = await post(port, 'plain words, not json')
    expect(message(r)).toBe('Blocked by Contextia: request body could not be scanned (not JSON we understand). Block mode fails closed.')
  })
})

describe('startProxy: what it prints', () => {
  async function started(opts: Partial<ProxyOptions>, color = false): Promise<string> {
    vi.stubEnv('NO_COLOR', color ? '' : '1')
    vi.stubEnv('FORCE_COLOR', color ? '1' : '0')
    let out = ''
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => ((out += String(chunk)), true))
    const s = startProxy({ port: 0, mode: 'warn', ...opts })
    open.push(s)
    await new Promise<void>((r) => (s.listening ? r() : s.once('listening', () => r())))
    await new Promise((r) => setImmediate(r)) // the banner is written in the listen callback
    return out
  }

  it('says where to point the agent and where the stats are', async () => {
    const out = await started({ mode: 'redact' })
    expect(out).toBe(
      'contextia proxy: http://localhost:0 -> auto (anthropic/openai)  mode=redact\n' +
        'point your agent at it:  ANTHROPIC_BASE_URL=http://localhost:0  (or OPENAI_BASE_URL)\n' +
        'live stats:              http://localhost:0/__contextia\n',
    )
  })

  it('says the same in colour on a terminal', async () => {
    const out = (await started({ mode: 'redact' }, true)).replace(/\x1b\[[\d;]*m/g, '')
    expect(out).toBe(
      ' CONTEXTIA  proxy http://localhost:0 → auto (anthropic/openai) · mode redact\n' +
        'point your agent at it  ANTHROPIC_BASE_URL=http://localhost:0 (or OPENAI_BASE_URL)\n' +
        'live stats              http://localhost:0/__contextia\n',
    )
  })

  it('names a fixed upstream', async () => {
    expect(await started({ upstream: 'https://api.example.test' })).toContain('-> https://api.example.test  mode=warn')
  })

  it('warns when bound to something other than loopback', async () => {
    const out = await started({ host: '0.0.0.0' })
    expect(out).toContain('contextia: WARNING bound to 0.0.0.0, not loopback. Prompts and the stats\n')
    expect(out).toContain('dashboard are reachable from the network. Use the default unless you mean this.\n')
    expect(await started({ host: 'localhost' })).not.toContain('WARNING')
    expect(await started({ host: '127.0.0.1' })).not.toContain('WARNING')
  })
})
