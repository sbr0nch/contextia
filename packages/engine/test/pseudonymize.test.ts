import { describe, it, expect } from 'vitest'
import {
  detect,
  fold,
  budgetFor,
  editDistance,
  compileDictionary,
  dictionaryMatches,
  dictionaryFindings,
  parseDictionaryCsv,
  cleanCategory,
  FUZZY_LIMIT,
  MAX_ENTRIES,
  Pseudonymizer,
  categoryOf,
  isPersonalCategory,
  identityOf,
  pseudonymSpans,
  PLACEHOLDER,
  classify,
  CONFIDENTIAL_TERMS,
  CONFIDENTIAL_THRESHOLD,
} from '../src/index.js'
import type { Finding, DictionaryEntry } from '../src/index.js'
import { ean13Valid, uidValid } from '../src/detectors/switzerland.js'
import { ipv6Valid } from '../src/detectors/network.js'

// Pseudonymization: the Swiss and DACH detectors, the person's own list, the placeholders and
// the confidentiality score. The benchmark over the synthetic documents is in
// acceptance/pii.accept.ts; these are the rules one by one.

const found = (text: string, type: string): string[] =>
  detect(text, { enabledDetectors: [type] }).filter((f) => f.type === type).map((f) => text.slice(f.start, f.end))

describe('Swiss identifiers', () => {
  it('checks the AHV check digit', () => {
    expect(ean13Valid('7561234567897')).toBe(true)
    expect(ean13Valid('7561234567898')).toBe(false)
    // a check digit of 0: the sum is already a multiple of ten
    const twelve = '756000000002'
    const sum = [...twelve].reduce((s, d, i) => s + Number(d) * (i % 2 === 0 ? 1 : 3), 0)
    expect(ean13Valid(twelve + ((10 - (sum % 10)) % 10))).toBe(true)
  })

  it('reads an AHV number however it is grouped, and not inside a longer number', () => {
    expect(found('756.1234.5678.97', 'swiss_ahv')).toEqual(['756.1234.5678.97'])
    expect(found('756 1234 5678 97', 'swiss_ahv')).toHaveLength(1)
    expect(found('7561234567897 und 17561234567897', 'swiss_ahv')).toEqual(['7561234567897'])
  })

  it('checks the UID check digit, and a check of 10 is never valid', () => {
    expect(uidValid('116281710')).toBe(true)
    expect(uidValid('123456789')).toBe(false)
    // find eight digits whose check would be 10: no ninth digit makes them valid
    let ten = ''
    for (let n = 10_000_000; !ten; n++) {
      const d = String(n)
      const sum = [...d].reduce((s, c, i) => s + Number(c) * [5, 4, 3, 2, 7, 6, 5, 4][i]!, 0)
      if (11 - (sum % 11) === 10) ten = d
    }
    for (let last = 0; last <= 9; last++) expect(uidValid(ten + last)).toBe(false)
    // a check of 11 is written 0
    let eleven = ''
    for (let n = 10_000_000; !eleven; n++) {
      const d = String(n)
      const sum = [...d].reduce((s, c, i) => s + Number(c) * [5, 4, 3, 2, 7, 6, 5, 4][i]!, 0)
      if (sum % 11 === 0) eleven = d
    }
    expect(uidValid(eleven + '0')).toBe(true)
  })

  it('keeps the UID groups consistent', () => {
    expect(found('CHE-116.281.710 MWST', 'swiss_uid')).toEqual(['CHE-116.281.710'])
    expect(found('CHE 116 281 710', 'swiss_uid')).toEqual(['CHE 116 281 710'])
    expect(found('CHE-116 281.710', 'swiss_uid')).toEqual([])
  })
})

