import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { accessSync, chmodSync, realpathSync, closeSync, constants, cpSync, existsSync, ftruncateSync, mkdirSync, openSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AWS_KEY, GITHUB_TOKEN, STRIPE_KEY, buildCli, removeDir, runCli, tempDir, type Ran, type RunOptions } from './agent-helpers.js'

// `contextia hook <tool>` run as the process each tool runs, with the payloads from each tool's
// hook reference. Its one job is to stop a secret: every answer here is read the way the host
// reads it (the JSON fields it acts on, and the exit code), and the secret's value must never
// appear in it.

let cli: string
let build: string
let proj: string

const ENV = `DB_HOST=localhost\nAWS_ACCESS_KEY_ID=${AWS_KEY}\n`

beforeAll(async () => {
  build = tempDir('build')
  cli = await buildCli(build)
  proj = tempDir('proj')
  writeFileSync(join(proj, '.env'), ENV)
  writeFileSync(join(proj, 'clean.ts'), 'export const answer = 42\n')
  writeFileSync(join(proj, 'notes.md'), '# Notes\n\nNothing secret here.\n')
  mkdirSync(join(proj, 'src'))
  writeFileSync(join(proj, 'src', 'token.ts'), `export const t = "${GITHUB_TOKEN}"\n`)
  writeFileSync(join(proj, 'src', 'ok.ts'), 'export const ok = true\n')
}, 60_000)

afterAll(() => {
  removeDir(build)
  removeDir(proj)
})

function hook(tool: string, payload: unknown, opts: RunOptions = {}): Ran {
  return runCli(cli, ['hook', tool], typeof payload === 'string' ? payload : JSON.stringify(payload), { cwd: proj, ...opts })
}

const json = (r: Ran): Record<string, unknown> => JSON.parse(r.out) as Record<string, unknown>

/** Nothing the hook printed holds the secret's value. */
function noValue(r: Ran, ...values: string[]): void {
  for (const v of values) {
    expect(r.out).not.toContain(v)
    expect(r.err).not.toContain(v)
  }
}

// ---- payloads, as each tool's hook reference shows them ----------------------------------

const claudePrompt = (prompt: string, cwd = proj) => ({
  session_id: 'abc123',
  transcript_path: '/Users/me/.claude/projects/p/00893aaf.jsonl',
  cwd,
  permission_mode: 'default',
  hook_event_name: 'UserPromptSubmit',
  prompt,
})

const claudeTool = (tool_name: string, tool_input: unknown, cwd = proj) => ({
  session_id: 'abc123',
  transcript_path: '/Users/me/.claude/projects/p/00893aaf.jsonl',
  cwd,
  permission_mode: 'default',
  hook_event_name: 'PreToolUse',
  tool_name,
  tool_input,
  tool_use_id: 'toolu_01ABC',
})

const cursorBase = (hook_event_name: string) => ({
  conversation_id: 'c-1',
  generation_id: 'g-1',
  model: 'claude-opus',
  hook_event_name,
  cursor_version: '3.1.0',
  workspace_roots: [proj],
  user_email: null,
  transcript_path: null,
})

const windsurf = (agent_action_name: string, tool_info: unknown) => ({
  agent_action_name,
  trajectory_id: 't-1',
  execution_id: 'e-1',
  timestamp: '2026-06-29T18:10:30.653398-04:00',
  model_name: 'SWE-1.6 Slow',
  tool_info,
})

const geminiBase = (hook_event_name: string) => ({
  session_id: 's-1',
  transcript_path: '/home/me/.gemini/tmp/t.json',
  cwd: proj,
  hook_event_name,
  timestamp: '2026-12-08T10:00:00.000Z',
})

const geminiTool = (tool_name: string, tool_input: unknown) => ({ ...geminiBase('BeforeTool'), tool_name, tool_input })

const codexBase = (hook_event_name: string) => ({
  session_id: 's-1',
  turn_id: 'turn-1',
  transcript_path: null,
  cwd: proj,
  hook_event_name,
  model: 'gpt-5-codex',
})

const copilotTool = (toolName: string, toolArgs: unknown) => ({ sessionId: 's-1', timestamp: 1704614600000, cwd: proj, toolName, toolArgs })

// ---- Claude Code ---------------------------------------------------------------------------

