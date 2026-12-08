import { describe, it, expect } from 'vitest'
import { around, detect, lastAtOrBefore, mergeReadings, touches } from '../src/detect.js'
import type { Finding } from '../src/types.js'
import type { View } from '../src/views.js'

// The pieces that decide where another reading of the text is scanned again and which of its
// findings are kept. views.test.ts checks what they find; this file pins each rule on its own.

const b64 = (s: string) => Buffer.from(s, 'latin1').toString('base64')
const BODY = 'Ab3dE5fG7h'.repeat(5)
const TOKEN = `sk-proj-${BODY}`

const view = (length: number, changes: number[], local: number[] = []): View => ({
  text: 'x'.repeat(length),
  changes,
  local,
  span: (start, end) => [start, end],
})

describe('around: the stretches scanned again', () => {
  it('reads 4096 characters each side of a change, 768 around a space or a quote', () => {
    expect(around(view(20000, [5000]))).toEqual([[904, 9096]])
    expect(around(view(20000, [5000], [5000]))).toEqual([[4232, 5768]])
  })

  it('stops at the ends of the text', () => {
    expect(around(view(1000, [100]))).toEqual([[0, 1000]])
  })

  it('joins stretches that overlap or touch, and keeps apart those that do not', () => {
    expect(around(view(30000, [5000, 13192]))).toEqual([[904, 17288]])
    expect(around(view(30000, [5000, 20000]))).toEqual([[904, 9096], [15904, 24096]])
  })

  it('orders stretches by where they start, also when a narrow one comes first', () => {
    // a quote at 1000 reads [232, 1768]; a removed character at 2000 reads [0, 6096]
    expect(around(view(30000, [1000, 2000, 20000, 21000], [1000, 20000]))).toEqual([
      [0, 6096],
      [16904, 25096],
    ])
  })
})

describe('touches: a change inside a stretch', () => {
  const changes = [10, 20, 30]
  it('is true when a change is inside or on either end', () => {
    expect(touches(changes, 0, 10)).toBe(true)
    expect(touches(changes, 20, 20)).toBe(true)
    expect(touches(changes, 15, 25)).toBe(true)
    expect(touches(changes, 30, 40)).toBe(true)
  })

  it('is false between changes, before the first and after the last', () => {
    expect(touches(changes, 0, 9)).toBe(false)
    expect(touches(changes, 11, 19)).toBe(false)
    expect(touches(changes, 21, 29)).toBe(false)
    expect(touches(changes, 31, 50)).toBe(false)
    expect(touches([], 0, 100)).toBe(false)
  })
})

describe('lastAtOrBefore: the decoded run a match starts in', () => {
  it('picks the run that starts at or before the match', () => {
    const starts = [0, 10, 20]
    expect([0, 5, 10, 15, 20, 99].map((x) => lastAtOrBefore(starts, x))).toEqual([0, 0, 1, 1, 2, 2])
  })
})

describe('findings from another reading, on the original text', () => {
  it('finds a split token far into the text, on its place', () => {
    const lead = 'y '.repeat(3000)
    const text = `${lead}sk- proj-${BODY}`
    expect(detect(text).filter((f) => f.type === 'openai_key').map((f) => [f.start, f.match])).toEqual([
      [lead.length, `sk- proj-${BODY}`],
    ])
  })

  it('checks the allowlist against the finding, not the whole text', () => {
    const text = `note: sk- proj-${BODY}`
    expect(detect(text, { allowlist: { values: [text] } }).map((f) => f.type)).toEqual(['openai_key'])
  })

  it('reads decoded text for critical findings only', () => {
    const blob = b64('write to someone@company.io about the deploy tomorrow')
    expect(detect(blob, { enabledDetectors: ['email'] })).toEqual([])
  })

  it('finds a secret that is the whole decoded run', () => {
    const blob = b64(TOKEN)
    const f = detect(blob).filter((x) => x.type === 'openai_key')
    expect(f.map((x) => x.match)).toEqual([blob])
  })

  it('maps a finding in the second URL-encoded run back to that run', () => {
    const encoded = 'postgres%3A%2F%2Fadmin%3ATr5x9abQ2%40db.acme.internal%3A5432'
    const text = `?next=%2Fhome%2Fdashboard%2Fsettings&redirect=${encoded}&x=1`
    const f = detect(text).filter((x) => x.type === 'db_connection_string')
    expect(f.map((x) => [x.start, x.match])).toEqual([[text.indexOf(encoded), encoded]])
  })
})

describe('mergeReadings: which findings of another reading are kept', () => {
  const f = (type: string, start: number, end: number): Finding => ({
    id: `${type}:${start}:${end}`, type, label: type, severity: 'critical', start, end, match: '', rationale: '',
  })
  const ids = (plain: Finding[], read: Finding[]) => mergeReadings(plain, read).map((x) => x.id).sort()

  it('keeps one that only touches a plain finding of its type', () => {
    expect(ids([f('a', 10, 20)], [f('a', 0, 10)])).toEqual(['a:0:10', 'a:10:20'])
    expect(ids([f('a', 0, 10)], [f('a', 10, 20)])).toEqual(['a:0:10', 'a:10:20'])
    expect(ids([f('a', 20, 30)], [f('a', 0, 10)])).toEqual(['a:0:10', 'a:20:30'])
  })

  it('drops one inside a plain finding, including at either of its ends', () => {
    expect(ids([f('a', 0, 10)], [f('b', 0, 5)])).toEqual(['a:0:10'])
    expect(ids([f('a', 0, 10)], [f('b', 5, 10)])).toEqual(['a:0:10'])
  })

  it('keeps one of another type that starts before a plain finding and ends inside it', () => {
    expect(ids([f('a', 5, 10)], [f('b', 0, 8)])).toEqual(['a:5:10', 'b:0:8'])
  })

  it('replaces a plain finding of its type that it covers up to the same end', () => {
    expect(ids([f('a', 2, 10)], [f('a', 0, 10)])).toEqual(['a:0:10'])
  })

  it('weighs each finding of another reading against those it already kept', () => {
    expect(ids([], [f('a', 0, 20), f('a', 10, 30)])).toEqual(['a:0:20'])
  })

  it('finds a plain finding that runs into the next stretch of the index', () => {
    expect(ids([f('a', 1000, 1100)], [f('b', 1050, 1060)])).toEqual(['a:1000:1100'])
  })
})
