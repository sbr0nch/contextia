import { describe, it, expect } from 'vitest'
import { classifyFile, decodeText, encodeText, isTextFile, sniff, SNIFF_BYTES, type Kind, type Sniffed } from '../src/file-kind.js'

const utf8 = (s: string) => new TextEncoder().encode(s)
const utf16 = (s: string, little: boolean, bom = true) => {
  const out = new Uint8Array((s.length + (bom ? 1 : 0)) * 2)
  const units = (bom ? '\ufeff' : '') + s
  for (let i = 0; i < units.length; i++) {
    const u = units.charCodeAt(i)
    out[2 * i + (little ? 0 : 1)] = u & 0xff
    out[2 * i + (little ? 1 : 0)] = u >> 8
  }
  return out
}
const latin1 = (s: string) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)))

describe('classifyFile', () => {
  it('knows the credential and config files people attach, by name', () => {
    const names = [
      '.env', '.env.local', '.env.production', 'prod.env', 'server.pem', 'tls.key', 'id_rsa', 'id_ed25519',
      'id_ecdsa', 'id_rsa.pub', '.npmrc', '.netrc', '.pgpass', 'prod.tfvars', 'terraform.tfstate', 'kubeconfig',
      'config', 'credentials', 'settings.json', 'compose.yml', 'values.yaml', 'Cargo.toml', 'php.ini', 'setup.cfg',
      'nginx.conf', 'app.properties', 'pom.xml', 'export.csv', 'export.tsv', 'app.log', 'notes.txt', 'README.md',
      'dump.sql', 'deploy.sh', 'setup.ps1', 'Dockerfile', 'Makefile', 'Jenkinsfile', 'session.har', 'api.http',
      '.git-credentials', '.bash_history', '.pypirc', 'main.go', 'app.py', 'index.ts', 'App.tsx', 'Main.java',
      'lib.rs', 'query.graphql', 'notebook.ipynb', 'key.ppk', 'client.ovpn',
    ]
    for (const n of names) expect(classifyFile(n, ''), n).toBe('text')
  })

  it('knows binary files by name, whatever the type says', () => {
    const names = ['photo.png', 'scan.JPG', 'report.pdf', 'old.ppt', 'old.xls', 'old.doc', 'notes.rtf',
      'archive.zip', 'backup.tar.gz', 'app.exe', 'lib.so', 'model.safetensors', 'font.woff2', 'song.mp3',
      'clip.mp4', 'data.sqlite', 'store.p12', 'cert.der', 'Main.class', 'module.wasm', 'image.svg']
    for (const n of names) expect(classifyFile(n, 'text/plain'), n).toBe('binary')
  })

  it('knows Word, Excel, PowerPoint and OpenDocument files, which are read as the text in them', () => {
    for (const n of ['deck.pptx', 'sheet.xlsx', 'letter.docx', 'macro.xlsm', 'notes.odt', 'calc.ods', 'show.odp']) {
      expect(classifyFile(n, 'text/plain'), n).toBe('office')
    }
    expect(classifyFile('download', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')).toBe('office')
  })

  it('asks the name before the type: browsers mislabel text files', () => {
    expect(classifyFile('index.ts', 'video/mp2t')).toBe('text') // TypeScript, as browsers report it
    expect(classifyFile('export.csv', 'application/vnd.ms-excel')).toBe('text') // Windows with Excel
    expect(classifyFile('slides.key', 'application/vnd.apple.keynote')).toBe('text') // the bytes decide (see isTextFile)
  })

  it('falls back to the MIME type for a name it does not know', () => {
    const text = ['text/plain', 'text/x-python', 'application/json', 'application/ld+json', 'application/vnd.api+json',
      'application/xml', 'application/atom+xml', 'application/x-yaml', 'application/x-sh', 'application/x-pem-file',
      'application/sql', 'message/rfc822', 'TEXT/PLAIN; charset=utf-8']
    for (const t of text) expect(classifyFile('blob.unknownext', t), t).toBe('text')
    const binary = ['image/png', 'image/svg+xml', 'audio/mpeg', 'video/mp4', 'font/woff', 'application/pdf',
      'application/zip', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.oasis.opendocument.text', 'application/x-msdownload', 'text/rtf', 'application/msword']
    for (const t of binary) expect(classifyFile('blob.unknownext', t), t).toBe('binary')
  })

  it('leaves the rest to the bytes', () => {
    for (const [n, t] of [['blob', ''], ['data.dat', 'application/octet-stream'], ['x.bak', ''], ['.env', 'x']] as const) {
      expect(classifyFile(n, t), n).toBe(n === '.env' ? 'text' : 'unknown')
    }
  })

  it('reads the last part of a path, in any case', () => {
    expect(classifyFile('C:\\Users\\me\\project\\.ENV', '')).toBe('text')
    expect(classifyFile('/home/me/.ssh/ID_RSA', '')).toBe('text')
    expect(classifyFile('folder/Photo.PNG', '')).toBe('binary')
    expect(classifyFile('.hidden', '')).toBe('unknown') // a leading dot is not an extension
    expect(classifyFile('.png', '')).toBe('unknown')
    expect(classifyFile('png', '')).toBe('unknown') // nor is a whole name
    expect(classifyFile('', '')).toBe('unknown')
  })

  it('reads a MIME type with spaces and parameters, and a structured suffix only at its end', () => {
    expect(classifyFile('blob.unknownext', 'application/json ; charset=utf-8')).toBe('text')
    expect(classifyFile('blob.unknownext', 'application/x+jsonl')).toBe('unknown')
    expect(classifyFile('blob.unknownext', 'x-application/a+json')).toBe('unknown')
  })
})

describe('sniff', () => {
  it('reads UTF-8, including a character cut at the end of the sample', () => {
    expect(sniff(utf8('plain ascii'))).toBe('utf-8')
    expect(sniff(utf8('caf\u00e9 \u20ac \u{1f511}'))).toBe('utf-8')
    const cut = utf8('ab\u20ac').subarray(0, 3) // the euro sign's first byte only
    expect(sniff(cut)).toBe('utf-8')
    expect(sniff(new Uint8Array(0))).toBe('utf-8')
  })

  it('calls anything with a NUL byte binary', () => {
    expect(sniff(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))).toBe('binary')
    expect(sniff(utf8('PK\u0003\u0004\u0000\u0000'))).toBe('binary')
    expect(sniff(utf16('abc', true, false))).toBe('binary') // UTF-16 without a byte order mark
  })

  it('calls bytes that are not UTF-8 and hold no NUL a single-byte encoding', () => {
    expect(sniff(latin1('Jos\u00e9,caf\u00e9'))).toBe('legacy')
    expect(sniff(Uint8Array.from([0xff, 0x41]))).toBe('legacy')
    expect(sniff(Uint8Array.from([0xfe, 0x41]))).toBe('legacy')
    expect(sniff(Uint8Array.from([0x41, 0xfe]))).toBe('legacy') // half a byte order mark is not one
    expect(sniff(Uint8Array.from([0x41, 0xff]))).toBe('legacy')
  })

  it('knows UTF-16 by its byte order mark, and still calls a NUL character binary', () => {
    expect(sniff(utf16('KEY=value\r\n', true))).toBe('utf-16le')
    expect(sniff(utf16('KEY=value\r\n', false))).toBe('utf-16be')
    expect(sniff(utf16('a\u0000b', true))).toBe('binary')
    expect(sniff(utf16('a\u0000b', false))).toBe('binary')
    expect(sniff(Uint8Array.from([0xff, 0xfe]))).toBe('utf-16le')
  })

  it('counts a NUL only as a whole code unit, not as two zero bytes from neighbouring characters', () => {
    expect(sniff(utf16('aĀb', true))).toBe('utf-16le') // 61 00 | 00 01 | 62 00
    expect(sniff(utf16('Āa', false))).toBe('utf-16be') // 01 00 | 00 61
    expect(sniff(Uint8Array.from([0xff, 0xfe, 0x41, 0x00, 0x00]))).toBe('utf-16le') // a half code unit cut at the end
  })
})

describe('isTextFile', () => {
  const cases: [Kind, Sniffed, boolean][] = [
    ['text', 'utf-8', true], ['text', 'utf-16le', true], ['text', 'utf-16be', true], ['text', 'legacy', true], ['text', 'binary', false],
    ['unknown', 'utf-8', true], ['unknown', 'utf-16le', true], ['unknown', 'utf-16be', true], ['unknown', 'legacy', false], ['unknown', 'binary', false],
    ['binary', 'utf-8', false], ['binary', 'utf-16le', false], ['binary', 'legacy', false], ['binary', 'binary', false],
  ]
  it.each(cases)('%s file read as %s: %s', (kind, sniffed, want) => {
    expect(isTextFile(kind, sniffed)).toBe(want)
  })

  it('samples a fixed amount', () => {
    expect(SNIFF_BYTES).toBe(8192)
  })
})

describe('decodeText and encodeText', () => {
  const roundTrip = (bytes: Uint8Array) => {
    const { text, encoding } = decodeText(bytes)
    return { text, encoding, same: Buffer.from(encodeText(text, encoding)).equals(Buffer.from(bytes)) }
  }

  it('reads UTF-8 and writes the same bytes back, byte order mark included', () => {
    const plain = roundTrip(utf8('KEY=caf\u00e9 \u{1f511}\n'))
    expect(plain).toEqual({ text: 'KEY=caf\u00e9 \u{1f511}\n', encoding: 'utf-8', same: true })
    const bom = roundTrip(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('a=1')]))
    expect(bom).toEqual({ text: '\ufeffa=1', encoding: 'utf-8', same: true })
  })

  it('reads UTF-16 with a byte order mark, both ways round', () => {
    expect(roundTrip(utf16('KEY=v\u00e9\r\n', true))).toEqual({ text: '\ufeffKEY=v\u00e9\r\n', encoding: 'utf-16le', same: true })
    expect(roundTrip(utf16('KEY=v\u00e9\r\n', false))).toEqual({ text: '\ufeffKEY=v\u00e9\r\n', encoding: 'utf-16be', same: true })
  })

  it('reads what is not valid UTF-8 as Windows-1252, losing no byte', () => {
    const csv = roundTrip(latin1('Jos\u00e9;caf\u00e9;\u0080\n'))
    expect(csv.encoding).toBe('windows-1252')
    expect(csv.text).toBe('Jos\u00e9;caf\u00e9;\u20ac\n') // 0x80 is the euro sign in Windows-1252
    expect(csv.same).toBe(true)
    // every byte value, including the five Windows-1252 leaves undefined
    expect(roundTrip(Uint8Array.from({ length: 256 }, (_, i) => 255 - i)).same).toBe(true)
  })

  it('reads bytes 0x80 to 0x9F as Windows-1252 has them, whatever the runtime decoder does', () => {
    const row = decodeText(Uint8Array.from([0xff, ...Array.from({ length: 32 }, (_, i) => 0x80 + i)])).text.slice(1)
    expect(row).toBe('\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178')
    const rest = decodeText(Uint8Array.from({ length: 96 }, (_, i) => 0xa0 + i)).text
    expect([...rest].map((c) => c.charCodeAt(0))).toEqual(Array.from({ length: 96 }, (_, i) => 0xa0 + i))
  })

  it('reads a long Windows-1252 file whole, across the decoder\'s chunks', () => {
    const bytes = Uint8Array.from({ length: 20000 }, (_, i) => (i % 97 === 0 ? 0x80 : 0x41 + (i % 26)))
    bytes[8191] = 0xe9
    bytes[8192] = 0x80
    const got = roundTrip(bytes)
    expect(got.encoding).toBe('windows-1252')
    expect(got.text.length).toBe(20000)
    expect(got.text.slice(8191, 8193)).toBe('\u00e9\u20ac')
    expect(got.same).toBe(true)
  })

  it('falls back when a byte order mark promises UTF-16 the bytes do not hold', () => {
    const odd = roundTrip(Uint8Array.from([0xff, 0xfe, 0x41])) // odd length: not UTF-16
    expect(odd.encoding).toBe('windows-1252')
    expect(odd.same).toBe(true)
    const lone = roundTrip(Uint8Array.from([0xff, 0xfe, 0x00, 0xd8, 0x41, 0x00])) // an unpaired surrogate
    expect(lone.encoding).toBe('windows-1252')
    expect(lone.same).toBe(true)
  })

  it('takes UTF-16 only from a whole byte order mark', () => {
    for (const bytes of [[0xff, 0x41], [0x41, 0xfe], [0xfe, 0x41], [0x41, 0xff]]) {
      const got = roundTrip(Uint8Array.from(bytes))
      expect(got.encoding, bytes.join()).toBe('windows-1252')
      expect(got.same).toBe(true)
    }
  })

  it('keeps random bytes intact, whatever they decode as', () => {
    let seed = 7
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % 256
    for (let n = 0; n < 200; n++) {
      const bytes = Uint8Array.from({ length: 1 + (n % 37) }, rnd)
      expect(roundTrip(bytes).same, Buffer.from(bytes).toString('hex')).toBe(true)
    }
  })

  it('writes a placeholder into a Windows-1252 file as UTF-8, the rest as it was', () => {
    const out = encodeText('caf\u00e9 \u27e8redacted:x\u27e9 \u20ac', 'windows-1252')
    const placeholder = Buffer.from('\u27e8redacted:x\u27e9', 'utf8')
    expect(Buffer.from(out)).toEqual(Buffer.concat([Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x20]), placeholder, Buffer.from([0x20, 0x80])]))
    expect(Buffer.from(encodeText('\u{1f511}', 'windows-1252'))).toEqual(Buffer.from('\u{1f511}', 'utf8'))
  })

  it('writes UTF-16 in the byte order it was read in', () => {
    expect([...encodeText('A\u27e8', 'utf-16le')]).toEqual([0x41, 0x00, 0xe8, 0x27])
    expect([...encodeText('A\u27e8', 'utf-16be')]).toEqual([0x00, 0x41, 0x27, 0xe8])
  })
})
