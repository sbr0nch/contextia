// Searches: which files a search prints lines of, and what happens when a folder is more than
// the hook can check in time. Each filter here (globs, types, git's lists, context lines) narrows
// or widens what reaches the model, so each is checked both ways.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, truncateSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { evaluate, type Verdict } from '../src/check.js'
import { parse, type Tool } from '../src/agents.js'
import { AWS_KEY, GITHUB_TOKEN, STRIPE_KEY, removeDir, tempDir } from './agent-helpers.js'

let proj: string

function git(...args: string[]): void {
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: proj, stdio: 'ignore' })
}

beforeAll(() => {
  proj = realpathSync(tempDir('search'))
  writeFileSync(join(proj, '.env'), `PORT=8080\nSTRIPE_SECRET_KEY=${STRIPE_KEY}\n`)
  writeFileSync(join(proj, '.gitignore'), '.env\nlocal/\n')
  mkdirSync(join(proj, 'src'))
  writeFileSync(join(proj, 'src', 'pay.ts'), 'export const key = process.env.STRIPE_SECRET_KEY\n')
  writeFileSync(join(proj, 'src', 'notes.txt'), `deploy:\n  token: ${GITHUB_TOKEN}\nend\n`)
  mkdirSync(join(proj, 'config'))
  writeFileSync(join(proj, 'config', 'prod.yml'), `aws:\n  access_key: ${AWS_KEY}\n`)
  mkdirSync(join(proj, 'local'))
  writeFileSync(join(proj, 'local', 'creds.yml'), `aws_key: ${AWS_KEY}\n`)
  git('init', '-q')
  git('add', '.gitignore', 'src', 'config')
  git('commit', '-qm', 'init')
})

afterAll(() => removeDir(proj))

const base = (): string[] => [proj]
const bash = (command: string): Verdict => evaluate({ base: base(), inline: { text: command, what: 'command' } }, undefined)
function tool(name: string, input: Record<string, unknown>, host: Tool = 'claude'): Verdict {
  const payload =
    host === 'gemini'
      ? { hook_event_name: 'BeforeTool', cwd: proj, tool_name: name, tool_input: input }
      : host === 'copilot'
        ? { toolName: name, toolArgs: JSON.stringify(input), cwd: proj }
        : { hook_event_name: 'PreToolUse', cwd: proj, tool_name: name, tool_input: input }
  const p = parse(host, JSON.stringify(payload))
  return p.check === undefined ? { block: false } : evaluate(p.check, undefined)
}
const reason = (v: Verdict): string => (v.block ? v.reason : '')

describe("Claude Code's Grep", () => {
  it('prints file names when output_mode is left out, so it is not checked', () => {
    expect(tool('Grep', { pattern: 'STRIPE_SECRET_KEY' }).block).toBe(false)
    expect(tool('Grep', { pattern: 'STRIPE_SECRET_KEY', output_mode: 'content' }).block).toBe(true)
  })

  it('other hosts with a grep tool and no output_mode are still checked', () => {
    expect(tool('grep', { pattern: 'STRIPE_SECRET_KEY' }, 'copilot').block).toBe(true)
  })

  it('honours glob and type: only the files the search reads count', () => {
    const grep = (extra: Record<string, unknown>): boolean => tool('Grep', { pattern: 'STRIPE_SECRET_KEY', output_mode: 'content', ...extra }).block
    expect(grep({ glob: '*.ts' })).toBe(false)
    expect(grep({ glob: '*.{ts,tsx}' })).toBe(false)
    expect(grep({ glob: 'src/**' })).toBe(false)
    expect(grep({ type: 'ts' })).toBe(false)
    expect(grep({ type: 'js' })).toBe(false)
    expect(grep({ glob: '!.env' })).toBe(false)
    // The glob names the file, a type this does not know keeps every file.
    expect(grep({ glob: '.env' })).toBe(true)
    expect(grep({ glob: '*' })).toBe(true)
    expect(grep({ type: 'not-a-type' })).toBe(true)
  })

  it('counts the lines around a match (-A, -B, -C) and a multiline pattern', () => {
    const grep = (extra: Record<string, unknown>): boolean => tool('Grep', { pattern: 'deploy', path: 'src', output_mode: 'content', ...extra }).block
    expect(grep({})).toBe(false)
    expect(grep({ '-A': 1 })).toBe(true)
    expect(grep({ '-C': 2 })).toBe(true)
    expect(tool('Grep', { pattern: 'end', path: 'src', output_mode: 'content', '-B': 1 }).block).toBe(true)
    expect(tool('Grep', { pattern: 'deploy:\\s+token', path: 'src', output_mode: 'content', multiline: true }).block).toBe(true)
    expect(tool('Grep', { pattern: 'deploy:\\s+nothing', path: 'src', output_mode: 'content', multiline: true }).block).toBe(false)
  })

  it("reads ripgrep's inline flags and named groups", () => {
    expect(tool('Grep', { pattern: '(?i)stripe_secret', output_mode: 'content' }).block).toBe(true)
    expect(tool('Grep', { pattern: '(?P<k>STRIPE)_SECRET', output_mode: 'content' }).block).toBe(true)
    expect(tool('Grep', { pattern: 'STRIPE[[:upper:]_]+=', output_mode: 'content' }).block).toBe(true)
  })

  it("Gemini's include narrows its search the same way", () => {
    expect(tool('search_file_content', { pattern: 'STRIPE_SECRET_KEY' }, 'gemini').block).toBe(true)
    expect(tool('search_file_content', { pattern: 'STRIPE_SECRET_KEY', include: '*.ts' }, 'gemini').block).toBe(false)
  })
})

