import { describe, it, expect } from 'vitest'
import {
  fromBase64,
  isAboutWord,
  isDocExample,
  isKeyboardMash,
  isSecretName,
  isSecretValue,
  minLengthFor,
  words,
} from '../src/detectors/_secret.js'
import { secretAssignment } from '../src/detectors/secret-assignment.js'
import { httpAuthHeader } from '../src/detectors/http-auth-header.js'

// The judgement shared by the detectors that find a secret by its name (secret_assignment,
// http_auth_header, url_credential_param, password_in_text). Their fixtures cover the common
// paths; these cover every rule on its own.

describe('isSecretValue', () => {
  it.each([
    ['Tr5x9abQ2', 'letters and digits'],
    ['Zk3pQ9wLx7Rt2Vb8', 'a token'],
    ['ZkpQwLxRtVbN+cMaBcDe/FgH=', 'base64 without a digit'],
    ['eyJhbGciOi.eyJzdWIi.c2lnbmF0dXJl', 'a JWT, dotted like a member chain'],
    ['aGVsbG8gd29ybGQgMTIzNA==', 'base64 of text that does not name itself'],
    ['Zk3pQ9wLx7Rt2Vb8N', 'base64-shaped with a length base64 cannot have'],
    ['E/8TCf/D/xkWgBkQHhQZCRUWoJ8ZCAAf', 'random bytes in base64, with slashes like a path'],
    ['TWFpbGVyITdwYXNz', 'base64 of a password with a digit, the encoding without one'],
    ['test1234Zk9', 'starts like a test password and goes on'],
    ['Xk9#mQ2vadmin1', 'ends like a default password'],
    ['eyJhbGciOi.eyJzdWIi.t6mwpPpHpxXXXaVBEFcIBo', "a JWT whose signature has four x's in mixed case"],
  ])('accepts %s (%s)', (value) => {
    expect(isSecretValue(value)).toBe(true)
  })

  it.each([
    ['Tr5x9ab', 'too short'],
    ['Tr5x9 abQ2', 'a space'],
    ['your_key_1234', 'a placeholder'],
    ['abc${x}123', 'a template'],
    ['/home/user1/project', 'a path'],
    ['C:\\Users\\a1', 'a Windows path'],
    ['https://a.b/c1', 'a URL'],
    ['password123', 'names itself'],
    ['P4ssw0rd99', 'names itself, in leet'],
    ['TEST_ENCRYPTION_KEY1', 'a constant'],
    ['T1098.001', 'an identifier'],
    ['12345678', 'a number'],
    ['\\x01*\\x12\\xc1', 'escaped bytes'],
    ['s6BhdRkqt3', 'the RFC 6749 example'],
    ['++++++++++++++++', 'one character repeated'],
    ['options.cred1', 'a member chain'],
    ['bm90IG15IHJlYWwgcGFzc3dvcmQ=', 'base64 of "not my real password"'],
    ['ZXhhbXBsZSB2YWx1ZSAxMg==', 'base64 of "example value 12"'],
    ['abcdefghijkl', 'no digit and not base64'],
    ['projects/p1/secrets/db/versions/2', 'a resource name'],
    ['/home/user/proj/a1b2c3d4', 'a path in lower case, as long as base64 could be'],
    ['bWFpbGVyLWFscGhh', 'base64 of a word with no digit'],
    ['sk-xxxx1234xxxx', "a run of x's"],
    ['test1234', 'a test password'],
    ['qwerty123', 'a default password'],
    ['Admin2024', 'a default password, capitalised'],
    ['ghp_XXXXXXXXXXXX0', "a run of X's"],
  ])('rejects %s (%s)', (value) => {
    expect(isSecretValue(value)).toBe(false)
  })

  it('takes a minimum length', () => {
    expect(isSecretValue('Tr5x9abQ2', 16)).toBe(false)
    expect(isSecretValue('Tr5x9abQ2', 8)).toBe(true)
  })
})

