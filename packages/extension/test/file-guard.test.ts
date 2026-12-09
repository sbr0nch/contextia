import { describe, it, expect, vi } from 'vitest'
import type { Finding } from '@sbr0nch/contextia-engine'
import { FileGuard, inspect, redactedCopy, type FileDialog, type FileGuardDeps } from '../src/file-guard.js'
import { FILE_CAP, type Choice } from '../src/file-plan.js'
import { findSecrets } from '../src/scan.js'
import { DEFAULT_SETTINGS, toEngineConfig, type Mode } from '../src/storage.js'

// The pipeline between the page events and the dialog, run on real File objects with the dialog
// and the records replaced by stand-ins. The page events themselves are tested in a browser
// (dom-integration.mjs).

const AWS = 'AKIAIOSFODNN7EXAMPLE'
const GH = 'ghp_' + 'aB3dE6gH9jK2mN5pQ8rS1tV4wX7yZ0cF3hL6'
const DBPW = 'S3cr3t' + 'Passw0rd'
const ENV = ['# deploy settings', `AWS_ACCESS_KEY_ID=${AWS}`, `GITHUB_TOKEN=${GH}`, `DATABASE_URL=postgres://app:${DBPW}@db.internal:5432/app`, 'DEBUG=true', ''].join('\n')
const ENV_REDACTED = ['# deploy settings', 'AWS_ACCESS_KEY_ID=⟨redacted:aws_access_key_id⟩', 'GITHUB_TOKEN=⟨redacted:github_token⟩', 'DATABASE_URL=⟨redacted:db_connection_string⟩/app', 'DEBUG=true', ''].join('\n')
const T = 1_700_000_000_000

const file = (body: BlobPart, name: string, type = '', lastModified = T) => new File([body], name, { type, lastModified })
const env = () => file(ENV, '.env')
const notes = () => file('meeting at ten\n', 'notes.txt', 'text/plain')
const png = () => file(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), 'pic.png', 'image/png')
const text = async (f: File) => f.text()
const scan = (t: string): Finding[] => findSecrets(t, toEngineConfig(DEFAULT_SETTINGS), DEFAULT_SETTINGS.redactlist).findings

/** A file too large to read, without allocating it: only its first bytes are ever read. */
function huge(name: string, head: string): File {
  const f = file(head, name)
  Object.defineProperty(f, 'size', { value: FILE_CAP + 1 })
  return f
}

/** A file whose bytes cannot be read: the browser says so once a picked file changed on disk. */
function unreadable(name: string): File {
  const f = file('x', name)
  f.arrayBuffer = () => Promise.reject(new DOMException('changed', 'NotReadableError'))
  return f
}

interface Harness {
  guard: FileGuard
  asked: FileDialog[]
  notes: [string, 'info' | 'alert'][]
  progress: (string | null)[]
  scans: number
  found: Finding[][]
  redacted: Finding[][]
  blocked: Finding[][]
  sent: Finding[][]
}

function harness(mode: Mode, answer: Choice = 'redact', canAllow = true, onAsk = () => {}): Harness {
  const h = { asked: [], notes: [], progress: [], scans: 0, found: [], redacted: [], blocked: [], sent: [] } as unknown as Harness
  const deps: FileGuardDeps = {
    mode: () => mode,
    canAllow: () => canAllow,
    scan: (t) => {
      h.scans++
      return scan(t)
    },
    ask: async (d) => {
      h.asked.push(d)
      onAsk()
      return answer
    },
    notice: (t, tone) => void h.notes.push([t, tone]),
    progress: (t) => void h.progress.push(t),
    ownUi: () => false,
    found: (fs) => void h.found.push(fs),
    redacted: (fs) => void h.redacted.push(fs),
    blocked: (fs) => void h.blocked.push(fs),
    sentAnyway: (fs) => void h.sent.push(fs),
  }
  h.guard = new FileGuard(deps)
  return h
}

