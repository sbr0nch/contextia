import { describe, it, expect } from 'vitest'
import { streamRestorer, restoreStream, type Framing } from '../src/restore.js'
import {
  FORMATS,
  anthropic,
  chat,
  responses,
  responsesFormat,
  geminiFormat,
  geminiArray,
  hasTools,
  parseSse,
  cut,
  every,
  inTurn,
  restoredText,
  type Format,
  type Slot,
} from './stream-formats.js'

// --reversible restores a streamed reply as it arrives (restore.ts). These tests drive the
// restorer with the streams the four formats send, cut into network chunks at every byte and
// into deltas at every character, and read the result the way a client does.

const AWS = 'AKIAIOSFODNN7EXAMPLE'
const GH = 'gh' + 'p_' + 'aB3dE6gH9jK2mN5pQ8rS1tV4wX7yZ0cF3hL6'
const PEM = ['-----BEGIN RSA PRIVATE KEY-----', 'MIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX', '-----END RSA PRIVATE KEY-----'].join('\n')
const DB_URL = 'postgres://admin:pa"ss\\word@db.example.com:5432/app'
// a quote, a backslash, a line break, a tab, a control character, non-ASCII, an emoji, U+2028, and
// text that looks like a placeholder: a value is written back once, never restored again
const ODD = 'q"uote\\back\nline\ttab\u0001ctl é€😀\u2028sep ⟨cx:2⟩ end'

/** Twelve placeholders, so `⟨cx:1` can still become ⟨cx:10⟩ to ⟨cx:12⟩. */
const VAULT = new Map<string, string>([
  ['⟨cx:1⟩', AWS],
  ['⟨cx:2⟩', PEM],
  ['⟨cx:3⟩', DB_URL],
  ['⟨cx:4⟩', ODD],
  ['⟨cx:5⟩', GH],
  ...Array.from({ length: 7 }, (_, i): [string, string] => [`⟨cx:${i + 6}⟩`, `value-${i + 6}`]),
])

const LONG =
  'Setup: use ⟨cx:1⟩ for AWS, the key\n⟨cx:2⟩\nand the database ⟨cx:3⟩. Café, 日本語, 😀, ' +
  'a fake ⟨cx:99⟩, ⟨cx:0⟩ and ⟨cx:1x⟩, an odd one ⟨cx:4⟩, two in a row ⟨cx:5⟩⟨cx:1⟩, two digits ⟨cx:12⟩ and ⟨cx:10⟩, ' +
  'a bracket ⟨ alone, ⟨c, ⟨cx: and ⟨cx:1 cut short. The end ⟨cx:11⟩.'

/** Run a stream through the restorer, cut into chunks at the given byte offsets. */
function restoreAt(stream: Buffer, framing: Framing, cuts: number[], vault = VAULT): string {
  const r = streamRestorer(vault, framing)
  let out = ''
  let from = 0
  for (const c of [...cuts, stream.length]) {
    out += r.push(stream.subarray(from, c))
    from = c
  }
  return out + r.end()
}

const expected = (slots: Slot[], vault = VAULT): string[] => slots.map((s) => restoredText(s.deltas.join(''), vault, s.tool !== undefined))

/** The JSON string literals of a text, in order. */
const literals = (s: string): string[] => [...s.matchAll(/"(?:[^"\\]|\\.)*"/g)].map((m) => m[0])

/**
 * Everything outside the strings that were changed is as the upstream wrote it: the same text
 * once every string is emptied, and a string whose value did not change has the same bytes
 * (escapes included).
 */
function expectOnlyStringsChanged(input: string, output: string): void {
  const blank = (s: string): string => s.replace(/"(?:[^"\\]|\\.)*"/g, '""')
  expect(blank(output)).toBe(blank(input))
  const a = literals(input)
  const b = literals(output)
  expect(b.length).toBe(a.length)
  a.forEach((x, i) => {
    if (JSON.parse(x) === JSON.parse(b[i]!)) expect(b[i], `string ${i} has the same value, so the same bytes`).toBe(x)
  })
}

const ev = (o: unknown, name?: string): string => `${name ? `event: ${name}\n` : ''}data: ${JSON.stringify(o)}\n\n`
const aDelta = (text: string, index = 0): string => ev({ type: 'content_block_delta', index, delta: { type: 'text_delta', text } }, 'content_block_delta')
const aStop = (index = 0): string => ev({ type: 'content_block_stop', index }, 'content_block_stop')
const data = (out: string): Array<Record<string, any>> => parseSse(out).map((e) => JSON.parse(e.data))
/** The text of each Anthropic text delta in `out`. */
const deltas = (out: string): string[] => data(out).filter((d) => d['type'] === 'content_block_delta').map((d) => d['delta'].text)

