// Stand-ins for the four streaming formats a model API answers in, for the --reversible tests:
// each builds the stream an upstream would send for a set of growing texts, and reads a stream
// back the way a client does, checking on the way that it is well formed (no delta after its
// block, choice or item has ended, event names that match their type, whole texts that agree
// with the deltas).
import { expect } from 'vitest'
import type { Framing } from '../src/restore.js'

/** One text that grows across events: a content block, a choice's content, a tool call's arguments. */
export interface Slot {
  deltas: string[]
  /** A tool call: its deltas join into JSON text. The number is its index within the choice. */
  tool?: number
  /** OpenAI chat and Gemini: which choice or candidate. */
  choice?: number
  /** Gemini: a thought part. */
  thought?: boolean
}

export interface Format {
  name: string
  framing: Framing
  /** The request path the client calls. */
  path: string
  /** The request body that carries `text` as the user's message. */
  request(text: string): unknown
  /** The user's text, as the upstream received it. */
  said(body: Record<string, any>): string
  /** The upstream's stream. `order` lists which slot's next delta comes next (all of them, in order). */
  build(slots: Slot[], order?: number[]): string
  /** What a client makes of a stream: each slot's text. */
  read(stream: string, slots: Slot[]): string[]
}

/** The order in which slots stream when each one finishes before the next starts. */
export const inTurn = (slots: Slot[]): number[] => slots.flatMap((s, i) => s.deltas.map(() => i))

export interface SseEvent {
  name: string | null
  data: string
}

/** Events as an SSE client reads them (line ends \n, \r\n or \r; a field's one leading space dropped). */
export function parseSse(text: string): SseEvent[] {
  const out: SseEvent[] = []
  let name: string | null = null
  let data: string[] = []
  for (const line of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    if (line === '') {
      if (data.length) out.push({ name, data: data.join('\n') })
      name = null
      data = []
      continue
    }
    if (line.startsWith(':')) continue
    const i = line.indexOf(':')
    const field = i < 0 ? line : line.slice(0, i)
    const value = i < 0 ? '' : line.slice(i + 1).replace(/^ /, '')
    if (field === 'event') name = value
    else if (field === 'data') data.push(value)
  }
  return out
}

function slotOf(slots: Slot[], match: (s: Slot) => boolean): number {
  const i = slots.findIndex(match)
  expect(i, 'a delta for a text the stream never had').toBeGreaterThanOrEqual(0)
  return i
}

export const anthropic: Format = {
  name: 'anthropic',
  framing: 'sse',
  path: '/v1/messages',
  request: (text) => ({ model: 'claude-test', max_tokens: 100, stream: true, messages: [{ role: 'user', content: text }] }),
  said: (b) => b.messages[0].content,
  build(slots, order = inTurn(slots)) {
    const ev = (o: Record<string, unknown>): string => `event: ${String(o['type'])}\ndata: ${JSON.stringify(o)}\n\n`
    let out = ev({ type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: 'claude-test', stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } })
    const next = slots.map(() => 0)
    const start = (i: number): string =>
      ev({ type: 'content_block_start', index: i, content_block: slots[i]!.tool === undefined ? { type: 'text', text: '' } : { type: 'tool_use', id: `toolu_${i}`, name: 'write_file', input: {} } })
    slots.forEach((s, i) => {
      if (s.deltas.length === 0) out += start(i) + ev({ type: 'content_block_stop', index: i })
    })
    order.forEach((i, n) => {
      const s = slots[i]!
      if (next[i] === 0) out += start(i)
      const piece = s.deltas[next[i]++]!
      out += ev({ type: 'content_block_delta', index: i, delta: s.tool === undefined ? { type: 'text_delta', text: piece } : { type: 'input_json_delta', partial_json: piece } })
      if (next[i] === s.deltas.length) out += ev({ type: 'content_block_stop', index: i })
      if (n === 0) out += 'event: ping\ndata: {"type": "ping"}\n\n' // as the API writes it, with a space
    })
    out += ev({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 42 } })
    return out + ev({ type: 'message_stop' })
  },
  read(stream, slots) {
    const texts = slots.map(() => '')
    const stopped = new Set<number>()
    let ended = false
    for (const e of parseSse(stream)) {
      const d = JSON.parse(e.data)
      expect(ended, 'an event after message_stop').toBe(false)
      expect(e.name, 'the SDK dispatches on the event name: it must match the type').toBe(d.type)
      if (d.type === 'content_block_start') texts[d.index] += d.content_block.text ?? ''
      if (d.type === 'content_block_delta') {
        expect(stopped.has(d.index), `a delta for block ${d.index} after its content_block_stop`).toBe(false)
        const tool = slots[d.index]!.tool !== undefined
        expect(d.delta.type).toBe(tool ? 'input_json_delta' : 'text_delta')
        texts[d.index] += tool ? d.delta.partial_json : d.delta.text
      }
      if (d.type === 'content_block_stop') stopped.add(d.index)
      if (d.type === 'message_stop') ended = true
    }
    expect(ended, 'the stream ends with message_stop').toBe(true)
    return texts
  },
}

