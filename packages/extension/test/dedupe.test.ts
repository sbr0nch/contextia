import { describe, it, expect } from 'vitest'
import type { Finding } from '@sbr0nch/contextia-engine'
import { preferSpecific } from '../src/dedupe.js'

const f = (type: string, start: number, end: number): Finding => ({
  id: `${type}:${start}:${end}`,
  type,
  label: type,
  severity: 'critical',
  start,
  end,
  match: 'x'.repeat(end - start),
  rationale: '',
})

describe('preferSpecific', () => {
  it('drops a KEY=value finding on the same span as a named format', () => {
    const out = preferSpecific([f('aws_access_key_id', 18, 38), f('env_secret', 18, 38)])
    expect(out.map((x) => x.type)).toEqual(['aws_access_key_id'])
  })

  it('drops a high-entropy finding on the same span as a named format', () => {
    expect(preferSpecific([f('generic_high_entropy', 0, 40), f('github_token', 0, 40)]).map((x) => x.type)).toEqual([
      'github_token',
    ])
  })

  it('keeps a generic finding that covers a different span', () => {
    const out = preferSpecific([f('aws_access_key_id', 18, 38), f('env_secret', 50, 70)])
    expect(out).toHaveLength(2)
  })

  it('keeps a generic finding that only overlaps, so nothing goes unflagged', () => {
    expect(preferSpecific([f('stripe_live_key', 10, 40), f('env_secret', 5, 40)])).toHaveLength(2)
  })

  it('keeps two specific detectors on the same span', () => {
    expect(preferSpecific([f('a', 0, 9), f('b', 0, 9)])).toHaveLength(2)
  })
})
