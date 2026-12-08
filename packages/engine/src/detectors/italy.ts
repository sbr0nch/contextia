import type { Detector, RawMatch } from '../types.js'
import { namedNear } from './vendor-named.js'

// Italian personal and business identifiers. Both carry a check character, which is what keeps a
// look-alike out; both are personal data under the GDPR (a sole trader's partita IVA names them).

// Codice fiscale: surname and name (6 letters), year, month letter, day (+40 for women), place
// (a letter and 3 digits), check letter. Where two people would share one, digits are replaced by
// letters from the right (omocodia: 0-9 -> L M N P Q R S T U V).
const CODICE_FISCALE = /\b[A-Za-z]{6}[0-9LMNP-Vlmnp-v]{2}[ABCDEHLMPRSTabcdehlmprst][0-9LMNP-Vlmnp-v]{2}[A-Za-z][0-9LMNP-Vlmnp-v]{3}[A-Za-z]\b/g
const OMOCODIA = 'LMNPQRSTUV'
// The value of each character in an odd position (1st, 3rd, ...), 0-9 then A-Z sharing a table.
const ODD = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23]

function value(ch: string): number {
  const code = ch.charCodeAt(0)
  return code <= 57 ? code - 48 : code - 65
}

function digit(ch: string): number {
  return ch <= '9' ? Number(ch) : OMOCODIA.indexOf(ch)
}

export function codiceFiscaleValid(cf: string): boolean {
  const s = cf.toUpperCase()
  const day = digit(s[9]!) * 10 + digit(s[10]!)
  if (!((day >= 1 && day <= 31) || (day >= 41 && day <= 71))) return false
  let sum = 0
  for (let i = 0; i < 15; i++) sum += i % 2 === 0 ? ODD[value(s[i]!)]! : value(s[i]!)
  return s[15] === String.fromCharCode(65 + (sum % 26))
}

export const italyCodiceFiscale: Detector = {
  id: 'italy_codice_fiscale',
  label: 'Italian codice fiscale',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A valid Italian codice fiscale encodes a name, date and place of birth; it is personal data.',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(CODICE_FISCALE)) {
      const cf = m[0]
      // written in one case, as forms and documents do; mixed case is an identifier in code
      if (cf !== cf.toUpperCase() && cf !== cf.toLowerCase()) continue
      if (!codiceFiscaleValid(cf)) continue
      out.push({ start: m.index!, end: m.index! + cf.length, match: cf })
    }
    return out
  },
  fixtures: {
    positives: [
      'RSSMRA80A01H501U',
      'codice fiscale: BNCLRA92M45F205O', // a woman: day 05 + 40
      'cf vrdgpp85t10l219g', // lower case
      'BNCLRA92M45F2LSY', // omocodia: the place digits 1 and 6 written as letters
      'RSSMRA80A0MHRLMK', // omocodia reaching the day
    ],
    negatives: [
      'RSSMRA80A01H501A', // wrong check letter
      'RSSMRA80A35H501U', // day 35 does not exist
      'RSSMRA80Z01H501U', // Z is not a month
      'RssMra80A01H501U', // mixed case
      'ABCDEFGHIJKLMNOP', // no digits where the date goes
    ],
  },
}

// Partita IVA: 11 digits, a 7-digit number, a 3-digit provincial office code and a Luhn check digit.
// An 11-digit number is too common to report alone, so it needs its label (P.IVA, Partita IVA,
// VAT number) or the VIES form `IT` + 11 digits.
const LABELLED =
  /(?:\bP\.?[ \t]?I\.?V\.?A\.?|\bpartita[ \t]+I\.?V\.?A\.?|\bVAT(?:[ \t]+(?:no|nr|number|id|code|reg(?:istration)?(?:[ \t]+(?:no|number))?)\b\.?)?)(?:[ \t]*(?:\/|e|and)[ \t]*C\.?F\.?)?[ \t]*(?:n[.°º]?|nr\.?)?[ \t]*:?[ \t]*(?:IT[ \t]?)?(\d{11})(?!\d)/gi
const VIES = /\bIT(\d{11})(?!\d)/g

