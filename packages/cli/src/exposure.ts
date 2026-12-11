// `contextia check`: which keys on this computer an AI has already been given, and which ones
// a coding agent could still open. It reads the chats the agents keep on disk, the files where
// command-line tools keep their sign-ins, the shell's startup and history files, SSH keys and
// the environment. It changes nothing, and without --verify it sends nothing.
//
// "Already seen" means: in a message that was sent to the model or that the model wrote, as the
// agent saved it. A prompt that Contextia's hook blocked was never sent, and Claude Code keeps
// it only in a line of its own, which is not read.

import { createHash } from 'node:crypto'
import { closeSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs'
import { basename, dirname, join, sep } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import type { Config, Finding } from '@sbr0nch/contextia-engine'
import type { Tool } from './agents.js'
import { BY_NAME, detectAll, maskValue } from './core.js'
import { withoutExamples } from './examples.js'
import { asText, MAX_FILE } from './files.js'
import { detect as detectTools, list, NAMES, type Env, type Installed, type Launch } from './install.js'
import type { Style } from './style.js'
import type { Candidate, VerifyOptions, VerifyResult } from './verify.js'

export const PASTED_KEY_GUIDE = 'https://contextia.dev/guides/pasted-api-key-into-ai-chat'

// ---- where things are ----------------------------------------------------------------------

/** The folder where desktop apps keep their settings: %APPDATA%, Application Support or ~/.config. */
export function appData(env: Env): string {
  if (env.platform === 'win32') return env.vars['APPDATA'] || join(env.home, 'AppData', 'Roaming')
  if (env.platform === 'darwin') return join(env.home, 'Library', 'Application Support')
  return env.vars['XDG_CONFIG_HOME'] || join(env.home, '.config')
}

function xdgConfig(env: Env): string {
  return env.vars['XDG_CONFIG_HOME'] || join(env.home, '.config')
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

function isDir(p: string): boolean {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/** Files under `dir` whose name passes `want`, at most `depth` folders down. Links to folders are not followed. */
export function filesUnder(dir: string, want: (name: string) => boolean, depth = 6): string[] {
  const out: string[] = []
  const walk = (d: string, left: number): void => {
    let entries
    try {
      entries = readdirSync(d, { withFileTypes: true })
    } catch {
      return
    }
    for (const e of entries) {
      const full = join(d, e.name)
      if (e.isDirectory()) {
        if (left > 0) walk(full, left - 1)
      } else if ((e.isFile() || e.isSymbolicLink()) && want(e.name) && isFile(full)) out.push(full)
    }
  }
  walk(dir, depth)
  return out.sort()
}

/** A path as a person would type it: ~ for the home folder. */
export function shownPath(p: string, env: Env): string {
  if (env.home !== '' && (p === env.home || p.startsWith(env.home + sep))) return '~' + p.slice(env.home.length)
  return p
}

/** The lines of a file, read a megabyte at a time: a saved chat can be larger than a string. */
export function* fileLines(file: string): Generator<string> {
  const fd = openSync(file, 'r')
  try {
    const buf = Buffer.alloc(1 << 20)
    let rest: Buffer[] = []
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null)
      if (n === 0) break
      const chunk = buf.subarray(0, n)
      let start = 0
      for (let nl = chunk.indexOf(10, start); nl !== -1; nl = chunk.indexOf(10, start)) {
        const piece = chunk.subarray(start, nl)
        if (rest.length > 0) {
          rest.push(piece)
          yield Buffer.concat(rest).toString('utf8')
          rest = []
        } else yield piece.toString('utf8')
        start = nl + 1
      }
      if (start < n) rest.push(Buffer.from(chunk.subarray(start)))
    }
    if (rest.length > 0) yield Buffer.concat(rest).toString('utf8')
  } finally {
    closeSync(fd)
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function readText(file: string, max = MAX_FILE): string | undefined {
  try {
    const size = statSync(file).size
    if (size <= max) return asText(readFileSync(file)).text
    // A history file larger than that: its newest part.
    const fd = openSync(file, 'r')
    try {
      const buf = Buffer.alloc(max)
      readSync(fd, buf, 0, max, size - max)
      return asText(buf).text
    } finally {
      closeSync(fd)
    }
  } catch {
    return undefined
  }
}

// ---- the strings a message holds -----------------------------------------------------------

// Pictures and files sent as base64, and the opaque blobs the providers send back (a signature
// on a thinking block, encrypted reasoning). Read as text they are megabytes of noise.
const SKIP_KEYS = new Set(['type', 'signature', 'encrypted_content', 'encryptedContent', 'richText'])
const BLOB = /^[A-Za-z0-9+/=_\r\n-]{2048,}$/

/** Every string in a JSON value, without the pictures and blobs. Keys are not included. */
export function stringsOf(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    if (value.length >= 8 && !(value.length >= 2048 && BLOB.test(value))) out.push(value)
  } else if (Array.isArray(value)) {
    for (const v of value) stringsOf(v, out)
  } else if (isObj(value)) {
    if (value['type'] === 'base64' || value['type'] === 'image' || value['type'] === 'image_url' || value['type'] === 'input_image') return out
    for (const [k, v] of Object.entries(value)) if (!SKIP_KEYS.has(k)) stringsOf(v, out)
  }
  return out
}

// ---- what was found ------------------------------------------------------------------------

/** Where a value was seen: one agent's or one export's chats. */
export interface SeenIn {
  source: string
  chats: number
  /** The newest message it was in, as an ISO date, or null when the chat has no dates. */
  last: string | null
  projects: string[]
  /** Chat titles, for an export, which has them. */
  titles: string[]
}

export interface SeenKey {
  type: string
  label: string
  severity: string
  preview: string
  /** Found by the name it was given (PASSWORD=…) rather than by its format. */
  byName: boolean
  where: SeenIn[]
  /** With --verify: what the key's provider said. */
  status?: VerifyResult['status']
  provider?: string | null
  reason?: string
}

interface Tally {
  chats: Set<string>
  last: number
  projects: Set<string>
  titles: Set<string>
}

interface Entry {
  finding: Finding
  where: Map<string, Tally>
  /** The findings of the message it was first seen in, for --verify: AWS pairs a key ID with its secret there. */
  group: Candidate[]
  index: number
}

/** Where one message came from. */
export interface Place {
  source: string
  chat: string
  project?: string | undefined
  title?: string | undefined
  time?: number | undefined
}

const NONE: Finding[] = []
const TRAILING = /[`'",.;:)\]}>]+$/

/** Collects the keys found in chats, one entry per value, with where and when each was seen. */
export class Seen {
  private readonly entries = new Map<string, Entry>()
  private readonly cache = new Map<string, Finding[]>()
  readonly chats = new Map<string, Set<string>>()

  constructor(private readonly config: Config) {}

  /** A chat was read, whatever it held: counted in "read N chats". */
  chat(source: string, id: string): void {
    let s = this.chats.get(source)
    if (s === undefined) this.chats.set(source, (s = new Set()))
    s.add(id)
  }

  /** One message: the strings sent to the model or written by it. */
  add(place: Place, strings: string[]): void {
    this.chat(place.source, place.chat)
    if (strings.length === 0) return
    const text = strings.join('\n\n')
    const found = this.find(text)
    if (found.length === 0) return
    const group = found.map((f) => ({ type: f.type, match: f.match, start: f.start, end: f.end }))
    found.forEach((f, index) => {
      // Text in a chat is often markdown: `postgres://…` and postgres://… are one value.
      const key = `${f.type}\0${f.match.replace(TRAILING, '')}`
      let e = this.entries.get(key)
      if (e === undefined) this.entries.set(key, (e = { finding: f, where: new Map(), group, index }))
      let t = e.where.get(place.source)
      if (t === undefined) e.where.set(place.source, (t = { chats: new Set(), last: 0, projects: new Set(), titles: new Set() }))
      t.chats.add(place.chat)
      if (place.time !== undefined && Number.isFinite(place.time) && place.time > t.last) t.last = place.time
      if (place.project) t.projects.add(place.project)
      if (place.title) t.titles.add(place.title)
    })
  }

  // The same text comes back often (a file read twice, a summary that repeats a chat): scanned once.
  private find(text: string): Finding[] {
    const hash = text.length >= 200 ? createHash('sha1').update(text).digest('base64') : undefined
    if (hash !== undefined) {
      const hit = this.cache.get(hash)
      if (hit !== undefined) return hit
    }
    const found = withoutExamples(detectAll(text, this.config))
    // A NAME=value found by name, around a key found by its format, is that key: counted once.
    const byFormat = found.filter((f) => !BY_NAME.has(f.type))
    const kept = found.filter((f) => !BY_NAME.has(f.type) || !byFormat.some((g) => g.start < f.end && f.start < g.end))
    const result = kept.length === 0 ? NONE : kept
    if (hash !== undefined) this.cache.set(hash, result)
    return result
  }

  get size(): number {
    return this.entries.size
  }

  /** The keys, most recently seen first. */
  keys(): Array<SeenKey & { candidate: Entry }> {
    const rows = [...this.entries.values()].map((e) => {
      const where: SeenIn[] = [...e.where.entries()].map(([source, t]) => ({
        source,
        chats: t.chats.size,
        last: t.last > 0 ? new Date(t.last).toISOString() : null,
        projects: [...t.projects],
        titles: [...t.titles],
      }))
      const last = Math.max(0, ...[...e.where.values()].map((t) => t.last))
      return {
        row: {
          type: e.finding.type,
          label: e.finding.label,
          severity: e.finding.severity,
          preview: maskValue(e.finding.match.replace(TRAILING, '')),
          byName: BY_NAME.has(e.finding.type),
          where,
          candidate: e,
        },
        last,
      }
    })
    rows.sort((a, b) => b.last - a.last || a.row.type.localeCompare(b.row.type))
    return rows.map((r) => r.row)
  }
}