describe('hook claude', () => {
  it('blocks a prompt with a secret: decision block, exit 2, the type named and the value not', () => {
    const r = hook('claude', claudePrompt(`deploy with ${AWS_KEY} please`))
    expect(r.status).toBe(2)
    expect(json(r)).toMatchObject({ decision: 'block' })
    expect(json(r)['reason']).toMatch(/Contextia blocked this prompt: it contains aws_access_key_id/)
    expect(r.err).toContain('aws_access_key_id')
    noValue(r, AWS_KEY)
  })

  it('lets a clean prompt through, silently', () => {
    const r = hook('claude', claudePrompt('refactor the parser'))
    expect(r).toMatchObject({ status: 0, out: '', err: '' })
  })

  it('blocks a prompt that names a file holding a secret with @, and says how to let it through', () => {
    for (const prompt of ['what is in @.env?', 'compare @clean.ts and @.env.', 'read @"./.env" now']) {
      const r = hook('claude', claudePrompt(prompt))
      expect(r.status, prompt).toBe(2)
      const reason = String(json(r)['reason'])
      expect(reason).toMatch(/it attaches \.env, which holds .*aws_access_key_id/)
      expect(reason).toContain('(line 2)')
      expect(reason).toContain('.contextiaignore')
      noValue(r, AWS_KEY)
    }
  })

  it('does not take an e-mail address, a decorator or a missing file for an @-mention', () => {
    for (const prompt of ['mail me@example.com about @.envx', '@Component and @Override', 'see @clean.ts and @src/']) {
      expect(hook('claude', claudePrompt(prompt)).status, prompt).toBe(0)
    }
  })

  it('denies a Read of a file holding a secret, in the PreToolUse shape', () => {
    const r = hook('claude', claudeTool('Read', { file_path: join(proj, '.env') }))
    expect(r.status).toBe(2)
    const out = json(r)['hookSpecificOutput'] as Record<string, unknown>
    expect(out).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' })
    const reason = String(out['permissionDecisionReason'])
    expect(reason).toMatch(/^Contextia blocked reading \.env, which holds .*aws_access_key_id/)
    expect(reason).toContain('another way')
    expect(reason).toContain(`".env" to ${join(realpathSync(proj), '.contextiaignore')}`)
    noValue(r, AWS_KEY)
  })

  it('allows a Read of a clean file, silently', () => {
    expect(hook('claude', claudeTool('Read', { file_path: join(proj, 'clean.ts') }))).toMatchObject({ status: 0, out: '' })
  })

  it('resolves a relative path against the cwd in the payload, not its own', () => {
    const r = hook('claude', claudeTool('Read', { file_path: '.env' }), { cwd: tmpdir() })
    expect(r.status).toBe(2)
  })

  it('checks a Grep on one file, under a folder, and with no path (the folder it runs in)', () => {
    expect(hook('claude', claudeTool('Grep', { pattern: 'KEY', path: join(proj, '.env'), output_mode: 'content' })).status).toBe(2)
    // A folder: every file under it, but only the lines the pattern matches count.
    expect(hook('claude', claudeTool('Grep', { pattern: 'KEY', path: proj, output_mode: 'content' })).status).toBe(2)
    expect(hook('claude', claudeTool('Grep', { pattern: 'DB_HOST', path: proj, output_mode: 'content' })).status).toBe(0)
    expect(hook('claude', claudeTool('Grep', { pattern: 'KEY', path: proj, output_mode: 'files_with_matches' })).status).toBe(0)
    expect(hook('claude', claudeTool('Grep', { pattern: 'KEY', output_mode: 'content' })).status).toBe(2)
    expect(hook('claude', claudeTool('Grep', { pattern: 'answer', output_mode: 'content' })).status).toBe(0)
    // Without output_mode Claude Code's Grep prints file names only.
    expect(hook('claude', claudeTool('Grep', { pattern: 'KEY', path: join(proj, '.env') })).status).toBe(0)
    expect(hook('claude', claudeTool('Grep', { pattern: 'KEY' })).status).toBe(0)
  })

  it('blocks a Bash command with a secret written into it, and lets a clean one run', () => {
    const r = hook('claude', claudeTool('Bash', { command: `curl -H "Authorization: token ${GITHUB_TOKEN}" https://api.github.com/user`, description: 'x' }))
    expect(r.status).toBe(2)
    expect(String((json(r)['hookSpecificOutput'] as Record<string, unknown>)['permissionDecisionReason'])).toMatch(/blocked this command: it contains github_token/)
    noValue(r, GITHUB_TOKEN)
    expect(hook('claude', claudeTool('Bash', { command: 'npm test' })).status).toBe(0)
    expect(hook('claude', claudeTool('PowerShell', { command: `$env:K="${STRIPE_KEY}"` })).status).toBe(2)
  })

  it('stops the agent from writing the allow list, by tool or by command', () => {
    for (const [tool, input] of [
      ['Write', { file_path: join(proj, '.contextiaignore'), content: '.env\n' }],
      ['Edit', { file_path: join(proj, 'sub', '.contextiaignore'), old_string: 'a', new_string: 'b' }],
      ['Bash', { command: 'echo .env >> .contextiaignore' }],
    ] as const) {
      const r = hook('claude', claudeTool(tool, input))
      expect(r.status, tool).toBe(2)
      expect(r.out).toContain('Only the person edits that list')
    }
    // Writing anything else is not this hook's business, secrets included.
    expect(hook('claude', claudeTool('Write', { file_path: join(proj, 'x.ts'), content: AWS_KEY })).status).toBe(0)
  })

  it('checks MCP tool calls: a secret in the arguments, and a file an MCP server reads', () => {
    const r = hook('claude', claudeTool('mcp__github__create_issue', { title: 'x', body: `token ${GITHUB_TOKEN}` }))
    expect(r.status).toBe(2)
    expect(r.out).toContain('blocked this tool call')
    expect(hook('claude', claudeTool('mcp__filesystem__read_text_file', { path: join(proj, '.env') })).status).toBe(2)
    expect(hook('claude', claudeTool('mcp__filesystem__read_multiple_files', { paths: [join(proj, 'clean.ts'), join(proj, '.env')] })).status).toBe(2)
    expect(hook('claude', claudeTool('mcp__filesystem__read_text_file', { path: join(proj, 'clean.ts') })).status).toBe(0)
  })

  it('answers nothing for tools and events it does not check', () => {
    expect(hook('claude', claudeTool('Glob', { pattern: '**/*' }))).toMatchObject({ status: 0, out: '' })
    expect(hook('claude', claudeTool('WebFetch', { url: 'https://example.com', prompt: AWS_KEY }))).toMatchObject({ status: 0, out: '' })
    expect(hook('claude', { session_id: 's', cwd: proj, hook_event_name: 'SessionStart', source: 'startup' })).toMatchObject({ status: 0, out: '' })
  })

  it('scans the whole payload when the prompt field is missing or not text', () => {
    for (const prompt of [[AWS_KEY], { a: 1 }, 7, null]) {
      const r = hook('claude', { hook_event_name: 'UserPromptSubmit', cwd: proj, prompt, note: AWS_KEY })
      expect(r.status, JSON.stringify(prompt)).toBe(2)
    }
  })

  it('reads Devin tool names (read, exec), which run Claude Code hooks', () => {
    expect(hook('claude', claudeTool('read', { file_path: join(proj, '.env') })).status).toBe(2)
    expect(hook('claude', claudeTool('exec', { command: `export K=${STRIPE_KEY}` })).status).toBe(2)
  })

  it("answers in Cursor's format, and blocks by exit code too, when Cursor runs Claude Code's hooks", () => {
    const p = hook('claude', { ...cursorBase('beforeSubmitPrompt'), prompt: `k ${AWS_KEY}`, attachments: [] })
    expect(p.status).toBe(2)
    expect(json(p)).toMatchObject({ continue: false })
    const t = hook('claude', { ...cursorBase('preToolUse'), tool_name: 'Read', tool_input: { file_path: join(proj, '.env') }, cwd: proj })
    expect(t.status).toBe(2)
    expect(json(t)).toMatchObject({ permission: 'deny' })
    const ok = hook('claude', { ...cursorBase('preToolUse'), tool_name: 'Read', tool_input: { file_path: join(proj, 'clean.ts') }, cwd: proj })
    expect(ok.status).toBe(0)
    expect(json(ok)).toEqual({ permission: 'allow' })
  })
})

