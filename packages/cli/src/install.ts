// `contextia install <tool>` and `contextia uninstall <tool>`: write and remove the hook
// configuration that makes a coding agent run `contextia hook <tool>`.
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { isTool, TOOLS, type Tool } from './agents.js'

export type Scope = 'user' | 'project'

export interface Env {
  home: string
  cwd: string
  platform: NodeJS.Platform
  vars: Record<string, string | undefined>
}

/**
 * The program a hook runs: Node and the CLI script, both absolute. For the standalone binary,
 * which is Node and the CLI in one file, `node` is the binary and `script` is empty.
 */
export interface Launch {
  node: string
  script: string
}

/** The program and its arguments before `hook <tool>`. */
function argvOf(l: Launch): string[] {
  return l.script ? [l.node, l.script] : [l.node]
}

/**
 * The executable is written as absolute paths to Node and to the CLI script, resolved now. An
 * editor started from the desktop does not read the shell's profile, so its PATH often lacks
 * the folder where npm, nvm or Homebrew put `node` and `contextia`; and on Windows `contextia`
 * is a `.cmd` shim, which some hosts cannot start without a shell. After Node moves (an nvm
 * version removed) or Contextia moves, run install again.
 */
export function currentLaunch(): Launch {
  const script = realpathSync(process.argv[1] ?? '')
  // In the standalone binary argv[1] is the binary itself: there is no separate script.
  return { node: process.execPath, script: script === realpathSync(process.execPath) ? '' : script }
}

export function defaultEnv(): Env {
  return { home: homedir(), cwd: process.cwd(), platform: process.platform, vars: process.env }
}

/** The repository the current folder is in (the nearest folder with `.git`), or the folder itself. */
export function projectRoot(cwd: string): string {
  for (let dir = cwd; ; ) {
    if (existsSync(join(dir, '.git'))) return dir
    const up = dirname(dir)
    if (up === dir) return cwd
    dir = up
  }
}

/** Where each tool reads hooks. The project files are the ones meant to stay on this computer. */
export function configPath(tool: Tool, scope: Scope, env: Env): string {
  const root = scope === 'project' ? projectRoot(env.cwd) : env.home
  const user = scope === 'user'
  switch (tool) {
    case 'claude':
      return user ? join(root, '.claude', 'settings.json') : join(root, '.claude', 'settings.local.json')
    case 'cursor':
      return join(root, '.cursor', 'hooks.json')
    case 'windsurf':
      return user ? join(root, '.codeium', 'windsurf', 'hooks.json') : join(root, '.windsurf', 'hooks.json')
    case 'gemini':
      return join(root, '.gemini', 'settings.json')
    case 'copilot':
      return user ? join(env.vars['COPILOT_HOME'] || join(root, '.copilot'), 'hooks', 'contextia.json') : join(root, '.github', 'hooks', 'contextia.json')
    case 'codex':
      return user ? join(env.vars['CODEX_HOME'] || join(root, '.codex'), 'hooks.json') : join(root, '.codex', 'hooks.json')
  }
}

/** What each tool is called, for people. */
export const NAMES: Record<Tool, string> = {
  claude: 'Claude Code',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
  gemini: 'Gemini CLI',
  copilot: 'GitHub Copilot',
  codex: 'Codex',
}

/** The folder a tool creates in the home folder the first time it runs on this computer. */
export function toolHome(tool: Tool, env: Env): string {
  switch (tool) {
    case 'claude':
      return join(env.home, '.claude')
    case 'cursor':
      return join(env.home, '.cursor')
    case 'windsurf':
      return join(env.home, '.codeium', 'windsurf')
    case 'gemini':
      return join(env.home, '.gemini')
    case 'copilot':
      return env.vars['COPILOT_HOME'] || join(env.home, '.copilot')
    case 'codex':
      return env.vars['CODEX_HOME'] || join(env.home, '.codex')
  }
}

/** Whether VS Code (or its Insiders build) has a GitHub Copilot extension: its agent reads the same hook files. */
function vscodeCopilot(home: string): boolean {
  for (const dir of ['.vscode', '.vscode-insiders']) {
    try {
      if (readdirSync(join(home, dir, 'extensions')).some((e) => e.toLowerCase().startsWith('github.copilot'))) return true
    } catch {
      // no such folder
    }
  }
  return false
}

