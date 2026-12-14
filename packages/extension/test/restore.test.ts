import { describe, it, expect, beforeEach } from 'vitest'
import { detect } from '@sbr0nch/contextia-engine'
import { findSecrets } from '../src/scan.js'
import {
  forgetPlaceholders,
  hasPlaceholders,
  kindOf,
  placeholdersIn,
  previewFound,
  replaceFound,
  restore,
  tabPlaceholders,
  valueOf,
} from '../src/replace.js'
import { cleanTerm, placeholderAt, restoreHtml, shown, showsInFull } from '../src/restore.js'
import { applyPolicy, DEFAULT_SETTINGS, readPolicy } from '../src/storage.js'

// Phase 2: what the AI would get, putting values back on this computer, and names added by hand.

const personal = { enabledDetectors: ['email', 'iban', 'github_token'] }
const none = { values: [], patterns: [] }
const scan = (text: string) => findSecrets(text, personal, none, new Set()).findings

beforeEach(() => forgetPlaceholders())

describe('the preview', () => {
  it('shows the placeholders a text would get without handing them out', () => {
    const text = 'an anna@example.ch und ben@example.ch'
    expect(previewFound(text, scan(text), true)).toBe('an [EMAIL_1] und [EMAIL_2]')
    expect(hasPlaceholders()).toBe(false)
    // the first real replacement still gets _1
    expect(replaceFound('ben@example.ch', scan('ben@example.ch'), true)).toBe('[EMAIL_1]')
    expect(previewFound(text, scan(text), true)).toBe('an [EMAIL_2] und [EMAIL_1]')
  })

  it('shows ⟨redacted⟩ when placeholders are off', () => {
    const text = 'an anna@example.ch'
    expect(previewFound(text, scan(text), false)).toBe('an ⟨redacted:email⟩')
  })
})

describe('the values of a tab', () => {
  it('knows what each placeholder replaced, never storing more than the detector name', () => {
    const text = `Mail anna@example.ch, IBAN CH93 0076 2011 6238 5295 7, token ghp_${'a'.repeat(36)}`
    const out = replaceFound(text, scan(text), true)
    expect(out).toBe('Mail [EMAIL_1], IBAN [IBAN_1], token [GITHUB_TOKEN_1]')
    expect(kindOf('[EMAIL_1]')).toEqual({ type: 'email', label: 'Email address', severity: 'warning' })
    expect(kindOf('[EMAIL_2]')).toBeUndefined()
    expect(valueOf('[IBAN_1]')).toBe('CH93 0076 2011 6238 5295 7')
    expect(placeholdersIn('siehe [IBAN_1] und [IBAN_7]')).toEqual([{ placeholder: '[IBAN_1]', start: 6, end: 14 }])
    expect(restore('Sehr geehrte Frau, [EMAIL_1] / [IBAN_1] / [EMAIL_9]')).toBe('Sehr geehrte Frau, anna@example.ch / CH93 0076 2011 6238 5295 7 / [EMAIL_9]')
    expect(tabPlaceholders().map((p) => [p.placeholder, p.category, p.kind?.type])).toEqual([
      ['[EMAIL_1]', 'EMAIL', 'email'],
      ['[IBAN_1]', 'IBAN', 'iban'],
      ['[GITHUB_TOKEN_1]', 'GITHUB_TOKEN', 'github_token'],
    ])
    forgetPlaceholders()
    expect(hasPlaceholders()).toBe(false)
    expect(kindOf('[EMAIL_1]')).toBeUndefined()
    expect(restore('[EMAIL_1]')).toBe('[EMAIL_1]')
  })

  it('shows personal data and list names in full, and a key masked', () => {
    expect(showsInFull('EMAIL', 'email')).toBe(true)
    expect(showsInFull('CUSTOMER', 'dictionary')).toBe(true)
    expect(showsInFull('PERSON', 'dictionary')).toBe(true)
    expect(showsInFull('GITHUB_TOKEN', 'github_token')).toBe(false)
    expect(showsInFull('TERM', 'custom')).toBe(false)
    expect(shown('EMAIL', 'email', 'anna@example.ch')).toBe('anna@example.ch')
    expect(shown('GITHUB_TOKEN', 'github_token', `ghp_${'a'.repeat(36)}`)).toBe('ghp_…aaaa · 40 chars')
  })
})

