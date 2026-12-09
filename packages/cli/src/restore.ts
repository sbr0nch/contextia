// Restoring the values of --reversible placeholders in a reply, as the reply streams.
//
// In --reversible mode each secret in a request is replaced with a placeholder (⟨cx:1⟩) and the
// value is kept in a vault that lives as long as that one request. On the way back every
// placeholder of that vault is replaced with its value, so the agent can work with it. A
// placeholder the vault does not hold is left as it is.
//
// A streamed reply is restored as it arrives. A model streams its text in small deltas and a
// placeholder is several tokens long, so it can arrive cut across deltas (`⟨cx`, `:1`, `⟩`), and a
// network chunk can end anywhere, even inside a character. Events are read whole: an SSE client
// acts on an event only when its blank line arrives, so waiting for it costs the client nothing.
// Each text that grows across events (a content block, a choice's text, a tool call's arguments)
// is restored on its own. The end of a delta that could still become a placeholder is kept back
// and put in front of the next delta of the same text. When that text ends (its block, its choice
// or the stream) and a kept-back end is still waiting, it goes out in an event of its own, just
// before the event that ends it. Everything else is copied as the upstream wrote it.
//
// The four stream formats an LLM client reads are known by their events: Anthropic Messages,
// OpenAI Chat Completions, OpenAI Responses and Gemini. An event of any other shape cannot be
// cut that way, because where its texts grow and end is not known: from an event that ends in
// the start of a placeholder, events are held whole until the placeholder is complete or cannot
// be one, then restored together and sent.

import { childPath, indexJson, patchJson, type JsonIndex } from './json.js'

/** A placeholder as the proxy writes it. Only those in the request's vault are restored. */
const PLACEHOLDER = /⟨cx:\d+⟩/g

/** The first character of a placeholder, as it can appear in JSON text: as it is, or escaped. */
const MAY_BEGIN = /⟨|\\u27[eE]8/

/**
 * Restore original values in the LLM's response (reversible mode).
 *
 * `jsonEscaped` is for a reply that is JSON, or SSE lines of JSON: the token sits
 * inside a JSON string, so a value with a newline, a quote or a backslash has to
 * go back escaped or the reply stops parsing.
 */
export function detokenize(text: string, vault: Map<string, string>, jsonEscaped = false): string {
  let out = text
  for (const [token, original] of vault) {
    const value = jsonEscaped ? JSON.stringify(original).slice(1, -1) : original
    out = out.split(token).join(value)
  }
  return out
}

/**
 * How a value is written back. `text`: inside a JSON string. `json`: inside a JSON string that
 * holds JSON text itself (a tool call's arguments), so it is escaped once more.
 */
type Kind = 'text' | 'json'

function escapeFor(value: string, kind: Kind): string {
  const once = JSON.stringify(value).slice(1, -1)
  return kind === 'json' ? JSON.stringify(once).slice(1, -1) : once
}

const kindOf = (key: string | number): Kind => (key === 'arguments' || key === 'partial_json' ? 'json' : 'text')

const ESCAPED: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }

/**
 * The text of a JSON string's content (what sits between its quotes, as written), and where each
 * character of the text starts in the content. `at` is null when the two are the same.
 */
function decodeContent(raw: string): { text: string; at: number[] | null } {
  if (!raw.includes('\\')) return { text: raw, at: null }
  let text = ''
  const at: number[] = []
  for (let i = 0; i < raw.length; ) {
    at.push(i)
    if (raw[i] === '\\') {
      const e = raw[i + 1]!
      if (e === 'u') {
        text += String.fromCharCode(parseInt(raw.slice(i + 2, i + 6), 16))
        i += 6
      } else {
        text += ESCAPED[e]
        i += 2
      }
    } else {
      text += raw[i]
      i++
    }
  }
  at.push(raw.length)
  return { text, at }
}

/** The vault of one request, with every beginning of each of its placeholders. */
class Placeholders {
  private readonly starts = new Set<string>()
  private longest = 0

