import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { TOOLS, type Tool } from '../src/agents.js'
import { commandLine, configPath, detect, install, isOurs, layout, list, runInstall, toolHome, uninstall, type Env, type Launch } from '../src/install.js'
import { AWS_KEY, buildCli, removeDir, runCli, tempDir } from './agent-helpers.js'

// `contextia install` and `uninstall` edit files that belong to other tools and hold other
// people's settings. Every test runs on a temporary home and project folder.

const LAUNCH: Launch = { node: '/opt/node/bin/node', script: '/opt/lib/node_modules/@sbr0nch/contextia/dist/cli.js' }

let home: string
let project: string
let env: Env

beforeEach(() => {
  home = tempDir('home')
  project = tempDir('project')
  mkdirSync(join(project, '.git'))
  mkdirSync(join(project, 'sub', 'dir'), { recursive: true })
  env = { home, cwd: join(project, 'sub', 'dir'), platform: 'linux', vars: {} }
})

afterEach(() => {
  removeDir(home)
  removeDir(project)
})

function capture(): { out: string[]; err: string[]; io: { out: (s: string) => void; err: (s: string) => void } } {
  const out: string[] = []
  const err: string[] = []
  return { out, err, io: { out: (s) => out.push(s), err: (s) => err.push(s) } }
}

const readJson = (file: string): Record<string, unknown> => JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>

describe('install: where each tool reads hooks', () => {
  it('writes user files under the home folder, and project files at the repository root', () => {
    const user = Object.fromEntries(TOOLS.map((t) => [t, configPath(t, 'user', env).slice(home.length)]))
    expect(user).toEqual({
      claude: join('/', '.claude', 'settings.json'),
      cursor: join('/', '.cursor', 'hooks.json'),
      windsurf: join('/', '.codeium', 'windsurf', 'hooks.json'),
      gemini: join('/', '.gemini', 'settings.json'),
      copilot: join('/', '.copilot', 'hooks', 'contextia.json'),
      codex: join('/', '.codex', 'hooks.json'),
    })
    const proj = Object.fromEntries(TOOLS.map((t) => [t, configPath(t, 'project', env).slice(project.length)]))
    expect(proj).toEqual({
      claude: join('/', '.claude', 'settings.local.json'),
      cursor: join('/', '.cursor', 'hooks.json'),
      windsurf: join('/', '.windsurf', 'hooks.json'),
      gemini: join('/', '.gemini', 'settings.json'),
      copilot: join('/', '.github', 'hooks', 'contextia.json'),
      codex: join('/', '.codex', 'hooks.json'),
    })
  })

  it('follows COPILOT_HOME and CODEX_HOME', () => {
    const e = { ...env, vars: { COPILOT_HOME: join(home, 'cp'), CODEX_HOME: join(home, 'cx') } }
    expect(configPath('copilot', 'user', e)).toBe(join(home, 'cp', 'hooks', 'contextia.json'))
    expect(configPath('codex', 'user', e)).toBe(join(home, 'cx', 'hooks.json'))
  })
})