describe('isDocExample', () => {
  it('knows the RFC and vendor documentation values', () => {
    expect(isDocExample('s6BhdRkqt3:gX1fBat3bV')).toBe(true)
    expect(isDocExample('AKIAIOSFODNN7EXAMPLE')).toBe(true)
    expect(isDocExample(`sk_${'test'}_4eC39HqLyjWDarjtT1zdp7dc`)).toBe(true) // Stripe's API reference
    expect(isDocExample(`pk_${'test'}_TYooMQauvdEDq54NiTphI7jx`)).toBe(true)
    expect(isDocExample('Zk3pQ9wLx7Rt2Vb8')).toBe(false)
  })
})

describe('isKeyboardMash', () => {
  it.each([
    ['sdf0o9823sjdfsdf', true],
    ['lsdkfol23w54jlksdef', true],
    ['0f3a9c1b7e2d4a5f8b6c9d0e1f2a3b4c', false], // hex: a quarter or less is home row
    ['5be53ddaadcaa762ed0dfdf2cffa688a', false], // hex with half its digits a, d or f: still hex
    ['dfsd0o9823sjkdfsdf', true], // typed, starting with letters hex also has
    ['zxcv9876qwer5432', false], // no home-row letter at all
    ['SDF0o9823sjdfsdf', false], // upper case: generated, not typed
  ])('%s -> %s', (value, expected) => {
    expect(isKeyboardMash(value)).toBe(expected)
  })
})

describe('words', () => {
  it.each([
    ['nextPageToken', ['next', 'page', 'token']],
    ['APIKey', ['api', 'key']],
    ['OPENAI_API_KEY', ['openai', 'api', 'key']],
    ['spring.datasource.password', ['spring', 'datasource', 'password']],
    ['pass word', ['password']],
    ['Pass-Word', ['password']],
    ['X-Auth-Token', ['x', 'auth', 'token']],
    ['__', []],
  ])('%s', (name, expected) => {
    expect(words(name)).toEqual(expected)
  })

  it('gives the same split for a name seen before, and after many other names', () => {
    expect(words('nextPageToken')).toBe(words('nextPageToken'))
    for (let i = 0; i < 5000; i++) words(`name${i}Token`)
    expect(words('nextPageToken')).toEqual(['next', 'page', 'token'])
    expect(words('name4999Token')).toEqual(['name4999', 'token'])
  })
})

describe('isSecretName', () => {
  it.each([
    'password', 'DB_PASSWORD', 'apiKey', 'api_key', 'secret_key_base', 'db_pass', 'user_pw', 'clientSecret',
    'refresh_token', 'credentials', 'salt', 'X-Auth-Token', 'passphrase',
  ])('%s holds a secret', (name) => {
    expect(isSecretName(name)).toBe(true)
  })

  it.each([
    '', '__', 'key', 'primary_key', 'cache_key', 'key_base', 'pass', 'pw', 'max_tokens', 'token_type', 'password_hash',
    'nextPageToken', 'clientToken', 'flag', 'public_key',
  ])('%s does not', (name) => {
    expect(isSecretName(name)).toBe(false)
  })
})

describe('isAboutWord', () => {
  it('knows the words that make a phrase about a secret', () => {
    expect(isAboutWord('Next')).toBe(true)
    expect(isAboutWord('max')).toBe(true)
    expect(isAboutWord('use')).toBe(false)
    expect(isAboutWord('Id')).toBe(false)
  })
})

describe('minLengthFor', () => {
  it('allows a short password but not a short token', () => {
    expect(minLengthFor('DB_PASSWORD')).toBe(8)
    expect(minLengthFor('db_pass')).toBe(8)
    expect(minLengthFor('api_token')).toBe(16)
    expect(minLengthFor('secret')).toBe(16)
  })
})

describe('fromBase64', () => {
  it('decodes standard and URL-safe base64', () => {
    expect(fromBase64('aGk=')).toBe('hi')
    expect(fromBase64('aGk')).toBe('hi')
    expect(fromBase64('-_8')).toBe(fromBase64('+/8'))
    expect(fromBase64('')).toBe('')
  })

  it('returns null for what is not base64', () => {
    expect(fromBase64('abcde')).toBeNull() // a length base64 cannot have
    expect(fromBase64('ab!d')).toBeNull()
  })
})

