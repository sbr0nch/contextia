import type { Detector, RawMatch } from '../types.js'
import { isSecretValue } from './_secret.js'

// Session cookies, the way they are pasted: a `Cookie:` or `Set-Cookie:` header from the
// browser's network panel, a curl command from "Copy as cURL" (`-b '...'`, `--cookie '...'`,
// `-H 'cookie: ...'`). A session cookie logs in as you until it expires, like a password.
// Only cookies named like a session are reported; the rest of the header (language, consent,
// analytics) stays readable.

const HEADER = /(?<![\w-])(?:set-)?cookie["']?[ \t]{0,3}:[ \t]{0,3}["']?([^\r\n"'`]{1,8192})/gi
const CURL = /(?:^|\s)(?:-b|--cookie)[ \t]+(["'])([^"'\r\n]{1,8192})\1/g

const SESSION = /sess|(?:^|[._-])sid$|^sid[._-]|token|auth|jwt|remember|login|^_?identity|^__(?:secure|host)-|^access|^refresh/i
const NOT_SESSION = /csrf|xsrf|consent|locale|^lang|theme|^_ga(?:_|$)|^_gid$|^_gat(?:_|$)|^ajs_|analytics|tracking|optimizely|preference/i
// Cookie names some frameworks use for the session that the words above do not catch.
const KNOWN = /^(?:PHPSESSID|JSESSIONID|ASP\.NET_SessionId|connect\.sid|_session_id|laravel_session|__session|sid)$/i

/** The `name=value` pairs of a cookie header, each with the offset of its value. */
function pairs(header: string, offset: number, firstOnly: boolean): Array<{ name: string; value: string; start: number }> {
  const out: Array<{ name: string; value: string; start: number }> = []
  let at = 0
  for (const part of header.split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0) {
      const lead = part.length - part.trimStart().length
      const name = part.slice(lead, eq).trim()
      const raw = part.slice(eq + 1)
      // a cookie value has no space, comma or quote (RFC 6265); a sentence's punctuation after it is not the value's
      const value = /^[^\s,"\\]*/.exec(raw.trimStart())![0].replace(/[.:)\]}]+$/, '')
      const start = offset + at + eq + 1 + (raw.length - raw.trimStart().length)
      out.push({ name, value, start })
    }
    if (firstOnly) break
    at += part.length + 1
  }
  return out
}

function isSessionName(name: string): boolean {
  return KNOWN.test(name) || (SESSION.test(name) && !NOT_SESSION.test(name))
}

// A cookie value is often URL-encoded or signed (`s%3A...`, `eyJ...`): judge the decoded text.
function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export const sessionCookie: Detector = {
  id: 'session_cookie',
  label: 'Session cookie',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'A session cookie logs in as you until it expires; anyone who pastes it into a browser is you on that site.',
  scan(text) {
    if (!/cookie|(?:^|\s)-b[ \t]/i.test(text)) return []
    const out: RawMatch[] = []
    const take = (header: string, offset: number, firstOnly: boolean): void => {
      for (const { name, value, start } of pairs(header, offset, firstOnly)) {
        if (!isSessionName(name)) continue
        if (!isSecretValue(decoded(value), 16)) continue
        out.push({ start, end: start + value.length, match: value })
      }
    }
    for (const m of text.matchAll(HEADER)) {
      const header = m[1]!
      take(header, m.index! + m[0].length - header.length, /^set-/i.test(m[0]))
    }
    for (const m of text.matchAll(CURL)) {
      const header = m[2]!
      take(header, m.index! + m[0].length - 1 - header.length, false)
    }
    return out.sort((a, b) => a.start - b.start)
  },
  fixtures: {
    positives: [
      'Cookie: sessionid=k3pq7wlx9m2x5zrt4b8n; csrftoken=Zk3pQ9wLx7Rt2Vb8Nc4M',
      "curl 'https://app.acme.io/api' -H 'cookie: _gh_sess=Zk3pQ9wLx7Rt2Vb8Nc4MaB%3D%3D; logged_in=yes'",
      "curl -b 'PHPSESSID=9m2x5zrt4b8nk3pq7wlx' https://shop.acme.io/cart",
      'Set-Cookie: __Secure-next-auth.session-token=eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..Zk3pQ9wLx7Rt2Vb8; Path=/; HttpOnly',
      'cookie: connect.sid=s%3AZk3pQ9wLx7Rt2Vb8Nc4M.k3pq7wlx9m2x5zrt',
      'headers = {"Cookie": "user_session=Zk3pQ9wLx7Rt2Vb8Nc4M"}',
    ],
    negatives: [
      'Cookie: csrftoken=Zk3pQ9wLx7Rt2Vb8Nc4M; lang=it; theme=dark',
      'Cookie: _ga=GA1.2.1234567890.1700000000; _gid=GA1.2.987654321.1700000000',
      'Cookie: sessionid=abc123', // too short to be a session
      'Set-Cookie: sessionid=; Max-Age=0; Path=/', // clearing it
      'document.cookie = "session=" + token', // code
      'Set-Cookie: theme=dark; session_token=Zk3pQ9wLx7Rt2Vb8Nc4M', // an attribute position, not a cookie
    ],
  },
}