describe('grep, rg and git grep in a shell', () => {
  it.each([
    'grep -rn STRIPE_SECRET_KEY .',
    'grep -d recurse STRIPE_SECRET_KEY .',
    'grep --directories=recurse STRIPE_SECRET_KEY .',
    'grep -rn STRIPE_SECRET_KEY --include=*.env .',
    'grep -rn STRIPE_SECRET_KEY --exclude=*.ts .',
    'rg --hidden --no-ignore STRIPE_SECRET_KEY',
    'rg -uu STRIPE_SECRET_KEY',
    "rg --hidden -g '.env' STRIPE_SECRET_KEY",
    'rg -T ts --hidden --no-ignore STRIPE_SECRET_KEY',
    'git grep -n access_key',
    'git grep --no-index STRIPE_SECRET_KEY',
    'grep -A1 deploy src/notes.txt',
    'grep -rA1 deploy src',
    'grep -r -C 2 deploy src',
    'grep -r -2 deploy src',
    'grep --after-context=1 deploy src/notes.txt',
    'grep -f patterns.txt .env',
    'grep -z STRIPE .env',
    'rg --hidden --no-ignore aws_key',
  ])('blocks %s', (command) => {
    expect(bash(command).block, command).toBe(true)
  })

  it.each([
    'grep -rn STRIPE_SECRET_KEY --include=*.ts .',
    "grep -rn STRIPE_SECRET_KEY --include='*.{ts,tsx}' .",
    'grep -rn STRIPE_SECRET_KEY --exclude=.env .',
    'grep -rn STRIPE_SECRET_KEY --exclude=.env --exclude-dir=local .',
    'grep -rn aws_key --exclude-dir=local .',
    'rg STRIPE_SECRET_KEY',
    // .env and local/ are in .gitignore, which rg reads.
    'rg --hidden STRIPE_SECRET_KEY',
    'rg aws_key',
    'rg -g "*.ts" STRIPE_SECRET_KEY',
    "rg -g '!.env' --hidden --no-ignore STRIPE_SECRET_KEY",
    'rg -t ts STRIPE_SECRET_KEY',
    'rg --type=ts --hidden --no-ignore STRIPE_SECRET_KEY',
    // git grep reads the files git tracks: .env is ignored.
    'git grep -n STRIPE_SECRET_KEY',
    'git grep --untracked STRIPE_SECRET_KEY',
    "git grep -n access_key -- '*.ts'",
    'grep deploy src/notes.txt',
    'grep -r deploy src',
    'grep -rl deploy src',
  ])('lets through %s', (command) => {
    expect(bash(command).block, command).toBe(false)
  })
})