describe('finding the placeholder under the pointer', () => {
  const known = (p: string) => p !== '[EMAIL_9]'
  it('takes the placeholder the offset falls on, its ends included', () => {
    const data = 'Liebe [PERSON_1], schreib an [EMAIL_1].'
    expect(placeholderAt(data, 6, known)).toEqual({ placeholder: '[PERSON_1]', start: 6, end: 16 })
    expect(placeholderAt(data, 16, known)).toEqual({ placeholder: '[PERSON_1]', start: 6, end: 16 })
    expect(placeholderAt(data, 30, known)).toEqual({ placeholder: '[EMAIL_1]', start: 29, end: 38 })
    expect(placeholderAt(data, 20, known)).toBeNull()
    expect(placeholderAt(data, 2, known)).toBeNull()
  })
  it('passes over a placeholder this tab did not hand out', () => {
    expect(placeholderAt('an [EMAIL_9]', 5, known)).toBeNull()
  })
})

describe('copied HTML', () => {
  it('gets the values back, escaped', () => {
    const values: Record<string, string> = { '[PERSON_1]': 'Anna <Meier> & Söhne', '[EMAIL_1]': `o'neil@example.ch` }
    const html = '<p>Liebe <b>[PERSON_1]</b>,</p><p>an [EMAIL_1] und [EMAIL_2]</p>'
    expect(restoreHtml(html, (p) => values[p])).toBe('<p>Liebe <b>Anna &lt;Meier&gt; &amp; Söhne</b>,</p><p>an o&#39;neil@example.ch und [EMAIL_2]</p>')
  })
})

describe('a name marked by hand', () => {
  it('is cleaned, and refused when it cannot be a name', () => {
    expect(cleanTerm('  Hans\n Müller ')).toBe('Hans Müller')
    expect(cleanTerm('A')).toBeNull()
    expect(cleanTerm('A.')).toBeNull()
    expect(cleanTerm('—…')).toBeNull()
    expect(cleanTerm('x'.repeat(81))).toBeNull()
    expect(cleanTerm('[PERSON_1]')).toBeNull()
    expect(cleanTerm('Brunner AG')).toBe('Brunner AG')
  })

  it('is found and replaced like a name in the list', async () => {
    const { compileDictionary } = await import('@sbr0nch/contextia-engine')
    const dict = compileDictionary([{ term: 'Hans Müller', category: 'PERSON', fuzzy: true }])
    const text = 'Bitte Hans Müller und HANS MUELLER fragen'
    const fs = findSecrets(text, personal, none, new Set(), { dictionary: dict }).findings
    expect(replaceFound(text, fs, true)).toBe('Bitte [PERSON_1] und [PERSON_1] fragen')
    expect(restore('[PERSON_1]')).toBe('Hans Müller')
    expect(showsInFull('PERSON', kindOf('[PERSON_1]')?.type)).toBe(true)
  })
})

describe('the restore setting', () => {
  it('is on by default and a policy can turn it off', () => {
    expect(DEFAULT_SETTINGS.restore).toBe(true)
    const policy = readPolicy({ restore: false })
    expect(policy).toEqual({ restore: false })
    expect(applyPolicy(DEFAULT_SETTINGS, policy).restore).toBe(false)
    expect(readPolicy({ restore: 'no' })).toEqual({})
  })
})

// the label the panel, the card and the popup show comes from the detector
it('uses the detector labels the engine gives', () => {
  expect(detect('anna@example.ch', personal)[0]?.label).toBe('Email address')
})
