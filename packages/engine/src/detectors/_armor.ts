import type { RawMatch } from '../types.js'

// Armored key blocks (BEGIN ... END) found in one pass, including a block whose END was not
// pasted: a key copied without its last lines is still the key.
//
// BEGIN and END are found separately: a lazy BEGIN...END regex is quadratic on many BEGINs with
// no END. The first END after a BEGIN is also the first after every later BEGIN before it, so each
// END is looked for once, and once no END follows some position the search stops.
//
// A block ends at the first END after its BEGIN only when no other BEGIN comes first. A key cut
// off before its END and followed, further on, by a whole key is two blocks: read as one, the cut
// key ran to the other key's END and took everything pasted between them.

// The lines of an armored body: base64, `Name: value` headers (PGP's Version, Comment) and blank lines.
const BODY_LINE = /\r?\n(?:([A-Za-z0-9+/=]{4,})|[A-Za-z][A-Za-z-]{0,39}: [^\r\n]{0,200}|)[ \t]*(?=\r?\n|$)/y

/** Where a cut-off armored body ends, or -1 when it holds no base64 line of 16 or more characters. */
export function bodyEnd(text: string, from: number): number {
  let end = from
  let substantive = false
  BODY_LINE.lastIndex = from
  for (let m = BODY_LINE.exec(text); m !== null; m = BODY_LINE.exec(text)) {
    if (m[1] !== undefined && m[1].length >= 16) substantive = true
    end = BODY_LINE.lastIndex
  }
  return substantive ? end : -1
}

export interface Block extends RawMatch {
  /** False when no END followed and the block runs to the end of its body. */
  complete: boolean
}

/**
 * Every BEGIN...END block with no other BEGIN inside it, and every BEGIN with no END before the
 * next BEGIN, up to the end of its body, when that body holds key material.
 */
export function armoredBlocks(text: string, begin: RegExp, end: RegExp): Block[] {
  const out: Block[] = []
  // the first END after the BEGIN being read: undefined until it is looked for, null when there is none
  let e: RegExpExecArray | null | undefined
  begin.lastIndex = 0
  let b = begin.exec(text)
  while (b !== null) {
    const headerEnd = b.index + b[0].length
    if (e === undefined || (e !== null && e.index < headerEnd)) {
      end.lastIndex = headerEnd
      e = end.exec(text)
    }
    begin.lastIndex = headerEnd
    const next = begin.exec(text)
    const complete = e !== null && (next === null || e.index < next.index)
    // A body stops at a line that is not base64 or a header, so the next BEGIN is after either end.
    const stop = complete ? e!.index + e![0].length : bodyEnd(text, headerEnd)
    if (stop !== -1) out.push({ start: b.index, end: stop, match: text.slice(b.index, stop), complete })
    b = next
  }
  return out
}
