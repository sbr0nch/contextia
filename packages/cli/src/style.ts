// How the CLI looks to a person at a terminal. Pipes, files, CI logs and NO_COLOR get the
// plain lines they always got: this only decides colour and layout for a TTY.
//
// Palette from contextia.dev ("Dossier", DESIGN.md in the website repo): acid #D9F24A
// marks what was found, vermilion #F0623F (its on-dark shade) marks critical and blocked,
// evergreen-light #3FBF8F marks clean. 24-bit where the terminal says it can, the nearest
// 256-colour entries otherwise.

export interface Style {
  on: boolean
  /** acid background, ink text: the highlighter */
  found(s: string): string
  /** ink background, acid text: a redaction bar */
  bar(s: string): string
  crit(s: string): string
  ok(s: string): string
  dim(s: string): string
  bold(s: string): string
  /** the brand chip: CONTEXTIA in ink on acid */
  chip(s?: string): string
}

const ESC = '\x1b['
const RESET = `${ESC}0m`

export function styleFor(stream: { isTTY?: boolean }, env: NodeJS.ProcessEnv = process.env): Style {
  const force = env['FORCE_COLOR'] !== undefined && env['FORCE_COLOR'] !== '0'
  const on = !env['NO_COLOR'] && (force || stream.isTTY === true)
  const truecolor = /^(truecolor|24bit)$/i.test(env['COLORTERM'] ?? '')
  const fg = (rgb: [number, number, number], c256: number): string =>
    truecolor ? `${ESC}38;2;${rgb.join(';')}m` : `${ESC}38;5;${c256}m`
  const bg = (rgb: [number, number, number], c256: number): string =>
    truecolor ? `${ESC}48;2;${rgb.join(';')}m` : `${ESC}48;5;${c256}m`
  const ACID_BG = bg([217, 242, 74], 191)
  const ACID_FG = fg([217, 242, 74], 191)
  const INK_FG = fg([17, 17, 17], 233)
  const INK_BG = bg([17, 17, 17], 233)
  const VERM = fg([240, 98, 63], 203)
  const EVER = fg([63, 191, 143], 72)
  const wrap = (open: string) => (s: string) => (on ? open + s + RESET : s)
  return {
    on,
    found: wrap(ACID_BG + INK_FG),
    bar: wrap(INK_BG + ACID_FG),
    crit: wrap(`${ESC}1m` + VERM),
    ok: wrap(EVER),
    dim: wrap(`${ESC}2m`),
    bold: wrap(`${ESC}1m`),
    chip: (s = 'CONTEXTIA') => (on ? `${ACID_BG}${INK_FG}${ESC}1m ${s} ${RESET}` : s),
  }
}

/**
 * The line a finding sits on, cut to `width` characters around it, with the secret itself
 * replaced by its masked preview. Returns the three pieces so the caller can paint the middle.
 * The full value is never printed: a terminal is scrollback, screen shares and recordings.
 */
export function contextLine(
  text: string,
  start: number,
  end: number,
  preview: string,
  width = 88,
): [before: string, middle: string, after: string] {
  const lineStart = text.lastIndexOf('\n', start - 1) + 1
  let lineEnd = text.indexOf('\n', start)
  if (lineEnd === -1) lineEnd = text.length
  let before = text.slice(lineStart, start).replace(/\t/g, '  ')
  // a match that runs past its line (a key block) shows its first line's worth only
  let after = end <= lineEnd ? text.slice(end, lineEnd).replace(/\t/g, '  ') : ''
  const room = Math.max(10, width - preview.length)
  if (before.length + after.length > room) {
    const keepBefore = Math.min(before.length, Math.max(Math.floor(room / 2), room - after.length))
    const keepAfter = Math.max(0, room - keepBefore)
    if (before.length > keepBefore) before = `…${before.slice(before.length - keepBefore + 1)}`
    if (after.length > keepAfter) after = `${after.slice(0, Math.max(0, keepAfter - 1))}…`
  }
  return [before.trimStart(), preview, after.trimEnd()]
}
