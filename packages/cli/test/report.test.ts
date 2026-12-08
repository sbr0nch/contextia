import { describe, it, expect } from 'vitest'
import { ReportBuilder, formatReport, monthRange, validDay, ranked } from '../src/report.js'
import { auditLines, proxyEvents } from '../src/proxy.js'

const who = { version: '2.3.0', host: 'pc', user: 'anna' }
const line = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({
    ts: '2026-12-01T09:00:00.000Z',
    product: 'contextia',
    version: '2.3.0',
    source: 'browser',
    host: 'pc',
    user: 'anna',
    site: 'chatgpt.com',
    detector: 'openai_key',
    action: 'warn',
    count: 1,
    ...over,
  })

const build = (lines: string[], opts = {}): ReturnType<ReportBuilder['result']> => {
  const b = new ReportBuilder(opts)
  for (const l of lines) b.add(l)
  return b.result()
}

describe('report: reading the events file', () => {
  it('reads exactly what --events-file writes', () => {
    const text = auditLines(
      [
        ...proxyEvents([{ type: 'aws_access_key' }, { type: 'aws_access_key' }, { type: 'openai_key' }] as never, 'api.anthropic.com', 'block', '2026-12-02T10:00:00.000Z'),
        { ts: '2026-12-02T11:00:00.000Z', source: 'browser', site: 'claude.ai', detector: 'openai_key', action: 'warn', count: 1 },
      ],
      who,
    )
    const r = build(text.split('\n'))
    expect(r.skipped).toBe(0)
    expect(r.lines).toBe(3)
    expect(r.found).toEqual({ browser: 1, proxy: 3 })
    expect(r.blocked).toEqual({ browser: 0, proxy: 3 })
    expect(r.byDetector).toEqual({ aws_access_key: 2, openai_key: 2 })
    expect(r.bySite).toEqual({ 'api.anthropic.com': 3, 'claude.ai': 1 })
  })

  it('counts a browser secret once: found on warn, then its outcome apart', () => {
    const r = build([line(), line({ action: 'redact' }), line({ detector: 'jwt' }), line({ detector: 'jwt', action: 'block' }), line({ detector: 'pw', action: 'warn' }), line({ detector: 'pw', action: 'leaked' })])
    expect(r.found).toEqual({ browser: 3, proxy: 0 })
    expect(r.redacted).toEqual({ browser: 1, proxy: 0 })
    expect(r.blocked).toEqual({ browser: 1, proxy: 0 })
    expect(r.sent).toEqual({ browser: 1, proxy: 0 })
    expect(r.byDetector).toEqual({ openai_key: 1, jwt: 1, pw: 1 })
  })

  it('counts every proxy line as found, and its warn as sent with the value', () => {
    const p = (action: string, count: number): string => line({ source: 'proxy', action, count })
    const r = build([p('warn', 2), p('redact', 3), p('block', 4)])
    expect(r.found).toEqual({ browser: 0, proxy: 9 })
    expect(r.sent).toEqual({ browser: 0, proxy: 2 })
    expect(r.redacted).toEqual({ browser: 0, proxy: 3 })
    expect(r.blocked).toEqual({ browser: 0, proxy: 4 })
    expect(r.byUser).toEqual({ anna: 9 })
  })

  it('a proxy leaked line is sent; a browser warn is not', () => {
    const r = build([line({ source: 'proxy', action: 'leaked' }), line({ action: 'warn' })])
    expect(r.sent).toEqual({ browser: 0, proxy: 1 })
  })

  it('names an empty user "(unknown)"', () => {
    expect(build([line({ user: '' })]).byUser).toEqual({ '(unknown)': 1 })
  })

  it('keeps the first and the last time it counted', () => {
    const r = build([line({ ts: '2026-12-05T00:00:00.000Z' }), line({ ts: '2026-12-01T00:00:00Z' }), line({ ts: '2026-12-09T23:59:59.999Z' }), line({ ts: '2026-12-03T00:00:00.000Z' })])
    expect(r.first).toBe('2026-12-01T00:00:00Z')
    expect(r.last).toBe('2026-12-09T23:59:59.999Z')
    expect(build([]).first).toBeNull()
    expect(build([]).last).toBeNull()
  })

  it('ignores blank lines and skips anything that is not a Contextia event', () => {
    const bad = [
      'not json',
      '42',
      'null',
      '"text"',
      line({ product: 'other' }),
      line({ product: undefined }),
      line({ ts: '2026-12-01' }),
      line({ ts: 'yesterday 2026-12-01T09:00:00.000Z' }),
      line({ ts: 5 }),
      line({ source: 'cli' }),
      line({ source: 1 }),
      line({ user: 7 }),
      line({ site: '' }),
      line({ site: 3 }),
      line({ detector: '' }),
      line({ detector: null }),
      line({ action: 'allowed' }),
      line({ action: 2 }),
      line({ count: 0 }),
      line({ count: -1 }),
      line({ count: 1.5 }),
      line({ count: '1' }),
      line({ count: 2 ** 60 }),
    ]
    const r = build(['', '   ', ...bad, line()])
    expect(r.skipped).toBe(bad.length)
    expect(r.lines).toBe(1)
    expect(r.found.browser).toBe(1)
  })

  it('counts only the days asked for, both ends included, and says how many fell outside', () => {
    const days = ['2026-11-30T23:59:59.000Z', '2026-12-01T00:00:00.000Z', '2026-12-31T23:59:59.000Z', '2027-01-01T00:00:00.000Z']
    const r = build(days.map((ts) => line({ ts })), { since: '2026-12-01', until: '2026-12-31' })
    expect(r.lines).toBe(2)
    expect(r.outside).toBe(2)
    expect(build(days.map((ts) => line({ ts })), { since: '2026-12-31' }).lines).toBe(2)
    expect(build(days.map((ts) => line({ ts })), { until: '2026-11-30' }).lines).toBe(1)
  })
})