describe('what is kept back, and for how long', () => {
  it('sends the text before a possible placeholder at once, and keeps back only the possible placeholder', () => {
    const r = streamRestorer(VAULT, 'sse')
    expect(deltas(r.push(aDelta('abc ⟨cx')))).toEqual(['abc '])
    expect(deltas(r.push(aDelta(':1')))).toEqual(['']) // ⟨cx:1 could still be ⟨cx:1⟩ or ⟨cx:10⟩
    expect(deltas(r.push(aDelta('⟩ def')))).toEqual([`${AWS} def`])
    expect(r.end()).toBe('')
  })

  it("keeps back nothing that can no longer become one of this request's placeholders", () => {
    const two = new Map([
      ['⟨cx:1⟩', 'ONE'],
      ['⟨cx:2⟩', 'TWO'],
    ])
    const r = streamRestorer(two, 'sse')
    const sent = (text: string, index: number): string[] => deltas(r.push(aDelta(text, index)))
    expect(sent('a ⟨cx:3', 0)).toEqual(['a ⟨cx:3']) // there is no ⟨cx:3⟩
    expect(sent('b ⟨cx:12', 1)).toEqual(['b ⟨cx:12']) // nor ⟨cx:12⟩
    expect(sent('c ⟨x', 2)).toEqual(['c ⟨x'])
    expect(sent('d ⟨⟨', 3)).toEqual(['d ⟨']) // only the last ⟨ can begin one
    expect(sent('e ⟨cx:1', 4)).toEqual(['e '])
    expect(sent('f ⟨', 5)).toEqual(['f '])
    // each block kept its own end; each goes on with its next delta
    expect(sent('cx:2⟩!', 3)).toEqual(['TWO!'])
    expect(sent('⟩?', 4)).toEqual(['ONE?'])
    expect(sent('cx:1⟩.', 5)).toEqual(['ONE.'])
  })

  it('releases a kept-back start as it was when the next delta shows it is not one of the placeholders', () => {
    const r = streamRestorer(VAULT, 'sse')
    expect(deltas(r.push(aDelta('x ⟨cx:1')))).toEqual(['x '])
    expect(deltas(r.push(aDelta('3⟩ y')))).toEqual(['⟨cx:13⟩ y']) // there are twelve
  })

  it('sends a kept-back end that never became a placeholder in a delta of its own, just before the block stops', () => {
    const r = streamRestorer(VAULT, 'sse')
    const out = r.push(aDelta('the end ⟨cx:')) + r.push(aStop())
    expect(parseSse(out).map((e) => e.name)).toEqual(['content_block_delta', 'content_block_delta', 'content_block_stop'])
    expect(deltas(out)).toEqual(['the end ', '⟨cx:'])
  })

  it('sends each event as soon as its blank line arrives, and nothing of an event before that', () => {
    const r = streamRestorer(VAULT, 'sse')
    const event = Buffer.from(aDelta('hello ⟨cx:1⟩ ünïcödé'))
    for (let k = 0; k < event.length - 1; k++) expect(r.push(event.subarray(k, k + 1)), `byte ${k}`).toBe('')
    expect(deltas(r.push(event.subarray(event.length - 1)))).toEqual([`hello ${AWS} ünïcödé`])
  })
})

describe('Anthropic Messages', () => {
  it('leaves thinking as the model wrote it: it is signed, and the proxy never reads it on the way up', () => {
    // The thinking block goes back to the API in the next request with its signature. Changed, the
    // API refuses it; and the proxy does not scan thinking (proxy.ts isOpaque), so a value restored
    // there would reach the upstream in the clear on the next turn.
    const thinking = [
      ev({ type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }, 'content_block_start'),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'I will use ⟨cx' } }, 'content_block_delta'),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: ':1⟩ and ⟨cx:2⟩.' } }, 'content_block_delta'),
      ev({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'EqQBCkYIARgCKkC⟨cx:1⟩' } }, 'content_block_delta'),
      aStop(0),
    ].join('')
    const text = [ev({ type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }, 'content_block_start'), aDelta('Using ⟨cx', 1), aDelta(':1⟩.', 1), aStop(1)].join('')
    const out = restoreStream(thinking + text, VAULT)
    expect(out.startsWith(thinking)).toBe(true)
    expect(deltas(out.slice(thinking.length))).toEqual(['Using ', `${AWS}.`])
  })

  it('reads text a block starts with as the first piece of that block', () => {
    const out = restoreStream(ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'starts ⟨cx' } }, 'content_block_start') + aDelta(':1⟩ here') + aStop(), VAULT)
    expect(data(out)[0]!['content_block'].text).toBe('starts ')
    expect(deltas(out)).toEqual([`${AWS} here`])
  })

  it('restores whole values in the strings that are not deltas, escaped for JSON, and leaves the rest of the event alone', () => {
    const start = ev({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: 'bash', input: { cmd: 'psql ⟨cx:3⟩', n: 1.10 } } }, 'content_block_start')
    const cite = ev({ type: 'content_block_delta', index: 0, delta: { type: 'citations_delta', citation: { type: 'char_location', cited_text: 'key ⟨cx:4⟩', document_index: 0 } } }, 'content_block_delta')
    const [a, b] = data(restoreStream(start + cite, VAULT))
    expect(a!['content_block'].input).toEqual({ cmd: `psql ${DB_URL}`, n: 1.1 })
    expect(b!['delta'].citation.cited_text).toBe(`key ${ODD}`)
  })

  it('ends every block on message_delta, message_stop and error, with each kept-back end before it', () => {
    for (const end of [
      ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } }, 'message_delta'),
      ev({ type: 'message_stop' }, 'message_stop'),
      ev({ type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }, 'error'),
    ]) {
      const out = restoreStream(aDelta('a ⟨cx', 0) + aDelta('b ⟨', 1) + end, VAULT)
      const events = parseSse(out)
      expect(events.map((e) => e.name)).toEqual(['content_block_delta', 'content_block_delta', 'content_block_delta', 'content_block_delta', parseSse(end)[0]!.name])
      expect(deltas(out)).toEqual(['a ', 'b ', '⟨cx', '⟨'])
      expect(data(out).slice(2, 4).map((d) => d['index'])).toEqual([0, 1])
    }
  })

  it('adds an event with no event line to a stream that has none, with its data prefix and line ends', () => {
    const plain = (o: unknown): string => `data:${JSON.stringify(o)}\r\n\r\n`
    const out = restoreStream(plain({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x ⟨' } }) + plain({ type: 'content_block_stop', index: 0 }), VAULT)
    expect(out).toBe(
      plain({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'x ' } }) +
        plain({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '⟨' } }) +
        plain({ type: 'content_block_stop', index: 0 }),
    )
  })

  it('keeps blocks apart: an end kept back in one block never moves into another', () => {
    const out = restoreStream(aDelta('a ⟨cx', 0) + aDelta(':1⟩', 1) + aDelta(':2⟩', 0) + aStop(0) + aStop(1), VAULT)
    const d = data(out).filter((x) => x['type'] === 'content_block_delta')
    expect(d.map((x) => [x['index'], x['delta'].text])).toEqual([
      [0, 'a '],
      [1, ':1⟩'],
      [0, PEM],
    ])
  })

  it('sends a kept-back end of a tool input as an input_json_delta of its own, before the block stops', () => {
    const input = (partial_json: string): string => ev({ type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json } }, 'content_block_delta')
    const out = restoreStream(input('{"v":"a ⟨cx') + aStop(1), VAULT)
    expect(parseSse(out).map((e) => [e.name, JSON.parse(e.data)])).toEqual([
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"v":"a ' } }],
      ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '⟨cx' } }],
      ['content_block_stop', { type: 'content_block_stop', index: 1 }],
    ])
  })
})