describe('install: the command written', () => {
  it('names Node and the script by absolute path, quoted for the shell', () => {
    expect(commandLine(LAUNCH, 'cursor', 'linux')).toBe(`'/opt/node/bin/node' '/opt/lib/node_modules/@sbr0nch/contextia/dist/cli.js' hook cursor`)
    const odd = { node: "/Users/o'brien/.nvm/versions/node/v22/bin/node", script: '/a b/$HOME/`x`/cli.js' }
    const line = commandLine(odd, 'gemini', 'darwin')
    if (process.platform !== 'win32') {
      const r = spawnSync('sh', ['-c', `printf '%s\\n' ${line.replace(/ hook gemini$/, '')}`], { encoding: 'utf8' })
      expect(r.stdout).toBe(`${odd.node}\n${odd.script}\n`)
    }
  })

  it('writes a PowerShell call on Windows, and exec form for Claude Code', () => {
    const win = { node: 'C:\\Program Files\\nodejs\\node.exe', script: "C:\\Users\\O'Brien\\AppData\\Roaming\\npm\\node_modules\\@sbr0nch\\contextia\\dist\\cli.js" }
    expect(commandLine(win, 'gemini', 'win32')).toBe(
      `& 'C:\\Program Files\\nodejs\\node.exe' 'C:\\Users\\O''Brien\\AppData\\Roaming\\npm\\node_modules\\@sbr0nch\\contextia\\dist\\cli.js' hook gemini; exit $LASTEXITCODE`,
    )
    const claude = layout('claude', win, 'win32').events['PreToolUse'] as { hooks: Array<Record<string, unknown>> }
    expect(claude.hooks[0]).toEqual({ type: 'command', command: win.node, args: [win.script, 'hook', 'claude'], onFailure: 'block' })
    expect(layout('windsurf', win, 'win32').events['pre_read_code']).toEqual({ powershell: commandLine(win, 'windsurf', 'win32') })
    expect(layout('copilot', win, 'win32').events['preToolUse']).toEqual({ type: 'command', powershell: commandLine(win, 'copilot', 'win32') })
  })

  it('names the standalone binary once: it is Node and the CLI in one file', () => {
    const bin = { node: '/home/me/.local/bin/contextia', script: '' }
    expect(commandLine(bin, 'cursor', 'linux')).toBe(`'/home/me/.local/bin/contextia' hook cursor`)
    const exe = { node: 'C:\\Users\\me\\bin\\contextia.exe', script: '' }
    expect(commandLine(exe, 'gemini', 'win32')).toBe(`& 'C:\\Users\\me\\bin\\contextia.exe' hook gemini; exit $LASTEXITCODE`)
    const claude = layout('claude', exe, 'win32').events['PreToolUse'] as { hooks: Array<Record<string, unknown>> }
    expect(claude.hooks[0]).toEqual({ type: 'command', command: exe.node, args: ['hook', 'claude'], onFailure: 'block' })
    expect(isOurs(claude.hooks[0], 'claude')).toBe(true)
    expect(isOurs({ command: commandLine(bin, 'cursor', 'linux') }, 'cursor')).toBe(true)
    expect(isOurs({ powershell: commandLine(exe, 'gemini', 'win32').replace('contextia.exe', 'contextia\\cli.exe') }, 'gemini')).toBe(true)
    // written by 2.3, before the exit code was passed on: still found, so install replaces it
    expect(isOurs({ powershell: `& 'C:\\Users\\me\\bin\\contextia.exe' hook gemini` }, 'gemini')).toBe(true)
  })

  it("recognises its own entries by the command, whichever copy of Contextia they name, and no one else's", () => {
    expect(isOurs({ type: 'command', command: `'/x/node' '/y/contextia/dist/cli.js' hook claude` }, 'claude')).toBe(true)
    expect(isOurs({ type: 'command', command: 'contextia hook claude' }, 'claude')).toBe(true)
    expect(isOurs({ type: 'command', command: 'C:\\node.exe', args: ['C:\\npm\\contextia\\dist\\cli.js', 'hook', 'claude'] }, 'claude')).toBe(true)
    expect(isOurs({ bash: `'/n' '/contextia/cli.js' hook copilot` }, 'copilot')).toBe(true)
    expect(isOurs({ command: 'contextia hook cursor' }, 'claude')).toBe(false)
    expect(isOurs({ command: 'node ./my-hook.js hook claude' }, 'claude')).toBe(false)
    expect(isOurs({ command: 'contextia scan --hook claude-ish' }, 'claude')).toBe(false)
    expect(isOurs('contextia hook claude', 'claude')).toBe(false)
  })
})