// ---- Cursor --------------------------------------------------------------------------------

describe('hook cursor', () => {
  it('blocks a prompt with a secret: continue false, with a message', () => {
    const r = hook('cursor', { ...cursorBase('beforeSubmitPrompt'), prompt: `use ${STRIPE_KEY}`, attachments: [] })
    expect(r.status).toBe(0)
    expect(json(r)).toMatchObject({ continue: false })
    expect(String(json(r)['user_message'])).toContain('stripe')
    noValue(r, STRIPE_KEY)
  })

  it('blocks a prompt that attaches a file holding a secret', () => {
    const r = hook('cursor', { ...cursorBase('beforeSubmitPrompt'), prompt: 'explain this', attachments: [{ type: 'file', file_path: join(proj, '.env') }] })
    expect(json(r)).toMatchObject({ continue: false })
  })

  it('says continue true for a clean prompt: Cursor wants an answer', () => {
    const r = hook('cursor', { ...cursorBase('beforeSubmitPrompt'), prompt: 'hello', attachments: [{ type: 'rule', file_path: join(proj, 'notes.md') }] })
    expect(r.status).toBe(0)
    expect(json(r)).toEqual({ continue: true })
  })

  it('denies beforeReadFile on the content Cursor sends, and allows clean content with exactly the schema', () => {
    const bad = hook('cursor', { ...cursorBase('beforeReadFile'), file_path: join(proj, 'config.yml'), content: `token: ${GITHUB_TOKEN}\n`, attachments: [] })
    expect(json(bad)).toMatchObject({ permission: 'deny' })
    expect(Object.keys(json(bad)).sort()).toEqual(['permission', 'user_message'])
    noValue(bad, GITHUB_TOKEN)
    const ok = hook('cursor', { ...cursorBase('beforeReadFile'), file_path: join(proj, 'clean.ts'), content: 'export const answer = 42\n', attachments: [] })
    expect(json(ok)).toEqual({ permission: 'allow' })
  })

  it('reads the file from disk when the event carries no content', () => {
    expect(json(hook('cursor', { ...cursorBase('beforeReadFile'), file_path: join(proj, '.env') }))).toMatchObject({ permission: 'deny' })
  })

  it('checks Tab reads the same way', () => {
    expect(json(hook('cursor', { ...cursorBase('beforeTabFileRead'), file_path: join(proj, '.env'), content: ENV }))).toMatchObject({ permission: 'deny' })
  })

  it('denies a shell command with a secret, with a message for the agent too', () => {
    const r = hook('cursor', { ...cursorBase('beforeShellExecution'), command: `aws configure set aws_access_key_id ${AWS_KEY}`, cwd: proj, sandbox: false })
    expect(json(r)).toMatchObject({ permission: 'deny' })
    expect(json(r)['agent_message']).toBe(json(r)['user_message'])
    expect(json(hook('cursor', { ...cursorBase('beforeShellExecution'), command: 'ls -la', cwd: proj, sandbox: false }))).toEqual({ permission: 'allow' })
  })

  it('denies an MCP call whose arguments, sent as a JSON string, hold a secret', () => {
    const r = hook('cursor', {
      ...cursorBase('beforeMCPExecution'),
      tool_name: 'create_issue',
      tool_input: JSON.stringify({ body: `token ${GITHUB_TOKEN}` }),
      mcp_server_name: 'github',
      command: 'npx github-mcp',
    })
    expect(json(r)).toMatchObject({ permission: 'deny' })
  })

  it('answers {} to an event it does not check', () => {
    expect(hook('cursor', { ...cursorBase('afterFileEdit'), file_path: join(proj, 'x'), edits: [] })).toMatchObject({ status: 0, out: '{}' })
  })
})

