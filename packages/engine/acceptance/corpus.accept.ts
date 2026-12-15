import { describe, it, expect } from 'vitest'
import { detect } from '../src/index.js'
import { detectors, detectorsById } from '../src/detectors/index.js'
import type { Detector } from '../src/index.js'

// The acceptance bar for the engine: every required detector exists, finds its
// positive fixtures and stays under the false-positive threshold on its negatives.

const MIN_FIXTURES = 3
const FP_RATE_THRESHOLD = 0.02

// Critical detectors: on by default. aws_secret_access_key only fires
// when paired with an access key id, but its fixtures still encode that.
const REQUIRED_CRITICAL = [
  'aws_access_key_id',
  'aws_secret_access_key',
  'gcp_key',
  'azure_key',
  'github_token',
  'anthropic_key',
  'openai_key',
  'slack_token',
  'stripe_live_key',
  'private_key',
  'env_secret',
  'db_connection_string',
  'gitlab_pat',
  'npm_token',
  'sendgrid_key',
  'twilio_key',
  'google_oauth_secret',
  'shopify_token',
  'huggingface_token',
  'digitalocean_token',
  'postman_key',
  'linear_key',
  'square_token',
  'stripe_webhook_secret',
]

// JWT: on by default since 2.8.0, but a warning, not a critical (too many public and sample
// tokens to call every one a credential; expired ones and Supabase's anon key are left out).
const REQUIRED_WARNING_ON = ['jwt']

// Warning detectors: implemented but off by default.
const REQUIRED_WARNING = [
  'generic_high_entropy',
  'internal_hostname',
  'private_ip',
  'email',
  'credit_card',
  'iban',
  // what pseudonymization replaces besides them (acceptance/pii.accept.ts measures it on documents)
  'swiss_ahv',
  'swiss_uid',
  'dach_phone',
  'street_address',
  'ip_address',
  'url',
]

function findsOwnType(d: Detector, text: string): boolean {
  return detect(text, { enabledDetectors: [d.id] }).some((f) => f.type === d.id)
}

describe('roster: every required detector exists with fixtures', () => {
  for (const [ids, severity, defaultEnabled] of [
    [REQUIRED_CRITICAL, 'critical', true],
    [REQUIRED_WARNING_ON, 'warning', true],
    [REQUIRED_WARNING, 'warning', false],
  ] as const) {
    for (const id of ids) {
      it(`${id} (${severity}, default ${defaultEnabled ? 'on' : 'off'})`, () => {
        const d = detectorsById.get(id)
        expect(d, `detector "${id}" is not implemented`).toBeDefined()
        expect(d!.severity).toBe(severity)
        expect(d!.defaultEnabled).toBe(defaultEnabled)
        expect(d!.fixtures.positives.length).toBeGreaterThanOrEqual(MIN_FIXTURES)
        expect(d!.fixtures.negatives.length).toBeGreaterThanOrEqual(MIN_FIXTURES)
      })
    }
  }
})

describe('corpus: 0 missed criticals, false positives under threshold', () => {
  it('meets the acceptance metrics', () => {
    const missedCritical: string[] = []
    let falsePositives = 0
    let criticalFalsePositives = 0
    let negativeCount = 0

    for (const d of detectors) {
      for (const pos of d.fixtures.positives) {
        if (!findsOwnType(d, pos) && d.severity === 'critical') {
          missedCritical.push(`${d.id}: ${JSON.stringify(pos.slice(0, 40))}`)
        }
      }
      for (const neg of d.fixtures.negatives) {
        negativeCount++
        if (findsOwnType(d, neg)) {
          falsePositives++
          if (d.severity === 'critical') criticalFalsePositives++
        }
      }
    }

    const fpRate = negativeCount === 0 ? 0 : falsePositives / negativeCount
    expect(missedCritical, 'critical false negatives').toEqual([])
    expect(criticalFalsePositives, 'critical false positives').toBe(0)
    expect(fpRate, `FP rate ${fpRate} must be < ${FP_RATE_THRESHOLD}`).toBeLessThan(FP_RATE_THRESHOLD)
  })
})
