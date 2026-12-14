import type { Finding } from './types.js'

export interface RedactOptions {
  /** Produce the placeholder for a finding. Default: `⟨redacted:${type}⟩`. */
  token?: (finding: Finding) => string
}

const severityRank: Record<Finding['severity'], number> = { critical: 0, warning: 1 }

// Detectors that know a secret by the name it is given or by its randomness, not by its
// format. When one of them and a format detector cover the same value, the placeholder takes
// the format's name: `⟨redacted:openai_key⟩` tells the assistant more than
// `⟨redacted:http_auth_header⟩`. The whole union is redacted either way; this is only the label.
const BY_NAME = new Set([
  'env_secret',
  'generic_high_entropy',
  'secret_assignment',
  'http_auth_header',
  'url_credential_param',
  'password_in_text',
  'base64_credentials',
  'session_cookie',
])

/** The finding that names a cluster: highest severity, then a format over a name, then longest match. */
function representative(a: Finding, b: Finding): Finding {
  if (severityRank[a.severity] !== severityRank[b.severity]) {
    return severityRank[a.severity] < severityRank[b.severity] ? a : b
  }
  if (BY_NAME.has(a.type) !== BY_NAME.has(b.type)) return BY_NAME.has(a.type) ? b : a
  return b.end - b.start > a.end - a.start ? b : a
}

/** A run of overlapping findings: the union of their spans, named by one of them. */
export interface Cluster {
  start: number
  end: number
  pick: Finding
}

/**
 * Collapse overlapping findings into clusters covering the union of their spans.
 *
 * Redacting the union rather than picking one winner is what keeps a partially
 * overlapping secret from surviving: a short warning at [0,20] overlapping a
 * critical at [15,60] must not leave [20,60] in clear. The cluster is labelled
 * with its highest-severity member, a format detector over a name-based one, then the longest.
 */
export function clusterOverlaps(findings: readonly Finding[]): Cluster[] {
  const ordered = [...findings].sort(
    (a, b) => a.start - b.start || severityRank[a.severity] - severityRank[b.severity] || b.end - a.end,
  )
  const out: Cluster[] = []
  for (const f of ordered) {
    const last = out[out.length - 1]
    if (last && f.start < last.end) {
      last.end = Math.max(last.end, f.end)
      last.pick = representative(last.pick, f)
      continue
    }
    out.push({ start: f.start, end: f.end, pick: f })
  }
  return out
}

/** Replace each (clustered) finding's span with a placeholder token. Pure. */
export function redact(text: string, findings: readonly Finding[], opts: RedactOptions = {}): string {
  const tokenFor = opts.token ?? ((f: Finding) => `⟨redacted:${f.type}⟩`)
  let result = ''
  let cursor = 0
  for (const c of clusterOverlaps(findings)) {
    result += text.slice(cursor, c.start) + tokenFor(c.pick)
    cursor = c.end
  }
  return result + text.slice(cursor)
}
