import { describe, it, expect } from 'vitest'
import { detect } from '../src/detect.js'
import { redact } from '../src/redact.js'
import { detectors } from '../src/detectors/index.js'
import type { Finding } from '../src/types.js'
import { generate, Rng, type Doc, type Planted } from './realistic-files.js'

// Realistic files (realistic-files.ts) with planted fake secrets and look-alikes, and the
// invariants every scan of them must keep. A failure names the file, the place and the rule, with
// the text around it; the seed reproduces it:
//
//   REALISTIC_SEED=7 REALISTIC_FILES=50000 npx vitest run test/realistic.test.ts
//
// REALISTIC_REPORT=1 prints the numbers (with --reporter=verbose): files, secrets, recall by
// family and by detector, and findings on look-alikes.

const SEED = Number(process.env.REALISTIC_SEED ?? 20261208)
const COUNT = Number(process.env.REALISTIC_FILES ?? 2600)
const REPORT = process.env.REALISTIC_REPORT === '1'

// Detectors whose secrets span lines: key blocks, and a recovery phrase written one word a line.
const MULTILINE = new Set(['private_key', 'private_key_partial', 'pgp_private_key', 'putty_private_key', 'seed_phrase'])

// The files are generated and scanned the first time a test asks for them. Done as the file loads,
// a mutation run (scripts/mutation.mjs) would count the whole engine as run by every test, and
// run the whole suite for each rewrite of it.
const cache: { docs?: Doc[]; scans?: Finding[][]; generated: number; scanned: number } = { generated: 0, scanned: 0 }

function files(): Doc[] {
  if (cache.docs === undefined) {
    const t0 = performance.now()
    cache.docs = generate(SEED, COUNT, detectors)
    cache.generated = performance.now() - t0
  }
  return cache.docs
}

function findings(): Finding[][] {
  if (cache.scans === undefined) {
    const docs = files()
    const t0 = performance.now()
    cache.scans = docs.map((d) => detect(d.text))
    cache.scanned = performance.now() - t0
  }
  return cache.scans
}

// Whichever test runs first generates and scans: about a millisecond a file in a long run.
const TIMEOUT = Math.max(10_000, COUNT)

/** A short, single-line view of the text around [start, end), for a failure message. */
function around(doc: Doc, start: number, end: number): string {
  const line = doc.text.slice(0, start).split('\n').length
  return `${doc.format} line ${line}: ${JSON.stringify(doc.text.slice(Math.max(0, start - 50), Math.min(doc.text.length, end + 50)))}`
}

const covers = (f: Finding, p: Planted): boolean => f.start <= p.start && p.end <= f.end
const inside = (f: Finding, p: Planted): boolean => p.start <= f.start && f.end <= p.end
const overlaps = (a: { start: number; end: number }, b: { start: number; end: number }): boolean => a.start < b.end && b.start < a.end

// Failures are collected per rule and reported as one list, so a broken rule shows every case at
// once and the first few are enough to reduce it.
function report(problems: string[]): string {
  return `${problems.length} problem(s), seed ${SEED}:\n${problems.slice(0, 25).join('\n')}`
}

