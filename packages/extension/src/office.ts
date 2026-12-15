// Word, Excel and PowerPoint files (.docx, .xlsx, .pptx and their kin) and OpenDocument files
// (.odt, .ods, .odp) are zip archives of XML. Their text is read from the XML, checked like any
// other text, and the redacted copy is the same archive with the values replaced in its XML:
// every other byte of every other part (images, styles, fonts) is copied as it was.
//
// Read: the paragraphs of the document, its headers and footers, footnotes, comments and their
// authors, tracked deletions, field codes, text boxes, slide notes, shared strings and inline
// strings of a workbook, chart labels, the title, author and other properties, and the targets of
// links (a mailto: address, a URL with a token in it). Not read: numbers stored as numbers in a
// workbook, text inside images, and files embedded in the document.
//
// A value can be split over several runs of text (Word splits a word where its spelling check or
// formatting changed): the runs of a paragraph are read as one text, and a replaced value spans
// them; the placeholder goes in the first run, the rest of the value is taken out of the others.
// After that, every other place in the archive's XML that holds one of the replaced values as it
// was written (a copy of the text in a content control's data, a cached chart label) gets the
// same placeholder. The picture of the first page some programs save with the file (PowerPoint
// always, LibreOffice always, Word when asked to) would still show the values: in a copy with
// anything replaced, it is a blank picture.
//
// Pure: no DOM. Uses DecompressionStream and CompressionStream, which browsers and Node.js have.

import { decodeText, encodeText, type Encoding } from './file-kind.js'

export { isOfficeFile } from './file-kind.js'

/** At most this much XML is unpacked from one file, so a small archive cannot unpack to gigabytes. */
export const XML_CAP = 64 * 1024 * 1024

/** Why an archive could not be read: it is too large unpacked, or it is not one this code reads. */
export class OfficeError extends Error {
  constructor(readonly reason: 'too-large' | 'unreadable', message: string) {
    super(message)
  }
}

// ---------------------------------------------------------------------------------------------
// zip

interface Entry {
  name: string
  madeBy: number
  flags: number
  method: number
  time: number
  date: number
  crc: number
  compressed: number
  size: number
  internal: number
  external: number
  /** Where the compressed bytes start. */
  data: number
}

const u16 = (b: Uint8Array, i: number): number => b[i]! | (b[i + 1]! << 8)
const u32 = (b: Uint8Array, i: number): number => (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0

function entries(zip: Uint8Array): Entry[] {
  // The end of central directory record: 22 bytes, then a comment of up to 65,535.
  let end = -1
  for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 65_535); i--) {
    if (u32(zip, i) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new OfficeError('unreadable', 'not a zip archive')
  const count = u16(zip, end + 10)
  let at = u32(zip, end + 16)
  if (count === 0xffff || at === 0xffffffff) throw new OfficeError('unreadable', 'zip64 archives are not read')
  const out: Entry[] = []
  for (let n = 0; n < count; n++) {
    if (at + 46 > zip.length || u32(zip, at) !== 0x02014b50) throw new OfficeError('unreadable', 'broken central directory')
    const nameLength = u16(zip, at + 28)
    const extra = u16(zip, at + 30)
    const comment = u16(zip, at + 32)
    const local = u32(zip, at + 42)
    const flags = u16(zip, at + 8)
    const compressed = u32(zip, at + 20)
    const size = u32(zip, at + 24)
    if (flags & 1) throw new OfficeError('unreadable', 'encrypted entry')
    if (compressed === 0xffffffff || size === 0xffffffff || local === 0xffffffff) throw new OfficeError('unreadable', 'zip64 entry')
    if (local + 30 > zip.length || u32(zip, local) !== 0x04034b50) throw new OfficeError('unreadable', 'broken local header')
    const data = local + 30 + u16(zip, local + 26) + u16(zip, local + 28)
    if (data + compressed > zip.length) throw new OfficeError('unreadable', 'entry past the end')
    out.push({
      name: new TextDecoder().decode(zip.subarray(at + 46, at + 46 + nameLength)),
      madeBy: u16(zip, at + 4),
      flags,
      method: u16(zip, at + 10),
      time: u16(zip, at + 12),
      date: u16(zip, at + 14),
      crc: u32(zip, at + 16),
      compressed,
      size,
      internal: u16(zip, at + 36),
      external: u32(zip, at + 38),
      data,
    })
    at += 46 + nameLength + extra + comment
  }
  return out
}

async function through(bytes: Uint8Array, stream: TransformStream<Uint8Array, Uint8Array>): Promise<Uint8Array> {
  const out = await new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream)).arrayBuffer()
  return new Uint8Array(out)
}

