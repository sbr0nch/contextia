import type { Detector, RawMatch } from '../types.js'
import { luhn } from './_util.js'
import { namedNear } from './vendor-named.js'

// More national identity numbers from Europe: Austria, the Netherlands, Belgium, Poland, Sweden,
// Finland, Norway, Ireland, the UK's NHS, German identity cards and passports, and Portugal's
// tax number. Each is checked by its own check digit (or two) and, where it carries one, a date
// of birth that exists. Most are plain runs of digits that an order or a phone number can also
// be, so they are reported only with a word that names them nearby ("BSN", "PESEL", "SVNR"); a
// Belgian number written with its dots and dash, and a Finnish one, have a shape of their own
// and are reported anywhere. Personal data under the GDPR: warnings, off by default, like the
// other personal-data detectors.
//
// Each check is the one python-stdnum implements, and test/pii/national-ids.json holds numbers
// it accepted and rejected, which the tests run through these.

interface Spec {
  id: string
  label: string
  rationale: string
  re: RegExp
  valid: (m: RegExpMatchArray) => boolean
  /** Words that name the number. Without `anywhere`, one must be near each match. */
  names: RegExp
  /** A match of this shape is reported without a name near it. */
  anywhere?: (m: RegExpMatchArray) => boolean
  fixtures: { positives: string[]; negatives: string[] }
}

function idDetector(s: Spec): Detector {
  return {
    id: s.id,
    label: s.label,
    severity: 'warning',
    defaultEnabled: false,
    rationale: s.rationale,
    scan(text) {
      const out: RawMatch[] = []
      const named = s.names.test(text)
      if (!named && !s.anywhere) return out
      for (const m of text.matchAll(s.re)) {
        const start = m.index!
        const end = start + m[0].length
        if (!s.valid(m)) continue
        if (!s.anywhere?.(m) && !(named && namedNear(text, start, end, s.names))) continue
        out.push({ start, end, match: m[0] })
      }
      return out
    },
    fixtures: s.fixtures,
  }
}

const digitsOf = (s: string): number[] => [...s].map(Number)
const weighted = (digits: readonly number[], weights: readonly number[]): number => weights.reduce((sum, w, i) => sum + w * digits[i]!, 0)

/** Whether day/month/year is a date that exists. `year` is the full year. */
export function dateExists(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false
  const days = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day <= days[month - 1]!
}

// ---------------------------------------------------------------------------------------------
// Austria: Sozialversicherungsnummer (SVNR), on the e-card. Three digits, a check digit, and the
// date of birth as DDMMYY: `1237 010180`. The check digit is the weighted sum of the other nine
// modulo 11; a sum that leaves 10 is never issued.

export function austriaSvnrValid(n: string): boolean {
  if (!/^[1-9]\d{9}$/.test(n)) return false
  const d = digitsOf(n)
  if (weighted(d, [3, 7, 9, 0, 5, 8, 4, 2, 1, 6]) % 11 !== d[3]) return false
  const day = Number(n.slice(4, 6))
  const month = Number(n.slice(6, 8))
  return day >= 1 && day <= 31 && month >= 1 && month <= 12
}

export const austriaSvnr = idDetector({
  id: 'austria_svnr',
  label: 'Austrian social insurance number (SVNR)',
  rationale: 'An Austrian SVNR carries the date of birth and identifies one person; it is personal data.',
  re: /(?<![\w.-])(\d{4}) ?(\d{2})[ .]?(\d{2})[ .]?(\d{2})(?![\w-]|\.\d)/g,
  valid: (m) => austriaSvnrValid(m.slice(1).join('')),
  names: /sozialversicherung|\bsv-?nr\b|\bsvnr\b|\bsv-?nummer\b|versicherungsnummer|\be-?card\b|social (?:security|insurance) (?:number|no)/i,
  fixtures: {
    positives: ['SVNR: 1237 010180', 'Sozialversicherungsnummer 1237010180', 'e-card 1237 01 01 80'],
    negatives: ['1237 010180', 'SVNR: 1238 010180', 'SVNR: 0237 010180', 'SVNR: 1237 013280'],
  },
})