describe('report: dates', () => {
  it('turns a month into its first and last day, leap years included', () => {
    expect(monthRange('2026-12')).toEqual({ since: '2026-12-01', until: '2026-12-31' })
    expect(monthRange('2028-02')).toEqual({ since: '2028-02-01', until: '2028-02-29' })
    expect(monthRange('2026-02')).toEqual({ since: '2026-02-01', until: '2026-02-28' })
    expect(monthRange('2026-04')).toEqual({ since: '2026-04-01', until: '2026-04-30' })
    expect(monthRange('2026-01')).toEqual({ since: '2026-01-01', until: '2026-01-31' })
  })

  it('refuses what is not a month', () => {
    for (const m of ['2026-13', '2026-00', '2026-1', '26-12', '2026-12-01', 'december', ' 2026-12', '2026-12 ']) expect(monthRange(m), m).toBeNull()
  })

  it('accepts only real days', () => {
    expect(validDay('2026-12-08')).toBe(true)
    expect(validDay('2028-02-29')).toBe(true)
    for (const d of ['2026-02-29', '2026-13-01', '2026-12-32', '2026-12-8', '2026-12-08T00:00:00Z', 'x2026-12-08', '2026-12-08x', '']) expect(validDay(d), d).toBe(false)
  })
})

describe('report: what a person reads', () => {
  const sample = (): ReturnType<ReportBuilder['result']> =>
    build([
      line(),
      line({ action: 'redact' }),
      line({ detector: 'pw', site: 'claude.ai' }),
      line({ detector: 'pw', site: 'claude.ai', action: 'leaked' }),
      line({ detector: 'jwt', site: 'claude.ai', ts: '2026-12-03T00:00:00.000Z' }),
      line({ source: 'proxy', user: 'marco', site: 'api.anthropic.com', detector: 'aws_access_key', action: 'block', count: 2, ts: '2026-12-02T10:00:00.000Z' }),
      'noise',
    ])

  it('shows found, blocked, redacted and sent per source, and how many never reached the AI', () => {
    const text = formatReport(sample(), '2026-12', false)
    expect(text).toMatch(/^Contextia report, 2026-12\n2026-12-01 to 2026-12-03 \(UTC\)\n/)
    expect(text).toMatch(/browser\s+proxy\s+total\n/)
    expect(text).toMatch(/\n {2}Found\s+3\s+2\s+5\n/)
    expect(text).toMatch(/\n {4}blocked, not sent\s+0\s+2\s+2\n/)
    expect(text).toMatch(/\n {4}redacted, sent without them\s+1\s+0\s+1\n/)
    expect(text).toMatch(/\n {4}sent with them after a warning\s+1\s+0\s+1\n/)
    expect(text).toContain('\n3 of 5 never reached the AI. In the browser, 1 were removed or allowed by the person, or the tab was closed.\n')
    expect(text).toContain('\nLines not counted: 1 not Contextia events.\n')
  })

  it('lines the columns up', () => {
    const rows = formatReport(sample(), 'x', false).split('\n').filter((l) => /^ {2}(Found| {2}\w)/.test(l))
    expect(rows).toHaveLength(4)
    for (const r of rows) expect(r.length).toBe(rows[0]?.length)
  })

  it('ranks detectors and sites, and names people only when asked', () => {
    const plain = formatReport(sample(), 'x', false)
    expect(plain).toContain('\nBy detector\n  aws_access_key       2\n  jwt                  1\n  openai_key           1\n  pw                   1\n')
    expect(plain).toContain('\nBy site\n  api.anthropic.com       2\n  claude.ai               2\n  chatgpt.com             1\n')
    expect(plain).not.toMatch(/anna|marco|By person/)
    expect(formatReport(sample(), 'x', true)).toContain('\nBy person\n  anna        3\n  marco       2\n')
  })

  it('folds everything past the tenth row into one', () => {
    const many = build(Array.from({ length: 13 }, (_, i) => line({ detector: `d${String(i).padStart(2, '0')}`, count: 20 - i })))
    const text = formatReport(many, 'x', false)
    expect(text).toContain('  d09         11\n  3 more      27\n')
    expect(text).not.toContain('d10')
  })

  it('says so when nothing was caught, and why lines were left out', () => {
    const empty = build([line({ ts: '2025-01-01T00:00:00.000Z' }), 'x'], { since: '2026-01-01' })
    expect(formatReport(empty, '2026-01', false)).toBe('Contextia report, 2026-01\n\nNo catches in this period.\n\nLines not counted: 1 outside the period, 1 not Contextia events.\n')
    expect(formatReport(build([]), 'x', false)).toBe('Contextia report, x\n\nNo catches in this period.\n')
  })

  it('leaves out the browser note when every browser catch has an outcome', () => {
    expect(formatReport(build([line(), line({ action: 'block' })]), 'x', false)).toContain('\n1 of 1 never reached the AI.\n')
  })
})

describe('report: ranking', () => {
  it('largest first, then by name, the same every time', () => {
    expect(ranked({ b: 2, a: 2, c: 5, d: 1 })).toEqual([
      ['c', 5],
      ['a', 2],
      ['b', 2],
      ['d', 1],
    ])
    expect(ranked({ a: 1, b: 1 })).toEqual(ranked({ b: 1, a: 1 }))
    expect(ranked({})).toEqual([])
  })
})
