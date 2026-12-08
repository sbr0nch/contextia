// Other readings of the scanned text, for secrets pasted in a form the detectors do not read:
//
// - normalized: zero-width and invisible characters removed (a token copied from a chat or a
//   web page can carry them), Unicode spaces made plain spaces, curly quotes made straight,
//   full-width ASCII made ASCII (NFKC's full-width mapping).
// - rejoined: a vendor token split by a space after its prefix (`sk- proj-...`) or wrapped onto
//   the next line (a terminal's width, a `\` line continuation) put back together.
// - decoded: base64 and URL-encoded runs decoded, one level, so a token, a key or a connection
//   string inside one is found.
//
// A reading keeps, for each of its spans, the span of the original it came from, so a finding
// in a reading is reported on the original text. A reading is built only when its trigger is
// present, it records where it differs from the original so that only the text around those
// places is scanned again, and decoding has a fixed budget.

import { base64Runs, fromBase64 } from './detectors/_secret.js'

/** Text read from another text. */
export interface View {
  text: string
  /** The span of the text it was read from that the view's span [start, end) came from. */
  span(start: number, end: number): [number, number]
  /** Where, in the view's text, it differs from the text it was read from (sorted). */
  changes: number[]
  /** The changes that matter only to what is next to them: a space, a quote (sorted). */
  local: number[]
}

/**
 * A view whose characters are those of its source, some replaced one for one and some removed.
 * `at[k]` is a view position from which `shift[k]` source characters have been removed before it.
 */
export class Sparse implements View {
  constructor(
    readonly text: string,
    private readonly at: number[],
    private readonly shift: number[],
    readonly changes: number[],
    readonly local: number[] = [],
  ) {}

