// What each coding agent sends a hook, read into one shape: what to check before the action
// goes ahead. No file is read and nothing is scanned here; see check.ts.
import type { Range } from './files.js'
import type { Change } from './guard.js'

export const TOOLS = ['claude', 'cursor', 'windsurf', 'gemini', 'copilot', 'codex'] as const
export type Tool = (typeof TOOLS)[number]

export function isTool(t: string | undefined): t is Tool {
  return (TOOLS as readonly string[]).includes(t ?? '')
}

/** What the answer has to look like: a prompt, a tool call, a rewritten prompt, or nothing to answer. */
export type Shape = 'prompt' | 'tool' | 'read' | 'transform' | 'other'

export interface Check {
  /** Folders a relative path is resolved against, the first it exists under wins. */
  base: string[]
  /** Text the person typed. */
  prompt?: string
  /** Files the prompt names with `@path` or attaches. */
  files?: string[]
  /** A command or a tool's arguments, scanned for a secret written into them. */
  inline?: { text: string; what: 'command' | 'tool call' }
  /** Files a tool is about to read. */
  reads?: string[]
  /**
   * A search tool: only the lines its pattern matches are printed (and `around` lines on each side;
   * with `multiline`, the whole file), in files or under folders, of the files its globs (`!x`
   * leaves x out) and ripgrep types name.
   */
  search?: { pattern: string; paths: string[]; icase: boolean; around?: number; multiline?: boolean; globs?: string[]; types?: string[] }
  range?: Range | undefined
  /** A file's content the host sends along (Cursor), scanned instead of reading the file. */
  content?: { path: string; text: string }
  /** Gemini's read_many_files. */
  many?: { include: string[]; exclude: string[]; defaults: boolean; root: string }
  /** Files a tool is about to write: only the allow list and the hooks' own settings are guarded. */
  writes?: string[]
  /** What the write changes, when the host says. */
  change?: Change
  /** Copilot: the text the model is about to receive, returned with secrets redacted. */
  transform?: string
}

export interface Parsed {
  /** The format to answer in. */
  host: Tool
  /** The event as the host named it. */
  event: string
  shape: Shape
  check: Check | undefined
  /** A host running hooks written for another tool (Cursor running Claude Code's): block by exit code too. */
  compat: boolean
}

type Obj = Record<string, unknown>

function obj(x: unknown): Obj | undefined {
  return x !== null && typeof x === 'object' && !Array.isArray(x) ? (x as Obj) : undefined
}

function str(x: unknown): string | undefined {
  return typeof x === 'string' ? x : undefined
}

function num(x: unknown): number | undefined {
  if (typeof x === 'number' && Number.isFinite(x)) return x
  if (typeof x === 'string' && /^\d+$/.test(x)) return Number(x)
  return undefined
}

function strings(x: unknown): string[] {
  if (typeof x === 'string') return [x]
  return Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : []
}

/** Tool arguments arrive as an object, or as JSON text (Cursor's MCP event, Copilot's toolArgs). */
function args(x: unknown): Obj {
  if (typeof x === 'string') {
    try {
      return obj(JSON.parse(x)) ?? { value: x }
    } catch {
      return { value: x }
    }
  }
  return obj(x) ?? {}
}

function bases(p: Obj, extra: unknown[] = []): string[] {
  const out: string[] = []
  for (const b of [p['cwd'], ...strings(p['workspace_roots']), ...extra, process.cwd()]) {
    if (typeof b === 'string' && b !== '' && !out.includes(b)) out.push(b)
  }
  return out
}

// Argument names that hold the path a tool reads or writes, across the hosts.
const PATH_KEYS = ['file_path', 'filePath', 'path', 'file', 'target_file', 'targetFile', 'absolute_path', 'filename', 'notebook_path', 'dir_path', 'uri']
const PATHS_KEYS = ['paths', 'file_paths', 'files']

function pathsIn(a: Obj): string[] {
  const out: string[] = []
  for (const k of PATH_KEYS) out.push(...strings(a[k]).slice(0, 1))
  for (const k of PATHS_KEYS) out.push(...strings(a[k]))
  return [...new Set(out.filter((p) => p !== ''))]
}

