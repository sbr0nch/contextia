import { describe, it, expect, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Finding } from '@sbr0nch/contextia-engine'
import { OfficeError, XML_CAP, isOfficeFile, readOffice, writeOffice, type OfficeDoc } from '../src/office.js'
import { classifyFile } from '../src/file-kind.js'
import { FileGuard, inspect, redactedOfficeCopy, redactedSpans, type FileDialog, type FileGuardDeps } from '../src/file-guard.js'
import { findSecrets } from '../src/scan.js'
import { forgetPlaceholders, replacementsFor, restore } from '../src/replace.js'
import { DEFAULT_SETTINGS, toEngineConfig, withPersonalData, type Mode } from '../src/storage.js'

// Word, Excel, PowerPoint and OpenDocument files: read as the text in their XML, and written
// back with the values replaced. The files in fixtures/office were made with python-docx,
// openpyxl and python-pptx, and converted to OpenDocument by LibreOffice; each was checked to
// open in Word's format readers and in LibreOffice after redaction.

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'office')
const bytes = (name: string): Uint8Array => new Uint8Array(readFileSync(join(dir, name)))
const read = (name: string): Promise<OfficeDoc> => readOffice(bytes(name))

const settings = { ...DEFAULT_SETTINGS, enabledDetectors: withPersonalData(null, true) }
const scan = (t: string): Finding[] => findSecrets(t, toEngineConfig(settings), settings.redactlist).findings

const IBAN = 'CH93 0076 2011 6238 5295 7'
const IBAN2 = 'CH56 0483 5012 3456 7800 9'
const AHV = '756.1234.5678.97'
const DBPW = 'Tr8kW2pQ!x9'
const VALUES = [
  IBAN,
  IBAN2,
  AHV,
  DBPW,
  'anna.keller@keller-treuhand.ch',
  'info@keller-treuhand.ch',
  'marco.rossi@example.ch',
  'sabine.steiner@example.ch',
  'lukas.meier@brunner-logistik.ch',
  'buchhaltung@brunner-logistik.ch',
  '+41 79 123 45 67',
  '+41 44 123 45 67',
  '+41 79 765 43 21',
]
const FIXTURES = ['mandat.docx', 'mandat-libreoffice.docx', 'kunden.xlsx', 'offerte.pptx', 'mandat.odt', 'kunden.ods', 'offerte.odp']

/** Every part of the archive as text, and the pictures of the first page as bytes. */
async function parts(zip: Uint8Array): Promise<{ xml: string; thumbnails: Uint8Array[] }> {
  const doc = await readOffice(zip)
  const xml = [...doc.xml.values()].map((p) => p.xml).join('\n')
  const thumbnails: Uint8Array[] = []
  for (const e of doc.list) {
    if (/thumbnail\.(png|jpe?g)$/i.test(e.name)) thumbnails.push(zip.subarray(e.data, e.data + e.compressed))
  }
  return { xml, thumbnails }
}