describe('street addresses', () => {
  const addr = (t: string) => found(t, 'street_address')
  it('takes the postcode and town that follow, and stops at the end of the sentence', () => {
    expect(addr('an Bahnhofstrasse 12, 8001 Zürich.')).toEqual(['Bahnhofstrasse 12, 8001 Zürich'])
    expect(addr('Seestrasse 3, 8260 Stein am Rhein')).toEqual(['Seestrasse 3, 8260 Stein am Rhein'])
    expect(addr('Marktgasse 1\n9000 St.Gallen')).toEqual(['Marktgasse 1\n9000 St.Gallen'])
    expect(addr('Rue Neuve 4, 2300 La Chaux-de-Fonds')).toEqual(['Rue Neuve 4, 2300 La Chaux-de-Fonds'])
    expect(addr('Untere Bahnhofstrasse 4a')).toEqual(['Untere Bahnhofstrasse 4a'])
    expect(addr('Via San Gottardo 10-12, 6900 Lugano')).toEqual(['Via San Gottardo 10-12, 6900 Lugano'])
  })

  it('leaves a street without a number and a town without a street', () => {
    expect(addr('die Bahnhofstrasse ist gesperrt')).toEqual([])
    expect(addr('8001 Zürich')).toEqual([])
  })
})

describe('phone numbers from CH, LI, DE and AT', () => {
  const phone = (t: string) => found(t, 'dach_phone')
  it('reads a number with its country code anywhere', () => {
    expect(phone('+41 79 412 33 18')).toEqual(['+41 79 412 33 18'])
    expect(phone('0041 79 412 33 18')).toEqual(['0041 79 412 33 18'])
    expect(phone('+423 232 18 40')).toEqual(['+423 232 18 40'])
    expect(phone('+49 (0)89 1234567')).toEqual(['+49 (0)89 1234567'])
    expect(phone('+43 1 5134567')).toEqual(['+43 1 5134567'])
  })

  it('reads a Swiss number in its groups and a mobile anywhere, but not a service number', () => {
    expect(phone('079 412 33 18')).toEqual(['079 412 33 18'])
    expect(phone('0151 23456789')).toEqual(['0151 23456789'])
    expect(phone('Hotline 090 012 34 56')).toEqual([])
    // a mobile prefix with too few digits after it
    expect(phone('0664 123')).toEqual([])
  })

  it('reads any other national number only next to a phone word', () => {
    expect(phone('Tel. 030 12345678')).toEqual(['030 12345678'])
    expect(phone('Rechnung 030 12345678')).toEqual([])
    expect(phone('Tel. 044 123')).toEqual([]) // too short
    expect(phone('Tel. 04412345678901')).toEqual([]) // too long
    expect(phone('Tel. 0800 123 4567')).toEqual([]) // a service number
    // the phone word is in the text, but lines away from the number
    expect(phone('Tel. siehe unten\n\n\n\nRechnung 030 12345678')).toEqual([])
  })

  it('reports a number read by two forms once', () => {
    expect(phone('Tel. 079 412 33 18')).toEqual(['079 412 33 18'])
  })
})

describe('web and IP addresses', () => {
  const urls = (t: string) => found(t, 'url')
  it('loses the punctuation and brackets around a URL, and keeps its own', () => {
    expect(urls('(siehe https://example.com/a)')).toEqual(['https://example.com/a'])
    expect(urls('[https://example.com/a]')).toEqual(['https://example.com/a'])
    expect(urls('{https://example.com/a}')).toEqual(['https://example.com/a'])
    expect(urls('https://example.com/a[1]')).toEqual(['https://example.com/a[1]'])
    expect(urls('https://example.com/{id}')).toEqual(['https://example.com/{id}'])
    expect(urls('ftp://files.example.com/x.zip!')).toEqual(['ftp://files.example.com/x.zip'])
    expect(urls('http://intranet/wiki')).toEqual(['http://intranet/wiki'])
    expect(urls('http://intranet:8080')).toEqual(['http://intranet:8080'])
    expect(urls('nur https://. und https://?')).toEqual([])
  })

  const ips = (t: string) => found(t, 'ip_address')
  it('reads a public IPv4 address, not a private one, a version or an OID', () => {
    expect(ips('from 203.0.113.42.')).toEqual(['203.0.113.42'])
    expect(ips('10.1.2.3 192.168.1.1 172.16.0.1 127.0.0.1 255.255.255.255')).toEqual([])
    expect(ips('v1.2.3.4 build 5.6.7.8 Version: 9.9.9.9')).toEqual([])
    expect(ips('1.3.6.1.4.1.311')).toEqual([])
  })

  it('reads an IPv6 address, with a port or at the end of a sentence', () => {
    expect(ips('2001:db8::1 und 2001:db8:0:0:0:0:0:1:5432.')).toEqual(['2001:db8::1', '2001:db8:0:0:0:0:0:1'])
    expect(ips('::ffff:192.0.2.1')).toEqual(['192.0.2.1'])
  })

  it('checks the shape of an IPv6 address', () => {
    expect(ipv6Valid('2001:db8::1')).toBe(true)
    expect(ipv6Valid('1:2:3:4:5:6:7:8')).toBe(true)
    expect(ipv6Valid('1::2::3')).toBe(false)
    expect(ipv6Valid('12345:1:2:3:4:5:6:7')).toBe(false)
    expect(ipv6Valid('1:2:3')).toBe(false) // three groups without :: are a time, not an address
    expect(ipv6Valid('1::2')).toBe(false) // fewer than three groups
    expect(ipv6Valid('1:2:3:4:5:6:7:8::')).toBe(false) // :: and eight groups
  })
})

