import type { Detector, RawMatch } from '../types.js'
import { fromBase64, isCredentialPair, isSecretName, isSecretValue, words } from './_secret.js'

// Credentials in HTTP headers, the way they are pasted: a curl command
// (`-H "Authorization: Bearer ..."`), a raw request, a header dict in code
// (`{"X-Api-Key": "..."}`). The value is reported, so a redaction keeps the header readable.

// Authorization and Proxy-Authorization, with or without a scheme. Basic is checked by decoding.
const AUTHORIZATION =
  /(?<![\w-])(["']?)(?:Proxy-)?Authorization\1[ \t]{0,3}([:=])[ \t]{0,3}(["'`]?)(?:(Bearer|Basic|Token|Bot|SSWS|ApiKey|Api-Key|Key|OAuth|JWT|Splunk|GenieKey)[ \t]+)?([^\s"'`,;()[\]{}<>]{1,4096})/gi
// A name with at least one hyphen that ends in a secret word: X-Api-Key, X-Auth-Token,
// Ocp-Apim-Subscription-Key, PRIVATE-TOKEN, DD-API-KEY, X-Vault-Token.
const NAMED = /(?<![\w-])(["']?)((?:[A-Za-z0-9]{1,24}-){1,4}(?:Key|Token|Secret|Password))\1[ \t]{0,3}:[ \t]{0,3}(["'`]?)([^\s"'`,;()[\]{}<>]{1,4096})/gi

// Basic credentials the way curl takes them, which it sends in this header: `curl -u deploy:...`,
// `--user 'api:...'`, `-u"deploy:..."`. The pattern starts with the `-` so the search can skip to
// one; the lookbehind after it then rules out a `-` inside a word or a longer option.
const CURL_USER = /-(?<![\w-]-)(?:u[ \t]*|-user[ \t]+)(["']?)([^\s:"']{0,128}):([^\s"']{0,256})\1(?![^\s"'])/g
const CURL = /\bcurl\b/i

// The command an option belongs to, up to the option: its line and the lines before it that end
// in a continuation (`\` in a shell, `^` in cmd, a backtick in PowerShell). `-u user:group` means
// something else to docker and chown, so the option counts only in a curl command.
function commandBefore(text: string, at: number): string {
  let start = text.lastIndexOf('\n', at - 1) + 1
  while (start > 0 && at - start < 4096) {
    let last = start - 2 // the character before the line break
    if (text[last] === '\r') last--
    if (!/[\\^`]/.test(text.charAt(last))) break
    start = text.lastIndexOf('\n', last) + 1
  }
  return text.slice(start, at)
}

// Words that are a scheme, not a credential, when no scheme was recognised in front of the value.
const SCHEME_WORD = /^(?:Digest|Negotiate|NTLM|Signature|AWS4-HMAC-SHA256|HMAC-SHA256|Hawk)$/i
// Headers named like a secret that are not one.
const NOT_SECRET_HEADER = new Set(['websocket', 'sec', 'request', 'correlation', 'trace', 'span', 'nonce', 'continuation', 'csrf', 'xsrf', 'idempotency', 'cache', 'partition'])

// Basic credentials are base64 of `user:password`. Decoding them is the only way to tell a real
// pair from a string that happens to follow the word Basic.
function isBasicPair(value: string): boolean {
  const decoded = value.length % 4 === 0 ? fromBase64(value) : null
  return decoded !== null && isCredentialPair(decoded)
}

// Bearer tokens and API keys are long; 16 keeps out the RFC 6750 example and its kind.
function isCredential(value: string): boolean {
  // a credential made only of letters still counts when it is long and mixed case
  return isSecretValue(value, 16) || (value.length >= 24 && /[a-z]/.test(value) && /[A-Z]/.test(value) && isSecretValue(value + '0', 16))
}

export const httpAuthHeader: Detector = {
  id: 'http_auth_header',
  label: 'Credential in an HTTP header',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'An Authorization or API-key header authenticates as you; anyone who reads it can send the same requests.',
  scan(text) {
    const out: RawMatch[] = []
    // Both patterns start with a lookbehind, which makes the regex try every position; a plain
    // search first skips text that cannot match, which is most of it.
    const authorization = /authorization/i.test(text) ? text.matchAll(AUTHORIZATION) : []
    const named = /-(?:key|token|secret|password)/i.test(text) ? text.matchAll(NAMED) : []
    for (const m of authorization) {
      // In code, a quoted name or an `=` takes a quoted value; a bare one there is a variable
      // (`'authorization': self._Authorization(args)`, `authorization = authorization[1]`).
      if ((m[1] !== '' || m[2] === '=') && m[3] === '') continue
      const scheme = m[4]
      const value = m[5]!
      const ok =
        scheme === undefined
          ? !SCHEME_WORD.test(value) && isCredential(value)
          : /^basic$/i.test(scheme)
            ? isBasicPair(value)
            : isCredential(value)
      if (!ok) continue
      const start = m.index! + m[0].length - value.length
      out.push({ start, end: start + value.length, match: value })
    }
    const curl = CURL.test(text) && /-u|--user/.test(text) ? text.matchAll(CURL_USER) : []
    for (const m of curl) {
      if (!CURL.test(commandBefore(text, m.index!))) continue
      const user = m[2]!
      // unquoted, a trailing `.`, `,`, `)` or backtick is the sentence's or the Markdown's
      const password = m[1] === '' ? m[3]!.replace(/[.,;)\]}`]+$/, '') : m[3]!
      const userStart = m.index! + m[0].length - m[1]!.length - m[3]!.length - 1 - user.length
      // The password is reported, so a redaction keeps the user name. With no password the user
      // is the API key, the way Stripe and others take one (`-u sk_live_...:`).
      if (password === '') {
        if (isCredential(user)) out.push({ start: userStart, end: userStart + user.length, match: user })
        continue
      }
      if (!isSecretValue(password) || !isCredentialPair(`${user}:${password}`)) continue
      const start = userStart + user.length + 1
      out.push({ start, end: start + password.length, match: password })
    }
    for (const m of named) {
      if (m[1] !== '' && m[3] === '') continue // {"X-Api-Token": api_token}: a variable
      const name = m[2]!
      const value = m[4]!
      const w = words(name)
      if (w.some((x) => NOT_SECRET_HEADER.has(x))) continue
      // a custom header (X-...) ending in a secret word counts even when the name alone would not:
      // X-Riot-Key. NAMED already ends every name in a secret word.
      if (!isSecretName(name) && w[0] !== 'x') continue
      if (!isCredential(value)) continue
      const start = m.index! + m[0].length - value.length
      out.push({ start, end: start + value.length, match: value })
    }
    return out.sort((a, b) => a.start - b.start)
  },
  fixtures: {
    positives: [
      'Authorization: Bearer Zk3pQ9wLx7Rt2Vb8Nc4M',
      'curl -H "Authorization: Basic ZGVwbG95OlRyNXg5IWFiUQ==" https://registry.example.com',
      'curl -H "X-API-Key: Zk3pQ9wLx7Rt2Vb8Nc4M" https://api.example.com',
      'headers = {"X-Auth-Token": "Zk3pQ9wLx7Rt2Vb8Nc4M"}',
      'Ocp-Apim-Subscription-Key: 0f3a9c1b7e2d4a5f8b6c9d0e1f2a3b4c',
      'PRIVATE-TOKEN: Zk3pQ9wLx7Rt2Vb8Nc4M',
      'X-Riot-Token: RGAPI-Zk3pQ9wLx7Rt2Vb8Nc4M',
      'Authorization: SSWS 00Zk3pQ9wLx7Rt2Vb8Nc4MaBcDeFgHiJkL',
      'authorization: ZkpQwLxRtVbNcMaBcDeFgHiJ', // no scheme, letters only but long and mixed case
      'X-Riot-Key: Zk3pQ9wLx7Rt2Vb8Nc4M', // a custom header with a plain `key`
      'curl -u "deploy:Tr5x9!abQ" "$API/upload"', // curl sends it as Basic
      'curl -fsS --user admin:Tr5x9abQ2 https://registry.acme.io/v2/_catalog',
      "curl -X POST https://api.acme.io/v1/send \\\n  -u 'api:Zk3pQ9wLx7Rt2Vb8Nc4M' \\\n  -d to=ops@acme.io", // continued lines
      'curl https://api.acme.io/v1/charges -u Zk3pQ9wLx7Rt2Vb8Nc4M:', // the key as the user, no password
    ],
    negatives: [
      'Authorization: Bearer YOUR_API_KEY',
      'Authorization: Bearer $OPENAI_API_KEY',
      'Authorization: Bearer <token>',
      'headers: { Authorization: `Bearer ${token}` }',
      '"Authorization": "Bearer " + token',
      'Authorization: Basic dXNlcm5hbWU6cGFzc3dvcmQ=', // username:password, the documentation example
      'Authorization: Basic notbase64!!', // not base64
      'Authorization: AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request',
      'Idempotency-Key: 5f1c2b3a-9d8e-4f7a-b6c5-d4e3f2a1b0c9',
      'sec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==', // the handshake nonce, as HTTP/2 writes header names
      'X-CSRF-Token: Zk3pQ9wLx7Rt2Vb8Nc4M',
      'Cache-Key: Zk3pQ9wLx7Rt2Vb8Nc4M',
      'X-Api-Key: short1',
      "'authorization': self._Authorization(args2),", // a call in code
      'authorization = authorization[1].encode(x)', // an assignment in code
      'headers = {"X-aws-ec2-metadata-token": imdsv2_session_token}', // a variable
      'Authorization: Bearer mF_9.B5f-4.1JqM', // the RFC 6750 example
      'Authorization: Basic czZCaGRSa3F0MzpnWDFmQmF0M2JW', // the RFC 6749 example client
      "'Authorization': 'OAuth oauth_token=234lsdkf8'", // OAuth 1 parameters, named
      'Foo-Bar-Key: Zk3pQ9wLx7Rt2Vb8Nc4M', // a key with no qualifier that says it is secret
      'Authorization: Basic dXNlcjo=', // "user:", no password
      'Authorization: Basic OnBhc3N3b3Jk', // ":password", no user
      'Authorization: Basic AWE6YgI=', // bytes, not text
      'curl -u "$DEPLOY_USER:$DEPLOY_PASSWORD" "$API/upload"', // variables
      'curl -u user:password https://api.acme.io', // the documentation pair
      'curl -u deploy https://api.acme.io', // no password: curl asks for it
      'docker run -u app:Tr5x9abQ2 alpine id', // a user and a group, not curl
      'curl https://api.acme.io/a\ndocker run -u app:Tr5x9abQ2 alpine id', // curl on another command
      'curl -u Zk3pQ9wLx7:', // a short user with no password
    ],
  },
}