describe('OpenAI Chat Completions', () => {
  const chunk = (choices: unknown[], extra: Record<string, unknown> = {}): string => ev({ id: 'c1', object: 'chat.completion.chunk', created: 5, model: 'm', choices, ...extra })
  const content = (text: string, index = 0): string => chunk([{ index, delta: { content: text }, finish_reason: null }])
  const finish = (index = 0, reason = 'stop'): string => chunk([{ index, delta: {}, finish_reason: reason }])

  it('sends a kept-back end in a chunk of its own, with the chunk fields and without the usage, before the finish_reason', () => {
    const out = restoreStream(content('see ⟨cx:') + chunk([{ index: 0, delta: {}, finish_reason: 'stop' }], { usage: null }) + 'data: [DONE]\n\n', VAULT)
    const events = parseSse(out)
    expect(events.map((e) => e.data === '[DONE]' || JSON.parse(e.data))).toEqual([
      { id: 'c1', object: 'chat.completion.chunk', created: 5, model: 'm', choices: [{ index: 0, delta: { content: 'see ' }, finish_reason: null }] },
      { id: 'c1', object: 'chat.completion.chunk', created: 5, model: 'm', choices: [{ index: 0, delta: { content: '⟨cx:' }, finish_reason: null }] },
      { id: 'c1', object: 'chat.completion.chunk', created: 5, model: 'm', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: null },
      true,
    ])
  })

  it('ends every choice on [DONE]', () => {
    const out = restoreStream(content('a ⟨', 0) + content('b ⟨cx:1', 1) + 'data: [DONE]\n\n', VAULT)
    expect(parseSse(out).map((e) => (e.data === '[DONE]' ? 'DONE' : JSON.parse(e.data).choices[0].delta.content))).toEqual(['a ', 'b ', '⟨', '⟨cx:1', 'DONE'])
  })

  it('ends every choice on an error sent in place of the rest of the stream, and restores the error text', () => {
    const error = ev({ error: { message: 'stopped at ⟨cx:1⟩', type: 'server_error', code: null } })
    const out = restoreStream(content('a ⟨cx', 0) + content('b ⟨', 1) + error + content('never mind', 0), VAULT)
    expect(data(out).map((d) => d['choices']?.[0].delta.content ?? d['error'].message)).toEqual(['a ', 'b ', '⟨cx', '⟨', `stopped at ${AWS}`, 'never mind'])
  })

  it('keeps choices apart, and a finish_reason ends only its own choice', () => {
    const out = restoreStream(content('a ⟨cx', 0) + content('b ⟨cx', 1) + finish(0) + content(':2⟩ b', 1) + finish(1), VAULT)
    const said = data(out).map((d) => [d['choices'][0].index, d['choices'][0].delta.content ?? null])
    expect(said).toEqual([
      [0, 'a '],
      [1, 'b '],
      [0, '⟨cx'],
      [0, null],
      [1, `${PEM} b`],
      [1, null],
    ])
  })

  it('restores content, refusal, reasoning and tool call arguments, each on its own', () => {
    const call = (index: number, args: string, first = false): string =>
      chunk([{ index: 0, delta: { tool_calls: [first ? { index, id: `call_${index}`, type: 'function', function: { name: 'f', arguments: args } } : { index, function: { arguments: args } }] }, finish_reason: null }])
    const stream = [
      chunk([{ index: 0, delta: { reasoning_content: 'think ⟨cx' }, finish_reason: null }]),
      chunk([{ index: 0, delta: { refusal: 'no ⟨cx:' }, finish_reason: null }]),
      call(0, '{"k":"⟨cx', true),
      call(1, '{"k":"⟨cx:3', true),
      chunk([{ index: 0, delta: { reasoning_content: ':1⟩' }, finish_reason: null }]),
      call(1, '⟩"}'),
      call(0, ':4⟩"}'),
      chunk([{ index: 0, delta: { refusal: '5⟩' }, finish_reason: null }]),
      finish(0, 'tool_calls'),
    ].join('')
    const d = data(restoreStream(stream, VAULT)).map((x) => x['choices'][0].delta)
    expect(d[0]!.reasoning_content + d[4]!.reasoning_content).toBe(`think ${AWS}`)
    expect(d[1]!.refusal + d[7]!.refusal).toBe(`no ${GH}`)
    expect(JSON.parse(d[2]!.tool_calls[0].function.arguments + d[6]!.tool_calls[0].function.arguments)).toEqual({ k: ODD })
    expect(JSON.parse(d[3]!.tool_calls[0].function.arguments + d[5]!.tool_calls[0].function.arguments)).toEqual({ k: DB_URL })
    expect(d[2]!.tool_calls[0].id).toBe('call_0') // the rest of each chunk as it was
  })

  it('restores the arguments of a legacy function_call, and sends its kept-back end as a function_call delta', () => {
    const fc = (args: string): string => chunk([{ index: 0, delta: { function_call: { arguments: args } }, finish_reason: null }])
    const out = restoreStream(fc('{"a":"⟨cx:3⟩","b":"⟨') + finish(0, 'function_call'), VAULT)
    const [first, added] = data(out).map((x) => x['choices'][0].delta)
    expect(first.function_call.arguments).toBe(`{"a":${JSON.stringify(DB_URL)},"b":"`)
    expect(added).toEqual({ function_call: { arguments: '⟨' } })
  })

  it("sends a kept-back end of a tool call's arguments as a delta of that tool call, before the finish_reason", () => {
    const call = { index: 2, id: 'call_2', type: 'function', function: { name: 'f', arguments: '{"v":"⟨cx:1' } }
    const out = restoreStream(chunk([{ index: 0, delta: { tool_calls: [call] }, finish_reason: null }]) + finish(0, 'tool_calls'), VAULT)
    expect(data(out).map((d) => d['choices'][0])).toEqual([
      { index: 0, delta: { tool_calls: [{ ...call, function: { name: 'f', arguments: '{"v":"' } }] }, finish_reason: null },
      { index: 0, delta: { tool_calls: [{ index: 2, function: { arguments: '⟨cx:1' } }] }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: 'tool_calls' },
    ])
  })

  it('leaves the usage chunk as it came', () => {
    const usage = 'data: {"id":"c1","choices":[],"usage":{"prompt_tokens":5,"completion_tokens":7}}\n\n'
    expect(restoreStream(content('⟨cx:1⟩') + usage, VAULT).endsWith(usage)).toBe(true)
  })
})