// ---------------------------------------------------------------------------------------------
// Netherlands: burgerservicenummer (BSN), 9 digits that pass the "11-proof": 9×d1 + 8×d2 + … +
// 2×d8 − d9 is a multiple of 11. Written as one run or as 1234.56.782.

export function netherlandsBsnValid(n: string): boolean {
  if (!/^\d{9}$/.test(n) || /^0+$/.test(n)) return false
  const d = digitsOf(n)
  return (weighted(d, [9, 8, 7, 6, 5, 4, 3, 2]) - d[8]!) % 11 === 0
}

export const netherlandsBsn = idDetector({
  id: 'netherlands_bsn',
  label: 'Dutch citizen service number (BSN)',
  rationale: 'A Dutch BSN identifies one person for life; it is personal data, and its use is restricted by law.',
  re: /(?<![\w.-])(?:(\d{4})\.(\d{2})\.(\d{3})|(\d{3}) (\d{3}) (\d{3})|(\d{9}))(?![\w-]|\.\d)/g,
  valid: (m) => netherlandsBsnValid(m.slice(1).filter(Boolean).join('')),
  names: /\bbsn\b|burgerservicenummer|sofi-?nummer|citizen service number/i,
  fixtures: {
    positives: ['BSN: 123456782', 'burgerservicenummer 1112.22.333', 'BSN 111 222 333'],
    negatives: ['123456782', 'BSN: 123456781', 'BSN: 000000000', 'BSN: 1234567820'],
  },
})

// ---------------------------------------------------------------------------------------------
// Belgium: rijksregisternummer / numéro de registre national, YY.MM.DD-SSS.CC. The check is 97
// minus the first nine digits modulo 97, with a 2 put in front for those born from 2000. A month
// of 0, or raised by 20 or 40, is a number given without a known birth date (a bis number).

export function belgiumRrnValid(n: string): boolean {
  if (!/^\d{11}$/.test(n)) return false
  const month = Number(n.slice(2, 4)) % 20
  const day = Number(n.slice(4, 6))
  if (Number(n.slice(2, 4)) > 52 || month > 12 || day > 31) return false
  const check = Number(n.slice(9))
  const body = Number(n.slice(0, 9))
  return 97 - (body % 97) === check || 97 - ((2_000_000_000 + body) % 97) === check
}

export const belgiumRrn = idDetector({
  id: 'belgium_rrn',
  label: 'Belgian national register number',
  rationale: 'A Belgian national register number carries the date of birth and identifies one person; it is personal data.',
  re: /(?<![\w.-])(\d{2})(\.?)(\d{2})\.?(\d{2})([- ]?)(\d{3})\.?(\d{2})(?![\w-]|\.\d)/g,
  valid: (m) => belgiumRrnValid(m[1]! + m[3]! + m[4]! + m[6]! + m[7]!),
  names: /rijksregister|registre national|\bniss\b|\binsz\b|\brrn\b|national(?:e)? (?:register )?(?:number|nummer)|num[ée]ro national|identificatienummer/i,
  // 85.07.30-033.28: the way the card prints it
  anywhere: (m) => m[2] === '.' && m[5] === '-' && /^\d{2}\.\d{2}\.\d{2}-\d{3}\.\d{2}$/.test(m[0]),
  fixtures: {
    positives: ['85.07.30-033.28', 'Rijksregisternummer: 85073003328', 'NISS 17.07.30-033.84'],
    negatives: ['85073003328', '85.07.30-033.29', 'INSZ: 85.13.30-033.28'],
  },
})

// ---------------------------------------------------------------------------------------------
// Poland: PESEL, 11 digits: the date of birth (the month raised by 20 for 2000-2099, 40, 60 or 80
// for the other centuries), a serial, and a check digit, weights 1 3 7 9 repeating.

export function peselValid(n: string): boolean {
  if (!/^\d{11}$/.test(n)) return false
  const d = digitsOf(n)
  if ((10 - (weighted(d, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]) % 10)) % 10 !== d[10]) return false
  const mm = Number(n.slice(2, 4))
  const century = [1900, 2000, 2100, 2200, 1800][Math.floor(mm / 20)]
  return century !== undefined && dateExists(century + Number(n.slice(0, 2)), mm % 20, Number(n.slice(4, 6)))
}