describe('card numbers', () => {
  const cards = (t: string) => found(t, 'credit_card')
  it('finds a card followed by its expiry or code, and nothing in a long reference', () => {
    expect(cards('4111 1111 1111 1111 12 27')).toEqual(['4111 1111 1111 1111'])
    expect(cards('4111 1111 1111 1111 123')).toEqual(['4111 1111 1111 1111'])
    expect(cards('41 11111 11111 11111 10000 00000')).toEqual([])
    expect(cards('+49 151 2345 6789 01')).toEqual([])
    expect(cards('4111 1111 1111 1112 12 27')).toEqual([]) // fails Luhn however it is cut
  })
})

describe('the dictionary', () => {
  it('folds case, umlauts and accents', () => {
    expect(fold('Müller')).toBe('mueller')
    expect(fold('STRAẞE')).toBe('strasse')
    expect(fold('Straße')).toBe('strasse')
    expect(fold('Café Brésil')).toBe('cafe bresil')
    expect(fold('Öl Äpfel')).toBe('oel aepfel')
  })

  it('allows more letters wrong in longer names', () => {
    expect([5, 6, 10, 11, 20].map(budgetFor)).toEqual([0, 1, 1, 2, 2])
  })

  it('counts edits, a swap of two letters as one', () => {
    expect(editDistance('brunner', 'brunner', 2)).toBe(0)
    expect(editDistance('brunner', 'burnner', 2)).toBe(1)
    expect(editDistance('costruzioni', 'costruzoni', 2)).toBe(1)
    expect(editDistance('a', 'abcd', 1)).toBe(2) // lengths too far apart
    expect(editDistance('abcdef', 'uvwxyz', 1)).toBe(2) // stops as soon as it is past the limit
    expect(editDistance('', '', 0)).toBe(0)
  })

  const dict = (entries: Array<Partial<DictionaryEntry> & { term: string }>, anyCase = false) =>
    compileDictionary(entries.map((e) => ({ category: 'CUSTOMER', fuzzy: false, ...e })), { anyCase })
  const hits = (text: string, d: ReturnType<typeof dict>) => dictionaryMatches(text, d).map((m) => text.slice(m.start, m.end))

  it('skips entries with nothing to match and finds nothing with an empty list', () => {
    const d = dict([{ term: '--' }, { term: '  ' }])
    expect(d.size).toBe(0)
    expect(dictionaryMatches('anything', d)).toEqual([])
  })

  it('finds a term in any case and spelling of its umlauts', () => {
    const d = dict([{ term: 'Müller Logistik AG' }])
    expect(hits('Mueller Logistik AG, MÜLLER LOGISTIK AG, Müller-Logistik AG und Muller Logistik AG', d)).toEqual([
      'Mueller Logistik AG',
      'MÜLLER LOGISTIK AG',
      'Müller-Logistik AG',
    ])
  })

  it('needs a capital where the term has one, unless the list says any case', () => {
    expect(hits('Herr Frank, frank und frei', dict([{ term: 'Frank' }]))).toEqual(['Frank'])
    expect(hits('Herr Frank, frank und frei', dict([{ term: 'Frank' }], true))).toEqual(['Frank', 'frank'])
    expect(hits('nur kleine projekte', dict([{ term: 'projekte' }]))).toEqual(['projekte'])
  })

  it('does not join words across a comma or a wide gap', () => {
    const d = dict([{ term: 'Keller Treuhand', fuzzy: true }])
    expect(hits('Keller, Treuhand', d)).toEqual([])
    expect(hits('Keller     Treuhand', d)).toEqual([])
    expect(hits('Keller & Treuhand', d)).toEqual(['Keller & Treuhand'])
    expect(hits('am Ende: Keller', d)).toEqual([]) // the term runs past the end of the text
  })

  it('matches a close spelling only in a fuzzy entry, a long word and the same first letter', () => {
    const d = dict([
      { term: 'Farnetti Costruzioni SA', fuzzy: true },
      { term: 'Brunner', fuzzy: true },
      { term: 'Meier', fuzzy: true },
      { term: 'Galli Studio' },
    ])
    expect(hits('Farnetti Costruzoni SA, Brunners Offerte, Der Geier, Meyer, Galli Studios', d)).toEqual([
      'Farnetti Costruzoni SA',
      'Brunners',
    ])
    // more edits than the term allows
    expect(hits('Farnotti Costrazoni SA', d)).toEqual([])
    expect(hits('Brunnerei', d)).toEqual([])
  })

  it('takes the longest entry at a word, then the one with fewer edits', () => {
    const d = dict([
      { term: 'Keller', category: 'PERSON' },
      { term: 'Keller Treuhand' },
      { term: 'Bernasconi', fuzzy: true, category: 'A' },
      { term: 'Bernasconni', fuzzy: true, category: 'B' },
    ])
    expect(dictionaryMatches('Keller Treuhand und Keller', d).map((m) => m.entry.category)).toEqual(['CUSTOMER', 'PERSON'])
    expect(dictionaryMatches('Bernasconni', d).map((m) => [m.entry.category, m.edits])).toEqual([['B', 0]])
  })

  it('looks only for exact matches past the fuzzy limit', () => {
    const d = dict([{ term: 'Brunner', fuzzy: true }])
    const far = ' '.repeat(FUZZY_LIMIT)
    expect(hits(`Brunners ${far}Brunners Brunner`, d)).toEqual(['Brunners', 'Brunner'])
  })

  it('makes findings that carry the category and the entity', () => {
    const d = dict([{ term: 'Brunner AG', fuzzy: true }])
    const [exact, close] = dictionaryFindings('Brunner AG, Brunners AG', d)
    expect(exact).toMatchObject({ type: 'dictionary', label: 'Your list: CUSTOMER', severity: 'warning', category: 'CUSTOMER', entity: 'brunner ag', match: 'Brunner AG' })
    expect(exact!.rationale).toBe('Matched a name in your list.')
    expect(close!.rationale).toMatch(/spelled slightly differently/)
    expect(close!.entity).toBe('brunner ag')
    const [named] = dictionaryFindings('Hans Müller', dict([{ term: 'Hans Müller', category: 'PERSON', fuzzy: false, label: 'Person you marked' }]))
    expect(named).toMatchObject({ label: 'Person you marked', category: 'PERSON' })
  })
})

