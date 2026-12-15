import { redact, pseudonymSpans, Pseudonymizer, type Finding, type Severity } from '@sbr0nch/contextia-engine'
import { redactable } from './redactable.js'

// How found values leave the text: as numbered placeholders that say what they were ([EMAIL_1],
// [CUSTOMER_2]), or as ⟨redacted:type⟩ when the person turned placeholders off.
//
// The placeholders of one tab come from one Pseudonymizer, so the same address is [EMAIL_1] in
// the first message, in the second and in a file attached later, and the AI can keep track of
// who is who. Which value each placeholder stands for is kept in this tab's memory only: it is
// never stored, never sent, and gone when the tab is closed or reloaded. It is not encrypted:
// it never touches the disk, and a key to it would have to sit in the same memory.

const tab = new Pseudonymizer()

/** What a placeholder replaced: the detector's name for it, never the value. */
export interface Kind {
  type: string
  label: string
  severity: Severity
}
const kinds = new Map<string, Kind>()

/** `text` with every redactable finding replaced. */
export function replaceFound(text: string, findings: readonly Finding[], pseudonyms: boolean): string {
  const values = findings.filter(redactable)
  if (!pseudonyms) return redact(text, values)
  const out = tab.pseudonymize(text, values)
  // the spans come in the order the replacements were made
  pseudonymSpans(values).forEach((s, i) => {
    const { type, label, severity } = s.finding
    kinds.set(out.replacements[i]!.placeholder, { type, label, severity })
  })
  return out.text
}

/** The spans of `text` replaceFound replaces, and what each becomes: for a file whose text is spread over parts (office.ts). */
export function replacementsFor(text: string, findings: readonly Finding[], pseudonyms: boolean): Array<{ start: number; end: number; text: string }> {
  const values = findings.filter(redactable)
  const spans = pseudonymSpans(values)
  if (!pseudonyms) return spans.map((s) => ({ start: s.start, end: s.end, text: `⟨redacted:${s.finding.type}⟩` }))
  const out = tab.pseudonymize(text, values)
  spans.forEach((s, i) => {
    const { type, label, severity } = s.finding
    kinds.set(out.replacements[i]!.placeholder, { type, label, severity })
  })
  // the engine's replacements are where each placeholder is in the new text; these are where each value was
  return spans.map((s, i) => ({ start: s.start, end: s.end, text: out.replacements[i]!.placeholder }))
}

/**
 * What `text` would become, without handing out any placeholder: a value seen for the first time
 * shows the number it will get, and gets it only when it is really replaced.
 */
export function previewFound(text: string, findings: readonly Finding[], pseudonyms: boolean): string {
  const values = findings.filter(redactable)
  return pseudonyms ? tab.copy().pseudonymize(text, values).text : redact(text, values)
}

/** `text` with this tab's placeholders replaced by their values. Others are left as they are. */
export const restore = (text: string): string => tab.rehydrate(text)

/** The value behind one of this tab's placeholders. */
export const valueOf = (placeholder: string): string | undefined => tab.valueOf(placeholder)

/** Where `text` holds this tab's placeholders. */
export const placeholdersIn = (text: string): Array<{ placeholder: string; start: number; end: number }> => tab.find(text)

/** What a placeholder replaced. */
export const kindOf = (placeholder: string): Kind | undefined => kinds.get(placeholder)

/** Whether this tab has handed out any placeholder: when it has not, there is nothing to put back. */
export const hasPlaceholders = (): boolean => tab.size > 0

/** This tab's placeholders, in the order they were handed out. */
export function tabPlaceholders(): Array<{ placeholder: string; category: string; value: string; kind: Kind | undefined }> {
  return tab.placeholders().map(({ placeholder, category }) => ({ placeholder, category, value: tab.valueOf(placeholder)!, kind: kinds.get(placeholder) }))
}

/** Forget this tab's placeholders: the next value starts again at _1. */
export function forgetPlaceholders(): void {
  tab.clear()
  kinds.clear()
}
