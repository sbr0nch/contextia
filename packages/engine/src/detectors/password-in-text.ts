import type { Detector, RawMatch } from '../types.js'
import { isSecretValue } from './_secret.js'

// A password written in a sentence, in the languages people paste in: "the admin password is
// ...", "la password del server è ...", "contraseña: ...", "mot de passe : ...", "Passwort: ...",
// "senha: ...", "psw: ...". Up to four words may sit between the word and the verb
// ("la password dell'utente admin è ...").
//
// `password: value` and `pwd: value` in English are secret_assignment's; this detector takes
// them only when words sit in between or a verb is used, so one paste is not reported twice.

const KEYWORD =
  "pass(?:word|wd|phrase|code)|pwd|psw|contrase(?:ñ|n)a|clave|mot de passe|passwort|kennwort|senha|wachtwoord|has(?:ł|l)o"
const VERB = "is|was|è|e'|é|es|est|ist|lautet|era|jest|är|[:=]"
const RE = new RegExp(
  `(?<![\\p{L}\\p{N}_])(${KEYWORD})(?![\\p{L}\\p{N}_])((?:[ \\t]{1,3}[\\p{L}\\p{N}_'.@-]{1,24}(?![\\p{L}\\p{N}_'.@-])){0,4}?)[ \\t]{0,3}(${VERB})` +
    `(?![\\p{L}\\p{N}_])[ \\t]{0,3}:?[ \\t]{0,3}["'\u201c\u2018\u00ab]?([^\\s"'\`\u201d\u2019\u00bb]{1,128})`,
  'giu',
)

const KEYWORD_ANY = new RegExp(KEYWORD, 'iu')

// Covered by secret_assignment when nothing sits between the word and a `:` or `=`.
const ASSIGNMENT_KEYWORD = /^(?:pass(?:word|wd|phrase|code)|pwd)$/i
// Words between the keyword and the verb that make the sentence about the password, not the password.
const ABOUT = /^(?:field|hash|length|policy|reset|link|requirements?|rules?|manager|input|prompt|hint|strength|expiry|must|should|cannot|can't|needs?)$/i

export const passwordInText: Detector = {
  id: 'password_in_text',
  label: 'Password written in a message',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'A password written into a message can be read by anyone who sees the conversation, and by the AI provider.',
  scan(text) {
    const out: RawMatch[] = []
    // RE starts with a lookbehind, which makes it try every position; most text holds no keyword.
    if (!KEYWORD_ANY.test(text)) return out
    for (const m of text.matchAll(RE)) {
      const between = m[2]!.trim().split(/[ \t]+/).filter((w) => w !== '')
      const verb = m[3]!
      if (between.length === 0 && (verb === ':' || verb === '=') && ASSIGNMENT_KEYWORD.test(m[1]!)) continue
      if (between.some((w) => ABOUT.test(w))) continue
      // a sentence's own punctuation is not part of the password
      const value = m[4]!.replace(/[.,;:)\]}]+$/, '')
      // a numeric password (PIN-like) is still one here, so the all-digit check is bypassed
      if (!isSecretValue(/^\d+$/.test(value) ? value + '#' : value, 6)) continue
      const start = m.index! + m[0].length - m[4]!.length
      out.push({ start, end: start + value.length, match: value })
    }
    return out
  },
  fixtures: {
    positives: [
      'la password del server è Tr5x9!ab',
      'the admin password is Tr5x9!ab please rotate it',
      'utente: admin psw: Tr5x9!ab',
      'contraseña: Tr5x9!ab',
      'mot de passe : Tr5x9!ab',
      'Passwort: Tr5x9!ab',
      'a senha é Tr5x9!ab',
      "la password dell'utente admin è: 84629173",
    ],
    negatives: [
      'the password is required',
      'password is incorrect, try again',
      'the password policy is 12 characters',
      'password reset link is https://example.com/reset/a1b2c3',
      'pwd is /home/user1/project',
      'password: Tr5x9!ab', // secret_assignment reports this one
      'passwords are stored hashed: 12 rounds',
      'the password field is #pwd-input1',
      'your password is <your-password>',
      'the password or passphrase associated with this #authcid.', // "is" inside "this"
    ],
  },
}
