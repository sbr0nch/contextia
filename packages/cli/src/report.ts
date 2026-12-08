// `contextia report`: what the events file says, for a person who does not run a SIEM.
//
// The file holds one JSON line per catch (see auditLines in proxy.ts): time, source, host, user,
// site, detector, action, count. Never a value, so a report never shows one either.
//
// The two sources count differently. The proxy writes one line per request and detector, with
// what it did: block, redact, or warn (sent on, only logged). The browser extension writes a
// `warn` line when a secret appears in the chat box, and a second line if it is then blocked,
// redacted or sent anyway (`leaked`). So "found" is the proxy's lines plus the browser's `warn`
// lines, and the outcomes are counted apart from it; adding the two would count a secret twice.
//
// People are not ranked by default. Counts per person can be read as monitoring of employees, which
// in several countries needs an agreement first; `--per-user` shows them when that is settled.

export interface ReportOptions {
  /** First day included, YYYY-MM-DD (UTC, as the timestamps are). */
  since?: string | undefined
  /** Last day included, YYYY-MM-DD. */
  until?: string | undefined
}

type Tally = Record<string, number>

export interface Report {
  /** First and last timestamp counted, or null when nothing was. */
  first: string | null
  last: string | null
  /** Lines counted, and lines that were not a Contextia event (or fell outside the dates). */
  lines: number
  skipped: number
  outside: number
  found: { browser: number; proxy: number }
  blocked: { browser: number; proxy: number }
  redacted: { browser: number; proxy: number }
  /** Sent with the value: the browser's `leaked` after a warning, the proxy's warn mode. */
  sent: { browser: number; proxy: number }
  byDetector: Tally
  bySite: Tally
  byUser: Tally
}

const ACTIONS = new Set(['warn', 'redact', 'block', 'leaked'])
const SOURCES = new Set(['browser', 'proxy'])
const DAY = /^\d{4}-\d{2}-\d{2}$/
const MONTH = /^\d{4}-\d{2}$/
const TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/

/** `2026-12` → the first and last day of that month, as YYYY-MM-DD. */
export function monthRange(month: string): { since: string; until: string } | null {
  if (!MONTH.test(month)) return null
  const [y, m] = month.split('-').map(Number) as [number, number]
  if (m < 1 || m > 12) return null
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { since: `${month}-01`, until: `${month}-${String(last).padStart(2, '0')}` }
}

/** A real calendar day in YYYY-MM-DD, or false. */
export function validDay(day: string): boolean {
  if (!DAY.test(day)) return false
  const d = new Date(day + 'T00:00:00Z')
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day
}

export class ReportBuilder {
  private readonly r: Report = {
    first: null,
    last: null,
    lines: 0,
    skipped: 0,
    outside: 0,
    found: { browser: 0, proxy: 0 },
    blocked: { browser: 0, proxy: 0 },
    redacted: { browser: 0, proxy: 0 },
    sent: { browser: 0, proxy: 0 },
    byDetector: {},
    bySite: {},
    byUser: {},
  }

  constructor(private readonly opts: ReportOptions = {}) {}

  /** One line of the events file. Blank lines are ignored; anything else not understood is skipped. */
  add(line: string): void {
    if (line.trim() === '') return
    let e: unknown
    try {
      e = JSON.parse(line)
    } catch {
      this.r.skipped++
      return
    }
    if (!isEvent(e)) {
      this.r.skipped++
      return
    }
    const day = e.ts.slice(0, 10)
    if ((this.opts.since !== undefined && day < this.opts.since) || (this.opts.until !== undefined && day > this.opts.until)) {
      this.r.outside++
      return
    }
    const r = this.r
    r.lines++
    if (r.first === null || e.ts < r.first) r.first = e.ts
    if (r.last === null || e.ts > r.last) r.last = e.ts
    const src = e.source
    const isFound = src === 'proxy' || e.action === 'warn'
    if (isFound) {
      r.found[src] += e.count
      bump(r.byDetector, e.detector, e.count)
      bump(r.bySite, e.site, e.count)
      bump(r.byUser, e.user === '' ? '(unknown)' : e.user, e.count)
    }
    if (e.action === 'block') r.blocked[src] += e.count
    else if (e.action === 'redact') r.redacted[src] += e.count
    else if (e.action === 'leaked' || (src === 'proxy' && e.action === 'warn')) r.sent[src] += e.count
  }