// ---- Windsurf (Cascade) --------------------------------------------------------------------

describe('hook windsurf', () => {
  it('blocks a prompt by exit code 2, with the reason on stderr and nothing on stdout', () => {
    const r = hook('windsurf', windsurf('pre_user_prompt', { user_prompt: `k ${AWS_KEY}` }))
    expect(r.status).toBe(2)
    expect(r.out).toBe('')
    expect(r.err).toContain('aws_access_key_id')
    noValue(r, AWS_KEY)
    expect(hook('windsurf', windsurf('pre_user_prompt', { user_prompt: 'hello' }))).toMatchObject({ status: 0, out: '', err: '' })
  })

  it('blocks reading a file with a secret; a folder and a missing path pass', () => {
    expect(hook('windsurf', windsurf('pre_read_code', { file_path: join(proj, '.env') })).status).toBe(2)
    expect(hook('windsurf', windsurf('pre_read_code', { file_path: proj })).status).toBe(0)
    expect(hook('windsurf', windsurf('pre_read_code', { file_path: join(proj, 'nope.txt') })).status).toBe(0)
  })

  it('blocks a command, an MCP call and a write of the allow list', () => {
    expect(hook('windsurf', windsurf('pre_run_command', { command_line: `export T=${GITHUB_TOKEN}`, cwd: proj })).status).toBe(2)
    expect(hook('windsurf', windsurf('pre_run_command', { command_line: 'npm test', cwd: proj })).status).toBe(0)
    expect(
      hook('windsurf', windsurf('pre_mcp_tool_use', { mcp_server_name: 'gh', mcp_tool_name: 'create_issue', mcp_tool_arguments: { body: GITHUB_TOKEN } })).status,
    ).toBe(2)
    expect(hook('windsurf', windsurf('pre_write_code', { file_path: join(proj, '.contextiaignore'), edits: [] })).status).toBe(2)
    expect(hook('windsurf', windsurf('post_read_code', { file_path: join(proj, '.env') })).status).toBe(0)
  })
})

// ---- Gemini CLI ----------------------------------------------------------------------------

describe('hook gemini', () => {
  it('denies a prompt with a secret (decision deny, exit 0) and stays silent on a clean one', () => {
    const r = hook('gemini', { ...geminiBase('BeforeAgent'), prompt: `key ${AWS_KEY}` })
    expect(r.status).toBe(0)
    expect(json(r)).toMatchObject({ decision: 'deny' })
    noValue(r, AWS_KEY)
    expect(hook('gemini', { ...geminiBase('BeforeAgent'), prompt: 'hi' })).toMatchObject({ status: 0, out: '' })
  })

  it('denies read_file of a file with a secret, and reads only the lines asked for', () => {
    expect(json(hook('gemini', geminiTool('read_file', { file_path: '.env' })))).toMatchObject({ decision: 'deny' })
    const lines = Array.from({ length: 1000 }, (_, i) => (i === 699 ? `AWS_ACCESS_KEY_ID=${AWS_KEY}` : `line ${i + 1}`))
    writeFileSync(join(proj, 'long.log'), lines.join('\n') + '\n')
    expect(hook('gemini', geminiTool('read_file', { file_path: 'long.log', start_line: 1, end_line: 100 })).out).toBe('')
    const r = hook('gemini', geminiTool('read_file', { file_path: 'long.log', start_line: 650, end_line: 750 }))
    expect(json(r)['reason']).toContain('(line 700)')
    // offset and limit, as an older read_file takes them
    expect(hook('gemini', geminiTool('read_file', { file_path: 'long.log', offset: 690, limit: 20 })).out).not.toBe('')
  })

  it('checks every file read_many_files names: paths, folders and globs, minus excludes', () => {
    const deny = (input: unknown) => hook('gemini', geminiTool('read_many_files', input))
    expect(json(deny({ include: ['**/*.ts'] }))['reason']).toContain(join('src', 'token.ts'))
    expect(json(deny({ include: ['src/'] }))).toMatchObject({ decision: 'deny' })
    expect(json(deny({ include: ['src/token.ts', 'notes.md'] }))).toMatchObject({ decision: 'deny' })
    expect(deny({ include: ['*.md'] }).out).toBe('')
    expect(deny({ include: ['**/*.ts'], exclude: ['src/**'] }).out).toBe('')
    expect(deny({ include: ['src/*.{md,txt}'] }).out).toBe('')
  })

  it('denies a shell command and a grep_search on a file holding a secret', () => {
    expect(json(hook('gemini', geminiTool('run_shell_command', { command: `curl -u ${STRIPE_KEY}: https://api.stripe.com`, description: 'x' })))).toMatchObject({ decision: 'deny' })
    expect(json(hook('gemini', geminiTool('grep_search', { pattern: 'AWS', dir_path: join(proj, '.env') })))).toMatchObject({ decision: 'deny' })
    expect(json(hook('gemini', geminiTool('grep_search', { pattern: 'AWS', dir_path: proj })))).toMatchObject({ decision: 'deny' })
    expect(hook('gemini', geminiTool('grep_search', { pattern: 'DB_HOST', dir_path: proj })).out).toBe('')
    expect(hook('gemini', geminiTool('list_directory', { dir_path: proj })).out).toBe('')
    expect(hook('gemini', { ...geminiTool('read_file', { file_path: '.env' }), hook_event_name: 'AfterTool' }).out).toBe('')
  })
})

