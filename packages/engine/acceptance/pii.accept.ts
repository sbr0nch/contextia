import { describe, it, expect } from 'vitest'
import { classify, CONFIDENTIAL_THRESHOLD } from '../src/index.js'
import { corpus, DICTIONARY } from '../test/pii/corpus.js'
import { EDGE_CASES, CLASS_CASES } from '../test/pii/edge-cases.js'
import { scoreText, table, STRUCTURED, type Tally, type Outcome } from '../test/pii/score.js'

// The pseudonymization benchmark: synthetic support emails, tickets, logs, minutes and forms in
// German, Italian and English (test/pii/corpus.ts), and the edge cases written before the
// detectors (test/pii/edge-cases.ts). No real data is in either.
//
//   npm run bench:pii      prints the tables
//
// The gate: on values with a fixed format, at least 99% found and at least 97% of what is
// replaced was meant to be. Names nobody listed (NAME) are reported and not gated: without a
// language model they are not found, and the table says so.

const COPIES = 40
const RECALL = 0.99
const PRECISION = 0.97

const show = (o: Outcome): string =>
  [
    ...o.missed.map((g) => `missed ${g.category} "${g.value}"`),
    ...o.falseAlarms.map((s) => `extra ${s.category} (${s.type}) "${s.value}"`),
    ...o.wide.map((w) => `wide ${w.gold.category} "${w.span.value}" for "${w.gold.value}"`),
  ].join('; ')

describe('pseudonymization benchmark', () => {
  const tally = new Map<string, Tally>()
  const problems: string[] = []
  for (const doc of corpus(COPIES)) {
    const o = scoreText(doc.annotated, DICTIONARY, tally)
    if (o.missed.some((g) => g.category !== 'NAME') || o.falseAlarms.length > 0 || o.wide.length > 0) problems.push(`[${doc.lang}] ${show(o)}`)
  }

  const edgeTally = new Map<string, Tally>()
  const edge = EDGE_CASES.map((c) => {
    const o = scoreText(c.text, c.dictionary ?? [], edgeTally)
    return { c, ok: o.missed.length === 0 && o.falseAlarms.length === 0 && o.wide.length === 0, why: show(o) }
  })

  const classes = CLASS_CASES.map((c) => {
    const r = classify(c.text)
    return { c, r, ok: r.score >= CONFIDENTIAL_THRESHOLD === c.confidential }
  })

  it('prints the tables', () => {
    const lines = [
      `\nSynthetic documents: ${corpus(COPIES).length} (${COPIES} of each template, DE/IT/EN)\n`,
      table(tally),
      `\nEdge cases: ${edge.filter((e) => e.ok).length} of ${edge.length} as expected\n`,
      table(edgeTally),
      '',
      ...edge.filter((e) => !e.ok).map((e) => `- ${e.c.limit ? '(known limit) ' : ''}${e.c.name}: ${e.why}`),
      `\nConfidentiality: ${classes.filter((c) => c.ok).length} of ${classes.length} as expected`,
      ...classes.map((c) => `- ${c.ok ? 'ok ' : 'NO '} ${c.r.score} ${c.c.name}${c.r.terms.length ? ` (${c.r.terms.map((t) => `${t.term} ${t.points}`).join(', ')})` : ''}`),
      problems.length ? `\nFirst problems in the documents:\n${problems.slice(0, 25).join('\n')}` : '',
    ]
    console.log(lines.join('\n'))
  })

  it.each(STRUCTURED)('%s: at least 99% found, 97% of replacements right', (category) => {
    const x = tally.get(category)!
    expect(x.gold).toBeGreaterThan(0)
    expect(x.found / x.gold).toBeGreaterThanOrEqual(RECALL)
    expect(x.right / x.spans).toBeGreaterThanOrEqual(PRECISION)
  })

  it('every edge case that is not a known limit comes out as expected', () => {
    expect(edge.filter((e) => !e.ok && !e.c.limit).map((e) => `${e.c.name}: ${e.why}`)).toEqual([])
  })

  it('every confidentiality case comes out as expected', () => {
    expect(classes.filter((c) => !c.ok).map((c) => `${c.c.name}: ${c.r.score}`)).toEqual([])
  })
})