describe('reading the list from CSV', () => {
  it('reads commas, semicolons and tabs, with a header, quotes and Windows line ends', () => {
    const csv = '﻿Begriff;Kategorie;Match\r\nBrunner Logistik AG;Kunde;ähnlich\r\n"Keller; Treuhand";KUNDE;exakt\r\n\r\n"Projekt ""Alp""";Projekt\r\n'
    const { entries, errors } = parseDictionaryCsv(csv)
    expect(errors).toEqual([])
    expect(entries).toEqual([
      { term: 'Brunner Logistik AG', category: 'KUNDE', fuzzy: true },
      { term: 'Keller; Treuhand', category: 'KUNDE', fuzzy: false },
      { term: 'Projekt "Alp"', category: 'PROJEKT', fuzzy: false },
    ])
    expect(parseDictionaryCsv('Rossi\tCLIENTE\tsì\nBianchi').entries).toEqual([
      { term: 'Rossi', category: 'CLIENTE', fuzzy: true },
      { term: 'Bianchi', category: 'TERM', fuzzy: false },
    ])
    expect(parseDictionaryCsv('term,category\nAcme,customer').entries).toEqual([{ term: 'Acme', category: 'CUSTOMER', fuzzy: false }])
  })

  it('keeps a quote inside a field as it is', () => {
    expect(parseDictionaryCsv('Hotel 5" Stern,ORT').entries[0]!.term).toBe('Hotel 5" Stern')
  })

  it('reports lines it cannot use and skips repeated terms', () => {
    const { entries, errors } = parseDictionaryCsv(`A\n${'x'.repeat(201)}\nMeier,PERSON,vielleicht\nmeier,PERSON\nMEIER,X`)
    expect(entries).toEqual([{ term: 'Meier', category: 'PERSON', fuzzy: false }])
    expect(errors).toEqual(['line 1: "A" is too short to match safely', 'line 2: longer than 200 characters', 'line 3: "vielleicht" is not exact or fuzzy; read as exact'])
  })

  it('stops at the most entries a list may have', () => {
    const csv = Array.from({ length: MAX_ENTRIES + 2 }, (_, i) => `Kunde ${i}`).join('\n')
    const { entries, errors } = parseDictionaryCsv(csv)
    expect(entries).toHaveLength(MAX_ENTRIES)
    expect(errors).toHaveLength(2)
    expect(errors[0]).toMatch(/more than 20000 entries/)
  })

  it('makes a category a placeholder can carry', () => {
    expect(cleanCategory(' Größe der Firma ')).toBe('GROESSE_DER_FIRMA')
    expect(cleanCategory('')).toBe('TERM')
    expect(cleanCategory('42')).toBe('TERM')
    expect(cleanCategory('a'.repeat(40))).toHaveLength(24)
  })
})

