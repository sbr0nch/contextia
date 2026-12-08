import { describe, it, expect } from 'vitest'
import { detect } from '../src/detect.js'
import { redact } from '../src/redact.js'
import { validPhrase } from '../src/detectors/seed-phrase.js'
import { BIP39 } from '../src/detectors/_bip39.js'
import { sha256 } from '../src/detectors/_sha256.js'
import { EXPIRED_BEFORE, expiresAt } from '../src/detectors/url-credential-param.js'
import { NAMED_AFTER, NAMED_BEFORE } from '../src/detectors/vendor-named.js'
import { nirValid, spainIdValid, steuerIdValid } from '../src/detectors/europe.js'
import { PERSONAL_DATA, detectorsById } from '../src/index.js'

// The detectors added after the corpus check: what each reports, where, and what it leaves alone.

const found = (text: string, type: string, config = {}) =>
  detect(text, config).filter((f) => f.type === type).map((f) => text.slice(f.start, f.end))
const only = (type: string) => ({ enabledDetectors: [type] })
const MIXED40 = 'Zk3pQ9wLx7'.repeat(4)
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

describe('sha256', () => {
  it('matches the FIPS 180-4 examples', () => {
    const bytes = (s: string) => new Uint8Array([...s].map((c) => c.charCodeAt(0)))
    expect(hex(sha256(bytes('')))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
    expect(hex(sha256(bytes('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
    // two blocks: the length no longer fits after the data in the first
    expect(hex(sha256(bytes('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    )
  })
})

describe('seed_phrase', () => {
  const ids = (phrase: string) => phrase.split(' ').map((w) => BIP39.get(w)!)

  it('reads the 2048-word list in order', () => {
    expect(BIP39.size).toBe(2048)
    expect(BIP39.get('abandon')).toBe(0)
    expect(BIP39.get('zoo')).toBe(2047)
  })

  it('checks the checksum for every length', () => {
    expect(validPhrase(ids('legal winner thank year wave sausage worth useful legal winner thank yellow'))).toBe(true)
    expect(validPhrase(ids('legal winner thank year wave sausage worth useful legal winner thank year'))).toBe(false)
    // 15, 18 and 21 words: the BIP39 test vectors for entropy 80...
    expect(validPhrase(ids('letter advice cage absurd amount doctor acoustic avoid letter advice cage absurd amount doctor acoustic avoid letter always'))).toBe(true)
    expect(validPhrase(ids('zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo vote'))).toBe(true)
  })

  it('reports the phrase itself, numbered, one per line or in capitals', () => {
    const words = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ')
    const numbered = words.map((w, i) => `${i + 1}. ${w}`).join('\n')
    // from the first word to the last: the number in front of the first is not part of it
    expect(found(`Backup:\n${numbered}\nkeep it safe`, 'seed_phrase')).toEqual([numbered.slice('1. '.length)])
    expect(found(words.join(', ').toUpperCase(), 'seed_phrase')).toEqual([words.join(', ').toUpperCase()])
  })

  it('finds a phrase after list words that are not part of it, and two phrases in a row', () => {
    const a = 'legal winner thank year wave sausage worth useful legal winner thank yellow'
    const b = 'letter advice cage absurd amount doctor acoustic avoid letter advice cage above'
    expect(found(`able ${a}`, 'seed_phrase')).toEqual([a])
    expect(found(`${a} ${b}`, 'seed_phrase')).toEqual([a, b])
  })

  it('does not read words joined by letters, or a longer word, as one phrase', () => {
    const a = 'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(' ')
    expect(found(a.join(' and '), 'seed_phrase')).toEqual([])
    expect(found([...a.slice(0, 6), 'yearning', ...a.slice(6)].join(' '), 'seed_phrase')).toEqual([])
  })
})

describe('session_cookie', () => {
  it('reports the session value only, so the header stays readable', () => {
    const text = 'Cookie: lang=it; sessionid=k3pq7wlx9m2x5zrt4b8n; csrftoken=Zk3pQ9wLx7Rt2Vb8Nc4M'
    expect(found(text, 'session_cookie')).toEqual(['k3pq7wlx9m2x5zrt4b8n'])
    expect(redact(text, detect(text, only('session_cookie')))).toBe(
      'Cookie: lang=it; sessionid=⟨redacted:session_cookie⟩; csrftoken=Zk3pQ9wLx7Rt2Vb8Nc4M',
    )
  })

  it('reads every cookie of a curl -b argument and the first of a Set-Cookie header', () => {
    expect(found("curl -b 'theme=dark; user_session=Zk3pQ9wLx7Rt2Vb8Nc4M; auth_token=k3pq7wlx9m2x5zrt4b8n' https://a.io", 'session_cookie')).toEqual([
      'Zk3pQ9wLx7Rt2Vb8Nc4M',
      'k3pq7wlx9m2x5zrt4b8n',
    ])
    expect(found('Set-Cookie: laravel_session=Zk3pQ9wLx7Rt2Vb8Nc4M; Path=/; Secure', 'session_cookie')).toEqual(['Zk3pQ9wLx7Rt2Vb8Nc4M'])
  })

  it('reports each cookie it is given, in a curl header or a -b argument', () => {
    const text = "curl -H 'Cookie: sid=Zk3pQ9wLx7Rt2Vb8Nc4M' -b 'sid=Zk3pQ9wLx7Rt2Vb8Nc4M' https://a.io"
    expect(found(text, 'session_cookie')).toHaveLength(2)
    expect(found('Cookie: sid=Zk3pQ9wLx7Rt2Vb8Nc4M', 'session_cookie')).toHaveLength(1)
  })

  it('leaves analytics, consent and broken encodings alone', () => {
    expect(found('Cookie: _ga_ABC123=GS1.1.1700000000.1.1.1700000000.0.0.0; consent=Zk3pQ9wLx7Rt2Vb8Nc4M', 'session_cookie')).toEqual([])
    expect(found('Cookie: session=%E0%A4%A', 'session_cookie')).toEqual([])
    expect(found('Cookie: =Zk3pQ9wLx7Rt2Vb8Nc4M', 'session_cookie')).toEqual([])
  })
})

describe('signed URLs that have expired', () => {
  it('reads the expiry of each kind of signed URL', () => {
    expect(expiresAt('?Expires=1258237200&Signature=x')).toBe(1258237200)
    expect(expiresAt('?X-Amz-Date=20230102T030405Z&X-Amz-Expires=3600')).toBe(Date.UTC(2023, 0, 2, 3, 4, 5) / 1000 + 3600)
    expect(expiresAt('&X-Goog-Date=20230102T030405Z&X-Goog-Expires=60')).toBe(Date.UTC(2023, 0, 2, 3, 4, 5) / 1000 + 60)
    expect(expiresAt('sp=r&amp;se=2023-12-20T22:54:52Z')).toBe(Date.UTC(2023, 11, 21) / 1000)
    expect(expiresAt('expiry=08%2F2015&signature=x')).toBe(Date.UTC(2015, 8, 1) / 1000)
    expect(expiresAt('?X-Amz-Date=20230102T030405Z&X-Amz-Signature=x')).toBeNull() // signed, but for how long?
    expect(expiresAt('?sig=x')).toBeNull()
  })

  it('still reports a signature that is valid after the engine was written', () => {
    const later = new Date((EXPIRED_BEFORE + 86400) * 1000).toISOString().slice(0, 10)
    const url = `https://acct.blob.core.windows.net/c/f?sv=2022-11-02&se=${later}&sig=Zk3pQ9wLx7Rt2Vb8Nc4MaB%2BcD%3D`
    expect(found(url, 'url_credential_param')).toEqual(['Zk3pQ9wLx7Rt2Vb8Nc4MaB%2BcD%3D'])
  })

  it('looks for the expiry in the whole URL, before and after the signature, and nowhere else', () => {
    const sig = 'Zk3pQ9wLx7Rt2Vb8Nc4MaB'
    expect(found(`https://a.io/f?Signature=${sig}&Expires=1258237200`, 'url_credential_param')).toEqual([])
    expect(found(`Expires=1258237200 https://a.io/f?Signature=${sig}`, 'url_credential_param')).toEqual([sig])
    expect(found(`${'x'.repeat(5000)}?Expires=1258237200&Signature=${sig}`, 'url_credential_param')).toEqual([])
  })
})

describe('env_secret and the shell', () => {
  it('leaves PWD and OLDPWD alone, but not a password named like them', () => {
    expect(found('OLDPWD=/home/dev/app2\nPWD=/home/dev/app3', 'env_secret')).toEqual([])
    expect(found('DB_PWD=Tr0ub4dor3x', 'env_secret')).toEqual(['Tr0ub4dor3x'])
  })
})

describe('vendor tokens confirmed by a name', () => {
  it('needs the name within reach, before or after', () => {
    expect(found(`COHERE_API_KEY=${MIXED40}`, 'cohere_key')).toEqual([MIXED40])
    expect(found(`cohere ${'x '.repeat(NAMED_BEFORE / 2)}${MIXED40}`, 'cohere_key')).toEqual([])
    expect(found(`${MIXED40} is the cohere key`, 'cohere_key')).toEqual([MIXED40])
    expect(found(`${MIXED40} ${'x '.repeat(NAMED_AFTER / 2)}cohere`, 'cohere_key')).toEqual([])
  })

  it('reports the Okta form with its scheme once, with or without the name', () => {
    const token = `00${MIXED40}`
    expect(found(`okta: Authorization: SSWS ${token}`, 'okta_token')).toEqual([`SSWS ${token}`])
    expect(found(`okta token ${token}`, 'okta_token')).toEqual([token])
  })

  it('names a value a name-based detector also found by its vendor', () => {
    const text = `ELEVENLABS_API_KEY=sk_${'0f3a9c1b7e2d4a5f'.repeat(3)}`
    expect(redact(text, detect(text))).toBe('ELEVENLABS_API_KEY=⟨redacted:elevenlabs_key⟩')
  })
})

describe('European identity numbers', () => {
  it('checks the Spanish letter, the French key and the German check digit', () => {
    expect(spainIdValid('', '12345678', 'z')).toBe(true)
    expect(spainIdValid('Z', '1234567', 'R')).toBe(true) // Z stands for 2
    expect(spainIdValid('X', '12345678', 'Z')).toBe(false)
    expect(nirValid(['1', '85', '05', '78', '006', '084', '91'])).toBe(true)
    expect(nirValid(['2', '69', '05', '2b', '123', '456', '18'])).toBe(true) // 2B counts as 18
    expect(steuerIdValid('65929970489')).toBe(true)
    expect(steuerIdValid('12345678903')).toBe(false) // no digit repeated
  })

  it('asks for the German and Italian numbers by name, nearby', () => {
    const far = 'x '.repeat(NAMED_BEFORE)
    expect(found(`Steuer-ID ${far}65929970489`, 'germany_steuer_id', only('germany_steuer_id'))).toEqual([])
    expect(found(`carta d'identità ${far}CA12345AB`, 'italy_id_card', only('italy_id_card'))).toEqual([])
    expect(found(`telefono ${far}333 1234567`, 'italy_phone', only('italy_phone'))).toEqual([])
  })

  it('reports a phone number with its country code once, even next to a word for phone', () => {
    expect(found('tel: +39 333 123 4567', 'italy_phone', only('italy_phone'))).toEqual(['+39 333 123 4567'])
  })
})

describe('personal data profile', () => {
  it('names existing detectors, each a warning that is off by default', () => {
    expect(new Set(PERSONAL_DATA).size).toBe(PERSONAL_DATA.length)
    for (const id of PERSONAL_DATA) {
      const d = detectorsById.get(id)
      expect(d, id).toBeDefined()
      expect(d!.severity, id).toBe('warning')
      expect(d!.defaultEnabled, id).toBe(false)
    }
  })

  it('turns on what it lists, and nothing else that is off by default', () => {
    const text = 'mail mario.rossi@example.com, IBAN IT60 X054 2811 1010 0000 0123 456, ip 10.0.0.7'
    const types = detect(text, { enabledDetectors: [...PERSONAL_DATA] }).map((f) => f.type)
    expect(types).toContain('email')
    expect(types).toContain('iban')
    expect(types).not.toContain('private_ip')
  })
})
