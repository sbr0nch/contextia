import type { Detector, RawMatch } from '../types.js'

const CANDIDATE = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g
// As printed on an invoice or a bank's page, in groups of four: `IT60 X054 2811 1010 0000 0123 456`
// (a no-break space when copied from a PDF or a web page).
const GROUPED = /\b[A-Z]{2}\d{2}(?:[ \u00a0][A-Z0-9]{4}){2,7}(?:[ \u00a0][A-Z0-9]{1,3})?\b/g

// ISO 7064 mod-97: move the first 4 chars to the end, map letters to numbers,
// and the whole number mod 97 must equal 1.
function mod97Valid(iban: string): boolean {
  const rearranged = iban.slice(4) + iban.slice(0, 4)
  let remainder = 0
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0)
    const value = code >= 65 ? code - 55 : code - 48 // A-Z -> 10-35, 0-9 -> 0-9
    remainder = (remainder * (value > 9 ? 100 : 10) + value) % 97
  }
  return remainder === 1
}

export const iban: Detector = {
  id: 'iban',
  label: 'IBAN',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A checksum-valid bank account number (IBAN); treat as personal financial data.',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(CANDIDATE)) {
      if (mod97Valid(m[0])) {
        const start = m.index!
        out.push({ start, end: start + m[0].length, match: m[0] })
      }
    }
    for (const m of text.matchAll(GROUPED)) {
      // The groups after an IBAN can be other words (`... 0130 00 2024`, `... 7034 ABCD`): groups
      // are dropped from the end until the checksum holds, down to the shortest IBAN (15).
      const groups = m[0].split(/[ \u00a0]/)
      for (let n = groups.length; n >= 4; n--) {
        const compact = groups.slice(0, n).join('')
        if (compact.length < 15) break
        if (compact.length <= 34 && mod97Valid(compact)) {
          const match = m[0].slice(0, groups.slice(0, n).join(' ').length)
          out.push({ start: m.index!, end: m.index! + match.length, match })
          break
        }
      }
    }
    return out.sort((a, b) => a.start - b.start)
  },
  fixtures: {
    positives: [
      'DE89370400440532013000',
      'GB82WEST12345698765432',
      'FR1420041010050500013M02606',
      'IT60 X054 2811 1010 0000 0123 456', // printed in groups
      'ES91 2100 0418 4502 0005 1332',
      'NL81\u00a0ZKQP\u00a00482\u00a05710\u00a093', // no-break spaces, from a PDF
      'IBAN: DE89 3704 0044 0532 0130 00 2024', // a word after it
    ],
    negatives: [
      'DE89370400440532013001', // fails mod-97
      'XX00NOTAREALIBANVALUE99', // fails mod-97
      'no iban in this sentence',
      'DE89 3704 0044 0532 0130 01', // grouped, fails mod-97
      'AB12 CDEF GHIJ', // too short to be an IBAN
      'AB12 CDEF GHIJ K', // too short to be an IBAN
      'GB00 ABCD EFGH IJKL MNOP QRST UVWX YZ12 345', // too long, and no shorter prefix holds
    ],
  },
}