  constructor(readonly vault: Map<string, string>) {
    for (const key of vault.keys()) {
      for (let n = 1; n < key.length; n++) this.starts.add(key.slice(0, n))
      this.longest = Math.max(this.longest, key.length)
    }
  }

  /**
   * Where the end of `text` that could still grow into one of the vault's placeholders begins,
   * or text.length when there is none. Only a `⟨` begins a placeholder, so the last one is the
   * only candidate.
   */
  openAt(text: string): number {
    const k = text.lastIndexOf('⟨')
    return k >= 0 && text.length - k < this.longest && this.starts.has(text.slice(k)) ? k : text.length
  }

  /**
   * `raw` is the content of a JSON string as the upstream wrote it. Returns it with the vault's
   * placeholders replaced by their values (escaped for where they go) and everything else as
   * written. With `hold`, the end that could still become a placeholder is returned apart,
   * as written, instead.
   */
  restore(raw: string, kind: Kind, hold: boolean): [string, string] {
    const { text, at } = decodeContent(raw)
    if (!text.includes('⟨')) return [raw, '']
    const pos = (i: number): number => (at === null ? i : at[i]!)
    const cut = hold ? this.openAt(text) : text.length
    let out = ''
    let from = 0
    for (const m of text.slice(0, cut).matchAll(PLACEHOLDER)) {
      const value = this.vault.get(m[0])
      if (value === undefined) continue
      out += raw.slice(pos(from), pos(m.index)) + escapeFor(value, kind)
      from = m.index + m[0].length
    }
    return [out + raw.slice(pos(from), pos(cut)), raw.slice(pos(cut))]
  }
}

/** An event the restorer adds: a kept-back end that never became a placeholder, at the end of its text. */
export interface Synthetic {
  /** The SSE event name, or null for an event with no `event:` line. */
  name: string | null
  payload: string
}

/** A string of an event that is a delta of a growing text. */
interface Piece {
  path: string
  /** Which text it grows: a content block, a choice's content, a tool call's arguments. */
  place: string
  kind: Kind
  /** An event of the same stream that carries `text` as the next delta of this place, and nothing else. */
  alone: (text: string) => Synthetic
}

interface Reading {
  pieces: Piece[]
  /** The places this event ends, once its own pieces are in; null when it ends none. */
  ends: ((place: string) => boolean) | null
}

const all = (): boolean => true
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const at = (...keys: Array<string | number>): string => keys.reduce<string>((p, k) => childPath(p, k), '')

// Left as written, in every format. The thinking of a Claude model is signed: the API refuses a
// thinking block that changed, and the proxy never reads one on the way up (`isOpaque` in
// proxy.ts), so a value restored into it would go back upstream in the next request as it is.
// Signatures hold no text.
const SIGNED = new Set(['thinking', 'redacted_thinking', 'thinking_delta', 'signature_delta'])
const leftAlone = (container: Record<string, unknown> | unknown[], key: string | number): boolean =>
  key === 'signature' || (!Array.isArray(container) && SIGNED.has(container['type'] as string))

/** Every string of a parsed event: its path (as json.ts writes paths), the object or array it is in, and its key. */
function* stringsOf(value: unknown, path = ''): Generator<[string, Record<string, unknown> | unknown[], string | number]> {
  if (!value || typeof value !== 'object') return
  const o = value as Record<string | number, unknown>
  for (const key of Array.isArray(value) ? value.map((_, i) => i) : Object.keys(o)) {
    const v = o[key]
    const p = childPath(path, key)
    if (typeof v === 'string') yield [p, value as Record<string, unknown> | unknown[], key]
    else yield* stringsOf(v, p)
  }
}

// Anthropic Messages: text_delta and input_json_delta grow the content block at `index`;
// content_block_stop ends it, message_delta, message_stop and error end them all.
const ANTHROPIC = new Set(['message_start', 'content_block_start', 'content_block_delta', 'content_block_stop', 'message_delta', 'message_stop', 'ping', 'error'])

