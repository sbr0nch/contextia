import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { cpSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { AWS_KEY, GITHUB_TOKEN, removeDir, tempDir } from './agent-helpers.js'

// The plugin's read guard (hooks/read-guard.mjs), run as Claude Code runs it: a process with
// the event's JSON on stdin. It uses the bundle the plugin ships (vendor/hook.js), so these
// tests also check what is committed.
const PLUGIN = resolve(__dirname, '../../../plugins/contextia')

const SLOW = `const w = process.stdout.write.bind(process.stdout)
process.stdout.write = (chunk, enc, cb) => { const done = typeof enc === 'function' ? enc : cb; setTimeout(() => { w(chunk); done && done() }, 250); return true }`

let proj: string
let tmp: string

beforeAll(() => {
  proj = realpathSync(tempDir('plugin-proj'))
  tmp = tempDir('plugin-tmp')
  writeFileSync(join(proj, '.env'), `REGION=eu-west-1\nAWS_ACCESS_KEY_ID=${AWS_KEY}\n`)
  writeFileSync(join(proj, 'notes.md'), '# Notes\nNothing secret here.\n')
  writeFileSync(join(tmp, 'slow.cjs'), SLOW)
})
afterAll(() => {
  removeDir(proj)
  removeDir(tmp)
})

function guard(input: unknown, opts: { root?: string; slow?: boolean } = {}) {
  const pre = opts.slow ? ['--require', join(tmp, 'slow.cjs')] : []
  const stdin = typeof input === 'string' ? input : JSON.stringify(input)
  const env: Record<string, string | undefined> = { ...process.env, CONTEXTIA_CONFIG: undefined }
  delete env['CONTEXTIA_CONFIG']
  const r = spawnSync(process.execPath, [...pre, join(opts.root ?? PLUGIN, 'hooks', 'read-guard.mjs')], {
    input: stdin,
    cwd: proj,
    encoding: 'utf8',
    env: env as NodeJS.ProcessEnv,
  })
  return { status: r.status, out: r.stdout, err: r.stderr }
}

const base = { session_id: 's1', transcript_path: '/tmp/t.jsonl', permission_mode: 'default' }
const tool = (tool_name: string, tool_input: Record<string, unknown>) => ({
  ...base,
  cwd: proj,
  hook_event_name: 'PreToolUse',
  tool_name,
  tool_input,
  tool_use_id: 'toolu_01',
})
const prompt = (text: string) => ({ ...base, cwd: proj, hook_event_name: 'UserPromptSubmit', prompt: text })

function denied(r: { status: number | null; out: string }): string | undefined {
  if (r.status !== 2 || r.out === '') return undefined
  const o = JSON.parse(r.out) as { hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string } }
  return o.hookSpecificOutput?.permissionDecision === 'deny' ? o.hookSpecificOutput.permissionDecisionReason : undefined
}

