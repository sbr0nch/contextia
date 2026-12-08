import type { Detector, RawMatch } from '../types.js'

// A bare 40-char base64 string is undetectable on its own. We only flag one when
// an AWS access key id is present nearby: the paired form that actually leaks.
const ACCESS_KEY_ID = /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|A3T[A-Z2-7])[A-Z2-7]{16}\b/g
// A secret access key is a whole word of base64. Forty characters right after `_`, `-` or `.`, or
// right before `_`, `-` or `.` and more of a token, are the end or the start of a longer one: the
// tail of `lin_api_...`, `sk-admin-...`, a JWT's signature.
const SECRET = /(?<![\w/+.-])[A-Za-z0-9/+]{40}(?![\w/+-]|\.\w)/g

// Nearby is where a credentials file, a .env, a Terraform provider block or the output of
// `aws iam create-access-key` puts the two: at most NEAR_LINES line breaks and NEAR characters
// apart. Anywhere in the text was too far: a git commit hash in a log reads the same, and pasting
// a file after one that holds a key id turned the hashes in it into secrets.
export const NEAR = 400
export const NEAR_LINES = 3

// Forty hex digits are a SHA-1: a git commit, a pinned action, a checksum. A secret access key is
// drawn from all of base64, so one made only of lower-case hex digits does not happen.
const SHA1 = /^(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{40}$/

// A URL's query parameter (`?access_token=...`): AWS never takes the secret key in a URL, a
// presigned one carries a signature instead, so a value there is some other credential.
const QUERY_VALUE = /[?&][\w.~-]{1,64}=$/

// A value given under a name (`NAME=`, `name: '`, `"name": "`) is what its name says. The names
// AWS and the tools that hold its keys use for the secret say aws or s3, secret with access or
// key, or password or credential. A value under `cohere_api_key`, `client_secret` or `token` is
// that other credential, even with a key id on the next line. So is a value after an auth scheme
// (`Authorization: Bearer ...`): AWS signs a request with the secret key and never sends it.
const NAMED = /([A-Za-z_][\w.-]{0,63})\\?["']?[ \t]*[:=][ \t]*\\?["']?$/
const AWS_NAME = /aws|amazon|s3|secret.*(?:access|key)|(?:access|key).*secret|^secret$|pass|pwd|cred/i
const SCHEME = /\b(?:[Bb]earer|Basic|Token)[ \t]+$/
function namedOtherwise(text: string, start: number): boolean {
  const before = text.slice(Math.max(text.lastIndexOf('\n', start - 1) + 1, start - 128), start)
  const name = NAMED.exec(before)?.[1]
  return (name !== undefined && !AWS_NAME.test(name)) || SCHEME.test(before)
}

export const awsSecretAccessKey: Detector = {
  id: 'aws_secret_access_key',
  label: 'AWS secret access key',
  severity: 'critical',
  defaultEnabled: true,
  scan(text) {
    const ids: Array<[number, number]> = []
    for (const m of text.matchAll(ACCESS_KEY_ID)) ids.push([m.index!, m.index! + m[0].length])
    if (ids.length === 0) return []
    const breaks: number[] = []
    for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) breaks.push(i)
    // how many line breaks are before p
    const line = (p: number): number => {
      let lo = 0
      let hi = breaks.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (breaks[mid]! < p) lo = mid + 1
        else hi = mid
      }
      return lo
    }
    const near = (from: number, to: number): boolean => to - from <= NEAR && line(to) - line(from) <= NEAR_LINES
    const out: RawMatch[] = []
    // The closest id before a value and the closest after it are the nearest in characters and
    // in lines, so only those two are looked at. ids[k] is the first id that ends after the value
    // starts; the values come in order, so k only moves forward.
    let k = 0
    for (const m of text.matchAll(SECRET)) {
      const start = m.index!
      const end = start + 40
      if (SHA1.test(m[0]) || QUERY_VALUE.test(text.slice(Math.max(0, start - 66), start))) continue
      while (k < ids.length && ids[k]![1] <= start) k++
      const before = ids[k - 1]
      const after = ids[k]
      const paired = (before !== undefined && near(before[1], start)) || (after !== undefined && (after[0] < end || near(end, after[0])))
      if (paired && !namedOtherwise(text, start)) out.push({ start, end, match: m[0] })
    }
    return out
  },
  fixtures: {
    positives: [
      'AKIAIOSFODNN7EXAMPLE secret=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      'ASIAJ4ZEXAMPLE7QABCD ' + 'a'.repeat(40),
      'AKIAIOSFODNN7EXAMPLE ' + 'Ab3dEf01'.repeat(5),
      'AKIAIOSFODNN7EXAMPLE\n\n\n' + 'Ab3dEf01'.repeat(5), // three lines below
      'Ab3dEf01'.repeat(5) + '\n\n\nAKIAIOSFODNN7EXAMPLE', // three lines above
      '{"AccessKeyId": "AKIAIOSFODNN7EXAMPLE", "SecretAccessKey": "' + 'Ab3dEf01'.repeat(5) + '"}', // aws iam create-access-key
      "new AWS.S3({ accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: '" + 'Ab3dEf01'.repeat(5) + "' })",
      'Access key ID,Secret access key\nAKIAIOSFODNN7EXAMPLE,' + 'Ab3dEf01'.repeat(5), // the console's CSV
      'username: AKIAIOSFODNN7EXAMPLE\npassword: ' + 'Ab3dEf01'.repeat(5),
    ],
    negatives: [
      'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', // lone secret, no access key id
      'AKIAIOSFODNN7EXAMPLE is only the key id here', // id present, no secret
      'nothing sensitive at all in this text line',
      'AKIAIOSFODNN7EXAMPLE\ncommit ' + '0f3a9c1b7e'.repeat(4), // a git commit next to a key id
      'AKIAIOSFODNN7EXAMPLE\n\n\n\n' + 'Ab3dEf01'.repeat(5), // four lines below
      'AKIAIOSFODNN7EXAMPLE ' + 'word '.repeat(90) + 'Ab3dEf01'.repeat(5), // 450 characters away
      'GET https://api.acme.io/v1/items?access_token=' + 'Ab3dEf01'.repeat(5) + '\naws_access_key_id = AKIAIOSFODNN7EXAMPLE', // a URL's parameter
      'LINEAR_API_KEY=lin_api_' + 'Ab3dEf01'.repeat(5) + '\nAWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE', // the tail of another token
      'AKIAIOSFODNN7EXAMPLE\nauth: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.' + 'Ab3dEf01'.repeat(5), // a JWT's signature
      'AKIAIOSFODNN7EXAMPLE ' + 'Ab3dEf01'.repeat(5) + '-v2', // the start of a longer word
      'COHERE_API_KEY=' + 'Ab3dEf01'.repeat(5) + '\nAWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE', // named as another key
      '{"token": "' + 'Ab3dEf01'.repeat(5) + '"}\n[default]\naws_access_key_id = AKIAIOSFODNN7EXAMPLE',
      'curl -H "Authorization: Bearer ' + 'Ab3dEf01'.repeat(5) + '" "$API"\n[default]\naws_access_key_id = AKIAIOSFODNN7EXAMPLE',
    ],
  },
}