describe(`${COUNT} realistic files, seed ${SEED}`, () => {
  it('plants secrets and look-alikes in every format', { timeout: TIMEOUT }, () => {
    const docs = files()
    const formats = new Set(docs.map((d) => d.format))
    expect(formats.size).toBeGreaterThanOrEqual(19)
    // Some files hold look-alikes only, as many real ones do; each format has secrets in some.
    for (const f of formats) {
      expect(docs.some((d) => d.format === f && d.secrets.length > 0), f).toBe(true)
      expect(docs.some((d) => d.format === f && d.decoys.length > 0), f).toBe(true)
    }
    expect(docs.filter((d) => d.secrets.length > 0).length).toBeGreaterThan(docs.length * 0.9)
    // the recorded spans are where the builder put them
    for (const d of docs) for (const s of d.secrets) expect(s.end).toBeGreaterThan(s.start)
  })

  it('1. finds every planted secret, at a span that covers it', { timeout: TIMEOUT }, () => {
    const [docs, scans] = [files(), findings()]
    const problems: string[] = []
    docs.forEach((doc, i) => {
      for (const p of doc.secrets) {
        if (!p.expected) continue
        if (!scans[i]!.some((f) => covers(f, p))) {
          const partial = scans[i]!.filter((f) => overlaps(f, p)).map((f) => `${f.type}[${f.start - p.start}, ${f.end - p.start}]`)
          problems.push(`#${i} ${p.source} (${p.family}) not covered${partial.length ? `, only ${partial.join(' ')}` : ''}: ${around(doc, p.start, p.end)}`)
        }
      }
    })
    expect(problems, report(problems)).toEqual([])
  })

  it('2. a finding spans a line break only for a multi-line secret', { timeout: TIMEOUT }, () => {
    const [docs, scans] = [files(), findings()]
    const problems: string[] = []
    docs.forEach((doc, i) => {
      for (const f of scans[i]!) {
        if (!doc.text.slice(f.start, f.end).includes('\n')) continue
        if (MULTILINE.has(f.type)) continue
        if (doc.secrets.some((p) => p.multiline && inside(f, p))) continue
        problems.push(`#${i} ${f.type} spans a line break: ${around(doc, f.start, f.end)}`)
      }
    })
    expect(problems, report(problems)).toEqual([])
  })

  it('3. redaction replaces planted secrets only, and keeps every other line as it was', { timeout: TIMEOUT }, () => {
    const [docs, scans] = [files(), findings()]
    const problems: string[] = []
    docs.forEach((doc, i) => {
      const findings = scans[i]!
      for (const f of findings) {
        if (doc.secrets.some((p) => inside(f, p))) continue
        problems.push(`#${i} ${f.type} reaches past a secret: ${JSON.stringify(f.match.slice(0, 80))} in ${around(doc, f.start, f.end)}`)
      }
      // Each line with no secret on it comes out unchanged and in order, and only the line
      // breaks inside a redacted key block are gone.
      const out = redact(doc.text, findings).split('\n')
      const removed = findings.length === 0 ? 0 : countBreaksRedacted(doc.text, findings)
      if (out.length !== doc.text.split('\n').length - removed) {
        problems.push(`#${i} ${doc.format}: ${doc.text.split('\n').length} lines became ${out.length}, ${removed} inside redacted secrets`)
      }
      let k = 0
      let offset = 0
      for (const line of doc.text.split('\n')) {
        const span = { start: offset, end: offset + line.length }
        offset += line.length + 1
        if (doc.secrets.some((p) => overlaps(p, span))) continue
        while (k < out.length && out[k] !== line) k++
        if (k === out.length) {
          problems.push(`#${i} line not kept: ${around(doc, span.start, span.end)}`)
          break
        }
        k++
      }
    })
    expect(problems, report(problems)).toEqual([])
  })

  it('4. reports nothing on look-alikes: hashes, ids, versions, URLs, placeholders', { timeout: TIMEOUT }, () => {
    const [docs, scans] = [files(), findings()]
    const problems: string[] = []
    docs.forEach((doc, i) => {
      for (const d of doc.decoys) {
        for (const f of scans[i]!) {
          if (overlaps(f, d)) problems.push(`#${i} ${f.type} on a ${d.kind}: ${around(doc, d.start, d.end)}`)
        }
      }
    })
    expect(problems, report(problems)).toEqual([])
  })

  // scanning everything again, grouped: about a millisecond a file
  it('5. gives a file the same findings alone and inside a longer text', { timeout: 2 * TIMEOUT }, () => {
    const [docs, scans] = [files(), findings()]
    const problems: string[] = []
    const GROUP = 6
    // The files are generated a format at a time, in turn; shuffled, a group can hold two of a
    // kind (two key files: a cut key, then a whole one).
    const order = new Rng(SEED + 1).shuffle(docs.map((_, i) => i))
    for (let g = 0; g < order.length; g += GROUP) {
      const group = order.slice(g, g + GROUP)
      let text = ''
      const at: number[] = []
      for (const i of group) {
        at.push(text.length)
        text += docs[i]!.text.endsWith('\n') ? docs[i]!.text : docs[i]!.text + '\n'
      }
      const together = detect(text).map((f) => `${f.type}:${f.start}:${f.end}`)
      const apart = group.flatMap((i, j) => scans[i]!.map((f) => `${f.type}:${f.start + at[j]!}:${f.end + at[j]!}`))
      const a = new Set(apart)
      const b = new Set(together)
      const files = `files ${group.map((i) => `#${i}`).join(' ')}`
      for (const x of together) if (!a.has(x)) problems.push(`${files}: only together ${describeKey(x, text)}`)
      for (const x of apart) if (!b.has(x)) problems.push(`${files}: only apart ${describeKey(x, text)}`)
    }
    expect(problems, report(problems)).toEqual([])
  })

  it('scans them at a steady pace', { timeout: TIMEOUT }, () => {
    const [docs, scans] = [files(), findings()]
    const bytes = docs.reduce((n, d) => n + d.text.length, 0)
    if (REPORT) printReport(docs, scans, bytes)
    // a coarse guard against a slow path, not a benchmark: well under a millisecond per kilobyte
    expect(cache.scanned / (bytes / 1024)).toBeLessThan(2)
  })
})