describe('OpenAI Responses', () => {
  it('restores the instructions echoed in response.created and response.completed', () => {
    const f = responsesFormat('Always use ⟨cx:1⟩ and ⟨cx:3⟩.')
    const slots = [{ deltas: ['hi'] }]
    const out = restoreStream(f.build(slots), VAULT)
    const events = data(out)
    expect(events[0]!['response'].instructions).toBe(`Always use ${AWS} and ${DB_URL}.`)
    expect(events.at(-1)!['response'].instructions).toBe(`Always use ${AWS} and ${DB_URL}.`)
    expect(f.read(out, slots)).toEqual(['hi'])
  })

  it('sends a kept-back end as a copy of the last delta event, before the done event, and the done text agrees', () => {
    const slots = [{ deltas: ['the end ', '⟨cx'] }]
    const out = restoreStream(responses.build(slots), VAULT)
    const names = parseSse(out).map((e) => e.name)
    const at = names.indexOf('response.output_text.done')
    expect(names.slice(at - 3, at + 1)).toEqual(['response.output_text.delta', 'response.output_text.delta', 'response.output_text.delta', 'response.output_text.done'])
    expect(data(out).filter((d) => d['type'] === 'response.output_text.delta').map((d) => d['delta'])).toEqual(['the end ', '', '⟨cx'])
    expect(responses.read(out, slots)).toEqual(['the end ⟨cx'])
  })

  it('keeps each summary part, content part and item apart', () => {
    const sum = (summary_index: number, delta: string): string => ev({ type: 'response.reasoning_summary_text.delta', item_id: 'rs_1', output_index: 0, summary_index, delta }, 'response.reasoning_summary_text.delta')
    const out = restoreStream(sum(0, 'a ⟨cx') + sum(1, ':2⟩') + ev({ type: 'response.output_item.done', output_index: 0, item: { id: 'rs_1', type: 'reasoning', summary: [] } }, 'response.output_item.done'), VAULT)
    expect(data(out).map((d) => [d['type'], d['summary_index'], d['delta']])).toEqual([
      ['response.reasoning_summary_text.delta', 0, 'a '],
      ['response.reasoning_summary_text.delta', 1, ':2⟩'],
      ['response.reasoning_summary_text.delta', 0, '⟨cx'],
      ['response.output_item.done', undefined, undefined],
    ])
  })

  it('ends every text on completed, failed, incomplete and error', () => {
    for (const type of ['response.completed', 'response.failed', 'response.incomplete', 'error']) {
      const delta = ev({ type: 'response.output_text.delta', item_id: 'm', output_index: 0, content_index: 0, delta: 'x ⟨' }, 'response.output_text.delta')
      const out = restoreStream(delta + ev({ type, response: { id: 'r' } }, type), VAULT)
      expect(parseSse(out).map((e) => e.name), type).toEqual(['response.output_text.delta', 'response.output_text.delta', type])
    }
  })

  it('restores the arguments of a function call with the escaping JSON text needs, in deltas and in the done event alike', () => {
    const slots = [{ deltas: ['{"sql":"', 'SELECT ⟨c', 'x:3⟩', '"}'], tool: 0 }]
    const out = restoreStream(responses.build(slots), VAULT)
    const [args] = responses.read(out, slots)
    expect(JSON.parse(args!)).toEqual({ sql: `SELECT ${DB_URL}` })
  })
})

