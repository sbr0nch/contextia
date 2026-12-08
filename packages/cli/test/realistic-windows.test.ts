import { describe, it, expect } from 'vitest'
import { detect, detectors, MAX_INPUT, type Finding } from '@sbr0nch/contextia-engine'
import { detectAll, onePerSpan } from '../src/core.js'
import { generate } from '../../engine/test/realistic-files.js'

// A file longer than the engine cap is scanned in windows (detectAll). Realistic files with
// planted secrets (the engine's realistic-files.ts), put one after the other into a text of more
// than two caps, must give the same findings at the same places as each file scanned on its own.
// The window edges and the ownership boundaries fall inside files, wherever the lengths put them.

const SEED = Number(process.env.REALISTIC_SEED ?? 20261208)

describe('detectAll on a long text made of realistic files', () => {
  it('finds what a scan of each file finds, at the same offsets, and nothing else', () => {
    const docs = generate(SEED, 3200, detectors)
    let text = ''
    const at: number[] = []
    for (const d of docs) {
      at.push(text.length)
      text += d.text.endsWith('\n') ? d.text : d.text + '\n'
    }
    expect(text.length).toBeGreaterThan(2 * MAX_INPUT)

    const key = (f: Finding, off = 0) => `${f.type}:${f.start + off}:${f.end + off}`
    const apart = new Set(docs.flatMap((d, i) => onePerSpan(detect(d.text)).map((f) => key(f, at[i]!))))
    const together = new Set(detectAll(text, {}).map((f) => key(f)))
    const show = (k: string) => {
      const [type, s, e] = k.split(':')
      return `${type} ${JSON.stringify(text.slice(Math.max(0, Number(s) - 40), Number(e) + 40))}`
    }
    const onlyTogether = [...together].filter((k) => !apart.has(k)).map(show)
    const onlyApart = [...apart].filter((k) => !together.has(k)).map(show)
    expect(apart.size).toBeGreaterThan(5000)
    expect(onlyTogether, 'found only in the long text').toEqual([])
    expect(onlyApart, 'found only file by file').toEqual([])
  }, 60_000) // about 5 s here: 2.6 MB scanned file by file and again in windows
})
