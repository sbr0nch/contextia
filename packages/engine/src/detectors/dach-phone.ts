import type { Detector, RawMatch } from '../types.js'
import { namedNear } from './vendor-named.js'

// Phone numbers from Switzerland, Liechtenstein, Germany and Austria, written the ways people
// write them: +41 79 412 33 18, +41 (0)44 268 11 90, 0041 79 412 33 18, 079 412 33 18,
// 044/268 11 90, 091 923.45.67, +423 232 18 40, 0151 23456789, +49 (0)89 1234567,
// 0664 1234567, +43 1 5134567.
//
// How sure each form is decides where it is reported:
//   - with the country code (+41, 0041, +423, +49, +43): anywhere. A plus or two zeros, a
//     country code and the right number of digits is a phone number.
//   - a Swiss number in its usual groups (0xx xxx xx xx), or a German or Austrian mobile
//     (015x, 016x, 017x, 06xx) followed by the rest of the number: anywhere.
//   - any other national number (0 and 7 to 11 more digits: a landline, a Swiss number
//     without spaces): only next to a word that says it is a phone number (Tel., Natel,
//     Handy, telefono, phone...). Without one, `Rechnung Nr. 0441234567` is an invoice.
// Swiss service numbers (0800, 0848, 090x) reach a company, not a person, and are not read.

// One separator between two digits: a space, a dot, a slash or a hyphen (a no-break space from
// a PDF or a web page counts as a space).
const S = '[ ./\\u00a0-]?'
const NOT_BEFORE = '(?<![\\w+./-])' // not inside a longer number, a word, a version or a date
const NOT_AFTER = '(?![\\w-]|[./]\\d)'
const CC = (code: string): string => `(?:\\+|00)${code}[ \\u00a0]?(?:\\(0\\)[ \\u00a0]?)?`

const INTERNATIONAL = new RegExp(
  NOT_BEFORE +
    '(?:' +
    // Switzerland: two-digit area or mobile code (not 0), then seven digits
    `${CC('41')}[1-9]\\d(?:${S}\\d){7}` +
    // Liechtenstein: seven digits, the first 2-9
    `|${CC('423')}[2-9](?:${S}\\d){6}` +
    // Germany: area code and number, 6 to 13 digits in all
    `|${CC('49')}[1-9](?:${S}\\d){5,12}` +
    // Austria: area code and number, 4 to 13 digits in all (Vienna is +43 1 ...)
    `|${CC('43')}[1-9](?:${S}\\d){3,12}` +
    ')' +
    NOT_AFTER,
  'g',
)

// A Swiss number in its usual groups: 0xx xxx xx xx (the separators may be spaces, dots or a slash
// after the area code). The first digit after the 0 is 2 to 9: 01 was Zurich before 2002.
const SWISS_GROUPED = new RegExp(`${NOT_BEFORE}0[2-9]\\d[ /\\u00a0.]\\d{3}[ .\\u00a0]\\d{2}[ .\\u00a0]\\d{2}${NOT_AFTER}`, 'g')
// A German (015x, 016x, 017x) or Austrian (065x-069x) mobile and the rest of its number.
const MOBILE = new RegExp(`${NOT_BEFORE}0(?:1[5-7]\\d{1,2}|6[5-9]\\d)[ ./\\u00a0-]?\\d{3,4}(?:[ \\u00a0-]?\\d{3,5})?${NOT_AFTER}`, 'g')
// Any national number: 0, an area code, the subscriber number. Only next to a phone word.
const NATIONAL = new RegExp(`${NOT_BEFORE}0[1-9]\\d{0,4}(?:${S}\\d){4,10}${NOT_AFTER}`, 'g')
const PHONE_WORDS =
  /\b(?:tel|tél|telefon|telefono|téléphone|telephone|phone|fon|fax|mobil|mobile|handy|natel|cell|cellulare|cellphone|rufnummer|durchwahl|erreichbar|anrufen|zurückrufen|rückruf|whats ?app|sms|recapito|chiamare|chiamami|call)\b/i

const digitCount = (s: string): number => s.replace(/\D/g, '').length

/** Whether a service number (0800, 084x, 090x) is what this is: those reach a company. */
const isService = (m: string): boolean => /^0(?:800|84\d|90\d)/.test(m.replace(/\D/g, ''))

export const dachPhone: Detector = {
  id: 'dach_phone',
  label: 'Phone number (CH, LI, DE, AT)',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A phone number reaches one person or one desk directly; it is personal data.',
  scan(text) {
    const out: RawMatch[] = []
    const add = (start: number, match: string): void => {
      // A span already reported (the same number read by two forms) is not reported twice.
      if (out.some((o) => o.start < start + match.length && start < o.end)) return
      out.push({ start, end: start + match.length, match })
    }
    for (const m of text.matchAll(INTERNATIONAL)) add(m.index, m[0])
    for (const m of text.matchAll(SWISS_GROUPED)) if (!isService(m[0])) add(m.index, m[0])
    for (const m of text.matchAll(MOBILE)) if (digitCount(m[0]) >= 10) add(m.index, m[0])
    if (PHONE_WORDS.test(text)) {
      for (const m of text.matchAll(NATIONAL)) {
        const n = digitCount(m[0])
        if (n < 8 || n > 12 || isService(m[0])) continue
        if (namedNear(text, m.index, m.index + m[0].length, PHONE_WORDS)) add(m.index, m[0])
      }
    }
    return out.sort((a, b) => a.start - b.start)
  },
  fixtures: {
    positives: [
      'Natel +41 79 412 33 18',
      '+41 (0)44 268 11 90',
      '0041 79 412 33 18',
      'erreichbar unter 079 412 33 18',
      'Telefon 044/268 11 90',
      'Tel. +423 232 18 40',
      'Handy 0151 23456789',
      'Tel. 030 12345678',
      'mobil 0664 1234567',
      '+43 1 5134567',
    ],
    negatives: [
      'Rechnung Nr. 0441234567 bezahlt',
      'am 01.02.2024 um 12:30',
      'Betrag CHF 1 234 567.00',
      'Gratisnummer 0800 123 456',
      'Version 0.79.412.33',
      '+41 79 412 33',
    ],
  },
}
