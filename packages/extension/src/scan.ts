import {
  detectDetailed,
  customFindings,
  dictionaryFindings,
  classify,
  CONFIDENTIAL_THRESHOLD,
  type Config,
  type Finding,
  type CompiledDictionary,
  type ConfidentialTerm,
} from '@sbr0nch/contextia-engine'
import { preferSpecific } from './dedupe.js'
import { CONFIDENTIAL } from './redactable.js'
export { CONFIDENTIAL, redactable } from './redactable.js'
import type { Allowlist } from './storage.js'

/** What one scan found, and whether the text was longer than the engine reads in one call. */
export interface Scanned {
  findings: Finding[]
  truncated: boolean
}

/** What else a scan looks for besides the detectors and the "always redact" list. */
export interface Extras {
  /** The person's list of names, compiled once (compileDictionary). */
  dictionary?: CompiledDictionary
  /** Look for confidential markings, with these words of the person's own. Absent: do not. */
  confidential?: readonly ConfidentialTerm[]
}


/** The allow list as a test, as the engine applies it to the detectors; a bad pattern is skipped. */
function allowTest(allow: Config['allowlist']): (match: string) => boolean {
  const values = new Set(allow?.values ?? [])
  const patterns: RegExp[] = []
  for (const p of allow?.patterns ?? []) {
    try {
      patterns.push(new RegExp(p))
    } catch {
      continue
    }
  }
  return (match) => values.has(match) || patterns.some((re) => re.test(match))
}

/** The finding for a text that marks itself confidential, or none. */
function confidentialFinding(text: string, own: readonly ConfidentialTerm[]): Finding | null {
  const r = classify(text, own)
  if (r.score < CONFIDENTIAL_THRESHOLD) return null
  const top = r.terms[0]!
  const words = r.terms.slice(0, 3).map((t) => `“${text.slice(t.start, t.end)}”`).join(', ')
  return {
    id: `${CONFIDENTIAL}:${top.start}:${top.end}`,
    type: CONFIDENTIAL,
    label: 'Marked confidential',
    severity: 'warning',
    start: top.start,
    end: top.end,
    match: text.slice(top.start, top.end),
    rationale: `This text says it is confidential (${words}; ${r.score} of 100). Check that it may go to this AI.`,
  }
}

/**
 * Detected secrets plus the person's own "always redact" values, their list of names and a
 * confidential marking. A custom or list match is dropped if a detector already covers the same
 * span, and if it has been allowed. The composer, the file check and the welcome page's try-it
 * box all scan through this, so the three agree.
 */
export function findSecrets(
  text: string,
  config: Config,
  redactlist: Allowlist,
  allowed: ReadonlySet<string> = new Set(),
  extras: Extras = {},
): Scanned {
  const scan = detectDetailed(text, config)
  const detected = preferSpecific(scan.findings)
  const isAllowed = allowTest(config.allowlist)
  const own = [
    ...customFindings(text, redactlist),
    ...(extras.dictionary ? dictionaryFindings(text, extras.dictionary).filter((f) => !isAllowed(f.match)) : []),
  ]
  const marked = extras.confidential ? confidentialFinding(text, extras.confidential) : null
  if (marked && !isAllowed(marked.match)) own.push(marked)
  if (own.length === 0) return { findings: detected, truncated: scan.truncated }
  const covered = new Set(detected.map((f) => `${f.start}:${f.end}`))
  const extra = own.filter((f) => !covered.has(`${f.start}:${f.end}`) && !allowed.has(f.match))
  const findings = [...detected, ...extra].sort((a, b) => a.start - b.start || b.end - a.end)
  return { findings, truncated: scan.truncated }
}
