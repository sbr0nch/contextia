import type { Detector, RawMatch } from '../types.js'

// Swiss identifiers. Both carry a check digit, which is what keeps look-alikes out: a 13-digit
// order number that starts with 756 passes the AHV check one time in ten, and an invented
// "CHE-123.456.789" fails the UID check, so the example people copy from forms is not reported.

// ---------------------------------------------------------------------------------------------
// AHV / AVS number (Sozialversicherungsnummer, numéro AVS, numero AVS): 756, nine digits, and
// an EAN-13 check digit. Printed as 756.1234.5678.97; typed with spaces, without separators, or
// with the last pair split off. Any single space, dot or no-break space may sit between two
// digits, so every way of grouping it is read, and the digits are then checked as a whole.
const AHV = /(?<!\d)756(?:[ .\u00a0]?\d){10}(?!\d)/g

/** EAN-13: weights 1 and 3 from the left over the first twelve digits; the sum plus the check is a multiple of ten. */
export function ean13Valid(d: string): boolean {
  let sum = 0
  for (let i = 0; i < 12; i++) sum += (d.charCodeAt(i) - 48) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10 === d.charCodeAt(12) - 48
}

export const swissAhv: Detector = {
  id: 'swiss_ahv',
  label: 'Swiss social security number (AHV/AVS)',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A checksum-valid AHV/AVS number identifies one insured person for life; it is personal data.',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(AHV)) {
      // the pattern allows only separators between the 13 digits, so removing them leaves 13
      if (ean13Valid(m[0].replace(/[ .\u00a0]/g, ''))) out.push({ start: m.index, end: m.index + m[0].length, match: m[0] })
    }
    return out
  },
  fixtures: {
    positives: ['AHV-Nr.: 756.1234.5678.97', '7561234567897', 'numero AVS 756 1234 5678 97', 'AHV 756.1234.5678 97'],
    negatives: ['756.1234.5678.98', 'Bestellung 7561234 vom 12.03.', '17561234567897', '756.1234.5678.9'],
  },
}

// ---------------------------------------------------------------------------------------------
// UID (Unternehmens-Identifikationsnummer, IDE, IDI): CHE and nine digits, the last a check digit
// (eCH-0097: weights 5 4 3 2 7 6 5 4, then 11 minus the sum mod 11; 11 stands for 0, and a
// number whose check would be 10 is never issued). Written CHE-123.456.789, often followed by
// MWST, TVA or IVA when it is the VAT number; that word is left in the text.
const UID = /\bCHE[- \u00a0]?(\d{3})([. \u00a0]?)(\d{3})\2(\d{3})(?!\d)/g
const UID_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4]

export function uidValid(nine: string): boolean {
  let sum = 0
  for (let i = 0; i < 8; i++) sum += (nine.charCodeAt(i) - 48) * UID_WEIGHTS[i]!
  const check = 11 - (sum % 11)
  return check !== 10 && (check === 11 ? 0 : check) === nine.charCodeAt(8) - 48
}

export const swissUid: Detector = {
  id: 'swiss_uid',
  label: 'Swiss business identification number (UID)',
  severity: 'warning',
  defaultEnabled: false,
  rationale: "A checksum-valid UID names one company; for a sole proprietorship it names a person.",
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(UID)) {
      if (uidValid(m[1]! + m[3]! + m[4]!)) out.push({ start: m.index, end: m.index + m[0].length, match: m[0] })
    }
    return out
  },
  fixtures: {
    positives: ['CHE-116.281.710', 'UID CHE116281710', 'CHE 116 281 710 MWST', 'IDE CHE-116.281.710 TVA'],
    negatives: ['CHE-123.456.789', 'CHE-116.281.711', 'CHE-116.281.7101', 'CHE-116 281.710'],
  },
}

