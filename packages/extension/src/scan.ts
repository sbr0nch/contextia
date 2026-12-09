import { detectDetailed, customFindings, type Config, type Finding } from '@sbr0nch/contextia-engine'
import { preferSpecific } from './dedupe.js'
import type { Allowlist } from './storage.js'

/** What one scan found, and whether the text was longer than the engine reads in one call. */
export interface Scanned {
  findings: Finding[]
  truncated: boolean
}

/**
 * Detected secrets plus the person's own "always redact" values. A custom match is dropped if a
 * detector already covers the same span, and if it has been allowed in this tab. The composer,
 * the file check and the welcome page's try-it box all scan through this, so the three agree.
 */
export function findSecrets(
  text: string,
  config: Config,
  redactlist: Allowlist,
  allowed: ReadonlySet<string> = new Set(),
): Scanned {
  const scan = detectDetailed(text, config)
  const detected = preferSpecific(scan.findings)
  const custom = customFindings(text, redactlist)
  if (custom.length === 0) return { findings: detected, truncated: scan.truncated }
  const covered = new Set(detected.map((f) => `${f.start}:${f.end}`))
  const extra = custom.filter((f) => !covered.has(`${f.start}:${f.end}`) && !allowed.has(f.match))
  const findings = [...detected, ...extra].sort((a, b) => a.start - b.start || b.end - a.end)
  return { findings, truncated: scan.truncated }
}