function readAnthropic(o: Record<string, unknown>, name: string | null): Reading {
  const place = `a\u0000${String(o['index'])}`
  const alone =
    (kind: Kind) =>
    (text: string): Synthetic => ({
      name: name === null ? null : 'content_block_delta',
      payload: JSON.stringify({
        type: 'content_block_delta',
        index: o['index'],
        delta: kind === 'json' ? { type: 'input_json_delta', partial_json: text } : { type: 'text_delta', text },
      }),
    })
  const pieces: Piece[] = []
  const d = o['delta']
  if (o['type'] === 'content_block_delta' && isObj(d) && !SIGNED.has(d['type'] as string)) {
    if (typeof d['text'] === 'string') pieces.push({ path: at('delta', 'text'), place, kind: 'text', alone: alone('text') })
    if (typeof d['partial_json'] === 'string') pieces.push({ path: at('delta', 'partial_json'), place, kind: 'json', alone: alone('json') })
  }
  // a text block can start with text of its own; it is the first piece of the same text
  const b = o['content_block']
  if (o['type'] === 'content_block_start' && isObj(b) && b['type'] === 'text' && typeof b['text'] === 'string') {
    pieces.push({ path: at('content_block', 'text'), place, kind: 'text', alone: alone('text') })
  }
  const ends = o['type'] === 'content_block_stop' ? (p: string) => p === place : o['type'] === 'message_delta' || o['type'] === 'message_stop' || o['type'] === 'error' ? all : null
  return { pieces, ends }
}

// OpenAI Responses: every `*.delta` event grows the text of its item (output_index or item_id),
// content part and summary part; the matching `*.done` ends it, output_item.done ends every text
// of its item, and completed, failed and incomplete end them all. The `done` events and the
// final response carry the whole text again, and are restored like any other string.
const RESPONSE_ENDS = new Set(['response.completed', 'response.failed', 'response.incomplete'])

function readResponses(o: Record<string, unknown>, name: string | null, payload: string, index: JsonIndex): Reading {
  const type = o['type'] as string
  const item = String(o['output_index'] ?? o['item_id'])
  const placeOf = (base: string): string => ['r', item, base, String(o['content_index']), String(o['summary_index'])].join('\u0000')
  if (type.endsWith('.delta') && typeof o['delta'] === 'string') {
    const tok = index.strings.get(at('delta'))!
    // the event itself is the model of the one added: the same event with another delta
    const alone = (text: string): Synthetic => ({ name, payload: payload.slice(0, tok.start) + JSON.stringify(text) + payload.slice(tok.end) })
    return { pieces: [{ path: at('delta'), place: placeOf(type.slice(0, -6)), kind: type.includes('arguments') ? 'json' : 'text', alone }], ends: null }
  }
  if (type === 'response.output_item.done') {
    const done = o['item']
    const prefix = `r\u0000${String(o['output_index'] ?? (isObj(done) ? done['id'] : undefined))}\u0000`
    return { pieces: [], ends: (p) => p.startsWith(prefix) }
  }
  if (type.endsWith('.done')) {
    const place = placeOf(type.slice(0, -5))
    return { pieces: [], ends: (p) => p === place }
  }
  return { pieces: [], ends: RESPONSE_ENDS.has(type) ? all : null }
}

// OpenAI Chat Completions: each choice (by `index`) grows its content, refusal and reasoning, and
// each of its tool calls (by `index`) grows its arguments. A finish_reason ends the choice.
const CHAT_TEXTS = ['content', 'refusal', 'reasoning_content', 'reasoning']