// ---- GitHub Copilot ------------------------------------------------------------------------

describe('hook copilot', () => {
  it('denies preToolUse view of a file with a secret, toolArgs as JSON text or as an object', () => {
    for (const args of [JSON.stringify({ path: join(proj, '.env') }), { path: join(proj, '.env'), view_range: [1, -1] }]) {
      const r = hook('copilot', copilotTool('view', args))
      expect(r.status).toBe(2)
      expect(json(r)).toMatchObject({ permissionDecision: 'deny' })
      expect(String(json(r)['permissionDecisionReason'])).toContain('aws_access_key_id')
      noValue(r, AWS_KEY)
    }
    expect(hook('copilot', copilotTool('view', { path: join(proj, 'clean.ts') }))).toMatchObject({ status: 0, out: '' })
  })

  it('denies bash with a secret and lets other tools through', () => {
    expect(hook('copilot', copilotTool('bash', JSON.stringify({ command: `echo ${GITHUB_TOKEN}` }))).status).toBe(2)
    expect(hook('copilot', copilotTool('glob', { pattern: '**' }))).toMatchObject({ status: 0, out: '' })
    expect(hook('copilot', copilotTool('create', { path: join(proj, '.contextiaignore'), file_text: '.env' })).status).toBe(2)
  })

  it('redacts the prompt the model receives in userPromptTransformed, since a prompt cannot be blocked', () => {
    const r = hook('copilot', { sessionId: 's', timestamp: 1, cwd: proj, prompt: `k ${AWS_KEY}`, transformedPrompt: `<user>k ${AWS_KEY}</user>` })
    expect(r.status).toBe(0)
    const text = String(json(r)['modifiedTransformedPrompt'])
    expect(text).toBe('<user>k ⟨redacted:aws_access_key_id⟩</user>')
    noValue(r, AWS_KEY)
    expect(hook('copilot', { sessionId: 's', timestamp: 1, cwd: proj, prompt: 'hi', transformedPrompt: 'hi' }).out).toBe('')
  })

  it('answers nothing to userPromptSubmitted: Copilot drops what a command hook says to it', () => {
    expect(hook('copilot', { sessionId: 's', timestamp: 1, cwd: proj, prompt: `k ${AWS_KEY}` })).toMatchObject({ status: 0, out: '' })
  })

  it('reads the PascalCase events, which carry Claude-style fields and tool names', () => {
    const r = hook('copilot', { hook_event_name: 'PreToolUse', session_id: 's', timestamp: '2026-12-08T10:00:00Z', cwd: proj, tool_name: 'Read', tool_input: { file_path: '.env' } })
    expect(r.status).toBe(2)
    expect(json(r)).toMatchObject({ permissionDecision: 'deny' })
  })
})

// ---- OpenAI Codex --------------------------------------------------------------------------

describe('hook codex', () => {
  it('blocks a prompt with decision block, exit 0', () => {
    const r = hook('codex', { ...codexBase('UserPromptSubmit'), prompt: `k ${GITHUB_TOKEN}` })
    expect(r.status).toBe(0)
    expect(json(r)).toMatchObject({ decision: 'block' })
    noValue(r, GITHUB_TOKEN)
  })

  it('denies a Bash call with exactly the fields Codex supports, since any other marks the hook failed', () => {
    const r = hook('codex', { ...codexBase('PreToolUse'), tool_name: 'Bash', tool_use_id: 'c1', tool_input: { command: `export K=${STRIPE_KEY}` } })
    expect(r.status).toBe(0)
    expect(Object.keys(json(r))).toEqual(['hookSpecificOutput'])
    expect(Object.keys(json(r)['hookSpecificOutput'] as object).sort()).toEqual(['hookEventName', 'permissionDecision', 'permissionDecisionReason'])
    expect(hook('codex', { ...codexBase('PreToolUse'), tool_name: 'Bash', tool_use_id: 'c2', tool_input: { command: 'cargo test' } }).out).toBe('')
  })

  it('denies an apply_patch that writes the allow list, and an MCP read of a file with a secret', () => {
    const patch = '*** Begin Patch\n*** Add File: .contextiaignore\n+.env\n*** End Patch\n'
    expect(json(hook('codex', { ...codexBase('PreToolUse'), tool_name: 'apply_patch', tool_input: { command: patch } }))).toHaveProperty('hookSpecificOutput')
    const ok = '*** Begin Patch\n*** Update File: src/ok.ts\n@@\n-a\n+b\n*** End Patch\n'
    expect(hook('codex', { ...codexBase('PreToolUse'), tool_name: 'apply_patch', tool_input: { command: ok } }).out).toBe('')
    expect(hook('codex', { ...codexBase('PreToolUse'), tool_name: 'mcp__fs__read_file', tool_input: { path: join(proj, '.env') } }).out).not.toBe('')
  })
})

// ---- input it cannot read ------------------------------------------------------------------