describe('install', () => {
  for (const tool of TOOLS) {
    it(`${tool}: creates the file and its folders, and a second run changes nothing`, () => {
      const c = install(tool, 'user', LAUNCH, env)
      expect(c.unchanged).toBe(false)
      expect(c.events.length).toBeGreaterThan(0)
      const first = readFileSync(c.file, 'utf8')
      const again = install(tool, 'user', LAUNCH, env)
      expect(again.unchanged).toBe(true)
      expect(readFileSync(c.file, 'utf8')).toBe(first)
    })
  }

  it('claude: writes UserPromptSubmit and PreToolUse in the documented shape, fail-closed', () => {
    const c = install('claude', 'user', LAUNCH, env)
    const hook = { type: 'command', command: commandLine(LAUNCH, 'claude', 'linux'), onFailure: 'block' }
    expect(readJson(c.file)).toEqual({
      hooks: {
        UserPromptSubmit: [{ hooks: [hook] }],
        PreToolUse: [{ matcher: expect.stringContaining('Read|Grep|Bash') as unknown, hooks: [hook] }],
      },
    })
  })

  it('cursor and copilot: version 1, one entry per event; cursor fails closed', () => {
    expect(readJson(install('cursor', 'user', LAUNCH, env).file)).toEqual({
      version: 1,
      hooks: Object.fromEntries(
        ['beforeSubmitPrompt', 'beforeReadFile', 'beforeShellExecution', 'beforeMCPExecution'].map((e) => [e, [{ command: commandLine(LAUNCH, 'cursor', 'linux'), failClosed: true }]]),
      ),
    })
    expect(readJson(install('copilot', 'user', LAUNCH, env).file)).toEqual({
      version: 1,
      hooks: {
        userPromptTransformed: [{ type: 'command', bash: commandLine(LAUNCH, 'copilot', 'linux') }],
        preToolUse: [{ type: 'command', bash: commandLine(LAUNCH, 'copilot', 'linux') }],
      },
    })
  })

  it('keeps everything else in an existing file: other settings, other hooks, their order', () => {
    const file = configPath('claude', 'user', env)
    mkdirSync(join(home, '.claude'))
    const theirs = {
      model: 'opus',
      permissions: { allow: ['Bash(npm test)'] },
      hooks: {
        PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: '/usr/local/bin/audit.sh' }] }],
        Stop: [{ hooks: [{ type: 'command', command: 'say done' }] }],
      },
    }
    writeFileSync(file, JSON.stringify(theirs, null, 4))
    install('claude', 'user', LAUNCH, env)
    const after = readJson(file) as typeof theirs & { hooks: Record<string, unknown[]> }
    expect(after.model).toBe('opus')
    expect(after.permissions).toEqual(theirs.permissions)
    expect(after.hooks['Stop']).toEqual(theirs.hooks.Stop)
    expect(after.hooks['PreToolUse']![0]).toEqual(theirs.hooks.PreToolUse[0])
    expect(after.hooks['PreToolUse']).toHaveLength(2)
    expect(Object.keys(after)).toEqual(['model', 'permissions', 'hooks'])
    uninstall('claude', 'user', env)
    expect(readJson(file)).toEqual(theirs)
  })

  it('recognises the entry of a copy whose path does not say contextia', () => {
    const plain = { node: '/usr/bin/node', script: '/home/me/src/ctx/packages/cli/dist/cli.js' }
    for (const tool of TOOLS) {
      const first = readFileSync(install(tool, 'user', plain, env).file, 'utf8')
      expect(install(tool, 'user', plain, env).unchanged, tool).toBe(true)
      expect(list(plain, env).find((i) => i.tool === tool)?.other, tool).toBeUndefined()
      expect(uninstall(tool, 'user', env).unchanged, `${tool}: another copy cannot tell it from someone else's hook`).toBe(true)
      expect(readFileSync(configPath(tool, 'user', env), 'utf8')).toBe(first)
      expect(uninstall(tool, 'user', env, plain).unchanged, tool).toBe(false)
    }
  })

  it('replaces its own entry when Contextia or Node moved, rather than adding a second', () => {
    install('gemini', 'user', LAUNCH, env)
    const moved = { node: '/usr/bin/node', script: '/home/me/contextia/dist/cli.js' }
    const c = install('gemini', 'user', moved, env)
    expect(c.unchanged).toBe(false)
    const hooks = readJson(c.file)['hooks'] as Record<string, Array<{ hooks: Array<{ command: string }> }>>
    expect(hooks['BeforeTool']).toHaveLength(1)
    expect(hooks['BeforeTool']![0]!.hooks[0]!.command).toBe(commandLine(moved, 'gemini', 'linux'))
  })

  it('refuses a file that is not valid JSON, and leaves it exactly as it was', () => {
    for (const tool of TOOLS) {
      const file = configPath(tool, 'user', env)
      mkdirSync(join(file, '..'), { recursive: true })
      for (const text of ['{ "hooks": { // a comment\n } }', '[1, 2]', '{"hooks": []}', '{"hooks": {"preToolUse": "x", "beforeReadFile": 1, "pre_read_code": 2, "BeforeTool": 3, "UserPromptSubmit": 4}}']) {
        writeFileSync(file, text)
        expect(() => install(tool, 'user', LAUNCH, env), `${tool} ${text}`).toThrow(/left unchanged/)
        expect(readFileSync(file, 'utf8')).toBe(text)
      }
    }
  })

  it('treats an empty file as an empty object', () => {
    const file = configPath('codex', 'user', env)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '\n')
    install('codex', 'user', LAUNCH, env)
    expect(Object.keys(readJson(file)['hooks'] as object)).toEqual(['UserPromptSubmit', 'PreToolUse'])
  })
})