function readChat(o: Record<string, unknown>, choices: unknown[], name: string | null): Reading {
  const pieces: Piece[] = []
  const ended: string[] = []
  // the event added carries the chunk's own fields (id, model, created) and one delta
  const { choices: _choices, usage: _usage, ...top } = o
  const alone =
    (index: unknown, delta: (text: string) => Record<string, unknown>) =>
    (text: string): Synthetic => ({ name, payload: JSON.stringify({ ...top, choices: [{ index, delta: delta(text), finish_reason: null }] }) })
  choices.forEach((c, k) => {
    if (!isObj(c)) return
    const index = c['index'] ?? k
    const base = `c\u0000${String(index)}\u0000`
    const d = c['delta']
    if (isObj(d)) {
      for (const f of CHAT_TEXTS) {
        if (typeof d[f] === 'string') pieces.push({ path: at('choices', k, 'delta', f), place: base + f, kind: 'text', alone: alone(index, (t) => ({ [f]: t })) })
      }
      const calls = d['tool_calls']
      if (Array.isArray(calls)) {
        calls.forEach((t, j) => {
          if (!isObj(t) || !isObj(t['function']) || typeof t['function']['arguments'] !== 'string') return
          const call = t['index'] ?? j
          pieces.push({
            path: at('choices', k, 'delta', 'tool_calls', j, 'function', 'arguments'),
            place: `${base}tool\u0000${String(call)}`,
            kind: 'json',
            alone: alone(index, (a) => ({ tool_calls: [{ index: call, function: { arguments: a } }] })),
          })
        })
      }
      const fn = d['function_call']
      if (isObj(fn) && typeof fn['arguments'] === 'string') {
        pieces.push({ path: at('choices', k, 'delta', 'function_call', 'arguments'), place: `${base}function`, kind: 'json', alone: alone(index, (a) => ({ function_call: { arguments: a } })) })
      }
    }
    if (c['finish_reason'] !== null && c['finish_reason'] !== undefined) ended.push(base)
  })
  return { pieces, ends: ended.length ? (p) => ended.some((b) => p.startsWith(b)) : null }
}

// Gemini streamGenerateContent: each candidate (by `index`) grows its text, and its thought text
// apart; a finishReason ends the candidate. A function call arrives whole.
function readGemini(o: Record<string, unknown>, candidates: unknown[], name: string | null): Reading {
  const pieces: Piece[] = []
  const ended: string[] = []
  const { candidates: _candidates, usageMetadata: _usage, ...top } = o
  candidates.forEach((c, k) => {
    if (!isObj(c)) return
    const index = c['index'] ?? k
    const base = `g\u0000${String(index)}\u0000`
    const content = c['content']
    const parts = isObj(content) && Array.isArray(content['parts']) ? content['parts'] : []
    const role = isObj(content) && content['role'] !== undefined ? content['role'] : 'model'
    parts.forEach((part, j) => {
      if (!isObj(part) || typeof part['text'] !== 'string') return
      const thought = part['thought'] === true
      const alone = (text: string): Synthetic => ({
        name,
        payload: JSON.stringify({ candidates: [{ content: { parts: [thought ? { text, thought } : { text }], role }, index }], ...top }),
      })
      pieces.push({ path: at('candidates', k, 'content', 'parts', j, 'text'), place: base + (thought ? 'thought' : 'text'), kind: 'text', alone })
    })
    if (c['finishReason']) ended.push(base)
  })
  return { pieces, ends: ended.length ? (p) => ended.some((b) => p.startsWith(b)) : null }
}

/** How to read an event of one of the four formats; null for any other shape. */
function readEvent(o: unknown, name: string | null, payload: string, index: JsonIndex): Reading | null {
  if (!isObj(o)) return null
  const type = o['type']
  if (typeof type === 'string' && ANTHROPIC.has(type)) return readAnthropic(o, name)
  if (typeof type === 'string' && type.startsWith('response.')) return readResponses(o, name, payload, index)
  if (Array.isArray(o['choices'])) return readChat(o, o['choices'], name)
  if (Array.isArray(o['candidates'])) return readGemini(o, o['candidates'], name)
  // OpenAI Chat and Gemini send an error object in place of the rest of the stream: every text ends there
  if (isObj(o['error'])) return { pieces: [], ends: all }
  return null
}

/** The text with each [start, end) range replaced. */
function splice(text: string, spans: Array<[number, number, string]>): string {
  if (spans.length === 0) return text
  spans.sort((a, b) => a[0] - b[0])
  let out = ''
  let from = 0
  for (const [s, e, v] of spans) {
    out += text.slice(from, s) + v
    from = e
  }
  return out + text.slice(from)
}