const CHAT_BASE = { id: 'chatcmpl-1', object: 'chat.completion.chunk', created: 1700000000, model: 'gpt-test', system_fingerprint: 'fp_1' }

export const chat: Format = {
  name: 'openai chat',
  framing: 'sse',
  path: '/v1/chat/completions',
  request: (text) => ({ model: 'gpt-test', stream: true, messages: [{ role: 'user', content: text }] }),
  said: (b) => b.messages[0].content,
  build(slots, order = inTurn(slots)) {
    const chunk = (choices: unknown[], extra: Record<string, unknown> = {}): string => `data: ${JSON.stringify({ ...CHAT_BASE, choices, ...extra })}\n\n`
    const choices = [...new Set(slots.map((s) => s.choice ?? 0))]
    let out = choices.map((c) => chunk([{ index: c, delta: { role: 'assistant', content: '' }, logprobs: null, finish_reason: null }])).join('')
    const next = slots.map(() => 0)
    for (const i of order) {
      const s = slots[i]!
      const piece = s.deltas[next[i]++]!
      const delta =
        s.tool === undefined
          ? { content: piece }
          : { tool_calls: [next[i] === 1 ? { index: s.tool, id: `call_${s.tool}`, type: 'function', function: { name: 'write_file', arguments: piece } } : { index: s.tool, function: { arguments: piece } }] }
      out += chunk([{ index: s.choice ?? 0, delta, logprobs: null, finish_reason: null }])
    }
    for (const c of choices) {
      const tools = slots.some((s) => (s.choice ?? 0) === c && s.tool !== undefined)
      out += chunk([{ index: c, delta: {}, logprobs: null, finish_reason: tools ? 'tool_calls' : 'stop' }])
    }
    out += chunk([], { usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 } })
    return out + 'data: [DONE]\n\n'
  },
  read(stream, slots) {
    const texts = slots.map(() => '')
    const finished = new Set<number>()
    let done = false
    for (const e of parseSse(stream)) {
      expect(done, 'an event after [DONE]').toBe(false)
      if (e.data === '[DONE]') {
        done = true
        continue
      }
      const d = JSON.parse(e.data)
      expect([d.id, d.object, d.model]).toEqual([CHAT_BASE.id, CHAT_BASE.object, CHAT_BASE.model])
      for (const c of d.choices) {
        expect(finished.has(c.index), `a delta for choice ${c.index} after its finish_reason`).toBe(false)
        if (typeof c.delta.content === 'string' && c.delta.content !== '') texts[slotOf(slots, (s) => (s.choice ?? 0) === c.index && s.tool === undefined)] += c.delta.content
        for (const t of c.delta.tool_calls ?? []) texts[slotOf(slots, (s) => (s.choice ?? 0) === c.index && s.tool === t.index)] += t.function.arguments
        if (c.finish_reason) finished.add(c.index)
      }
    }
    expect(done, 'the stream ends with [DONE]').toBe(true)
    return texts
  },
}

/** What the Responses stand-in echoes as `instructions` in its first and last events. */
export const INSTRUCTIONS = (body: Record<string, any>): string => body['instructions'] ?? ''

const itemText = (it: Record<string, any>): string => (it.type === 'function_call' ? it.arguments : it.content.map((c: { text: string }) => c.text).join(''))