// ---------------------------------------------------------------------------------------------
// A small zip writer, for archives made up in a test: entries stored, not compressed.

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(b: Uint8Array): number {
  let c = 0xffffffff
  for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function zipOf(files: Record<string, string | Uint8Array>, flags = 0): Uint8Array {
  const local: number[] = []
  const central: number[] = []
  const push = (to: number[], n: number, size: number) => {
    for (let i = 0; i < size; i++) to.push((n >>> (8 * i)) & 0xff)
  }
  const names = Object.keys(files)
  for (const name of names) {
    const v = files[name]!
    const data = typeof v === 'string' ? new TextEncoder().encode(v) : v
    const n = new TextEncoder().encode(name)
    const offset = local.length
    const crc = crc32(data)
    push(local, 0x04034b50, 4); push(local, 20, 2); push(local, flags, 2); push(local, 0, 2); push(local, 0, 4)
    push(local, crc, 4); push(local, data.length, 4); push(local, data.length, 4); push(local, n.length, 2); push(local, 0, 2)
    local.push(...n, ...data)
    push(central, 0x02014b50, 4); push(central, 20, 2); push(central, 20, 2); push(central, flags, 2); push(central, 0, 2); push(central, 0, 4)
    push(central, crc, 4); push(central, data.length, 4); push(central, data.length, 4); push(central, n.length, 2); push(central, 0, 2); push(central, 0, 2)
    push(central, 0, 2); push(central, 0, 2); push(central, 0, 4); push(central, offset, 4)
    central.push(...n)
  }
  const end: number[] = []
  push(end, 0x06054b50, 4); push(end, 0, 4); push(end, names.length, 2); push(end, names.length, 2)
  push(end, central.length, 4); push(end, local.length, 4); push(end, 0, 2)
  return Uint8Array.from([...local, ...central, ...end])
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const docx = (body: string, more: Record<string, string> = {}): Uint8Array =>
  zipOf({ '[Content_Types].xml': '<Types/>', 'word/document.xml': `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`, ...more })
const word = async (zip: Uint8Array): Promise<string> => (await readOffice(zip)).xml.get('word/document.xml')!.xml

/** Redact `zip` with what the scan finds, the way an attach does. */
async function redacted(zip: Uint8Array, pseudonyms = false): Promise<Uint8Array> {
  const doc = await readOffice(zip)
  const found = scan(doc.text)
  return writeOffice(doc, pseudonyms ? replacementsFor(doc.text, found, true) : redactedSpans(doc.text, found))
}

beforeEach(() => forgetPlaceholders())

// ---------------------------------------------------------------------------------------------

describe('which files are Office files', () => {
  it('by extension, whatever the type says', () => {
    for (const name of ['a.docx', 'B.DOCX', 'a.docm', 'a.dotx', 'a.xlsx', 'a.xlsm', 'a.pptx', 'a.ppsx', 'a.odt', 'a.ods', 'a.odp', 'a.ott']) {
      expect(isOfficeFile(name, ''), name).toBe(true)
      expect(classifyFile(name, 'application/octet-stream'), name).toBe('office')
    }
    for (const name of ['a.doc', 'a.xls', 'a.ppt', 'a.pdf', 'a.zip', 'a.rtf', 'a.csv', 'docx']) expect(isOfficeFile(name, ''), name).toBe(false)
  })

  it('by type, when the name has no extension', () => {
    expect(isOfficeFile('blob', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')).toBe(true)
    expect(isOfficeFile('blob', 'application/vnd.oasis.opendocument.spreadsheet')).toBe(true)
    expect(isOfficeFile('blob', 'application/vnd.ms-excel.sheet.macroEnabled.12')).toBe(true)
    expect(isOfficeFile('blob', 'application/msword')).toBe(false)
    expect(isOfficeFile('blob', 'application/zip')).toBe(false)
  })

  it('a legacy .doc, .xls or .ppt is still a binary file, not read', () => {
    expect(classifyFile('old.doc', 'application/msword')).toBe('binary')
    expect(classifyFile('old.xls', 'application/vnd.ms-excel')).toBe('binary')
  })
})

describe('reading', () => {
  it('reads every fixture, and finds the same values in each', async () => {
    for (const name of FIXTURES) {
      const doc = await read(name)
      const found = scan(doc.text).map((f) => f.match)
      expect(found, name).toContain(IBAN)
      expect(found, name).toContain(AHV)
    }
  })

  it('a Word document: runs joined, the header, a comment, a link and the properties', async () => {
    const doc = await read('mandat.docx')
    // the IBAN is in three runs, one of them bold
    expect(doc.text).toContain(`auf IBAN ${IBAN}. Danke.`)
    expect(doc.text).toContain('Treuhand Keller & Partner · info@keller-treuhand.ch') // header, &amp; decoded
    expect(doc.text).toContain('Bitte mit marco.rossi@example.ch klären') // comment
    expect(doc.text).toContain('mailto:anna.keller@keller-treuhand.ch') // the link's target, in the relationships
    expect(doc.text).toContain('Anna Keller') // author
    expect(doc.text).toContain(`DATABASE_URL=postgres://buchhaltung:${DBPW}@db01.brunner.local:5432/erp`) // in a table
  })

  it('a workbook: shared strings and its comment; a PowerPoint deck: the slide and its notes', async () => {
    const xlsx = await read('kunden.xlsx')
    for (const v of [IBAN, IBAN2, 'sabine.steiner@example.ch', '+41 79 765 43 21', `AHV ${AHV}`, 'lukas.meier@brunner-logistik.ch']) expect(xlsx.text).toContain(v)
    const pptx = await read('offerte.pptx')
    expect(pptx.text).toContain('Kontakt: sabine.steiner@example.ch')
    expect(pptx.text).toContain(`AHV der Kundin: ${AHV}`)
  })

  it('OpenDocument: the paragraphs, spans and a comment', async () => {
    const odt = await read('mandat.odt')
    expect(odt.text).toContain(`auf IBAN ${IBAN}. Danke.`)
    expect(odt.text).toContain('Bitte mit marco.rossi@example.ch klären')
    const ods = await read('kunden.ods')
    expect(ods.text).toContain('Ansprechpartner: lukas.meier@brunner-logistik.ch')
  })

  it('characters written as elements: tabs, breaks and runs of spaces', async () => {
    const doc = await readOffice(docx('<w:p><w:r><w:t>a</w:t><w:tab/><w:t>b</w:t><w:br/><w:t>c</w:t></w:r></w:p>'))
    expect(doc.text).toContain('a\tb\nc')
    const odt = await readOffice(zipOf({ 'content.xml': '<office:document-content><text:p>x<text:s text:c="3"/>y<text:tab/>z<text:line-break/>w</text:p></office:document-content>' }))
    expect(odt.text).toContain('x   y\tz\nw')
  })

  it('entities decoded; comments, CDATA and instructions skipped', async () => {
    const doc = await readOffice(docx('<!-- <w:t>hidden</w:t> --><w:p><w:r><w:t>Tom &amp; Jerry &lt;3 &#x41;&#66;</w:t></w:r></w:p>'))
    expect(doc.text).toContain('Tom & Jerry <3 AB')
    expect(doc.text).not.toContain('hidden')
  })

  it('a number in a workbook cell is not read; a formula\'s text result is', async () => {
    const sheet = '<worksheet><sheetData><row><c r="A1"><v>7561234567897</v></c><c r="B1" t="str"><f>A1</f><v>756.1234.5678.97</v></c><c r="C1" t="s"><v>0</v></c></row></sheetData></worksheet>'
    const doc = await readOffice(zipOf({ 'xl/worksheets/sheet1.xml': sheet }))
    expect(doc.text).not.toContain('7561234567897')
    expect(doc.text).toContain(AHV)
    expect(doc.text).not.toMatch(/^0$/m)
  })

  it('an OpenDocument cell with a number is not read, a cell with text is', async () => {
    const content =
      '<office:document-content><table:table-cell office:value-type="float" office:value="41791234567"><text:p>41791234567</text:p></table:table-cell>' +
      '<table:table-cell office:value-type="string"><text:p>+41 79 765 43 21</text:p></table:table-cell></office:document-content>'
    const doc = await readOffice(zipOf({ 'content.xml': content }))
    expect(doc.text).not.toContain('41791234567')
    expect(doc.text).toContain('+41 79 765 43 21')
  })

  it('the numbers a chart keeps are not read, its labels are', async () => {
    const chart = '<c:chartSpace><c:tx><c:strRef><c:strCache><c:pt><c:v>Kunde sabine.steiner@example.ch</c:v></c:pt></c:strCache></c:strRef></c:tx><c:numCache><c:pt><c:v>41791234567</c:v></c:pt></c:numCache></c:chartSpace>'
    const doc = await readOffice(zipOf({ 'word/charts/chart1.xml': chart }))
    expect(doc.text).toContain('sabine.steiner@example.ch')
    expect(doc.text).not.toContain('41791234567')
  })
})

describe('what cannot be read', () => {
  it('not a zip archive', async () => {
    await expect(readOffice(new TextEncoder().encode('just text, named .docx'))).rejects.toMatchObject({ reason: 'unreadable' })
  })

  it('an encrypted entry', async () => {
    await expect(readOffice(zipOf({ 'word/document.xml': '<w:t>x</w:t>' }, 1))).rejects.toMatchObject({ reason: 'unreadable' })
  })

  it('an archive with no XML', async () => {
    await expect(readOffice(zipOf({ 'image.png': 'x' }))).rejects.toBeInstanceOf(OfficeError)
  })

  it('an archive that says it unpacks to more XML than is read', async () => {
    const zip = zipOf({ 'word/document.xml': '<w:t>x</w:t>' })
    // the central directory's "uncompressed size" of the one entry
    const end = zip.length - 22
    const central = new DataView(zip.buffer).getUint32(end + 16, true)
    new DataView(zip.buffer).setUint32(central + 24, XML_CAP + 1, true)
    await expect(readOffice(zip)).rejects.toMatchObject({ reason: 'too-large' })
  })

  it('a password-protected Word file (an OLE container, not a zip) is unchecked, not clean', async () => {
    const ole = Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, ...new Array(600).fill(0)])
    const f = new File([ole], 'locked.docx')
    expect((await inspect(f, scan)).verdict).toEqual({ kind: 'unchecked', reason: 'unreadable' })
  })
})

describe('the redacted copy', () => {
  it('holds none of the values, in any part, and the scan finds nothing in it', async () => {
    for (const name of FIXTURES) {
      for (const pseudonyms of [false, true]) {
        const out = await redacted(bytes(name), pseudonyms)
        const { xml } = await parts(out)
        for (const v of VALUES) expect(xml.includes(v), `${name}: ${v} (pseudonyms ${pseudonyms})`).toBe(false)
        expect(scan((await readOffice(out)).text), name).toEqual([])
        forgetPlaceholders()
      }
    }
  })

  it('puts each placeholder where its value was', async () => {
    const out = await redacted(bytes('mandat.docx'), true)
    const text = (await readOffice(out)).text
    expect(text).toMatch(/auf IBAN \[IBAN_1\]\. Danke\./)
    expect(text).toMatch(/AHV-Nr\. \[AHV_1\], Kundin seit 2019\./)
    expect(text).toMatch(/DATABASE_URL=\[DB_CONNECTION_STRING_1\]\/erp/)
    expect(text).toMatch(/mailto:\[EMAIL_\d\]/)
    expect(text).toMatch(/Bitte mit \[EMAIL_\d\] klären/)
    // and the placeholders the copy holds come back as the values
    expect(restore('IBAN [IBAN_1]')).toBe(`IBAN ${IBAN}`)
  })

  it('with pseudonyms off, ⟨redacted:type⟩, as in a text file', async () => {
    const text = (await readOffice(await redacted(bytes('kunden.xlsx')))).text
    expect(text).toContain('⟨redacted:iban⟩')
    expect(text).toContain('⟨redacted:email⟩')
  })

  it('a value split over runs: the placeholder in the first run, the others emptied', async () => {
    const zip = docx('<w:p><w:r><w:t xml:space="preserve">IBAN CH93 0076 </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>2011 6238</w:t></w:r><w:r><w:t xml:space="preserve"> 5295 7. Danke.</w:t></w:r></w:p>')
    const xml = await word(await redacted(zip))
    expect(xml).toContain('<w:t xml:space="preserve">IBAN ⟨redacted:iban⟩</w:t>')
    expect(xml).toContain('<w:rPr><w:b/></w:rPr><w:t></w:t>')
    expect(xml).toContain('<w:t xml:space="preserve">. Danke.</w:t>')
  })

  it('adds xml:space="preserve" where the new text starts or ends with a space', async () => {
    const zip = docx(`<w:p><w:r><w:t>${IBAN}</w:t></w:r><w:r><w:t xml:space="preserve"> und weiter</w:t></w:r></w:p><w:p><w:r><w:t>Konto ${IBAN.slice(0, 10)}</w:t></w:r><w:r><w:t>${IBAN.slice(10)} ok</w:t></w:r></w:p>`)
    const xml = await word(await redacted(zip))
    expect(xml).toContain('<w:t>⟨redacted:iban⟩</w:t>')
    expect(xml).toContain('<w:t>Konto ⟨redacted:iban⟩</w:t>')
    expect(xml).toContain('<w:t xml:space="preserve"> ok</w:t>')
  })

  it('escapes what it writes, in text and in attributes', async () => {
    const zip = docx('<w:p><w:r><w:t>Mail a&amp;b anna.keller@keller-treuhand.ch &lt;x&gt;</w:t></w:r></w:p>', {
      'word/_rels/document.xml.rels': '<Relationships><Relationship Id="rId1" Type="hyperlink" Target="mailto:anna.keller@keller-treuhand.ch?subject=a&amp;b" TargetMode="External"/></Relationships>',
    })
    const out = await readOffice(await redacted(zip, true))
    expect(out.xml.get('word/document.xml')!.xml).toContain('<w:t>Mail a&amp;b [EMAIL_1] &lt;x&gt;</w:t>')
    expect(out.xml.get('word/_rels/document.xml.rels')!.xml).toContain('Target="mailto:[EMAIL_1]?subject=a&amp;b"')
  })

  it('replaces the same value wherever else the archive keeps it, as a whole word', async () => {
    const zip = docx(`<w:p><w:r><w:t>${IBAN}</w:t></w:r></w:p>`, {
      'customXml/item1.xml': `<data><konto>${IBAN}</konto><other>X${IBAN}X</other><attr value="${IBAN}"/></data>`,
    })
    const custom = (await readOffice(await redacted(zip))).xml.get('customXml/item1.xml')!.xml
    expect(custom).toContain('<konto>⟨redacted:iban⟩</konto>')
    expect(custom).toContain(`<other>X${IBAN}X</other>`) // part of another word: left as it is
    expect(custom).toContain('<attr value="⟨redacted:iban⟩"/>')
  })

  it('never puts a placeholder where a number is kept', async () => {
    const zip = docx('<w:p><w:r><w:t>Tel 7561234567897</w:t></w:r></w:p>', {
      'xl/worksheets/sheet1.xml': '<worksheet><c r="A1"><v>7561234567897</v></c><c r="A2" s="7561234567897"/></worksheet>',
    })
    const doc = await readOffice(zip)
    const at = doc.text.indexOf('7561234567897')
    const out = await readOffice(await writeOffice(doc, [{ start: at, end: at + 13, text: '[AHV_1]' }]))
    expect(out.xml.get('word/document.xml')!.xml).toContain('<w:t>Tel [AHV_1]</w:t>')
    expect(out.xml.get('xl/worksheets/sheet1.xml')!.xml).toBe('<worksheet><c r="A1"><v>7561234567897</v></c><c r="A2" s="7561234567897"/></worksheet>')
  })

  it('blanks the picture of the first page, which would still show the values', async () => {
    for (const name of ['mandat.docx', 'offerte.pptx', 'mandat.odt', 'offerte.odp']) {
      const before = await parts(bytes(name))
      expect(before.thumbnails.length, name).toBe(1)
      const after = await parts(await redacted(bytes(name)))
      expect(after.thumbnails.length, name).toBe(1)
      expect(after.thumbnails[0]!.length, name).toBeLessThan(700) // one blank pixel
      expect(after.thumbnails[0]!.length, name).toBeLessThan(before.thumbnails[0]!.length)
    }
  })

  it('with nothing to replace, every part is as it was', async () => {
    for (const name of FIXTURES) {
      const doc = await read(name)
      const out = await readOffice(await writeOffice(doc, []))
      expect(out.text, name).toBe(doc.text)
      for (const [part, { xml }] of doc.xml) expect(out.xml.get(part)!.xml, `${name} ${part}`).toBe(xml)
    }
  })

  it('copies the parts it does not change byte for byte, in the same order', async () => {
    const zip = bytes('offerte.pptx')
    const doc = await readOffice(zip)
    const out = await readOffice(await redacted(zip))
    expect(out.list.map((e) => e.name)).toEqual(doc.list.map((e) => e.name))
    const raw = (d: OfficeDoc, name: string) => {
      const e = d.list.find((x) => x.name === name)!
      return d.zip.subarray(e.data, e.data + e.compressed)
    }
    expect(raw(out, 'ppt/theme/theme1.xml')).toEqual(raw(doc, 'ppt/theme/theme1.xml'))
    expect(raw(out, 'ppt/slides/slide1.xml')).not.toEqual(raw(doc, 'ppt/slides/slide1.xml'))
  })

  it('keeps an OpenDocument file\'s mimetype first and stored, as the format requires', async () => {
    const out = await readOffice(await redacted(bytes('mandat.odt')))
    expect(out.list[0]!.name).toBe('mimetype')
    expect(out.list[0]!.method).toBe(0)
    expect(new TextDecoder().decode(out.zip.subarray(out.list[0]!.data, out.list[0]!.data + out.list[0]!.compressed))).toBe('application/vnd.oasis.opendocument.text')
  })

  it('every entry\'s checksum matches its bytes', async () => {
    for (const name of FIXTURES) {
      const out = await readOffice(await redacted(bytes(name)))
      for (const e of out.list) {
        if (!/\.(xml|rels)$/.test(e.name) && e.method !== 0) continue
        const xml = out.xml.get(e.name)
        const plain = xml ? new TextEncoder().encode(xml.xml) : out.zip.subarray(e.data, e.data + e.compressed)
        if (xml && xml.encoding !== 'utf-8') continue
        // a part that began with a byte order mark keeps it
        const bom = Uint8Array.from([0xef, 0xbb, 0xbf, ...plain])
        expect([crc32(plain), crc32(bom)], `${name} ${e.name}`).toContain(e.crc)
      }
    }
  })
})

describe('attaching an Office file', () => {
  const docxFile = (name = 'mandat.docx') => new File([bytes(name) as BlobPart], name, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', lastModified: 1 })

  function guard(mode: Mode, answer: 'redact' | 'original' | 'drop' = 'redact', more: Partial<FileGuardDeps> = {}) {
    const asked: FileDialog[] = []
    const notes: [string, string][] = []
    const blocked: Finding[][] = []
    const deps: FileGuardDeps = {
      mode: () => mode,
      canAllow: () => true,
      scan,
      ask: async (d) => {
        asked.push(d)
        return answer
      },
      notice: (t, tone) => void notes.push([t, tone]),
      progress: () => {},
      ownUi: () => false,
      found: () => {},
      redacted: () => {},
      blocked: (fs) => void blocked.push(fs),
      sentAnyway: () => {},
      ...more,
    }
    return { guard: new FileGuard(deps), asked, notes, blocked }
  }

  it('is read, and what is found is named in the dialog', async () => {
    const r = await inspect(docxFile(), scan)
    expect(r.verdict.kind).toBe('flagged')
    const g = guard('warn')
    await g.guard.check([docxFile()])
    expect(g.asked[0]!.flagged[0]!.name).toBe('mandat.docx')
    expect(g.asked[0]!.flagged[0]!.findings.length).toBeGreaterThanOrEqual(7)
  })

  it('Auto-redact: the copy is a Word file of the same name and type, without the values', async () => {
    const g = guard('auto-redact', 'redact', { replacements: (t, fs) => replacementsFor(t, fs, true) })
    const [copy] = await g.guard.check([docxFile()])
    expect([copy!.name, copy!.type, copy!.lastModified]).toEqual(['mandat.docx', docxFile().type, 1])
    const { xml } = await parts(new Uint8Array(await copy!.arrayBuffer()))
    for (const v of VALUES) expect(xml).not.toContain(v)
    expect(xml).toContain('[IBAN_1]')
    expect(g.notes[0]![0]).toMatch(/^Attached a redacted copy of mandat\.docx: \d+ secrets replaced\.$/)
  })

  it('a clean Office file goes as it is', async () => {
    const zip = docx('<w:p><w:r><w:t>Nothing to see here.</w:t></w:r></w:p>')
    const f = new File([zip as BlobPart], 'clean.docx')
    const g = guard('block')
    expect(await g.guard.check([f])).toEqual([f])
    expect(g.notes).toEqual([])
  })

  it('one that cannot be read is left out in Block mode, and attached with a note in Warn', async () => {
    const broken = () => new File(['PK not really'], 'broken.xlsx')
    const b = guard('block')
    expect(await b.guard.check([broken()])).toEqual([])
    expect(b.notes).toEqual([['Not attached: broken.xlsx could not be read, so it was not checked.', 'alert']])
    const w = guard('warn')
    expect(await w.guard.check([broken()])).toHaveLength(1)
  })

  it('one over the size limit is not read, and the note gives no wrong size', async () => {
    const big = docxFile()
    Object.defineProperty(big, 'size', { value: 60 * 1024 * 1024 })
    big.arrayBuffer = () => Promise.reject(new Error('must not be read'))
    const g = guard('auto-redact')
    await g.guard.check([big])
    expect(g.notes).toEqual([['mandat.docx was not checked for secrets: too large.', 'info']])
    const b = guard('block')
    await b.guard.check([big])
    expect(b.notes).toEqual([['Not attached: mandat.docx is too large to check.', 'alert']])
  })

  it('when the copy cannot be made, the file is left out, never sent as it was', async () => {
    const g = guard('auto-redact', 'redact', {
      replacements: () => {
        throw new Error('no CompressionStream here')
      },
    })
    expect(await g.guard.check([docxFile()])).toEqual([])
    expect(g.notes).toEqual([['Not attached: a redacted copy of mandat.docx could not be made in this browser.', 'alert']])
    expect(g.blocked).toHaveLength(1)
  })

  it('redactedOfficeCopy alone: the default placeholders are ⟨redacted:type⟩', async () => {
    const f = docxFile()
    const r = await inspect(f, scan)
    const fs = r.verdict.kind === 'flagged' ? r.verdict.findings : []
    const copy = await redactedOfficeCopy(f, r.office!, fs)
    const text = (await readOffice(new Uint8Array(await copy.arrayBuffer()))).text
    expect(text).toContain('⟨redacted:iban⟩')
  })
})