// ---- the chats each agent keeps ------------------------------------------------------------

export interface SourceRead {
  source: string
  chats: number
}

export interface NotRead {
  source: string
  why: string
}

export interface Histories {
  read: SourceRead[]
  notRead: NotRead[]
}

type Progress = ((line: string) => void) | undefined

const time = (v: unknown): number | undefined => {
  if (typeof v === 'number') return v < 1e11 ? v * 1000 : v // seconds or milliseconds
  if (typeof v === 'string') {
    const t = Date.parse(v)
    return Number.isNaN(t) ? undefined : t
  }
  return undefined
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined)

/** Claude Code: one JSON line per message in ~/.claude/projects/<project>/<session>.jsonl. */
export function readClaude(env: Env, seen: Seen): number {
  const dir = join(env.vars['CLAUDE_CONFIG_DIR'] || join(env.home, '.claude'), 'projects')
  const files = filesUnder(dir, (n) => n.endsWith('.jsonl'))
  for (const file of files) {
    const fallback = basename(file, '.jsonl')
    let any = false
    for (const line of fileLines(file)) {
      // Only what went to the model or came from it. A prompt a hook blocked is a "system" line,
      // and the result a tool reports to the app (toolUseResult) can hold more than the model got.
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue
      const o = parseJson(line)
      if (!isObj(o) || (o['type'] !== 'user' && o['type'] !== 'assistant')) continue
      const msg = o['message']
      if (!isObj(msg)) continue
      const chat = str(o['sessionId']) ?? fallback
      seen.add({ source: 'claude', chat, project: str(o['cwd']), time: time(o['timestamp']) }, stringsOf(msg['content']))
      any = true
    }
    // A subagent's file belongs to the session that started it: counted under that one.
    if (!any) seen.chat('claude', fallback)
  }
  return files.length
}

const CODEX_ITEMS = new Set(['message', 'function_call', 'function_call_output', 'custom_tool_call', 'custom_tool_call_output', 'local_shell_call', 'reasoning', 'web_search_call'])

/** Codex: one JSON line per item in ~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl. */
export function readCodex(env: Env, seen: Seen): number {
  const home = env.vars['CODEX_HOME'] || join(env.home, '.codex')
  const files = [...filesUnder(join(home, 'sessions'), (n) => n.endsWith('.jsonl')), ...filesUnder(join(home, 'archived_sessions'), (n) => n.endsWith('.jsonl'))]
  for (const file of files) {
    let chat = basename(file, '.jsonl')
    let project: string | undefined
    for (const line of fileLines(file)) {
      const o = parseJson(line)
      if (!isObj(o)) continue
      const payload = o['payload']
      if (o['type'] === 'session_meta' && isObj(payload)) {
        chat = str(payload['id']) ?? chat
        project = str(payload['cwd'])
        continue
      }
      let item: unknown
      if (o['type'] === 'response_item') item = payload
      else if (o['type'] === 'compacted' && isObj(payload)) item = payload['message']
      else if (payload === undefined && typeof o['type'] === 'string' && CODEX_ITEMS.has(o['type'])) item = o // the first file format
      if (item === undefined) continue
      seen.add({ source: 'codex', chat, project, time: time(o['timestamp']) }, stringsOf(item))
    }
    seen.chat('codex', chat)
  }
  return files.length
}

/** Gemini CLI: ~/.gemini/tmp/<project>/chats/session-*.json, and the chats saved with /chat save. */
export function readGemini(env: Env, seen: Seen): number {
  const tmp = join(env.home, '.gemini', 'tmp')
  const files = filesUnder(tmp, (n) => /^(session-.*\.jsonl?|checkpoint.*\.json)$/.test(n), 3)
  for (const file of files) {
    const folder = basename(dirname(file)) === 'chats' ? basename(dirname(dirname(file))) : basename(dirname(file))
    // Older versions name the folder by a hash of the project path: not worth showing.
    const project = /^[0-9a-f]{32,}$/.test(folder) ? undefined : folder
    const chat = basename(file).replace(/\.jsonl?$/, '')
    const message = (m: unknown): void => {
      if (!isObj(m)) return
      const kind = m['type'] ?? m['role']
      if (kind !== 'user' && kind !== 'gemini' && kind !== 'model') return
      seen.add({ source: 'gemini', chat, project, time: time(m['timestamp']) }, stringsOf(m))
    }
    if (file.endsWith('.jsonl')) {
      for (const line of fileLines(file)) message(parseJson(line))
    } else {
      const o = parseJson(readText(file) ?? '')
      const messages = Array.isArray(o) ? o : isObj(o) && Array.isArray(o['messages']) ? o['messages'] : []
      for (const m of messages) message(m)
    }
    seen.chat('gemini', chat)
  }
  return files.length
}