describe('uninstall', () => {
  it('removes only Contextia, and a second run changes nothing', () => {
    const file = configPath('cursor', 'project', env)
    mkdirSync(join(file, '..'), { recursive: true })
    const theirs = { version: 1, hooks: { beforeShellExecution: [{ command: './approve-network.sh', matcher: 'curl|wget|nc' }], afterFileEdit: [{ command: './format.sh' }] } }
    writeFileSync(file, JSON.stringify(theirs))
    install('cursor', 'project', LAUNCH, env)
    const c = uninstall('cursor', 'project', env)
    expect(c.events.sort()).toEqual(['beforeMCPExecution', 'beforeReadFile', 'beforeShellExecution', 'beforeSubmitPrompt'])
    expect(readJson(file)).toEqual(theirs)
    expect(uninstall('cursor', 'project', env).unchanged).toBe(true)
  })

  it("removes Copilot's own file once it holds nothing else, and leaves a missing file alone", () => {
    const c = install('copilot', 'user', LAUNCH, env)
    expect(uninstall('copilot', 'user', env)).toMatchObject({ removedFile: true })
    expect(existsSync(c.file)).toBe(false)
    expect(uninstall('copilot', 'user', env).unchanged).toBe(true)
  })

  it('removes the hooks key it leaves empty, and keeps a group shared with another hook', () => {
    const file = configPath('codex', 'user', env)
    mkdirSync(join(file, '..'), { recursive: true })
    const mine = { type: 'command', command: commandLine(LAUNCH, 'codex', 'linux') }
    const other = { type: 'command', command: '/usr/bin/python3 policy.py' }
    writeFileSync(file, JSON.stringify({ description: 'x', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [other, mine] }] } }))
    uninstall('codex', 'user', env)
    expect(readJson(file)).toEqual({ description: 'x', hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [other] }] } })
    install('codex', 'user', LAUNCH, env)
    uninstall('codex', 'user', env)
    writeFileSync(file, JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [mine] }] } }))
    uninstall('codex', 'user', env)
    expect(readJson(file)).toEqual({})
  })

  it('refuses a file that is not valid JSON', () => {
    const file = configPath('windsurf', 'user', env)
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, '{oops')
    expect(() => uninstall('windsurf', 'user', env)).toThrow(/not valid JSON/)
    expect(readFileSync(file, 'utf8')).toBe('{oops')
  })
})

describe('install --list', () => {
  it('shows each tool and scope Contextia is installed in, and flags another copy or a broken file', () => {
    install('claude', 'user', LAUNCH, env)
    install('cursor', 'project', LAUNCH, env)
    install('gemini', 'project', { node: '/old/node', script: '/old/contextia/cli.js' }, env)
    mkdirSync(join(home, '.codex'), { recursive: true })
    writeFileSync(configPath('codex', 'user', env), 'not json')
    const found = list(LAUNCH, env)
    expect(found.map((i) => `${i.tool} ${i.scope}`)).toEqual(['claude user', 'codex user', 'cursor project', 'gemini project'])
    expect(found.find((i) => i.tool === 'claude')!.events).toEqual(['UserPromptSubmit', 'PreToolUse'])
    expect(found.find((i) => i.tool === 'codex')!.invalid).toMatch(/not valid JSON/)
    expect(found.find((i) => i.tool === 'gemini')!.other).toBeDefined()
    expect(found.find((i) => i.tool === 'claude')!.other).toBeUndefined()
  })
})

