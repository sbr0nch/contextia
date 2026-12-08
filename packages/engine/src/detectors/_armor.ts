import type { RawMatch } from '../types.js'

// Armored key blocks (BEGIN ... END) found in one pass, including a block whose END was not
// pasted: a key copied without its last lines is still the key.
//
// BEGIN and END are found separately, as in private_key: a lazy BEGIN...END regex is quadratic
// on many BEGINs with no END. Once no END follows some position, none follows a later one, so
// the END search is skipped from there on.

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
 * Every BEGIN...END block, and every BEGIN with no END after it up to the end of its body,
 * when that body holds key material.
 */
export function armoredBlocks(text: string, begin: RegExp, end: RegExp): Block[] {
  const out: Block[] = []
  let endless = false
  begin.lastIndex = 0
  for (let b = begin.exec(text); b !== null; b = begin.exec(text)) {
    const headerEnd = b.index + b[0].length
    let stop = -1
    if (!endless) {
      end.lastIndex = headerEnd
      const e = end.exec(text)
      if (e !== null) stop = e.index + e[0].length
      else endless = true
    }
    const complete = stop !== -1
    if (!complete) {
      stop = bodyEnd(text, headerEnd)
      if (stop === -1) continue
    }
    out.push({ start: b.index, end: stop, match: text.slice(b.index, stop), complete })
    begin.lastIndex = stop
  }
  return out
}