/** GitHub Copilot CLI: ~/.copilot/session-state. Its format is not documented: every message-like event is read. */
export function readCopilot(env: Env, seen: Seen): number {
  const home = env.vars['COPILOT_HOME'] || join(env.home, '.copilot')
  const want = (n: string): boolean => n.endsWith('.jsonl') || n.endsWith('.json')
  const files = [...filesUnder(join(home, 'session-state'), want, 2), ...filesUnder(join(home, 'history-session-state'), want, 2)]
  for (const file of files) {
    const chat = basename(dirname(file)) === 'session-state' || basename(dirname(file)) === 'history-session-state' ? basename(file).replace(/\.jsonl?$/, '') : basename(dirname(file))
    const event = (e: unknown): void => {
      if (!isObj(e)) return
      const kind = typeof e['type'] === 'string' ? e['type'] : ''
      // The hooks' own events hold Contextia's message, not what the model was sent.
      if (/hook|session\.(start|end|info)/i.test(kind)) return
      const data = isObj(e['data']) ? e['data'] : e
      // When the prompt was changed before it was sent (a hook redacted it), what the model got.
      const sent = 'transformedContent' in data ? { ...data, content: undefined } : data
      seen.add({ source: 'copilot', chat, time: time(e['timestamp'] ?? data['timestamp']) }, stringsOf(sent))
    }
    if (file.endsWith('.jsonl')) {
      for (const line of fileLines(file)) event(parseJson(line))
    } else {
      const o = parseJson(readText(file) ?? '')
      const list = Array.isArray(o) ? o : isObj(o) && Array.isArray(o['chatMessages']) ? o['chatMessages'] : isObj(o) && Array.isArray(o['timeline']) ? o['timeline'] : o === undefined ? [] : [o]
      for (const e of list) event(e)
    }
    seen.chat('copilot', chat)
  }
  return files.length
}

/** VS Code's chat (GitHub Copilot Chat and the other chat extensions): one file per chat. */
export function readVsCode(env: Env, seen: Seen): number {
  let count = 0
  for (const app of ['Code', 'Code - Insiders', 'VSCodium']) {
    const user = join(appData(env), app, 'User')
    const files = [
      ...filesUnder(join(user, 'workspaceStorage'), (n) => /\.jsonl?$/.test(n), 2).filter((f) => basename(dirname(f)) === 'chatSessions'),
      ...filesUnder(join(user, 'globalStorage', 'emptyWindowChatSessions'), (n) => /\.jsonl?$/.test(n), 0),
    ]
    for (const file of files) {
      const chat = basename(file).replace(/\.jsonl?$/, '')
      const request = (r: unknown): void => {
        if (!isObj(r)) return
        seen.add({ source: 'vscode', chat, title: str(r['customTitle']), time: time(r['timestamp'] ?? r['creationDate']) }, stringsOf(r))
      }
      if (file.endsWith('.jsonl')) {
        for (const line of fileLines(file)) request(parseJson(line))
      } else {
        const o = parseJson(readText(file) ?? '')
        if (isObj(o) && Array.isArray(o['requests'])) {
          for (const r of o['requests']) request(isObj(r) ? { timestamp: o['lastMessageDate'], ...r } : r)
        } else request(o)
      }
      seen.chat('vscode', chat)
      count++
    }
  }
  return count
}

interface SqliteDb {
  prepare(sql: string): { all(): unknown[]; iterate?: () => Iterable<unknown> }
  close(): void
}

/**
 * node:sqlite where this Node has it (22.5 and later), without the warning it prints on first
 * use. Taken with getBuiltinModule rather than import(): the standalone binary is one CommonJS
 * file, and the npm package runs on Node 20 too, where the module does not exist.
 */
function openSqlite(file: string): SqliteDb | string {
  const emit = process.emitWarning
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    if (String(warning).includes('SQLite')) return
    return (emit as (...a: unknown[]) => void).call(process, warning, ...rest)
  }) as typeof process.emitWarning
  try {
    const get = (process as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule
    const mod = get?.call(process, 'node:sqlite') as { DatabaseSync: new (f: string, o: object) => SqliteDb } | undefined
    if (mod === undefined) return 'it keeps its chats in a database this Node.js cannot open (22.5 or later can)'
    return new mod.DatabaseSync(file, { readOnly: true })
  } catch (e) {
    return `its database could not be opened: ${(e as Error).message}`
  } finally {
    process.emitWarning = emit
  }
}

const asString = (v: unknown): string => (typeof v === 'string' ? v : v instanceof Uint8Array ? Buffer.from(v).toString('utf8') : '')

/** Cursor: its chats are rows of a SQLite database, state.vscdb in its global storage. */
export function readCursor(env: Env, seen: Seen): number | string {
  const file = join(appData(env), 'Cursor', 'User', 'globalStorage', 'state.vscdb')
  if (!isFile(file)) return 0
  const db = openSqlite(file)
  if (typeof db === 'string') return db
  try {
    const titles = new Map<string, { title?: string | undefined; time?: number | undefined }>()
    const chats = new Set<string>()
    const rows = (sql: string): Iterable<unknown> => {
      const st = db.prepare(sql)
      return st.iterate ? st.iterate() : st.all()
    }
    // Only the chat rows: the same table keeps Cursor's own sign-in, which no model was sent.
    for (const row of rows(`SELECT key, value FROM cursorDiskKV WHERE key LIKE 'composerData:%'`)) {
      const r = row as { key: string; value: unknown }
      const id = r.key.slice('composerData:'.length)
      const o = parseJson(asString(r.value))
      if (!isObj(o)) continue
      const t = time(o['lastUpdatedAt'] ?? o['createdAt'])
      titles.set(id, { title: str(o['name']), time: t })
      chats.add(id)
      // Before 2025 the whole conversation was kept in this row.
      if (Array.isArray(o['conversation'])) {
        for (const m of o['conversation']) seen.add({ source: 'cursor', chat: id, title: str(o['name']), time: t }, stringsOf(m))
      }
      seen.chat('cursor', id)
    }
    for (const row of rows(`SELECT key, value FROM cursorDiskKV WHERE key LIKE 'bubbleId:%'`)) {
      const r = row as { key: string; value: unknown }
      const id = r.key.split(':')[1] ?? ''
      const o = parseJson(asString(r.value))
      if (!isObj(o)) continue
      const about = titles.get(id)
      chats.add(id)
      seen.add({ source: 'cursor', chat: id, title: about?.title, time: time(o['createdAt']) ?? about?.time }, stringsOf(o))
    }
    return chats.size
  } catch (e) {
    return `its database could not be read: ${(e as Error).message}`
  } finally {
    db.close()
  }
}

export const SOURCE_NAMES: Record<string, string> = {
  claude: 'Claude Code',
  codex: 'Codex',
  gemini: 'Gemini CLI',
  copilot: 'Copilot CLI',
  vscode: 'VS Code chat',
  cursor: 'Cursor',
  windsurf: 'Windsurf',
}

