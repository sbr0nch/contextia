import type { Finding } from './types.js'

// A person's own list of names to pseudonymize: customers, projects, people, internal terms.
// It comes from a CSV they export from their CRM or write by hand, and it is matched in the text
// in two ways:
//
//   exact  the same words, ignoring case, accents and how an umlaut is written: "Müller AG"
//          also finds "MUELLER AG" and "Muller AG" is NOT exact (one letter is missing).
//   fuzzy  the same words with a letter or two off: a typo ("Costruzoni"), a genitive
//          ("Brunners"), a missing umlaut ("Muller"). One letter in a name of six letters or
//          more, two from eleven; never in a word shorter than five, and never the first
//          letter: "Meier" never finds "Geier", and "Rossi" (five letters) is matched exactly,
//          so it never finds "rosso".
//
// A term written with a capital ("Frank", "Edelweiss") is only found with a capital, so the
// adjective in "frank und frei" is left alone. What cannot be told apart is the same word used
// both ways with a capital: the project "Edelweiss" and the flower at the start of a sentence.
// A list made of ordinary words will find ordinary words.
//
// Everything here is pure: no storage, no network. The list is compiled once into an index
// (compileDictionary) and the index is reused for every scan.

/** One line of the list. */
export interface DictionaryEntry {
  /** The name as it should be recognised, e.g. "Brunner Logistik AG". */
  term: string
  /** What it is, used in the placeholder: CUSTOMER gives [CUSTOMER_1]. Letters, digits and _. */
  category: string
  /** Also find close spellings (see above). */
  fuzzy: boolean
  /** How a match is named where it is shown. Default: "Your list: CATEGORY". */
  label?: string
  /**
   * The name this one is another way of writing, when it is not the term itself: "Keller" for
   * "Anna Keller". A match then gets the placeholder of that name (see linkNames in names.ts).
   */
  entity?: string
}

/** Fold a word for comparison: lower case, umlauts as two letters, accents removed. */
export function fold(word: string): string {
  return word
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
}

// A word: letters and digits, with an apostrophe inside it (d'Este, l'Ufficio) kept in the word.
const WORD = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu
// What may stand between two words of one name: a space, a hyphen, a dot, an ampersand, a slash.
// Not a comma: "Keller, Thomas" in a list of names is two people, not Keller Treuhand.
const GAP = /^[ \t \-–.&/]{1,3}$/

interface Token {
  start: number
  end: number
  folded: string
  /** Starts with an upper-case letter. */
  capital: boolean
}

function tokenize(text: string): Token[] {
  const out: Token[] = []
  for (const m of text.matchAll(WORD)) {
    const first = m[0][0]!
    out.push({ start: m.index, end: m.index + m[0].length, folded: fold(m[0]), capital: first !== first.toLowerCase() })
  }
  return out
}

/** A term as the dictionary compares it: its words, folded, joined by one space. */
export const termKey = (term: string): string => tokenize(term).map((t) => t.folded).join(' ')

interface Compiled {
  entry: DictionaryEntry
  words: string[]
  /** The term starts with a capital, so the text must too. */
  capital: boolean
  /** How many letters may differ in all (0 for an exact entry). */
  budget: number
  /** The term folded (or the name it is another way of writing), as one string: the identity of what it names. */
  key: string
}

export interface CompiledDictionary {
  /** By the first word, folded. */
  exact: Map<string, Compiled[]>
  /** Fuzzy entries by the first letter of their first word. */
  fuzzy: Map<string, Compiled[]>
  size: number
}

/** Letters a fuzzy match may get wrong: none under six, one from six, two from eleven. */
export function budgetFor(length: number): number {
  return length >= 11 ? 2 : length >= 6 ? 1 : 0
}

