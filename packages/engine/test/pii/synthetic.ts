// Synthetic personal data for the pseudonymization test set. Nothing here is real.
//
// Every value is made up by a seeded random generator, so the set is the same on every run. The
// numbers carry valid check digits, because a detector that validates them must accept them; that
// also means a generated AHV number or IBAN could, by chance, have the same digits as one somebody
// holds. With no name, address or bank attached to it, it identifies nobody. Email domains and
// web addresses use the names reserved for examples (example.com, .test, .invalid), IP addresses
// the ranges reserved for documentation (192.0.2.0/24, 198.51.100.0/24, 203.0.113.0/24,
// 2001:db8::/32), and card numbers the test ranges the card schemes publish.
//
// This file was written before the detectors it tests, and it does not import them: the formats
// below are the ways people write these values, not the ways the detectors happen to read them.

/** A small seeded generator (mulberry32): the same seed gives the same sequence. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type Rand = () => number
export const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!
export const digits = (r: Rand, n: number): string => Array.from({ length: n }, () => Math.floor(r() * 10)).join('')
const ALNUM = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
const alnum = (r: Rand, n: number): string => Array.from({ length: n }, () => pick(r, [...ALNUM])).join('')

// ------------------------------------------------------------------ AHV / AVS (Swiss social security)

/** EAN-13 check digit over 12 digits: weights 1, 3, 1, 3, ... from the left. */
export function ean13Check(twelve: string): number {
  let sum = 0
  for (let i = 0; i < 12; i++) sum += (twelve.charCodeAt(i) - 48) * (i % 2 === 0 ? 1 : 3)
  return (10 - (sum % 10)) % 10
}

/** A 13-digit AHV number: 756, nine digits, the EAN-13 check digit. */
export function ahv(r: Rand): string {
  const body = '756' + digits(r, 9)
  return body + ean13Check(body)
}

/** The ways an AHV number is written: on the card, in a form, typed by hand. */
export const AHV_STYLES = ['dotted', 'plain', 'spaced', 'dotted-spaced-end'] as const
export function formatAhv(d: string, style: (typeof AHV_STYLES)[number]): string {
  const g = [d.slice(0, 3), d.slice(3, 7), d.slice(7, 11), d.slice(11)]
  switch (style) {
    case 'dotted':
      return g.join('.') // 756.1234.5678.97, as printed on the card
    case 'plain':
      return d
    case 'spaced':
      return g.join(' ')
    case 'dotted-spaced-end':
      return `${g[0]}.${g[1]}.${g[2]} ${g[3]}` // a typo people make
  }
}

// ------------------------------------------------------------------ UID (Swiss business identifier)

const UID_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4]

/** The UID check digit (eCH-0097): 11 minus the weighted sum mod 11; 11 means 0, 10 means none. */
export function uidCheck(eight: string): number | null {
  let sum = 0
  for (let i = 0; i < 8; i++) sum += (eight.charCodeAt(i) - 48) * UID_WEIGHTS[i]!
  const c = 11 - (sum % 11)
  return c === 11 ? 0 : c === 10 ? null : c
}

/** Nine UID digits with a valid check digit. */
export function uid(r: Rand): string {
  for (;;) {
    const eight = digits(r, 8)
    const c = uidCheck(eight)
    if (c !== null) return eight + c
  }
}

export const UID_STYLES = ['official', 'mwst', 'compact', 'spaced', 'tva'] as const
export function formatUid(n: string, style: (typeof UID_STYLES)[number]): string {
  const dotted = `${n.slice(0, 3)}.${n.slice(3, 6)}.${n.slice(6)}`
  switch (style) {
    case 'official':
      return `CHE-${dotted}`
    case 'mwst':
      return `CHE-${dotted} MWST`
    case 'compact':
      return `CHE${n}`
    case 'spaced':
      return `CHE ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`
    case 'tva':
      return `CHE-${dotted} TVA`
  }
}

// ------------------------------------------------------------------ IBAN