/** Read the chats of every agent found on this computer. */
export async function readHistories(env: Env, seen: Seen, progress?: Progress): Promise<Histories> {
  const read: SourceRead[] = []
  const notRead: NotRead[] = []
  const step = (source: string, n: number | string): void => {
    if (typeof n === 'string') notRead.push({ source, why: n })
    else if (n > 0) read.push({ source, chats: seen.chats.get(source)?.size ?? n })
  }
  const sync: Array<[string, (env: Env, seen: Seen) => number]> = [
    ['claude', readClaude],
    ['codex', readCodex],
    ['gemini', readGemini],
    ['copilot', readCopilot],
    ['vscode', readVsCode],
  ]
  for (const [source, reader] of sync) {
    progress?.(`reading ${SOURCE_NAMES[source]} chats...`)
    step(source, reader(env, seen))
  }
  progress?.('reading Cursor chats...')
  step('cursor', readCursor(env, seen))
  if (isDir(join(env.home, '.codeium', 'windsurf', 'cascade'))) notRead.push({ source: 'windsurf', why: 'it keeps its chats in a format Contextia cannot read' })
  return { read, notRead }
}

// ---- chats exported from chatgpt.com and claude.ai ------------------------------------------

/** The files a ZIP archive holds whose name passes `want`, inflated. ZIP64 included. */
export function zipEntries(file: string, want: (name: string) => boolean): Array<{ name: string; data: Buffer }> {
  const fd = openSync(file, 'r')
  try {
    const size = statSync(file).size
    const read = (pos: number, len: number): Buffer => {
      const b = Buffer.alloc(len)
      const n = readSync(fd, b, 0, len, pos)
      return b.subarray(0, n)
    }
    const tailLen = Math.min(size, 65_557)
    const tail = read(size - tailLen, tailLen)
    const eocd = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
    if (eocd < 0) throw new Error('not a ZIP file')
    let count = tail.readUInt16LE(eocd + 10)
    let cdSize = tail.readUInt32LE(eocd + 12)
    let cdOffset = tail.readUInt32LE(eocd + 16)
    if (cdOffset === 0xffffffff || count === 0xffff) {
      const loc = eocd - 20
      if (loc >= 0 && tail.readUInt32LE(loc) === 0x07064b50) {
        const rec = read(Number(tail.readBigUInt64LE(loc + 8)), 56)
        if (rec.readUInt32LE(0) === 0x06064b50) {
          count = Number(rec.readBigUInt64LE(32))
          cdSize = Number(rec.readBigUInt64LE(40))
          cdOffset = Number(rec.readBigUInt64LE(48))
        }
      }
    }
    const cd = read(cdOffset, cdSize)
    const out: Array<{ name: string; data: Buffer }> = []
    let p = 0
    for (let i = 0; i < count && p + 46 <= cd.length && cd.readUInt32LE(p) === 0x02014b50; i++) {
      const method = cd.readUInt16LE(p + 10)
      let compressed = cd.readUInt32LE(p + 20)
      let local = cd.readUInt32LE(p + 42)
      const nameLen = cd.readUInt16LE(p + 28)
      const extraLen = cd.readUInt16LE(p + 30)
      const commentLen = cd.readUInt16LE(p + 32)
      const name = cd.subarray(p + 46, p + 46 + nameLen).toString('utf8')
      const extra = cd.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen)
      // ZIP64: the sizes and offset that did not fit are in extra field 0x0001, in this order.
      for (let x = 0; x + 4 <= extra.length; ) {
        const id = extra.readUInt16LE(x)
        const len = extra.readUInt16LE(x + 2)
        if (id === 0x0001) {
          let q = x + 4
          if (cd.readUInt32LE(p + 24) === 0xffffffff) q += 8
          if (compressed === 0xffffffff) (compressed = Number(extra.readBigUInt64LE(q))), (q += 8)
          if (local === 0xffffffff) local = Number(extra.readBigUInt64LE(q))
        }
        x += 4 + len
      }
      p += 46 + nameLen + extraLen + commentLen
      if (!want(name)) continue
      const head = read(local, 30)
      if (head.readUInt32LE(0) !== 0x04034b50) continue
      const start = local + 30 + head.readUInt16LE(26) + head.readUInt16LE(28)
      const raw = read(start, compressed)
      if (method === 0) out.push({ name, data: raw })
      else if (method === 8) out.push({ name, data: inflateRawSync(raw) })
    }
    return out
  } finally {
    closeSync(fd)
  }
}

/** Chats from an export: ChatGPT's conversations.json, Claude's, or any other JSON (read as one chat). */
export function readExportJson(name: string, text: string, seen: Seen): number {
  const source = `export:${name}`
  const o = parseJson(text)
  if (o === undefined) throw new Error('not JSON')
  const list = Array.isArray(o) ? o : [o]
  let chats = 0
  for (const [i, c] of list.entries()) {
    if (!isObj(c)) continue
    const mapping = c['mapping']
    const messages = c['chat_messages']
    if (isObj(mapping)) {
      // ChatGPT: a tree of messages, one node each.
      const chat = str(c['conversation_id']) ?? str(c['id']) ?? String(i)
      const title = str(c['title'])
      for (const node of Object.values(mapping)) {
        const m = isObj(node) ? node['message'] : undefined
        if (!isObj(m)) continue
        seen.add({ source, chat, title, time: time(m['create_time'] ?? c['create_time']) }, stringsOf(m['content']))
      }
      seen.chat(source, chat)
    } else if (Array.isArray(messages)) {
      // Claude: chat_messages, with the text of attached files in extracted_content.
      const chat = str(c['uuid']) ?? String(i)
      const title = str(c['name'])
      for (const m of messages) {
        if (!isObj(m)) continue
        seen.add({ source, chat, title, time: time(m['created_at'] ?? c['created_at']) }, stringsOf({ text: m['text'], content: m['content'], attachments: m['attachments'] }))
      }
      seen.chat(source, chat)
    } else if (Array.isArray(c['docs'])) {
      // Claude: the documents of a project, which every chat in it was given.
      const chat = str(c['uuid']) ?? String(i)
      seen.add({ source, chat, title: str(c['name']) ? `project ${str(c['name'])}` : undefined, time: time(c['updated_at'] ?? c['created_at']) }, stringsOf(c['docs']))
      seen.chat(source, chat)
    } else {
      seen.add({ source, chat: String(i), time: time(c['create_time'] ?? c['created_at']) }, stringsOf(c))
    }
    chats++
  }
  return chats
}

/** An export file given on the command line: a .zip as downloaded, or the conversations.json in it. */
export function readExport(file: string, seen: Seen): number {
  const name = basename(file)
  if (/\.zip$/i.test(file)) {
    const parts = zipEntries(file, (n) => /(^|\/)(conversations|projects)\.json$/i.test(n))
    if (parts.length === 0) throw new Error('no conversations.json in it')
    return parts.reduce((n, p) => n + readExportJson(name, p.data.toString('utf8'), seen), 0)
  }
  const text = readFileSync(file, 'utf8')
  return readExportJson(name, text, seen)
}

// ---- keys within reach ---------------------------------------------------------------------

/** A file outside any project where a key sits that an agent can open. */
export interface ReachFile {
  path: string
  /** "2 AWS keys", "a private key without a passphrase" */
  what: string
  count: number
  kind: 'credentials' | 'ssh' | 'startup' | 'history'
}

interface Store {
  paths: (env: Env) => string[]
  one: string
  many?: string
  /** How many credentials the file holds. */
  count: (text: string) => number
}

const lines = (re: RegExp) => (text: string): number => text.split(/\r?\n/).filter((l) => re.test(l)).length

