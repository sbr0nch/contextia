import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { detect, PERSONAL_DATA, Pseudonymizer } from '../src/index.js'
import { detectorsById } from '../src/detectors/index.js'
import {
  austriaSvnrValid,
  belgiumRrnValid,
  dateExists,
  germanDocumentValid,
  hetuValid,
  netherlandsBsnValid,
  norwayFnrValid,
  nhsValid,
  peselValid,
  portugalNifValid,
  ppsnValid,
  swedenPersonnummerValid,
} from '../src/detectors/europe-ids.js'

// Numbers python-stdnum accepted, and the same numbers with the check changed, which it rejected
// (test/pii/national-ids.json, made with the script in its "source"). Each validator here must
// agree with it on every one.

const here = dirname(fileURLToPath(import.meta.url))
const vectors = JSON.parse(readFileSync(join(here, 'pii', 'national-ids.json'), 'utf8')) as {
  kinds: Record<string, { valid: string[]; invalid: string[] }>
}

const VALIDATORS: Record<string, (n: string) => boolean> = {
  austria_svnr: austriaSvnrValid,
  netherlands_bsn: netherlandsBsnValid,
  belgium_rrn: belgiumRrnValid,
  poland_pesel: peselValid,
  sweden_personnummer: (n) => swedenPersonnummerValid(n.slice(0, -5), n.slice(-4)),
  finland_hetu: hetuValid,
  norway_fnr: norwayFnrValid,
  ireland_ppsn: (n) => ppsnValid(n.slice(0, 7), n[7]!, n.slice(8)),
  uk_nhs: nhsValid,
  portugal_nif: portugalNifValid,
}

// A word that names each number, to put next to it in a sentence.
const NAMED: Record<string, string> = {
  austria_svnr: 'SVNR',
  netherlands_bsn: 'BSN',
  belgium_rrn: 'Rijksregisternummer',
  poland_pesel: 'PESEL',
  sweden_personnummer: 'Personnummer',
  finland_hetu: 'HETU',
  norway_fnr: 'Fødselsnummer',
  ireland_ppsn: 'PPSN',
  uk_nhs: 'NHS number',
  portugal_nif: 'NIF',
}

const personal = { enabledDetectors: [...PERSONAL_DATA] }

describe('agrees with python-stdnum', () => {
  for (const [id, { valid, invalid }] of Object.entries(vectors.kinds)) {
    it(`${id}: ${valid.length} accepted, ${invalid.length} rejected`, () => {
      const ok = VALIDATORS[id]!
      expect(valid.length).toBeGreaterThanOrEqual(50)
      expect(valid.filter((n) => !ok(n)), 'rejected here, accepted by stdnum').toEqual([])
      expect(invalid.filter((n) => ok(n)), 'accepted here, rejected by stdnum').toEqual([])
    })
  }
})

describe('found in a sentence, next to the word that names it', () => {
  for (const [id, { valid, invalid }] of Object.entries(vectors.kinds)) {
    it(id, () => {
      for (const n of valid.slice(0, 20)) {
        const text = `Bitte prüfen: ${NAMED[id]} ${n}, danke.`
        const found = detect(text, personal).filter((f) => f.type === id)
        expect(found.map((f) => f.match), text).toEqual([n])
      }
      for (const n of invalid.slice(0, 20)) {
        expect(detect(`${NAMED[id]} ${n}`, personal).filter((f) => f.type === id), n).toEqual([])
      }
    })
  }

  it('and not without it, except the Belgian number in its printed form and a HETU', () => {
    for (const [id, { valid }] of Object.entries(vectors.kinds)) {
      const n = valid[0]!
      const found = detect(`Order ${n} shipped.`, personal).filter((f) => f.type === id)
      expect(found.length, `${id} ${n}`).toBe(id === 'finland_hetu' ? 1 : 0)
    }
    expect(detect('Ref. 85.07.30-033.28', personal).map((f) => f.type)).toContain('belgium_rrn')
  })

  it('is off unless personal data is on', () => {
    expect(detect('PESEL 44051401359, BSN 123456782, HETU 131052-308T', {}).map((f) => f.type)).toEqual([])
  })
})