describe('secret_assignment reads only the text around its keywords', () => {
  it('finds assignments far apart, and one far from the start, exactly where they are', () => {
    const a = 'password: Tr5x9abQ2'
    const b = 'api_key = "Zk3pQ9wLx7Rt2Vb8"'
    const text = `${'lorem ipsum '.repeat(100)}${a}\n${'dolor sit amet '.repeat(100)}${b}\n`
    const found = secretAssignment.scan(text).map((m) => [m.match, text.slice(m.start, m.end)])
    expect(found).toEqual([
      ['Tr5x9abQ2', 'Tr5x9abQ2'],
      ['Zk3pQ9wLx7Rt2Vb8', 'Zk3pQ9wLx7Rt2Vb8'],
    ])
  })

  it('finds a name of the longest kind, 40 characters before its keyword', () => {
    const name = `${'a'.repeat(39)}_encryption_key`
    const text = `${'x '.repeat(300)}${name}: "Zk3pQ9wLx7Rt2Vb8"`
    expect(secretAssignment.scan(text).map((m) => m.match)).toEqual(['Zk3pQ9wLx7Rt2Vb8'])
  })
})

describe('secret_assignment and an ampersand in a bare value', () => {
  it('keeps the whole password: cutting at & left the rest of it in the clear', () => {
    expect(secretAssignment.scan('password: Tr5x9ab&Q2vault').map((m) => m.match)).toEqual(['Tr5x9ab&Q2vault'])
    expect(secretAssignment.scan('pass word : Tr5x9&abQ2&&x').map((m) => m.match)).toEqual(['Tr5x9&abQ2&&x'])
  })

  it('stops at an & that starts another name=value, as in a URL fragment', () => {
    const text = '#access_token=Zk3pQ9wLx7Rt2Vb8Nc4M&token_type=bearer&expires_in=3600'
    expect(secretAssignment.scan(text).map((m) => m.match)).toEqual(['Zk3pQ9wLx7Rt2Vb8Nc4M'])
  })
})

describe('secret_assignment and the ways config files name a password', () => {
  const values = (text: string) => secretAssignment.scan(text).map((m) => m.match)

  it('reads the words of a name joined by dots, as Java properties write them', () => {
    expect(values('stripe.api.key=Zk3pQ9wLx7Rt2Vb8Nc4M')).toEqual(['Zk3pQ9wLx7Rt2Vb8Nc4M'])
    expect(values('aws.secret.access.key: Zk3pQ9wLx7Rt2Vb8Nc4M')).toEqual(['Zk3pQ9wLx7Rt2Vb8Nc4M'])
  })

  it('reads a bare `pass` as the password right after a user name, and not alone', () => {
    expect(values("auth: { user: 'ops@acme.io', pass: 'Tr5x9abQ2' }")).toEqual(['Tr5x9abQ2'])
    expect(values('[smtp]\nuser = "mailer"\npass = "Tr5x9abQ2"')).toEqual(['Tr5x9abQ2'])
    // Alone, `pass` is as often a count or a flag (`pass: 3` in a test report). A password under
    // it is missed: a trade, not a rule that it is never one.
    expect(values('pass: Tr5x9abQ2')).toEqual([])
    expect(values("{ user: 'app', bypass: 'Tr5x9abQ2' }")).toEqual([]) // a name that only ends in pass
    expect(values('username: app\n' + 'x'.repeat(130) + '\npass: Tr5x9abQ2')).toEqual([]) // the user too far above
  })

  it('reads the password of a .netrc entry, on one line or several', () => {
    expect(values('machine db.acme.io login deploy password Tr5x9abQ2')).toEqual(['Tr5x9abQ2'])
    expect(values('machine api.acme.io\n  login deploy\n  password Tr5x9abQ2\n')).toEqual(['Tr5x9abQ2'])
    expect(values('default login anonymous password Tr5x9abQ2')).toEqual(['Tr5x9abQ2'])
    expect(values('machine ftp.acme.io login anonymous password ops@acme.io')).toEqual([]) // the custom for anonymous
  })
})

