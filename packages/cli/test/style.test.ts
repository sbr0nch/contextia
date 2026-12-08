import { describe, it, expect } from 'vitest'
import { styleFor, contextLine } from '../src/style.js'

describe('styleFor', () => {
  it('is plain for a pipe, and for NO_COLOR even at a terminal', () => {
    expect(styleFor({ isTTY: false }, {}).on).toBe(false)
    expect(styleFor({ isTTY: true }, { NO_COLOR: '1' }).on).toBe(false)
    const plain = styleFor({ isTTY: false }, {})
    expect(plain.found('x') + plain.chip() + plain.crit('y')).toBe('xCONTEXTIAy')
  })

  it('colours a terminal, and FORCE_COLOR colours a pipe', () => {
    expect(styleFor({ isTTY: true }, {}).on).toBe(true)
    expect(styleFor({ isTTY: false }, { FORCE_COLOR: '1' }).on).toBe(true)
    expect(styleFor({ isTTY: false }, { FORCE_COLOR: '0' }).on).toBe(false)
  })

  it('uses 24-bit colour only where the terminal says it can', () => {
    expect(styleFor({ isTTY: true }, { COLORTERM: 'truecolor' }).found('x')).toContain('48;2;217;242;74')
    expect(styleFor({ isTTY: true }, {}).found('x')).toContain('48;5;191')
  })
})

describe('contextLine', () => {
  const text = 'first\nDATABASE_URL=postgres://u:pw@db/app # prod\nlast'
  const start = text.indexOf('postgres')
  const end = text.indexOf(' #')

  it('gives the finding with its own line around it, never the value', () => {
    expect(contextLine(text, start, end, 'post…/app')).toEqual(['DATABASE_URL=', 'post…/app', ' # prod'])
  })

  it('cuts a long line around the finding', () => {
    const long = `${'a'.repeat(200)}KEY=secret${'b'.repeat(200)}`
    const s = long.indexOf('secret')
    const [before, middle, after] = contextLine(long, s, s + 6, 'se…et', 40)
    expect(before.startsWith('…')).toBe(true)
    expect(after.endsWith('…')).toBe(true)
    expect(before.length + after.length).toBeLessThanOrEqual(40)
    expect(middle).toBe('se…et')
  })

  it('shows only the first line of a match that spans lines', () => {
    const key = 'x\n-----BEGIN KEY-----\nAAAA\n-----END KEY-----\n'
    const s = key.indexOf('-----BEGIN')
    expect(contextLine(key, s, key.length - 1, '----…----')).toEqual(['', '----…----', ''])
  })
})
