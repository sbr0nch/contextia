import type { Detector, RawMatch } from '../types.js'
import { isCredentialPair, isDefaultPassword, isPlaceholder } from './_secret.js'

// scheme://[user]:password@host, a connection string carrying inline credentials.
//
// Same language as /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]*:[^\s:@/]+@[^\s/]+/gi, found without
// letting the regex engine rescan. Run as one regex, every word boundary inside "a.a.a.a"
// walks the run looking for "://": quadratic, 3.6 s on 80 KB. A cap on the scheme would fix
// the time but lose a URL glued to a long word. So: walk the "://" sites, look back over the
// scheme once, and match only the credentials and host forward.
const TAIL = /[^\s:@/]*:[^\s:@/]+@[^\s/]+/y
const SCHEME = /[A-Za-z0-9+.-]/
const LETTER = /[A-Za-z]/
const WORD = /[A-Za-z0-9_]/

const isWord = (c: string | undefined): boolean => c !== undefined && WORD.test(c)

// A password that stands for one: a variable a compose file or a shell fills in
// (`postgres://app:${POSTGRES_PASSWORD}@db`, `:$DB_PASS@`, `%DB_PASS%` on Windows), a template
// (`{{ .Values.pw }}`, `%(password)s`, `<password>`), a mask a log prints (`:****@`), or what
// documentation writes there (`your_password`, `example`, `changeme`).
const STAND_IN = /^(?:\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*|\{\{.*\}\}|%\([^)]*\)s|%[A-Za-z_][A-Za-z0-9_]*%|<[^>]*>|\*{3,}|x{3,})$/i
// A password in a URL starts with a percent escape (`%40` for `@`) as with any other character;
// isPlaceholder takes a leading `%` for a template.
const ESCAPED = /^%[0-9A-Fa-f]{2}/

function standsIn(password: string): boolean {
  return STAND_IN.test(password) || (!ESCAPED.test(password) && isPlaceholder(password))
}

// A weak password: a default (`test1234`, `password`, `secret`), the user name again
// (`postgres:postgres`, `root:root`, what the image sets) or the documentation pair
// (`user:password`, `foo:bar`). At an address a development setup or documentation uses (this
// machine, a compose service, which has no dot in its name, or a domain reserved for examples) it
// is that setup's. At any other address it is a password in use, however weak:
// `redis://:password@10.0.0.1:6379`.
const LOCAL_HOST =
  /^(?:[A-Za-z][\w-]*|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|host\.docker\.internal|(?:[\w-]+\.)*(?:example\.(?:com|net|org)|example|test|invalid|localhost|local))$/i
const HOST = /^(?:\[[^\]]*\]|[^:/?#,]*)/

function isWeak(user: string, password: string): boolean {
  return isDefaultPassword(password) || user.toLowerCase() === password.toLowerCase() || (user !== '' && !isCredentialPair(`${user}:${password}`))
}

/** True when a connection string (`scheme://user:password@host...`) carries a password in use. */
function carriesPassword(url: string): boolean {
  const credentials = url.slice(url.indexOf('://') + 3)
  // the password runs from the first ':' to the first '@': neither can be inside it
  const colon = credentials.indexOf(':')
  const sign = credentials.indexOf('@')
  const user = credentials.slice(0, colon)
  const password = credentials.slice(colon + 1, sign)
  if (standsIn(password)) return false
  return !isWeak(user, password) || !LOCAL_HOST.test(HOST.exec(credentials.slice(sign + 1))![0])
}

/** Every `scheme://user:password@host` in `text`, whatever the password: the regex's language. */
export function connectionStrings(text: string): RawMatch[] {
  const out: RawMatch[] = []
  let from = 0 // where to look for the next "://"
  for (let at = text.indexOf('://', from); at !== -1; at = text.indexOf('://', from)) {
    // The previous match ends at a '/' or whitespace, which the scheme class excludes, so
    // this walk can never reach back into it.
    let run = at
    while (run > 0 && SCHEME.test(text[run - 1]!)) run--
    // the earliest start the regex would have taken: a letter on a word boundary
    let start = run
    while (start < at && !(LETTER.test(text[start]!) && isWord(text[start - 1]) === false)) start++
    TAIL.lastIndex = at + 3
    const m = start < at ? TAIL.exec(text) : null
    if (m === null) {
      from = at + 3
      continue
    }
    const end = at + 3 + m[0].length
    out.push({ start, end, match: text.slice(start, end) })
    from = end
  }
  return out
}

export const dbConnectionString: Detector = {
  id: 'db_connection_string',
  label: 'Connection string with credentials',
  severity: 'critical',
  defaultEnabled: true,
  scan: (text) => connectionStrings(text).filter((m) => carriesPassword(m.match)),
  fixtures: {
    positives: [
      'postgres://admin:s3cret@db.example.com:5432/app',
      'mongodb://user:pass@cluster0.mongodb.net',
      'redis://:password@10.0.0.1:6379',
      'postgres://app:Xk9#mQ2vL8pR@db', // a real password, at a compose service
      'postgres://app:%40Xk9mQ2vL8pR@db.internal:5432/app', // percent-encoded
      'postgres://postgres:postgres@prod-db.c9x.eu-west-1.rds.amazonaws.com/app', // a default, in use
    ],
    negatives: [
      'https://example.com/path', // no inline credentials
      'postgres://localhost:5432/db', // host:port, no user:pass@
      'just a sentence, not a url',
      'DATABASE_URL=postgres://app:${POSTGRES_PASSWORD}@db:5432/app', // a variable the compose file fills in
      'redis://:$REDIS_PASSWORD@cache:6379/0', // a shell variable
      'connecting to postgres://app:****@db.internal:5432/app', // masked in a log
      'mongodb://{{.Values.user}}:{{.Values.password}}@mongo:27017', // a Helm template
      'postgres://app:%DB_PASS%@db:5432/app', // a Windows variable
      'mysql://root:example@db/app', // what a compose example writes
      'DATABASE_URL=postgres://postgres:postgres@localhost:5432/app', // the image's default, on this machine
      'postgresql://user:password@host/db', // the documentation's
      'redis://:password@redis:6379', // a compose service
      'mongodb://admin:test1234@mongo.test:27017', // a test password at a test domain
    ],
  },
}