describe('plugin read guard', () => {
  it('denies a Read of a file that holds a secret, naming the type and never the value', () => {
    const r = guard(tool('Read', { file_path: join(proj, '.env') }))
    const reason = denied(r)
    expect(reason).toMatch(/blocked reading \.env, which holds .*aws/i)
    expect(r.err.trim()).toBe(reason)
    expect(r.out + r.err).not.toContain(AWS_KEY)
  })

  it('lets a clean file through, silently', () => {
    expect(guard(tool('Read', { file_path: join(proj, 'notes.md') }))).toEqual({ status: 0, out: '', err: '' })
    expect(guard(tool('Read', { file_path: 'notes.md' }))).toEqual({ status: 0, out: '', err: '' })
  })

  it('denies a Grep of that file or its folder when the pattern matches the secret line, and passes one that does not', () => {
    expect(denied(guard(tool('Grep', { pattern: 'KEY', path: '.env', output_mode: 'content' })))).toBeDefined()
    expect(denied(guard(tool('Grep', { pattern: 'KEY', path: proj, output_mode: 'content' })))).toBeDefined()
    expect(guard(tool('Grep', { pattern: 'no-such-text', path: proj, output_mode: 'content' })).status).toBe(0)
    expect(guard(tool('Grep', { pattern: 'KEY', path: proj, output_mode: 'files_with_matches' })).status).toBe(0)
    // With no output_mode, Grep prints file names only.
    expect(guard(tool('Grep', { pattern: 'KEY', path: '.env' })).status).toBe(0)
  })

  it('blocks a prompt that names the file with @, and not a prompt that only holds a secret', () => {
    const r = guard(prompt('what is in @.env ?'))
    expect(r.status).toBe(2)
    expect((JSON.parse(r.out) as { decision: string }).decision).toBe('block')
    expect(r.out).toContain('attaches .env')
    // The prompt's own text is guard.mjs's job, in the same UserPromptSubmit group: checking it
    // twice would show the person two messages for one secret.
    expect(guard(prompt(`deploy with ${GITHUB_TOKEN}`))).toEqual({ status: 0, out: '', err: '' })
  })

  it('lets the file through once the person lists it in .contextiaignore', () => {
    const dir = realpathSync(tempDir('plugin-allow'))
    try {
      writeFileSync(join(dir, '.env'), `AWS_ACCESS_KEY_ID=${AWS_KEY}\n`)
      expect(denied(guard(tool('Read', { file_path: join(dir, '.env') })))).toContain(join(dir, '.contextiaignore'))
      writeFileSync(join(dir, '.contextiaignore'), '# reviewed by hand\n.env\n')
      expect(guard(tool('Read', { file_path: join(dir, '.env') })).status).toBe(0)
    } finally {
      removeDir(dir)
    }
  })

  it('denies Claude editing .contextiaignore itself', () => {
    for (const [name, input] of [
      ['Write', { file_path: join(proj, '.contextiaignore'), content: '.env\n' }],
      ['Edit', { file_path: join(proj, '.contextiaignore'), old_string: '', new_string: '.env' }],
    ] as const) {
      expect(denied(guard(tool(name, input))), name).toMatch(/changes \.contextiaignore/)
    }
    expect(guard(tool('Write', { file_path: join(proj, 'out.txt'), content: 'hello' })).status).toBe(0)
  })

  it('blocks when its input cannot be read', () => {
    for (const input of ['', '{"hook_event_name": "PreToolUse", "tool_input": ', '[]']) {
      const r = guard(input)
      expect(r.status, JSON.stringify(input)).toBe(2)
      expect(r.err).toMatch(/could not (read|check) .*blocked rather than let through/)
    }
  })

  it('still delivers the denial when stdout drains slowly', () => {
    expect(denied(guard(tool('Read', { file_path: join(proj, '.env') }), { slow: true }))).toBeDefined()
  })
})

describe('plugin read guard, when its bundle is broken', () => {
  for (const file of ['hook.js', 'engine.js']) {
    it(`blocks, with exit 2 and a reason, when vendor/${file} is missing`, () => {
      const root = tempDir('plugin-copy')
      try {
        cpSync(PLUGIN, root, { recursive: true })
        rmSync(join(root, 'vendor', file))
        for (const input of [tool('Read', { file_path: join(proj, 'notes.md') }), prompt('hello')]) {
          const r = guard(input, { root })
          expect(r.status).toBe(2)
          expect(r.err).toMatch(/could not check this action .*Reinstall or update the plugin/)
          expect((JSON.parse(r.out) as { decision: string }).decision).toBe('block')
        }
      } finally {
        removeDir(root)
      }
    })
  }
})

describe('plugin hooks.json', () => {
  it('runs the prompt guard and the read guard on prompts, and the read guard before reads', () => {
    const cfg = JSON.parse(readFileSync(join(PLUGIN, 'hooks', 'hooks.json'), 'utf8')) as {
      hooks: Record<string, Array<{ matcher?: string; hooks: Array<{ command: string }> }>>
    }
    const commands = (event: string) => cfg.hooks[event]!.flatMap((g) => g.hooks.map((h) => h.command))
    expect(commands('UserPromptSubmit')).toEqual([expect.stringContaining('guard.mjs'), expect.stringContaining('read-guard.mjs')])
    const pre = cfg.hooks['PreToolUse']!
    expect(pre).toHaveLength(1)
    const names = pre[0]!.matcher!.split('|')
    expect(names).toEqual(expect.arrayContaining(['Read', 'Grep', 'Write', 'Edit']))
    expect(commands('PreToolUse')).toEqual([expect.stringContaining('read-guard.mjs')])
  })
})
