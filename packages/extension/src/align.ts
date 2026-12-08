/**
 * Map a span of the text we scanned onto the text the DOM actually holds.
 *
 * A contenteditable is scanned as the user sees it (`innerText`, with runs of blank lines
 * collapsed), but a highlight has to be placed on the editor's text nodes. The two differ:
 * every block boundary and `<br>` is a newline in the scanned text and nothing at all in the
 * text nodes, and whitespace the browser collapses on screen is still in the nodes. Using
 * scanned offsets as node offsets put each underline one character further off per line
 * above it, so a multi-line paste was underlined in the wrong place.
 *
 * Walk both strings together. Equal characters advance both; whitespace only in the scanned
 * text (a separator) advances the scanned side; whitespace only in the nodes (collapsed on
 * screen) advances the node side; anything else advances both, so one odd character costs
 * at most one character of drift instead of losing the highlight.
 *
 * Returns [start, end) in node-text coordinates, or null when the span is out of range.
 */
export function alignSpan(scanned: string, dom: string, start: number, end: number): [number, number] | null {
  if (start < 0 || end <= start || end > scanned.length) return null
  let i = 0
  let k = 0
  let from = -1
  while (i < end && k < dom.length) {
    const a = scanned[i]!
    const b = dom[k]!
    const same = a === b || (isSpace(a) && isSpace(b))
    if (!same && isSpace(a)) {
      if (i === start) start++ // a span never starts on a separator the DOM does not have
      i++
      continue
    }
    if (!same && isSpace(b)) {
      k++
      continue
    }
    if (i === start) from = k
    i++
    k++
  }
  if (from < 0 || i < end || start >= end) return null
  return [from, k]
}

function isSpace(c: string): boolean {
  return c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === ' '
}