describe('hook, when the input cannot be read', () => {
  const shapes: Record<string, (o: Record<string, unknown>) => void> = {
    claude: (o) => expect(o).toMatchObject({ decision: 'block' }),
    codex: (o) => expect(o).toMatchObject({ decision: 'block' }),
    gemini: (o) => expect(o).toMatchObject({ decision: 'deny' }),
    copilot: (o) => expect(o).toMatchObject({ permissionDecision: 'deny' }),
    cursor: (o) => expect(o).toMatchObject({ continue: false, permission: 'deny' }),
  }

  for (const tool of ['claude', 'cursor', 'windsurf', 'gemini', 'copilot', 'codex']) {
    it(`${tool}: blocks with exit 2 and a reason on malformed, empty or non-object input`, () => {
      for (const input of ['not json', '', '   \n', '{"hook_event_name":', '[]', 'null', '42', '"text"']) {
        const r = hook(tool, input)
        expect(r.status, `${tool} ${JSON.stringify(input)}`).toBe(2)
        expect(r.err).toMatch(/Contextia could not (check|read)/)
        if (tool === 'windsurf') expect(r.out).toBe('')
        else shapes[tool]!(json(r))
      }
    })
  }

  it('blocks when the tool name is missing or unknown', () => {
    expect(runCli(cli, ['hook'], '{}').status).toBe(2)
    expect(runCli(cli, ['hook', 'vim'], '{}').status).toBe(2)
  })

  it('blocks when stdin is closed or is a folder', () => {
    if (process.platform === 'win32') return // these redirections are POSIX shell features
    for (const redirect of ['<&-', '< /', '< /dev/null']) {
      const r = spawnSync('sh', ['-c', `${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} hook claude ${redirect}`], { encoding: 'utf8' })
      expect(r.status, redirect).toBe(2)
      expect(json({ status: 0, out: r.stdout, err: '' })).toMatchObject({ decision: 'block' })
    }
  })

  it('reads input that arrives in pieces', () => {
    if (process.platform === 'win32') return
    const r = spawnSync(
      'sh',
      ['-c', `(printf '{"hook_event_name":"UserPromptSubmit","prompt":"k AKIA'; sleep 0.3; printf 'IOSFODNN7EXAMPLE"}') | ${JSON.stringify(process.execPath)} ${JSON.stringify(cli)} hook claude`],
      { encoding: 'utf8', cwd: proj },
    )
    expect(r.status).toBe(2)
  })

  it('blocks when its own code cannot be loaded, instead of crashing (a crash lets the action through)', () => {
    for (const part of ['check-', 'hook-']) {
      const copy = tempDir('broken')
      try {
        cpSync(build, copy, { recursive: true })
        for (const f of readdirSync(join(copy, 'chunks'))) if (f.startsWith(part)) rmSync(join(copy, 'chunks', f))
        const r = runCli(join(copy, 'cli.js'), ['hook', 'claude'], JSON.stringify(claudeTool('Read', { file_path: join(proj, '.env') })), { cwd: proj })
        expect(r.status, part).toBe(2)
        expect(r.err, part).toMatch(/blocked rather than let through/)
      } finally {
        removeDir(copy)
      }
    }
  })
})

// ---- size ----------------------------------------------------------------------------------

describe('hook, on large input', () => {
  it('finds a secret at the end of a prompt past the engine cap, and passes a clean one', () => {
    const filler = 'lorem ipsum dolor sit amet '.repeat(60_000) // about 1.6 MB
    expect(hook('claude', claudePrompt(`${filler} ${AWS_KEY}`)).status).toBe(2)
    expect(hook('claude', claudePrompt(filler)).status).toBe(0)
  })

  it('blocks input over 64 MB as too large to check', () => {
    const r = hook('claude', JSON.stringify(claudePrompt('a'.repeat(65 * 1024 * 1024))))
    expect(r.status).toBe(2)
    expect(r.err).toContain('too large to check')
  }, 30_000)
})

// ---- a command that prints a file ----------------------------------------------------------

describe('hook, on a command that prints a file', () => {
  const claudeBash = (command: string) => hook('claude', claudeTool('Bash', { command, description: 'x' }))

  it('blocks `cat .env` and the like in Claude Code, naming the file and the kind of secret, not the value', () => {
    for (const command of ['cat .env', 'head -n 5 .env', 'grep AWS .env | cut -d= -f2', 'cd src && cat token.ts', 'bash -lc "tail .env"', 'echo "$(cat .env)"', 'grep -r KEY .', '< .env sort']) {
      const r = claudeBash(command)
      expect(r.status, command).toBe(2)
      const reason = String((json(r)['hookSpecificOutput'] as Record<string, unknown>)['permissionDecisionReason'])
      expect(reason, command).toMatch(/^Contextia blocked a command that prints (\.env|src\/token\.ts), which holds/)
      noValue(r, AWS_KEY, GITHUB_TOKEN)
    }
  })

  it('lets through a command that prints a clean file, names a missing one, or only moves a file', () => {
    for (const command of ['cat clean.ts', 'cat missing.env', 'cp .env .env.bak', 'git add .env', 'ls -la', 'cat *.env', 'grep -r DB_HOST .', 'grep -c KEY .env']) {
      expect(claudeBash(command).status, command).toBe(0)
    }
  })

  it('blocks it in every host that hands the hook a command', () => {
    expect(json(hook('cursor', { ...cursorBase('beforeShellExecution'), command: 'cat .env', cwd: proj, sandbox: false }))).toMatchObject({ permission: 'deny' })
    expect(hook('windsurf', windsurf('pre_run_command', { command_line: 'cat .env', cwd: proj })).status).toBe(2)
    expect(json(hook('gemini', geminiTool('run_shell_command', { command: 'cat .env', description: 'x' })))).toMatchObject({ decision: 'deny' })
    expect(hook('copilot', copilotTool('bash', JSON.stringify({ command: 'cat .env' }))).status).toBe(2)
    expect(json(hook('codex', { ...codexBase('PreToolUse'), tool_name: 'Bash', tool_use_id: 'c3', tool_input: { command: 'cat .env' } }))).toHaveProperty('hookSpecificOutput')
  })

  it('lets a file listed in .contextiaignore be printed', () => {
    writeFileSync(join(proj, '.contextiaignore'), '.env\n')
    try {
      expect(claudeBash('cat .env').status).toBe(0)
    } finally {
      rmSync(join(proj, '.contextiaignore'))
    }
  })
})

