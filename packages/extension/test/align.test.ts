import { describe, it, expect } from 'vitest'
import { alignSpan } from '../src/align.js'

// What a span of the scanned text covers in the editor's text nodes.
const pick = (scanned: string, dom: string, needle: string) => {
  const s = scanned.indexOf(needle)
  const span = alignSpan(scanned, dom, s, s + needle.length)
  return span && dom.slice(span[0], span[1])
}

describe('alignSpan', () => {
  it('is the identity when both texts are the same', () => {
    expect(alignSpan('a KEY b', 'a KEY b', 2, 5)).toEqual([2, 5])
  })

  it('skips the newline innerText puts between blocks (ProseMirror, Lexical, Quill)', () => {
    // <p>first line</p><p>TOKEN=abc</p>: scanned has a newline, the text nodes do not
    expect(pick('first line\nsecond AKIA123 end', 'first linesecond AKIA123 end', 'AKIA123')).toBe('AKIA123')
  })

  it('stays aligned after many lines', () => {
    const lines = ['one', 'two', 'three', 'four', 'key ghp_secret here']
    expect(pick(lines.join('\n'), lines.join(''), 'ghp_secret')).toBe('ghp_secret')
  })

  it('skips a blank line collapsed in the scanned text but present in a text node', () => {
    expect(pick('intro\nDATABASE=pg://u:p@h', 'intro\n\nDATABASE=pg://u:p@h', 'pg://u:p@h')).toBe('pg://u:p@h')
  })

  it('skips whitespace the browser collapsed on screen', () => {
    expect(pick('a b SECRET1', 'a    b   SECRET1', 'SECRET1')).toBe('SECRET1')
  })

  it('treats a non-breaking space as a space', () => {
    expect(pick('x SECRET1', 'x SECRET1', 'SECRET1')).toBe('SECRET1')
  })

  it('does not start a span on a separator the DOM does not have', () => {
    expect(alignSpan('ab\ncd', 'abcd', 2, 4)).toEqual([2, 3])
  })

  it('returns null for an empty, inverted or out-of-range span', () => {
    expect(alignSpan('abc', 'abc', 2, 2)).toBeNull()
    expect(alignSpan('abc', 'abc', 2, 1)).toBeNull()
    expect(alignSpan('abc', 'abc', -1, 2)).toBeNull()
    expect(alignSpan('abc', 'abc', 0, 9)).toBeNull()
    expect(alignSpan('ab\n', 'ab', 2, 3)).toBeNull()
  })

  it('returns null when the DOM text is shorter than the span', () => {
    expect(alignSpan('abcdef', 'abc', 1, 5)).toBeNull()
  })

  it('advances both sides on an unexpected mismatch instead of losing the span', () => {
    // the scanned text has an ellipsis the node text spells out differently
    expect(alignSpan('a…KEY9', 'a.KEY9', 2, 6)).toEqual([2, 6])
  })
})
