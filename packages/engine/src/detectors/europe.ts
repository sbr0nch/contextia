import type { Detector, RawMatch } from '../types.js'
import { namedNear } from './vendor-named.js'

// National identity and tax numbers from Spain, France and Germany. Each carries a check
// character, which keeps most look-alikes out; the German one is also asked for by name, since
// 11 digits are a common shape. Personal data under the GDPR: warnings, off by default, like the
// other personal-data detectors.

// Spain: DNI (8 digits and a letter) and NIE (X, Y or Z, 7 digits and a letter). The letter is
// the number modulo 23 in this table; for a NIE, X Y Z stand for 0 1 2.
// Not after a decimal point and not before `+`: `1.38435736E+12` is a number in scientific notation.
const DNI = /(?<![\w.-])(?:([XYZxyz])[ -]?)?(\d{7,8})[ -]?([A-HJ-NP-TV-Za-hj-np-tv-z])(?![\w+-])/g
const DNI_LETTERS = 'TRWAGMYFPDXBNJZSQVHLCKE'

export function spainIdValid(prefix: string, digits: string, letter: string): boolean {
  const nie = prefix !== ''
  if (digits.length !== (nie ? 7 : 8)) return false
  const n = Number((nie ? String('XYZ'.indexOf(prefix.toUpperCase())) : '') + digits)
  return DNI_LETTERS[n % 23] === letter.toUpperCase()
}

export const spainDni: Detector = {
  id: 'spain_dni',
  label: 'Spanish DNI or NIE',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A valid Spanish DNI or NIE identifies one person; it is personal data.',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(DNI)) {
      if (!spainIdValid(m[1] ?? '', m[2]!, m[3]!)) continue
      out.push({ start: m.index!, end: m.index! + m[0].length, match: m[0] })
    }
    return out
  },
  fixtures: {
    positives: ['12345678Z', 'DNI: 00000000-T', 'NIE X1234567L', 'nie y0000000z'],
    negatives: ['12345678A', 'X12345678Z', '1234567Z', 'order 12345678Z-2', "Decimal('1.38435736E+12')", '38435736E+12'],
  },
}

// France: numéro de sécurité sociale (NIR), 13 digits and a 2-digit key, 97 minus the number
// modulo 97. Printed in groups: `1 85 05 78 006 084 36`. Corsica writes its department 2A or 2B,
// counted as 19 and 18.
const NIR = /(?<![\w-])([1-478])[ .]?(\d{2})[ .]?(0[1-9]|1[0-2]|[2-9]\d)[ .]?(\d{2}|2[ABab])[ .]?(\d{3})[ .]?(\d{3})[ .]?(\d{2})(?![\w-])/g

export function nirValid(parts: readonly string[]): boolean {
  const dept = parts[3]!.toUpperCase().replace('2A', '19').replace('2B', '18')
  // 13 digits fit in a double exactly
  const number = Number(parts[0]! + parts[1]! + parts[2]! + dept + parts[4]! + parts[5]!)
  return 97 - (number % 97) === Number(parts[6])
}

export const franceNir: Detector = {
  id: 'france_nir',
  label: 'French social security number (NIR)',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A valid French NIR encodes sex, year and place of birth; it is personal data.',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(NIR)) {
      if (!nirValid(m.slice(1))) continue
      out.push({ start: m.index!, end: m.index! + m[0].length, match: m[0] })
    }
    return out
  },
  fixtures: {
    positives: ['1 85 05 78 006 084 91', '185057800608491', 'NIR : 2 69 05 2A 123 456 88'],
    negatives: ['1 85 05 78 006 084 36', '1 85 13 78 006 084 91', '9 85 05 78 006 084 91'],
  },
}

// Germany: steuerliche Identifikationsnummer, 11 digits. In the first ten, one digit appears two
// or three times (never three in a row) and the rest at most once; the last is an ISO 7064
// MOD 11,10 check digit.
const STEUER_ID = /(?<![\w-])([1-9]\d)[ ]?(\d{3})[ ]?(\d{3})[ ]?(\d{3})(?![\w-])/g
const STEUER_NAMES = /steuer|\bidnr\b|identifikationsnummer|\btax[ _-]?id\b|\btin\b|steuernummer/i

export function steuerIdValid(digits: string): boolean {
  const body = digits.slice(0, 10)
  const counts = new Map<string, number>()
  for (const d of body) counts.set(d, (counts.get(d) ?? 0) + 1)
  const repeated = [...counts.values()].filter((c) => c > 1)
  if (repeated.length !== 1 || repeated[0]! > 3) return false
  if (/(\d)\1\1/.test(body)) return false
  let product = 10
  for (const d of body) {
    const sum = (Number(d) + product) % 10 || 10
    product = (sum * 2) % 11
  }
  return (11 - product) % 10 === Number(digits[10])
}

export const germanySteuerId: Detector = {
  id: 'germany_steuer_id',
  label: 'German tax ID (Steuer-ID)',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A German Steuer-ID is assigned to one person for life; it is personal data.',
  scan(text) {
    const out: RawMatch[] = []
    if (!STEUER_NAMES.test(text)) return out
    for (const m of text.matchAll(STEUER_ID)) {
      const start = m.index!
      const end = start + m[0].length
      if (!steuerIdValid(m.slice(1).join(''))) continue
      if (!namedNear(text, start, end, STEUER_NAMES)) continue
      out.push({ start, end, match: m[0] })
    }
    return out
  },
  fixtures: {
    positives: ['Steuer-ID: 65929970489', 'IdNr 65 929 970 489', 'my German tax ID is 65929970489'],
    negatives: ['65929970489', 'Steuer-ID: 65929970488', 'Steuer-ID: 11111111111', 'Steuer-ID: 65999970489', 'Steuer-ID: 65999704822'],
  },
}

export const europe: Detector[] = [spainDni, franceNir, germanySteuerId]
