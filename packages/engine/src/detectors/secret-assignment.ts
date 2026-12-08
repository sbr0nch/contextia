import type { Detector, RawMatch } from '../types.js'
import { envSecret } from './env-secret.js'
import { httpAuthHeader } from './http-auth-header.js'
import { isAboutWord, isKeyboardMash, isSecretName, isSecretValue, minLengthFor } from './_secret.js'

// A secret assigned to a name that says it is one, in the syntaxes env_secret's KEY=value does
// not read: JSON and YAML (`"password": "..."`, `password: ...`), code (`const apiKey = "..."`,
// `openai.api_key = "..."`, `Client(api_key="...")`), Java properties
// (`spring.datasource.password=...`), connection strings (`;Password=...;`), PHP `define()`,
// XML elements and .NET `<add key="..." value="...">`. The name decides (see isSecretName in
// _secret.ts), then the value has to look like secret material (isSecretValue).
//
// Spacing is tolerated: `API_KEY = value`, `password : value`, `api key: value`, `pass word: value`.

// The words of a compound may be joined by a dot, as Java properties and Spring write them:
// `stripe.api.key`, `aws.secret.access.key`.
const KEYWORD =
  'pass(?:[ _-]?word|wd|phrase|code)?|pwd|secret|token|api[ _.-]?key|access[ _.-]?key|private[ _.-]?key|auth[ _.-]?key|' +
  'signing[ _.-]?key|encryption[ _.-]?key|master[ _.-]?key|client[ _.-]?secret|credentials?|salt'