export const polandPesel = idDetector({
  id: 'poland_pesel',
  label: 'Polish PESEL number',
  rationale: 'A PESEL carries the date of birth and sex and identifies one person; it is personal data.',
  re: /(?<![\w.-])(\d{11})(?![\w-]|\.\d)/g,
  valid: (m) => peselValid(m[1]!),
  names: /\bpesel\b/i,
  fixtures: {
    positives: ['PESEL: 44051401359', 'nr PESEL 02070803628'],
    negatives: ['44051401359', 'PESEL: 44051401358', 'PESEL: 44053401351'],
  },
})

// ---------------------------------------------------------------------------------------------
// Sweden: personnummer, YYMMDD-NNNC (or with the century, YYYYMMDD-NNNC), Luhn over the last ten
// digits. A coordination number (samordningsnummer) adds 60 to the day. `+` for those over 100.

export function swedenPersonnummerValid(date: string, rest: string): boolean {
  const ten = date.slice(-6) + rest
  if (!/^\d{10}$/.test(ten) || !luhn(ten)) return false
  const month = Number(ten.slice(2, 4))
  let day = Number(ten.slice(4, 6))
  if (day > 60) day -= 60
  // A two-digit year is read as 20YY: 19YY has a 29 February in the same years (2000 had one too).
  const year = date.length === 8 ? Number(date.slice(0, 4)) : 2000 + Number(date.slice(0, 2))
  return dateExists(year, month, day)
}

export const swedenPersonnummer = idDetector({
  id: 'sweden_personnummer',
  label: 'Swedish personal identity number',
  rationale: 'A Swedish personnummer carries the date of birth and sex and identifies one person; it is personal data.',
  re: /(?<![\w.+-])((?:19|20)?\d{6})([-+]?)(\d{4})(?![\w-]|\.\d)/g,
  valid: (m) => swedenPersonnummerValid(m[1]!, m[3]!),
  names: /personnummer|personnr|samordningsnummer|personal identity number/i,
  fixtures: {
    positives: ['Personnummer: 811228-9874', 'personnummer 19811228-9874', 'samordningsnummer 701063-2391'],
    negatives: ['811228-9874', 'personnummer 811228-9875', 'personnummer 811328-9874'],
  },
})

// ---------------------------------------------------------------------------------------------
// Finland: henkilötunnus (HETU), DDMMYY, a sign for the century (+ 1800s; - Y X W V U 1900s; A B
// C D E F 2000s), three digits, and a check character: the nine digits modulo 31 in a table.

const HETU_CHECK = '0123456789ABCDEFHJKLMNPRSTUVWXY'
const HETU_CENTURY: Record<string, number> = { '+': 1800, '-': 1900, Y: 1900, X: 1900, W: 1900, V: 1900, U: 1900, A: 2000, B: 2000, C: 2000, D: 2000, E: 2000, F: 2000 }

export function hetuValid(hetu: string): boolean {
  const m = /^(\d{2})(\d{2})(\d{2})([-+A-FU-Y])(\d{3})([0-9A-FHJ-NPR-Y])$/.exec(hetu)
  if (!m) return false
  if (!dateExists(HETU_CENTURY[m[4]!]! + Number(m[3]), Number(m[2]), Number(m[1]))) return false
  if (Number(m[5]) < 2) return false
  return HETU_CHECK[Number(m[1]! + m[2]! + m[3]! + m[5]!) % 31] === m[6]
}

export const finlandHetu = idDetector({
  id: 'finland_hetu',
  label: 'Finnish personal identity code (HETU)',
  rationale: 'A Finnish HETU carries the date of birth and sex and identifies one person; it is personal data.',
  re: /(?<![\w.+-])(\d{6}[-+A-FU-Y]\d{3}[0-9A-FHJ-NPR-Y])(?![\w-])/g,
  valid: (m) => hetuValid(m[1]!),
  names: /henkil[öo]tunnus|\bhetu\b|personbeteckning|personal identity code/i,
  anywhere: () => true,
  fixtures: {
    positives: ['131052-308T', 'HETU: 010100A123D', 'henkilötunnus 311299-999E'],
    negatives: ['131052-308U', '311352-308T', '131052-001T', '131052-308t'],
  },
})

