// The XML parts of a zip archive (a Word, Excel or PowerPoint file) as one text, for the browser
// suites to look into a redacted copy a page received. Stored and deflated entries only.
import { inflateRawSync } from 'node:zlib'

export function zipXml(buf) {
  let end = buf.length - 22
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--
  if (end < 0) return null
  let at = buf.readUInt32LE(end + 16)
  const parts = []
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const name = buf.toString('utf8', at + 46, at + 46 + buf.readUInt16LE(at + 28))
    const local = buf.readUInt32LE(at + 42)
    const data = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const raw = buf.subarray(data, data + buf.readUInt32LE(at + 20))
    if (/\.(xml|rels)$/.test(name)) parts.push((buf.readUInt16LE(at + 10) === 8 ? inflateRawSync(raw) : raw).toString('utf8'))
    at += 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
  }
  return parts.join('\n')
}