/** An event's payload as it goes out. Set when the event is read, or later for an event that is held. */
interface Ref {
  payload: string
}

/** An event of an unknown shape that is held, with its strings. */
interface Held {
  ref: Ref
  payload: string
  index: JsonIndex
  strings: Array<{ path: string; key: string | number; value: string }>
}

/** Most events of an unknown shape held at once; past it they go out with what is still open left as it is. */
const MAX_HELD = 256

/**
 * Restores the events of one reply, in order. A framing (SSE or a JSON array) cuts the stream
 * into events and passes each payload to `event`, then the event's text to `emit`, which returns
 * what can go out now.
 */
export class Restorer {
  private readonly marks: Placeholders
  private readonly places = new Map<string, { held: string; alone: (text: string) => Synthetic }>()
  /** Everything that waits behind a held event of an unknown shape, in order; null when nothing waits. */
  private queue: Array<() => string> | null = null
  private held: Held[] = []

  constructor(vault: Map<string, string>) {
    this.marks = new Placeholders(vault)
  }

  /**
   * Read one event's payload. `last`: nothing follows it, so nothing is kept back and every text
   * ends. Returns the events to send before it (kept-back ends of the texts it ends) and its payload.
   */
  event(payload: string, name: string | null, last: boolean): { before: Synthetic[]; ref: Ref } {
    const may = MAY_BEGIN.test(payload)
    // Most events: nothing is kept back or held, and nothing in this one can begin a placeholder.
    if (!may && this.places.size === 0 && this.queue === null) return { before: [], ref: { payload } }
    const index = indexJson(payload)
    if (index === null) {
      // Not JSON: an end marker ([DONE]) or a line of text. A whole placeholder in it is
      // restored, escaped so that a value with a line break stays on its line.
      const before = last || payload.trim() === '[DONE]' ? this.close() : []
      return { before, ref: { payload: detokenize(payload, this.marks.vault, true) } }
    }
    const o: unknown = JSON.parse(payload)
    const reading = readEvent(o, name, payload, index)
    if (reading === null) return { before: last ? this.close() : [], ref: this.unknown(o, payload, index) }
    const ends = last ? all : reading.ends
    const spans: Array<[number, number, string]> = []
    const pieces = new Set<string>()
    // a place can have two pieces in one event (two parts of a Gemini candidate): only its last
    // piece in an event that ends it has nothing after it
    const lastPiece = new Map(reading.pieces.map((p) => [p.place, p] as const))
    for (const piece of reading.pieces) {
      const tok = index.strings.get(piece.path)!
      pieces.add(piece.path)
      const state = this.places.get(piece.place) ?? { held: '', alone: piece.alone }
      state.alone = piece.alone
      const raw = payload.slice(tok.start + 1, tok.end - 1)
      const final = ends !== null && ends(piece.place) && lastPiece.get(piece.place) === piece
      const [out, held] = this.marks.restore(state.held + raw, piece.kind, !final)
      state.held = held
      // only a place with something kept back needs remembering
      if (held === '') this.places.delete(piece.place)
      else this.places.set(piece.place, state)
      if (out !== raw) spans.push([tok.start + 1, tok.end - 1, out])
    }
    // every other string carries whole text (an id, the full text again in a `done` event)
    for (const [path, container, key] of may ? stringsOf(o) : []) {
      if (pieces.has(path) || leftAlone(container, key)) continue
      const tok = index.strings.get(path)!
      const raw = payload.slice(tok.start + 1, tok.end - 1)
      const [out] = this.marks.restore(raw, kindOf(key), false)
      if (out !== raw) spans.push([tok.start + 1, tok.end - 1, out])
    }
    return { before: ends ? this.end(ends) : [], ref: { payload: splice(payload, spans) } }
  }

  /** The kept-back end of every text still open, as events, for the end of the stream. */
  close(): Synthetic[] {
    return this.end(all)
  }

  /** Pass on an event's text (or text between events), or hold it while an earlier event is held. */
  emit(render: () => string): string {
    if (this.queue === null) return render()
    this.queue.push(render)
    if (this.held.length < MAX_HELD && this.open()) return ''
    return this.release()
  }