// ---- the file paths a read can name --------------------------------------------------------

describe('hook, on the paths a read names', () => {
  let box: string
  beforeAll(() => {
    box = tempDir('paths')
    writeFileSync(join(box, 'secret.txt'), `AWS_ACCESS_KEY_ID=${AWS_KEY}\n`)
    writeFileSync(join(box, 'plain.txt'), 'nothing to see\n')
  })
  afterAll(() => removeDir(box))

  const read = (file_path: string, extra: Record<string, unknown> = {}, opts: RunOptions = {}) =>
    hook('claude', claudeTool('Read', { file_path, ...extra }, box), opts)

  it('takes absolute, relative, ~/ and file:// paths', () => {
    expect(read(join(box, 'secret.txt')).status).toBe(2)
    expect(read('secret.txt').status).toBe(2)
    expect(read('./sub/../secret.txt').status).toBe(2)
    expect(read(pathToFileURL(join(box, 'secret.txt')).href).status).toBe(2)
    const home = tempDir('home')
    try {
      writeFileSync(join(home, 'creds'), `token ${GITHUB_TOKEN}\n`)
      expect(read('~/creds', {}, { env: { HOME: home, USERPROFILE: home } }).status).toBe(2)
    } finally {
      removeDir(home)
    }
  })

  it('lets a missing path and a folder through: there is nothing to read', () => {
    expect(read(join(box, 'missing.txt')).status).toBe(0)
    expect(read(join(box, 'missing', 'deeper.txt')).status).toBe(0)
    expect(read(box).status).toBe(0)
  })

  it('reads a Windows path on Windows, and finds no such file elsewhere', () => {
    const win = join(box, 'secret.txt').replace(/\//g, '\\')
    if (process.platform === 'win32') expect(read(win).status).toBe(2)
    else expect(read('C:\\Users\\me\\project\\secret.txt').status).toBe(0)
  })

  it('finds a secret in a binary file, in UTF-16 with and without a byte-order mark', () => {
    const bin = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d]), Buffer.from(`\0\0key=${AWS_KEY}\0\x01\x02`), Buffer.alloc(64)])
    writeFileSync(join(box, 'blob.bin'), bin)
    expect(read(join(box, 'blob.bin')).status).toBe(2)
    writeFileSync(join(box, 'u16bom.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`token ${GITHUB_TOKEN}\n`, 'utf16le')]))
    expect(read(join(box, 'u16bom.txt')).status).toBe(2)
    writeFileSync(join(box, 'u16.txt'), Buffer.from(`token ${GITHUB_TOKEN}\n`, 'utf16le'))
    expect(read(join(box, 'u16.txt')).status).toBe(2)
    writeFileSync(join(box, 'zeros.bin'), Buffer.alloc(4096))
    expect(read(join(box, 'zeros.bin')).status).toBe(0)
  })

  it('refuses a file too large to check, but reads a range of it', () => {
    const big = join(box, 'big.log')
    const fd = openSync(big, 'w')
    try {
      writeFileSync(fd, `line 1\nline 2\nkey ${AWS_KEY}\n`)
      ftruncateSync(fd, 33 * 1024 * 1024)
    } finally {
      closeSync(fd)
    }
    const whole = read(big)
    expect(whole.status).toBe(2)
    expect(whole.out).toContain('too large to check')
    const lines = join(box, 'lines.log')
    writeFileSync(lines, Array.from({ length: 400_000 }, (_, i) => (i === 250_000 ? `key ${AWS_KEY}` : `line ${i + 1} ${'x'.repeat(80)}`)).join('\n'))
    expect(read(lines).status).toBe(2) // over 32 MB whole
    expect(read(lines, { offset: 10, limit: 100 }).status).toBe(0)
    expect(read(lines, { offset: 250_000, limit: 5 }).out).toContain('(line 250001)')
    expect(read(lines, { offset: 249_850, limit: 100 }).status).toBe(0) // read around the range, not in it
  }, 60_000)

  it('follows a symlink to the file it names; a dangling link passes', () => {
    symlinkSync(join(box, 'secret.txt'), join(box, 'link-to-secret'))
    symlinkSync(join(box, 'plain.txt'), join(box, 'link-to-plain'))
    symlinkSync(join(box, 'gone.txt'), join(box, 'dangling'))
    expect(read(join(box, 'link-to-secret')).status).toBe(2)
    expect(read(join(box, 'link-to-plain')).status).toBe(0)
    expect(read(join(box, 'dangling')).status).toBe(0)
  })

  it('refuses a file it cannot read, rather than letting it through unchecked', () => {
    const cases: string[] = []
    const locked = join(box, 'locked.txt')
    writeFileSync(locked, `k ${AWS_KEY}\n`)
    chmodSync(locked, 0o000)
    try {
      accessSync(locked, constants.R_OK)
    } catch {
      cases.push(locked) // root and Windows can still read it, so this case needs an ordinary user
    }
    if (existsSync('/proc/self/mem')) cases.push('/proc/self/mem') // a regular file that fails to read
    if (process.platform !== 'win32') expect(cases.length).toBeGreaterThan(0)
    for (const p of cases) {
      const r = read(p)
      expect(r.status, p).toBe(2)
      expect(r.out, p).toContain('could not be read')
    }
    chmodSync(locked, 0o644)
  })

  it('refuses something that is not a regular file, such as a named pipe', () => {
    if (process.platform === 'win32') return // no named pipes in the file system
    const fifo = join(box, 'pipe')
    execFileSync('mkfifo', [fifo])
    const r = read(fifo)
    expect(r.status).toBe(2)
    expect(r.out).toContain('not a regular file')
  })
})