describe('placeholders', () => {
  const f = (type: string, start: number, end: number, extra: Partial<Finding> = {}): Finding => ({
    id: `${type}:${start}:${end}`,
    type,
    label: type,
    severity: 'warning',
    start,
    end,
    match: '',
    rationale: '',
    ...extra,
  })

  it('names the category of each finding', () => {
    expect(categoryOf(f('email', 0, 1))).toBe('EMAIL')
    expect(categoryOf(f('dach_phone', 0, 1))).toBe('PHONE')
    expect(categoryOf(f('dictionary', 0, 1, { category: 'CUSTOMER' }))).toBe('CUSTOMER')
    expect(categoryOf(f('github_token', 0, 1))).toBe('GITHUB_TOKEN')
    expect(categoryOf(f('__', 0, 1))).toBe('SECRET')
    expect(isPersonalCategory('IBAN')).toBe(true)
    expect(isPersonalCategory('TERM')).toBe(false)
    expect(isPersonalCategory('GITHUB_TOKEN')).toBe(false)
  })

  it('takes away the ways of writing a value', () => {
    expect(identityOf('EMAIL', 'Anna.Meier@Example.com')).toBe('anna.meier@example.com')
    expect(identityOf('HOST', 'SRV01.firma.local')).toBe('srv01.firma.local')
    expect(identityOf('IP', '2001:DB8::1')).toBe('2001:db8::1')
    expect(identityOf('URL', 'https://Example.com/a//')).toBe('https://example.com/a')
    expect(identityOf('PHONE', '+41 (0)79 412 33 18')).toBe(identityOf('PHONE', '079 412 33 18'))
    expect(identityOf('IBAN', 'ch93 0076 2011 6238 5295 7')).toBe('CH9300762011623852957')
    for (const c of ['CARD', 'AHV', 'UID', 'TAX_ID', 'VAT_ID', 'ID_NUMBER']) expect(identityOf(c, 'a-b c.d')).toBe('ABCD')
    expect(identityOf('OPENAI_KEY', 'sk-AbC')).toBe('sk-AbC') // case matters in a key
    expect(identityOf('TERM', ' Müller-AG ')).toBe('mueller ag')
    expect(identityOf('ADDRESS', 'Seestr. 3')).toBe('seestr 3')
    expect(identityOf('CUSTOMER', 'Müller AG')).toBe('Müller AG') // a list's own category: its entry is the identity
  })

  it('merges overlapping findings into one span', () => {
    const spans = pseudonymSpans([f('email', 0, 10), f('url', 5, 20), f('iban', 30, 40)])
    expect(spans.map((s) => [s.start, s.end])).toEqual([
      [0, 20],
      [30, 40],
    ])
  })

  it('gives the same value the same placeholder, however it is written', () => {
    const p = new Pseudonymizer()
    const text = 'Ruf +41 79 412 33 18 an, oder 079 412 33 18. Mail ANNA@EXAMPLE.COM und anna@example.com, Kollege reto@example.com'
    const findings = detect(text, { enabledDetectors: ['dach_phone', 'email'] })
    const out = p.pseudonymize(text, findings)
    expect(out.text).toBe('Ruf [PHONE_1] an, oder [PHONE_1]. Mail [EMAIL_1] und [EMAIL_1], Kollege [EMAIL_2]')
    expect(out.replacements.map((r) => out.text.slice(r.start, r.end))).toEqual(['[PHONE_1]', '[PHONE_1]', '[EMAIL_1]', '[EMAIL_1]', '[EMAIL_2]'])
    expect(out.replacements[0]).toEqual({ start: 4, end: 13, category: 'PHONE', placeholder: '[PHONE_1]' })
    expect(p.size).toBe(3)
    // a later text in the same session keeps the numbering
    expect(p.pseudonymize('reto@example.com', detect('reto@example.com', { enabledDetectors: ['email'] })).text).toBe('[EMAIL_2]')
  })

  it('uses the dictionary entry as the identity, unless the span was widened', () => {
    const p = new Pseudonymizer()
    const d = compileDictionary([{ term: 'Müller AG', category: 'CUSTOMER', fuzzy: false }])
    const text = 'Müller AG und MUELLER AG'
    expect(p.pseudonymize(text, dictionaryFindings(text, d)).text).toBe('[CUSTOMER_1] und [CUSTOMER_1]')
    // a wider finding over the same words: the span's own text is the identity
    const wide = [...dictionaryFindings('MUELLER AG', d), f('custom', 0, 10, { severity: 'critical' })]
    expect(p.pseudonymize('MUELLER AG', wide).text).toBe('[TERM_1]')
    // the entry's finding names the span but other findings widened it, at its end or its start
    const entry = { ...dictionaryFindings('MUELLER AG', d)[0]!, severity: 'critical' as const }
    const q = new Pseudonymizer()
    expect(q.pseudonymize('MUELLER AG xyz', [entry, f('email', 5, 14)]).text).toBe('[CUSTOMER_1]')
    expect(q.pseudonymize('ab MUELLER AG', [{ ...entry, start: 3, end: 13 }, f('email', 0, 6)]).text).toBe('[CUSTOMER_2]')
    expect(q.rehydrate('[CUSTOMER_1] [CUSTOMER_2]')).toBe('MUELLER AG xyz ab MUELLER AG')
    // with the entry's key the same name gets the same placeholder however it is written
    expect(p.placeholderFor('CUSTOMER', 'Müller  AG', 'mueller ag')).toBe('[CUSTOMER_1]')
    expect(p.placeholderFor('CUSTOMER', 'Meier AG')).toBe('[CUSTOMER_2]')
  })

  it('puts the values back, and leaves placeholders it did not hand out', () => {
    const p = new Pseudonymizer()
    const text = 'IBAN CH93 0076 2011 6238 5295 7'
    const { text: masked } = p.pseudonymize(text, detect(text, { enabledDetectors: ['iban'] }))
    expect(masked).toBe('IBAN [IBAN_1]')
    expect(p.rehydrate('Überweise auf [IBAN_1], nicht auf [IBAN_2] oder [EMAIL_1].')).toBe('Überweise auf CH93 0076 2011 6238 5295 7, nicht auf [IBAN_2] oder [EMAIL_1].')
    expect(p.placeholders()).toEqual([{ placeholder: '[IBAN_1]', category: 'IBAN' }])
    expect('[TAX_ID_12]'.replace(PLACEHOLDER, (_, c: string, n: string) => `${c}/${n}`)).toBe('TAX_ID/12')
    p.clear()
    expect(p.size).toBe(0)
    expect(p.rehydrate('[IBAN_1]')).toBe('[IBAN_1]')
    expect(p.placeholderFor('IBAN', 'x')).toBe('[IBAN_1]')
  })

  it('says what a placeholder stands for and where its own placeholders are', () => {
    const p = new Pseudonymizer()
    expect(p.placeholderFor('EMAIL', 'anna@example.ch')).toBe('[EMAIL_1]')
    expect(p.valueOf('[EMAIL_1]')).toBe('anna@example.ch')
    expect(p.valueOf('[EMAIL_2]')).toBeUndefined()
    expect(p.find('An [EMAIL_1], nicht [EMAIL_2], wieder [EMAIL_1]')).toEqual([
      { placeholder: '[EMAIL_1]', start: 3, end: 12 },
      { placeholder: '[EMAIL_1]', start: 38, end: 47 },
    ])
  })

  it('makes a copy that can be changed without changing the original', () => {
    const p = new Pseudonymizer()
    p.placeholderFor('EMAIL', 'anna@example.ch')
    const c = p.copy()
    expect(c.placeholderFor('EMAIL', 'ANNA@example.ch')).toBe('[EMAIL_1]')
    expect(c.placeholderFor('EMAIL', 'ben@example.ch')).toBe('[EMAIL_2]')
    expect(p.size).toBe(1)
    expect(p.valueOf('[EMAIL_2]')).toBeUndefined()
    expect(p.placeholderFor('EMAIL', 'carla@example.ch')).toBe('[EMAIL_2]')
  })

  it('leaves a text with nothing found as it is', () => {
    expect(new Pseudonymizer().pseudonymize('nichts hier', [])).toEqual({ text: 'nichts hier', replacements: [] })
  })
})

