import type { Detector, RawMatch } from '../types.js'
import { isSecretValue } from './_secret.js'

// A credential carried in a URL's query or fragment, or in a form-encoded body:
// `?api_key=...`, `&access_token=...`, `#access_token=...` (OAuth implicit flow),
// `&client_secret=...`, `?password=...` (JDBC), `sig=...` (Azure SAS), `X-Amz-Signature=...`
// (S3 presigned URL). Anyone with the URL can use it until it expires.
const PARAM =
  /[?&#;]((?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|token|client[_-]?secret|password|passwd|pwd|secret|sig|signature|key|x-amz-signature|x-amz-security-token|x-goog-signature|private[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?token|hapikey|access[_-]?key|secret[_-]?key))=([^&#\s"'<>]{1,2048})/gi

// A password may be short; a token, key or signature is not. Measured: at 8 characters, the
// RFC 6749 examples (`access_token=h480djs93hd8`) were reported from third-party docs.
const SHORT_VALUE_NAMES = /^(?:password|passwd|pwd)$/i
// RFC 2606 example hosts: documentation, not a leak.
const EXAMPLE_URL = /:\/\/(?:[\w-]+\.)*example\.(?:com|org|net)\b[^\s"'<>]*$/i
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i

function decoded(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

// A signed URL that expired before this version of the engine was written opens nothing: the
// signatures in documentation and tests (`Expires=1258237200`, 2009). The date is fixed rather than
// read from the clock, so the same text always gives the same findings; a URL that expires later,
// or says nothing about expiring, is still reported.
export const EXPIRED_BEFORE = Date.UTC(2026, 10, 1) / 1000 // 1 November 2026, in seconds
const SIGNATURE = /^(?:sig|signature|x-amz-signature|x-goog-signature)$/i
// Parameters are separated by `&`, by `&amp;` in HTML, or start the text.
const P = '(?:^|[?&;])'
const EXPIRES = new RegExp(`${P}Expires=(\\d{9,11})(?!\\d)`, 'i')
const SIGNED_AT = new RegExp(`${P}X-(?:Amz|Goog)-Date=(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(\\d{2})Z`, 'i')
const VALID_FOR = new RegExp(`${P}X-(?:Amz|Goog)-Expires=(\\d{1,7})(?!\\d)`, 'i')
const SAS_END = new RegExp(`${P}se=(\\d{4})-(\\d{2})-(\\d{2})`, 'i')
const MONTH_YEAR = new RegExp(`${P}expiry=(\\d{2})(?:%2F|/)(\\d{4})`, 'i')

/** When the signed URL ends, in seconds since 1970, or null when it does not say. */
export function expiresAt(url: string): number | null {
  const s = EXPIRES.exec(url) // S3 (signature version 2), CloudFront
  if (s !== null) return Number(s[1])
  const at = SIGNED_AT.exec(url) // signature version 4: signed at, valid for
  const valid = VALID_FOR.exec(url)
  if (at !== null && valid !== null) {
    const [, y, mo, d, h, mi, se] = at.map(Number)
    return Date.UTC(y!, mo! - 1, d!, h!, mi!, se!) / 1000 + Number(valid[1])
  }
  const sas = SAS_END.exec(url) // Azure shared access signature: the end date, the day it ends counts
  if (sas !== null) return Date.UTC(Number(sas[1]), Number(sas[2]) - 1, Number(sas[3]) + 1) / 1000
  const my = MONTH_YEAR.exec(url) // month and year: the month it ends counts
  if (my !== null) return Date.UTC(Number(my[2]), Number(my[1]), 1) / 1000
  return null
}

// The URL (or query string) a parameter is in: the run of text around it with no space or quote,
// up to 4096 characters each way.
const URL_END = /[\s"'<>]/
function urlAround(text: string, index: number): string {
  let start = index
  while (start > 0 && index - start < 4096 && !URL_END.test(text[start - 1]!)) start--
  const after = text.slice(index, index + 4096)
  const end = after.search(URL_END)
  return text.slice(start, index) + (end === -1 ? after : after.slice(0, end))
}

export const urlCredentialParam: Detector = {
  id: 'url_credential_param',
  label: 'Credential in a URL parameter',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'A key, token or signature in a URL works for anyone who has the URL, until it expires.',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(PARAM)) {
      const name = m[1]!
      const value = m[2]!.replace(/[.,;:)\]}]+$/, '') // a sentence's punctuation after the URL
      if (!isSecretValue(decoded(value).replace(/\s/g, '+'), SHORT_VALUE_NAMES.test(name) ? 8 : 16)) continue
      if (/^key$/i.test(name) && UUID.test(value)) continue // ?key=<id>: an identifier, not a key
      if (EXAMPLE_URL.test(text.slice(Math.max(0, m.index! - 300), m.index!))) continue
      if (SIGNATURE.test(name)) {
        const ends = expiresAt(urlAround(text, m.index!))
        if (ends !== null && ends < EXPIRED_BEFORE) continue
      }
      const start = m.index! + 1 + m[1]!.length + 1
      out.push({ start, end: start + value.length, match: value })
    }
    return out
  },
  fixtures: {
    positives: [
      'https://api.openweathermap.org/data/2.5/weather?q=Rome&appid=1&api_key=Zk3pQ9wLx7Rt2Vb8&units=metric',
      'https://graph.facebook.com/me?fields=id&access_token=EAAZk3pQ9wLx7Rt2Vb8Nc4M',
      'jdbc:mysql://db:3306/app?user=root&password=Tr5x9abQ2',
      'https://acct.blob.core.windows.net/c/f?sv=2022-11-02&sp=r&sig=Zk3pQ9wLx7Rt2Vb8Nc4MaB%2BcD%3D',
      'https://b.s3.amazonaws.com/k?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=0f3a9c1b7e2d4a5f8b6c9d0e1f2a3b4c',
      'grant_type=client_credentials&client_id=app&client_secret=Zk3pQ9wLx7Rt2Vb8',
      'https://app.acme.io/callback#access_token=Zk3pQ9wLx7Rt2Vb8Nc4M&token_type=bearer',
      'https://b.s3.amazonaws.com/k?X-Amz-Date=20270102T030405Z&X-Amz-Expires=3600&X-Amz-Signature=0f3a9c1b7e2d4a5f8b6c9d0e1f2a3b4c', // not expired
    ],
    negatives: [
      'https://api.example.com/v1/data?api_key=YOUR_API_KEY',
      'https://api.example.com/v1/data?api_key={apiKey}',
      'https://example.com/search?key=holiday-photos', // a search key, not a credential
      'https://example.com/list?page_token=Zk3pQ9wLx7Rt2Vb8', // pagination: not a listed name
      'https://example.com/?token=abc12', // too short
      'https://example.com/?sig=Zk3pQ9wL', // a signature needs more than 8 characters
      'https://example.com/?password=%E0%A4%A', // broken encoding and no secret shape
      'http://www.example.com/path?access_token=Zk3pQ9wLx7Rt2Vb8Nc4M', // RFC 2606 documentation host
      'https://calc.example.net/calc5.html?key=cf-2e351785-e821-450c-9d58-625e1e1ebfb6', // an identifier
      'https://api.test/?access_token=h480djs93hd8', // too short for a token
      'https://d111111abcdef8.cloudfront.net/image.jpg?Expires=1258237200&Signature=Zk3pQ9wLx7Rt2Vb8Nc4MaB~cD&Key-Pair-Id=K1', // expired in 2009
      'https://b.s3.amazonaws.com/k?X-Amz-Date=20230102T030405Z&X-Amz-Expires=3600&X-Amz-Signature=0f3a9c1b7e2d4a5f8b6c9d0e1f2a3b4c', // expired in 2023
      '<code>sp=r&amp;st=2023-12-20T14:54:52Z&amp;se=2023-12-20T22:54:52Z&amp;spr=https&amp;sv=2021-06-08&amp;sr=c&amp;sig=Zk3pQ9wLx7Rt2Vb8Nc4MaB%2BcD%3D</code>', // an Azure SAS that ended in 2023
      "params = 'expiry=08%2F2015&signature=Zk3pQ9wLx7Rt2Vb8Nc4MaB%2BcD'", // ended in 2015
    ],
  },
}
