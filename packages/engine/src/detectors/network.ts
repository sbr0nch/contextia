import type { Detector, RawMatch } from '../types.js'

// Web addresses and IP addresses. Neither is a secret, and most are not personal data on their
// own; both are off by default. They matter when text is pseudonymized before it goes to an AI:
// a customer portal's address, a ticket link with an id in it, the IP a person logged in from
// (personal data under the GDPR and the Swiss FADP) all say who or where.

// ---------------------------------------------------------------------------------------------
// URL: http, https or ftp, or a bare www. address. It runs to the next space, quote or angle
// bracket, then loses the punctuation that ends the sentence around it (`see https://x.ch/a.`)
// and a closing parenthesis or bracket it does not open (`(https://x.ch/a)`).
const URL = /\b(?:(?:https?|ftp):\/\/|www\.(?=[a-z0-9-]+\.[a-z]))[^\s<>"'`]+/gi
const TRAILING = /[.,;:!?'"»]$/

function trimUrl(u: string): string {
  for (;;) {
    if (TRAILING.test(u)) u = u.slice(0, -1)
    else if (/[)\]}]$/.test(u)) {
      const close = u.at(-1)!
      const open = close === ')' ? '(' : close === ']' ? '[' : '{'
      if (u.split(open).length >= u.split(close).length) return u // balanced: it is part of the URL
      u = u.slice(0, -1)
    } else return u
  }
}

export const url: Detector = {
  id: 'url',
  label: 'Web address (URL)',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A web address can name a customer, an internal system or a record (a ticket, an invoice id).',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(URL)) {
      const u = trimUrl(m[0])
      // `https://` alone, or what was left after the punctuation, is not an address
      if (!/[a-z0-9]\.[a-z]|\/\/[a-z0-9-]+(?::\d+)?(?:\/|$)/i.test(u)) continue
      out.push({ start: m.index, end: m.index + u.length, match: u })
    }
    return out
  },
  fixtures: {
    positives: ['siehe https://kunden.example.com/ticket?id=4711', 'Details unter https://www.example.org/agb.', '(Link: https://example.net/x/y)', 'vedi www.example.net/supporto', 'https://en.wikipedia.org/wiki/Bern_(Stadt)'],
    negatives: ['just https:// and nothing', 'www dot example', 'the file www.txt'],
  },
}

// ---------------------------------------------------------------------------------------------
// IP addresses. IPv4: four numbers of 0-255. Not a version (`Version 1.2.3.4`, `v1.2.3.4`), not
// the start of an OID (`1.3.6.1.4.1.311`), and not the private ranges, which private_ip reports.
// IPv6: hex groups with colons, eight of them or fewer with one `::`; at least three groups, so
// a time (12:30:45), a MAC address (00:1A:2B:3C:4D:5E), `::1` and C++'s `a::b` are not one.
const OCTET = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
// After a colon only as an IPv4-mapped address (::ffff:203.0.113.5, as Node.js logs a client).
const IPV4 = new RegExp(`(?<![\\w.]|(?<!::[fF]{4}):)${OCTET}(?:\\.${OCTET}){3}(?![\\w]|\\.\\d)`, 'g')
const VERSION_BEFORE = /\b(?:version|versione|ver\.?|build|release|v)[ :]*$/i
const PRIVATE = /^(?:10\.|127\.|0\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|255\.255\.255\.255$)/

// A colon may follow only as a port (2001:db8:0:0:0:0:0:1:5432, as logs write it), a dot only
// at the end of a sentence.
const IPV6 = /(?<![\w:.])(?:[0-9a-f]{0,4}:){2,7}(?:[0-9a-f]{1,4}|:)(?!\w|\.\w|:(?!\d{1,5}(?!\w|:|\.\w)))/gi

/** Whether `s` (already shaped like hex groups and colons) is an IPv6 address with three groups or more. */
export function ipv6Valid(s: string): boolean {
  const halves = s.split('::')
  if (halves.length > 2) return false
  const groups = halves.flatMap((h) => (h === '' ? [] : h.split(':')))
  if (groups.some((g) => g.length === 0 || g.length > 4)) return false
  if (groups.length < 3) return false
  return halves.length === 2 ? groups.length < 8 : groups.length === 8
}

export const ipAddress: Detector = {
  id: 'ip_address',
  label: 'IP address (public)',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A public IP address can identify a person or their connection; it is personal data under the GDPR and the Swiss FADP.',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(IPV4)) {
      if (PRIVATE.test(m[0])) continue
      if (VERSION_BEFORE.test(text.slice(Math.max(0, m.index - 12), m.index))) continue
      out.push({ start: m.index, end: m.index + m[0].length, match: m[0] })
    }
    for (const m of text.matchAll(IPV6)) {
      if (ipv6Valid(m[0])) out.push({ start: m.index, end: m.index + m[0].length, match: m[0] })
    }
    return out.sort((a, b) => a.start - b.start)
  },
  fixtures: {
    positives: ['Login von 203.0.113.42 fehlgeschlagen', 'client 2001:db8::8a2e:370:7334 connected', '2001:0db8:85a3:0000:0000:8a2e:0370:7334', 'from 198.51.100.7:443', 'refused (2001:0db8:3f29:fe7c:709a:e7fd:f401:b5b4:5432)'],
    negatives: ['Update auf Version 1.2.3.4', 'OID 1.3.6.1.4.1.311', 'MAC 00:1A:2B:3C:4D:5E', 'Start 12:30:45', 'DB auf 10.20.30.40', 'loopback ::1', 'std::vector', '999.1.1.1'],
  },
}