describe('Gemini', () => {
  it('keeps thought text apart from the answer', () => {
    const slots: Slot[] = [{ deltas: ['a ⟨cx', ':1⟩'], thought: true }, { deltas: [':2⟩ b'] }]
    const f = geminiFormat()
    const out = restoreStream(f.build(slots, [0, 1, 0]), VAULT)
    expect(f.read(out, slots)).toEqual([`a ${AWS}`, ':2⟩ b'])
  })

  it('sends a kept-back end in a candidate of its own before a finishReason that comes alone', () => {
    const f = geminiFormat({ finish: 'alone' })
    const slots = [{ deltas: ['x ⟨cx:'] }]
    const out = restoreStream(f.build(slots), VAULT)
    const events = data(out)
    expect(events.length).toBe(3)
    expect(events[1]).toEqual({ candidates: [{ content: { parts: [{ text: '⟨cx:' }], role: 'model' }, index: 0 }], modelVersion: 'gemini-test', responseId: 'resp-g' })
    expect(f.read(out, slots)).toEqual(['x ⟨cx:'])
  })

  it('reads two parts of one event as one text, in order', () => {
    const f = geminiFormat({ pairs: true })
    const slots = [{ deltas: ['a ⟨c', 'x:4⟩', ' b ⟨', 'cx:5⟩'] }]
    expect(f.read(restoreStream(f.build(slots), VAULT), slots)).toEqual([`a ${ODD} b ${GH}`])
  })

  it('sends a kept-back end before an error sent in place of the rest of the stream', () => {
    const part = (text: string): string => ev({ candidates: [{ content: { parts: [{ text }], role: 'model' }, index: 0 }] })
    const error = ev({ error: { code: 503, message: 'The model is overloaded.', status: 'UNAVAILABLE' } })
    const out = restoreStream(part('a ⟨cx:') + error, VAULT)
    expect(data(out).map((d) => d['candidates']?.[0].content.parts[0].text ?? d['error'].status)).toEqual(['a ', '⟨cx:', 'UNAVAILABLE'])
  })

  describe('as a JSON array', () => {
    const run = (stream: string): string => restoreAt(Buffer.from(stream), 'json-array', [])

    it('restores each element as it completes, and adds an element for a kept-back end before the array closes', () => {
      const f = geminiFormat({ array: true, finish: 'alone' })
      const slots = [{ deltas: ['one ⟨cx:1', '⟩ two ⟨'] }]
      const r = streamRestorer(VAULT, 'json-array')
      const stream = f.build(slots)
      const first = stream.indexOf('},\r\n{') + 1
      expect(r.push(stream.slice(0, first))).toBe(stream.slice(0, first).replace('one ⟨cx:1', 'one ')) // the first element, at once
      const out = stream.slice(0, first).replace('one ⟨cx:1', 'one ') + r.push(stream.slice(first)) + r.end()
      expect(f.read(out, slots)).toEqual([`one ${AWS} two ⟨`])
      expect(JSON.parse(out).length).toBe(4)
    })

    it('adds the element right before the closing bracket when no finishReason came', () => {
      const out = run('[{"candidates":[{"content":{"parts":[{"text":"a ⟨"}]},"index":0}]}\n]')
      expect(JSON.parse(out).map((e: any) => e.candidates[0].content.parts[0].text)).toEqual(['a ', '⟨'])
    })

    it('restores a reply that is not an array whole, at the end', () => {
      const err = '{"error":{"code":400,"message":"bad key ⟨cx:3⟩"}}'
      const r = streamRestorer(VAULT, 'json-array')
      expect(r.push(err)).toBe('')
      expect(JSON.parse(r.end()).error.message).toBe(`bad key ${DB_URL}`)
    })

    it('sends what came of an array cut short, kept-back ends included', () => {
      const element = (text: string): string => JSON.stringify({ candidates: [{ content: { parts: [{ text }] }, index: 0 }] })
      const added = JSON.stringify({ candidates: [{ content: { parts: [{ text: '⟨' }], role: 'model' }, index: 0 }] })
      // cut after a comma: the added element needs no comma of its own
      expect(run(`[${element('a ⟨')},\n`)).toBe(`[${element('a ')},\n${added}`)
      // cut right after an element: it does
      expect(run(`[${element('a ⟨')}`)).toBe(`[${element('a ')},\n${added}`)
      // cut inside an element: the added one goes before it, and what came of it goes out as it is
      expect(run(`[${element('a ⟨')},{"candid`)).toBe(`[${element('a ')},${added},\n{"candid`)
    })

    it('leaves strings and numbers between elements as they are, and reads brackets inside strings as text', () => {
      const stream = '[ "x]", 3, {"candidates":[{"content":{"parts":[{"text":"]⟨cx:1⟩}"}]},"index":0}]} ]'
      expect(run(stream)).toBe(stream.replace('⟨cx:1⟩', AWS))
    })
  })
})