describe('the checks themselves', () => {
  it('dates that exist', () => {
    expect(dateExists(2024, 2, 29)).toBe(true)
    expect(dateExists(2023, 2, 29)).toBe(false)
    expect(dateExists(1900, 2, 29)).toBe(false)
    expect(dateExists(2000, 2, 29)).toBe(true)
    expect(dateExists(2024, 4, 31)).toBe(false)
    expect(dateExists(2024, 13, 1)).toBe(false)
    expect(dateExists(2024, 1, 0)).toBe(false)
  })

  it('a Belgian bis number (month raised by 20 or 40) and one born from 2000', () => {
    expect(belgiumRrnValid('85073003328')).toBe(true)
    expect(belgiumRrnValid('17073003384')).toBe(true) // born 2017: a 2 in front for the check
    expect(belgiumRrnValid('85273003371')).toBe(true) // bis, month + 20 (python-stdnum's be.bis agrees)
    expect(belgiumRrnValid('85533003392')).toBe(false) // month 53
  })

  it('a German document number: with its check digit, or the nine printed on the card', () => {
    expect(germanDocumentValid('T22000129', '3')).toBe(true)
    expect(germanDocumentValid('T22000129', '')).toBe(true)
    expect(germanDocumentValid('C01X00T47', '8')).toBe(true)
    expect(germanDocumentValid('T22000129', '4')).toBe(false)
    expect(germanDocumentValid('TXXXXXXXX', '')).toBe(false) // a word in capitals, no digit
    expect(germanDocumentValid('B22000129', '')).toBe(false) // B is not used
  })

  it('a Swedish coordination number (day + 60), and the 12-digit form', () => {
    expect(swedenPersonnummerValid('701063', '2391')).toBe(true)
    expect(swedenPersonnummerValid('19811228', '9874')).toBe(true)
    expect(swedenPersonnummerValid('811228', '9875')).toBe(false)
    expect(swedenPersonnummerValid('991301', '1236')).toBe(false) // the check holds, month 13 does not
    expect(swedenPersonnummerValid('960229', '1230')).toBe(swedenPersonnummerValid('19960229', '1230'))
  })

  it('an Irish PPSN with the second letter of 2013 counts it in the check; the old W does not', () => {
    expect(ppsnValid('1234567', 'T', 'W')).toBe(true)
    expect(ppsnValid('1234567', 'F', 'A')).toBe(true)
    expect(ppsnValid('1234567', 'T', 'A')).toBe(false)
  })

  it('a Norwegian D-number adds 40 to the day, an H-number 40 to the month', () => {
    expect(norwayFnrValid('55108695071')).toBe(true)
    expect(norwayFnrValid('01418510095')).toBe(true)
  })

  it('anything not in the shape of the number is not one', () => {
    expect(belgiumRrnValid('8527300337')).toBe(false)
    expect(peselValid('4405140135x')).toBe(false)
    expect(hetuValid('131052-308')).toBe(false)
    expect(norwayFnrValid('5510869507')).toBe(false)
    expect(nhsValid('94347659')).toBe(false)
  })
})

describe('placeholders', () => {
  it('[ID_NUMBER_n] for an identity number, [TAX_ID_n] for a tax number; the same number written two ways is one', () => {
    const text = 'BSN 123456782 en BSN 1234.56.782; NIF 123 456 789'
    const findings = detect(text, personal)
    const out = new Pseudonymizer().pseudonymize(text, findings).text
    expect(out).toBe('BSN [ID_NUMBER_1] en BSN [ID_NUMBER_1]; NIF [TAX_ID_1]')
  })

  it('every new detector is in the personal-data set', () => {
    for (const id of [...Object.keys(VALIDATORS), 'germany_id_card']) {
      expect(PERSONAL_DATA, id).toContain(id)
      expect(detectorsById.get(id)?.defaultEnabled, id).toBe(false)
    }
  })
})