describe('http_auth_header and curl', () => {
  const values = (text: string) => httpAuthHeader.scan(text).map((m) => [m.match, text.slice(m.start, m.end)])

  it('reports the password of `curl -u user:password`, so the user stays readable', () => {
    expect(values('curl -u "deploy:Tr5x9!abQ" "$API/upload"')).toEqual([['Tr5x9!abQ', 'Tr5x9!abQ']])
    expect(values("curl -sS --user 'api:Zk3pQ9wLx7Rt2Vb8' https://api.acme.io")).toEqual([['Zk3pQ9wLx7Rt2Vb8', 'Zk3pQ9wLx7Rt2Vb8']])
    expect(values('curl -udeploy:Tr5x9abQ2 https://api.acme.io')).toEqual([['Tr5x9abQ2', 'Tr5x9abQ2']])
    // in a sentence, the full stop is the sentence's
    expect(values('run curl -u deploy:Tr5x9abQ2.')).toEqual([['Tr5x9abQ2', 'Tr5x9abQ2']])
    expect(values('(run curl -u deploy:Tr5x9abQ2).')).toEqual([['Tr5x9abQ2', 'Tr5x9abQ2']])
    // quoted, every character up to the quote is the password's
    expect(values("curl -u 'deploy:Tr5x9abQ2.' https://api.acme.io")).toEqual([['Tr5x9abQ2.', 'Tr5x9abQ2.']])
  })

  it('reports the user when it is the key and the password is empty', () => {
    expect(values('curl https://api.acme.io/v1/charges -u Zk3pQ9wLx7Rt2Vb8Nc4M:')).toEqual([['Zk3pQ9wLx7Rt2Vb8Nc4M', 'Zk3pQ9wLx7Rt2Vb8Nc4M']])
    expect(values('curl -u "Zk3pQ9wLx7Rt2Vb8Nc4M:" https://api.acme.io')).toEqual([['Zk3pQ9wLx7Rt2Vb8Nc4M', 'Zk3pQ9wLx7Rt2Vb8Nc4M']])
  })

  it('reads the option in the curl command it belongs to, across continued lines', () => {
    expect(values('curl -X POST https://api.acme.io \\\n  -u api:Tr5x9abQ2')).toEqual([['Tr5x9abQ2', 'Tr5x9abQ2']])
    expect(values('curl.exe -X POST https://api.acme.io ^\r\n  -u api:Tr5x9abQ2')).toEqual([['Tr5x9abQ2', 'Tr5x9abQ2']])
    // `-u user:group` belongs to docker here, and curl is another command
    expect(values('curl -fsS https://api.acme.io/health\ndocker run -u app:Tr5x9abQ2 alpine id')).toEqual([])
    expect(values('\ndocker exec -u app:Tr5x9abQ2 web sh # then curl it')).toEqual([])
    // a backtick elsewhere does not continue a line that does not end in one
    expect(values('Run `curl` against the health URL first.\ndocker run -u app:Tr5x9abQ2 alpine id')).toEqual([])
  })

  it('leaves variables, the documentation pair and a missing password alone', () => {
    expect(values('curl -u "$USER:$PASSWORD" https://api.acme.io')).toEqual([])
    expect(values('curl -u admin:password https://api.acme.io')).toEqual([])
    expect(values('curl -u deploy https://api.acme.io')).toEqual([])
    expect(values('curl -u Zk3pQ9wLx7: https://api.acme.io')).toEqual([]) // a short user is not a key
  })
})

describe('secret_assignment and test passwords', () => {
  const values = (text: string) => secretAssignment.scan(text).map((m) => m.match)

  it('leaves the password of a test setup alone, and keeps one someone chose', () => {
    expect(values('services:\n  db:\n    environment:\n      POSTGRES_PASSWORD: test1234')).toEqual([])
    expect(values('DB_PASSWORD: admin123')).toEqual([])
    expect(values('password: secret123')).toEqual([])
    expect(values('POSTGRES_PASSWORD: Tr0ub4dor3x')).toEqual(['Tr0ub4dor3x'])
    expect(values(`stripe.api_key = "sk_${'test'}_4eC39HqLyjWDarjtT1zdp7dc"`)).toEqual([])
  })
})