describe('the formats end to end, at the level of the restorer', () => {
  /**
   * A long reply for each format: a text, and a tool call where the format streams one. Every
   * byte of it is a cut in the test below, once per run, so the cost grows with the square of
   * its length: a few kilobytes keep the test fast enough to run under mutation testing too.
   */
  function long(f: Format): { slots: Slot[]; order: number[] } {
    if (!hasTools(f)) {
      const slots: Slot[] = [{ deltas: every(LONG, 23) }, { deltas: every('Thinking of ⟨cx:2⟩ and ⟨cx:5⟩, not ⟨cx:13⟩.', 13), thought: true }]
      return { slots, order: inTurn(slots) }
    }
    const args = JSON.stringify({ path: '.env', content: 'AWS=⟨cx:1⟩\nDB="⟨cx:3⟩"\nODD=⟨cx:4⟩ fake ⟨cx:77⟩' })
    const slots: Slot[] = [{ deltas: every(LONG, 23) }, { deltas: every(args, 19), tool: 0 }]
    // the text and the tool call interleave where the format allows it
    const order = f === responses ? inTurn(slots) : slots.flatMap((s, i) => s.deltas.map((_, k) => [k * 100 + i, i] as const)).sort((a, b) => a[0] - b[0]).map(([, i]) => i)
    return { slots, order }
  }

  for (const f of FORMATS) {
    it(`${f.name}: the same output wherever a network chunk ends, at every byte`, () => {
      const { slots, order } = long(f)
      const stream = Buffer.from(f.build(slots, order))
      const whole = restoreAt(stream, f.framing, [])
      expect(f.read(whole, slots)).toEqual(expected(slots))
      expectOnlyStringsChanged(stream.toString(), whole)
      const wrong: number[] = []
      for (let k = 1; k < stream.length; k++) if (restoreAt(stream, f.framing, [k]) !== whole) wrong.push(k)
      expect(wrong).toEqual([])
      // and cut into many small chunks at once, so that every byte boundary is a cut in one of these runs
      for (let step = 1; step <= 37; step++) {
        const cuts = Array.from({ length: Math.floor((stream.length - step) / 37) + 1 }, (_, i) => step + i * 37).filter((c) => c < stream.length)
        expect(restoreAt(stream, f.framing, cuts), `every 37 bytes from ${step}`).toBe(whole)
      }
    }, 120_000)

    it(`${f.name}: a placeholder cut into deltas at every character`, () => {
      const text = 'a ⟨cx:4⟩ b ⟨cx:12⟩⟨cx:2⟩ c ⟨cx:99⟩ d'
      const tool = (t: string): string => JSON.stringify({ v: t })
      const check = (deltas: string[]): void => {
        const slots: Slot[] = [{ deltas }]
        if (hasTools(f)) slots.push({ deltas: cut(tool(text), deltas.slice(0, -1).map((_, i) => deltas.slice(0, i + 1).join('').length + 8)), tool: 0 })
        const out = restoreAt(Buffer.from(f.build(slots)), f.framing, [])
        expect(f.read(out, slots), JSON.stringify(deltas)).toEqual(expected(slots))
      }
      for (let c = 0; c <= text.length; c++) check(cut(text, [c]))
      check(every(text, 1))
      // three pieces: both cuts inside or around the first placeholder
      for (let a = 1; a < 11; a++) for (let b = a; b < 11; b++) check(cut(text, [a, b]))
    }, 60_000)

    it(`${f.name}: a stream with no placeholder comes out byte for byte, however it is cut`, () => {
      const slots: Slot[] = hasTools(f) ? [{ deltas: every('plain text, café 😀 "quoted" \\ ⟩ and ⟨ ...', 5) }, { deltas: every('{"a":"\\u00e9\\/"}', 3), tool: 0 }] : [{ deltas: every('plain text, café 😀 "quoted" \\', 5) }]
      const stream = Buffer.from(f.build(slots).replace('⟨', '<'))
      for (let step = 1; step <= 23; step++) {
        const cuts = Array.from({ length: Math.ceil(stream.length / 23) }, (_, i) => step + i * 23).filter((c) => c < stream.length)
        expect(restoreAt(stream, f.framing, cuts), `every 23 bytes from ${step}`).toBe(stream.toString())
      }
    })
  }

  it('anthropic, with a byte order mark: kept, whatever byte a chunk ends at', () => {
    const slots = [{ deltas: ['x ⟨cx', ':1⟩'] }]
    const stream = Buffer.from('\uFEFF' + anthropic.build(slots))
    const whole = restoreAt(stream, 'sse', [])
    expect(whole.startsWith('\uFEFF')).toBe(true)
    expect(anthropic.read(whole, slots)).toEqual([`x ${AWS}`])
    for (let k = 1; k < 12; k++) expect(restoreAt(stream, 'sse', [k]), `cut at ${k}`).toBe(whole)
  })
})