  /** At the end of the stream: whatever is still held, restored as far as it can be. */
  finish(): string {
    return this.queue === null ? '' : this.release()
  }

  /** The texts that `match` ends: each one's kept-back end, as an event of its own. */
  private end(match: (place: string) => boolean): Synthetic[] {
    const out: Synthetic[] = []
    for (const [place, state] of this.places) {
      if (!match(place)) continue
      out.push(state.alone(decodeContent(state.held).text))
      this.places.delete(place)
    }
    return out
  }

  private unknown(o: unknown, payload: string, index: JsonIndex): Ref {
    const strings: Held['strings'] = []
    for (const [path, container, key] of stringsOf(o)) {
      if (!leftAlone(container, key)) strings.push({ path, key, value: (container as Record<string | number, string>)[key]! })
    }
    const h: Held = { ref: { payload }, payload, index, strings }
    if (this.queue === null) {
      if (!strings.some((s) => this.marks.openAt(s.value) < s.value.length)) {
        this.join([h])
        return h.ref
      }
      this.queue = []
    }
    this.held.push(h)
    return h.ref
  }

  /** Whether a held text, joined across the held events, still ends in the start of a placeholder. */
  private open(): boolean {
    const joined = new Map<string, string>()
    for (const h of this.held) for (const s of h.strings) joined.set(s.path, (joined.get(s.path) ?? '') + s.value)
    for (const text of joined.values()) if (this.marks.openAt(text) < text.length) return true
    return false
  }

  private release(): string {
    const queue = this.queue ?? []
    this.join(this.held)
    this.queue = null
    this.held = []
    return queue.map((render) => render()).join('')
  }

  /**
   * Restore held events of an unknown shape together. The strings at one path are joined in
   * order, the placeholders found in the joined text, and each value written where its
   * placeholder began (the rest of the placeholder is removed from the strings it was cut into).
   */
  private join(events: Held[]): void {
    type Piece = { event: number; key: string | number; value: string }
    const groups = new Map<string, Piece[]>()
    events.forEach((h, event) => {
      for (const s of h.strings) {
        const list = groups.get(s.path)
        if (list) list.push({ event, key: s.key, value: s.value })
        else groups.set(s.path, [{ event, key: s.key, value: s.value }])
      }
    })
    const edits = events.map(() => new Map<string, string>())
    for (const [path, pieces] of groups) {
      const joined = pieces.map((p) => p.value).join('')
      const found = [...joined.matchAll(PLACEHOLDER)].filter((m) => this.marks.vault.has(m[0]))
      if (found.length === 0) continue
      const starts: number[] = []
      let length = 0
      for (const p of pieces) {
        starts.push(length)
        length += p.value.length
      }
      const pieceAt = (pos: number): number => {
        let k = pieces.length - 1
        while (k > 0 && starts[k]! > pos) k--
        return k
      }
      // these are decoded strings, encoded again when the event is written: JSON text needs its own escaping only
      const asText = kindOf(pieces[0]!.key) === 'json' ? (v: string) => JSON.stringify(v).slice(1, -1) : (v: string) => v
      const out = pieces.map(() => '')
      const keep = (from: number, to: number): void => {
        // text that stays, given back to the piece each character came from
        let pos = from
        while (pos < to) {
          const k = pieceAt(pos)
          const end = Math.min(to, starts[k]! + pieces[k]!.value.length)
          out[k] += joined.slice(pos, end)
          pos = end
        }
      }
      let cursor = 0
      for (const m of found) {
        keep(cursor, m.index)
        out[pieceAt(m.index)] += asText(this.marks.vault.get(m[0])!)
        cursor = m.index + m[0].length
      }
      keep(cursor, joined.length)
      pieces.forEach((p, k) => {
        if (out[k] !== p.value) edits[p.event]!.set(path, out[k]!)
      })
    }
    events.forEach((h, k) => {
      if (edits[k]!.size) h.ref.payload = patchJson(h.payload, h.index, edits[k]!)
    })
  }
}