// ---------------------------------------------------------------------------------------------
// Street addresses as they are written in Switzerland and Liechtenstein, and in Germany, Austria
// and Italy, which share the forms: the street, then the house number. A street without a
// number ("an der Bahnhofstrasse") names a place, not a home, and is left alone; so is a postcode
// and town on its own ("8001 Zürich"). When the postcode and town follow the street, on the same
// line after a comma or on the next line, they are part of the same address.
//
// German: one word ending in a street word, with an optional word before it ("Untere
// Bahnhofstrasse"). Italian and French: a street word first, then the name, with the small
// words of a name in lower case ("Piazza della Riforma", "Rue du Marché").
const DE_WORD = '(?:[Ss]tra(?:ss|ß)e|[Ss]tr\\.|[Gg]asse|[Ww]eg|[Pp]latz|[Aa]llee|[Qq]uai|[Rr]ing|[Rr]ain|[Gg]raben|[Hh]alde|[Ss]teig)'
const DE_STREET = `(?:\\p{Lu}[\\p{Ll}-]+[ \\u00a0])?\\p{Lu}[\\p{L}-]*${DE_WORD}`
const PARTICLE = "(?:della|delle|dello|dei|degli|del|di|da|dal|al|alla|san|santa|de|du|des|la|le|les|d'|l')"
const NAME_WORDS = `(?:(?:\\p{Lu}[\\p{L}'.-]*|${PARTICLE})[ \\u00a0]+){1,5}`
const IT_FR_STREET = `(?:Via|Viale|Vicolo|Piazza|Piazzale|Piazzetta|Corso|Largo|Contrada|Salita|Riva|Lungolago|Rue|Avenue|Av\\.|Chemin|Ch\\.|Route|Rte|Place|Boulevard|Quai|Impasse|Allée|Ruelle)[ \\u00a0]+${NAME_WORDS}`
const BOX = '(?:Postfach|Case postale|Casella postale|P\\.?O\\.? Box)[ \\u00a0]+'
const NUMBER = '\\d{1,4}[a-z]?(?:[ \\u00a0]?[-/][ \\u00a0]?\\d{1,4}[a-z]?)?'
// The town: one word ("Zürich", "Rapperswil-Jona"), after one of the words a town's name can start
// with ("St. Gallen", "Bad Ragaz", "La Chaux-de-Fonds"), or two words joined by a small word
// ("Stein am Rhein", "Muri bei Bern"). A full stop after the town ends the sentence, not the name.
const TOWN_WORD = "\\p{Lu}[\\p{L}'-]*"
const TOWN_START = '(?:(?:St|Ste|Sta)\\.[ \\u00a0]?|(?:Sankt|Bad|La|Le|Les|Val|San|Santa|Monte)[ \\u00a0])'
const TOWN = `${TOWN_START}?${TOWN_WORD}(?:[ \\u00a0](?:am|an der|bei|im|ob|sur|sous|sul)[ \\u00a0]${TOWN_WORD})?`
const POSTCODE = `(?:,[ \\u00a0]*|[ \\u00a0]*\\r?\\n[ \\u00a0]*)(?:(?:CH|LI|FL|D|A)-)?\\d{4,5}[ \\u00a0]+${TOWN}`
const STREET_ADDRESS = new RegExp(
  `(?<![\\p{L}\\d])(?:${DE_STREET}[ \\u00a0]|${IT_FR_STREET}|${BOX})${NUMBER}(?![\\p{L}\\d])(?:${POSTCODE})?`,
  'gu',
)

export const streetAddress: Detector = {
  id: 'street_address',
  label: 'Street address',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A street and house number locate a home or an office; with a name next to them they are personal data.',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(STREET_ADDRESS)) out.push({ start: m.index, end: m.index + m[0].length, match: m[0] })
    return out
  },
  fixtures: {
    positives: [
      'Lieferadresse: Bahnhofstrasse 12, 8001 Zürich',
      'Seefeldstrasse 5\n8008 Zürich',
      'Via Nassa 5, 6900 Lugano',
      'Rue du Marché 10, CH-1204 Genève',
      'Postfach 1234, 8021 Zürich',
      'Hauptstraße 5',
      'Bahnhofstrasse 105, 9000 St. Gallen',
      'Seestrasse 3, 8260 Stein am Rhein.',
    ],
    negatives: ['an der Bahnhofstrasse gibt es viele Läden', 'Treffen in 8001 Zürich', 'Die Hauptstrasse ist 3 Wochen gesperrt', 'Via email ti mando 3 file'],
  },
}