// ---------------------------------------------------------------------------------------------
// Norway: fødselsnummer, DDMMYY, three individual digits and two check digits, each a weighted
// sum modulo 11. A D-number adds 40 to the day, an H-number 40 to the month.

export function norwayFnrValid(n: string): boolean {
  if (!/^\d{11}$/.test(n)) return false
  const d = digitsOf(n)
  const k1 = (11 - (weighted(d, [3, 7, 6, 1, 8, 9, 4, 5, 2]) % 11)) % 11
  const k2 = (11 - (weighted([...d.slice(0, 9), k1], [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) % 11)) % 11
  if (k1 !== d[9] || k2 !== d[10]) return false
  let day = Number(n.slice(0, 2))
  let month = Number(n.slice(2, 4))
  if (day > 40) day -= 40
  if (month > 40) month -= 40
  return day >= 1 && day <= 31 && month >= 1 && month <= 12
}

export const norwayFnr = idDetector({
  id: 'norway_fnr',
  label: 'Norwegian national identity number (fødselsnummer)',
  rationale: 'A Norwegian fødselsnummer carries the date of birth and sex and identifies one person; it is personal data.',
  re: /(?<![\w.-])(\d{6}) ?(\d{5})(?![\w-]|\.\d)/g,
  valid: (m) => norwayFnrValid(m[1]! + m[2]!),
  names: /f[øo]dselsnummer|f\.?nr\b|\bd-nummer|personnummer|national identity number/i,
  fixtures: {
    positives: ['Fødselsnummer: 15108695088', 'fnr 151086 95088', 'D-nummer 55108695071'],
    negatives: ['15108695088', 'fødselsnummer 15108695089', 'fødselsnummer 15138695088'],
  },
})

// ---------------------------------------------------------------------------------------------
// Ireland: Personal Public Service Number (PPSN), seven digits and a check letter, and since 2013
// a second letter (A, B or H) that counts in the check: weights 8 to 2, the second letter's
// place in the alphabet times 9, modulo 23 into W A B … V.

const PPS_LETTERS = 'WABCDEFGHIJKLMNOPQRSTUV'

export function ppsnValid(digits: string, check: string, second: string): boolean {
  const s = second.toUpperCase()
  const extra = 'ABH'.includes(s) && s !== '' ? 9 * PPS_LETTERS.indexOf(s) : 0
  return PPS_LETTERS[(weighted(digitsOf(digits), [8, 7, 6, 5, 4, 3, 2]) + extra) % 23] === check.toUpperCase()
}

export const irelandPpsn = idDetector({
  id: 'ireland_ppsn',
  label: 'Irish PPS number',
  rationale: 'An Irish PPS number identifies one person for tax, welfare and health; it is personal data.',
  re: /(?<![\w.-])(\d{7})([A-Wa-w])([ABHWTXabhwtx]?)(?![\w-])/g,
  valid: (m) => ppsnValid(m[1]!, m[2]!, m[3]!),
  names: /\bppsn?\b|\bpps (?:no|number)|personal public service/i,
  fixtures: {
    positives: ['PPSN: 1234567T', 'PPS number 1234567TW', 'PPS no. 1234567FA'],
    negatives: ['1234567T', 'PPSN: 1234567U', 'PPSN: 1234567TA'],
  },
})

// ---------------------------------------------------------------------------------------------
// UK: NHS number, 10 digits written 3 3 4, the last a check digit: weights 10 to 2, modulo 11.

export function nhsValid(n: string): boolean {
  if (!/^\d{10}$/.test(n)) return false
  const d = digitsOf(n)
  return (weighted(d, [10, 9, 8, 7, 6, 5, 4, 3, 2]) + d[9]!) % 11 === 0
}

export const ukNhs = idDetector({
  id: 'uk_nhs',
  label: 'NHS number',
  rationale: 'An NHS number identifies one patient; it is personal data about health.',
  re: /(?<![\w.-])(\d{3})([ -]?)(\d{3})\2(\d{4})(?![\w-]|\.\d)/g,
  valid: (m) => nhsValid(m[1]! + m[3]! + m[4]!),
  names: /\bnhs\b|health (?:and care )?number|\bchi (?:number|no)/i,
  fixtures: {
    positives: ['NHS number: 943 476 5919', 'NHS no. 9434765919', 'NHS 943-476-5919'],
    negatives: ['943 476 5919', 'NHS number: 943 476 5918', 'NHS 943 476-5919'],
  },
})

// ---------------------------------------------------------------------------------------------
// Germany: the number of an identity card (Personalausweis) or passport, nine characters from
// C F G H J K L M N P R T V W X Y Z and digits, starting with a letter, and in the machine-readable
// line a check digit (weights 7 3 1, a letter counting 10 for A to 35 for Z). On the card itself
// the nine are printed without it, so nine alone count too, next to the word that names them.

const DOC = /^[CFGHJKLMNPRTVWXYZ][CFGHJKLMNPRTVWXYZ0-9]{8}$/
const docValue = (c: string): number => (c <= '9' ? Number(c) : c.charCodeAt(0) - 55)

export function germanDocumentValid(number: string, check: string): boolean {
  if (!DOC.test(number) || !/\d/.test(number.slice(1))) return false
  if (check === '') return true
  const sum = [...number].reduce((s, c, i) => s + docValue(c) * [7, 3, 1][i % 3]!, 0)
  return sum % 10 === Number(check)
}

export const germanyIdCard = idDetector({
  id: 'germany_id_card',
  label: 'German identity card or passport number',
  rationale: 'The number of a German identity card or passport belongs to one person; it is personal data.',
  re: /(?<![\w.-])([CFGHJKLMNPRTVWXYZ][CFGHJKLMNPRTVWXYZ0-9]{8})(\d?)(?![\w-])/g,
  valid: (m) => germanDocumentValid(m[1]!, m[2]!),
  names: /personalausweis|ausweis-?(?:nr|nummer)|ausweis(?:es)?\b|reisepass|pass-?(?:nr|nummer)|dokumentennummer|document number|passport|identity card|id card/i,
  fixtures: {
    positives: ['Personalausweis: T22000129', 'Ausweisnummer L01X00T47', 'Reisepass C01X00T478', 'passport no. T220001293'],
    negatives: ['T22000129', 'Personalausweis: T220001294', 'Ausweisnummer TABCDEFGH', 'Personalausweis: A22000129'],
  },
})

// ---------------------------------------------------------------------------------------------
// Portugal: número de identificação fiscal (NIF), nine digits, the last a check digit: weights 9
// to 2, 11 minus the sum modulo 11, and 0 for 10 or 11.

export function portugalNifValid(n: string): boolean {
  if (!/^[1-9]\d{8}$/.test(n)) return false
  const d = digitsOf(n)
  return ((11 - (weighted(d, [9, 8, 7, 6, 5, 4, 3, 2]) % 11)) % 11) % 10 === d[8]
}

export const portugalNif = idDetector({
  id: 'portugal_nif',
  label: 'Portuguese tax number (NIF)',
  rationale: 'A Portuguese NIF identifies one taxpayer, most often a person; it is personal data.',
  re: /(?<![\w.-])(?:PT ?)?(\d{3}) ?(\d{3}) ?(\d{3})(?![\w-]|\.\d)/g,
  valid: (m) => portugalNifValid(m[1]! + m[2]! + m[3]!),
  names: /\bnif\b|contribuinte|n[úu]mero (?:de identifica[çc][ãa]o )?fiscal|\bnipc\b/i,
  fixtures: {
    positives: ['NIF: 123456789', 'contribuinte n.º 123 456 789', 'NIF PT123456789'],
    negatives: ['123456789', 'NIF: 123456788', 'NIF: 012345678'],
  },
})

export const europeIds: Detector[] = [
  austriaSvnr,
  netherlandsBsn,
  belgiumRrn,
  polandPesel,
  swedenPersonnummer,
  finlandHetu,
  norwayFnr,
  irelandPpsn,
  ukNhs,
  germanyIdCard,
  portugalNif,
]
