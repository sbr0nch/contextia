import { PLACEHOLDER, isPersonalCategory } from '@sbr0nch/contextia-engine'
import { mask } from './mask.js'

// Getting the values back, on this computer only. The AI answers with the placeholders it was
// given ("Dear [PERSON_1], the refund goes to [IBAN_1]"); the person needs the real values to use
// the answer. They get them in three ways, none of which writes a value into the page:
//
//   - pointing at a placeholder shows a card with its value (values-card.ts);
//   - text copied from the page with Ctrl+C gets its values back in the clipboard;
//   - the toolbar popup lists the placeholders of the tab and restores a pasted answer.
//
// The page itself keeps the placeholders. Its scripts belong to the AI provider and can read
// anything written into it, so a value put back into the page could still leave by another way.

/** The placeholder that `offset` in `data` falls on (its ends included), if `known` knows it. */
export function placeholderAt(data: string, offset: number, known: (placeholder: string) => boolean): { placeholder: string; start: number; end: number } | null {
  for (const m of data.matchAll(PLACEHOLDER)) {
    const start = m.index
    const end = start + m[0].length
    if (start > offset) break
    if (offset <= end && known(m[0])) return { placeholder: m[0], start, end }
  }
  return null
}

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => ESCAPES[c]!)

/**
 * Copied HTML with the values back. A placeholder holds no character that is special in HTML, so
 * it can be found in the markup as it is; the value is escaped before it goes in. A placeholder
 * split by a tag (<b>[EMAIL</b>_1]) is not found and stays.
 */
export function restoreHtml(html: string, valueOf: (placeholder: string) => string | undefined): string {
  return html.replace(PLACEHOLDER, (p) => {
    const v = valueOf(p)
    return v === undefined ? p : escapeHtml(v)
  })
}

/**
 * Whether a value is shown in full on the card and in the popup. Personal data and names from the
 * person's list are what they need to read the answer. A key or a password is shown masked, as
 * everywhere else in Contextia, and is copied with the Copy button.
 */
export function showsInFull(category: string, type: string | undefined): boolean {
  return isPersonalCategory(category) || type === 'dictionary'
}

/** The value as the card and the popup show it. */
export const shown = (category: string, type: string | undefined, value: string): string => (showsInFull(category, type) ? value : mask(value))

/** What the context menu offers: the placeholder category for each choice. */
export const ADD_CATEGORIES = ['PERSON', 'COMPANY', 'TERM'] as const
export type AddCategory = (typeof ADD_CATEGORIES)[number]

/**
 * A selection the person wants replaced, cleaned: spaces collapsed, at most 80 characters, at
 * least two letters or digits, on one line. Null when it cannot be used as a name.
 */
export function cleanTerm(selection: string): string | null {
  const t = selection.replace(/\s+/g, ' ').trim()
  if (t.length < 2 || t.length > 80) return null
  if ((t.match(/[\p{L}\p{N}]/gu) ?? []).length < 2) return null
  if (new RegExp(PLACEHOLDER.source).test(t)) return null // already a placeholder
  return t
}