describe('install with no tool: the agents on this computer', () => {
  it('finds a tool by the folder it keeps in the home folder, Copilot also by its VS Code extension', () => {
    expect(detect(env)).toEqual([])
    mkdirSync(join(home, '.claude'))
    mkdirSync(join(home, '.codeium', 'windsurf'), { recursive: true })
    mkdirSync(join(home, '.codeium', 'other'), { recursive: true }) // another Codeium product is not Windsurf
    expect(detect(env)).toEqual(['claude', 'windsurf'])
    mkdirSync(join(home, '.vscode', 'extensions', 'github.copilot-chat-0.30.1'), { recursive: true })
    expect(detect(env)).toEqual(['claude', 'windsurf', 'copilot'])
  })

  it('reads COPILOT_HOME and CODEX_HOME when they are set', () => {
    const elsewhere = tempDir('codex-home')
    const e: Env = { ...env, vars: { CODEX_HOME: elsewhere } }
    expect(toolHome('codex', e)).toBe(elsewhere)
    expect(detect(e)).toEqual(['codex'])
    expect(detect(env)).toEqual([])
    removeDir(elsewhere)
  })

  it('installs for every agent found, one line each, and names the ones not found', () => {
    mkdirSync(join(home, '.claude'))
    mkdirSync(join(home, '.codex'))
    const c = capture()
    expect(runInstall('install', [], c.io, env, LAUNCH)).toBe(0)
    const text = c.out.join('')
    expect(text).toContain(`Claude Code   ${join('~', '.claude', 'settings.json')}`)
    expect(text).toContain(`Codex         ${join('~', '.codex', 'hooks.json')}`)
    expect(text).toContain('/hooks') // Codex's next step
    expect(text).toContain('Not found on this computer: Cursor, Windsurf, Gemini CLI, GitHub Copilot.')
    expect(list(LAUNCH, env).map((i) => i.tool)).toEqual(['claude', 'codex'])
    expect(existsSync(join(home, '.cursor'))).toBe(false) // nothing written for a tool that is not there
    const again = capture()
    expect(runInstall('install', [], again.io, env, LAUNCH)).toBe(0)
    expect(again.out.join('')).toContain('(already there)')
  })

  it('exits 1 and says how to name a tool when no agent is found', () => {
    const c = capture()
    expect(runInstall('install', [], c.io, env, LAUNCH)).toBe(1)
    expect(c.err.join('')).toContain('contextia install claude')
    expect(c.out.join('')).toBe('')
  })

  it('keeps installing the others when one file is refused', () => {
    mkdirSync(join(home, '.gemini'))
    writeFileSync(join(home, '.gemini', 'settings.json'), '{bad')
    mkdirSync(join(home, '.claude'))
    const c = capture()
    expect(runInstall('install', [], c.io, env, LAUNCH)).toBe(2)
    expect(c.err.join('')).toContain('not valid JSON')
    expect(existsSync(join(home, '.claude', 'settings.json'))).toBe(true)
  })

  it('uninstall with no tool removes the hook wherever it is at that level, and only there', () => {
    expect(runInstall('install', ['claude', 'cursor'], capture().io, env, LAUNCH)).toBe(0)
    expect(runInstall('install', ['gemini', '--project'], capture().io, env, LAUNCH)).toBe(0)
    const c = capture()
    expect(runInstall('uninstall', [], c.io, env, LAUNCH)).toBe(0)
    expect(c.out.join('')).toMatch(/claude: [\s\S]*cursor: /)
    expect(list(LAUNCH, env).map((i) => `${i.tool} ${i.scope}`)).toEqual(['gemini project'])
    expect(runInstall('uninstall', ['--project'], capture().io, env, LAUNCH)).toBe(0)
    expect(list(LAUNCH, env)).toEqual([])
    const none = capture()
    expect(runInstall('uninstall', [], none.io, env, LAUNCH)).toBe(0)
    expect(none.out.join('')).toContain('not installed for any tool')
  })
})