describe('inspect', () => {
  it('lets a binary file through without reading it', async () => {
    const f = png()
    f.arrayBuffer = () => Promise.reject(new Error('must not be read'))
    expect((await inspect(f, scan)).verdict).toEqual({ kind: 'pass' })
  })

  it('reports what it finds in a text file, and keeps the text to redact it', async () => {
    const r = await inspect(env(), scan)
    expect(r.verdict.kind).toBe('flagged')
    const fs = r.verdict.kind === 'flagged' ? r.verdict.findings : []
    expect(fs.map((f) => f.type)).toEqual(['aws_access_key_id', 'github_token', 'db_connection_string'])
    expect(r.text).toBe(ENV)
    expect(r.encoding).toBe('utf-8')
  })

  it('passes a clean text file', async () => {
    expect((await inspect(notes(), scan)).verdict).toEqual({ kind: 'pass' })
  })

  it('sniffs a file of unknown type: text when it reads as UTF-8, binary otherwise', async () => {
    expect((await inspect(file(ENV, 'settings.bak'), scan)).verdict.kind).toBe('flagged')
    expect((await inspect(file(`${AWS}\u0000\u0001`, 'blob.dat'), scan)).verdict).toEqual({ kind: 'pass' })
    expect((await inspect(file(Uint8Array.from([0x4b, 0x3d, 0xe9, 0x20, ...new TextEncoder().encode(AWS)]), 'latin.bak'), scan)).verdict).toEqual({ kind: 'pass' })
  })

  it('reads a file named as text in any encoding, but not one that holds NUL bytes', async () => {
    const latin = Uint8Array.from([0x4b, 0x3d, 0xe9, 0x20, ...new TextEncoder().encode(AWS)])
    const r = await inspect(file(latin, 'export.csv'), scan)
    expect(r.verdict.kind).toBe('flagged')
    expect(r.encoding).toBe('windows-1252')
    expect((await inspect(file(`PK\u0003\u0004\u0000${AWS}`, 'slides.key'), scan)).verdict).toEqual({ kind: 'pass' })
  })

  it('does not read a text file over the cap, only its first bytes', async () => {
    expect((await inspect(huge('big.log', `key ${AWS}\n`), scan)).verdict).toEqual({ kind: 'unchecked', reason: 'too-large' })
    expect((await inspect(huge('big.bin.unknown', '\u0000\u0001'), scan)).verdict).toEqual({ kind: 'pass' })
    expect((await inspect(huge('photo.png', 'x'), scan)).verdict).toEqual({ kind: 'pass' })
  })

  it('reports a file it cannot read as unchecked, never as clean', async () => {
    expect((await inspect(unreadable('.env'), scan)).verdict).toEqual({ kind: 'unchecked', reason: 'unreadable' })
  })

  // In a Firefox content script the buffer a page's File returns belongs to the page, and an
  // array over it refuses subarray and slice. Here that refusal is put back by hand.
  it('works on its own copy of the bytes, as Firefox requires', async () => {
    const theirs = new Set<ArrayBufferLike>()
    const own = (f: File): File => {
      const read = f.arrayBuffer.bind(f)
      f.arrayBuffer = async () => {
        const b = await read()
        theirs.add(b)
        return b
      }
      const slice = f.slice.bind(f)
      f.slice = (...a: Parameters<Blob['slice']>) => own(slice(...a) as File)
      return f
    }
    const refuse = (name: 'subarray' | 'slice') => {
      const real = Uint8Array.prototype[name]
      return vi.spyOn(Uint8Array.prototype, name).mockImplementation(function (this: Uint8Array, ...a: [number?, number?]) {
        if (theirs.has(this.buffer)) throw new Error('Permission denied to access property "constructor"')
        return real.apply(this, a)
      })
    }
    const spies = [refuse('subarray'), refuse('slice')]
    try {
      const r = await inspect(own(env()), scan)
      expect(r.verdict.kind).toBe('flagged')
      expect(r.text).toBe(ENV)
      expect((await inspect(own(huge('big.log', `key ${AWS}\n`)), scan)).verdict).toEqual({ kind: 'unchecked', reason: 'too-large' })
      expect(theirs.size).toBe(2)
    } finally {
      for (const s of spies) s.mockRestore()
    }
  })
})

describe('redactedCopy', () => {
  it('keeps the name, type and date, and changes only the secrets', async () => {
    const f = file(ENV, '.env', 'text/plain', T)
    const r = await inspect(f, scan)
    const fs = r.verdict.kind === 'flagged' ? r.verdict.findings : []
    const copy = redactedCopy(f, r.text!, r.encoding!, fs)
    expect([copy.name, copy.type, copy.lastModified]).toEqual(['.env', 'text/plain', T])
    expect(await copy.text()).toBe(ENV_REDACTED)
  })

  it('writes the copy in the encoding of the original', async () => {
    const body = '﻿KEY=' + AWS + '\r\n'
    const bytes = new Uint8Array(body.length * 2)
    for (let i = 0; i < body.length; i++) {
      bytes[2 * i] = body.charCodeAt(i) & 0xff
      bytes[2 * i + 1] = body.charCodeAt(i) >> 8
    }
    const f = file(bytes, 'env.txt')
    const r = await inspect(f, scan)
    expect(r.encoding).toBe('utf-16le')
    const fs = r.verdict.kind === 'flagged' ? r.verdict.findings : []
    const copy = new Uint8Array(await redactedCopy(f, r.text!, r.encoding!, fs).arrayBuffer())
    expect(new TextDecoder('utf-16le', { ignoreBOM: true }).decode(copy)).toBe('﻿KEY=⟨redacted:aws_access_key_id⟩\r\n')
  })
})