/** Restores a streamed reply chunk by chunk: `push` returns what can go out now, `end` the rest. */
export interface StreamRestorer {
  push(chunk: Uint8Array | string): string
  end(): string
}

/** `sse`: an event stream. `json-array`: a JSON array whose elements arrive one by one (Gemini without alt=sse). */
export type Framing = 'sse' | 'json-array'

export function streamRestorer(vault: Map<string, string>, framing: Framing): StreamRestorer {
  return framing === 'sse' ? new SseStream(vault) : new ArrayStream(vault)
}

/** Restore a whole event stream at once. */
export function restoreStream(input: string, vault: Map<string, string>): string {
  const s = new SseStream(vault)
  return s.push(input) + s.end()
}

type Part = string | { prefix: string; ref: Ref; end: string }

/**
 * An event stream: lines ended by \n, \r\n or \r, and events ended by a blank line. Each `data:`
 * line is one payload. The bytes of a character cut between two chunks wait for the next one.
 */
class SseStream implements StreamRestorer {
  private readonly r: Restorer
  private readonly decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  private started = false
  /** The line being read, not ended yet. */
  private line = ''
  /** The lines of the event being read, each with its line end. */
  private lines: string[] = []
  /** The line end and data prefix the stream uses, for the events the restorer adds. */
  private eol = '\n'
  private prefix = 'data: '

  constructor(vault: Map<string, string>) {
    this.r = new Restorer(vault)
  }

  push(chunk: Uint8Array | string): string {
    return this.read(typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true }), false)
  }

  end(): string {
    let out = this.read(this.decoder.decode(), true)
    // an event the stream did not end with a blank line is read as it is, and ends every text
    const rest = this.line === '' ? this.lines : [...this.lines, this.line]
    this.lines = []
    this.line = ''
    if (rest.length) out += this.event(rest, true)
    else {
      const added = this.r.close()
      out += this.r.emit(() => this.synthetic(added, this.eol, this.prefix))
    }
    return out + this.r.finish()
  }

  private read(text: string, last: boolean): string {
    let out = ''
    if (!this.started && text !== '') {
      this.started = true
      // a byte order mark before the first event is not part of any line
      if (text.startsWith('\uFEFF')) {
        out += this.r.emit(() => '\uFEFF')
        text = text.slice(1)
      }
    }
    const buf = this.line + text
    const re = /\r\n|\r|\n/g
    // the line kept from before has no line end in it, except a \r that may be half of a \r\n
    re.lastIndex = Math.max(0, this.line.length - 1)
    let from = 0
    for (let m = re.exec(buf); m !== null; m = re.exec(buf)) {
      if (m[0] === '\r' && m.index === buf.length - 1 && !last) break
      const blank = m.index === from
      this.lines.push(buf.slice(from, m.index + m[0].length))
      from = m.index + m[0].length
      if (blank) {
        const lines = this.lines
        this.lines = []
        out += this.event(lines, false)
      }
    }
    this.line = buf.slice(from)
    return out
  }

  private event(lines: string[], last: boolean): string {
    const bodyOf = (l: string): string => l.replace(/(?:\r\n|\r|\n)$/, '')
    let name: string | null = null
    for (const l of lines) {
      const b = bodyOf(l)
      if (b.startsWith('event:')) name = b.slice(6).replace(/^ /, '')
    }
    const before: Synthetic[] = []
    const parts: Part[] = []
    for (const l of lines) {
      const b = bodyOf(l)
      if (!b.startsWith('data:')) {
        parts.push(l)
        continue
      }
      const prefix = b.startsWith('data: ') ? 'data: ' : 'data:'
      const end = l.slice(b.length)
      this.prefix = prefix
      if (end !== '') this.eol = end
      const e = this.r.event(b.slice(prefix.length), name, last)
      before.push(...e.before)
      parts.push({ prefix, ref: e.ref, end })
    }
    if (last && parts.every((p) => typeof p === 'string')) before.push(...this.r.close())
    const { eol, prefix } = this
    return this.r.emit(() => this.synthetic(before, eol, prefix) + parts.map((p) => (typeof p === 'string' ? p : p.prefix + p.ref.payload + p.end)).join(''))
  }

  private synthetic(events: Synthetic[], eol: string, prefix: string): string {
    return events.map((s) => (s.name === null ? '' : `event: ${s.name}${eol}`) + prefix + s.payload + eol + eol).join('')
  }
}