// Line breaks inside the clusters a redaction replaces.
function countBreaksRedacted(text: string, findings: Finding[]): number {
  const spans = findings.map((f) => [f.start, f.end] as [number, number]).sort((a, b) => a[0] - b[0])
  let n = 0
  let end = -1
  for (const [s, e] of spans) {
    const from = Math.max(s, end)
    if (e > from) for (let i = from; i < e; i++) if (text.charCodeAt(i) === 10) n++
    end = Math.max(end, e)
  }
  return n
}

function describeKey(key: string, text: string): string {
  const [type, s, e] = key.split(':')
  const start = Number(s)
  const end = Number(e)
  return `${type} ${JSON.stringify(text.slice(Math.max(0, start - 40), Math.min(text.length, end + 40)))}`
}

function printReport(docs: Doc[], scans: Finding[][], bytes: number): void {
  const byFamily = new Map<string, [number, number]>()
  const bySource = new Map<string, [number, number]>()
  const unexpected = new Map<string, [number, number]>()
  const decoyHits = new Map<string, [number, number]>()
  let planted = 0
  docs.forEach((doc, i) => {
    for (const p of doc.secrets) {
      planted++
      const hit = scans[i]!.some((f) => covers(f, p)) ? 1 : 0
      const add = (m: Map<string, [number, number]>, k: string) => {
        const v = m.get(k) ?? [0, 0]
        m.set(k, [v[0] + hit, v[1] + 1])
      }
      if (!p.expected) add(unexpected, `${p.source}: ${p.why}`)
      else {
        add(byFamily, p.family)
        add(bySource, p.source)
      }
    }
    for (const d of doc.decoys) {
      const v = decoyHits.get(d.kind) ?? [0, 0]
      decoyHits.set(d.kind, [v[0] + (scans[i]!.some((f) => overlaps(f, d)) ? 1 : 0), v[1] + 1])
    }
  })
  const table = (m: Map<string, [number, number]>) =>
    [...m.entries()]
      .sort((a, b) => b[1][1] - a[1][1])
      .map(([k, [h, n]]) => `  ${k.padEnd(40)} ${String(h).padStart(6)} / ${String(n).padEnd(6)} ${((100 * h) / n).toFixed(1)}%`)
      .join('\n')
  console.log(
    [
      `seed ${SEED}: ${docs.length} files, ${(bytes / 1024 / 1024).toFixed(2)} MB, ${planted} secrets planted`,
      `generated in ${cache.generated.toFixed(0)} ms, scanned in ${cache.scanned.toFixed(0)} ms`,
      'recall by family:',
      table(byFamily),
      'recall by source:',
      table(bySource),
      'not expected to be found (found / planted):',
      table(unexpected),
      'look-alikes with a finding on them:',
      table(decoyHits),
    ].join('\n'),
  )
}