describe('how confidential a text says it is', () => {
  it('has a threshold and weights for each language', () => {
    expect(CONFIDENTIAL_THRESHOLD).toBe(50)
    const terms = CONFIDENTIAL_TERMS.map((t) => t.term)
    for (const t of ['streng vertraulich', 'ad uso interno', 'for internal use only', 'strictement confidentiel', 'betriebshandbuch']) expect(terms).toContain(t)
  })

  it('counts a marking phrase anywhere, and an adjective only as a stamp', () => {
    expect(classify('Dieses Dokument ist streng vertraulich.').score).toBe(55)
    expect(classify('Diese Informationen sind vertraulich.').score).toBe(35)
    expect(classify('Vertraulich').score).toBe(53) // alone on its line
    expect(classify('Status: VERTRAULICH, bitte').score).toBe(53) // in capitals
    expect(classify('Vertraulich: Lohnrunde').score).toBe(53) // followed by a colon
    expect(classify('Riservato – verbale').score).toBe(53) // followed by a dash
    expect(classify('we signed the NDA last week').score).toBe(35) // an abbreviation in a sentence
  })

  it('does not count a word in a question', () => {
    expect(classify('Ist das vertraulich?').score).toBe(0)
    expect(classify('Was heisst vertraulich?\nVERTRAULICH').score).toBe(53)
  })

  it('counts each word once, at its best, and stops at 100', () => {
    const r = classify('vertraulich\nDas ist vertraulich.')
    expect(r.terms).toEqual([{ term: 'vertraulich', points: 53, stamp: true, start: 0, end: 11 }])
    const all = classify('STRENG VERTRAULICH\nBetriebshandbuch, Lohnliste, Personaldossier, Payroll')
    expect(all.score).toBe(100)
    expect(all.terms[0]!.term).toBe('streng vertraulich')
  })

  it('adds the person’s own terms, with or without the built-in list', () => {
    const own = [{ term: 'Projekt Alpstein', weight: 55 }]
    expect(classify('Projekt Alpstein, Stand März', own).score).toBe(55)
    expect(classify('vertraulich: Projekt Alpstein', own, { builtIn: false }).terms.map((t) => t.term)).toEqual(['Projekt Alpstein'])
    expect(classify('vertraulich', [], { builtIn: false })).toEqual({ score: 0, terms: [] })
  })
})
