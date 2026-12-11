import type { Detector, RawMatch } from '../types.js'
import { BIP39 } from './_bip39.js'
import { sha256 } from './_sha256.js'

// A wallet's recovery phrase (BIP39): 12, 15, 18, 21 or 24 words from a list of 2048. Whoever
// has it has the wallet. The words are read in a row, the way they are pasted: separated by
// spaces, commas or line breaks, numbered or not (`1. abandon 2. ability`). The last bits of the
// last word are a checksum of the others, so 12 list words that happen to follow each other in
// a sentence pass only one time in 16, and a sentence rarely has 12 in a row: the list has no
// "the", "of", "and", "to" or "is".

const WORD = /\b[A-Za-z]{3,8}\b/g
// What may stand between two words of a phrase: spaces, a comma, a line break, and before a word
// a number as a list writes it (`2. `, `2) `, `2: `, `2 `). Not a hyphen, a dot or a semicolon
// alone: those join words in code and CSS (`border-image-source`, `case 2:return 2;case`).
const GAP = /^[\s,]*(?:\d{1,2}[.):]?\s+)?$/
const SEPARATED = /[\s,]/
const LENGTHS = [24, 21, 18, 15, 12]
// 12 or more words of 3 to 8 letters, each pair parted by spaces or commas, and maybe a list number
const CANDIDATE = /(?<![A-Za-z0-9_])[A-Za-z]{3,8}(?:[\s,]+(?:\d{1,2}[.):]?\s+)?[A-Za-z]{3,8}(?![A-Za-z0-9_])){11,}/g

/** True when the word indices make a valid BIP39 phrase: the checksum bits match. */
export function validPhrase(indices: readonly number[]): boolean {
  const bits = indices.length * 11
  const checksumBits = bits / 33
  const entropy = new Uint8Array(((bits - checksumBits) / 8) | 0)
  let acc = 0
  let accBits = 0
  let byte = 0
  for (const index of indices) {
    acc = (acc << 11) | index
    accBits += 11
    while (accBits >= 8 && byte < entropy.length) {
      accBits -= 8
      entropy[byte++] = (acc >>> accBits) & 0xff
      acc &= (1 << accBits) - 1
    }
  }
  // what is left once the entropy bytes are out is the checksum, accBits long
  const expected = sha256(entropy)[0]! >>> (8 - checksumBits)
  return acc === expected
}

interface Word {
  start: number
  end: number
  index: number
}

// A phrase's words in strictly increasing list order: one random phrase in 479 million (12!).
function ascending(run: Word[], from: number, n: number): boolean {
  for (let i = from + 1; i < from + n; i++) if (run[i]!.index <= run[i - 1]!.index) return false
  return true
}

// Find the first valid phrase in a run of list words, longest first; then the next after it.
function phrases(run: Word[], out: RawMatch[], text: string): void {
  let from = 0
  while (run.length - from >= 12) {
    let found = 0
    for (const n of LENGTHS) {
      if (run.length - from < n) continue
      if (validPhrase(run.slice(from, from + n).map((w) => w.index))) {
        found = n
        break
      }
    }
    // Words in the list's own order are the list, printed or pasted from a library's source.
    if (found > 0 && ascending(run, from, found)) found = 0
    if (found === 0) {
      from++
      continue
    }
    const start = run[from]!.start
    const end = run[from + found - 1]!.end
    out.push({ start, end, match: text.slice(start, end) })
    from += found
  }
}

export const seedPhrase: Detector = {
  id: 'seed_phrase',
  label: 'Wallet recovery phrase (BIP39)',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'A recovery phrase restores the whole wallet anywhere; it cannot be changed, only the funds moved first.',
  scan(text) {
    const out: RawMatch[] = []
    // Only a stretch of 12 or more short words with nothing but spaces, commas and list numbers
    // between them can hold a phrase; prose rarely has one (`a`, `of`, `to` and full stops
    // break it), so the word-by-word work below runs on little of a long text.
    for (const c of text.matchAll(CANDIDATE)) {
      const from = c.index!
      let run: Word[] = []
      let last = -1
      for (const m of c[0].matchAll(WORD)) {
        const index = BIP39.get(m[0].toLowerCase())
        const start = from + m.index!
        const gap = text.slice(last, start)
        const joined = last >= 0 && SEPARATED.test(gap) && GAP.test(gap)
        if (index === undefined || !joined) {
          phrases(run, out, text)
          run = []
        }
        if (index !== undefined) run.push({ start, end: start + m[0].length, index })
        last = start + m[0].length
      }
      phrases(run, out, text)
    }
    return out
  },
  fixtures: {
    // the BIP39 test vectors (entropy 00..., 7f..., 80..., ff...), plus a phrase pasted numbered
    positives: [
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
      'legal winner thank year wave sausage worth useful legal winner thank yellow',
      'letter advice cage absurd amount doctor acoustic avoid letter advice cage above',
      'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong',
      'my seed: 1. legal 2. winner 3. thank 4. year 5. wave 6. sausage 7. worth 8. useful 9. legal 10. winner 11. thank 12. yellow',
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art',
    ],
    negatives: [
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon', // checksum fails
      'legal winner thank year wave sausage worth useful legal winner thank', // 11 words
      'You can add a new account to the wallet from the settings page at any time.',
      'legal winner thank year wave sausage worth useful the legal winner thank yellow', // a word not in the list
      'legal-winner-thank-year-wave-sausage-worth-useful-legal-winner-thank-yellow', // joined like an identifier
      'legal.winner.thank.year.wave.sausage.worth.useful.legal.winner.thank.yellow',
      // consecutive words of the list itself (a source file or a printed list); the checksum passes
      'swap swarm swear sweet swift swim swing switch sword symbol symptom syrup',
    ],
  },
}
