import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { builtinModules } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { BUNDLE } from '../build-binary.mjs'

// The standalone binary (build-binary.mjs) runs the CLI as one CommonJS file inside Node, where
// require() reaches built-in modules only and import.meta does not exist. The binary itself is
// 120 MB and is built per platform in binaries.yml; this checks the bundle it starts from on every
// change, so a CLI change that would break the binary fails here first.

let dir = ''
let file = ''
let code = ''
let warnings: string[] = []

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'cx-bundle-'))
  file = join(dir, 'contextia.cjs')
  const r = await build({ ...BUNDLE, write: false, outfile: file, define: { __CONTEXTIA_VERSION__: '"0.0.0-test"' }, logLevel: 'silent' })
  warnings = r.warnings.map((w) => w.text)
  code = r.outputFiles[0]!.text
  writeFileSync(file, code)
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('the CommonJS bundle the binary embeds', () => {
  it('builds without warnings (import.meta in CommonJS output is a warning, and is empty at run time)', () => {
    expect(warnings).toEqual([])
    expect(code).not.toMatch(/import\.meta/)
  })

  it('requires built-in modules only', () => {
    const required = [...code.matchAll(/require\("([^"]+)"\)/g)].map((m) => m[1]!)
    expect(required.length).toBeGreaterThan(0)
    const builtin = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]))
    expect(required.filter((m) => !builtin.has(m))).toEqual([])
    expect(code).not.toMatch(/\bimport\(/)
  })

  it('does not read package.json at run time: the version is written in', () => {
    expect(code).not.toMatch(/package\.json/)
    expect(execFileSync(process.execPath, [file, '--version'], { encoding: 'utf8' }).trim()).toBe('contextia 0.0.0-test')
  })

  it('runs a scan as CommonJS', () => {
    let out = ''
    try {
      execFileSync(process.execPath, [file, 'scan'], { input: 'k = "AKIAIOSFODNN7EXAMPLE"\n', encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } })
    } catch (e) {
      out = String((e as { stdout?: string }).stdout)
      expect((e as { status?: number }).status).toBe(1)
    }
    expect(out).toMatch(/aws_access_key_id/)
  })
})