/** The lines a read asks for: Claude's offset and limit, Gemini's start_line and end_line, Copilot's view_range. */
export function rangeIn(a: Obj): Range | undefined {
  const view = a['view_range']
  if (Array.isArray(view)) {
    const from = num(view[0]) ?? 1
    const to = num(view[1])
    return { from: Math.max(1, from), to: to === undefined || to < 0 ? Infinity : to }
  }
  const start = num(a['start_line'])
  const end = num(a['end_line'])
  if (start !== undefined || end !== undefined) return { from: Math.max(1, start ?? 1), to: end ?? Infinity }
  const offset = num(a['offset'])
  const limit = num(a['limit'])
  if (offset === undefined && limit === undefined) return undefined
  const from = Math.max(1, offset ?? 1)
  return { from, to: limit !== undefined && limit > 0 ? from + limit - 1 : Infinity }
}

// Tool names, lower-cased, across the hosts: Claude Code, Cursor, Copilot, Gemini CLI, Codex,
// Devin (which runs Claude Code's hooks with its own tool names).
const READ_TOOLS = new Set(['read', 'view', 'read_file', 'view_file', 'notebookread'])
const SEARCH_TOOLS = new Set(['grep', 'rg', 'grep_search', 'search_file_content'])
const SHELL_TOOLS = new Set(['bash', 'powershell', 'shell', 'exec', 'exec_command', 'run_shell_command', 'run_terminal_cmd'])
const WRITE_TOOLS = new Set(['write', 'edit', 'multiedit', 'notebookedit', 'create', 'str_replace_editor', 'write_file', 'replace', 'delete'])

function isMcp(n: string): boolean {
  return n.startsWith('mcp__') || n.startsWith('mcp_') || n.startsWith('mcp:')
}

/** The files an apply_patch adds, updates, deletes or moves to. */
function patchTargets(text: string): string[] {
  return [...text.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)].map((m) => m[1]!.trim())
}

/** The text a write tool takes out and puts in, across the hosts' argument names. */
function changeIn(name: string, a: Obj): Change | undefined {
  if (name === 'delete') return { before: [], after: [], whole: true }
  const edits = Array.isArray(a['edits']) ? a['edits'].map((e) => obj(e) ?? {}) : []
  const before = [a['old_string'], a['old_str'], ...edits.map((e) => e['old_string'] ?? e['old_str'])].map(str).filter((x): x is string => x !== undefined)
  const after = [a['new_string'], a['new_str'], ...edits.map((e) => e['new_string'] ?? e['new_str'])].map(str).filter((x): x is string => x !== undefined)
  const whole = str(a['content']) ?? str(a['file_text'])
  if (whole !== undefined) return { before: [], after: [whole], whole: true }
  // Each replacement on its own, so the guard can apply them to the file and see what changes.
  const pairs = [a, ...edits].flatMap((e) => {
    const o = str(e['old_string']) ?? str(e['old_str'])
    const n = str(e['new_string']) ?? str(e['new_str'])
    return o === undefined || n === undefined ? [] : [{ old: o, new: n, all: e['replace_all'] === true }]
  })
  if (before.length > 0 || after.length > 0) return { before, after, whole: false, ...(pairs.length > 0 ? { pairs } : {}) }
  return undefined
}

function commandIn(a: Obj): string {
  for (const k of ['command', 'command_line', 'cmd', 'script']) {
    const v = a[k]
    if (typeof v === 'string') return v
    if (Array.isArray(v)) return strings(v).join(' ')
  }
  return JSON.stringify(a)
}

/** A search tool's call: what it prints, from where. */
function searchCheck(name: string, a: Obj, host: Tool | undefined, base: string[], cwd: string | undefined): Check | undefined {
  // Claude Code's Grep prints only file names or counts unless asked for the lines, and names
  // are what it prints when output_mode is left out.
  const mode = str(a['output_mode'])
  if (mode === 'files_with_matches' || mode === 'count') return undefined
  if (mode === undefined && host === 'claude' && name === 'Grep') return undefined
  const pattern = str(a['pattern']) ?? str(a['query']) ?? str(a['regex']) ?? ''
  const icase = a['-i'] === true || a['case_sensitive'] === false || a['caseSensitive'] === false || a['ignore_case'] === true
  const paths = pathsIn(a)
  const search: NonNullable<Check['search']> = { pattern, paths: paths.length > 0 ? paths : [cwd ?? base[0] ?? process.cwd()], icase }
  const around = Math.max(0, ...['-A', '-B', '-C', 'context', 'context_lines'].map((k) => num(a[k]) ?? 0))
  if (around > 0) search.around = around
  if (a['multiline'] === true) search.multiline = true
  // Claude's glob and type (ripgrep's -g and -t), Gemini's include.
  const globs = [...strings(a['glob']), ...strings(a['include'])].filter((g) => g !== '')
  if (globs.length > 0) search.globs = globs
  const types = strings(a['type']).filter((t) => t !== '')
  if (types.length > 0) search.types = types
  return { base, search }
}

