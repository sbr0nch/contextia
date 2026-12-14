// The test texts mark what should be pseudonymized inline: `⟦EMAIL|anna.meier@example.com⟧`.
// parse() removes the marks and returns the plain text with the marked spans, the "gold" the
// detectors are scored against.

export interface Gold {
  category: string
  start: number
  end: number
  value: string
}

export interface Annotated {
  text: string
  gold: Gold[]
}

/** Mark a value: `mark('EMAIL', 'a@example.com')`. */
export const mark = (category: string, value: string): string => `⟦${category}|${value}⟧`

const MARK = /⟦([A-Z_]+)\|([^⟧]*)⟧/g

export function parse(annotated: string): Annotated {
  const gold: Gold[] = []
  let text = ''
  let last = 0
  for (const m of annotated.matchAll(MARK)) {
    text += annotated.slice(last, m.index)
    gold.push({ category: m[1]!, start: text.length, end: text.length + m[2]!.length, value: m[2]! })
    text += m[2]!
    last = m.index! + m[0].length
  }
  text += annotated.slice(last)
  return { text, gold }
}