// ---- letting a file through ----------------------------------------------------------------

describe('hook, with a .contextiaignore', () => {
  let box: string
  beforeAll(() => {
    box = tempDir('allow')
    mkdirSync(join(box, 'app', 'secrets', 'deep'), { recursive: true })
    mkdirSync(join(box, 'app', 'keys'), { recursive: true })
    for (const f of ['app/.env', 'app/.env.local', 'app/secrets/deep/a.txt', 'app/keys/server.pem', 'app/other.txt', 'outside.txt']) {
      writeFileSync(join(box, f), `AWS_ACCESS_KEY_ID=${AWS_KEY}\n`)
    }
  })
  afterAll(() => removeDir(box))

  const read = (rel: string) => hook('claude', claudeTool('Read', { file_path: join(box, rel) }, box)).status

  it('lets through what it lists, read like .gitignore, and nothing else', () => {
    writeFileSync(join(box, 'app', '.contextiaignore'), '# test fixtures\n.env\nsecrets/\n*.pem\n!other.txt\n../outside.txt\n\n')
    expect(read('app/.env')).toBe(0)
    expect(read('app/secrets/deep/a.txt')).toBe(0)
    expect(read('app/keys/server.pem')).toBe(0)
    expect(read('app/.env.local')).toBe(2)
    expect(read('app/other.txt')).toBe(2) // a negation lets nothing through
    expect(read('outside.txt')).toBe(2) // nor does a path that climbs out of the folder
  })

  it('reads a list in a folder above, with a pattern tied to that folder by a slash', () => {
    writeFileSync(join(box, '.contextiaignore'), '/app/other.txt\n')
    expect(read('app/other.txt')).toBe(0)
    rmSync(join(box, '.contextiaignore'))
    expect(read('app/other.txt')).toBe(2)
  })

  it('matches the file a symlink points to, not the link', () => {
    const links = tempDir('links')
    try {
      writeFileSync(join(links, 'real.txt'), `k ${AWS_KEY}\n`)
      symlinkSync(join(links, 'real.txt'), join(links, 'alias.txt'))
      writeFileSync(join(links, '.contextiaignore'), 'alias.txt\n')
      expect(hook('claude', claudeTool('Read', { file_path: join(links, 'alias.txt') }, links)).status).toBe(2)
      writeFileSync(join(links, '.contextiaignore'), 'real.txt\n')
      expect(hook('claude', claudeTool('Read', { file_path: join(links, 'alias.txt') }, links)).status).toBe(0)
    } finally {
      removeDir(links)
    }
  })

  it('applies to files, not to a secret typed in a prompt', () => {
    writeFileSync(join(box, '.contextiaignore'), '*\n')
    try {
      expect(hook('claude', claudePrompt(`k ${AWS_KEY}`, box)).status).toBe(2)
    } finally {
      rmSync(join(box, '.contextiaignore'))
    }
  })

  it("lets through the values and patterns in CONTEXTIA_CONFIG's allowlist, and ignores an unreadable config", () => {
    const cfg = join(box, 'cfg.json')
    writeFileSync(cfg, JSON.stringify({ allowlist: { values: [AWS_KEY] } }))
    expect(hook('claude', claudePrompt(`k ${AWS_KEY}`), { env: { CONTEXTIA_CONFIG: cfg } }).status).toBe(0)
    expect(hook('claude', claudePrompt(`k ${AWS_KEY}`), { env: { CONTEXTIA_CONFIG: join(box, 'missing.json') } }).status).toBe(2)
  })
})

// ---- a pipe that drains slowly -------------------------------------------------------------

describe('hook, when stdout is slow', () => {
  it('still delivers a block', () => {
    const r = hook('claude', claudePrompt(`k ${AWS_KEY}`), { slowStdout: true })
    expect(r.status).toBe(2)
    expect(json(r)).toMatchObject({ decision: 'block' })
  })

  it("still delivers Cursor's allow, which Cursor needs to see", () => {
    const r = hook('cursor', { ...cursorBase('beforeShellExecution'), command: 'ls', cwd: proj, sandbox: false }, { slowStdout: true })
    expect(json(r)).toEqual({ permission: 'allow' })
  })

  it("still delivers Copilot's redacted prompt, and a block when the input could not be read", () => {
    const r = hook('copilot', { sessionId: 's', timestamp: 1, cwd: proj, prompt: 'x', transformedPrompt: `k ${AWS_KEY}` }, { slowStdout: true })
    expect(String(json(r)['modifiedTransformedPrompt'])).toContain('⟨redacted:')
    const bad = hook('gemini', 'not json', { slowStdout: true })
    expect(bad.status).toBe(2)
    expect(json(bad)).toMatchObject({ decision: 'deny' })
  })
})
