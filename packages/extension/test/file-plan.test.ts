import { describe, it, expect } from 'vitest'
import { detect, type Finding } from '@sbr0nch/contextia-engine'
import {
  ApprovedFiles,
  FILE_CAP,
  HALF,
  WINDOW,
  actionsFor,
  fileSummary,
  formatSize,
  heldPasteNotice,
  notAttachedNotice,
  notHandedOverNotice,
  planFor,
  redactedNotice,
  scanInSlices,
  secretTypes,
  secretsPhrase,
  slices,
  uncheckedNotice,
  type Choice,
  type Verdict,
} from '../src/file-plan.js'
import type { Mode } from '../src/storage.js'

const AWS = 'AKIAIOSFODNN7EXAMPLE'
const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'x',
  type: 'aws_access_key_id',
  label: 'AWS access key ID',
  severity: 'critical',
  start: 0,
  end: 20,
  match: AWS,
  rationale: 'r',
  ...over,
})

describe('slices', () => {
  it('is one slice for text that fits in one', () => {
    expect(slices(0)).toEqual([{ off: 0, lo: 0, hi: Infinity }])
    expect(slices(WINDOW)).toEqual([{ off: 0, lo: 0, hi: Infinity }])
  })

  it('gives every position to exactly one slice, with HALF characters of context around it', () => {
    for (const length of [WINDOW + 1, 3 * WINDOW, 10 * WINDOW + 12345, FILE_CAP]) {
      const all = slices(length)
      expect(all[0]!.lo).toBe(0)
      expect(all[all.length - 1]!.hi).toBe(Infinity)
      for (let i = 1; i < all.length; i++) expect(all[i]!.lo).toBe(all[i - 1]!.hi) // no gap, no overlap
      for (const s of all) {
        if (s.off > 0) expect(s.lo - s.off).toBe(HALF)
        if (s.hi !== Infinity) expect(s.off + WINDOW - s.hi).toBe(HALF)
      }
      expect(all[all.length - 1]!.off + WINDOW).toBeGreaterThanOrEqual(length)
    }
  })

  it('takes its own sizes', () => {
    expect(slices(25, 10, 2)).toEqual([
      { off: 0, lo: 0, hi: 8 },
      { off: 6, lo: 8, hi: 14 },
      { off: 12, lo: 14, hi: 20 },
      { off: 18, lo: 20, hi: Infinity },
    ])
  })
})

describe('scanInSlices', () => {
  const scan = (t: string) => detect(t)
  const noPause = async () => {}

  it('finds what one whole scan finds, once each, wherever the secrets fall', async () => {
    const size = 4096
    const half = 512
    const filler = (n: number) => 'lorem ipsum dolor sit amet '.repeat(Math.ceil(n / 27)).slice(0, n)
    // secrets placed at, just before and just after every slice boundary
    let text = ''
    const at: number[] = []
    for (let i = 0; i < 12; i++) {
      text += filler(size - 2 * half - 13 + (i % 5) * 7) + ' '
      at.push(text.length)
      text += AWS + ' '
    }
    text += filler(100)
    let pauses = 0
    const got = await scanInSlices(text, scan, async () => void pauses++, size, half)
    expect(got.map((f) => f.start)).toEqual(at)
    expect(got.every((f) => text.slice(f.start, f.end) === AWS && f.id === `${f.type}:${f.start}:${f.end}`)).toBe(true)
    expect(got).toEqual(detect(text).map((f) => ({ ...f })))
    expect(pauses).toBe(slices(text.length, size, half).length - 1)
  })

  it('finds a private key block that straddles a slice boundary', async () => {
    const body = 'MIIEowIBAAKCAQEA' + 'q'.repeat(64 * 20)
    const key = `-----BEGIN RSA PRIVATE KEY-----\n${body.match(/.{1,64}/g)!.join('\n')}\n-----END RSA PRIVATE KEY-----`
    const text = 'x '.repeat(1800) + key + '\n' + 'y '.repeat(1800)
    const whole = detect(text)
    expect(whole.length).toBeGreaterThan(0)
    expect(await scanInSlices(text, scan, noPause, 4096, 1024)).toEqual(whole)
  })

  it('gives a secret that starts right on a boundary to one slice', async () => {
    const text = 'x '.repeat(1536) + AWS + ' ' + 'y '.repeat(2000)
    expect(slices(text.length, 4096, 1024)[1]!.lo).toBe(3072)
    const got = await scanInSlices(text, scan, noPause, 4096, 1024)
    expect(got.map((f) => f.start)).toEqual([3072])
  })

  it('refuses slices with no room between their context', () => {
    expect(() => slices(10, 4, 2)).toThrow(new RangeError('a slice must be longer than its context on both sides'))
    expect(slices(10, 5, 2)).toHaveLength(10 - 4)
  })

  it('does not pause for text that fits in one slice', async () => {
    let pauses = 0
    expect(await scanInSlices(`key ${AWS}`, scan, async () => void pauses++)).toHaveLength(1)
    expect(pauses).toBe(0)
  })

  it('sorts by position, longer first, then by type', async () => {
    const fake = () => [finding({ type: 'b', start: 5, end: 9 }), finding({ type: 'a', start: 5, end: 9 }), finding({ start: 5, end: 12 }), finding({ start: 1, end: 3 })]
    const got = await scanInSlices('0123456789abc', fake, noPause)
    expect(got.map((f) => `${f.start}-${f.end}-${f.type}`)).toEqual(['1-3-aws_access_key_id', '5-12-aws_access_key_id', '5-9-a', '5-9-b'])
  })
})

