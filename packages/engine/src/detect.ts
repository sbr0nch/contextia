import type { Config, Detector, Finding } from './types.js'
import { detectors } from './detectors/index.js'
import { compose, decodedRuns, normalized, rejoined, type View } from './views.js'

function resolveEnabled(config: Config): Set<string> {
  if (config.enabledDetectors) return new Set(config.enabledDetectors)
  return new Set(detectors.filter((d) => d.defaultEnabled).map((d) => d.id))
}

function compileAllowlist(config: Config): (match: string) => boolean {
  const allow = config.allowlist
  const values = new Set(allow?.values ?? [])
  // Allowlist patterns are typed by the user in settings. One bad pattern must
  // not throw on every scan: skip it and keep the rest working. Skipping fails
  // safe, since an allowlist only ever suppresses findings.
  const patterns: RegExp[] = []
  for (const p of allow?.patterns ?? []) {
    try {
      patterns.push(new RegExp(p))
    } catch {
      continue
    }
  }
  return (match: string) => values.has(match) || patterns.some((re) => re.test(match))
}

/**
 * Deterministic order: by start offset ascending, then longer match first,
 * then detector type. Stable so identical inputs always yield identical output.
 * Exported for direct testing of the tie-breakers.
 */
export function sortFindings(findings: Finding[]): Finding[] {
  return findings.sort(
    (a, b) => a.start - b.start || b.end - a.end || a.type.localeCompare(b.type),
  )
}

// Bound the work per call; pasted text beyond this is not scanned. Keeps regex
// cost predictable and is the ReDoS backstop together with linear-time patterns.
// Callers MUST treat a truncated scan as "unknown", never as "clean": use
// detectDetailed() and surface `truncated`, or fail closed.
export const MAX_INPUT = 1_000_000

function defaultRationale(severity: Finding['severity'], label: string): string {
  return severity === 'critical'
    ? `${label} looks like a live credential; sharing it with an AI assistant could leak access.`
    : `${label} may be sensitive; review before sending.`
}

/** A scan plus whether the input had to be truncated to stay inside MAX_INPUT. */
export interface DetectResult {
  findings: Finding[]
  /** True when input exceeded MAX_INPUT: the tail was NOT scanned. */
  truncated: boolean
  /** How many characters were actually scanned. */
  scannedLength: number
}

/**
 * Scan and report coverage. Prefer this over `detect()` anywhere a miss matters:
 * on a truncated input an empty `findings` means "nothing found in the part we
 * read", not "the text is clean".
 */
export function detectDetailed(text: string, config: Config = {}): DetectResult {
  const truncated = text.length > MAX_INPUT
  return {
    findings: detect(text, config),
    truncated,
    scannedLength: truncated ? MAX_INPUT : text.length,
  }
}

export function detect(text: string, config: Config = {}): Finding[] {
  const scanned = text.length > MAX_INPUT ? text.slice(0, MAX_INPUT) : text
  const enabled = resolveEnabled(config)
  const isAllowed = compileAllowlist(config)
  const active = detectors.filter((d) => enabled.has(d.id))
  const finding = (d: Detector, start: number, end: number, label = d.label): Finding => {
    const severity = config.severityOverrides?.[d.id] ?? d.severity
    return {
      id: `${d.id}:${start}:${end}`,
      type: d.id,
      label,
      severity,
      start,
      end,
      match: scanned.slice(start, end),
      rationale: d.rationale ?? defaultRationale(severity, d.label),
    }
  }
  const out: Finding[] = []
  for (const d of active) {
    for (const m of d.scan(scanned)) {
      if (isAllowed(m.match)) continue
      out.push(finding(d, m.start, m.end))
    }
  }
  return sortFindings(mergeReadings(out, readings(scanned, active, isAllowed, finding)))
}

// How far around a place where a reading differs from the text it is scanned again: more than
// any detector reads around what it reports (a name before a value, a key block's lines), and
// for a space or a quote, more than a name-based detector reads.
const AROUND = 4096
const AROUND_LOCAL = 768

// The spans of a view around its changes, merged: [start, end) pairs. Exported for direct testing.
export function around(view: View): Array<[number, number]> {
  const local = new Set(view.local)
  const spans = view.changes.map((c): [number, number] => {
    const r = local.has(c) ? AROUND_LOCAL : AROUND
    return [Math.max(0, c - r), Math.min(view.text.length, c + r)]
  })
  spans.sort((a, b) => a[0] - b[0])
  const out: Array<[number, number]> = []
  for (const [start, end] of spans) {
    const last = out[out.length - 1]
    if (last !== undefined && start <= last[1]) last[1] = Math.max(last[1], end)
    else out.push([start, end])
  }
  return out
}

// A change this close to a finding can have made it: a curly quote around a name, a no-break
// space after a colon.
const NEAR = 256