/**
 * A JSON array sent element by element, as Gemini's streamGenerateContent does without
 * `alt=sse`. Each element is an event; what lies between elements goes out as it came. A reply
 * that is not an array (an error) is held and restored whole at the end.
 */
class ArrayStream implements StreamRestorer {
  private readonly r: Restorer
  private readonly decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  /** Text read but not sent: the element being read, or what lies between two elements. */
  private buf = ''
  /** How far `buf` has been read. */
  private i = 0
  private depth = 0
  private inString = false
  private escaped = false
  /** Whether `buf` starts with an element that is not complete yet. */
  private inElement = false
  /** After the `[` or a comma, so an element added here needs no comma before it. */
  private expecting = true
  private whole: boolean | null = null

  constructor(private readonly vault: Map<string, string>) {
    this.r = new Restorer(vault)
  }

  push(chunk: Uint8Array | string): string {
    return this.read(typeof chunk === 'string' ? chunk : this.decoder.decode(chunk, { stream: true }))
  }

  end(): string {
    let out = this.read(this.decoder.decode())
    const rest = this.buf
    this.buf = ''
    if (this.whole !== false) return out + detokenize(rest, this.vault, true)
    if (this.inElement) out += this.element(rest, true) // cut short: what came of it
    else {
      const added = this.r.close()
      const expecting = this.expecting
      out += this.r.emit(() => rest + added.map((s, k) => (k === 0 && expecting ? '' : ',\n') + s.payload).join(''))
    }
    return out + this.r.finish()
  }

  private read(text: string): string {
    this.buf += text
    if (this.whole === null) {
      const start = this.buf.replace(/^\uFEFF/, '').trimStart()
      if (start === '') return ''
      this.whole = start[0] !== '['
    }
    if (this.whole) return ''
    let out = ''
    for (; this.i < this.buf.length; this.i++) {
      const c = this.buf[this.i]
      if (this.inString) {
        if (this.escaped) this.escaped = false
        else if (c === '\\') this.escaped = true
        else if (c === '"') this.inString = false
      } else if (c === '"') this.inString = true
      else if (c === '{' || c === '[') {
        if (this.depth === 1) {
          out += this.send(this.i)
          this.inElement = true
        }
        this.depth++
      } else if (c === '}' || c === ']') {
        this.depth--
        if (this.depth === 1 && this.inElement) {
          const payload = this.buf.slice(0, this.i + 1)
          this.buf = this.buf.slice(this.i + 1)
          this.i = -1
          this.inElement = false
          this.expecting = false
          out += this.element(payload, false)
        } else if (this.depth === 0) {
          // the array closes: kept-back ends go out as elements of their own, before it
          const added = this.r.close()
          const sep = this.buf.slice(0, this.i)
          const expecting = this.expecting
          this.buf = this.buf.slice(this.i)
          this.i = 0
          out += this.r.emit(() => sep + added.map((s, k) => (k === 0 && expecting ? '' : ',\n') + s.payload).join(''))
        }
      } else if (c === ',' && this.depth === 1) this.expecting = true
    }
    if (!this.inElement) out += this.send(this.buf.length)
    return out
  }

  /** Send the first `n` characters of `buf`, which lie between elements. */
  private send(n: number): string {
    const text = this.buf.slice(0, n)
    this.buf = this.buf.slice(n)
    this.i -= n
    return text === '' ? '' : this.r.emit(() => text)
  }

  private element(payload: string, last: boolean): string {
    const e = this.r.event(payload, null, last)
    return this.r.emit(() => e.before.map((s) => `${s.payload},\n`).join('') + e.ref.payload)
  }
}
