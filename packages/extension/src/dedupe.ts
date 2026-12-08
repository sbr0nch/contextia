import type { Finding } from '@sbr0nch/contextia-engine'

// Detectors that match on context (a KEY=value line, a high-entropy run) rather than on
// a format. When one covers exactly the span a format detector already named, the user
// was being shown the same secret twice: "AWS access key ID" and "Secret in KEY=value"
// for one value, and a count one higher than the secrets in the message.
const GENERIC = new Set(['env_secret', 'generic_high_entropy'])

/** Drop a generic finding whose exact span a specific detector already reports. */
export function preferSpecific(findings: Finding[]): Finding[] {
  const named = new Set(findings.filter((f) => !GENERIC.has(f.type)).map((f) => `${f.start}:${f.end}`))
  return findings.filter((f) => !GENERIC.has(f.type) || !named.has(`${f.start}:${f.end}`))
}