export function responsesFormat(instructions = ''): Format {
  return {
    name: 'openai responses',
    framing: 'sse',
    path: '/v1/responses',
    request: (text) => ({ model: 'gpt-test', stream: true, instructions: instructions || undefined, input: text }),
    said: (b) => b.input,
    build(slots, order = inTurn(slots)) {
      let seq = 0
      const ev = (o: Record<string, unknown>): string => `event: ${String(o['type'])}\ndata: ${JSON.stringify({ ...o, sequence_number: seq++ })}\n\n`
      const full = slots.map((s) => s.deltas.join(''))
      const item = (i: number, done: boolean): Record<string, unknown> =>
        slots[i]!.tool !== undefined
          ? { id: `fc_${i}`, type: 'function_call', status: done ? 'completed' : 'in_progress', arguments: done ? full[i] : '', call_id: `call_${i}`, name: 'write_file' }
          : { id: `msg_${i}`, type: 'message', status: done ? 'completed' : 'in_progress', role: 'assistant', content: done ? [{ type: 'output_text', text: full[i], annotations: [] }] : [] }
      const response = (status: string, output: unknown[]): Record<string, unknown> => ({ id: 'resp_1', object: 'response', created_at: 1, status, model: 'gpt-test', instructions, output })
      const open = (i: number): string => {
        const text = slots[i]!.tool === undefined
        return (
          ev({ type: 'response.output_item.added', output_index: i, item: item(i, false) }) +
          (text ? ev({ type: 'response.content_part.added', item_id: `msg_${i}`, output_index: i, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } }) : '')
        )
      }
      const close = (i: number): string => {
        const text = slots[i]!.tool === undefined
        return (
          (text
            ? ev({ type: 'response.output_text.done', item_id: `msg_${i}`, output_index: i, content_index: 0, text: full[i], logprobs: [] }) +
              ev({ type: 'response.content_part.done', item_id: `msg_${i}`, output_index: i, content_index: 0, part: { type: 'output_text', text: full[i], annotations: [] } })
            : ev({ type: 'response.function_call_arguments.done', item_id: `fc_${i}`, output_index: i, arguments: full[i] })) +
          ev({ type: 'response.output_item.done', output_index: i, item: item(i, true) })
        )
      }
      let out = ev({ type: 'response.created', response: response('in_progress', []) })
      const next = slots.map(() => 0)
      slots.forEach((s, i) => {
        if (s.deltas.length === 0) out += open(i) + close(i)
      })
      for (const i of order) {
        const s = slots[i]!
        if (next[i] === 0) out += open(i)
        const delta = s.deltas[next[i]++]!
        out += ev(s.tool === undefined ? { type: 'response.output_text.delta', item_id: `msg_${i}`, output_index: i, content_index: 0, delta, logprobs: [] } : { type: 'response.function_call_arguments.delta', item_id: `fc_${i}`, output_index: i, delta })
        if (next[i] === s.deltas.length) out += close(i)
      }
      return out + ev({ type: 'response.completed', response: response('completed', slots.map((_, i) => item(i, true))) })
    },
    read(stream, slots) {
      const texts = slots.map(() => '')
      const closed = new Set<number>()
      let completed = false
      for (const e of parseSse(stream)) {
        const d = JSON.parse(e.data)
        expect(completed, 'an event after response.completed').toBe(false)
        expect(e.name).toBe(d.type)
        // every event that carries the whole text again must agree with what was streamed
        if (d.type.endsWith('.delta')) {
          expect(closed.has(d.output_index), `a delta for item ${d.output_index} after its done event`).toBe(false)
          texts[d.output_index] += d.delta
        } else if (d.type === 'response.output_text.done') {
          expect(d.text).toBe(texts[d.output_index])
          closed.add(d.output_index)
        } else if (d.type === 'response.function_call_arguments.done') {
          expect(d.arguments).toBe(texts[d.output_index])
          closed.add(d.output_index)
        } else if (d.type === 'response.content_part.done') expect(d.part.text).toBe(texts[d.output_index])
        else if (d.type === 'response.output_item.done') expect(itemText(d.item)).toBe(texts[d.output_index])
        else if (d.type === 'response.completed') {
          d.response.output.forEach((it: Record<string, any>, i: number) => expect(itemText(it), `completed, item ${i}`).toBe(texts[i]))
          completed = true
        }
      }
      expect(completed, 'the stream ends with response.completed').toBe(true)
      return texts
    },
  }
}

export const responses = responsesFormat()

/**
 * Gemini. `finish`: whether a candidate's finishReason rides on its last delta (as the API
 * usually sends it) or comes in an event of its own with no text. `array`: the JSON array form
 * (no alt=sse) instead of SSE. `pairs`: two deltas in a row of one candidate go in one event,
 * as two parts.
 */