/** Index a list for matching. Entries whose term has no letters or digits are skipped. */
export function compileDictionary(entries: readonly DictionaryEntry[], opts: { anyCase?: boolean } = {}): CompiledDictionary {
  const exact = new Map<string, Compiled[]>()
  const fuzzy = new Map<string, Compiled[]>()
  let size = 0
  for (const entry of entries) {
    const words = tokenize(entry.term).map((t) => t.folded)
    if (words.length === 0) continue
    const entity = entry.entity === undefined ? [] : tokenize(entry.entity).map((t) => t.folded)
    const key = (entity.length > 0 ? entity : words).join(' ')
    const first = entry.term.trim()[0]!
    const c: Compiled = {
      entry,
      words,
      capital: !opts.anyCase && first !== first.toLowerCase(),
      budget: entry.fuzzy ? budgetFor(words.join('').length) : 0,
      key,
    }
    const add = (map: Map<string, Compiled[]>, k: string): void => {
      const list = map.get(k)
      if (list) list.push(c)
      else map.set(k, [c])
    }
    add(exact, words[0]!)
    if (c.budget > 0) add(fuzzy, words[0]![0]!)
    size++
  }
  return { exact, fuzzy, size }
}

/**
 * Edit distance with transpositions (optimal string alignment), or `max + 1` as soon as it is
 * known to be larger than `max`. Cheap for the one or two edits a fuzzy match allows.
 */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev2: number[] = []
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1)
      cur.push(v)
      if (v < best) best = v
    }
    if (best > max) return max + 1
    prev2 = prev
    prev = cur
  }
  return prev[b.length]!
}

// Fuzzy matching compares every word against the fuzzy entries that start with its letter. Past
// this many characters only exact matches are looked for, so a huge paste stays fast; the text
// within it is still matched in full.
export const FUZZY_LIMIT = 300_000

/** How `c` matches the words from `i`: the edits it took, or -1 when it does not. */
function matchAt(text: string, tokens: Token[], i: number, c: Compiled, allowFuzzy: boolean): number {
  if (i + c.words.length > tokens.length) return -1
  if (c.capital && !tokens[i]!.capital) return -1
  let edits = 0
  for (let k = 0; k < c.words.length; k++) {
    const t = tokens[i + k]!
    if (k > 0 && !GAP.test(text.slice(tokens[i + k - 1]!.end, t.start))) return -1
    const w = c.words[k]!
    if (t.folded === w) continue
    // a word that differs: only in a fuzzy entry, only a long word, only with its first letter
    if (!allowFuzzy || c.budget === 0 || w.length < 5 || t.folded[0] !== w[0]) return -1
    // what is left of the term's budget, and never more than this one word allows
    const cap = Math.min(c.budget - edits, budgetFor(w.length + 1))
    const d = editDistance(t.folded, w, cap)
    if (d > cap) return -1
    edits += d
  }
  return edits
}

/** Where the list's terms are in `text`, longest first where two start at the same word. */
export function dictionaryMatches(text: string, dict: CompiledDictionary): Array<{ start: number; end: number; entry: DictionaryEntry; key: string; edits: number }> {
  const out: Array<{ start: number; end: number; entry: DictionaryEntry; key: string; edits: number }> = []
  if (dict.size === 0) return out
  const tokens = tokenize(text)
  for (let i = 0; i < tokens.length; ) {
    const t = tokens[i]!
    const allowFuzzy = t.start < FUZZY_LIMIT
    const candidates = [...(dict.exact.get(t.folded) ?? []), ...(allowFuzzy && t.folded.length >= 5 ? (dict.fuzzy.get(t.folded[0]!) ?? []) : [])]
    let best: { c: Compiled; edits: number } | null = null
    for (const c of candidates) {
      const edits = matchAt(text, tokens, i, c, allowFuzzy)
      if (edits < 0) continue
      // the entry with more words wins, then the one with fewer edits
      if (!best || c.words.length > best.c.words.length || (c.words.length === best.c.words.length && edits < best.edits)) best = { c, edits }
    }
    if (!best) {
      i++
      continue
    }
    const last = tokens[i + best.c.words.length - 1]!
    out.push({ start: t.start, end: last.end, entry: best.c.entry, key: best.c.key, edits: best.edits })
    i += best.c.words.length
  }
  return out
}

/** Findings for the list's terms in `text`, typed `dictionary` with the entry's category. */
export function dictionaryFindings(text: string, dict: CompiledDictionary): Finding[] {
  return dictionaryMatches(text, dict).map((m) => ({
    id: `dictionary:${m.start}:${m.end}`,
    type: 'dictionary',
    label: m.entry.label ?? `Your list: ${m.entry.category}`,
    severity: 'warning',
    start: m.start,
    end: m.end,
    match: text.slice(m.start, m.end),
    rationale: m.edits === 0 ? 'Matched a name in your list.' : 'Matched a name in your list, spelled slightly differently.',
    category: m.entry.category,
    entity: m.key,
  }))
}

