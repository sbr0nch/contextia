import { redact, Pseudonymizer, type Finding } from '@sbr0nch/contextia-engine'
import { redactable } from './redactable.js'

// How found values leave the text: as numbered placeholders that say what they were ([EMAIL_1],
// [CUSTOMER_2]), or as ⟨redacted:type⟩ when the person turned placeholders off.
//
// The placeholders of one tab come from one Pseudonymizer, so the same address is [EMAIL_1] in
// the first message, in the second and in a file attached later, and the AI can keep track of
// who is who. Which value each placeholder stands for is kept in this tab's memory only: it is
// never stored, never sent, and gone when the tab is closed or reloaded.

const tab = new Pseudonymizer()

/** `text` with every redactable finding replaced. */
export function replaceFound(text: string, findings: readonly Finding[], pseudonyms: boolean): string {
  const values = findings.filter(redactable)
  return pseudonyms ? tab.pseudonymize(text, values).text : redact(text, values)
}

/** Forget this tab's placeholders: the next value starts again at _1. */
export function forgetPlaceholders(): void {
  tab.clear()
}