describe('runInstall', () => {
  it('prints which file changed and what was added, and the next step for the tool', () => {
    const c = capture()
    expect(runInstall('install', ['codex'], c.io, env, LAUNCH)).toBe(0)
    const text = c.out.join('')
    expect(text).toContain(`codex: updated ${join('~', '.codex', 'hooks.json')}`)
    expect(text).toContain(`+ UserPromptSubmit: ${commandLine(LAUNCH, 'codex', 'linux')}`)
    expect(text).toMatch(/\+ PreToolUse \(tools matching .*Bash.*\)/)
    expect(text).toContain('/hooks')
    const again = capture()
    runInstall('install', ['codex'], again.io, env, LAUNCH)
    expect(again.out.join('')).toContain('nothing changed')
  })

  it('takes several tools and --project', () => {
    const c = capture()
    expect(runInstall('install', ['claude', 'cursor', '--project'], c.io, env, LAUNCH)).toBe(0)
    expect(existsSync(join(project, '.claude', 'settings.local.json'))).toBe(true)
    expect(existsSync(join(project, '.cursor', 'hooks.json'))).toBe(true)
    expect(existsSync(join(home, '.claude'))).toBe(false)
    expect(runInstall('uninstall', ['claude', 'cursor', '--project'], capture().io, env, LAUNCH)).toBe(0)
  })

  it('warns that a project file for Copilot must stay out of commits', () => {
    const c = capture()
    runInstall('install', ['copilot', '--project'], c.io, env, LAUNCH)
    expect(c.out.join('')).toContain('keep it out of commits')
  })

  it('warns when it runs from the npx cache, whose path can disappear', () => {
    const c = capture()
    runInstall('install', ['claude'], c.io, env, { node: '/n', script: '/home/me/.npm/_npx/1a2b/node_modules/@sbr0nch/contextia/dist/cli.js' })
    expect(c.err.join('')).toContain('npx')
  })

  it('exits 2 with the usage for an unknown tool or option, for --project with no tool, and on a file it refuses', () => {
    for (const args of [['vim'], ['claude', '--global'], ['--project']]) {
      const c = capture()
      expect(runInstall('install', args, c.io, env, LAUNCH), args.join(' ')).toBe(2)
      expect(c.err.join('')).toContain('Usage')
    }
    mkdirSync(join(home, '.gemini'))
    writeFileSync(join(home, '.gemini', 'settings.json'), '{bad')
    const c = capture()
    expect(runInstall('install', ['gemini', 'claude'], c.io, env, LAUNCH)).toBe(2)
    expect(c.err.join('')).toContain('not valid JSON')
    expect(existsSync(join(home, '.claude', 'settings.json'))).toBe(true) // the other tool is still installed
  })

  it('--list exits 1 and names the path when the hook command names a file that is not there', () => {
    const gone = { node: process.execPath, script: join(home, 'gone', 'cli.js') }
    install('cursor', 'user', gone, env)
    const c = capture()
    expect(runInstall('install', ['--list'], c.io, env, gone)).toBe(1)
    expect(c.out.join('')).toContain(`broken: ${join(home, 'gone', 'cli.js')} is not there`)
    expect(c.out.join('')).toContain("Run 'contextia install cursor' again")
    const ok = { node: process.execPath, script: process.execPath }
    install('cursor', 'user', ok, env)
    expect(runInstall('install', ['--list'], capture().io, env, ok)).toBe(0)
  })

  it('uninstall at user level points to --project when the hooks are in the project', () => {
    install('cursor', 'project', LAUNCH, env)
    const c = capture()
    expect(runInstall('uninstall', ['cursor'], c.io, env, LAUNCH)).toBe(0)
    expect(c.out.join('')).toContain("run 'contextia uninstall cursor --project'")
  })

  it('warns that any project file must stay out of commits', () => {
    for (const tool of ['cursor', 'gemini', 'windsurf']) {
      const c = capture()
      runInstall('install', [tool, '--project'], c.io, env, LAUNCH)
      expect(c.out.join(''), tool).toContain('keep it out of commits')
    }
  })

  it('--list says so when nothing is installed', () => {
    const c = capture()
    expect(runInstall('install', ['--list'], c.io, env, LAUNCH)).toBe(0)
    expect(c.out.join('')).toContain('not installed for any tool')
  })
})