/** The tools that have run on this computer, found by the folder each keeps in the home folder. */
export function detect(env: Env): Tool[] {
  return TOOLS.filter((t) => existsSync(toolHome(t, env)) || (t === 'copilot' && vscodeCopilot(env.home)))
}

function posixQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`
}

function psQuote(s: string): string {
  return `'${s.replace(/'/g, "''")}'`
}

/**
 * The command line for a shell: sh or bash, or PowerShell on Windows. PowerShell started with
 * -Command exits 1 whatever code the program it ran exited with, and Windsurf blocks only on 2,
 * so the line passes the program's own code on.
 */
export function commandLine(l: Launch, tool: Tool, platform: NodeJS.Platform): string {
  if (platform === 'win32') return `& ${argvOf(l).map(psQuote).join(' ')} hook ${tool}; exit $LASTEXITCODE`
  return `${argvOf(l).map(posixQuote).join(' ')} hook ${tool}`
}

// Tools whose calls are checked. Claude Code's names, and Devin's, which runs Claude Code's hooks
// with its own. Write and Edit are matched only so the allow list cannot be written by the agent.
export const CLAUDE_MATCHER = '^(Read|Grep|Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit|read|grep|exec|write|edit|apply_patch)$|^mcp__.*'
export const GEMINI_MATCHER = '^(read_file|read_many_files|grep_search|search_file_content|run_shell_command|write_file|replace)$|^mcp_.*'
export const CODEX_MATCHER = '^(Bash|apply_patch)$|^mcp__.*'

type Json = Record<string, unknown>

interface Layout {
  /** Hook entries sit inside matcher groups (`{ matcher, hooks: [...] }`), or straight in the event's list. */
  grouped: boolean
  /** Top-level fields the file needs besides `hooks`. */
  top?: Json
  /** One item per event: a group when grouped, a hook entry otherwise. */
  events: Record<string, Json>
}

/** What Contextia adds for a tool. */
export function layout(tool: Tool, l: Launch, platform: NodeJS.Platform): Layout {
  const line = commandLine(l, tool, platform)
  const win = platform === 'win32'
  switch (tool) {
    case 'claude': {
      // On Windows the hook is started without a shell (exec form), as Claude Code advises:
      // node.exe is a real executable and needs no quoting. Elsewhere it is a shell command,
      // which hosts that run Claude Code's hooks without knowing `args` also understand.
      const hook: Json = win
        ? { type: 'command', command: l.node, args: [...argvOf(l).slice(1), 'hook', 'claude'], onFailure: 'block' }
        : { type: 'command', command: line, onFailure: 'block' }
      return {
        grouped: true,
        events: { UserPromptSubmit: { hooks: [hook] }, PreToolUse: { matcher: CLAUDE_MATCHER, hooks: [hook] } },
      }
    }
    case 'cursor': {
      const hook = { command: line, failClosed: true }
      return {
        grouped: false,
        top: { version: 1 },
        events: { beforeSubmitPrompt: hook, beforeReadFile: hook, beforeShellExecution: hook, beforeMCPExecution: hook },
      }
    }
    case 'windsurf': {
      const hook = win ? { powershell: line } : { command: line }
      return {
        grouped: false,
        events: { pre_user_prompt: hook, pre_read_code: hook, pre_run_command: hook, pre_mcp_tool_use: hook, pre_write_code: hook },
      }
    }
    case 'gemini': {
      const hook = { type: 'command', name: 'contextia', command: line }
      return { grouped: true, events: { BeforeAgent: { hooks: [hook] }, BeforeTool: { matcher: GEMINI_MATCHER, hooks: [hook] } } }
    }
    case 'copilot': {
      // userPromptSubmitted cannot block (Copilot drops a command hook's answer to it), so the
      // prompt is redacted where it can be, in userPromptTransformed, and tools are checked.
      const hook = win ? { type: 'command', powershell: line } : { type: 'command', bash: line }
      return { grouped: false, top: { version: 1 }, events: { userPromptTransformed: hook, preToolUse: hook } }
    }
    case 'codex': {
      const hook = { type: 'command', command: line }
      return { grouped: true, events: { UserPromptSubmit: { hooks: [hook] }, PreToolUse: { matcher: CODEX_MATCHER, hooks: [hook] } } }
    }
  }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function asObj(x: unknown): Json | undefined {
  return x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Json) : undefined
}

