import type { Detector, RawMatch } from '../types.js'
import { luhn } from './_util.js'

// A card number: 13 to 19 digits, written together or in groups split by single spaces or
// dashes, that passes the Luhn check.
//
// Payment cards start with 2 to 6 (Mastercard 2 and 5, Amex and Diners 3, Visa 4, Discover,
// Maestro and UnionPay 6). A run of digits that starts otherwise is something else: a phone
// number with 0041 or 0049, an AHV number (756...), a bank reference. Luhn alone lets one such
// number in ten through, so the first digit is checked before the sum.
//
// The whole run of digits is read, not the first 19: a QR-bill reference (27 digits in groups)
// or another long number is not a card, even if its first 16 digits happen to pass Luhn. A card
// followed by a short group (an expiry "12 27", a security code) is still found: the groups up
// to the card's end are tried when the whole run is a few digits too long.
const RUN = /(?<![\w+])[2-6](?:[ -]?\d){12,}(?!\w|[ -]\d)/g
const MAX_EXTRA = 4

export const creditCard: Detector = {
  id: 'credit_card',
  label: 'Credit card number',
  severity: 'warning',
  defaultEnabled: false,
  rationale: 'A Luhn-valid card number. Sharing payment data with an AI assistant risks PCI exposure.',
  scan(text) {
    const out: RawMatch[] = []
    for (const m of text.matchAll(RUN)) {
      const end = cardEnd(m[0])
      if (end > 0) out.push({ start: m.index, end: m.index + end, match: m[0].slice(0, end) })
    }
    return out
  },
  fixtures: {
    positives: ['4242424242424242', '4111 1111 1111 1111', '5555-5555-5555-4444', 'Karte 4111 1111 1111 1111 12 27'],
    negatives: [
      '4242424242424241', // fails Luhn
      '4111111111111112', // fails Luhn
      'order 12345 placed today', // too short to be a card
      'Tel. 0049 160 01750184', // a phone number, starts with 0
      'AHV 756 5800 5200 95', // an AHV number, starts with 7
      'Referenz 41 11111 11111 11111 10000 00000', // a long reference whose first 16 digits pass Luhn
    ],
  },
}

/** How much of a run of digits is a card: all of it, its groups up to a card's end, or none (0). */
function cardEnd(run: string): number {
  const total = run.replace(/\D/g, '').length
  if (total <= 19 && luhn(run.replace(/\D/g, ''))) return run.length
  // The run is longer than a card, or fails as a whole: try it without its last groups, as long
  // as what is left over is a few digits only.
  let digits = 0
  for (let i = 0; i < run.length; i++) {
    if (/\d/.test(run[i]!)) digits++
    else if (digits >= 13 && digits <= 19 && total - digits <= MAX_EXTRA && luhn(run.slice(0, i).replace(/\D/g, ''))) return i
  }
  return 0
}