describe('random texts, secrets and chunking', () => {
  /** A small seeded generator, so a failure can be replayed. */
  function rng(seed: number): () => number {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
  }

  it('the client gets the upstream text with each placeholder replaced, in every format (1,000 streams)', () => {
    const rand = rng(20261208)
    const int = (n: number): number => Math.floor(rand() * n)
    const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!
    const CHARS = ['a', 'b', 'Z', '0', ' ', '\n', '\t', '"', '\\', '/', 'é', '€', '日', '😀', '\u2028', '\u0001', '⟨', '⟩', 'c', 'x', ':', '1']
    const formats = [...FORMATS, geminiFormat({ finish: 'alone' }), geminiFormat({ pairs: true }), geminiFormat({ array: true, finish: 'alone', pairs: true })]
    for (let n = 0; n < 1000; n++) {
      const size = 1 + int(14)
      const vault = new Map(Array.from({ length: size }, (_, i): [string, string] => [`⟨cx:${i + 1}⟩`, Array.from({ length: 1 + int(12) }, () => pick(CHARS)).join('')]))
      const text = (): string =>
        Array.from({ length: int(14) }, () =>
          pick([
            () => Array.from({ length: 1 + int(6) }, () => pick(CHARS)).join(''),
            () => `⟨cx:${1 + int(size)}⟩`,
            () => `⟨cx:${1 + int(size)}⟩`,
            () => `⟨cx:${size + 1 + int(90)}⟩`,
            () => pick(['⟨', '⟨c', '⟨cx', '⟨cx:', `⟨cx:${1 + int(size)}`, '⟩', 'cx:1⟩']),
          ])(),
        ).join('')
      const f = pick(formats)
      const pieces = (t: string): string[] => {
        const cuts = [...new Set(Array.from({ length: int(t.length + 1) }, () => int(t.length + 1)))].sort((a, b) => a - b)
        return cut(t, cuts)
      }
      const slots: Slot[] = [{ deltas: pieces(text()) }]
      if (hasTools(f)) for (let t = 0; t < int(3); t++) slots.push({ deltas: pieces(JSON.stringify({ content: text() })), tool: t })
      else if (rand() < 0.5) slots.push({ deltas: pieces(text()), thought: true })
      if (f === chat && rand() < 0.5) slots.push({ deltas: pieces(text()), choice: 1 })
      const left = slots.map((s) => s.deltas.length)
      const order: number[] = []
      for (let k = left.reduce((a, b) => a + b, 0); k > 0; k--) {
        let i = int(slots.length)
        while (left[i] === 0) i = (i + 1) % slots.length
        left[i]!--
        order.push(i)
      }
      const stream = Buffer.from(f.build(slots, order))
      const cuts = [...new Set(Array.from({ length: int(12) }, () => 1 + int(stream.length - 1)))].sort((a, b) => a - b)
      const label = `stream ${n} (${f.name})`
      const out = restoreAt(stream, f.framing, cuts, vault)
      expect(f.read(out, slots), label).toEqual(expected(slots, vault))
      expect(out, label).toBe(restoreAt(stream, f.framing, [], vault))
      slots.forEach((s, i) => {
        if (s.tool !== undefined) expect(JSON.parse(f.read(out, slots)[i]!).content, label).toBe(restoredText(JSON.parse(s.deltas.join('')).content, vault, false))
      })
    }
  }, 120_000)
})