/**
 * A hook entry that runs `contextia hook <tool>`, whichever copy of Contextia it names: the
 * command mentions "contextia" (the npm package's folder, or a clone's) and ends in `hook <tool>`.
 * `mine`, the entry this copy writes, is recognised whatever its path, for a copy in a folder
 * without that name.
 */
export function isOurs(entry: unknown, tool: Tool, mine?: unknown): boolean {
  const e = asObj(entry)
  if (e === undefined) return false
  if (mine !== undefined && same(e, mine)) return true
  const parts = ['command', 'bash', 'powershell', 'commandWindows', 'exec'].map((k) => e[k]).filter((v): v is string => typeof v === 'string')
  if (Array.isArray(e['args'])) parts.push(...e['args'].filter((v): v is string => typeof v === 'string'))
  const text = parts.join(' ')
  return /contextia/i.test(text) && new RegExp(`(^|[\\s'"])hook\\s+${tool}(['"\\s;]|$)`).test(text)
}

export class ConfigError extends Error {}

function read(file: string): Json | undefined {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new ConfigError(`${file} could not be read (${(e as Error).message}); it was left unchanged.`)
  }
  if (text.trim() === '') return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ''))
  } catch (e) {
    throw new ConfigError(
      `${file} is not valid JSON (${(e as Error).message}), so it was left unchanged: ` +
        `rewriting it could lose what is in it. Fix it or move it away, then run this again.`,
    )
  }
  const o = asObj(parsed)
  if (o === undefined) throw new ConfigError(`${file} does not hold a JSON object, so it was left unchanged.`)
  return o
}

function hooksOf(cfg: Json, file: string): Json {
  if (cfg['hooks'] === undefined) cfg['hooks'] = {}
  const h = asObj(cfg['hooks'])
  if (h === undefined) throw new ConfigError(`In ${file}, "hooks" is not an object, so the file was left unchanged.`)
  return h
}

function listOf(hooks: Json, event: string, file: string): unknown[] {
  const v = hooks[event]
  if (v === undefined) return []
  if (!Array.isArray(v)) throw new ConfigError(`In ${file}, "hooks.${event}" is not a list, so the file was left unchanged.`)
  return v
}

/** The hook entry a layout writes (the same for every event of a tool). */
function entryOf(plan: Layout): Json {
  const item = Object.values(plan.events)[0] as Json
  return plan.grouped ? ((item['hooks'] as Json[])[0] as Json) : item
}

/** The event's list without Contextia's entries; groups left empty by that are dropped. */
function without(list: unknown[], tool: Tool, grouped: boolean, mine?: unknown): unknown[] {
  if (!grouped) return list.filter((e) => !isOurs(e, tool, mine))
  const out: unknown[] = []
  for (const g of list) {
    const group = asObj(g)
    const hooks = group?.['hooks']
    if (group === undefined || !Array.isArray(hooks) || !hooks.some((h) => isOurs(h, tool, mine))) {
      out.push(g)
      continue
    }
    const rest = hooks.filter((h) => !isOurs(h, tool, mine))
    if (rest.length > 0) out.push({ ...group, hooks: rest })
  }
  return out
}

function oursIn(list: unknown[], tool: Tool, grouped: boolean, mine?: unknown): unknown[] {
  if (!grouped) return list.filter((e) => isOurs(e, tool, mine))
  return list.flatMap((g) => {
    const hooks = asObj(g)?.['hooks']
    return Array.isArray(hooks) ? hooks.filter((h) => isOurs(h, tool, mine)) : []
  })
}