const pass: Verdict = { kind: 'pass' }
const flagged: Verdict = { kind: 'flagged', findings: [finding()] }
const tooLarge: Verdict = { kind: 'unchecked', reason: 'too-large' }
const unreadable: Verdict = { kind: 'unchecked', reason: 'unreadable' }
const MODES: Mode[] = ['warn', 'auto-redact', 'block', 'off']

describe('planFor', () => {
  it('Warn asks, and offers the original unless the policy takes allowing away', () => {
    expect(planFor([pass, flagged], 'warn', true)).toEqual({ ask: true, offerOriginal: true, autoRedact: false, dropUnchecked: false })
    expect(planFor([flagged], 'warn', false)).toEqual({ ask: true, offerOriginal: false, autoRedact: false, dropUnchecked: false })
  })

  it('Block asks, never offers the original, and leaves out what it could not check', () => {
    for (const canAllow of [true, false]) {
      expect(planFor([flagged, tooLarge], 'block', canAllow)).toEqual({ ask: true, offerOriginal: false, autoRedact: false, dropUnchecked: true })
    }
    expect(planFor([tooLarge], 'block', true)).toEqual({ ask: false, offerOriginal: false, autoRedact: false, dropUnchecked: true })
  })

  it('Auto-redact never asks', () => {
    expect(planFor([flagged], 'auto-redact', true)).toEqual({ ask: false, offerOriginal: false, autoRedact: true, dropUnchecked: false })
  })

  it('nothing found: no dialog and no redaction in any mode', () => {
    for (const mode of MODES) {
      for (const vs of [[], [pass], [pass, tooLarge], [unreadable]] as Verdict[][]) {
        const p = planFor(vs, mode, true)
        expect(p.ask || p.autoRedact, `${mode} ${JSON.stringify(vs)}`).toBe(false)
      }
    }
  })

  it('Off does nothing', () => {
    expect(planFor([flagged, tooLarge], 'off', true)).toEqual({ ask: false, offerOriginal: false, autoRedact: false, dropUnchecked: false })
  })
})

