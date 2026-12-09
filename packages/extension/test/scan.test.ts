import { describe, it, expect } from 'vitest'
import { MAX_INPUT } from '@sbr0nch/contextia-engine'
import { findSecrets } from '../src/scan.js'

const AWS = 'AKIAIOSFODNN7EXAMPLE'
const none = { values: [], patterns: [] }

describe('findSecrets', () => {
  it('reports one finding per secret: a generic match on the same span is dropped', () => {
    const r = findSecrets(`AWS_ACCESS_KEY_ID=${AWS}`, {}, none)
    expect(r.findings.map((f) => f.type)).toEqual(['aws_access_key_id'])
    expect(r.truncated).toBe(false)
  })

  it('adds the person\'s own values and patterns, in order of position', () => {
    const r = findSecrets(`project ACME-42 uses ${AWS} for Falcon`, {}, { values: ['Falcon'], patterns: ['ACME-\\d+'] })
    expect(r.findings.map((f) => [f.type, f.match])).toEqual([
      ['custom', 'ACME-42'],
      ['aws_access_key_id', AWS],
      ['custom', 'Falcon'],
    ])
  })

  it('does not report a custom match twice when a detector covers the same span', () => {
    const r = findSecrets(`key ${AWS}`, {}, { values: [AWS], patterns: [] })
    expect(r.findings.map((f) => f.type)).toEqual(['aws_access_key_id'])
  })

  it('drops a custom match allowed in this tab, and passes the allow list to the engine', () => {
    expect(findSecrets('Falcon', {}, { values: ['Falcon'], patterns: [] }, new Set(['Falcon'])).findings).toEqual([])
    expect(findSecrets(`key ${AWS}`, { allowlist: { values: [AWS] } }, none).findings).toEqual([])
  })

  it('orders findings that start together longest first', () => {
    const r = findSecrets('abcdef', {}, { values: ['abc', 'abcdef'], patterns: [] })
    expect(r.findings.map((f) => f.match)).toEqual(['abcdef', 'abc'])
  })

  it('says when the text was longer than the engine reads', () => {
    expect(findSecrets('x'.repeat(MAX_INPUT + 1), {}, none).truncated).toBe(true)
    expect(findSecrets('x'.repeat(MAX_INPUT + 1), {}, { values: ['xx'], patterns: [] }).truncated).toBe(true)
    expect(findSecrets('x'.repeat(MAX_INPUT), {}, none).truncated).toBe(false)
  })
})
