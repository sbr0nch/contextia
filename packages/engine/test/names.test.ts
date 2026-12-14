import { describe, it, expect } from 'vitest'
import { nameHints, hintEntries, linkNames, nameCategory, compileDictionary, dictionaryFindings, detect, Pseudonymizer, PERSONAL_DATA, detectors } from '../src/index.js'

// Name suggestions: rules for where a word is almost certainly a name. Nothing is replaced until
// the person accepts a suggestion; these tests check what is suggested and what is not.

const terms = (text: string): string[] => nameHints(text).map((h) => h.term)

describe('name suggestions', () => {
  it('finds a name after a title, in four languages', () => {
    expect(terms('Grüezi Herr Rochat\n\nwie besprochen.')).toEqual(['Rochat'])
    expect(terms('Frau Anna Keller beginnt am 1. März.')).toEqual(['Anna Keller'])
    expect(terms('Monsieur Dubois et Mme Favre sont arrivés.')).toEqual(['Dubois', 'Favre'])
    expect(terms('Gentile signora Rossi, la contatto per conto del dott. Bianchi.')).toEqual(['Rossi', 'Bianchi'])
    expect(terms('Dear Mr. O’Brien, Ms D’Amico will call.')).toEqual(['O’Brien', 'D’Amico'])
    expect(terms('Herr Dr. Hans Peter von Arx kommt.')).toEqual(['Hans Peter von Arx'])
    expect(terms('Gentile Sig.ra Bernasconi, grazie.')).toEqual(['Bernasconi'])
    expect(terms('Bitte rufen Sie Herrn Präsident Huber an.')).toEqual(['Huber'])
  })

  it('after Herr or Frau takes one word unless it is clearly the name', () => {
    // German nouns have a capital: "Unterlagen" is not part of the name
    expect(terms('Ich habe Herrn Müller Unterlagen geschickt.')).toEqual(['Müller'])
    expect(terms('Bitte geben Sie Frau Keller Bescheid.')).toEqual(['Keller'])
    // a first name, or a name that ends at a bracket or a comma
    expect(terms('Frau Ursina Caduff (AHV 756) beginnt.')).toEqual(['Ursina Caduff'])
    expect(terms('Herr Rochat, Frau Keller und Herr Jung.')).toEqual(['Rochat', 'Keller', 'Jung'])
  })

  it('finds a name after a greeting only when the line ends after it', () => {
    expect(terms('Liebe Anna,\ndanke dir.')).toEqual(['Anna'])
    expect(terms('Ciao Marco!\ncome va?')).toEqual(['Marco'])
    expect(terms('Dear Sabine,\nthanks.')).toEqual(['Sabine'])
    expect(terms('Hallo Anna wie geht es')).toEqual([])
    expect(terms('Hello World, this is a test.\nDear team,\nHi there!\nDear Hiring Manager,')).toEqual([])
    expect(terms('Hallo zusammen,\nCiao a tutti,\nBonjour à tous,')).toEqual([])
  })

  it('finds the name under the closing of a letter', () => {
    expect(terms('Danke.\n\nFreundliche Grüsse\n\nThomas Meier\nLeiter Buchhaltung')).toEqual(['Thomas Meier'])
    expect(terms('Merci.\nBien cordialement,\nSophie Rochat')).toEqual(['Sophie Rochat'])
    expect(terms('Grazie.\nCordiali saluti\nDott.ssa Giulia Fontana')).toEqual(['Giulia Fontana'])
    expect(terms('Thanks.\nBest regards, Reto')).toEqual(['Reto'])
    // a department, a team, a role: not a person
    expect(terms('Freundliche Grüsse\nAbteilung Buchhaltung')).toEqual([])
    expect(terms('Thanks,\nThe Support Team')).toEqual([])
    expect(terms('Liebe Grüsse\nIhr Kundendienst')).toEqual([])
  })

  it('finds a common first name with the word after it', () => {
    expect(terms('Je suis Marc Dubois, locataire.')).toEqual(['Marc Dubois'])
    expect(terms('sono Luca Bernasconi della ditta')).toEqual(['Luca Bernasconi'])
    expect(terms('this is Sabine Steiner from Zürich')).toEqual(['Sabine Steiner'])
    expect(terms('Anna M. Keller und Jean-Pierre de Montmollin')).toEqual(['Anna M. Keller', 'Jean-Pierre de Montmollin'])
    // first names that are also ordinary words are not in the list
    expect(terms('Claude Code and Will Power read the file. Mark Down.')).toEqual([])
  })

  it('finds a company by its legal form', () => {
    expect(terms('bei der Brunner Logistik AG, CHE-123.456.788')).toEqual(['Brunner Logistik AG'])
    expect(terms('della Farnetti Costruzioni SA (CHE)')).toEqual(['Farnetti Costruzioni SA'])
    expect(terms('Muster & Partner AG, UBS AG, Alpine Tech GmbH, Rossi Srl, Acme Ltd')).toEqual(['Muster & Partner AG', 'UBS AG', 'Alpine Tech GmbH', 'Rossi Srl', 'Acme Ltd'])
    // an article or a noun in front is not part of the name
    expect(terms('Die Rechnung Brunner AG ist offen.')).toEqual(['Brunner AG'])
    // a town in the canton of Aargau, a weight: not companies
    expect(terms('Bahnhofstrasse 1, 5400 Baden AG. Gewicht 5 KG. Die AG zahlt.')).toEqual([])
  })

  it('finds a name its e-mail address spells', () => {
    expect(terms('Bitte melden bei Ursina Caduff-Brunold: ursina.caduff-brunold@example.com')).toEqual(['Ursina Caduff-Brunold'])
    expect(terms('Bitte an caduff@example.com oder info.desk@example.com, Caduff ist informiert')).toEqual([])
  })

  it('finds a name after a label or before an address, as in a forwarded e-mail or a form', () => {
    expect(terms('Von: Anna Keller <anna.keller@example.com>\nAn: Marc Dubois\nBetreff: Rechnung Oktober')).toEqual(['Anna Keller', 'Marc Dubois'])
    expect(terms('Name: Caduff\nVorname: Ursina\nCognome: Bernasconi\nNom: Favre')).toEqual(['Caduff', 'Ursina', 'Bernasconi', 'Favre'])
    expect(terms('"Rochat, Pierre" <p.rochat@example.com> schrieb:')).toEqual(['Rochat', 'Pierre'])
    // the name she was born with is the same person
    const born = nameHints('c/o Ursina Caduff\nAnna Keller-Huber, geb. Huber')
    expect(born.map((h) => [h.term, h.variants])).toEqual([['Ursina Caduff', []], ['Anna Keller-Huber', ['Huber']]])
    // a label without a colon, or a word that is not a name
    expect(terms('An alle: das Meeting ist verschoben.\nDa Lugano a Zurigo.\nKunde: Buchhaltung')).toEqual([])
  })

  it('groups the ways a name is written, and finds every place', () => {
    const [anna, brunner] = nameHints('Sehr geehrte Frau Keller\n\nDie Brunner Logistik AG zahlt; die Brunner Logistik hat bestätigt.\n\nFreundliche Grüsse\nAnna Keller')
    expect(anna).toMatchObject({ term: 'Anna Keller', category: 'PERSON', variants: ['Keller'], reason: 'signature', key: 'anna keller' })
    expect(anna!.spans).toHaveLength(2)
    expect(brunner).toMatchObject({ term: 'Brunner Logistik AG', category: 'COMPANY', variants: ['Brunner Logistik'] })
    expect(brunner!.spans).toHaveLength(2)
    // "Signora Rossi" twice: one suggestion, two places
    expect(nameHints('La signora Rossi ha chiamato. La signora Rossi richiama.')[0]!.spans).toHaveLength(2)
  })

  it('leaves out what is already replaced and what the person said is not a name', () => {
    const text = 'Frau Anna Keller wohnt an der Bahnhofstrasse 12, 8001 Zürich.'
    const covered = detect(text, { enabledDetectors: [...detectors.filter((d) => d.defaultEnabled).map((d) => d.id), ...PERSONAL_DATA] })
    expect(nameHints(text, { covered }).map((h) => h.term)).toEqual(['Anna Keller'])
    const list = dictionaryFindings(text, compileDictionary([{ term: 'Anna Keller', category: 'PERSON', fuzzy: true }]))
    expect(nameHints(text, { covered: list })).toEqual([])
    expect(nameHints(text, { ignore: new Set(['anna keller']) })).toEqual([])
    // "Keller" alone is still suggested where the list's "Anna Keller" does not reach
    const two = 'Grüezi Frau Keller\n\nFreundliche Grüsse\nAnna Keller'
    const left = nameHints(two, { covered: dictionaryFindings(two, compileDictionary([{ term: 'Anna Keller', category: 'PERSON', fuzzy: true }])) })
    expect(left.map((h) => [h.term, h.spans.length])).toEqual([['Anna Keller', 1]])
  })

  it('an accepted name gets one placeholder for all the ways it is written', () => {
    const text = 'Sehr geehrte Frau Keller\n\nFreundliche Grüsse\nAnna Keller'
    const [hint] = nameHints(text)
    const entries = hintEntries(hint!, 'Person you marked')
    expect(entries).toEqual([
      { term: 'Anna Keller', category: 'PERSON', fuzzy: true, label: 'Person you marked' },
      { term: 'Keller', category: 'PERSON', fuzzy: false, entity: 'Anna Keller', label: 'Person you marked' },
    ])
    const findings = dictionaryFindings(text, compileDictionary(entries))
    const out = new Pseudonymizer().pseudonymize(text, findings).text
    expect(out).toBe('Sehr geehrte Frau [PERSON_1]\n\nFreundliche Grüsse\n[PERSON_1]')
  })

  it('links names typed one by one', () => {
    const linked = linkNames([
      { term: 'Anna Keller', category: 'PERSON', fuzzy: true },
      { term: 'Keller', category: 'PERSON', fuzzy: true },
      { term: 'Anna', category: 'PERSON', fuzzy: true },
      { term: 'Brunner', category: 'COMPANY', fuzzy: true },
    ])
    expect(linked.map((e) => e.entity)).toEqual([undefined, 'Anna Keller', 'Anna Keller', undefined])
    // an entry that says what it stands for is kept as it is
    expect(linkNames([{ term: 'AK', category: 'PERSON', fuzzy: false, entity: 'Anna Keller' }])[0]!.entity).toBe('Anna Keller')
    // two people named Keller: which one is meant is not known
    const two = linkNames([
      { term: 'Anna Keller', category: 'PERSON', fuzzy: true },
      { term: 'Thomas Keller', category: 'PERSON', fuzzy: true },
      { term: 'Keller', category: 'PERSON', fuzzy: true },
    ])
    expect(two[2]!.entity).toBeUndefined()
  })

  it('tells a company from a person by the legal form', () => {
    expect(nameCategory('Brunner Logistik AG')).toBe('COMPANY')
    expect(nameCategory('Farnetti Costruzioni S.p.A.')).toBe('COMPANY')
    expect(nameCategory('Studio Galli Sagl')).toBe('COMPANY')
    expect(nameCategory('Anna Keller')).toBe('PERSON')
    expect(nameCategory('AG')).toBe('PERSON')
  })

  it('reads the edges of each rule', () => {
    const cases: Array<[string, string[]]> = [
      // titles: at the end, before a line break, in lower case, with particles and initials
      ['Danke Herr ', []],
      ['Herr \nMüller', []],
      ['Herr müller kommt', []],
      ['Herr von Arx kommt', ['von Arx']],
      ['Frau van der Berg kommt', ['van der Berg']],
      ['Herr van der den Berg', []],
      ['Herr von\nArx', []],
      ['Herr der Gemeinde Huber', []],
      ['Herr A. kommt', []],
      ['Herr A.Keller und Frau B. Huber', ['A.Keller', 'B. Huber']],
      ['Frau Anna M.', ['Anna']],
      ['Frau Ilvy Tschudin (AHV 756)', ['Ilvy Tschudin']],
      ['Frau Ilvy Tschudin kommt', ['Ilvy']],
      ['Frau\u00A0Ilvy\u00A0Tschudin.', ['Ilvy\u00A0Tschudin']],
      ['Gentile Signora Dott.ssa Pozzorini, grazie', ['Pozzorini']],
      // greetings and closings with nothing after them
      ['Hallo \n\nAnna', []],
      ['Best regards\nDr. Ilvy Tschudin', ['Ilvy Tschudin']],
      ['Regards\nDr. \nIlvy', []],
      // first names alone
      ['Danke Anna Maria', ['Anna Maria']],
      ['Anna Maria kommt', ['Anna Maria']],
      // companies
      ['AG und SA', []],
      ['Brunner, AG', []],
      ['Bestellung Brunner AG', ['Brunner AG']],
      ['3M Schweiz AG, Zürich Versicherung AG', ['3M Schweiz AG', 'Zürich Versicherung AG']],
      // e-mail with an initial
      ['a.tschudin@example.com schreibt Ilvy Tschudin', ['Tschudin']],
      ['i.tschudin@example.com schreibt Ilvy Tschudin', ['Ilvy Tschudin']],
      // labels
      ['Von: Frau Tschudin', ['Tschudin']],
      ['Name: \nTschudin', []],
      ['c/o Ilvy Tschudin, Zürich', []],
      [' <x@example.com> mail me <y@example.com>', []],
    ]
    expect(cases.map(([text]) => [text, terms(text)])).toEqual(cases)
  })

  it('stays fast and quiet on text that is not a letter', () => {
    const code = 'const Foo = new Bar(); // TODO Fix\nclass HttpClient extends Base {}\n'.repeat(3000)
    const t0 = performance.now()
    expect(nameHints(code)).toEqual([])
    expect(performance.now() - t0).toBeLessThan(1500)
    expect(nameHints('')).toEqual([])
  })
})