describe('events of a shape that is none of the four formats', () => {
  const t = (text: string, key = 't'): string => ev({ [key]: text })
  const said = (out: string): string[] => data(out).map((d) => Object.values(d)[0] as string)

  it('pass at once and as they came when nothing in them could start a placeholder', () => {
    const r = streamRestorer(VAULT, 'sse')
    const raw = 'data: {"t":"caf\\u00e9 \\/ ok","n":1.10}\n\n'
    expect(r.push(raw)).toBe(raw)
    expect(r.push(t('whole ⟨cx:1⟩'))).toBe(t(`whole ${AWS}`))
  })

  it('are held from the one that ends in the start of a placeholder until it is complete, then restored together', () => {
    const r = streamRestorer(VAULT, 'sse')
    expect(said(r.push(t('a')))).toEqual(['a'])
    expect(r.push(t('b ⟨cx'))).toBe('')
    expect(r.push(t('other', 'u'))).toBe('') // held too, to keep the order
    expect(r.push(': comment\n\n')).toBe('')
    expect(said(r.push(t(':1⟩ c')))).toEqual([`b ${AWS}`, 'other', ' c'])
  })

  it('are let go unchanged once the held start cannot become a placeholder, or at the end', () => {
    const r = streamRestorer(VAULT, 'sse')
    expect(r.push(t('b ⟨cx:1'))).toBe('')
    expect(said(r.push(t('3⟩')))).toEqual(['b ⟨cx:1', '3⟩'])
    expect(r.push(t('c ⟨'))).toBe('')
    expect(said(r.end())).toEqual(['c ⟨'])
  })

  it('are held 256 at most: past that they go out with the open start left as it is', () => {
    const r = streamRestorer(VAULT, 'sse')
    expect(r.push(t('a ⟨cx'))).toBe('')
    let out = ''
    for (let i = 0; i < 254; i++) out += r.push(t(`x${i}`, 'u'))
    expect(out).toBe('')
    out = r.push(t('x254', 'u'))
    expect(said(out).length).toBe(256)
    expect(said(out)[0]).toBe('a ⟨cx')
    expect(r.push(t(':1⟩'))).toBe(t(':1⟩')) // too late to join: it is restored as it stands
  })

  it('wait behind a held one along with events of the known formats, in order', () => {
    const r = streamRestorer(VAULT, 'sse')
    expect(r.push(t('b ⟨cx'))).toBe('')
    expect(r.push(aDelta('known ⟨cx:1⟩'))).toBe('')
    const out = r.push(t(':2⟩'))
    expect(data(out).map((d) => d['t'] ?? d['delta'].text)).toEqual([`b ${PEM}`, `known ${AWS}`, ''])
  })
})

describe('the event stream itself', () => {
  it('reads lines ended by \\r alone, and a \\r\\n cut between two chunks', () => {
    const cr = 'data: {"t":"⟨cx:1⟩"}\r\rdata: {"t":"b"}\r\r'
    expect(restoreStream(cr, VAULT)).toBe(cr.replace('⟨cx:1⟩', AWS))
    const r = streamRestorer(VAULT, 'sse')
    expect(r.push('data: {"t":"⟨cx:1⟩"}\r')).toBe('')
    expect(r.push('\n\r')).toBe('')
    expect(r.push('\n')).toBe(`data: {"t":"${AWS}"}\r\n\r\n`)
  })

  it('reads an event the stream did not end with a blank line, and a stream that is empty', () => {
    expect(restoreStream('data: {"t":"⟨cx:1⟩"}', VAULT)).toBe(`data: {"t":"${AWS}"}`)
    expect(restoreStream('', VAULT)).toBe('')
    // an Anthropic delta at the very end, unterminated: nothing is kept back
    expect(deltas(restoreStream(aDelta('a ⟨cx:1').trimEnd(), VAULT) + '\n\n')).toEqual(['a ⟨cx:1'])
  })

  it('sends a kept-back end before an unterminated event that is not data, and after a stream that just ends', () => {
    expect(restoreStream(aDelta('a ⟨') + ': bye', VAULT)).toBe(aDelta('a ') + aDelta('⟨') + ': bye')
    expect(restoreStream(aDelta('a ⟨'), VAULT)).toBe(aDelta('a ') + aDelta('⟨'))
  })

  it('restores each data line of an event with several, and leaves comments and other fields alone', () => {
    const stream = ': keep-alive\nid: 7\nretry: 100\nevent: x\ndata: first ⟨cx:1⟩\ndata: second ⟨cx:3⟩\n\n'
    expect(restoreStream(stream, VAULT)).toBe(stream.replace('⟨cx:1⟩', AWS).replace('⟨cx:3⟩', JSON.stringify(DB_URL).slice(1, -1)))
  })

  it('keeps the bytes of a character cut between two chunks for the next one', () => {
    const event = Buffer.from(aDelta('€😀 ⟨cx:1⟩'))
    const at = event.indexOf(Buffer.from('😀'))
    for (let k = at - 2; k < at + 4; k++) expect(restoreAt(event, 'sse', [k]), `cut at ${k}`).toBe(aDelta(`€😀 ${AWS}`))
  })
})

// The JSON array reader must find the element boundaries from text only, so these run one array
// with strings full of brackets, quotes and escapes at every cut.
describe('the JSON array form, cut at every byte', () => {
  it('finds each element whatever its strings hold', () => {
    const slots = [{ deltas: ['{[ "quoted" \\ ⟨cx', ':1⟩ ]} \\"', ' end'] }]
    const stream = Buffer.from(geminiArray.build(slots))
    const whole = restoreAt(stream, 'json-array', [])
    expect(geminiArray.read(whole, slots)).toEqual([`{[ "quoted" \\ ${AWS} ]} \\" end`])
    for (let k = 1; k < stream.length; k++) expect(restoreAt(stream, 'json-array', [k]), `cut at ${k}`).toBe(whole)
  })
})