export function partitaIvaValid(piva: string): boolean {
  const office = Number(piva.slice(7, 10))
  if (!((office >= 1 && office <= 100) || office === 120 || office === 121 || office === 888 || office === 999)) return false
  let sum = 0
  for (let i = 0; i < 10; i++) {
    let d = Number(piva[i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return (10 - (sum % 10)) % 10 === Number(piva[10])
}

export const italyPartitaIva: Detector = {
  id: 'italy_partita_iva',
  label: 'Italian partita IVA',
  severity: 'warning',
  defaultEnabled: false,
  rationale: "A valid Italian VAT number; for a sole trader it identifies the person.",
  scan(text) {
    const out: RawMatch[] = []
    const seen = new Set<number>()
    for (const re of [LABELLED, VIES]) {
      for (const m of text.matchAll(re)) {
        const piva = m[1]!
        const start = m.index! + m[0].length - piva.length
        if (seen.has(start) || !partitaIvaValid(piva)) continue
        seen.add(start)
        out.push({ start, end: start + piva.length, match: piva })
      }
    }
    return out.sort((a, b) => a.start - b.start)
  },
  fixtures: {
    positives: [
      'P.IVA 04825710058',
      'Partita IVA: 13956200094',
      'P. IVA n. 07154290121',
      'VAT number: IT 73501870882',
      'IT04825710058', // the VIES form
      'C.F. e P.IVA 13956200094', // the label after the codice fiscale's
      'P.IVA/C.F. 07154290121',
      'P.IVA IT04825710058', // the label and the VIES form: one finding
    ],
    negatives: [
      '04825710058', // no label
      'P.IVA 04825710059', // wrong check digit
      'ordine 13956200094 del 3 marzo', // a number without its label
      'P.IVA 04825711106', // the check digit holds, but there is no office 110
    ],
  },
}

// Carta d'identità: the electronic one is 2 letters, 5 digits, 2 letters (`CA12345AB`); the paper
// one 2 letters and 7 digits (`AY1234567`). Neither has a check character, and both shapes are
// common codes, so the document is asked for by name.
const ID_CARD = /(?<![\w-])(?:[A-Z]{2}\d{5}[A-Z]{2}|[A-Z]{2}\d{7})(?![\w-])/g
const ID_CARD_NAMES = /carta\s+d['’]?\s*identit|carta\s+di\s+identit|\bC\.?I\.?E\.?\b|documento\s+d['’]?\s*identit|identity\s+card|\bID\s+card\b|n(?:umero|r?\.)\s*(?:del\s+)?documento/i

export const italyIdCard: Detector = {
  id: 'italy_id_card',
  label: "Italian identity card number (carta d'identità)",
  severity: 'warning',
  defaultEnabled: false,
  rationale: "An identity card number identifies one person and is asked for to open accounts; it is personal data.",
  scan(text) {
    const out: RawMatch[] = []
    if (!ID_CARD_NAMES.test(text)) return out
    for (const m of text.matchAll(ID_CARD)) {
      const start = m.index!
      const end = start + m[0].length
      if (!namedNear(text, start, end, ID_CARD_NAMES)) continue
      out.push({ start, end, match: m[0] })
    }
    return out
  },
  fixtures: {
    positives: ["Carta d'identità n. CA12345AB", 'CIE: CA00000AA', 'numero documento AY1234567', "carta d’identità elettronica CB98765XZ"],
    negatives: ['CA12345AB', 'order CA12345AB shipped', "carta d'identità: ca12345ab", 'CIE: CA1234AB'],
  },
}

// Italian phone numbers as people write them: `+39 333 123 4567`, `0039 06 1234 5678`,
// `333 1234567`. With the country code they are reported anywhere; a mobile number without it
// (3 and 9 more digits) only next to a word that says it is a phone number.
const WITH_CODE = /(?<![\w+])(?:\+|00)39[ .-]?(?:3\d{2}[ .-]?\d{3}[ .-]?\d{3,4}|0\d{1,3}[ .-]?\d{3,4}[ .-]?\d{3,4})(?![\w-])/g
const MOBILE = /(?<![\w+.-])3\d{2}[ .-]?\d{3}[ .-]?\d{3,4}(?![\w-])/g
const PHONE_NAMES = /\btel\b|\btel\.|telefono|cellulare|\bcell\b|\bcell\.|phone|mobile|whats ?app|chiamami|chiamare|numero|contatto|recapito|\bsms\b/i

export const italyPhone: Detector = {
  id: 'italy_phone',
  label: 'Italian phone number',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A personal phone number reaches one person directly; it is personal data.',
  scan(text) {
    const out: RawMatch[] = []
    const taken = new Set<number>()
    for (const m of text.matchAll(WITH_CODE)) {
      taken.add(m.index! + m[0].length)
      out.push({ start: m.index!, end: m.index! + m[0].length, match: m[0] })
    }
    if (PHONE_NAMES.test(text)) {
      for (const m of text.matchAll(MOBILE)) {
        const start = m.index!
        const end = start + m[0].length
        if (taken.has(end)) continue
        if (!namedNear(text, start, end, PHONE_NAMES)) continue
        out.push({ start, end, match: m[0] })
      }
    }
    return out.sort((a, b) => a.start - b.start)
  },
  fixtures: {
    positives: ['+39 333 123 4567', '+393331234567', '0039 06 1234 5678', 'cell. 333 1234567', 'chiamami al 347-123-4567'],
    negatives: ['333 1234567', 'ordine 3331234567', '+39 333', 'tel. 0612345678'],
  },
}