function write(file: string, cfg: Json): void {
  mkdirSync(dirname(file), { recursive: true })
  let mode: number | undefined
  try {
    mode = statSync(file).mode & 0o777
  } catch {
    mode = undefined
  }
  // Written beside the file and renamed over it, so a crash never leaves half a file.
  const tmp = `${file}.contextia-${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n')
  if (mode !== undefined) chmodSync(tmp, mode)
  renameSync(tmp, file)
}

export interface Change {
  file: string
  /** Events Contextia's hook was added to, or removed from. */
  events: string[]
  /** True when the file did not change. */
  unchanged: boolean
  removedFile?: boolean
}

export function install(tool: Tool, scope: Scope, launch: Launch, env: Env): Change {
  const file = configPath(tool, scope, env)
  const cfg = read(file) ?? {}
  const before = JSON.stringify(cfg)
  const plan = layout(tool, launch, env.platform)
  const mine = entryOf(plan)
  for (const [k, v] of Object.entries(plan.top ?? {})) if (cfg[k] === undefined) cfg[k] = v
  const hooks = hooksOf(cfg, file)
  const events: string[] = []
  for (const [event, item] of Object.entries(plan.events)) {
    const list = listOf(hooks, event, file)
    // Already there, once and exactly as it would be written: nothing to do.
    if (oursIn(list, tool, plan.grouped, mine).length === 1 && list.some((x) => same(x, item))) continue
    hooks[event] = [...without(list, tool, plan.grouped, mine), item]
    events.push(event)
  }
  if (JSON.stringify(cfg) === before) return { file, events: [], unchanged: true }
  write(file, cfg)
  return { file, events, unchanged: false }
}

export function uninstall(tool: Tool, scope: Scope, env: Env, launch?: Launch): Change {
  const file = configPath(tool, scope, env)
  const cfg = read(file)
  if (cfg === undefined) return { file, events: [], unchanged: true }
  const hooks = asObj(cfg['hooks'])
  if (hooks === undefined) return { file, events: [], unchanged: true }
  const plan = layout(tool, launch ?? { node: '', script: '' }, env.platform)
  const grouped = plan.grouped
  const mine = launch === undefined ? undefined : entryOf(plan)
  const events: string[] = []
  for (const [event, v] of Object.entries(hooks)) {
    if (!Array.isArray(v) || oursIn(v, tool, grouped, mine).length === 0) continue
    const rest = without(v, tool, grouped, mine)
    if (rest.length > 0) hooks[event] = rest
    else delete hooks[event]
    events.push(event)
  }
  if (events.length === 0) return { file, events, unchanged: true }
  if (Object.keys(hooks).length === 0) delete cfg['hooks']
  // Copilot's user file is Contextia's own: remove it once it holds nothing else.
  const own = tool === 'copilot' && file.endsWith(`${sep}contextia.json`)
  if (own && Object.keys(cfg).every((k) => k === 'version')) {
    rmSync(file)
    return { file, events, unchanged: false, removedFile: true }
  }
  write(file, cfg)
  return { file, events, unchanged: false }
}

export interface Installed {
  tool: Tool
  scope: Scope
  file: string
  events: string[]
  /** The commands found, when they are not the ones this copy of Contextia would write. */
  other?: string[] | undefined
  invalid?: string | undefined
  /** Paths the hook command names that do not exist: the hook cannot start. */
  missing?: string[] | undefined
}

/** The absolute paths, quoted, that a hook entry's command names and that are not there. */
function missingPaths(entries: unknown[]): string[] {
  const out = new Set<string>()
  for (const e of entries) {
    const o = asObj(e)
    if (o === undefined) continue
    const parts = ['command', 'bash', 'powershell', 'commandWindows', 'exec'].map((k) => o[k]).filter((v): v is string => typeof v === 'string')
    if (Array.isArray(o['args'])) parts.push(...o['args'].filter((v): v is string => typeof v === 'string').map((a) => `'${a}'`))
    // Quoted words only: an unquoted Windows path with a space in it cannot be told apart.
    for (const m of parts.join(' ').matchAll(/'([^']+)'|"([^"]+)"/g)) {
      const p = m[1] ?? m[2]!
      if ((p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)) && !existsSync(p)) out.add(p)
    }
  }
  return [...out]
}

/** Where Contextia's hooks are installed, at user level and in the current project. */
export function list(launch: Launch, env: Env): Installed[] {
  const out: Installed[] = []
  for (const scope of ['user', 'project'] as const) {
    for (const tool of TOOLS) {
      const file = configPath(tool, scope, env)
      if (scope === 'project' && out.some((i) => i.file === file)) continue
      let cfg: Json | undefined
      try {
        cfg = read(file)
      } catch (e) {
        if (existsSync(file)) out.push({ tool, scope, file, events: [], invalid: (e as Error).message })
        continue
      }
      const hooks = asObj(cfg?.['hooks'])
      if (hooks === undefined) continue
      const plan = layout(tool, launch, env.platform)
      const mine = entryOf(plan)
      const events = Object.entries(hooks)
        .filter(([, v]) => Array.isArray(v) && oursIn(v, tool, plan.grouped, mine).length > 0)
        .map(([k]) => k)
      if (events.length === 0) continue
      const found = Object.values(hooks).flatMap((v) => (Array.isArray(v) ? oursIn(v, tool, plan.grouped, mine) : []))
      const other = found.filter((h) => !same(h, mine)).map((h) => JSON.stringify(h))
      const missing = missingPaths(found)
      out.push({ tool, scope, file, events, other: other.length > 0 ? [...new Set(other)] : undefined, missing: missing.length > 0 ? missing : undefined })
    }
  }
  return out
}

// What a person needs to know after installing, per tool.
const NOTES: Record<Tool, string[]> = {
  claude: ['Claude Code reads it when a session starts.'],
  cursor: ['Cursor reloads hooks.json when it changes.'],
  windsurf: [],
  gemini: ['Gemini CLI asks you to trust hooks in a project the first time it finds them.'],
  copilot: [
    'Copilot cannot block a prompt from a hook: Contextia redacts secrets from what the model receives instead, and blocks tool calls.',
  ],
  codex: ['Codex runs a hook only after you review and trust it: open /hooks in Codex.'],
}

function usage(): string {
  return (
    `Usage: contextia install              every coding agent found on this computer\n` +
    `       contextia install <tool>...    only these, found or not\n` +
    `       contextia install <tool>... --project\n` +
    `       contextia install --list\n` +
    `       contextia uninstall [<tool>...] [--project]\n` +
    `Tools: ${TOOLS.join(', ')}\n`
  )
}

function show(file: string, env: Env): string {
  return env.home !== '' && file.startsWith(env.home + sep) ? '~' + file.slice(env.home.length) : file
}

/** Run `contextia install` or `contextia uninstall` with the arguments after the command. Returns the exit code. */
export function runInstall(
  action: 'install' | 'uninstall',
  args: string[],
  io: { out: (s: string) => void; err: (s: string) => void } = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) },
  env: Env = defaultEnv(),
  launch?: Launch,
): number {
  const flags = new Set(args.filter((a) => a.startsWith('-')))
  let names = args.filter((a) => !a.startsWith('-'))
  const known = new Set(['--project', '--list', '--help', '-h'])
  const unknown = [...flags].filter((f) => !known.has(f))
  if (flags.has('--help') || flags.has('-h')) {
    io.out(usage())
    return 0
  }
  if (unknown.length > 0) {
    io.err(`contextia: unknown option ${unknown.join(', ')}\n${usage()}`)
    return 2
  }
  const self = launch ?? currentLaunch()
  if (flags.has('--list')) {
    const found = list(self, env)
    if (found.length === 0) {
      io.out(`Contextia's hooks are not installed for any tool, at user level or in ${projectRoot(env.cwd)}.\n`)
      return 0
    }
    let broken = false
    for (const i of found) {
      const what = i.invalid !== undefined ? 'not valid JSON, not read' : i.events.join(', ')
      io.out(`${i.tool.padEnd(9)}${i.scope.padEnd(9)}${show(i.file, env)}\n${' '.repeat(18)}${what}\n`)
      if (i.other !== undefined) io.out(`${' '.repeat(18)}runs another copy of Contextia: ${i.other.join(' | ')}\n`)
      if (i.missing !== undefined) {
        broken = true
        io.out(
          `${' '.repeat(18)}broken: ${i.missing.join(', ')} ${i.missing.length === 1 ? 'is' : 'are'} not there, so the hook cannot start. ` +
            `Run 'contextia install ${i.tool}${i.scope === 'project' ? ' --project' : ''}' again.\n`,
        )
      }
      if (i.invalid !== undefined) broken = true
    }
    return broken ? 1 : 0
  }
  const bad = names.filter((n) => !isTool(n))
  if (bad.length > 0) {
    io.err(`contextia: unknown tool ${bad.join(', ')}\n${usage()}`)
    return 2
  }
  const scope: Scope = flags.has('--project') ? 'project' : 'user'
  // With no tool named: install for every agent on this computer, uninstall wherever it is.
  const auto = names.length === 0
  if (auto && action === 'install') {
    if (scope === 'project') {
      io.err(`contextia: with --project, name the tools, for example: contextia install claude --project\n${usage()}`)
      return 2
    }
    names = detect(env)
    if (names.length === 0) {
      io.err(
        `contextia: none of ${TOOLS.map((t) => NAMES[t]).join(', ')} has run on this computer ` +
          `(each keeps a folder in ${env.home}). If you use one, name it: contextia install claude\n`,
      )
      return 1
    }
  }
  if (auto && action === 'uninstall') {
    names = [...new Set(list(self, env).filter((i) => i.scope === scope).map((i) => i.tool))]
    if (names.length === 0) {
      io.out(`Contextia's hooks are not installed for any tool ${scope === 'project' ? `in ${projectRoot(env.cwd)}` : 'at user level'}; nothing changed.\n`)
      return 0
    }
  }
  if (auto && action === 'install') return installFound(names as Tool[], io, env, self)
  if (action === 'install' && self.script.split(/[\\/]/).includes('_npx')) {
    io.err(
      `contextia: this copy runs from npx's cache, which npm can clear at any time, and the hook names its path. ` +
        `Install it for good first (npm install -g @sbr0nch/contextia), then run 'contextia install' again.\n`,
    )
  }
  let code = 0
  for (const tool of names as Tool[]) {
    try {
      if (action === 'install') {
        const c = install(tool, scope, self, env)
        if (c.unchanged) {
          io.out(`${tool}: Contextia's hooks are already in ${show(c.file, env)}; nothing changed.\n`)
          continue
        }
        const hook = commandShown(tool, self, env.platform)
        io.out(`${tool}: updated ${show(c.file, env)}\n`)
        for (const e of c.events) io.out(`  + ${e}${matcherOf(tool, e, self, env.platform)}: ${hook}\n`)
        for (const n of NOTES[tool]) io.out(`  ${n}\n`)
        if (scope === 'project') {
          io.out(
            `  This file names paths on this computer: keep it out of commits (add it to .gitignore). On another computer, or in ` +
              `a cloud agent, the hook cannot start, and depending on the tool every action is then denied or none is checked.\n`,
          )
        }
      } else {
        const c = uninstall(tool, scope, env, self)
        if (c.unchanged) {
          io.out(`${tool}: no Contextia hooks in ${show(c.file, env)}; nothing changed.\n`)
          const there = scope === 'user' ? list(self, env).find((i) => i.tool === tool && i.scope === 'project') : undefined
          if (there !== undefined) io.out(`  They are in this project's ${show(there.file, env)}: run 'contextia uninstall ${tool} --project'.\n`)
        } else if (c.removedFile) io.out(`${tool}: removed ${show(c.file, env)} (${c.events.join(', ')})\n`)
        else io.out(`${tool}: updated ${show(c.file, env)}\n${c.events.map((e) => `  - ${e}\n`).join('')}`)
      }
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e
      io.err(`contextia: ${e.message}\n`)
      code = 2
    }
  }
  return code
}

