import type { Finding } from './types.js'
import { clusterOverlaps } from './redact.js'
import { fold } from './dictionary.js'

// Pseudonymization: each value found is replaced by a placeholder that says what kind of value
// it was and which one, [EMAIL_1], [PHONE_2], [CUSTOMER_1], so the AI can still follow who wrote
// to whom and which account is which, without seeing the values.
//
// Within one Pseudonymizer the same value always gets the same placeholder, also when it is
// written differently: an IBAN with and without spaces, +41 79 412 33 18 and 079 412 33 18,
// an email in capitals, "Müller AG" and "MUELLER AG" from the dictionary. Where it is kept and
// for how long (one browser tab, one proxy request) is the caller's choice; this class keeps it
// in memory only and never writes it anywhere.
//
// This is pseudonymization, not anonymization. The text around a placeholder can still say who
// it is ("the CEO of [CUSTOMER_1] in Lugano"), and a value the detectors do not recognise (a
// name that is not in the dictionary) is not replaced. Under the GDPR and the Swiss FADP,
// pseudonymized data is still personal data.

/**
 * The placeholder category for each personal-data detector. A detector not listed finds a
 * credential, and its placeholder names it ([GITHUB_TOKEN_1], [AWS_ACCESS_KEY_ID_1]): the AI
 * still knows what kind of key was there, as it did with ⟨redacted:github_token⟩.
 */
const CATEGORY: Readonly<Record<string, string>> = {
  email: 'EMAIL',
  phone_e164: 'PHONE',
  italy_phone: 'PHONE',
  dach_phone: 'PHONE',
  iban: 'IBAN',
  credit_card: 'CARD',
  swiss_ahv: 'AHV',
  swiss_uid: 'UID',
  street_address: 'ADDRESS',
  ip_address: 'IP',
  private_ip: 'IP',
  url: 'URL',
  internal_hostname: 'HOST',
  italy_codice_fiscale: 'TAX_ID',
  germany_steuer_id: 'TAX_ID',
  portugal_nif: 'TAX_ID',
  italy_partita_iva: 'VAT_ID',
  italy_id_card: 'ID_NUMBER',
  spain_dni: 'ID_NUMBER',
  france_nir: 'ID_NUMBER',
  germany_id_card: 'ID_NUMBER',
  austria_svnr: 'ID_NUMBER',
  netherlands_bsn: 'ID_NUMBER',
  belgium_rrn: 'ID_NUMBER',
  poland_pesel: 'ID_NUMBER',
  sweden_personnummer: 'ID_NUMBER',
  finland_hetu: 'ID_NUMBER',
  norway_fnr: 'ID_NUMBER',
  ireland_ppsn: 'ID_NUMBER',
  uk_nhs: 'ID_NUMBER',
  uk_nino: 'ID_NUMBER',
  us_ssn: 'ID_NUMBER',
  us_itin: 'ID_NUMBER',
  india_aadhaar: 'ID_NUMBER',
  india_pan: 'ID_NUMBER',
  custom: 'TERM',
}
const PERSONAL = new Set(Object.values(CATEGORY).filter((c) => c !== 'TERM'))

/** What kind of value a finding is, as its placeholder names it. */
export function categoryOf(f: Pick<Finding, 'type' | 'category'>): string {
  return f.category ?? CATEGORY[f.type] ?? (f.type.toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'SECRET')
}

/** Whether a category is one of the personal-data kinds above (not a credential, not a list's own). */
export const isPersonalCategory = (category: string): boolean => PERSONAL.has(category)

/**
 * The identity of a value within its category: what is left when the ways of writing it are
 * removed. Two values with the same identity get the same placeholder.
 */
