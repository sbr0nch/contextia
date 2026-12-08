import type { Detector, RawMatch } from '../types.js'
import { httpAuthHeader } from './http-auth-header.js'
import { secretAssignment } from './secret-assignment.js'
import { fromBase64, isCredentialPair, isSecretValue } from './_secret.js'

// A username and password stored as base64 of `user:password`, the way Docker's config.json
// (`"auth": "..."`), npm's `_auth=` and CI variables keep them. Base64 hides the password from
// the eye, not from anyone who decodes it. The value has to follow a name that says what it is
// (auth, basic, pass, cred, login, token, secret), decode to a printable pair whose user is a
// user name and whose password passes the same checks as a named one.
const NAMED =
  /(?:auth|basic|pass|cred|login|token|secret)[\w.-]{0,24}["']?[ \t]{0,3}[:=][ \t]{0,3}["']?([A-Za-z0-9+/]{12,1024}={0,2})(?![A-Za-z0-9+/=_-])/gi
const USER = /^[A-Za-z0-9._@+-]{1,64}$/

export const base64Credentials: Detector = {
  id: 'base64_credentials',
  label: 'Username and password in base64',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'Base64 is an encoding, not encryption: anyone can decode this username and password.',
  scan(text) {
    const out: RawMatch[] = []
    let taken: Set<number> | undefined
    for (const m of text.matchAll(NAMED)) {
      const run = m[1]!
      if (run.length % 4 !== 0) continue
      const decoded = fromBase64(run)!
      if (!isCredentialPair(decoded)) continue
      const colon = decoded.indexOf(':')
      if (!USER.test(decoded.slice(0, colon)) || !isSecretValue(decoded.slice(colon + 1), 8)) continue
      const start = m.index! + m[0].length - run.length
      // `Authorization: Basic ...` is http_auth_header's, `password: ...` secret_assignment's
      taken ??= new Set([...httpAuthHeader.scan(text), ...secretAssignment.scan(text)].map((x) => x.start))
      if (taken.has(start)) continue
      out.push({ start, end: start + run.length, match: run })
    }
    return out
  },
  fixtures: {
    positives: [
      '{"auths": {"registry.acme.io": {"auth": "ZGVwbG95OlRyNXg5IWFiUTI="}}}', // Docker config.json
      '//registry.acme.io/:_auth=Y2k6WmszcFE5d0x4N1J0MlZiOA==', // .npmrc
      'REGISTRY_LOGIN: Y2k6WmszcFE5d0x4N1J0MlZiOA==', // a CI variable
    ],
    negatives: [
      '"auth": "dXNlcm5hbWU6cGFzc3dvcmQ="', // username:password, the documentation example
      '"auth": "ZGVwbG95OnNob3J0"', // deploy:short, no password shape
      'Authorization: Basic ZGVwbG95OlRyNXg5IWFiUTI=', // http_auth_header reports this one
      'password: ZGVwbG95OlRyNXg5IWFiUTI=', // secret_assignment reports this one
      '"auth": "aGVsbG8gd29ybGQgMTIzNA=="', // "hello world 1234", no pair
      '"auth": "Zk3pQ9wLx7Rt2Vb8Nc4MaBcD"', // bytes, not text
      '"auth": "ZGVwbG95IHVzZXI6VHI1eDkhYWJRMg=="', // "deploy user:Tr5x9!abQ2", a space in the user
      '"auth": "ZGVwbG95OlRyNXg5IWFiUT"', // not a multiple of four
      'ZGVwbG95OlRyNXg5IWFiUTI=', // no name says what it is
    ],
  },
}
