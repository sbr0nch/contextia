import { describe, it, expect } from 'vitest'
import { compileDictionary, MAX_ENTRIES, type Finding } from '@sbr0nch/contextia-engine'
import { findSecrets, redactable, CONFIDENTIAL } from '../src/scan.js'
import { replaceFound, forgetPlaceholders } from '../src/replace.js'
import { DEFAULT_SETTINGS, applyPolicy, readDictionary, readPolicy } from '../src/storage.js'
import { redactedCopy } from '../src/file-guard.js'

// Pseudonymization in the extension: the person's list and the confidential warning in a scan,
// the placeholders of one tab, and what a policy may set.

const none = { values: [], patterns: [] }
const list = compileDictionary([
  { term: 'Brunner Logistik AG', category: 'CUSTOMER', fuzzy: true },
  { term: 'Projekt Alpstein', category: 'PROJECT', fuzzy: false },
])
const personal = { enabledDetectors: ['email', 'iban', 'dach_phone', 'github_token'] }

describe('a scan with the list and the confidential warning', () => {
  it('finds the names in the list, also misspelt', () => {
    const r = findSecrets('Offerte für Brunner Logistk AG, Projekt Alpstein', personal, none, new Set(), { dictionary: list })
    expect(r.findings.map((f) => [f.type, f.category, f.match])).toEqual([
      ['dictionary', 'CUSTOMER', 'Brunner Logistk AG'],
      ['dictionary', 'PROJECT', 'Projekt Alpstein'],
    ])
  })

  it('drops a name allowed in this tab or by the allow list', () => {
    const text = 'Brunner Logistik AG und Projekt Alpstein'
    const allowed = findSecrets(text, { allowlist: { values: [], patterns: ['^Projekt'] } }, none, new Set(['Brunner Logistik AG']), { dictionary: list })
    expect(allowed.findings).toEqual([])
  })

  it('flags a text that says it is confidential, at its strongest word', () => {
    const text = 'Hallo\nSTRENG VERTRAULICH\nLohnliste 2027'
    const r = findSecrets(text, personal, none, new Set(), { confidential: [] })
    expect(r.findings).toHaveLength(1)
    const f = r.findings[0]!
    expect(f).toMatchObject({ type: CONFIDENTIAL, label: 'Marked confidential', severity: 'warning', match: 'STRENG VERTRAULICH' })
    expect(f.rationale).toMatch(/“STRENG VERTRAULICH”, “Lohnliste”; 90 of 100/)
    expect(redactable(f)).toBe(false)
  })

  it('uses the person’s own words, and stays quiet below the threshold or when allowed', () => {
    expect(findSecrets('Stand Projekt Alpstein', personal, none, new Set(), { confidential: [{ term: 'Projekt Alpstein', weight: 55 }] }).findings).toHaveLength(1)
    expect(findSecrets('Diese E-Mail kann vertrauliche Informationen enthalten.', personal, none, new Set(), { confidential: [] }).findings).toEqual([])
    expect(findSecrets('VERTRAULICH', personal, none, new Set(['VERTRAULICH']), { confidential: [] }).findings).toEqual([])
    expect(findSecrets('VERTRAULICH', { allowlist: { values: ['VERTRAULICH'], patterns: ['('] } }, none, new Set(), { confidential: [] }).findings).toEqual([])
    // off unless asked for
    expect(findSecrets('VERTRAULICH', personal, none).findings).toEqual([])
  })
})

describe('the placeholders of a tab', () => {
  const text = 'Mail anna@example.com, IBAN CH93 0076 2011 6238 5295 7, Token ghp_aB3dE5fG7hJ9kL1mN3pQ5rS7tU9vW1xY3z00'
  const found = (t: string): Finding[] => findSecrets(t, personal, none).findings

  it('numbers each value, the same one every time in the tab, and names a key after its kind', () => {
    forgetPlaceholders()
    expect(replaceFound(text, found(text), true)).toBe('Mail [EMAIL_1], IBAN [IBAN_1], Token [GITHUB_TOKEN_1]')
    const second = 'Nochmal an ANNA@example.com, und bob@example.com'
    expect(replaceFound(second, found(second), true)).toBe('Nochmal an [EMAIL_1], und [EMAIL_2]')
    forgetPlaceholders()
    expect(replaceFound('bob@example.com', found('bob@example.com'), true)).toBe('[EMAIL_1]')
  })

  it('writes ⟨redacted:type⟩ when placeholders are off, and never replaces a confidential marking', () => {
    expect(replaceFound(text, found(text), false)).toBe('Mail ⟨redacted:email⟩, IBAN ⟨redacted:iban⟩, Token ⟨redacted:github_token⟩')
    const marked = findSecrets('VERTRAULICH: anna@example.com', personal, none, new Set(), { confidential: [] }).findings
    forgetPlaceholders()
    expect(replaceFound('VERTRAULICH: anna@example.com', marked, true)).toBe('VERTRAULICH: [EMAIL_1]')
  })

  it('replaces values in an attached file the same way', async () => {
    forgetPlaceholders()
    const file = new File(['to: anna@example.com\n'], 'mail.txt', { type: 'text/plain' })
    const copy = redactedCopy(file, 'to: anna@example.com\n', 'utf-8', found('to: anna@example.com\n'), (t, fs) => replaceFound(t, fs, true))
    expect(await copy.text()).toBe('to: [EMAIL_1]\n')
  })
})

describe('what a policy may set', () => {
  it('keeps only well-formed list entries, and cleans their category', () => {
    expect(readDictionary('nope')).toBeUndefined()
    expect(readDictionary([null, 'x', { term: 3 }, { term: ' A ' }, { term: 'Brunner AG', category: 'Kunde', fuzzy: true }, { term: 'Alpstein' }])).toEqual([
      { term: 'Brunner AG', category: 'KUNDE', fuzzy: true },
      { term: 'Alpstein', category: 'TERM', fuzzy: false },
    ])
    expect(readDictionary(Array.from({ length: MAX_ENTRIES + 5 }, (_, i) => ({ term: `Kunde ${i}` })))).toHaveLength(MAX_ENTRIES)
  })

  it('reads the new fields and puts them over the person’s own, adding to the lists', () => {
    const p = readPolicy({ pseudonyms: false, dictionary: [{ term: 'Brunner AG' }], confidential: true, confidentialTerms: [' Alpstein ', '', 'Ceresio'] })
    expect(p).toEqual({ pseudonyms: false, dictionary: [{ term: 'Brunner AG', category: 'TERM', fuzzy: false }], confidential: true, confidentialTerms: ['Alpstein', 'Ceresio'] })
    expect(readPolicy({ pseudonyms: 'yes', dictionary: 'x', confidential: 1, confidentialTerms: [1] })).toEqual({})
    const own = { ...DEFAULT_SETTINGS, dictionary: [{ term: 'Meier', category: 'PERSON', fuzzy: false }], confidentialTerms: ['Alpstein'] }
    const s = applyPolicy(own, p)
    expect(s.pseudonyms).toBe(false)
    expect(s.confidential).toBe(true)
    expect(s.dictionary.map((e) => e.term)).toEqual(['Meier', 'Brunner AG'])
    expect(s.confidentialTerms).toEqual(['Alpstein', 'Ceresio'])
    expect(applyPolicy(own, {})).toEqual(own)
  })
})