describe('FileGuard.check, one attach', () => {
  it('Warn: asks about the file with secrets only, and attaches the others as they are', async () => {
    const h = harness('warn', 'redact')
    const [a, b, c] = [notes(), env(), png()]
    const out = await h.guard.check([a, b, c])
    expect(h.asked).toHaveLength(1)
    const d = h.asked[0]!
    expect(d.flagged.map((f) => f.name)).toEqual(['.env'])
    expect(d.flagged[0]!.findings).toHaveLength(3)
    expect([d.others, d.offerOriginal, d.block, d.unchecked]).toEqual([2, true, false, []])
    expect(out).toHaveLength(3)
    expect(out[0]).toBe(a)
    expect(out[2]).toBe(c)
    expect(await text(out[1]!)).toBe(ENV_REDACTED)
    expect(out[1]!.name).toBe('.env')
  })

  it('Warn, "Attach anyway": the original goes, and is counted as sent anyway', async () => {
    const h = harness('warn', 'original')
    const f = env()
    expect(await h.guard.check([f])).toEqual([f])
    expect(h.sent.map((x) => x.length)).toEqual([3])
    expect(h.redacted).toEqual([])
    expect(h.blocked).toEqual([])
  })

  it('Warn, "Don\'t attach": the file is left out, the clean ones still go', async () => {
    const h = harness('warn', 'drop')
    const a = notes()
    expect(await h.guard.check([env(), a])).toEqual([a])
    expect(h.blocked.map((x) => x.length)).toEqual([3])
    expect(h.sent).toEqual([])
  })

  it('Warn under a policy that takes allowing away: no "Attach anyway"', async () => {
    const h = harness('warn', 'redact', false)
    await h.guard.check([env()])
    expect(h.asked[0]!.offerOriginal).toBe(false)
  })

  it('Auto-redact: no dialog, a redacted copy, and a note that says so', async () => {
    const h = harness('auto-redact')
    const out = await h.guard.check([env(), notes()])
    expect(h.asked).toEqual([])
    expect(await text(out[0]!)).toBe(ENV_REDACTED)
    expect(await text(out[1]!)).toBe('meeting at ten\n')
    expect(h.notes).toEqual([['Attached a redacted copy of .env: 3 secrets replaced.', 'info']])
    expect(h.redacted.map((x) => x.length)).toEqual([3])
  })

  it('Block: never "Attach anyway", and even an answer of "original" keeps the original out', async () => {
    for (const canAllow of [true, false]) {
      const h = harness('block', 'original', canAllow)
      const a = notes()
      expect(await h.guard.check([env(), a])).toEqual([a])
      expect(h.asked[0]!.offerOriginal).toBe(false)
      expect(h.asked[0]!.block).toBe(true)
      expect(h.sent).toEqual([])
    }
    const h = harness('block', 'redact')
    const out = await h.guard.check([env()])
    expect(await text(out[0]!)).toBe(ENV_REDACTED)
  })

  it('records what was found once, and what became of it', async () => {
    const h = harness('warn', 'redact')
    await h.guard.check([env(), file(`k=${AWS}\n`, 'b.env')])
    expect(h.found).toHaveLength(1)
    expect(h.found[0]!.map((f) => f.type)).toEqual(['aws_access_key_id', 'github_token', 'db_connection_string', 'aws_access_key_id'])
    expect(h.redacted.map((x) => x.length)).toEqual([3, 1])
  })

  it('a batch of clean and binary files: no dialog, no note, nothing recorded', async () => {
    for (const mode of ['warn', 'auto-redact', 'block'] as Mode[]) {
      const h = harness(mode)
      const files = [notes(), png()]
      expect(await h.guard.check(files)).toEqual(files)
      expect([h.asked, h.notes, h.found]).toEqual([[], [], []])
    }
  })

  it('a file over the cap: attached with a quiet note in Warn and Auto-redact, left out in Block', async () => {
    for (const mode of ['warn', 'auto-redact'] as Mode[]) {
      const h = harness(mode)
      const big = huge('big.log', `key ${AWS}`)
      expect(await h.guard.check([big])).toEqual([big])
      expect(h.notes).toEqual([['big.log was not checked for secrets: larger than 10 MB.', 'info']])
    }
    const h = harness('block')
    const a = notes()
    expect(await h.guard.check([huge('big.log', 'x'), a])).toEqual([a])
    expect(h.notes).toEqual([['Not attached: big.log is larger than 10 MB, too large to check.', 'alert']])
  })

  it('a file over the cap next to one with secrets: the dialog names both, with no extra note', async () => {
    const h = harness('block', 'redact')
    const out = await h.guard.check([huge('big.log', 'x'), env()])
    expect(h.asked[0]!.unchecked).toEqual([{ name: 'big.log', reason: 'too-large' }])
    expect(out.map((f) => f.name)).toEqual(['.env'])
    expect(h.notes).toEqual([])
    const w = harness('warn', 'redact')
    const big = huge('big.log', 'x')
    const wout = await w.guard.check([big, env()])
    expect(wout[0]).toBe(big)
    expect(w.notes).toEqual([])
  })

  it('Auto-redact with a file over the cap says both things in one note', async () => {
    const h = harness('auto-redact')
    await h.guard.check([env(), huge('big.log', 'x')])
    expect(h.notes).toEqual([['Attached a redacted copy of .env: 3 secrets replaced. big.log was not checked for secrets: larger than 10 MB.', 'info']])
  })

  it('a file that cannot be read: attached in Warn with a note, left out in Block', async () => {
    const w = harness('warn')
    const f = unreadable('gone.env')
    expect(await w.guard.check([f])).toEqual([f])
    expect(w.notes[0]![0]).toBe('gone.env was not checked for secrets: the browser could not read it.')
    const b = harness('block')
    expect(await b.guard.check([unreadable('gone.env')])).toEqual([])
    expect(b.notes[0]).toEqual(['Not attached: gone.env could not be read, so it was not checked.', 'alert'])
  })

  it('Off (switched while the files were read): everything goes as it is', async () => {
    const h = harness('off')
    const files = [env(), notes()]
    expect(await h.guard.check(files)).toEqual(files)
    expect([h.asked, h.found]).toEqual([[], []])
  })

  it('says it is checking when a check takes long, and clears it when done', async () => {
    const h = harness('warn')
    const slow = file('x', 'slow.txt')
    slow.arrayBuffer = () => new Promise((r) => setTimeout(() => r(new TextEncoder().encode('fine').buffer as ArrayBuffer), 500))
    await h.guard.check([slow])
    expect(h.progress).toEqual(['Checking slow.txt for secrets…', null])
    const q = harness('warn')
    await q.guard.check([notes(), notes()])
    expect(q.progress).toEqual([null])
  })
})

