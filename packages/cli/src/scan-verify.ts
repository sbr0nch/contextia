// `contextia scan --verify` and `--only-live`: the scan, then each finding's own provider asked
// whether the credential still works, and the answer printed next to the finding.
//
// Exit codes. --verify alone keeps the scan's meaning: 1 when anything was found, whatever the
// providers said, so a gate that fails on a committed secret still fails on a revoked one.
// --only-live lists the live findings only and exits 1 when at least one is live, 0 otherwise;
// findings that could not be checked are counted on stderr, not listed. 2 stays a usage or
// read error.

import type { Config, Finding } from '@sbr0nch/contextia-engine'
import { detectAll, locate, maskValue, type LocatedFinding } from './core.js'
import { contextLine, type Style } from './style.js'
import { verifyFindings, type VerifyOptions, type VerifyResult } from './verify.js'

export interface VerifiedScanInput {
  files: Array<{ name: string; text: string }>
  config: Config
  json: boolean
  explain: boolean
  onlyLive: boolean
  /** The terminal's styles. When on, the grouped view a person reads is printed. */
  style: Style
  version: string
  /** The styled view's rule for one finding per span (the vendor's name over KEY=value). */
  onePerSpan: <T extends Finding>(found: T[]) => T[]
  verify?: VerifyOptions | undefined
  stdout: (s: string) => void
  stderr: (s: string) => void
  /** Print a line while the checks run. For a terminal only. */
  progress?: ((s: string) => void) | undefined
}

/** live | not live | unknown, as printed and as written in --json. */
export const STATUS_TEXT = { live: 'live', not_live: 'not live', unknown: 'unknown' } as const

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

function counts(results: VerifyResult[]): Record<VerifyResult['status'], number> {
  const c = { live: 0, not_live: 0, unknown: 0 }
  for (const r of results) c[r.status]++
  return c
}

/** Scan, verify, print. Returns the exit code. */
export async function verifiedScan(input: VerifiedScanInput): Promise<number> {
  const { files, style: out } = input
  const found: LocatedFinding[][] = files.map(({ text }) => locate(text, detectAll(text, input.config)))
  const total = found.reduce((n, f) => n + f.length, 0)
  if (total > 0) input.progress?.("asking each key's own provider whether it still works...")
  const results = await verifyFindings(found, input.verify)
  const all = results.flat()
  const c = counts(all)
  const keep = (r: VerifyResult): boolean => !input.onlyLive || r.status === 'live'
  const shown = input.onlyLive ? c.live : total

  if (input.json) {
    const rows: Array<Record<string, unknown>> = []
    files.forEach(({ name }, i) =>
      found[i]!.forEach((f, j) => {
        const v = results[i]![j]!
        if (!keep(v)) return
        rows.push({
          file: name,
          line: f.line,
          col: f.col,
          type: f.type,
          severity: f.severity,
          preview: maskValue(f.match),
          rationale: f.rationale,
          verify: { status: v.status, provider: v.provider, host: v.host, reason: v.reason },
        })
      }),
    )
    input.stdout(JSON.stringify(rows, null, 2) + '\n')
  } else if (out.on) {
    styled(input, found, results)
  } else {
    files.forEach(({ name }, i) =>
      found[i]!.forEach((f, j) => {
        const v = results[i]![j]!
        if (!keep(v)) return
        input.stdout(`${name}:${f.line}:${f.col}  ${f.severity.padEnd(8)} ${f.type.padEnd(24)} ${maskValue(f.match)}  ${STATUS_TEXT[v.status]}: ${v.reason}\n`)
        if (input.explain) input.stdout(`          why: ${f.rationale}\n`)
      }),
    )
  }
  if (!out.on || input.json) input.stderr(`\n${summary(total, c, input.onlyLive)}\n`)
  return shown > 0 ? 1 : 0
}

function summary(total: number, c: Record<VerifyResult['status'], number>, onlyLive: boolean): string {
  const tally = `${c.live} live, ${c.not_live} not live, ${c.unknown} unknown`
  if (onlyLive) return `${plural(c.live, 'live secret')} (${total} found: ${tally}; only live ones listed)`
  return `${plural(total, 'secret')} found: ${tally}`
}

// The grouped view of `contextia scan`, with the provider's answer on each finding's line.
function styled(input: VerifiedScanInput, found: LocatedFinding[][], results: VerifyResult[][]): void {
  const out = input.style
  const w = (line = ''): void => input.stdout(line + '\n')
  const paint = (v: VerifyResult): string =>
    v.status === 'live' ? out.crit('live') : v.status === 'not_live' ? out.ok('not live') : out.dim('unknown')
  w(`${out.chip()} ${out.dim(`scan --verify · ${plural(input.files.length, 'file')} · contextia ${input.version}`)}`)
  const hit: string[] = []
  let listed = 0
  // Counted over what this view shows: one finding per span, as in `contextia scan`.
  const shown: VerifyResult[] = []
  input.files.forEach(({ name, text }, i) => {
    const verdicts = new Map(found[i]!.map((f, j) => [f, results[i]![j]!]))
    const once = input.onePerSpan(found[i]!)
    for (const f of once) shown.push(verdicts.get(f)!)
    const rows = once.filter((f) => !input.onlyLive || verdicts.get(f)!.status === 'live')
    if (rows.length === 0) return
    hit.push(name)
    w()
    w(out.bold(name))
    for (const f of rows) {
      listed++
      const v = verdicts.get(f)!
      const at = `${f.line}:${f.col}`.padStart(7)
      const sev = f.severity === 'critical' ? out.crit('critical') : out.dim('warning ')
      w(`${out.dim(at)}  ${sev}  ${out.bold(f.label)}  ${paint(v)} ${out.dim(v.reason)}`)
      const [before, middle, after] = contextLine(text, f.start, f.end, maskValue(f.match))
      w(`         ${out.dim(before)}${out.found(middle)}${out.dim(after)}`)
      if (input.explain) w(`         ${out.dim(`why: ${f.rationale}`)}`)
    }
  })
  w()
  const c = counts(shown)
  const asked = results.some((row) => row.some((v) => v.host !== null))
  const sent = asked ? 'Each value checked was sent only to its own provider; nothing else left this machine.' : 'No value had a provider to ask, so nothing was sent.'
  if (listed === 0 && !input.onlyLive) {
    w(`${out.ok('No secrets found.')} ${out.dim('Nothing was sent anywhere: the scan ran on this machine.')}`)
    return
  }
  const head = input.onlyLive ? `${plural(c.live, 'live secret')} in ${plural(hit.length, 'file')}.` : `${plural(listed, 'secret')} in ${plural(hit.length, 'file')}.`
  // Red only when a key works: "0 live" is the good news.
  const live = c.live > 0 ? out.crit(`${c.live} live`) : out.ok(`${c.live} live`)
  w(`${out.bold(head)} ${live}${out.dim(`, ${c.not_live} not live, ${c.unknown} unknown${input.onlyLive ? ', only live ones listed' : ''}.`)}`)
  w(out.dim(sent))
  if (c.live > 0) w(`${out.dim('A live key works for whoever has it: revoke it with its provider, then remove it from the code.')}`)
}