const NAME = `[A-Za-z0-9_.-]{0,40}(?:${KEYWORD})[A-Za-z0-9_.-]{0,40}`
// The name starts where an identifier can start; a lookbehind, so the regex only tries the
// positions that begin a name and stays linear on keyword-dense text (`tokentoken...`).
const ASSIGN = new RegExp(
  `(?<![A-Za-z0-9_.$@-])(["']?)(${NAME})\\1([ \\t]{0,3}(?::=|=>|[:=](?!=))[ \\t]{0,3})` +
    // A bare value may hold `&` (`password: Tr0ub&4dor`): cutting there left the rest of the
    // password in the clear. It ends at an `&` that starts another `name=`, as in a URL.
    `(?:"([^"\\r\\n]{1,256})"|'([^'\\r\\n]{1,256})'|\`([^\`\\r\\n]{1,256})\`|((?:[^\\s"'\`,;(){}\\[\\]<>|&]|&(?![A-Za-z_][\\w.-]{0,40}=)){1,256}))`,
  'gi',
)
// PHP: define('DB_PASSWORD', '...'), as in wp-config.php. Salts there may hold spaces.
const DEFINE = /\bdefine[ \t]{0,3}\([ \t]{0,3}(["'])([A-Za-z0-9_]{1,64})\1[ \t]{0,3},[ \t]{0,3}(["'])([^"'\r\n]{1,256})\3/g
// WordPress's eight keys and salts are 64 characters drawn from letters, digits and punctuation,
// so about one in ten starts with or holds what a template would (`[`, `{`, `%(`, `${`), and
// isSecretValue reads those as placeholders. Under these names, at that length, with every kind
// of character, it is the salt. The sample file's "put your unique phrase here" is none of that.
const WP_SALT_NAME = /^(?:(?:SECURE_)?AUTH|LOGGED_IN|NONCE)_(?:KEY|SALT)$/
function isWordPressSalt(name: string, value: string): boolean {
  return WP_SALT_NAME.test(name) && value.length === 64 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value) && /[^\w\s]/.test(value)
}
// <password>...</password>
const XML = /<([A-Za-z][\w.:-]{0,63})>([^<\s]{1,256})<\/\1>/g
// .NET appSettings: <add key="ApiKey" value="..." />
const ADD = /<add[ \t]+key[ \t]*=[ \t]*"([^"\r\n]{1,80})"[ \t]+value[ \t]*=[ \t]*"([^"\r\n]{1,256})"/gi

// An unquoted value that is code: followed by a call or an index (`getPassword(x)`, `tokens[i]`),
// or an identifier assigned with ` = ` after something else on its line (`  let secret = key2;`,
// `    pwd = key2`). An identifier-shaped value stays when the line starts with its name (an INI
// file's `password = Tr5x9abQ2`) or the `=` has no spaces (`;Password=Tr5x9abQ2;`, properties).
function isCodeAssignment(text: string, nameStart: number, separator: string, valueStart: number, value: string): boolean {
  if (/[([]/.test(text[valueStart + value.length] ?? '')) return true
  if (!/^[A-Za-z_$][\w$]*$/.test(value) || !/[ \t]=|=[ \t]/.test(separator)) return false
  // the name starts its line when a line break is right before it (looking further back for one
  // would cost the whole text on every match in text without line breaks)
  return nameStart > 0 && text[nameStart - 1] !== '\n'
}

// `pass` and `pw` alone say little (`pass: 3` in a test report), so isSecretName wants a qualifier
// (`db_pass`). Right after a user name they are the password: `{ user: 'app', pass: '...' }`, the
// way nodemailer and many JSON configs write it.
const BARE_PASS = /^(?:pass|pw)$/i
const USER_BEFORE = /(?:^|[^\w-])["']?(?:user(?:name)?|login)["']?[ \t]{0,3}[:=]/i

function isPasswordAfterUser(text: string, nameStart: number, name: string): boolean {
  return BARE_PASS.test(name) && USER_BEFORE.test(text.slice(Math.max(0, nameStart - 120), nameStart))
}

// A .netrc entry: `machine api.acme.io login deploy password ...`, on one line or several.
const NETRC = /\b(?:machine[ \t]+[^\s]{1,253}|default)\s{1,40}login[ \t]+[^\s]{1,256}\s{1,40}password[ \t]+([^\s]{1,256})/g

// "Next page token: ...": in a phrase, the word just before the name says what it is.
function isAboutTheSecret(text: string, nameStart: number): boolean {
  const before = /([A-Za-z]+) $/.exec(text.slice(Math.max(0, nameStart - 30), nameStart))
  return before !== null && isAboutWord(before[1]!)
}

// The value checks, with the shortest length the name allows; a token typed on the home row is
// documentation's (see isKeyboardMash).
function holdsSecret(name: string, value: string): boolean {
  const min = minLengthFor(name)
  return isSecretValue(value, min) && !(min > 8 && isKeyboardMash(value))
}

// Every name ASSIGN reads holds one of these words, and a match reaches at most 52 characters
// before its word (a quote and a 40-character prefix) and 371 after it (the rest of the name, the
// separator and a quoted 256-character value). So ASSIGN only sees the text around each word,
// BEFORE characters before it and AFTER after it: most text holds none of the words, and a
// minified bundle holds them in a few places. No match can start in the first 12 characters of a
// span, so the lookbehind, which cannot see before the span, decides nothing there.
const KEYWORD_HIT = /pass|pwd|secret|token|key|credential|salt/gi
const BEFORE = 64
const AFTER = 400

function* keywordSpans(text: string): Generator<[number, number]> {
  KEYWORD_HIT.lastIndex = 0
  let start = 0
  let end = -1 // no span open
  for (let k = KEYWORD_HIT.exec(text); k !== null; k = KEYWORD_HIT.exec(text)) {
    // the separator follows the name: at most 68 characters after the word (the rest of the
    // keyword, a 40-character suffix, a quote, spaces). A word in a sentence has none.
    if (!/[:=]/.test(text.slice(k.index, k.index + 80))) continue
    const from = Math.max(0, k.index - BEFORE)
    // a span that overlaps the open one extends it
    if (from > end) {
      if (end !== -1) yield [start, end]
      start = from
    }
    end = Math.min(text.length, k.index + AFTER)
  }
  if (end !== -1) yield [start, end]
}

function push(out: RawMatch[], start: number, value: string): void {
  out.push({ start, end: start + value.length, match: value })
}

export const secretAssignment: Detector = {
  id: 'secret_assignment',
  label: 'Secret assigned in code or config',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'A value assigned to a password, token or key in code or config is usually the real credential.',
  scan(text) {
    const out: RawMatch[] = []
    // KEY=value lines are env_secret's and `"X-Api-Key": ...` is http_auth_header's; reporting
    // them twice would only add noise. Computed on the first candidate, so text without one
    // costs nothing more.
    let taken: Set<number> | undefined
    for (const [spanStart, spanEnd] of keywordSpans(text)) {
      for (const m of text.slice(spanStart, spanEnd).matchAll(ASSIGN)) {
        const at = spanStart + m.index!
        const before = text[at - 1]
        if (before === '?' || before === '&') continue // a URL parameter: url_credential_param's
        if (!(isSecretName(m[2]!) || isPasswordAfterUser(text, at + m[1]!.length, m[2]!)) || isAboutTheSecret(text, at)) continue
        const bare = m[7]
        // {"token": TEST_DATA_BASE64}: a quoted name with a bare identifier is a dict entry holding a variable
        if (m[1] !== '' && bare !== undefined && /^[A-Za-z_$][\w$]*$/.test(bare)) continue
        const value = m[4] ?? m[5] ?? m[6] ?? bare!
        const start = at + m[0].length - value.length - (bare === undefined ? 1 : 0)
        taken ??= new Set([...envSecret.scan(text), ...httpAuthHeader.scan(text)].map((x) => x.start))
        if (taken.has(start)) continue
        if (bare !== undefined && isCodeAssignment(text, at + m[1]!.length, m[3]!, start, bare)) continue
        // a sentence's full stop after a bare value is not part of it, unless the value needs it
        const trimmed = bare === undefined ? value : value.replace(/\.+$/, '')
        if (trimmed !== value && holdsSecret(m[2]!, trimmed)) push(out, start, trimmed)
        else if (holdsSecret(m[2]!, value)) push(out, start, value)
      }
    }
    for (const m of text.matchAll(DEFINE)) {
      const value = m[4]!
      // a salt may hold spaces; the rest of the checks still apply
      if (!isSecretName(m[2]!) || !(isWordPressSalt(m[2]!, value) || holdsSecret(m[2]!, value.replace(/ /g, '_')))) continue
      push(out, m.index! + m[0].length - value.length - 1, value)
    }
    for (const m of text.matchAll(NETRC)) {
      const value = m[1]!
      if (holdsSecret('password', value)) push(out, m.index! + m[0].length - value.length, value)
    }
    for (const m of text.matchAll(XML)) {
      if (!isSecretName(m[1]!) || !holdsSecret(m[1]!, m[2]!)) continue
      push(out, m.index! + m[1]!.length + 2, m[2]!)
    }
    for (const m of text.matchAll(ADD)) {
      if (!isSecretName(m[1]!) || !holdsSecret(m[1]!, m[2]!)) continue
      push(out, m.index! + m[0].length - m[2]!.length - 1, m[2]!)
    }
    return out.sort((a, b) => a.start - b.start)
  },
  fixtures: {
    positives: [
      '{"user": "admin", "password": "Tr5x9!abQ"}', // JSON
      'database:\n  password: Tr5x9abQ2', // YAML
      'kind: Secret\ndata:\n  password: VHJhQjNkRTUheDk=', // a Kubernetes secret: base64, no digit
      'password: Tr5x9ab.', // a password that ends in a full stop
      'const apiKey = "Zk3pQ9wLx7Rt2Vb8";', // JavaScript
      'openai.api_key = "Zk3pQ9wLx7Rt2Vb8Nc4M"', // Python attribute
      'client = Mistral(api_key="Zk3pQ9wLx7Rt2Vb8")', // keyword argument
      'spring.datasource.password=Tr5x9abQ2', // Java properties
      'Server=db;Database=app;User Id=sa;Password=Tr5x9abQ2;', // ADO.NET connection string
      "define( 'DB_PASSWORD', 'Tr5x9abQ2' );", // wp-config.php
      '<datasource><password>Tr5x9abQ2</password></datasource>', // XML
      '<add key="ApiKey" value="Zk3pQ9wLx7Rt2Vb8" />', // .NET appSettings
      'api key: Zk3pQ9wLx7Rt2Vb8', // a space inside the name
      'pass word : Tr5x9abQ2', // spaces around the separator
      'client_secret => "Zk3pQ9wLx7Rt2Vb8"', // PHP/Ruby hash
      'token := "Zk3pQ9wLx7Rt2Vb8"', // Go
      'password: Tr5x9ab&Q2vault', // an ampersand inside an unquoted password
      `define( 'AUTH_KEY', '[${'#zh8>fB^'.repeat(7)}.|j2.0<' );`, // a WordPress salt that starts like a placeholder
      `define('NONCE_SALT', 'u@g#~4DJ${'%(z@^y=&'.repeat(7)}');`, // and one that holds `%(`
      'stripe.api.key=Zk3pQ9wLx7Rt2Vb8Nc4M', // Java properties, the words joined by dots
      "auth: { user: 'ops@acme.io', pass: 'Tr5x9abQ2' }", // nodemailer
      '{"user": "app", "pass": "Tr5x9!abQ"}',
      'machine db.acme.io login deploy password Tr5x9abQ2', // .netrc
      'machine api.acme.io\n  login deploy\n  password Tr5x9abQ2',
    ],
    negatives: [
      '"max_tokens": 4096', // a count
      '"prompt_tokens": 12345678', // a count, and the name is about tokens
      'token_type: Bearer', // a type, not the token
      'password: ${DB_PASSWORD}', // a placeholder
      '"password": "{{ vault_db_password }}"', // a template
      'apiKey: process.env.API_KEY', // a reference, not a value
      'secretName: my-app-secret-2', // the name of a secret
      'password = getPassword(user1)', // a call
      'password_hash: "$2b$12$abcdefghijklmnopqrstuv"', // a hash, and a placeholder-shaped value
      'PWD: /home/user1/project', // a path
      '"password": "your_password_here"', // documentation
      'nextPageToken: CiAKGjBpNDd2Nmp2Zml2cXRwYjBpOXA3', // pagination
      'DB_PASSWORD=Tr5x9abQ2', // env_secret reports this line
      'https://api.example.com/v1?api_key=Zk3pQ9wLx7Rt2Vb8', // url_credential_param reports this one
      "define( 'WP_DEBUG', 'true1234' );", // a setting, not a secret
      '<add key="Theme" value="dark-2024-blue" />', // a setting
      '<token_type>Bearer123</token_type>', // a type
      'password: required', // a word
      'token = tokens[i3]', // an index: code
      '"password"===e.type', // a comparison
      'credentials: options?.credentials,', // a reference
      '    token = _step18.value', // a reference inside code
      '  let secret = key2;', // a variable inside code
      '--secret=projects/my-project/secrets/my-secret/versions/2', // a resource name
      '--root-password=password123', // a documentation example that names itself
      "'secret': 'V1SecretVolumeSource',", // a type name
      'ADDITIONAL_CLOUD_CREDENTIALS: T1098.001', // an identifier
      'Next page token: eav1OzQB0OM8rLdGXOEsyQWSG', // the words before the name say what it is
      '"token": TEST_DATA_BASE64,', // a dict entry holding a variable
      'generateConsistencyToken:\\x01*\\x12\\xc1\\x01', // escaped bytes in generated code
      'encryption_key=TEST_ENCRYPTION_KEY1)', // a constant passed by name
      'private_key: PKCS7PrivateKeyTypes,', // a type annotation
      '<clientToken>XqJIt1342112125076</clientToken>', // an idempotency token
      "'access_token': 'sdlfkj452',", // too short for a token: documentation's keyboard mash
      'conn.proxy_pass="p4ssw0rd"', // the leet spelling tests use
      "'oauth_token': 'sdf0o9823sjdfsdf',", // typed on the home row: documentation's
      "password: 'bm90IG15IHJlYWwgcGFzc3dvcmQ='", // base64 of "not my real password"
      '"refresh-token": "Zk3pQ9wLx7Rt2Vb8Nc4M"', // http_auth_header reports this one
      "define( 'AUTH_KEY',         'put your unique phrase here' );", // wp-config-sample.php
      `define( 'AUTH_KEY', '[${'x'.repeat(62)}]' );`, // filler of the right length
      `define( 'WP_CACHE_KEY_SALT', '[${'#zh8>fB^'.repeat(7)}.|j2.0<' );`, // not one of the eight names
      '{"user": "app", "pass": true}',
      'machine api.acme.io login deploy password $NETRC_PASSWORD', // a variable
    ],
  },
}