export function identityOf(category: string, value: string): string {
  switch (category) {
    case 'EMAIL':
    case 'HOST':
    case 'IP':
      return value.toLowerCase()
    case 'URL':
      return value.toLowerCase().replace(/\/+$/, '')
    case 'PHONE':
      // The last nine digits: +41 79 412 33 18, 0041 79 412 33 18, +41 (0)79 412 33 18 and
      // 079 412 33 18 are one number. Nine digits is a Swiss number without its 0.
      return value.replace(/\D/g, '').slice(-9)
    case 'IBAN':
    case 'CARD':
    case 'AHV':
    case 'UID':
    case 'TAX_ID':
    case 'VAT_ID':
    case 'ID_NUMBER':
      return value.replace(/[^0-9A-Za-z]/g, '').toUpperCase()
    case 'ADDRESS':
    case 'TERM':
      // words: folded as the dictionary folds them, so "Müller AG", "MUELLER AG" and "Mueller-AG"
      // are one (a dictionary match carries its entry, so this is for the rest)
      return fold(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ')
    default:
      // a key, or anything else: written differently is different. Two keys that differ only in
      // case are two keys, and putting one back for the other would be wrong.
      return value
  }
}

/** A span the pseudonymizer replaces, and with which category. */
export interface PseudonymSpan {
  start: number
  end: number
  category: string
  /** The finding that names the span (overlapping findings are replaced as one). */
  finding: Finding
}

/**
 * The spans `findings` would replace, overlapping findings merged into one span as redact()
 * merges them. Pure; assigns no placeholders.
 */
export function pseudonymSpans(findings: readonly Finding[]): PseudonymSpan[] {
  return clusterOverlaps(findings).map((c) => ({ start: c.start, end: c.end, category: categoryOf(c.pick), finding: c.pick }))
}

/** One replacement made: where, by what. The original value is not in it. */
export interface Replacement {
  /** Offsets in the text that was pseudonymized. */
  start: number
  end: number
  category: string
  placeholder: string
}

/** A placeholder as this module writes it: [CATEGORY_N]. */
export const PLACEHOLDER = /\[([A-Z][A-Z0-9_]*)_(\d+)\]/g

export class Pseudonymizer {
  /** category + identity → placeholder */
  private readonly byIdentity = new Map<string, string>()
  /** placeholder → the value as it was first written */
  private readonly originals = new Map<string, string>()
  /** how many placeholders each category has handed out */
  private readonly counts = new Map<string, number>()

  /** How many different values have a placeholder. */
  get size(): number {
    return this.originals.size
  }

  /** The placeholder for a value, the same one every time the same value comes back. */
  placeholderFor(category: string, value: string, entity?: string): string {
    const id = `${category}\u0000${entity ?? identityOf(category, value)}`
    const known = this.byIdentity.get(id)
    if (known) return known
    const n = (this.counts.get(category) ?? 0) + 1
    this.counts.set(category, n)
    const placeholder = `[${category}_${n}]`
    this.byIdentity.set(id, placeholder)
    this.originals.set(placeholder, value)
    return placeholder
  }

  /** Replace every finding in `text` by its placeholder. Overlapping findings become one placeholder. */
  pseudonymize(text: string, findings: readonly Finding[]): { text: string; replacements: Replacement[] } {
    let out = ''
    let cursor = 0
    const replacements: Replacement[] = []
    for (const s of pseudonymSpans(findings)) {
      const value = text.slice(s.start, s.end)
      // A dictionary match carries the entry it matched, so "MUELLER AG" gets Müller AG's placeholder.
      // When other findings widened the span, the span's own text is the identity.
      const whole = s.finding.start === s.start && s.finding.end === s.end
      const placeholder = this.placeholderFor(s.category, value, whole ? s.finding.entity : undefined)
      out += text.slice(cursor, s.start)
      replacements.push({ start: out.length, end: out.length + placeholder.length, category: s.category, placeholder })
      out += placeholder
      cursor = s.end
    }
    return { text: out + text.slice(cursor), replacements }
  }

  /**
   * Put the values back: every placeholder this pseudonymizer handed out is replaced by the value
   * it stands for. Placeholders it did not hand out ([EMAIL_9] typed by someone) are left as they are.
   */
  rehydrate(text: string): string {
    return text.replace(PLACEHOLDER, (p) => this.originals.get(p) ?? p)
  }

  /** The value a placeholder stands for, as it was first written. Undefined for one it did not hand out. */
  valueOf(placeholder: string): string | undefined {
    return this.originals.get(placeholder)
  }

  /** Where `text` holds placeholders this pseudonymizer handed out. Others are not listed. */
  find(text: string): Array<{ placeholder: string; start: number; end: number }> {
    const found: Array<{ placeholder: string; start: number; end: number }> = []
    for (const m of text.matchAll(PLACEHOLDER)) {
      if (this.originals.has(m[0])) found.push({ placeholder: m[0], start: m.index, end: m.index + m[0].length })
    }
    return found
  }

  /**
   * A copy with the same placeholders, to change without changing this one: pseudonymizing a text
   * on the copy shows which placeholders it would get, and the next value here still gets the
   * number it would have had.
   */
  copy(): Pseudonymizer {
    const c = new Pseudonymizer()
    for (const [k, v] of this.byIdentity) c.byIdentity.set(k, v)
    for (const [k, v] of this.originals) c.originals.set(k, v)
    for (const [k, v] of this.counts) c.counts.set(k, v)
    return c
  }

  /** The placeholders handed out, in order, with their category. Values are not included. */
  placeholders(): Array<{ placeholder: string; category: string }> {
    return [...this.originals.keys()].map((placeholder) => ({ placeholder, category: placeholder.slice(1, placeholder.lastIndexOf('_')) }))
  }

  /** Forget every value: the next one starts again at _1. */
  clear(): void {
    this.byIdentity.clear()
    this.originals.clear()
    this.counts.clear()
  }
}