  result(): Report {
    return this.r
  }
}

interface Event {
  ts: string
  source: 'browser' | 'proxy'
  user: string
  site: string
  detector: string
  action: string
  count: number
}

function isEvent(e: unknown): e is Event {
  if (typeof e !== 'object' || e === null) return false
  const o = e as Record<string, unknown>
  return (
    o['product'] === 'contextia' &&
    typeof o['ts'] === 'string' &&
    TS.test(o['ts']) &&
    typeof o['source'] === 'string' &&
    SOURCES.has(o['source']) &&
    typeof o['user'] === 'string' &&
    typeof o['site'] === 'string' &&
    o['site'] !== '' &&
    typeof o['detector'] === 'string' &&
    o['detector'] !== '' &&
    typeof o['action'] === 'string' &&
    ACTIONS.has(o['action']) &&
    Number.isSafeInteger(o['count']) &&
    (o['count'] as number) > 0
  )
}

function bump(t: Tally, key: string, n: number): void {
  t[key] = (t[key] ?? 0) + n
}

/** Largest first; ties by name, so the same file always prints the same way. */
export function ranked(t: Tally): Array<[string, number]> {
  return Object.entries(t).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
}

const TOP = 10

function table(title: string, t: Tally): string {
  const rows = ranked(t)
  if (rows.length === 0) return ''
  const shown = rows.slice(0, TOP)
  if (rows.length > TOP) shown.push([`${rows.length - TOP} more`, rows.slice(TOP).reduce((a, [, n]) => a + n, 0)])
  const width = Math.max(...shown.map(([k]) => k.length))
  let s = `\n${title}\n`
  for (const [k, n] of shown) s += `  ${k.padEnd(width)}  ${String(n).padStart(6)}\n`
  return s
}

const sum = (p: { browser: number; proxy: number }): number => p.browser + p.proxy

/** The report as a person reads it. */
export function formatReport(r: Report, period: string, perUser: boolean): string {
  let s = `Contextia report, ${period}\n`
  if (r.lines === 0) {
    s += '\nNo catches in this period.\n'
  } else {
    s += `${r.first?.slice(0, 10)} to ${r.last?.slice(0, 10)} (UTC)\n\n`
    const row = (label: string, p: { browser: number; proxy: number }): string =>
      `  ${label.padEnd(34)} ${String(p.browser).padStart(8)} ${String(p.proxy).padStart(8)} ${String(sum(p)).padStart(8)}\n`
    s += `  ${''.padEnd(34)} ${'browser'.padStart(8)} ${'proxy'.padStart(8)} ${'total'.padStart(8)}\n`
    s += row('Found', r.found)
    s += row('  blocked, not sent', r.blocked)
    s += row('  redacted, sent without them', r.redacted)
    s += row('  sent with them after a warning', r.sent)
    const stopped = sum(r.blocked) + sum(r.redacted)
    s += `\n${stopped} of ${sum(r.found)} never reached the AI.`
    const open = r.found.browser - r.blocked.browser - r.redacted.browser - r.sent.browser
    if (open > 0) s += ` In the browser, ${open} were removed or allowed by the person, or the tab was closed.`
    s += '\n'
    s += table('By detector', r.byDetector)
    s += table('By site', r.bySite)
    if (perUser) s += table('By person', r.byUser)
  }
  const notes: string[] = []
  if (r.outside > 0) notes.push(`${r.outside} outside the period`)
  if (r.skipped > 0) notes.push(`${r.skipped} not Contextia events`)
  if (notes.length) s += `\nLines not counted: ${notes.join(', ')}.\n`
  return s
}
