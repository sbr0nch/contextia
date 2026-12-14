import { compileDictionary, dictionaryMatches, type CompiledDictionary } from './dictionary.js'

// How confidential a text says it is, from the words that mark a document: "Streng vertraulich",
// "Nur für den internen Gebrauch", "RISERVATO", "For internal use only", "Betriebshandbuch".
// The result is a score from 0 to 100 and the words behind it, so a person can see why.
//
// The words are weighed, not counted. A phrase that is only ever a marking ("ad uso interno",
// "streng vertraulich") is enough on its own. An adjective is only enough when it is written as
// a stamp: alone on its line, in capitals, or followed by a colon or a dash (VERTRAULICH,
// "Riservato –"). In a sentence it is not ("ho riservato un tavolo", "vertrauliche
// Informationen" in an email footer), and a question about it ("What is confidential
// computing?") does not count at all. "intern", "internal" alone weigh little: they are
// everywhere ("internal server error", "bitte intern weiterleiten").
//
// It reads words, not meaning: a document that is confidential and does not say so scores 0.

export interface ConfidentialTerm {
  term: string
  /** Points the term adds; 50 or more is enough on its own at the default threshold. */
  weight: number
}

const PHRASE = 55 // a marking and nothing else
const WORD = 35 // a marking when written as a stamp
const HINT = 15 // a hint

/** The built-in marking words in German, Italian, English and French. */
export const CONFIDENTIAL_TERMS: readonly ConfidentialTerm[] = [
  ...[
    'streng vertraulich', 'strikt vertraulich', 'höchst vertraulich', 'nur für den internen gebrauch', 'nur zum internen gebrauch', 'nur für internen gebrauch',
    'geschäftsgeheimnis', 'geheimhaltungsvereinbarung', 'streng geheim',
    'strettamente riservato', 'strettamente confidenziale', 'ad uso interno', 'solo per uso interno', 'uso interno esclusivo', 'segreto aziendale', 'segreto industriale', 'accordo di riservatezza',
    'strictly confidential', 'highly confidential', 'for internal use only', 'internal use only', 'internal only', 'trade secret', 'non-disclosure agreement', 'under nda', 'top secret',
    'strictement confidentiel', 'usage interne', 'à usage interne', 'secret des affaires', 'accord de confidentialité',
  ].map((term) => ({ term, weight: PHRASE })),
  ...[
    'vertraulich', 'vertrauliche', 'vertraulicher', 'geheim', 'nur intern', 'nda',
    'riservato', 'riservata', 'riservati', 'confidenziale', 'confidenziali',
    'confidential',
    'confidentiel', 'confidentielle',
    'betriebshandbuch', 'personaldossier', 'personalakte', 'lohnliste', 'lohnabrechnung', 'lohnausweis', 'busta paga', 'cedolino', 'payslip', 'payroll', 'bulletin de salaire',
  ].map((term) => ({ term, weight: WORD })),
  ...['intern', 'interne', 'internal', 'interno', 'interna'].map((term) => ({ term, weight: HINT })),
]

/** The threshold the extension uses unless the person sets another. */
export const CONFIDENTIAL_THRESHOLD = 50

export interface Classification {
  /** 0 to 100. */
  score: number
  /** The words that made the score, each once, with the points it gave and where it was found. */
  terms: Array<{ term: string; points: number; stamp: boolean; start: number; end: number }>
}

const builtIn = compileDictionary(CONFIDENTIAL_TERMS.map((t) => ({ term: t.term, category: 'CONFIDENTIAL', fuzzy: false })), { anyCase: true })
const weightOf = new Map(CONFIDENTIAL_TERMS.map((t) => [t.term, t.weight]))

/** The line around [start, end). */
function lineAround(text: string, start: number, end: number): string {
  const from = text.lastIndexOf('\n', start - 1) + 1
  const to = text.indexOf('\n', end)
  return text.slice(from, to === -1 ? text.length : to)
}

/**
 * Written as a stamp: alone on its line, in capitals, or followed by a colon or a dash. Capitals
 * count from five letters, so an abbreviation in a sentence ("we signed the NDA") is not a stamp.
 */
function isStamp(text: string, start: number, end: number): boolean {
  const word = text.slice(start, end)
  if (/\p{L}{5}/u.test(word) && word === word.toUpperCase()) return true
  const line = lineAround(text, start, end)
  if (line.replace(word, '').replace(/[\s\p{P}]/gu, '') === '') return true
  return /^[ \t]*[:–—-]/.test(text.slice(end, end + 4))
}

/**
 * Score `text`. `own` adds the person's terms (a process, a system, a project name), each worth
 * its weight; `builtIn: false` leaves the built-in list out.
 */
export function classify(text: string, own: readonly ConfidentialTerm[] = [], opts: { builtIn?: boolean } = {}): Classification {
  const lists: Array<[CompiledDictionary, (term: string) => number]> = []
  if (opts.builtIn !== false) lists.push([builtIn, (t) => weightOf.get(t)!])
  if (own.length > 0) {
    const ownWeight = new Map(own.map((t) => [t.term, t.weight]))
    lists.push([compileDictionary(own.map((t) => ({ term: t.term, category: 'CONFIDENTIAL', fuzzy: false })), { anyCase: true }), (t) => ownWeight.get(t)!])
  }
  const best = new Map<string, { points: number; stamp: boolean; start: number; end: number }>()
  for (const [dict, weight] of lists) {
    for (const m of dictionaryMatches(text, dict)) {
      // a word in a question is asked about, not marked
      if (/\?\s*$/.test(lineAround(text, m.start, m.end))) continue
      const base = weight(m.entry.term)
      const stamp = isStamp(text, m.start, m.end)
      const points = base < PHRASE && stamp ? Math.round(base * 1.5) : base
      const prev = best.get(m.entry.term)
      if (!prev || points > prev.points) best.set(m.entry.term, { points, stamp, start: m.start, end: m.end })
    }
  }
  const terms = [...best].map(([term, v]) => ({ term, ...v })).sort((a, b) => b.points - a.points)
  const score = Math.min(100, terms.reduce((sum, t) => sum + t.points, 0))
  return { score, terms }
}