// ---- as a process, on a temporary home, then the written command run for real -------------

describe('contextia install, as a process', () => {
  let build: string
  let cli: string
  beforeAll(async () => {
    build = tempDir('build')
    cli = await buildCli(build)
  }, 60_000)
  afterAll(() => removeDir(build))

  const homeEnv = () => ({ HOME: home, USERPROFILE: home, COPILOT_HOME: undefined, CODEX_HOME: undefined })

  it('installs, lists and uninstalls on a temporary home', () => {
    const r = runCli(cli, ['install', 'claude'], '', { env: homeEnv(), cwd: project })
    expect(r.status).toBe(0)
    expect(r.out).toContain(join('~', '.claude', 'settings.json'))
    const listed = runCli(cli, ['install', '--list'], '', { env: homeEnv(), cwd: project })
    expect(listed.out).toMatch(/claude\s+user/)
    expect(runCli(cli, ['uninstall', 'claude'], '', { env: homeEnv(), cwd: project }).status).toBe(0)
    expect(readJson(join(home, '.claude', 'settings.json'))).toEqual({})
  })

  it('exits 2 and leaves an invalid file as it was', () => {
    mkdirSync(join(home, '.cursor'))
    writeFileSync(join(home, '.cursor', 'hooks.json'), '{"version": 1, "hooks": {')
    const r = runCli(cli, ['install', 'cursor'], '', { env: homeEnv(), cwd: project })
    expect(r.status).toBe(2)
    expect(r.err).toContain('not valid JSON')
    expect(readFileSync(join(home, '.cursor', 'hooks.json'), 'utf8')).toBe('{"version": 1, "hooks": {')
  })

  // The command each tool would run, run the way that tool runs it: through sh on macOS and
  // Linux, PowerShell on Windows, and for Claude Code on Windows with no shell at all.
  function runWritten(entry: Record<string, unknown>, input: string): { status: number | null; stdout: string } {
    const opts = { input, encoding: 'utf8' as const, cwd: project }
    if (Array.isArray(entry['args'])) return spawnSync(String(entry['command']), entry['args'] as string[], opts)
    const line = String(entry['bash'] ?? entry['powershell'] ?? entry['command'])
    if (process.platform === 'win32') return spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', line], opts)
    return spawnSync('sh', ['-c', line], opts)
  }

  const payloads: Record<Tool, unknown> = {
    claude: { hook_event_name: 'UserPromptSubmit', cwd: '.', prompt: `k ${AWS_KEY}` },
    cursor: { hook_event_name: 'beforeSubmitPrompt', prompt: `k ${AWS_KEY}`, attachments: [] },
    windsurf: { agent_action_name: 'pre_user_prompt', tool_info: { user_prompt: `k ${AWS_KEY}` } },
    gemini: { hook_event_name: 'BeforeAgent', cwd: '.', prompt: `k ${AWS_KEY}` },
    copilot: { sessionId: 's', timestamp: 1, cwd: '.', toolName: 'bash', toolArgs: JSON.stringify({ command: `echo ${AWS_KEY}` }) },
    codex: { hook_event_name: 'UserPromptSubmit', cwd: '.', prompt: `k ${AWS_KEY}` },
  }

  for (const tool of TOOLS) {
    it(`${tool}: the command it writes starts and blocks a secret`, () => {
      expect(runCli(cli, ['install', tool], '', { env: homeEnv(), cwd: project }).status).toBe(0)
      const file = configPath(tool, 'user', { home, cwd: project, platform: process.platform, vars: {} })
      const hooks = readJson(file)['hooks'] as Record<string, unknown[]>
      const first = Object.values(hooks)[0]![0] as Record<string, unknown>
      const entry = (Array.isArray(first['hooks']) ? first['hooks'][0] : first) as Record<string, unknown>
      const r = runWritten(entry, JSON.stringify(payloads[tool]))
      const blocked = r.status === 2 || /"(block|deny)"|"continue":false/.test(r.stdout)
      expect(blocked, `${tool}: exit ${r.status} ${r.stdout}`).toBe(true)
      expect(r.stdout).not.toContain(AWS_KEY)
    }, 30_000) // the first PowerShell a Windows CI runner starts can take over 5 s
  }
})