/** What to check before a tool runs, by its name; undefined for tools that read nothing. */
export function toolCheck(name: string, input: unknown, base: string[], cwd?: string, host?: Tool): Check | undefined {
  const n = name.toLowerCase()
  const a = args(input)
  if (READ_TOOLS.has(n)) return { base, reads: pathsIn(a), range: rangeIn(a) }
  if (SEARCH_TOOLS.has(n)) return searchCheck(name, a, host, base, cwd)
  if (n === 'read_many_files') {
    return {
      base,
      many: {
        include: [...strings(a['include']), ...strings(a['paths'])],
        exclude: strings(a['exclude']),
        defaults: a['useDefaultExcludes'] !== false,
        root: str(a['dir_path']) ?? cwd ?? base[0] ?? process.cwd(),
      },
    }
  }
  if (SHELL_TOOLS.has(n)) return { base, inline: { text: commandIn(a), what: 'command' } }
  if (n === 'apply_patch') {
    const patch = commandIn(a)
    const lines = patch.split('\n')
    const change = { before: lines.filter((l) => l.startsWith('-')), after: lines.filter((l) => l.startsWith('+')), whole: false }
    return { base, writes: patchTargets(patch), change }
  }
  if (WRITE_TOOLS.has(n)) {
    const change = changeIn(n, a)
    return change === undefined ? { base, writes: pathsIn(a) } : { base, writes: pathsIn(a), change }
  }
  if (isMcp(n)) {
    const check: Check = { base, inline: { text: JSON.stringify(a), what: 'tool call' } }
    // An MCP server that reads files (the reference filesystem server's read_file,
    // read_text_file, read_multiple_files) hands their content to the model like a read tool.
    if (/read|get_file|view/.test(n)) check.reads = pathsIn(a)
    return check
  }
  return undefined
}

function promptCheck(text: string, base: string[], attachments: unknown = undefined): Check {
  const files = Array.isArray(attachments) ? attachments.map((x) => str(obj(x)?.['file_path'])).filter((x): x is string => x !== undefined) : []
  return { base, prompt: text, files: [...mentions(text), ...files] }
}

/**
 * Paths a prompt names with `@`: `@src/app.ts`, `@"a file.txt"`. Claude Code and Gemini CLI put
 * such a file's content in the prompt without a tool call, so no read hook sees it.
 */
