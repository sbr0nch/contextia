// Scores the pseudonymizer against the marked test texts: per category, how much of what should
// be replaced was replaced (recall) and how much of what was replaced should have been
// (precision).
//
//   a marked value is FOUND   when one replaced span of the same category covers all of it;
//   a replaced span is RIGHT  when it overlaps a marked value of the same category.
//
// A span of another category over a marked value counts against both: the value is missed and
// the span is a false alarm. A value found inside a wider span (one that also takes the word
// after it) counts as found; the last column says how many were replaced exactly.

import { detect, PERSONAL_DATA, detectors, compileDictionary, dictionaryFindings, pseudonymSpans, isPersonalCategory } from '../../src/index.js'
import type { Finding } from '../../src/index.js'
import { parse, type Gold } from './annotate.js'
import type { DictEntry } from './edge-cases.js'

/**
 * What runs for pseudonymization: everything on by default (credentials), the personal-data
 * profile, and URLs, internal host names and private addresses, which leave the machine too.
 */
export const PROFILE: string[] = [
  ...new Set([...detectors.filter((d) => d.defaultEnabled).map((d) => d.id), ...PERSONAL_DATA, 'url', 'internal_hostname', 'private_ip']),
]

/** Dictionary categories are the person's own, scored together as TERM; every kind of key as SECRET. */
const scored = (f: Finding, category: string): string => (f.type === 'dictionary' ? 'TERM' : isPersonalCategory(category) || category === 'TERM' ? category : 'SECRET')

export interface Span {
  start: number
  end: number
  category: string
  type: string
  value: string
}

/** The spans the pseudonymizer would replace in `text`. */
export function spansFor(text: string, dictionary: readonly DictEntry[] = []): Span[] {
  const findings = detect(text, { enabledDetectors: PROFILE })
  if (dictionary.length > 0) {
    findings.push(...dictionaryFindings(text, compileDictionary(dictionary.map((d) => ({ term: d.term, category: d.category, fuzzy: d.fuzzy ?? false })))))
  }
  return pseudonymSpans(findings).map((s) => ({ start: s.start, end: s.end, category: scored(s.finding, s.category), type: s.finding.type, value: text.slice(s.start, s.end) }))
}

export interface Tally {
  gold: number
  found: number
  /** found, and the replaced span is the marked value and nothing more */
  exact: number
  spans: number
  right: number
}

export interface Outcome {
  missed: Gold[]
  falseAlarms: Span[]
  /** values found inside a wider span */
  wide: Array<{ gold: Gold; span: Span }>
}

/** Score one text; adds to `tally` per category and returns what went wrong. */
export function scoreText(annotated: string, dictionary: readonly DictEntry[], tally: Map<string, Tally>): Outcome {
  const { text, gold } = parse(annotated)
  const spans = spansFor(text, dictionary)
  const t = (c: string): Tally => {
    let x = tally.get(c)
    if (!x) tally.set(c, (x = { gold: 0, found: 0, exact: 0, spans: 0, right: 0 }))
    return x
  }
  const missed: Gold[] = []
  const wide: Outcome['wide'] = []
  for (const g of gold) {
    t(g.category).gold++
    const cover = spans.find((s) => s.category === g.category && s.start <= g.start && s.end >= g.end)
    if (!cover) {
      missed.push(g)
      continue
    }
    t(g.category).found++
    if (cover.start === g.start && cover.end === g.end) t(g.category).exact++
    else wide.push({ gold: g, span: cover })
  }
  const falseAlarms: Span[] = []
  for (const s of spans) {
    t(s.category).spans++
    if (gold.some((g) => g.category === s.category && s.start < g.end && g.start < s.end)) t(s.category).right++
    else falseAlarms.push(s)
  }
  return { missed, falseAlarms, wide }
}

/** The categories with a fixed format a detector validates: the 99% gate applies to these. */
export const STRUCTURED = ['AHV', 'UID', 'IBAN', 'CARD', 'PHONE', 'EMAIL', 'IP', 'URL', 'HOST', 'SECRET']

const pct = (n: number, d: number): string => (d === 0 ? '–' : `${((100 * n) / d).toFixed(1)}%`)

/** A markdown table, structured categories first, then the rest. */
export function table(tally: Map<string, Tally>): string {
  const order = [...STRUCTURED, 'ADDRESS', 'TERM', 'NAME']
  const cats = [...tally.keys()].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b))
  const rows = cats.map((c) => {
    const x = tally.get(c)!
    return `| ${c} | ${x.gold} | ${x.found} | ${pct(x.found, x.gold)} | ${x.spans} | ${pct(x.right, x.spans)} | ${pct(x.exact, x.found)} |`
  })
  return ['| Category | Marked | Found | Recall | Replaced | Precision | Exact span |', '|---|---:|---:|---:|---:|---:|---:|', ...rows].join('\n')
}