function mod97(s: string): number {
  let rem = 0
  for (const ch of s) {
    const v = ch >= 'A' && ch <= 'Z' ? ch.charCodeAt(0) - 55 : ch.charCodeAt(0) - 48
    rem = (rem * (v > 9 ? 100 : 10) + v) % 97
  }
  return rem
}

/** A valid IBAN for the country, with its national length. */
export function iban(r: Rand, country: 'CH' | 'LI' | 'DE' | 'AT' | 'IT'): string {
  const bban =
    country === 'CH' || country === 'LI'
      ? digits(r, 5) + digits(r, 12)
      : country === 'DE'
        ? digits(r, 8) + digits(r, 10)
        : country === 'AT'
          ? digits(r, 5) + digits(r, 11)
          : pick(r, [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']) + digits(r, 10) + alnum(r, 12)
  const check = 98 - mod97(bban + country + '00')
  return country + String(check).padStart(2, '0') + bban
}

export const IBAN_STYLES = ['grouped', 'compact', 'nbsp'] as const
export function formatIban(i: string, style: (typeof IBAN_STYLES)[number]): string {
  const groups = i.match(/.{1,4}/g)!
  if (style === 'compact') return i
  return groups.join(style === 'nbsp' ? ' ' : ' ')
}

// ------------------------------------------------------------------ payment cards (test ranges)

function luhnCheck(body: string): number {
  let sum = 0
  for (let i = 0; i < body.length; i++) {
    let d = body.charCodeAt(body.length - 1 - i) - 48
    if (i % 2 === 0) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return (10 - (sum % 10)) % 10
}

/** A Luhn-valid number in a scheme's published test range. */
export function card(r: Rand): string {
  const prefix = pick(r, ['411111', '400000', '555555', '510510', '378282', '371449'])
  const len = prefix.startsWith('3') ? 15 : 16
  const body = prefix + digits(r, len - 1 - prefix.length)
  return body + luhnCheck(body)
}

export const CARD_STYLES = ['grouped', 'compact', 'dashed'] as const
export function formatCard(c: string, style: (typeof CARD_STYLES)[number]): string {
  if (style === 'compact') return c
  const parts = c.length === 15 ? [c.slice(0, 4), c.slice(4, 10), c.slice(10)] : c.match(/.{4}/g)!
  return parts.join(style === 'dashed' ? '-' : ' ')
}

// ------------------------------------------------------------------ phone numbers

const CH_AREAS = ['21', '22', '24', '26', '27', '31', '32', '33', '34', '41', '43', '44', '52', '55', '56', '61', '62', '71', '81', '91']
const CH_MOBILE = ['75', '76', '77', '78', '79']

/** A Swiss number written one of the ways Swiss people write it. */
export function phoneCh(r: Rand): string {
  const area = r() < 0.5 ? pick(r, CH_MOBILE) : pick(r, CH_AREAS)
  const n = digits(r, 7)
  const [a, b, c] = [n.slice(0, 3), n.slice(3, 5), n.slice(5)]
  return pick(r, [
    `+41 ${area} ${a} ${b} ${c}`,
    `0${area} ${a} ${b} ${c}`,
    `+41 (0)${area} ${a} ${b} ${c}`,
    `0041 ${area} ${a} ${b} ${c}`,
    `+41${area}${n}`,
    `0${area}/${a} ${b} ${c}`,
    `0${area} ${a}.${b}.${c}`,
    `+41 ${area} ${n}`,
  ])
}

/** Liechtenstein: +423 and seven digits. */
export function phoneLi(r: Rand): string {
  const n = String(2 + Math.floor(r() * 8)) + digits(r, 6)
  return pick(r, [`+423 ${n.slice(0, 3)} ${n.slice(3, 5)} ${n.slice(5)}`, `00423 ${n}`, `+423${n}`])
}

/** Germany: a mobile, or a landline with its area code. */
export function phoneDe(r: Rand): string {
  if (r() < 0.5) {
    const pre = pick(r, ['151', '152', '160', '170', '171', '172', '176', '157'])
    const n = digits(r, 8)
    return pick(r, [`+49 ${pre} ${n}`, `0${pre} ${n}`, `+49 ${pre} ${n.slice(0, 4)} ${n.slice(4)}`, `0049 ${pre} ${n}`])
  }
  const area = pick(r, ['30', '40', '89', '69', '221', '711', '6221'])
  const n = digits(r, area.length === 2 ? 8 : area.length === 3 ? 7 : 6)
  return pick(r, [`+49 ${area} ${n}`, `+49 (0)${area} ${n}`, `+49 ${area} ${n.slice(0, 3)} ${n.slice(3)}`])
}

/** Austria: a mobile, or a landline with its area code. */
export function phoneAt(r: Rand): string {
  if (r() < 0.5) {
    const pre = pick(r, ['650', '660', '664', '676', '680', '699'])
    const n = digits(r, 7)
    return pick(r, [`+43 ${pre} ${n}`, `0${pre} ${n}`, `0${pre}/${n}`, `+43 ${pre} ${n.slice(0, 3)} ${n.slice(3)}`])
  }
  const area = pick(r, ['1', '316', '512', '662', '732'])
  const n = digits(r, area.length === 1 ? 7 : 6)
  return pick(r, [`+43 ${area} ${n}`, `+43 (0)${area} ${n}`, `0043 ${area} ${n}`])
}

/** Italy: a mobile or a landline, with the country code. */
export function phoneIt(r: Rand): string {
  if (r() < 0.6) {
    const n = '3' + digits(r, 9)
    return pick(r, [`+39 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`, `+39 ${n}`, `0039 ${n.slice(0, 3)} ${n.slice(3)}`])
  }
  return pick(r, [`+39 02 ${digits(r, 8)}`, `+39 06 ${digits(r, 4)} ${digits(r, 4)}`])
}

// ------------------------------------------------------------------ the rest

export const FIRST = ['Anna', 'Luca', 'Sabine', 'Marco', 'Reto', 'Chiara', 'Thomas', 'Giulia', 'Urs', 'Elena', 'Peter', 'Sara', 'Beat', 'Francesca', 'Daniel', 'Laura']
export const LAST = ['Meier', 'Rossi', 'Keller', 'Bernasconi', 'Brunner', 'Ferrari', 'Huber', 'Colombo', 'Gerber', 'Bianchi', 'Steiner', 'Galli', 'Moser', 'Fontana', 'Baumann', 'Ricci']
const DOMAINS = ['example.com', 'example.org', 'example.net', 'muster-ag.example', 'firma.test', 'kunde.invalid']

const plainAscii = (s: string): string => s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()

export function email(r: Rand, first = pick(r, FIRST), last = pick(r, LAST)): string {
  const d = pick(r, DOMAINS)
  return pick(r, [`${plainAscii(first)}.${plainAscii(last)}@${d}`, `${plainAscii(first)[0]}.${plainAscii(last)}@${d}`, `${plainAscii(last)}@${d}`, `info@${d}`, `${plainAscii(first)}_${plainAscii(last)}+support@${d}`])
}

/** An address from the ranges reserved for documentation. */
export function ipv4(r: Rand): string {
  const net = pick(r, ['192.0.2', '198.51.100', '203.0.113'])
  return `${net}.${1 + Math.floor(r() * 254)}`
}

export function ipv6(r: Rand): string {
  const h = () => Math.floor(r() * 65536).toString(16)
  return pick(r, [`2001:db8::${h()}:${h()}`, `2001:db8:${h()}:${h()}::${h()}`, `2001:0db8:${h()}:${h()}:${h()}:${h()}:${h()}:${h()}`])
}

export function privateIp(r: Rand): string {
  return pick(r, [`10.${Math.floor(r() * 256)}.${Math.floor(r() * 256)}.${1 + Math.floor(r() * 254)}`, `192.168.${Math.floor(r() * 256)}.${1 + Math.floor(r() * 254)}`, `172.${16 + Math.floor(r() * 16)}.${Math.floor(r() * 256)}.${1 + Math.floor(r() * 254)}`])
}

export function url(r: Rand): string {
  const host = pick(r, ['portal.example.com', 'kunden.example.org', 'support.muster-ag.example', 'www.example.net', 'intranet.firma.test'])
  const path = pick(r, ['/ticket/' + digits(r, 5), '/kunden/' + digits(r, 4) + '/vertrag', '/it/fattura?id=' + digits(r, 6), '/de/agb', '/reset?token=' + alnum(r, 6).toLowerCase(), ''])
  return pick(r, ['https://', 'http://'])  + host + path
}

/** An internal host name, as the DNS of a company network names them. */
export function host(r: Rand): string {
  return `${pick(r, ['srv-db', 'fs', 'app', 'mail', 'erp', 'ad-dc'])}${digits(r, 2)}.${pick(r, ['firma.local', 'corp', 'muster.internal', 'zh.lan', 'intranet'])}`
}

export interface Street {
  /** The address as it is written. */
  text: string
}

const DE_STREETS = ['Bahnhofstrasse', 'Seefeldstrasse', 'Hauptstrasse', 'Dorfstrasse', 'Marktgasse', 'Rennweg', 'Bundesplatz', 'Limmatquai', 'Kirchweg', 'Industriestrasse', 'Zürcherstrasse', 'Schulhausstrasse']
const IT_STREETS = ['Via Nassa', 'Via Cantonale', 'Via San Gottardo', 'Viale Stazione', 'Piazza della Riforma', 'Via Lugano', 'Corso San Gottardo']
const FR_STREETS = ['Rue du Marché', 'Avenue de la Gare', 'Chemin des Vignes', 'Route de Lausanne', 'Rue de Lausanne']
const TOWNS: Array<[string, string]> = [['8001', 'Zürich'], ['3011', 'Bern'], ['6900', 'Lugano'], ['4051', 'Basel'], ['1204', 'Genève'], ['6003', 'Luzern'], ['9000', 'St. Gallen'], ['7000', 'Chur'], ['6500', 'Bellinzona'], ['1003', 'Lausanne'], ['9490', 'Vaduz'], ['8400', 'Winterthur']]

/** A Swiss or Liechtenstein street address, on one line or two. */
export function address(r: Rand, lang: 'de' | 'it' | 'en'): string {
  const street = lang === 'it' ? pick(r, IT_STREETS) : r() < 0.15 ? pick(r, FR_STREETS) : pick(r, DE_STREETS)
  const no = String(1 + Math.floor(r() * 120)) + (r() < 0.15 ? pick(r, ['a', 'b', 'c']) : '')
  const [plz, town] = pick(r, TOWNS)
  const abbreviated = street.endsWith('strasse') && r() < 0.2 ? street.replace(/strasse$/, 'str.') : street
  return pick(r, [`${abbreviated} ${no}, ${plz} ${town}`, `${abbreviated} ${no}\n${plz} ${town}`, `${abbreviated} ${no}, CH-${plz} ${town}`, `${abbreviated} ${no}`])
}

/** Credentials in the shapes the vendors give them (the values are random). */
export function secret(r: Rand): string {
  return pick(r, [
    'ghp_' + alnum(r, 36).replace(/[A-Z]/g, (c) => (r() < 0.5 ? c.toLowerCase() : c)),
    'sk-proj-' + alnum(r, 40).replace(/[A-Z]/g, (c) => (r() < 0.5 ? c.toLowerCase() : c)),
    'AKIA' + alnum(r, 16).replace(/[^A-Z0-9]/g, 'X'),
    'glpat-' + alnum(r, 20).toLowerCase(),
    'xoxb-' + digits(r, 11) + '-' + digits(r, 12) + '-' + alnum(r, 24).toLowerCase(),
  ])
}