export function geminiFormat(opts: { array?: boolean; finish?: 'with-last' | 'alone'; pairs?: boolean } = {}): Format {
  const { array = false, finish = 'with-last', pairs = false } = opts
  return {
    name: `gemini${array ? ' (JSON array)' : ''}${finish === 'alone' ? ', finish alone' : ''}${pairs ? ', two parts per event' : ''}`,
    framing: array ? 'json-array' : 'sse',
    path: `/v1beta/models/gemini-test:streamGenerateContent${array ? '' : '?alt=sse'}`,
    request: (text) => ({ contents: [{ role: 'user', parts: [{ text }] }] }),
    said: (b) => b.contents[0].parts[0].text,
    build(slots, order = inTurn(slots)) {
      const events: Array<Record<string, unknown>> = []
      const next = slots.map(() => 0)
      const usage = (n: number): Record<string, unknown> => ({ usageMetadata: { promptTokenCount: 3, totalTokenCount: 3 + n }, modelVersion: 'gemini-test', responseId: 'resp-g' })
      const lastOf = new Map<number, number>()
      order.forEach((i, n) => lastOf.set(slots[i]!.choice ?? 0, n))
      for (let n = 0; n < order.length; n++) {
        const k = slots[order[n]!]!.choice ?? 0
        const parts: unknown[] = []
        let m = n
        // with `pairs`, the next delta of the same candidate rides in the same event
        for (; m < order.length && (m === n || (pairs && m === n + 1 && (slots[order[m]!]!.choice ?? 0) === k)); m++) {
          const s = slots[order[m]!]!
          const text = s.deltas[next[order[m]!]!++]!
          parts.push(s.thought ? { text, thought: true } : { text })
        }
        const fin = finish === 'with-last' && lastOf.get(k)! < m ? { finishReason: 'STOP' } : {}
        events.push({ candidates: [{ content: { parts, role: 'model' }, ...fin, index: k }], ...usage(n) })
        n = m - 1
      }
      if (finish === 'alone') for (const k of new Set(slots.map((s) => s.choice ?? 0))) events.push({ candidates: [{ finishReason: 'STOP', index: k }], ...usage(order.length) })
      return array ? '[' + events.map((e) => JSON.stringify(e, null, 2)).join(',\r\n') + ']' : events.map((e) => `data: ${JSON.stringify(e)}\r\n\r\n`).join('')
    },
    read(stream, slots) {
      const events: Array<Record<string, any>> = array ? JSON.parse(stream) : parseSse(stream).map((e) => JSON.parse(e.data))
      const texts = slots.map(() => '')
      const finished = new Set<number>()
      for (const d of events) {
        for (const c of d['candidates']) {
          expect(finished.has(c.index), `text for candidate ${c.index} after its finishReason`).toBe(false)
          for (const p of c.content?.parts ?? []) texts[slotOf(slots, (s) => (s.choice ?? 0) === c.index && !!s.thought === !!p.thought)] += p.text
          if (c.finishReason) finished.add(c.index)
        }
      }
      expect(finished.size, 'every candidate finished').toBe(new Set(slots.map((s) => s.choice ?? 0)).size)
      return texts
    },
  }
}

export const gemini = geminiFormat()
export const geminiArray = geminiFormat({ array: true })

/** The four formats, Gemini in both of its stream forms. */
export const FORMATS: Format[] = [anthropic, chat, responses, gemini, geminiArray]

/** Whether a format can carry tool calls as streamed JSON text. */
export const hasTools = (f: Format): boolean => f.framing === 'sse' && !f.name.startsWith('gemini')

/** Cut `text` into deltas at the given positions. */
export function cut(text: string, at: number[]): string[] {
  const points = [0, ...at, text.length]
  return points.slice(1).map((p, i) => text.slice(points[i]!, p))
}

/** Cut `text` into deltas of `n` characters (the last may be shorter). */
export const every = (text: string, n: number): string[] => cut(text, Array.from({ length: Math.ceil(text.length / n) - 1 }, (_, i) => (i + 1) * n))

/** The text a client should end up with: each placeholder of the vault replaced, escaped once more inside tool arguments. */
export function restoredText(text: string, vault: Map<string, string>, tool: boolean): string {
  return text.replace(/⟨cx:\d+⟩/g, (m) => {
    const v = vault.get(m)
    return v === undefined ? m : tool ? JSON.stringify(v).slice(1, -1) : v
  })
}