// ---------------------------------------------------------------------------------------------
// CSV import. The file is read where the person chose it; nothing is sent anywhere.
//
//   term[,category[,match]]
//   Brunner Logistik AG;CUSTOMER;fuzzy
//   "Keller, Treuhand";KUNDE
//   Projekt Alpstein,PROJECT
//
// Commas, semicolons (what Excel writes in Switzerland and Germany) or tabs. A first line that
// names the columns (term, Begriff, termine, name...) is skipped. A missing category is TERM.
// The third column says fuzzy (also: ähnlich, simile, approx, yes, ja, sì, 1, true) or exact.

export const MAX_ENTRIES = 20_000
const HEADER = new Set(['term', 'terms', 'begriff', 'begriffe', 'termine', 'termini', 'terme', 'name', 'nome', 'nom', 'value', 'wert', 'valore', 'valeur', 'eintrag'])
const FUZZY_WORDS = new Set(['fuzzy', 'aehnlich', 'ahnlich', 'simile', 'approx', 'approximate', 'yes', 'ja', 'si', 'oui', '1', 'true', 'x'])
const EXACT_WORDS = new Set(['', 'exact', 'exakt', 'genau', 'esatto', 'exact match', 'no', 'nein', 'non', '0', 'false'])

/** One CSV record per line, with quoted fields ("a ""quoted"" name", "a, b"). */
function records(csv: string, sep: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i]!
    if (quoted) {
      if (ch === '"' && csv[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"' && field.trim() === '') {
      field = ''
      quoted = true
    } else if (ch === sep) {
      row.push(field)
      field = ''
    } else if (ch === '\n') {
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else if (ch !== '\r') field += ch
  }
  row.push(field)
  rows.push(row)
  return rows
}

/** The separator the first line uses most, outside quotes: comma, semicolon or tab. */
function separator(csv: string): string {
  const line = csv.split('\n', 1)[0]!.replace(/"[^"]*"/g, '')
  const counts = [',', ';', '\t'].map((s) => [s, line.split(s).length - 1] as const)
  counts.sort((a, b) => b[1] - a[1])
  return counts[0]![1] > 0 ? counts[0]![0] : ','
}

/** A category as a placeholder can carry it: upper case, A-Z, 0-9 and _, at most 24 characters. */
export function cleanCategory(raw: string): string {
  const c = fold(raw.trim()).toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24)
  return /^[A-Z]/.test(c) ? c : 'TERM'
}

/** Read a CSV list. Lines that cannot be used are reported by number and left out. */
export function parseDictionaryCsv(csv: string): { entries: DictionaryEntry[]; errors: string[] } {
  const text = csv.replace(/^﻿/, '')
  const rows = records(text, separator(text))
  const entries: DictionaryEntry[] = []
  const errors: string[] = []
  const seen = new Set<string>()
  rows.forEach((cells, n) => {
    const line = n + 1
    const term = cells[0]!.trim() // a record has one field at least
    if (term === '' && cells.every((c) => c.trim() === '')) return // an empty line
    if (n === 0 && HEADER.has(fold(term))) return
    if (term.replace(/[^\p{L}\p{N}]/gu, '').length < 2) return void errors.push(`line ${line}: "${term}" is too short to match safely`)
    if (term.length > 200) return void errors.push(`line ${line}: longer than 200 characters`)
    const match = fold((cells[2] ?? '').trim())
    if (!FUZZY_WORDS.has(match) && !EXACT_WORDS.has(match)) errors.push(`line ${line}: "${cells[2]!.trim()}" is not exact or fuzzy; read as exact`)
    const key = tokenize(term).map((t) => t.folded).join(' ')
    if (seen.has(key)) return
    if (entries.length >= MAX_ENTRIES) return void errors.push(`line ${line}: more than ${MAX_ENTRIES} entries; the rest were left out`)
    seen.add(key)
    entries.push({ term, category: cleanCategory(cells[1] ?? ''), fuzzy: FUZZY_WORDS.has(match) })
  })
  return { entries, errors }
}