// True when [start, end] holds or touches one of the sorted changes. Exported for direct testing.
export function touches(changes: number[], start: number, end: number): boolean {
  let lo = 0
  let hi = changes.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (changes[mid]! < start) lo = mid + 1
    else hi = mid
  }
  return lo < changes.length && changes[lo]! <= end
}

// The index of the last of the sorted `values` that is at or before `x` (values[0] is 0).
// Exported for direct testing.
export function lastAtOrBefore(values: number[], x: number): number {
  let lo = 0
  let hi = values.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (values[mid]! <= x) lo = mid
    else hi = mid - 1
  }
  return lo
}

// Between decoded runs scanned together: no detector matches across a NUL on a line of its own.
const BETWEEN = '\n\u0000\n'

// Findings in the other readings of the text (see views.ts), on the original's offsets.
function readings(
  scanned: string,
  active: Detector[],
  isAllowed: (match: string) => boolean,
  finding: (d: Detector, start: number, end: number, label?: string) => Finding,
): Finding[] {
  const out: Finding[] = []
  const norm = normalized(scanned)
  const joined = rejoined(norm?.text ?? scanned)
  const view: View | null = joined !== null && norm !== null ? compose(joined, norm) : (joined ?? norm)
  const original = (start: number, end: number): [number, number] => (view === null ? [start, end] : view.span(start, end))
  const report = (d: Detector, inner: string, start: number, end: number, label?: string) => {
    if (isAllowed(inner) || isAllowed(scanned.slice(start, end))) return
    out.push(finding(d, start, end, label))
  }
  // Only the text around the places a reading changed is scanned again, and only what is near a
  // change is new: the rest the plain scan has already seen. A span cut by the edge of
  // what was scanned is not reported.
  if (view !== null) {
    for (const [from, to] of around(view)) {
      const part = view.text.slice(from, to)
      for (const d of active) {
        for (const m of d.scan(part)) {
          const start = from + m.start
          const end = from + m.end
          if ((start === from && from > 0) || (end === to && to < view.text.length)) continue
          if (!touches(view.changes, start - NEAR, end + NEAR)) continue
          report(d, m.match, ...view.span(start, end))
        }
      }
    }
  }
  // Decoded text is read for secrets only: a key, a token, a password, a connection string. The
  // runs are scanned together, so a scan costs the same for one run or a thousand.
  const runs = decodedRuns(view?.text ?? scanned)
  const starts: number[] = []
  let batch = ''
  for (const run of runs) {
    starts.push(batch.length)
    batch += run.text + BETWEEN
  }
  for (const d of active) {
    if (d.severity !== 'critical') continue
    for (const m of d.scan(batch)) {
      const k = lastAtOrBefore(starts, m.start)
      const run = runs[k]!
      const s = m.start - starts[k]!
      const e = m.end - starts[k]!
      if (e > run.text.length) continue // across two runs
      const [start, end] = original(...run.span(s, e))
      report(d, m.match, start, end, `${d.label} (${run.encoding}-encoded)`)
    }
  }
  return out
}

// Exported for direct testing.
// A finding from another reading is kept when the plain reading did not find it: it is dropped
// when a plain finding covers it, or overlaps it with the same type without being inside it;
// it replaces the plain findings of its type that it covers (`sk-proj-abc` before a zero-width
// space, `sk-proj-abc...` whole).
// Findings are looked up by the BUCKET-character stretches they cover, so a text with thousands
// of them (a URL-encoded dump) is not compared finding by finding.
const BUCKET = 1024

export function mergeReadings(plain: Finding[], read: Finding[]): Finding[] {
  if (read.length === 0) return plain
  const kept = new Set(plain)
  const buckets = new Map<number, Finding[]>()
  const stretch = (f: Finding): [number, number] => [Math.floor(f.start / BUCKET), Math.floor(Math.max(f.start, f.end - 1) / BUCKET)]
  const index = (f: Finding): void => {
    const [first, last] = stretch(f)
    for (let b = first; b <= last; b++) buckets.set(b, [...(buckets.get(b) ?? []), f])
  }
  plain.forEach(index)
  // A finding the plain reading also made, or one made twice, is dropped as covered by itself.
  for (const f of read) {
    const near = new Set<Finding>()
    const [first, last] = stretch(f)
    for (let b = first; b <= last; b++) for (const o of buckets.get(b) ?? []) near.add(o)
    const overlapping = [...near].filter((o) => kept.has(o) && o.start < f.end && f.start < o.end)
    const covered = overlapping.some((o) => o.start <= f.start && f.end <= o.end)
    const clash = overlapping.some((o) => o.type === f.type && !(f.start <= o.start && o.end <= f.end))
    if (covered || clash) continue
    for (const o of overlapping) if (o.type === f.type) kept.delete(o)
    kept.add(f)
    index(f)
  }
  return [...kept]
}