export function mentions(prompt: string): string[] {
  const out = new Set<string>()
  for (const m of prompt.matchAll(/(?:^|[\s(])@(?:"([^"\n]+)"|([^\s"'`()<>]+))/g)) {
    const p = (m[1] ?? m[2] ?? '').replace(/#L?\d+(?:-L?\d+)?$/, '').replace(/[.,;:!?)\]}]+$/, '')
    if (p !== '') out.add(p)
    if (out.size >= 200) break
  }
  return [...out]
}

/** The prompt of an event, or the whole payload when the field is missing or not text. */
function promptOf(p: Obj, raw: string, ...keys: string[]): string {
  for (const k of keys) {
    const v = str(p[k])
    if (v !== undefined) return v
  }
  return raw
}

// Claude Code's hook format, also used by Codex, Devin, Copilot's PascalCase events and Cursor's
// import of Claude Code hooks (which may name events in its own way).
function claudeLike(host: Tool, p: Obj, raw: string, compat: boolean): Parsed {
  const event = str(p['hook_event_name']) ?? ''
  const base = bases(p)
  const e = event.toLowerCase()
  if (e === 'userpromptsubmit' || e === 'beforesubmitprompt' || (e === '' && typeof p['prompt'] === 'string')) {
    return { host, event, shape: 'prompt', check: promptCheck(promptOf(p, raw, 'prompt', 'user_input'), base, p['attachments']), compat }
  }
  if (e === 'pretooluse' || (e === '' && typeof p['tool_name'] === 'string')) {
    return { host, event, shape: 'tool', check: toolCheck(str(p['tool_name']) ?? '', p['tool_input'], base, str(p['cwd']), host), compat }
  }
  return { host, event, shape: 'other', check: undefined, compat }
}

function cursor(p: Obj, raw: string): Parsed {
  const event = str(p['hook_event_name']) ?? ''
  const base = bases(p)
  const make = (shape: Shape, check: Check | undefined): Parsed => ({ host: 'cursor', event, shape, check, compat: false })
  switch (event) {
    case 'beforeSubmitPrompt':
      return make('prompt', promptCheck(promptOf(p, raw, 'prompt'), base, p['attachments']))
    case 'beforeReadFile':
    case 'beforeTabFileRead': {
      const path = str(p['file_path']) ?? ''
      const content = str(p['content'])
      return make('read', content !== undefined ? { base, content: { path, text: content } } : { base, reads: [path] })
    }
    case 'beforeShellExecution':
      return make('tool', { base: bases(p, [p['cwd']]), inline: { text: str(p['command']) ?? raw, what: 'command' } })
    case 'beforeMCPExecution':
      return make('tool', toolCheck('mcp:' + (str(p['tool_name']) ?? ''), p['tool_input'], base))
    case 'preToolUse':
      return make('tool', toolCheck(str(p['tool_name']) ?? '', p['tool_input'], base, str(p['cwd'])))
    default:
      return make('other', undefined)
  }
}

function windsurf(p: Obj, raw: string): Parsed {
  const event = str(p['agent_action_name']) ?? ''
  const info = obj(p['tool_info']) ?? {}
  // Cascade runs a hook in the workspace root unless the hook sets another folder.
  const base = bases(info)
  const make = (shape: Shape, check: Check | undefined): Parsed => ({ host: 'windsurf', event, shape, check, compat: false })
  switch (event) {
    case 'pre_user_prompt':
      return make('prompt', promptCheck(promptOf(info, raw, 'user_prompt'), base))
    case 'pre_read_code':
      return make('read', { base, reads: strings(info['file_path']) })
    case 'pre_run_command':
      return make('tool', { base, inline: { text: str(info['command_line']) ?? raw, what: 'command' } })
    case 'pre_mcp_tool_use':
      return make('tool', toolCheck('mcp:' + (str(info['mcp_tool_name']) ?? ''), info['mcp_tool_arguments'], base))
    case 'pre_write_code': {
      const change = changeIn('edit', info)
      return make('tool', change === undefined ? { base, writes: strings(info['file_path']) } : { base, writes: strings(info['file_path']), change })
    }
    default:
      return make('other', undefined)
  }
}

function gemini(p: Obj, raw: string): Parsed {
  const event = str(p['hook_event_name']) ?? ''
  const base = bases(p)
  if (event === 'BeforeAgent') return { host: 'gemini', event, shape: 'prompt', check: promptCheck(promptOf(p, raw, 'prompt'), base), compat: false }
  if (event === 'BeforeTool') {
    return { host: 'gemini', event, shape: 'tool', check: toolCheck(str(p['tool_name']) ?? '', p['tool_input'], base, str(p['cwd'])), compat: false }
  }
  return { host: 'gemini', event, shape: 'other', check: undefined, compat: false }
}

// Copilot names its events in camelCase and then sends camelCase fields without the event's
// name; the PascalCase names (as in Claude Code) send snake_case fields with Claude's tool names.
function copilot(p: Obj, raw: string): Parsed {
  if (typeof p['hook_event_name'] === 'string') return { ...claudeLike('copilot', p, raw, false), host: 'copilot' }
  const base = bases(p)
  if (typeof p['toolName'] === 'string') {
    return { host: 'copilot', event: 'preToolUse', shape: 'tool', check: toolCheck(p['toolName'], p['toolArgs'], base, str(p['cwd'])), compat: false }
  }
  if (typeof p['transformedPrompt'] === 'string') {
    return { host: 'copilot', event: 'userPromptTransformed', shape: 'transform', check: { base, transform: p['transformedPrompt'] }, compat: false }
  }
  // userPromptSubmitted: Copilot drops what a command hook answers, so there is nothing to do.
  return { host: 'copilot', event: typeof p['prompt'] === 'string' ? 'userPromptSubmitted' : '', shape: 'other', check: undefined, compat: false }
}

export class InputError extends Error {}

/** Read a hook payload. Throws InputError when it is not a JSON object. */
export function parse(tool: Tool, raw: string): Parsed {
  let payload: unknown
  try {
    payload = JSON.parse(raw.replace(/^﻿/, ''))
  } catch {
    throw new InputError('the input is not JSON')
  }
  const p = obj(payload)
  if (p === undefined) throw new InputError('the input is not a JSON object')
  switch (tool) {
    case 'claude':
      // Cursor runs Claude Code's hooks too, and sends its own fields.
      return typeof p['cursor_version'] === 'string' ? { ...claudeLike('cursor', p, raw, true), host: 'cursor' } : claudeLike('claude', p, raw, false)
    case 'codex':
      return claudeLike('codex', p, raw, false)
    case 'cursor':
      return cursor(p, raw)
    case 'windsurf':
      return windsurf(p, raw)
    case 'gemini':
      return gemini(p, raw)
    case 'copilot':
      return copilot(p, raw)
  }
}