/** `contextia install` with no tool: one line per agent found, and what was not found. */
function installFound(tools: Tool[], io: { out: (s: string) => void; err: (s: string) => void }, env: Env, self: Launch): number {
  if (self.script.split(/[\\/]/).includes('_npx')) {
    io.err(
      `contextia: this copy runs from npx's cache, which npm can clear at any time, and the hook names its path. ` +
        `Install it for good first (npm install -g @sbr0nch/contextia), then run 'contextia install' again.\n`,
    )
  }
  const width = Math.max(...tools.map((t) => NAMES[t].length)) + 3
  let code = 0
  io.out(`Contextia now checks the prompts, file reads and commands of:\n`)
  for (const tool of tools) {
    try {
      const c = install(tool, 'user', self, env)
      io.out(`  ${NAMES[tool].padEnd(width)}${show(c.file, env)}${c.unchanged ? ' (already there)' : ''}\n`)
      if (!c.unchanged) for (const n of NOTES[tool]) io.out(`  ${' '.repeat(width)}${n}\n`)
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e
      io.err(`contextia: ${e.message}\n`)
      code = 2
    }
  }
  const missing = TOOLS.filter((t) => !tools.includes(t))
  if (missing.length > 0) {
    io.out(`Not found on this computer: ${missing.map((t) => NAMES[t]).join(', ')}. To add one anyway: contextia install <tool>\n`)
  }
  io.out(`The details, and the hook each one runs: contextia install --list\n`)
  return code
}

function commandShown(tool: Tool, l: Launch, platform: NodeJS.Platform): string {
  if (tool === 'claude' && platform === 'win32') return [...argvOf(l), 'hook', 'claude'].join(' ')
  return commandLine(l, tool, platform)
}

function matcherOf(tool: Tool, event: string, l: Launch, platform: NodeJS.Platform): string {
  const m = asObj(layout(tool, l, platform).events[event])?.['matcher']
  return typeof m === 'string' ? ` (tools matching ${m})` : ''
}