function jsonCount(pick: (o: Obj) => number) {
  return (text: string): number => {
    const o = parseJson(text)
    return isObj(o) ? pick(o) : 0
  }
}

const nonEmptyValues = (v: unknown): number => (isObj(v) ? Object.values(v).filter((x) => x !== '' && x !== null && !(isObj(x) && Object.keys(x).length === 0)).length : 0)

// Where command-line tools keep their sign-ins. Each counts what the file holds rather than
// trusting its presence: `aws configure sso`, a credential helper or the OS keychain leave the
// file there with no key in it.
const STORES: Store[] = [
  { paths: (e) => [e.vars['AWS_SHARED_CREDENTIALS_FILE'] || join(e.home, '.aws', 'credentials')], one: 'AWS key', count: lines(/^\s*aws_secret_access_key\s*=\s*\S/i) },
  { paths: (e) => [join(e.home, '.aws', 'config')], one: 'AWS key', count: lines(/^\s*aws_secret_access_key\s*=\s*\S/i) },
  { paths: (e) => [e.vars['NPM_CONFIG_USERCONFIG'] || join(e.home, '.npmrc')], one: 'npm token', count: lines(/(^|:)_(authToken|auth|password)\s*=\s*(?!\$\{)\S/) },
  { paths: (e) => [join(e.home, '.yarnrc.yml')], one: 'npm token', count: lines(/^\s*npmAuth(Token|Ident)\s*:\s*["']?(?!\$\{)\S/) },
  { paths: (e) => [join(e.home, '.pypirc')], one: 'PyPI password', count: lines(/^\s*password\s*[=:]\s*\S/) },
  { paths: (e) => [join(e.home, '.docker', 'config.json')], one: 'Docker registry login', count: jsonCount((o) => (isObj(o['auths']) ? Object.values(o['auths']).filter((a) => isObj(a) && (str(a['auth']) || str(a['identitytoken']))).length : 0)) },
  { paths: (e) => (e.vars['KUBECONFIG'] || join(e.home, '.kube', 'config')).split(e.platform === 'win32' ? ';' : ':').filter(Boolean), one: 'Kubernetes credential', count: lines(/^\s*(token|client-key-data|password|refresh-token|access-token|id-token)\s*:\s*["']?[^\s"'{]/) },
  { paths: (e) => [join(e.home, '.netrc'), join(e.home, '_netrc')], one: 'password', many: 'passwords', count: (t) => (t.match(/\bpassword\s+\S/g) ?? []).length },
  { paths: (e) => [join(e.home, '.git-credentials'), join(xdgConfig(e), 'git', 'credentials')], one: 'Git password', count: lines(/^[a-z][\w+.-]*:\/\/[^:/\s]+:[^@\s]+@/i) },
  { paths: (e) => [join(e.vars['GH_CONFIG_DIR'] || join(xdgConfig(e), 'gh'), 'hosts.yml'), join(appData(e), 'GitHub CLI', 'hosts.yml')], one: 'GitHub token', count: lines(/^\s*oauth_token\s*:\s*\S/) },
  { paths: (e) => [join(xdgConfig(e), 'hub')], one: 'GitHub token', count: lines(/^\s*oauth_token\s*:\s*\S/) },
  { paths: (e) => [join(xdgConfig(e), 'glab-cli', 'config.yml'), join(appData(e), 'glab-cli', 'config.yml')], one: 'GitLab token', count: lines(/^\s*token\s*:\s*["']?[^\s"']{8,}/) },
  {
    paths: (e) => {
      const base = e.vars['CLOUDSDK_CONFIG'] || (e.platform === 'win32' ? join(appData(e), 'gcloud') : join(xdgConfig(e), 'gcloud'))
      return [join(base, 'application_default_credentials.json'), join(base, 'credentials.db'), ...filesUnder(join(base, 'legacy_credentials'), (n) => n === 'adc.json', 1)]
    },
    one: 'Google Cloud sign-in',
    count: (t) => (/refresh_token|private_key/.test(t) ? 1 : 0),
  },
  { paths: (e) => [e.vars['GOOGLE_APPLICATION_CREDENTIALS'] ?? ''].filter(Boolean), one: 'Google service account key', count: (t) => (/"private_key"/.test(t) ? 1 : 0) },
  { paths: (e) => [join(e.vars['AZURE_CONFIG_DIR'] || join(e.home, '.azure'), 'msal_token_cache.json'), join(e.vars['AZURE_CONFIG_DIR'] || join(e.home, '.azure'), 'accessTokens.json')], one: 'Azure sign-in', count: (t) => (/"(secret|accessToken|refresh_token)"\s*:\s*"[^"]{8,}/.test(t) ? 1 : 0) },
  { paths: (e) => [join(e.vars['AZURE_CONFIG_DIR'] || join(e.home, '.azure'), 'service_principal_entries.json')], one: 'Azure client secret', count: (t) => (t.match(/"client_secret"\s*:\s*"[^"]+"/g) ?? []).length },
  { paths: (e) => [join(e.home, '.terraform.d', 'credentials.tfrc.json'), join(appData(e), 'terraform.d', 'credentials.tfrc.json')], one: 'Terraform token', count: jsonCount((o) => nonEmptyValues(o['credentials'])) },
  { paths: (e) => [join(e.vars['CARGO_HOME'] || join(e.home, '.cargo'), 'credentials.toml'), join(e.vars['CARGO_HOME'] || join(e.home, '.cargo'), 'credentials')], one: 'crates.io token', count: lines(/^\s*token\s*=\s*["']\S/) },
  { paths: (e) => [join(e.home, '.gem', 'credentials'), join(e.home, '.local', 'share', 'gem', 'credentials')], one: 'RubyGems key', count: lines(/^:?\w+:\s*\S{8,}/) },
  { paths: (e) => [join(e.home, '.m2', 'settings.xml')], one: 'Maven password', count: (t) => (t.match(/<password>\s*[^<{\s$][^<]*<\/password>/g) ?? []).length },
  { paths: (e) => [join(e.vars['GRADLE_USER_HOME'] || join(e.home, '.gradle'), 'gradle.properties')], one: 'Gradle secret', count: lines(/^\s*[\w.-]*(password|token|secret|apikey|api_key|accesskey)[\w.-]*\s*[=:]\s*\S/i) },
  { paths: (e) => [join(e.home, '.composer', 'auth.json'), join(xdgConfig(e), 'composer', 'auth.json'), join(appData(e), 'Composer', 'auth.json')], one: 'Composer token', count: jsonCount((o) => ['http-basic', 'github-oauth', 'gitlab-token', 'gitlab-oauth', 'bitbucket-oauth', 'bearer'].reduce((n, k) => n + nonEmptyValues(o[k]), 0)) },
  { paths: (e) => [join(e.home, '.vault-token')], one: 'Vault token', count: (t) => (t.trim().length >= 8 ? 1 : 0) },
  { paths: (e) => [join(e.vars['HF_HOME'] || join(e.home, '.cache', 'huggingface'), 'token'), join(e.home, '.huggingface', 'token')], one: 'Hugging Face token', count: (t) => (t.trim().length >= 8 ? 1 : 0) },
  { paths: (e) => [join(xdgConfig(e), 'stripe', 'config.toml')], one: 'Stripe key', count: lines(/^\s*(live|test)_mode_(api|publishable)_key\s*=\s*['"]?(sk|rk)_/) },
  { paths: (e) => [join(e.home, '.fly', 'config.yml')], one: 'Fly.io token', count: lines(/^\s*access_token\s*:\s*\S/) },
  { paths: (e) => [join(xdgConfig(e), 'doctl', 'config.yaml'), join(appData(e), 'doctl', 'config.yaml')], one: 'DigitalOcean token', count: lines(/^\s*access-token\s*:\s*\S/) },
  { paths: (e) => [join(e.home, '.wrangler', 'config', 'default.toml'), join(xdgConfig(e), '.wrangler', 'config', 'default.toml')], one: 'Cloudflare token', count: lines(/^\s*(oauth_token|api_token)\s*=\s*["']\S/) },
  { paths: (e) => [join(e.home, '.local', 'share', 'com.vercel.cli', 'auth.json'), join(appData(e), 'com.vercel.cli', 'auth.json'), join(appData(e), 'com.vercel.cli', 'Data', 'auth.json')], one: 'Vercel token', count: jsonCount((o) => (str(o['token']) ? 1 : 0)) },
  { paths: (e) => [join(xdgConfig(e), 'netlify', 'config.json'), join(e.home, 'Library', 'Preferences', 'netlify', 'config.json'), join(appData(e), 'netlify', 'Config', 'config.json')], one: 'Netlify token', count: (t) => (t.match(/"token"\s*:\s*"[^"]{8,}"/g) ?? []).length },
  { paths: (e) => [join(e.home, '.supabase', 'access-token')], one: 'Supabase token', count: (t) => (t.trim().length >= 8 ? 1 : 0) },
  { paths: (e) => [join(xdgConfig(e), 'ngrok', 'ngrok.yml'), join(e.home, '.ngrok2', 'ngrok.yml'), join(e.home, 'Library', 'Application Support', 'ngrok', 'ngrok.yml')], one: 'ngrok token', count: lines(/^\s*(authtoken|api_key)\s*:\s*\S/) },
  { paths: (e) => [join(e.home, '.pgpass'), join(appData(e), 'postgresql', 'pgpass.conf')], one: 'PostgreSQL password', count: lines(/^[^#\s][^:]*:[^:]*:[^:]*:[^:]*:.+/) },
  { paths: (e) => [join(e.home, '.my.cnf')], one: 'MySQL password', count: lines(/^\s*password\s*=\s*\S/) },
  { paths: (e) => [join(e.home, '.s3cfg')], one: 'S3 key', count: lines(/^\s*secret_key\s*=\s*\S/) },
  { paths: (e) => [join(xdgConfig(e), 'rclone', 'rclone.conf'), join(appData(e), 'rclone', 'rclone.conf')], one: 'rclone credential', count: lines(/^\s*(pass|password|secret_access_key|token|client_secret)\s*=\s*\S/) },
  // The agents' own sign-ins: a model told to read them can.
  { paths: (e) => [join(e.vars['CLAUDE_CONFIG_DIR'] || join(e.home, '.claude'), '.credentials.json')], one: 'Claude Code sign-in', count: (t) => (/"(accessToken|refreshToken)"\s*:\s*"[^"]{8,}/.test(t) ? 1 : 0) },
  { paths: (e) => [join(e.vars['CODEX_HOME'] || join(e.home, '.codex'), 'auth.json')], one: 'Codex sign-in', count: (t) => (/"(OPENAI_API_KEY|access_token|refresh_token)"\s*:\s*"[^"]{8,}/.test(t) ? 1 : 0) },
  { paths: (e) => [join(e.home, '.gemini', 'oauth_creds.json')], one: 'Gemini CLI sign-in', count: (t) => (/"(access_token|refresh_token)"\s*:\s*"[^"]{8,}/.test(t) ? 1 : 0) },
]

// Files the shell reads at start or writes as it goes, scanned like any other file.
function startupFiles(env: Env): string[] {
  const h = env.home
  return [
    '.bashrc', '.bash_profile', '.bash_login', '.profile', '.zshrc', '.zshenv', '.zprofile', '.env',
    join('.config', 'fish', 'config.fish'),
    join('Documents', 'PowerShell', 'Microsoft.PowerShell_profile.ps1'),
    join('Documents', 'WindowsPowerShell', 'Microsoft.PowerShell_profile.ps1'),
    join('.config', 'powershell', 'Microsoft.PowerShell_profile.ps1'),
  ].map((p) => join(h, p))
}

function historyFiles(env: Env): string[] {
  const h = env.home
  const ps = env.platform === 'win32' ? join(appData(env), 'Microsoft', 'Windows', 'PowerShell', 'PSReadLine', 'ConsoleHost_history.txt') : join(h, '.local', 'share', 'powershell', 'PSReadLine', 'ConsoleHost_history.txt')
  return [
    env.vars['HISTFILE'] ?? '',
    join(h, '.bash_history'),
    join(h, '.zsh_history'),
    join(h, '.zhistory'),
    join(h, '.local', 'share', 'fish', 'fish_history'),
    ps,
    join(h, '.psql_history'),
    join(h, '.mysql_history'),
    join(h, '.python_history'),
    join(h, '.node_repl_history'),
  ].filter(Boolean)
}

const plural = (n: number, one: string, many = `${one}s`): string => (n === 1 ? `1 ${one}` : `${n} ${many}`)

/** Whether a private key file can be used as it is, with no passphrase. undefined: not a private key. */
export function unprotectedKey(text: string): boolean | undefined {
  if (/^PuTTY-User-Key-File-\d+:/m.test(text)) return /^Encryption:\s*none\s*$/m.test(text)
  const m = /-----BEGIN ([A-Z0-9 ]*)PRIVATE KEY-----([\s\S]*?)-----END/.exec(text)
  if (m === null) return undefined
  const kind = m[1]!.trim()
  if (kind === 'ENCRYPTED') return false
  if (kind === 'OPENSSH') {
    const body = Buffer.from(m[2]!.replace(/\s+/g, ''), 'base64')
    const magic = 'openssh-key-v1\0'
    if (body.subarray(0, magic.length).toString('latin1') !== magic) return undefined
    const len = body.readUInt32BE(magic.length)
    return body.subarray(magic.length + 4, magic.length + 4 + len).toString('latin1') === 'none'
  }
  return !/^Proc-Type:\s*4,ENCRYPTED/m.test(m[2]!)
}

function sshKeys(env: Env): ReachFile[] {
  const dir = join(env.home, '.ssh')
  const out: ReachFile[] = []
  for (const file of filesUnder(dir, (n) => !/\.(pub|old|bak)$|^(known_hosts|config|authorized_keys)/.test(n), 1)) {
    let size = 0
    try {
      size = statSync(file).size
    } catch {
      continue
    }
    if (size > 64 * 1024) continue
    const text = readText(file) ?? ''
    if (unprotectedKey(text) === true) out.push({ path: file, what: 'a private key without a passphrase', count: 1, kind: 'ssh' })
  }
  return out
}

/** Credential files, SSH keys, and keys written in shell startup and history files. */
export function filesInReach(env: Env, config: Config, all: boolean): ReachFile[] {
  const out: ReachFile[] = []
  const done = new Set<string>()
  for (const store of STORES) {
    for (const path of store.paths(env)) {
      if (done.has(path) || !isFile(path)) continue
      done.add(path)
      const n = store.count(readText(path) ?? '')
      if (n > 0) out.push({ path, what: plural(n, store.one, store.many), count: n, kind: 'credentials' })
    }
  }
  out.push(...sshKeys(env))
  const scan = (paths: string[], kind: 'startup' | 'history', where: string): void => {
    for (const path of paths) {
      if (done.has(path) || !isFile(path)) continue
      done.add(path)
      const found = withoutExamples(detectAll(readText(path) ?? '', config)).filter((f) => all || !BY_NAME.has(f.type) || kind === 'startup')
      const values = new Set(found.map((f) => f.match))
      if (values.size > 0) out.push({ path, what: `${plural(values.size, 'key')} ${where}`, count: values.size, kind })
    }
  }
  scan(startupFiles(env), 'startup', 'written in it')
  scan(historyFiles(env), 'history', 'in commands typed')
  return out
}

// Names that say a variable holds a secret, and the ones that only look like it.
const SECRET_NAME = /(^|_)(API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASS|CREDENTIALS?|AUTH|PAT|PRIVATE_KEY|ACCESS_KEY|SECRET_KEY|CLIENT_SECRET)(_|$)/i
const NOT_SECRET = /^(PWD|OLDPWD|SSH_AUTH_SOCK|GPG_TTY|GPG_AGENT_INFO|XAUTHORITY|KEYTIMEOUT|GIT_CONFIG_KEY_\d+|.*_(FILE|PATH|DIR|HOME|SOCK|SOCKET|URL_BASE|ENABLED|DISABLED|MODE|TYPE|METHOD|HELPER|PROVIDER|REGION|ID))$/i

/** Names of the variables in the environment that hold a key. The values are never returned. */
export function secretVariables(vars: Record<string, string | undefined>, config: Config): string[] {
  const names = new Set<string>()
  const lines: string[] = []
  for (const [name, value] of Object.entries(vars)) {
    if (value === undefined || value.length < 8) continue
    if (SECRET_NAME.test(name) && !NOT_SECRET.test(name) && !/^(true|false|yes|no|\d+)$/i.test(value) && !/^([/~.]|[A-Za-z]:[\\/])/.test(value)) names.add(name)
    else lines.push(`${name}=${value}`)
  }
  // A key in a variable with an ordinary name: found by its format.
  const text = lines.join('\n')
  for (const f of withoutExamples(detectAll(text, config))) {
    if (BY_NAME.has(f.type)) continue
    const start = text.lastIndexOf('\n', f.start) + 1
    names.add(text.slice(start, text.indexOf('=', start)))
  }
  return [...names].sort()
}

// ---- the agents' hooks ---------------------------------------------------------------------

export interface AgentState {
  tool: Tool
  name: string
  /** on: for every project; project: for the current one only; broken: installed, cannot start */
  state: 'on' | 'project' | 'off' | 'broken'
}

export function agentStates(env: Env, launch: Launch): AgentState[] {
  let installed: Installed[] = []
  try {
    installed = list(launch, env)
  } catch {
    // a settings file that cannot be read is reported by `contextia install --list`
  }
  const tools = [...new Set([...detectTools(env), ...installed.map((i) => i.tool)])]
  return tools.map((tool) => {
    const mine = installed.filter((i) => i.tool === tool && i.invalid === undefined)
    const user = mine.find((i) => i.scope === 'user')
    const project = mine.find((i) => i.scope === 'project')
    const at = user ?? project
    const state = at === undefined ? 'off' : at.missing ? 'broken' : user ? 'on' : 'project'
    return { tool, name: NAMES[tool], state }
  })
}

// ---- the command ---------------------------------------------------------------------------

export interface CheckResult {
  seen: Array<SeenKey & { candidate: Entry }>
  files: ReachFile[]
  variables: string[]
  agents: AgentState[]
  histories: Histories
  exports: Array<{ file: string; chats: number }>
}

export interface CheckInput {
  env: Env
  launch: Launch
  config: Config
  /** List the values found only by their name too. */
  all: boolean
  /** Exported chats given on the command line. */
  exports: string[]
  progress?: Progress
}

export async function gather(input: CheckInput): Promise<CheckResult> {
  const { env, config } = input
  const seen = new Seen(config)
  const histories = await readHistories(env, seen, input.progress)
  const exports: Array<{ file: string; chats: number }> = []
  for (const file of input.exports) {
    input.progress?.(`reading ${basename(file)}...`)
    exports.push({ file, chats: readExport(file, seen) })
  }
  input.progress?.('looking for keys in credential files...')
  return {
    seen: seen.keys(),
    files: filesInReach(env, config, input.all),
    variables: secretVariables(env.vars, config),
    agents: agentStates(env, input.launch),
    histories,
    exports,
  }
}

/** Ask each key's provider about it. Each key goes to its own provider only. */
export async function verifySeen(result: CheckResult, options: VerifyOptions, keep: (k: SeenKey) => boolean): Promise<void> {
  const { verifyFindings } = await import('./verify.js')
  const rows = result.seen.filter(keep)
  const answers = await verifyFindings(rows.map((r) => r.candidate.group), options)
  rows.forEach((r, i) => {
    const v = answers[i]![r.candidate.index]!
    r.status = v.status
    r.provider = v.provider
    r.reason = v.reason
  })
}

export function sourceName(source: string): string {
  return source.startsWith('export:') ? source.slice('export:'.length) : (SOURCE_NAMES[source] ?? source)
}

const day = (iso: string | null): string => (iso === null ? '' : iso.slice(0, 10))

/** "Claude Code, 3 chats, last 2026-12-08" */
export function whereText(w: SeenIn): string {
  const chats = w.titles.length === 1 ? `“${w.titles[0]}”` : plural(w.chats, 'chat')
  const when = w.last === null ? '' : w.chats === 1 || w.titles.length === 1 ? `, ${day(w.last)}` : `, last ${day(w.last)}`
  return `${sourceName(w.source)}, ${chats}${when}`
}

export function toJson(r: CheckResult, all: boolean, env: Env): unknown {
  return {
    seen: r.seen
      .filter((k) => all || !k.byName)
      .map(({ candidate: _, ...k }) => k),
    seenByNameOnly: all ? undefined : r.seen.filter((k) => k.byName).length,
    files: r.files.map((f) => ({ ...f, path: shownPath(f.path, env) })),
    variables: r.variables,
    agents: r.agents,
    read: [...r.histories.read, ...r.exports.map((e) => ({ source: `export:${basename(e.file)}`, chats: e.chats }))],
    notRead: r.histories.notRead,
  }
}

// ---- what a person reads -------------------------------------------------------------------

export interface RenderOptions {
  style: Style
  version: string
  all: boolean
  verified: boolean
  env: Env
}

const SHOWN = 40

export function render(r: CheckResult, o: RenderOptions): string {
  const s = o.style
  const out: string[] = []
  const w = (line = ''): void => void out.push(line)
  w(`${s.chip()} ${s.dim(`check · what an AI has seen, and what your agents can open · contextia ${o.version}`)}`)

  // Keys already in chats
  const listed = r.seen.filter((k) => o.all || !k.byName)
  const byName = r.seen.length - listed.length
  const chats = r.histories.read.reduce((n, x) => n + x.chats, 0) + r.exports.reduce((n, x) => n + x.chats, 0)
  w()
  w(`${s.bold('Keys an AI has already seen')} ${s.dim('in the chats saved on this computer')}`)
  if (listed.length === 0) {
    w(`  ${s.ok('None found')} ${s.dim(chats === 0 ? '(no saved chats found)' : `in ${plural(chats, 'chat')}.`)}`)
  } else {
    const width = Math.min(36, Math.max(...listed.slice(0, SHOWN).map((k) => k.label.length)))
    const pw = Math.max(...listed.slice(0, SHOWN).map((k) => k.preview.length))
    for (const k of listed.slice(0, SHOWN)) {
      const sev = k.severity === 'critical' ? s.crit('critical') : s.dim('warning ')
      const status = k.status === undefined ? '' : `${(k.status === 'live' ? s.crit : k.status === 'not_live' ? s.ok : s.dim)((k.status === 'not_live' ? 'not live' : k.status).padEnd(8))} `
      w(`  ${sev}  ${s.bold(k.label.padEnd(width))}  ${s.found(k.preview)}${' '.repeat(pw - k.preview.length)}  ${status}${s.dim(k.where.map(whereText).join('; '))}`)
    }
    if (listed.length > SHOWN) w(`  ${s.dim(`…and ${listed.length - SHOWN} more: --json lists them all.`)}`)
  }
  if (byName > 0) w(`  ${s.dim(`${plural(byName, 'more value')} ${byName === 1 ? 'looks' : 'look'} like a secret only by ${byName === 1 ? 'its' : 'their'} name (PASSWORD=…): --all lists them.`)}`)
  if (listed.length > 0) {
    w(`  ${s.dim('Deleting a chat does not take a key back: replace these keys with new ones.')}`)
    w(`  ${s.dim('How, for each provider:')} ${PASTED_KEY_GUIDE}`)
  }

  // Keys within reach
  w()
  w(`${s.bold('Keys your agents can open')} ${s.dim('outside any project, without asking you')}`)
  const rows: Array<[string, string]> = r.files.map((f) => [shownPath(f.path, o.env), f.what])
  if (r.variables.length > 0) {
    const names = r.variables.length > 4 ? `${r.variables.slice(0, 4).join(', ')} and ${r.variables.length - 4} more` : r.variables.join(', ')
    rows.push(['environment', `${plural(r.variables.length, 'variable')}: ${names}`])
  }
  if (rows.length === 0) {
    w(`  ${s.ok('None found')} ${s.dim('in the usual credential files, SSH keys, shell files and environment.')}`)
  } else {
    const width = Math.min(44, Math.max(...rows.map(([p]) => p.length)))
    for (const [p, what] of rows) w(`  ${p.padEnd(width)}  ${what}`)
    if (r.variables.length > 0) w(`  ${s.dim('Every command an agent runs gets these variables. The hook checks the command, not what it prints.')}`)
  }

  // The hooks
  w()
  w(s.bold('Contextia on your agents'))
  if (r.agents.length === 0) w(`  ${s.dim('No coding agent found on this computer.')}`)
  const aw = Math.max(0, ...r.agents.map((a) => a.name.length))
  for (const a of r.agents) {
    const what =
      a.state === 'on'
        ? s.ok('on')
        : a.state === 'project'
          ? `${s.ok('on')} ${s.dim('for this project only')}`
          : a.state === 'broken'
            ? `${s.crit('cannot start')}  ${s.dim('contextia install ' + a.tool)}`
            : `${s.crit('off')}  ${s.dim('contextia install ' + a.tool)}`
    w(`  ${a.name.padEnd(aw)}  ${what}`)
  }

  // What was read
  w()
  const read = [...r.histories.read.map((x) => `${sourceName(x.source)} ${plural(x.chats, 'chat')}`), ...r.exports.map((x) => `${basename(x.file)} ${plural(x.chats, 'chat')}`)]
  w(s.dim(`Read: ${read.length > 0 ? read.join(', ') : 'no saved chats'}.`))
  for (const n of r.histories.notRead) w(s.dim(`Not read: ${sourceName(n.source)}, because ${n.why}.`))
  if (r.exports.length === 0) w(s.dim('Chats on chatgpt.com and claude.ai are kept online: export them, then run contextia check <export.zip>.'))
  w(s.dim(o.verified ? 'Nothing else was sent anywhere: each key went only to its own provider, to ask whether it still works.' : 'Nothing was sent anywhere: the check ran on this machine.'))
  return out.join('\n') + '\n'
}

export interface CheckIo {
  version: string
  env: Env
  launch: Launch
  stdout: (s: string) => void
  stderr: (s: string) => void
  style: Style
  /** stderr's style: a progress line is shown only at a terminal. */
  errStyle: Style
  verify?: VerifyOptions | undefined
}

const CHECK_USAGE = `Usage: contextia check [export.zip...] [--verify] [--all] [--json]

Which keys an AI has already seen in the chats saved on this computer, and which
ones your coding agents can open. Reads only; sends nothing unless --verify.

  export.zip   chats exported from chatgpt.com or claude.ai (the .zip, or the
               conversations.json in it)
  --verify     ask each key's own provider whether it still works
  --all        also list values found only by their name (PASSWORD=...)
  --json       machine-readable output

Exits 1 when a key is found, 0 when none, 2 on a usage or read error.
`

/** `contextia check`. Returns the exit code. */
export async function runCheck(args: string[], io: CheckIo): Promise<number> {
  const known = new Set(['--json', '--verify', '--all', '--help', '-h'])
  const bad = args.find((a) => a.startsWith('-') && !known.has(a))
  if (bad !== undefined) {
    io.stderr(`contextia: unknown option '${bad}' for check\n\n${CHECK_USAGE}`)
    return 2
  }
  if (args.includes('--help') || args.includes('-h')) {
    io.stdout(CHECK_USAGE)
    return 0
  }
  const json = args.includes('--json')
  const all = args.includes('--all')
  const exports = args.filter((a) => !a.startsWith('-'))
  for (const f of exports) {
    if (!isFile(f)) {
      io.stderr(`contextia: cannot read ${f}\n`)
      return 2
    }
  }
  const live = io.errStyle.on && !json
  const progress = live ? (line: string): void => io.stderr(`\r\x1b[K${io.errStyle.dim(line)}`) : undefined
  const { configFor } = await import('./core.js')
  let result: CheckResult
  try {
    result = await gather({ env: io.env, launch: io.launch, config: configFor({ all }), all, exports, progress })
  } catch (e) {
    if (live) io.stderr('\r\x1b[K')
    io.stderr(`contextia: check failed: ${(e as Error).message}\n`)
    return 2
  }
  const keep = (k: SeenKey): boolean => all || !k.byName
  const verified = args.includes('--verify') && result.seen.some(keep)
  if (verified) {
    progress?.("asking each key's own provider whether it still works...")
    await verifySeen(result, io.verify ?? {}, keep)
  }
  if (live) io.stderr('\r\x1b[K')
  if (json) io.stdout(JSON.stringify(toJson(result, all, io.env), null, 2) + '\n')
  else io.stdout(render(result, { style: io.style, version: io.version, all, verified, env: io.env }))
  const found = result.seen.length > 0 || result.files.length > 0 || result.variables.length > 0
  return found ? 1 : 0
}