/** An entry's bytes, unpacked. Stops at `limit` bytes, whatever size the archive says the entry has. */
async function unpack(zip: Uint8Array, e: Entry, limit: number): Promise<Uint8Array> {
  const raw = zip.subarray(e.data, e.data + e.compressed)
  if (e.method === 0) {
    if (raw.length > limit) throw new OfficeError('too-large', 'too much XML')
    return raw
  }
  if (e.method !== 8) throw new OfficeError('unreadable', `compression method ${e.method}`)
  const inflate = new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>
  const reader = new Blob([raw as BlobPart]).stream().pipeThrough(inflate).getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    length += value.length
    if (length > limit) {
      await reader.cancel().catch(() => {})
      throw new OfficeError('too-large', 'too much XML')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(length)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

let crcTable: Uint32Array | undefined
function crc32(bytes: Uint8Array): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** The archive again, in the same order, with the entries in `changed` replaced and every other entry's compressed bytes copied. */
async function repack(zip: Uint8Array, list: readonly Entry[], changed: ReadonlyMap<string, Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  for (const e of list) {
    const name = new TextEncoder().encode(e.name)
    const plain = changed.get(e.name)
    let method = e.method
    let crc = e.crc
    let size = e.size
    let body = zip.subarray(e.data, e.data + e.compressed)
    if (plain) {
      // an entry stored without compression (an OpenDocument `mimetype`) stays stored
      method = e.method === 0 ? 0 : 8
      body = method === 8 ? await through(plain, new CompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>) : plain
      crc = crc32(plain)
      size = plain.length
    }
    const flags = e.flags & 0x0800 // keep "the name is UTF-8"; no data descriptor
    const local = new Uint8Array(30 + name.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, flags, true)
    lv.setUint16(8, method, true)
    lv.setUint16(10, e.time, true)
    lv.setUint16(12, e.date, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, body.length, true)
    lv.setUint32(22, size, true)
    lv.setUint16(26, name.length, true)
    local.set(name, 30)
    const head = new Uint8Array(46 + name.length)
    const cv = new DataView(head.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, e.madeBy, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, flags, true)
    cv.setUint16(10, method, true)
    cv.setUint16(12, e.time, true)
    cv.setUint16(14, e.date, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, body.length, true)
    cv.setUint32(24, size, true)
    cv.setUint16(28, name.length, true)
    cv.setUint16(36, e.internal, true)
    cv.setUint32(38, e.external, true)
    cv.setUint32(42, offset, true)
    head.set(name, 46)
    parts.push(local, body)
    central.push(head)
    offset += local.length + body.length
  }
  const centralSize = central.reduce((s, c) => s + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, list.length, true)
  ev.setUint16(10, list.length, true)
  ev.setUint32(12, centralSize, true)
  ev.setUint32(16, offset, true)
  const out = new Uint8Array(offset + centralSize + 22)
  let at = 0
  for (const p of [...parts, ...central, end]) {
    out.set(p, at)
    at += p.length
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// XML

/** One run of character data, or one attribute value, that is part of the document's text. */
interface Segment {
  part: string
  /** Where it is in the part's XML: the raw characters, entities not decoded. */
  rawStart: number
  rawEnd: number
  /** Where it is in the document's text. */
  at: number
  /** The characters, entities decoded. */
  text: string
  attr: boolean
  /** For text in an element whose leading and trailing spaces need xml:space="preserve": where its start tag's `>` is, when the tag does not have it. */
  preserveAt?: number
}

// Elements whose character data is text, in Office Open XML parts: runs of text (Word's w:t,
// deleted text and field codes, DrawingML's a:t, a workbook's t), comments, chart values, and the
// document's properties.
const TEXT_ELEMENTS = new Set([
  'w:t', 'w:delText', 'w:instrText', 'a:t', 't', 'p:text', 'c:v', 'author', 'text',
  'dc:creator', 'dc:title', 'dc:subject', 'dc:description', 'cp:lastModifiedBy', 'cp:keywords', 'cp:category',
  'Company', 'Manager', 'vt:lpwstr', 'vt:lpstr', 'meta:initial-creator',
])
// Elements that end a line of the text: paragraphs, a workbook's strings, a property, a comment.
const BLOCK_ELEMENTS = new Set([
  'w:p', 'a:p', 'si', 'is', 'text:p', 'text:h', 'p:text', 'c:v', 'author', 'text',
  'dc:creator', 'dc:title', 'dc:subject', 'dc:description', 'cp:lastModifiedBy', 'cp:keywords', 'cp:category',
  'Company', 'Manager', 'vt:lpwstr', 'vt:lpstr', 'meta:initial-creator', 'v', 'dc:date', 'meta:creator-initials',
])
// Where leading and trailing spaces are kept only with xml:space="preserve".
const PRESERVE = new Set(['w:t', 'w:delText', 'w:instrText', 't'])
// Attributes that hold text: the author of a change or a comment, a person's name, a field's
// instruction, a link. A relationship's Target only when it points outside the file.
const TEXT_ATTRIBUTES = new Set(['w:author', 'w:instr', 'w15:author', 'w15:userId', 'displayName', 'xlink:href'])

const ENTITY = /&(?:#x([0-9a-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos));/g
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function unescapeXml(raw: string): string {
  if (!raw.includes('&')) return raw
  return raw.replace(ENTITY, (m, hex: string | undefined, dec: string | undefined, name: string | undefined) => {
    if (name) return NAMED[name]!
    const code = hex ? parseInt(hex, 16) : Number(dec)
    return code <= 0x10ffff ? String.fromCodePoint(code) : m
  })
}
const escapeText = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
// in an attribute, a tab or a line break written as it is would be read back as a space
const escapeAttr = (s: string): string =>
  escapeText(s).replace(/"/g, '&quot;').replace(/'/g, '&apos;').replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;')

interface Tag {
  name: string
  close: boolean
  selfClose: boolean
  /** Index of the `<` and of the `>`. */
  start: number
  end: number
  attrs: { name: string; value: string; rawStart: number; rawEnd: number }[]
}

const ATTR = /([^\s=/>]+)\s*=\s*("([^"]*)"|'([^']*)')/g

/** Calls `onText` for each run of character data and `onTag` for each tag, in order. Comments, CDATA, processing instructions and declarations are skipped. */
function walk(xml: string, onTag: (t: Tag) => void, onText: (start: number, end: number) => void): void {
  let i = 0
  while (i < xml.length) {
    const lt = xml.indexOf('<', i)
    if (lt < 0) {
      onText(i, xml.length)
      return
    }
    if (lt > i) onText(i, lt)
    if (xml.startsWith('<!--', lt)) {
      const e = xml.indexOf('-->', lt + 4)
      i = e < 0 ? xml.length : e + 3
      continue
    }
    if (xml.startsWith('<![CDATA[', lt)) {
      const e = xml.indexOf(']]>', lt + 9)
      i = e < 0 ? xml.length : e + 3
      continue
    }
    if (xml[lt + 1] === '?' || xml[lt + 1] === '!') {
      const e = xml.indexOf('>', lt + 2)
      i = e < 0 ? xml.length : e + 1
      continue
    }
    // the end of the tag: the first > outside quotes
    let j = lt + 1
    let quote = ''
    for (; j < xml.length; j++) {
      const c = xml[j]
      if (quote) {
        if (c === quote) quote = ''
      } else if (c === '"' || c === "'") quote = c
      else if (c === '>') break
    }
    if (j >= xml.length) return
    const close = xml[lt + 1] === '/'
    const inner = xml.slice(lt + (close ? 2 : 1), j)
    const selfClose = !close && inner.endsWith('/')
    const name = /^[^\s/>]+/.exec(inner)?.[0] ?? ''
    const attrs: Tag['attrs'] = []
    if (!close) {
      const base = lt + 1
      for (const m of inner.matchAll(ATTR)) {
        const value = m[3] ?? m[4] ?? ''
        const rawStart = base + m.index! + m[0].length - value.length - 1
        attrs.push({ name: m[1]!, value, rawStart, rawEnd: rawStart + value.length })
      }
    }
    onTag({ name, close, selfClose, start: lt, end: j, attrs })
    i = j + 1
  }
}

/** The document's text, as read from one part, added to `out`. */
function readPart(part: string, xml: string, out: { text: string; segments: Segment[] }): void {
  const stack: string[] = []
  let textDepth = 0 // inside an element whose character data is text
  let preserveAt: number | undefined
  let odf = 0 // inside an OpenDocument paragraph or heading
  // A workbook cell holds text in <v> only when it is a formula's text result (t="str"); otherwise
  // <v> is a number or the index of a shared string. A number is never read: a placeholder in its
  // place would break the workbook. The same goes for an OpenDocument cell with a numeric value,
  // whose number is also kept in an attribute, and for the numbers a chart keeps.
  let textCell = false
  let numberCell = false
  const rels = part.endsWith('.rels')
  const isText = (name: string): boolean =>
    name === 'v' ? textCell : name === 'c:v' ? !stack.includes('c:numCache') && !stack.includes('c:numLit') : TEXT_ELEMENTS.has(name)
  const add = (s: Omit<Segment, 'at'>): void => {
    if (s.text.length === 0) return
    out.segments.push({ ...s, at: out.text.length })
    out.text += s.text
  }
  walk(
    xml,
    (tag) => {
      if (tag.close) {
        // pop to the matching element
        const k = stack.lastIndexOf(tag.name)
        if (k >= 0) stack.length = k
        if (isText(tag.name) && textDepth > 0) {
          textDepth--
          preserveAt = undefined
        }
        if ((tag.name === 'text:p' || tag.name === 'text:h') && odf > 0) odf--
        if (BLOCK_ELEMENTS.has(tag.name)) out.text += '\n'
        if (tag.name === 'c') textCell = false
        if (tag.name === 'table:table-cell' || tag.name === 'table:covered-table-cell') numberCell = false
        return
      }
      if (tag.name === 'c') textCell = tag.attrs.some((a) => a.name === 't' && a.value === 'str')
      if (tag.name === 'table:table-cell' || tag.name === 'table:covered-table-cell') {
        const type = tag.attrs.find((a) => a.name === 'office:value-type')?.value
        numberCell = type !== undefined && type !== 'string'
      }
      const parent = stack[stack.length - 1]
      for (const a of tag.attrs) {
        const external = rels && a.name === 'Target' && tag.attrs.some((b) => b.name === 'TargetMode' && b.value === 'External')
        if (TEXT_ATTRIBUTES.has(a.name) || external || (a.name === 'name' && tag.name === 'p:cmAuthor')) {
          add({ part, rawStart: a.rawStart, rawEnd: a.rawEnd, text: unescapeXml(a.value), attr: true })
          out.text += '\n'
        }
      }
      // characters written as elements
      if (parent === 'w:r' && tag.name === 'w:tab') out.text += '\t'
      else if (parent === 'w:r' && (tag.name === 'w:br' || tag.name === 'w:cr')) out.text += '\n'
      else if (tag.name === 'a:br' || tag.name === 'text:line-break') out.text += '\n'
      else if (tag.name === 'text:tab') out.text += '\t'
      else if (tag.name === 'text:s') out.text += ' '.repeat(Math.min(1000, Number(tag.attrs.find((a) => a.name === 'text:c')?.value ?? 1) || 1))
      if (tag.selfClose) {
        if (tag.name === 'c') textCell = false
        if (tag.name === 'table:table-cell' || tag.name === 'table:covered-table-cell') numberCell = false
        return
      }
      if (isText(tag.name)) {
        textDepth++
        preserveAt = PRESERVE.has(tag.name) && !tag.attrs.some((a) => a.name === 'xml:space') ? tag.end : undefined
      }
      stack.push(tag.name)
      if (tag.name === 'text:p' || tag.name === 'text:h') odf++
    },
    (start, end) => {
      if (textDepth === 0 && odf === 0) return
      if (numberCell) return
      add({ part, rawStart: start, rawEnd: end, text: unescapeXml(xml.slice(start, end)), attr: false, ...(textDepth > 0 && preserveAt !== undefined ? { preserveAt } : {}) })
    },
  )
}

// ---------------------------------------------------------------------------------------------
// reading and writing a document

/** An Office file, read: its text, and what is needed to write it back with values replaced. */
export interface OfficeDoc {
  /** The text a person reads in it, paragraph by paragraph, and its properties and links. */
  text: string
  zip: Uint8Array
  list: Entry[]
  xml: Map<string, { xml: string; encoding: Encoding }>
  segments: Segment[]
}

/** Read an Office file. Throws OfficeError when it is not an archive this code reads. */
export async function readOffice(zip: Uint8Array): Promise<OfficeDoc> {
  const list = entries(zip)
  const xml = new Map<string, { xml: string; encoding: Encoding }>()
  const out = { text: '', segments: [] as Segment[] }
  let unpacked = 0
  for (const e of list) {
    if (!/\.(xml|rels)$/i.test(e.name)) continue
    if (unpacked + e.size > XML_CAP) throw new OfficeError('too-large', 'too much XML')
    const bytes = await unpack(zip, e, XML_CAP - unpacked)
    unpacked += bytes.length
    const { text, encoding } = decodeText(bytes)
    xml.set(e.name, { xml: text, encoding })
    readPart(e.name, text, out)
    out.text += '\n'
  }
  if (!xml.size) throw new OfficeError('unreadable', 'no XML in the archive')
  return { text: out.text, zip, list, xml, segments: out.segments }
}

/** One replacement in the document's text: [start, end) becomes `text`. */
export interface Replacement {
  start: number
  end: number
  text: string
}

// One white pixel, for the picture of the first page in a redacted copy.
const BLANK_PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC'
const BLANK_JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD0CiiigD//2Q=='
const fromBase64 = (b64: string): Uint8Array => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

/** Values shorter than this are not looked for again across the archive: a short word could stand in a name or a style. */
const SWEEP_MIN = 6
const NUMBER = /^\s*[-+]?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?\s*$/

/**
 * The file with the replacements made, as bytes. `replacements` are in the document's text
 * (OfficeDoc.text), sorted and not overlapping, as the engine's redaction makes them.
 */
export async function writeOffice(doc: OfficeDoc, replacements: readonly Replacement[]): Promise<Uint8Array> {
  // what each segment becomes
  const edits = new Map<Segment, { from: number; to: number; insert: string }[]>()
  const segs = doc.segments
  let k = 0
  const swept = new Map<string, string>() // value as written → its placeholder
  for (const r of replacements) {
    while (k < segs.length && segs[k]!.at + segs[k]!.text.length <= r.start) k++
    let placed = false
    for (let j = k; j < segs.length && segs[j]!.at < r.end; j++) {
      const s = segs[j]!
      const from = Math.max(r.start, s.at) - s.at
      const to = Math.min(r.end, s.at + s.text.length) - s.at
      if (to <= from) continue
      const list = edits.get(s) ?? []
      list.push({ from, to, insert: placed ? '' : r.text })
      edits.set(s, list)
      placed = true
    }
    const value = doc.text.slice(r.start, r.end)
    if (value.length >= SWEEP_MIN && !/\n/.test(value)) swept.set(value, r.text)
  }

  // the new XML of each part that changes: segment by segment, from the end
  const byPart = new Map<string, { start: number; end: number; insert: string }[]>()
  for (const [s, list] of edits) {
    let text = s.text
    for (const e of [...list].sort((a, b) => b.from - a.from)) text = text.slice(0, e.from) + e.insert + text.slice(e.to)
    const changes = byPart.get(s.part) ?? []
    changes.push({ start: s.rawStart, end: s.rawEnd, insert: s.attr ? escapeAttr(text) : escapeText(text) })
    const preserve = s.preserveAt
    if (preserve !== undefined && /^\s|\s$/.test(text) && !changes.some((c) => c.start === preserve && c.end === preserve)) {
      changes.push({ start: preserve, end: preserve, insert: ' xml:space="preserve"' })
    }
    byPart.set(s.part, changes)
  }
  const xmlOut = new Map<string, string>()
  for (const [part, changes] of byPart) {
    let xml = doc.xml.get(part)!.xml
    // two changes never overlap; an insertion at a start tag's > comes before its text
    for (const c of changes.sort((a, b) => b.start - a.start || b.end - a.end)) xml = xml.slice(0, c.start) + c.insert + xml.slice(c.end)
    xmlOut.set(part, xml)
  }

  // the same values anywhere else in the archive's XML, in character data and attribute values
  if (swept.size) {
    // longest first, and only where the value stands on its own: "Keller" in "Kellerstrasse" is another word
    const values = [...swept.keys()]
      .sort((a, b) => b.length - a.length)
      .map((v) => ({ re: new RegExp(`(?<![\\p{L}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu'), to: swept.get(v)! }))
    for (const [part, { xml: original }] of doc.xml) {
      const xml = xmlOut.get(part) ?? original
      const changes: { start: number; end: number; insert: string }[] = []
      const sweep = (start: number, end: number, attr: boolean): void => {
        const raw = xml.slice(start, end)
        // a number stays a number: a cell's value, a size, a count
        if (NUMBER.test(raw)) return
        let text = unescapeXml(raw)
        let hit = false
        for (const v of values) {
          const next = text.replace(v.re, () => v.to)
          if (next !== text) {
            text = next
            hit = true
          }
        }
        if (hit) changes.push({ start, end, insert: attr ? escapeAttr(text) : escapeText(text) })
      }
      walk(
        xml,
        (tag) => {
          for (const a of tag.attrs) sweep(a.rawStart, a.rawEnd, true)
        },
        (start, end) => sweep(start, end, false),
      )
      if (!changes.length) continue
      let next = xml
      for (const c of changes.sort((a, b) => b.start - a.start)) next = next.slice(0, c.start) + c.insert + next.slice(c.end)
      xmlOut.set(part, next)
    }
  }

  const changed = new Map<string, Uint8Array>()
  for (const [part, xml] of xmlOut) changed.set(part, encodeText(xml, doc.xml.get(part)!.encoding))
  if (changed.size) {
    for (const e of doc.list) {
      const thumb = /^(?:docProps\/thumbnail|Thumbnails\/thumbnail)\.(png|jpe?g)$/i.exec(e.name)
      if (thumb) changed.set(e.name, fromBase64(thumb[1]!.toLowerCase() === 'png' ? BLANK_PNG : BLANK_JPEG))
    }
  }
  return repack(doc.zip, doc.list, changed)
}