describe('a folder too large to check in time', () => {
  let big: string
  beforeAll(() => {
    big = realpathSync(tempDir('search-big'))
    writeFileSync(join(big, '.env'), `TOKEN=${GITHUB_TOKEN}\n`)
    mkdirSync(join(big, 'icons'))
    for (let i = 0; i <= 5000; i++) writeFileSync(join(big, 'icons', `i${i}.svg`), '<svg/>\n')
  })
  afterAll(() => removeDir(big))
  const at = (command: string, cwd = big): Verdict => evaluate({ base: [cwd], inline: { text: command, what: 'command' } }, undefined)
  const grepTool = (pattern: string, cwd = big): Verdict =>
    evaluate(parse('claude', JSON.stringify({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Grep', tool_input: { pattern, output_mode: 'content' } })).check!, undefined)

  it('searches 5,001 small files with a pattern: the secret is found, a clean pattern passes', () => {
    expect(grepTool('TOKEN').block).toBe(true)
    expect(at('grep -rn TOKEN .').block).toBe(true)
    expect(grepTool('nothing-here').block).toBe(false)
    expect(at('grep -rn nothing-here .').block).toBe(false)
  })

  it('blocks a read of every line of more than 5,000 files, and says why', () => {
    const v = at('find . -type f -exec cat {} +')
    expect(reason(v)).toMatch(/it holds more than 5000 files or 64 MB to search, too many to check in time/)
    expect(reason(v)).toMatch(/Search a narrower folder/)
    expect(at('grep -rv nothing-here .').block).toBe(true)
  })

  it('blocks a search over a file larger than it can read in time', () => {
    mkdirSync(join(big, 'data'))
    // Text for the first 16 KB, where grep and this decide what a file is, then a sparse hole: no disk used.
    writeFileSync(join(big, 'data', 'dump.csv'), 'a,b\n'.repeat(4096))
    truncateSync(join(big, 'data', 'dump.csv'), 300 * 1024 * 1024)
    expect(reason(grepTool('nothing-here'))).toMatch(/data\/dump\.csv under it is larger than 256 MB, too large to check in time/)
    expect(reason(at('rg nothing-here'))).toMatch(/larger than 256 MB/)
  })

  it('skips a binary file whatever its size, as grep does, and stops at 8 MB of matching lines', () => {
    const dir = realpathSync(tempDir('search-binary'))
    try {
      writeFileSync(join(dir, 'zeros.dat'), Buffer.alloc(16))
      truncateSync(join(dir, 'zeros.dat'), 400 * 1024 * 1024)
      writeFileSync(join(dir, 'rows.txt'), 'row alice 1234\n'.repeat(700_000))
      expect(grepTool('nothing-here', dir).block).toBe(false)
      expect(at('grep -rn bob .', dir).block).toBe(false)
      expect(reason(at('grep -rn alice .', dir))).toMatch(/the files in this folder: the lines it matches come to more than 8 MB/)
    } finally {
      removeDir(dir)
    }
  })

  it('leaves out a folder .contextiaignore lists before counting what is in it', () => {
    const dir = realpathSync(tempDir('search-ignored'))
    try {
      writeFileSync(join(dir, '.contextiaignore'), 'data/\n')
      writeFileSync(join(dir, '.env'), `TOKEN=${GITHUB_TOKEN}\n`)
      mkdirSync(join(dir, 'data'))
      writeFileSync(join(dir, 'data', 'dump.csv'), 'a,b\n'.repeat(4096))
      truncateSync(join(dir, 'data', 'dump.csv'), 300 * 1024 * 1024)
      for (let i = 0; i <= 5000; i++) writeFileSync(join(dir, 'data', `r${i}.txt`), 'row\n')
      expect(grepTool('nothing-here', dir).block).toBe(false)
      expect(at('find . -type f -exec cat {} +', dir).block).toBe(true) // .env, every line
      expect(at('find data -type f -exec cat {} +', dir).block).toBe(false)
      expect(grepTool('TOKEN', dir).block).toBe(true)
    } finally {
      removeDir(dir)
    }
  })
})

describe('a pattern tested on the whole file first', () => {
  it('still finds a line when the pattern looks past its ends, and CRLF lines', () => {
    const dir = realpathSync(tempDir('search-crlf'))
    try {
      writeFileSync(join(dir, 'a.txt'), `x\r\nkey=${GITHUB_TOKEN}\r\ny\r\n`)
      const at = (command: string): boolean => evaluate({ base: [dir], inline: { text: command, what: 'command' } }, undefined).block
      expect(at('grep -rw key .')).toBe(true)
      expect(at("grep -rE 'key=[A-Za-z0-9_]+$' .")).toBe(true)
      expect(at("grep -rP '(?<!x)key(?!\\s)' .")).toBe(true)
      expect(at("grep -rE '(k)ey=\\1' .")).toBe(false)
      expect(at('grep -rw nothing .')).toBe(false)
    } finally {
      removeDir(dir)
    }
  })
})