describe('FileGuard.check, the same files again', () => {
  it('a file cleared a moment ago is not read or asked about again', async () => {
    const h = harness('warn', 'original')
    const first = env()
    await h.guard.check([first, notes()])
    const scans = h.scans
    const again = await h.guard.check([env(), notes()]) // new File objects, same name, size and date
    expect(h.scans).toBe(scans)
    expect(h.asked).toHaveLength(1)
    expect(await Promise.all(again.map(text))).toEqual([ENV, 'meeting at ten\n'])
  })

  it('a file redacted a moment ago is replaced by the same copy', async () => {
    const h = harness('warn', 'redact')
    const [copy] = await h.guard.check([env()])
    const [again] = await h.guard.check([env()])
    expect(again).toBe(copy)
    expect(h.asked).toHaveLength(1)
    // and the copy itself, handed back through the page, is not checked again
    const [same] = await h.guard.check([copy!])
    expect(same).toBe(copy)
    expect(h.asked).toHaveLength(1)
  })

  it('a file left out is asked about again', async () => {
    const h = harness('warn', 'drop')
    await h.guard.check([env()])
    await h.guard.check([env()])
    expect(h.asked).toHaveLength(2)
  })

  it('a file left out because it could not be checked is checked again', async () => {
    const h = harness('block')
    await h.guard.check([huge('big.log', 'x')])
    await h.guard.check([huge('big.log', 'x')])
    expect(h.notes.filter(([, tone]) => tone === 'alert')).toHaveLength(2)
  })

  it('a changed file (other size or date) is checked again', async () => {
    const h = harness('warn', 'original')
    await h.guard.check([env()])
    await h.guard.check([file(ENV, '.env', '', T + 1)])
    await h.guard.check([file(ENV + '#\n', '.env')])
    expect(h.asked).toHaveLength(3)
  })

  it('the minute for a second try starts when the person answers, however long the dialog was open', async () => {
    let clock = T
    const now = vi.spyOn(Date, 'now').mockImplementation(() => clock)
    try {
      const h = harness('warn', 'original', true, () => void (clock += 5 * 60_000))
      await h.guard.check([env()])
      clock += 30_000
      await h.guard.check([env()])
      expect(h.asked).toHaveLength(1)
    } finally {
      now.mockRestore()
    }
  })

  it('forget() drops what was cleared, as a change of settings does', async () => {
    const h = harness('warn', 'original')
    await h.guard.check([env()])
    h.guard.forget()
    await h.guard.check([env()])
    expect(h.asked).toHaveLength(2)
  })
})