describe('actionsFor', () => {
  const batch = [pass, flagged, tooLarge, unreadable, flagged]

  it('follows the choice for flagged files and keeps the clean ones whatever it is', () => {
    expect(actionsFor(batch, 'warn', 'redact')).toEqual(['keep', 'redact', 'keep', 'keep', 'redact'])
    expect(actionsFor(batch, 'warn', 'original')).toEqual(['keep', 'keep', 'keep', 'keep', 'keep'])
    expect(actionsFor(batch, 'warn', 'drop')).toEqual(['keep', 'drop', 'keep', 'keep', 'drop'])
    expect(actionsFor(batch, 'auto-redact', 'redact')).toEqual(['keep', 'redact', 'keep', 'keep', 'redact'])
  })

  it('Block never lets an original with secrets through, nor a file it could not check', () => {
    for (const choice of ['redact', 'original', 'drop'] as Choice[]) {
      const got = actionsFor(batch, 'block', choice)
      expect(got[0]).toBe('keep')
      expect(got.filter((a, i) => batch[i]!.kind !== 'pass').every((a) => a !== 'keep')).toBe(true)
      expect(got[2]).toBe('drop')
      expect(got[3]).toBe('drop')
    }
    expect(actionsFor(batch, 'block', 'redact')).toEqual(['keep', 'redact', 'drop', 'drop', 'redact'])
    expect(actionsFor(batch, 'block', 'original')).toEqual(['keep', 'drop', 'drop', 'drop', 'drop'])
  })

  it('Off keeps everything', () => {
    for (const choice of ['redact', 'original', 'drop'] as Choice[]) {
      expect(actionsFor(batch, 'off', choice)).toEqual(batch.map(() => 'keep'))
    }
  })

  it('one action per file, in order', () => {
    for (const mode of MODES) expect(actionsFor([], mode, 'redact')).toEqual([])
  })
})

describe('what the dialog and the notes say', () => {
  const gh = finding({ type: 'github_token', label: 'GitHub token' })
  it('names the file, the count and the types, never a value', () => {
    expect(fileSummary('.env', [finding()])).toBe('.env contains 1 secret: AWS access key ID')
    const s = fileSummary('.env', [finding(), gh, finding()])
    expect(s).toBe('.env contains 3 secrets: AWS access key ID, GitHub token')
    expect(s).not.toContain(AWS)
  })

  it('lists at most four types', () => {
    const many = ['A', 'B', 'C', 'D', 'E', 'F'].map((l) => finding({ label: l }))
    expect(secretTypes(many)).toEqual(['A', 'B', 'C', 'D', 'E', 'F'])
    expect(secretsPhrase(many)).toBe('contains 6 secrets: A, B, C, D and 2 more')
    expect(secretsPhrase(many.slice(0, 4))).toBe('contains 4 secrets: A, B, C, D')
  })

  it('writes sizes the way people read them', () => {
    expect(formatSize(10)).toBe('1 KB')
    expect(formatSize(1536)).toBe('2 KB')
    expect(formatSize(1024 * 1024 - 1)).toBe('1024 KB')
    expect(formatSize(1024 * 1024)).toBe('1 MB')
    expect(formatSize(FILE_CAP)).toBe('10 MB')
    expect(formatSize(12.44 * 1024 * 1024)).toBe('12.4 MB')
    expect(formatSize(250.6 * 1024 * 1024)).toBe('251 MB')
  })

  it('says what auto-redact did', () => {
    expect(redactedNotice([{ name: '.env', count: 1 }])).toBe('Attached a redacted copy of .env: 1 secret replaced.')
    expect(redactedNotice([{ name: '.env', count: 2 }, { name: 'a.log', count: 3 }])).toBe('Attached redacted copies of 2 files: 5 secrets replaced.')
  })

  it('says what was not checked, and why', () => {
    expect(uncheckedNotice([{ name: 'big.log', reason: 'too-large' }])).toBe('big.log was not checked for secrets: larger than 10 MB.')
    expect(uncheckedNotice([{ name: 'a.log', reason: 'too-large' }, { name: 'b.log', reason: 'too-large' }])).toBe('a.log, b.log were not checked for secrets: larger than 10 MB.')
    expect(uncheckedNotice([{ name: 'gone.txt', reason: 'unreadable' }])).toBe('gone.txt was not checked for secrets: the browser could not read it.')
    expect(uncheckedNotice([{ name: 'a', reason: 'too-large' }, { name: 'b', reason: 'unreadable' }])).toBe('a, b were not checked for secrets: the browser could not read them.')
    expect(notAttachedNotice([{ name: 'big.log', reason: 'too-large' }])).toBe('Not attached: big.log is larger than 10 MB, too large to check.')
    expect(notAttachedNotice([{ name: 'a', reason: 'too-large' }, { name: 'b', reason: 'too-large' }])).toBe('Not attached: a, b are larger than 10 MB, too large to check.')
    expect(notAttachedNotice([{ name: 'gone.txt', reason: 'unreadable' }])).toBe('Not attached: gone.txt could not be read, so it was not checked.')
    expect(notAttachedNotice([{ name: 'a', reason: 'unreadable' }, { name: 'b', reason: 'too-large' }])).toBe('Not attached: a, b could not be read, so they were not checked.')
    expect(notHandedOverNotice(['notes.txt'])).toBe('Not attached: notes.txt could not be handed to the page. Attach it again.')
    expect(notHandedOverNotice(['a', 'b'])).toBe('Not attached: a, b could not be handed to the page. Attach them again.')
  })

  it('Firefox, a held paste: paste again for files cleared as they are, drop or pick for a redacted copy', () => {
    const notes = new File(['meeting at ten\n'], 'notes.txt')
    const env = new File(['KEY=x\n'], '.env')
    const envCopy = new File(['KEY=⟨redacted⟩\n'], '.env')
    expect(heldPasteNotice([notes], [notes])).toEqual({ text: 'Checked notes.txt. Paste again to attach it: Firefox does not let a held paste go on.', tone: 'info' })
    expect(heldPasteNotice([notes, env], [notes, env]).text).toBe('Checked notes.txt, .env. Paste again to attach them: Firefox does not let a held paste go on.')
    expect(heldPasteNotice([notes, envCopy], [notes, env])).toEqual({
      text: 'Not attached: Firefox cannot paste a redacted copy of .env. Drop the file on the page or use its attach button, and the copy goes in its place.',
      tone: 'alert',
    })
    expect(heldPasteNotice([envCopy, envCopy], [env, env]).text).toContain('Drop the files on the page or use its attach button, and the copy goes in their place.')
  })
})