  private source(v: number): number {
    let lo = 0
    let hi = this.at.length - 1
    let k = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (this.at[mid]! <= v) {
        k = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    return v + (k === -1 ? 0 : this.shift[k]!)
  }

  span(start: number, end: number): [number, number] {
    return [this.source(start), this.source(end - 1) + 1]
  }

  /** The view position of source position p; a removed character maps to where it was removed. */
  fromSource(p: number): number {
    // the last removal that starts at or before p: removal k takes source [at[k] + shift[k-1], at[k] + shift[k])
    let lo = 0
    let hi = this.at.length - 1
    let k = -1
    while (lo <= hi) {
      const mid = (lo + hi) >> 1
      if (this.at[mid]! + (mid === 0 ? 0 : this.shift[mid - 1]!) <= p) {
        k = mid
        lo = mid + 1
      } else hi = mid - 1
    }
    if (k === -1) return p
    return p < this.at[k]! + this.shift[k]! ? this.at[k]! : p - this.shift[k]!
  }
}

/** A view read through another: `outer` was read from `inner.text`. */
export function compose(outer: Sparse, inner: View): View {
  const changes = [...outer.changes, ...inner.changes.map((p) => outer.fromSource(p))].sort((a, b) => a - b)
  return {
    text: outer.text,
    span: (start, end) => inner.span(...outer.span(start, end)),
    changes,
    local: inner.local.map((p) => outer.fromSource(p)),
  }
}

// ---------------------------------------------------------------------------------------------
// normalized

const NORMALIZABLE = /[ ­ -‍‘’“”  ⁠　﻿！-～]/g

// What a character reads as, or '' when it is dropped.
function normal(ch: string): string {
  const c = ch.charCodeAt(0)
  if (c === 0x00ad || (c >= 0x200b && c <= 0x200d) || c === 0x2060 || c === 0xfeff) return '' // invisible
  if (c === 0x2018 || c === 0x2019) return "'"
  if (c === 0x201c || c === 0x201d) return '"'
  if (c >= 0xff01 && c <= 0xff5e) return String.fromCharCode(c - 0xfee0) // full-width ASCII
  return ' ' // a no-break, thin, ideographic or other Unicode space
}

// A space or a quote changes what is read only next to a name that says a secret follows
// (`password:\u00a0...`, `\u201capi_key\u201d: ...`): a token is found between curly quotes as it is.
// Prose is full of both, so these count only near one of these words. Invisible and full-width
// characters always count.
const SECRET_WORD = /pass|pwd|secret|token|key|credential|salt|auth|bearer|basic|contrase|clave|passwort|kennwort|senha|wachtwoord|has[\u0142l]o/gi
const NEAR_WORD = 256

function nearWords(text: string, soft: number[]): number[] {
  const words: number[] = []
  SECRET_WORD.lastIndex = 0
  for (let m = SECRET_WORD.exec(text); m !== null; m = SECRET_WORD.exec(text)) words.push(m.index)
  let w = 0
  return soft.filter((c) => {
    while (w < words.length && words[w]! < c - NEAR_WORD) w++
    return w < words.length && words[w]! <= c + NEAR_WORD
  })
}

/**
 * The text with invisible characters dropped and look-alike characters made ASCII, or null when
 * it has none, or only spaces and quotes far from any word that names a secret.
 */
export function normalized(text: string): Sparse | null {
  NORMALIZABLE.lastIndex = 0
  if (!NORMALIZABLE.test(text)) return null
  const at: number[] = []
  const shift: number[] = []
  const hard: number[] = []
  const soft: number[] = []
  let dropped = 0
  const out = text.replace(NORMALIZABLE, (ch: string, offset: number) => {
    const r = normal(ch)
    const v = offset - dropped
    ;(r === ' ' || r === "'" || r === '"' ? soft : hard).push(v)
    if (r === '') {
      dropped++
      at.push(v)
      shift.push(dropped)
    }
    return r
  })
  const local = soft.length === 0 ? [] : nearWords(out, soft)
  if (hard.length === 0 && local.length === 0) return null
  return new Sparse(out, at, shift, [...hard, ...local].sort((a, b) => a - b), local)
}

// ---------------------------------------------------------------------------------------------
// rejoined

// The prefixes a split token is recognised by. A join only adds a finding when a detector
// matches the joined token, so a prefix that starts other words (`sk-` in `sk-SK`) costs a
// look, not a false positive.
const PREFIX =
  /sk-|gh[pousr]_|github_pat_|gl[a-z]{2,6}-|xox[abeprs]-|xapp-|AKIA|ASIA|AIza|hf_|npm_|SG\.|[prs]k_(?:live|test)_|whsec_|shp(?:at|ss|ca|pa)_|dop_v1_|pypi-|eyJ/g
const PREFIX_AT = new RegExp(PREFIX.source, 'y')

function isTokenChar(c: number): boolean {
  // 0-9 A-Z a-z - _ . + / =
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 45 || c === 95 || c === 46 || c === 43 || c === 47 || c === 61
}

function newlineAt(text: string, i: number): number {
  if (text[i] === '\n') return 1
  return text[i] === '\r' && text[i + 1] === '\n' ? 2 : 0
}

// The run of token characters at i, if it is a plausible piece of a token: 4 or more, with a
// digit or both cases, ending where the line or the quoted value ends, and not a token of its own.
function continuation(text: string, i: number): boolean {
  PREFIX_AT.lastIndex = i
  if (PREFIX_AT.test(text)) return false
  let j = i
  while (j < text.length && isTokenChar(text.charCodeAt(j))) j++
  if (j - i < 4) return false
  if (j < text.length && !/[\s"'`,;)\]}\\]/.test(text[j]!)) return false
  // A short word with more of its line after a space starts a line of its own (`base64 -d`,
  // `utf8 text`) more often than it ends a token: the end of one followed by more words is 8
  // characters or more.
  let k = j
  while (text[k] === ' ' || text[k] === '\t') k++
  if (j - i < 8 && k > j && k < text.length && newlineAt(text, k) === 0) return false
  const piece = text.slice(i, j)
  // An `=` inside the run, not only as base64 padding at its end, makes the line an assignment
  // (`STRIPE_KEY=sk_live_...` on the line after a key in a .env file), not the rest of a token.
  if (/=[^=]/.test(piece)) return false
  // Both cases means a capital after the first character: a word that starts a sentence or a
  // log line (`Traceback`, `Connecting`) is not the rest of a token.
  return /\d/.test(piece) || (/[a-z]/.test(piece) && /.[A-Z]/.test(piece))
}

// A line break is a wrap when the line was long: a terminal, an editor or a mail client wraps at
// 72 to 80 columns. A short line ends where its writer ended it.
const WRAP_WIDTH = 60

// How many characters split the token at i, or 0: one space or a line break after a prefix
// (`sk- proj-`, `ghp_` at a line's end), or a line break or `\` continuation inside a token of
// 12 characters or more, wrapped onto a line that continues it and nothing else.
function splitAt(text: string, tokenStart: number, i: number): number {
  const sofar = i - tokenStart
  if (sofar <= 16 && /[-_]$/.test(text.slice(tokenStart, i))) {
    const sep = text[i] === ' ' ? 1 : newlineAt(text, i)
    return sep > 0 && isTokenChar(text.charCodeAt(i + sep)) ? sep : 0
  }
  if (sofar < 12) return 0
  let sep = newlineAt(text, i)
  if (sep > 0 && (i < WRAP_WIDTH || text.slice(i - WRAP_WIDTH, i).includes('\n'))) return 0
  if (sep === 0 && text[i] === '\\') {
    const nl = newlineAt(text, i + 1)
    if (nl === 0) return 0
    sep = 1 + nl
    while (text[i + sep] === ' ' || text[i + sep] === '\t') sep++
  }
  return sep > 0 && continuation(text, i + sep) ? sep : 0
}

/** The text with split vendor tokens put back together, or null when none is split. */
export function rejoined(text: string): Sparse | null {
  const cuts: Array<[number, number]> = []
  PREFIX.lastIndex = 0
  for (let p = PREFIX.exec(text); p !== null; p = PREFIX.exec(text)) {
    // a prefix starts a token, not the middle of a word
    if (p.index > 0 && /[A-Za-z0-9_-]/.test(text[p.index - 1]!)) continue
    let i = p.index + p[0].length
    for (let joins = 0; joins < 16; joins++) {
      while (i < text.length && isTokenChar(text.charCodeAt(i))) i++
      const sep = splitAt(text, p.index, i)
      if (sep === 0) break
      cuts.push([i, i + sep])
      i += sep
    }
    PREFIX.lastIndex = Math.max(PREFIX.lastIndex, i)
  }
  if (cuts.length === 0) return null
  const parts: string[] = []
  const at: number[] = []
  const shift: number[] = []
  let removed = 0
  let from = 0
  for (const [a, b] of cuts) {
    parts.push(text.slice(from, a))
    removed += b - a
    at.push(a - (removed - (b - a)))
    shift.push(removed)
    from = b
  }
  parts.push(text.slice(from))
  return new Sparse(parts.join(''), at, shift, at.slice())
}

// ---------------------------------------------------------------------------------------------
// decoded

/** A decoded run of the text, and how it was encoded. */
export interface Decoded extends View {
  encoding: 'base64' | 'URL'
}

// The budget: decoding stops after this many decoded characters in one scan.
export const DECODE_BUDGET = 256 * 1024
const BASE64_MAX = 8192
const PRINTABLE = /^[\x20-\x7e\t\r\n]+$/
const PERCENT = /%[0-7][0-9A-Fa-f]/g

function isUrlChar(c: number): boolean {
  // A-Z a-z 0-9 - . _ ~ ! * ' ( ) + %
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || "-._~!*'()+%".includes(String.fromCharCode(c))
}

// A base64 run: a decoded character does not come from one character of the run, so each comes
// from all of it.
function base64Run(text: string, start: number, end: number): Decoded {
  return { text, span: () => [start, end], changes: [], local: [], encoding: 'base64' }
}

// A URL-encoded run: each decoded character comes from its `%XX` or from itself.
function urlRun(text: string, from: number[], to: number[]): Decoded {
  return { text, span: (s, e) => [from[s]!, to[e - 1]!], changes: [], local: [], encoding: 'URL' }
}

// The text a base64 run encodes, or null when it is bytes, too long, or one case only.
function decodeText(run: string): string | null {
  if (run.length > BASE64_MAX || !/[a-z]/.test(run) || !/[A-Z]/.test(run)) return null
  const decoded = fromBase64(run)
  return decoded === null || decoded.length < 8 || !PRINTABLE.test(decoded) ? null : decoded
}

// `base64` writes 76 columns a line and `openssl base64` 64, as a PEM body and a mail attachment
// are written. Decoded line by line, each line is a piece of the text, and a key in it is cut at
// every line. A line of 60 or more characters, a multiple of four, with no padding, is wrapped:
// it goes on with the next line when that holds only base64, indented or not, and is no longer.
// A shorter or a padded line ends it. Base64 comes in fours, so a line of another length is not
// part of it (`EOF` after a heredoc).
const WRAP_MIN = 60
const NEXT_LINE = /\r?\n[ \t]*([A-Za-z0-9+/_-]+={0,2})(?=\r?\n|$)/y

// Where the wrapped lines that start with the run [start, end) may end, the furthest first: after
// a shorter last line, when there is one, and after the last full line. A shorter last line can
// be a word of four letters (`done`), which is why both are given. Empty when it is not wrapped.
function wrappedEnds(text: string, start: number, end: number): number[] {
  const width = end - start
  if (width < WRAP_MIN || width % 4 !== 0) return []
  let e = end
  while (text.charCodeAt(e - 1) !== 61) {
    NEXT_LINE.lastIndex = e
    const line = NEXT_LINE.exec(text)?.[1]
    if (line === undefined || line.length > width || line.length % 4 !== 0) break
    if (line.length < width) return e > end ? [NEXT_LINE.lastIndex, e] : [NEXT_LINE.lastIndex]
    e = NEXT_LINE.lastIndex
  }
  return e > end ? [e] : []
}

/**
 * Every base64 run that decodes to text (wrapped lines as one run), and every URL-encoded run,
 * decoded once, until the budget is spent.
 */
export function decodedRuns(text: string): Decoded[] {
  const out: Decoded[] = []
  let budget = DECODE_BUDGET
  const runs = base64Runs(text, 16)
  // Wrapped lines that are bytes are read line by line, as any other run, and no line inside
  // them starts another block: each line is looked at once.
  let looked = 0
  for (let i = 0; i < runs.length; i++) {
    const start = runs[i]![0]
    let end = runs[i]![1]
    let decoded: string | null = null
    if (start >= looked) {
      const ends = wrappedEnds(text, start, end)
      looked = ends[0] ?? end
      for (const e of ends) {
        decoded = decodeText(text.slice(start, e).replace(/\s/g, ''))
        if (decoded === null) continue
        end = e
        // the runs on the lines joined are read as part of them
        while (i + 1 < runs.length && runs[i + 1]![0] < end) i++
        break
      }
    }
    decoded ??= decodeText(text.slice(start, end))
    if (decoded === null) continue
    if (decoded.length > budget) break
    budget -= decoded.length
    out.push(base64Run(decoded, start, end))
  }
  PERCENT.lastIndex = 0
  for (let p = PERCENT.exec(text); p !== null; p = PERCENT.exec(text)) {
    let start = p.index
    while (start > 0 && isUrlChar(text.charCodeAt(start - 1))) start--
    let end = p.index
    while (end < text.length && isUrlChar(text.charCodeAt(end))) end++
    PERCENT.lastIndex = end
    if (end - start > budget) break
    // only ASCII escapes: a secret is ASCII, and a multi-byte sequence stays as written
    let decoded = ''
    const from: number[] = []
    const to: number[] = []
    for (let i = start; i < end; ) {
      const escaped = text[i] === '%' && /^[0-7][0-9A-Fa-f]$/.test(text.slice(i + 1, i + 3))
      decoded += escaped ? String.fromCharCode(parseInt(text.slice(i + 1, i + 3), 16)) : text[i]
      from.push(i)
      i += escaped ? 3 : 1
      to.push(i)
    }
    if (decoded.length < 8) continue
    budget -= decoded.length
    out.push(urlRun(decoded, from, to))
  }
  return out
}
