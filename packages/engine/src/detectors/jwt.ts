import type { Detector, RawMatch } from '../types.js'
import { fromBase64 } from './_secret.js'

// header.payload.signature, both header and payload base64url-encoded JSON (eyJ…). One pasted on
// its own is most often a session or API token, and it opens what it was issued for until it
// expires. Left out: a token whose payload is not JSON (only shaped like one), one that has
// expired (`exp` in the past: it opens nothing any more), and Supabase's anon key
// (`"role":"anon"`), which is public by design and sits in every Supabase frontend.
// Warning, not critical: many JWTs in the wild are public or sample tokens.
const RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g

function payloadOf(token: string): Record<string, unknown> | null {
  const raw = fromBase64(token.split('.')[1] ?? '')
  if (raw === null) return null
  try {
    const v: unknown = JSON.parse(raw)
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Whether a token in JWT shape is worth reporting at `now` (milliseconds). */
export function liveJwt(token: string, now: number = Date.now()): boolean {
  const p = payloadOf(token)
  if (p === null) return false
  if (typeof p['exp'] === 'number' && p['exp'] * 1000 < now) return false
  return p['role'] !== 'anon'
}

function scanJwts(text: string): RawMatch[] {
  if (!text.includes('eyJ')) return []
  const out: RawMatch[] = []
  for (const m of text.matchAll(RE)) {
    if (liveJwt(m[0])) out.push({ start: m.index!, end: m.index! + m[0].length, match: m[0] })
  }
  return out
}

const H = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'
const SIG = 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'

export const jwt: Detector = {
  id: 'jwt',
  label: 'JSON Web Token',
  severity: 'warning',
  defaultEnabled: true,
  scan: scanJwts,
  fixtures: {
    positives: [
      `${H}.eyJzdWIiOiIxMjM0NTY3ODkwIn0.${SIG}`,
      'token=eyJ0eXAiOiJKV1QifZ.eyJ1c2VyIjoiam9obiJ9.sig12345signature',
      // exp in 2100
      `Authorization: Bearer ${H}.eyJzdWIiOiJ1NDIiLCJleHAiOjQxMDI0NDQ4MDB9.${SIG}`,
      // Supabase's service_role key opens the whole database
      `${H}.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFiY2RlZmdoaWprbG1ub3AiLCJyb2xlIjoic2VydmljZV9yb2xlIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjIwMTUwMDAwMDB9.${SIG}`,
    ],
    negatives: [
      'eyJonlyonesegment',
      'not.a.jwt',
      'a normal sentence with dots. like this. one.',
      // the shape, with no JSON inside
      'eyJ' + 'a'.repeat(10) + '.eyJ' + 'b'.repeat(10) + '.' + 'c'.repeat(20),
      // expired in 2020
      `${H}.eyJzdWIiOiJ1NDIiLCJleHAiOjE2MDAwMDAwMDB9.${SIG}`,
      // Supabase's anon key, public by design
      `${H}.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFiY2RlZmdoaWprbG1ub3AiLCJyb2xlIjoiYW5vbiIsImlhdCI6MTcwMDAwMDAwMCwiZXhwIjoyMDE1MDAwMDAwfQ.${SIG}`,
    ],
  },
}