describe('ApprovedFiles', () => {
  const f = { name: '.env', size: 120, lastModified: 1_700_000_000_000 }

  it('remembers a file by name, size and modification time, for a minute', () => {
    const c = new ApprovedFiles()
    c.set(f, { kind: 'original' }, 1000)
    expect(c.get(f, 1000)).toEqual({ kind: 'original' })
    expect(c.get({ ...f }, 60_999)).toEqual({ kind: 'original' })
    expect(c.get(f, 61_000)).toBeUndefined()
    expect(c.size).toBe(0) // an expired entry is dropped when looked up
  })

  it('tells apart files that differ in any of the three', () => {
    const c = new ApprovedFiles()
    c.set(f, { kind: 'original' }, 0)
    expect(c.get({ ...f, name: '.env.local' }, 0)).toBeUndefined()
    expect(c.get({ ...f, size: 121 }, 0)).toBeUndefined()
    expect(c.get({ ...f, lastModified: f.lastModified + 1 }, 0)).toBeUndefined()
    // the separator keeps a name ending in digits from running into the size
    c.set({ name: 'a1', size: 23, lastModified: 4 }, { kind: 'original' }, 0)
    expect(c.get({ name: 'a', size: 123, lastModified: 4 }, 0)).toBeUndefined()
  })

  it('holds the copy that replaces a file', () => {
    const c = new ApprovedFiles(10)
    const copy = new File(['x'], '.env')
    c.set(f, { kind: 'replace', file: copy }, 0)
    expect(c.get(f, 9)).toEqual({ kind: 'replace', file: copy })
    expect(c.get(f, 10)).toBeUndefined()
  })

  it('forgets everything on clear', () => {
    const c = new ApprovedFiles()
    c.set(f, { kind: 'original' }, 0)
    c.set({ ...f, name: 'b' }, { kind: 'original' }, 0)
    expect(c.size).toBe(2)
    c.clear()
    expect(c.get(f, 0)).toBeUndefined()
    expect(c.size).toBe(0)
  })
})
