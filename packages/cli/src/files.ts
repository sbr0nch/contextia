// Reads the files an agent is about to read and scans them, for `contextia hook`.
import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync, statSync, type Stats } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Config, Finding } from '@sbr0nch/contextia-engine'
import { detectAll, maskValue } from './core.js'
import { allowedBy, globToRegExp, IGNORE_FILE } from './allow.js'
import { withoutExamples } from './examples.js'
import type { TreeScope } from './command-reads.js'

// A file read whole is scanned up to this size, the limit of the proxy's Block mode. Past it the
// read is blocked: scanning takes about 4 seconds at this size, and the hosts' hook timeouts
// let a read through when they expire.
export const MAX_FILE = 32 * 1024 * 1024

// Lines read around a requested range, so a key block that starts above it is still recognised.
const MARGIN_LINES = 200

// read_many_files: past these the request is blocked as too large to check.
const MAX_MANY_FILES = 5000
const MAX_MANY_BYTES = 64 * 1024 * 1024

// Folders a request for "everything" skips, as Gemini's own default excludes do.
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', 'dist', 'coverage', '.next', 'build', 'vendor'])

/** 1-based, inclusive. */
export interface Range {
  from: number
  to: number
}

export interface Hit {
  /** The path as the agent gave it, resolved. */
  path: string
  types: string[]
  lines: number[]
  /** A preview of the first value of each type that gives none of it away (`AK…TL`), in the order of `types`. */
  previews?: string[]
}

export type FileResult =
  | { kind: 'clean' }
  | { kind: 'hit'; hit: Hit }
  | { kind: 'refused'; path: string; why: string; wide?: boolean }

/** `~/x` from the home folder; anything else relative to the first base it exists under. */
export function resolvePath(p: string, base: string[]): string {
  if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) return join(homedir(), p.slice(2))
  if (p.startsWith('file://')) {
    try {
      return fileURLToPath(p)
    } catch {
      return p
    }
  }
  if (isAbsolute(p)) return p
  const bases = base.length > 0 ? base : [process.cwd()]
  for (const b of bases) {
    const full = resolve(b, p)
    try {
      lstatSync(full)
      return full
    } catch {
      continue
    }
  }
  return resolve(bases[0]!, p)
}

function errCode(e: unknown): string | undefined {
  return e instanceof Error && 'code' in e ? String((e as NodeJS.ErrnoException).code) : undefined
}

// Nothing to read here, so nothing to stop: the agent's own read fails the same way.
const ABSENT = new Set(['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP'])

/** Where `p` really is, and what it is, or why it cannot be looked at. */
function look(full: string): { real: string; st: Stats } | 'absent' | { error: string } {
  try {
    const real = realpathSync(full)
    return { real, st: statSync(real) }
  } catch (e) {
    const code = errCode(e)
    if (code !== undefined && ABSENT.has(code)) return 'absent'
    return { error: code ?? String(e) }
  }
}

/**
 * Read at most `max + 1` bytes, so a file that grows or lies about its size is still caught.
 * `size`, what the file says it holds, sizes the first read.
 */
function readCapped(path: string, max: number, size = 1 << 20): Buffer {
  const fd = openSync(path, 'r')
  try {
    const chunks: Buffer[] = []
    let total = 0
    for (;;) {
      const want = total === 0 ? Math.max(size + 1, 4096) : 1 << 20
      const buf = Buffer.allocUnsafe(Math.min(want, 1 << 20, max + 1 - total))
      const n = readSync(fd, buf, 0, buf.length, null)
      if (n === 0) break
      chunks.push(buf.subarray(0, n))
      total += n
      if (total > max) break
    }
    return Buffer.concat(chunks, total)
  } finally {
    closeSync(fd)
  }
}

/**
 * The lines from `range.from - MARGIN_LINES` to `range.to + MARGIN_LINES`, read without holding
 * the whole file, and the number of the first. Undefined when that part alone is over `max`.
 */
function readLines(path: string, range: Range, max: number): { buf: Buffer; first: number } | undefined {
  const first = Math.max(1, range.from - MARGIN_LINES)
  const last = range.to + MARGIN_LINES
  const fd = openSync(path, 'r')
  try {
    const parts: Buffer[] = []
    let kept = 0
    let line = 1
    const buf = Buffer.allocUnsafe(1 << 20)
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null)
      if (n === 0) break
      let pos = 0
      let start = line >= first ? 0 : -1
      while (pos < n && line <= last) {
        const nl = buf.indexOf(10, pos)
        if (nl === -1 || nl >= n) break
        line++
        pos = nl + 1
        if (line === first) start = pos
      }
      const end = line > last ? pos : n
      if (start !== -1 && end > start) {
        kept += end - start
        if (kept > max) return undefined
        parts.push(Buffer.from(buf.subarray(start, end)))
      }
      if (line > last) break
    }
    return { buf: Buffer.concat(parts), first }
  } finally {
    closeSync(fd)
  }
}

/**
 * Bytes as text. UTF-16 (with a byte-order mark, or a NUL in every other byte) is decoded as
 * such; other bytes with a NUL in the first 8000 (git's test for a binary file) keep only their
 * printable runs, one per line, so a key stored in a database file or a process environment
 * is still found; everything else is UTF-8.
 */
export function asText(bytes: Buffer): { text: string; binary: boolean } {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { text: bytes.subarray(2).toString('utf16le'), binary: false }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { text: swap16(bytes.subarray(2)).toString('utf16le'), binary: false }
  const head = bytes.subarray(0, 8000)
  if (!head.includes(0)) return { text: bytes.toString('utf8'), binary: false }
  const pairs = Math.floor(head.length / 2)
  let oddZero = 0
  let evenZero = 0
  for (let i = 0; i < pairs; i++) {
    if (head[2 * i + 1] === 0) oddZero++
    if (head[2 * i] === 0) evenZero++
  }
  if (pairs > 0 && oddZero >= pairs * 0.9 && evenZero < pairs * 0.1) return { text: bytes.toString('utf16le'), binary: false }
  if (pairs > 0 && evenZero >= pairs * 0.9 && oddZero < pairs * 0.1) return { text: swap16(bytes).toString('utf16le'), binary: false }
  return { text: bytes.toString('latin1').replace(/[^\t\x20-\x7e]+/g, '\n'), binary: true }
}

function swap16(b: Buffer): Buffer {
  const even = b.subarray(0, b.length - (b.length % 2))
  return Buffer.from(even).swap16()
}

/** 1-based line of each offset; offsets must be sorted. */
function linesOf(text: string, offsets: number[]): number[] {
  const out: number[] = []
  let line = 1
  let pos = 0
  for (const off of offsets) {
    for (; pos < off && pos < text.length; pos++) if (text.charCodeAt(pos) === 10) line++
    out.push(line)
  }
  return out
}

/** The findings in `text`, with the lines they start and end on (counted from `first`). */
function located(text: string, config: Config | undefined, first = 1): Array<{ f: Finding; start: number; end: number }> {
  // An agent reading a README full of AWS's documentation keys is not leaking anything.
  const found = withoutExamples(detectAll(text, config ?? {}))
  const points = found
    .flatMap((f, i) => [
      { off: f.start, i, end: false },
      { off: Math.max(f.start, f.end - 1), i, end: true },
    ])
    .sort((a, b) => a.off - b.off)
  const lines = linesOf(text, points.map((p) => p.off))
  const out = found.map((f) => ({ f, start: first, end: first }))
  points.forEach((p, k) => {
    const line = lines[k]! + first - 1
    if (p.end) out[p.i]!.end = line
    else out[p.i]!.start = line
  })
  return out
}

function hitFrom(path: string, found: Array<{ f: Finding; start: number }>): FileResult {
  if (found.length === 0) return { kind: 'clean' }
  return {
    kind: 'hit',
    hit: {
      path,
      types: [...new Set(found.map((x) => x.f.type))],
      lines: [...new Set(found.map((x) => x.start))],
      previews: [...new Set(found.map((x) => x.f.type))].map((t) => maskValue(found.find((x) => x.f.type === t)!.f.match)),
    },
  }
}

/** Scan text the host already holds (Cursor sends the file's content with the event). */
export function scanContent(path: string, content: string, config: Config | undefined): FileResult {
  return hitFrom(path, located(content, config))
}

export interface ReadOptions {
  base: string[]
  range?: Range | undefined
  config?: Config | undefined
  /** Only the lines this matches are printed (grep): a secret on another line stays in the file. */
  match?: RegExp | undefined
  /** Lines printed before and after each line `match` matches; Infinity: the whole file, when it matches anywhere. */
  around?: number | undefined
}

/**
 * Check one path an agent is about to read. Missing paths pass (there is nothing to read), and
 * so do folders (a read tool lists them or fails) and paths a `.contextiaignore` lists. Anything
 * that is not a regular file, cannot be read, or is too large to scan is refused.
 */
export function checkPath(given: string, opts: ReadOptions): FileResult {
  const full = resolvePath(given, opts.base)
  const seen = look(full)
  if (seen === 'absent') return { kind: 'clean' }
  if ('error' in seen) return { kind: 'refused', path: full, why: `it could not be checked (${seen.error})` }
  if (seen.st.isDirectory()) return { kind: 'clean' }
  return checkFile(full, seen.real, seen.st, opts)
}

function checkFile(full: string, real: string, st: Stats, opts: ReadOptions): FileResult {
  if (allowedBy(real)) return { kind: 'clean' }
  if (!st.isFile()) return { kind: 'refused', path: full, why: 'it is not a regular file, so it could not be read safely to check it' }
  try {
    if (opts.range) {
      const part = readLines(real, opts.range, MAX_FILE)
      if (part === undefined) return { kind: 'refused', path: full, why: tooLarge() }
      const { text, binary } = asText(part.buf)
      if (!binary) {
        const r = opts.range
        return hitFrom(full, located(text, opts.config, part.first).filter((x) => x.end >= r.from && x.start <= r.to))
      }
      // A binary file has no lines to read a range of: scan it whole.
    }
    if (st.size > MAX_FILE) return { kind: 'refused', path: full, why: tooLarge() }
    const bytes = readCapped(real, MAX_FILE)
    if (bytes.length > MAX_FILE) return { kind: 'refused', path: full, why: tooLarge() }
    const text = asText(bytes).text
    return opts.match === undefined ? hitFrom(full, located(text, opts.config)) : matching(full, text, opts.match, opts.around, opts.config)
  } catch (e) {
    return { kind: 'refused', path: full, why: `it could not be read to check it (${errCode(e) ?? String(e)})` }
  }
}

/**
 * The findings on the lines `re` matches and the `around` lines on each side, numbered as in the
 * file. With `around` Infinity, the whole file when `re` matches anywhere in it.
 */
function matching(path: string, text: string, re: RegExp, around: number | undefined, config: Config | undefined, budget?: { left: number }): FileResult {
  if (!mayMatch(text, re, around === Infinity)) return { kind: 'clean' }
  // The lines a search prints are scanned like a file read whole: past a budget, not in time.
  const spend = (n: number): boolean => budget === undefined || (budget.left -= n) >= 0
  const tooMuch: FileResult = { kind: 'refused', path, why: '', wide: true }
  if (around === Infinity) return spend(text.length) ? hitFrom(path, located(text, config)) : tooMuch
  const all = text.split('\n')
  const hits: number[] = []
  for (let i = 0; i < all.length; i++) {
    const line = all[i]!
    if (re.test(line.endsWith('\r') ? line.slice(0, -1) : line)) hits.push(i)
  }
  if (hits.length === 0) return { kind: 'clean' }
  const n = around ?? 0
  const kept: string[] = []
  const numbers: number[] = []
  let next = 0
  for (const h of hits) {
    const last = Math.min(h + n, all.length - 1)
    for (let i = Math.max(h - n, next); i <= last; i++) {
      kept.push(all[i]!)
      numbers.push(i + 1)
    }
    next = Math.max(next, last + 1)
  }
  const joined = kept.join('\n')
  if (!spend(joined.length)) return tooMuch
  return hitFrom(path, located(joined, config).map((x) => ({ ...x, start: numbers[x.start - 1] ?? x.start })))
}

const quick = new WeakMap<RegExp, RegExp | null>()

/**
 * False only when no line of `text` can match `re`: one pass over the whole text, so the files a
 * search finds nothing in cost a read and no more. With the `m` flag `^` and `$` match where a
 * line starts and ends; look-arounds, which could see past a line's end, are dropped, which only
 * lets more through. A pattern with a back-reference is left to the line-by-line test.
 */
function mayMatch(text: string, re: RegExp, whole: boolean): boolean {
  let q = quick.get(re)
  if (q === undefined) {
    const flags = re.flags.replace(/[gy]/g, '')
    const source = whole ? re.source : withoutLookarounds(re.source)
    try {
      q = source === undefined || /\\[1-9]|\\k</.test(source) ? null : new RegExp(source, [...new Set(flags + (whole ? 'ms' : 'm'))].join(''))
    } catch {
      q = null
    }
    quick.set(re, q)
  }
  return q === null || q.test(text)
}

/** A pattern without its look-ahead and look-behind groups; undefined when it cannot be read. */
function withoutLookarounds(source: string): string | undefined {
  let out = ''
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!
    if (c === '\\') {
      out += source.slice(i, i + 2)
      i++
    } else if (c === '[') {
      const end = classEnd(source, i)
      if (end === -1) return undefined
      out += source.slice(i, end + 1)
      i = end
    } else if (c === '(' && /^\(\?<?[=!]/.test(source.slice(i, i + 4))) {
      const end = groupEnd(source, i)
      if (end === -1) return undefined
      i = end
    } else out += c
  }
  return out
}

// In a JavaScript pattern a class ends at its first unescaped `]`: `[]` and `[^]` are whole classes.
function classEnd(s: string, start: number): number {
  for (let i = start + 1; i < s.length; i++) {
    if (s[i] === '\\') i++
    else if (s[i] === ']') return i
  }
  return -1
}

function groupEnd(s: string, start: number): number {
  let depth = 0
  for (let i = start; i < s.length; i++) {
    const c = s[i]
    if (c === '\\') i++
    else if (c === '[') {
      i = classEnd(s, i)
      if (i === -1) return -1
    } else if (c === '(') depth++
    else if (c === ')' && --depth === 0) return i
  }
  return -1
}

function tooLarge(): string {
  return `it is larger than ${MAX_FILE / 1024 / 1024} MB, too large to check`
}

// Every file under `dir`, folders in SKIP_DIRS left out when `defaults` is set. Symlinked folders
// are not followed, so a loop cannot trap the walk.
function walk(dir: string, out: string[], defaults: boolean, limit: number, hidden = true): boolean {
  let entries
  try {
    entries = readdirSync(dir, { withFileTypes: true })
  } catch {
    return true
  }
  for (const e of entries) {
    const full = join(dir, e.name)
    if (!hidden && e.name.startsWith('.')) continue
    if (e.isDirectory()) {
      if (defaults && SKIP_DIRS.has(e.name)) continue
      if (!walk(full, out, defaults, limit, hidden)) return false
    } else {
      out.push(full)
      if (out.length > limit) return false
    }
  }
  return true
}

// The part of a glob before its first wildcard segment: the only folder that needs walking.
function staticPrefix(glob: string): string {
  const parts = glob.split('/')
  const i = parts.findIndex((p) => /[*?[{\\]/.test(p))
  return parts.slice(0, i === -1 ? parts.length : i).join('/')
}

/**
 * Gemini's read_many_files: `include` holds paths and globs relative to `root`, a folder means
 * every file in it, `exclude` holds globs. Every file it names is checked, up to a budget.
 * Returns the files that hold secrets or could not be checked.
 */
export function checkMany(include: string[], exclude: string[], opts: ReadOptions & { defaults: boolean; root: string }): FileResult[] {
  const root = opts.root
  const files = new Set<string>()
  const over = (): FileResult[] => [
    { kind: 'refused', path: root, why: `it names more than ${MAX_MANY_FILES} files or ${MAX_MANY_BYTES / 1024 / 1024} MB, too many to check` },
  ]
  for (const raw of include) {
    const inc = raw.replace(/^\.\//, '')
    const prefix = staticPrefix(inc)
    const full = resolvePath(prefix === '' ? '.' : prefix, [root])
    const seen = look(full)
    if (seen === 'absent') continue
    if ('error' in seen) return [{ kind: 'refused', path: full, why: `it could not be checked (${seen.error})` }]
    if (!seen.st.isDirectory()) {
      files.add(full)
      continue
    }
    const found: string[] = []
    if (!walk(full, found, opts.defaults, MAX_MANY_FILES)) return over()
    // A folder named outright means every file in it; a glob, the files it matches.
    const re = prefix === inc ? undefined : globToRegExp(inc)
    for (const f of found) if (re === undefined || re.test(relative(root, f).split(sep).join('/'))) files.add(f)
    if (files.size > MAX_MANY_FILES) return over()
  }
  const excluded = exclude.map((x) => globToRegExp(x.replace(/^\.\//, '').replace(/\/$/, '/**')))
  const results: FileResult[] = []
  let bytes = 0
  for (const f of files) {
    const rel = relative(root, f).split(sep).join('/')
    if (excluded.some((re) => re.test(rel))) continue
    const seen = look(f)
    if (seen === 'absent') continue
    if ('error' in seen) {
      results.push({ kind: 'refused', path: f, why: `it could not be checked (${seen.error})` })
      continue
    }
    if (seen.st.isDirectory()) continue
    bytes += seen.st.size
    if (bytes > MAX_MANY_BYTES) return over()
    const r = checkFile(f, seen.real, seen.st, opts)
    if (r.kind !== 'clean') results.push(r)
  }
  return results
}

// A search with a pattern under a folder (grep -r, rg, a search tool): most files have no line it
// matches, and those cost a read and one pass of the pattern, so the budget is wider than for a
// read of every line. Past it, or past the time, the search is blocked: it was not checked.
const SEARCH_FILES = 20000
const SEARCH_BYTES = 512 * 1024 * 1024
const SEARCH_FILE = 256 * 1024 * 1024
const SEARCH_MS = 2000
// The lines a search prints, scanned for secrets: about what the scan gets through in that time.
const SEARCH_MATCHED = 8 * 1024 * 1024

/**
 * Every file under `dir` that `grep -r`, `rg` or a search tool would print from: folders in
 * SKIP_DIRS and paths a `.contextiaignore` lists left out, hidden names unless `hidden`, and the
 * scope's own limits (globs, types, what git tracks or ignores). Returns the files that hold a
 * secret on a line `match` matches (or near it, with `around`), and a refusal when the folder is
 * more than can be checked in time.
 */
export function checkTree(dir: string, opts: ReadOptions & TreeScope): FileResult[] {
  const root = resolvePath(dir, opts.base)
  const seen = look(root)
  if (seen === 'absent' || 'error' in seen) return []
  if (!seen.st.isDirectory()) return [checkFile(root, seen.real, seen.st, opts)].filter((r) => r.kind === 'hit')
  if (allowedBy(seen.real, true) !== undefined) return []
  const pattern = opts.match !== undefined
  const maxFiles = pattern ? SEARCH_FILES : MAX_MANY_FILES
  const maxBytes = pattern ? SEARCH_BYTES : MAX_MANY_BYTES
  const maxFile = pattern ? SEARCH_FILE : MAX_FILE
  // Secrets found before the budget ran out are reported with it.
  const out: FileResult[] = []
  const refuse = (why: string): FileResult[] => [...out, { kind: 'refused', path: root, why, wide: true }]
  const tooMany = `it holds more than ${maxFiles} files or ${maxBytes / 1024 / 1024} MB to search, too many to check in time`
  const started = Date.now()
  const lists = ignoreLists()
  const files = treeFiles(seen.real, opts, maxFiles, lists)
  if (files === undefined) return refuse(tooMany)
  const late = (): FileResult[] => refuse(`it could not be checked within ${SEARCH_MS / 1000} seconds`)
  const budget = { left: SEARCH_MATCHED }
  let bytes = 0
  for (let k = 0; k < files.length; k++) {
    if (pattern && Date.now() - started > SEARCH_MS) return late()
    const { rel, real } = files[k]!
    if (lists.near(dirname(real)) && allowedBy(real) !== undefined) continue
    let read: Buffer | number | undefined
    try {
      read = readTreeFile(real, maxFile)
    } catch {
      continue // the search cannot read it either
    }
    if (read === undefined) continue
    if (typeof read === 'number') return refuse(`${rel} under it is larger than ${maxFile / 1024 / 1024} MB, too large to check in time`)
    bytes += read.length
    if (bytes > maxBytes) return refuse(tooMany)
    const { text, binary } = asText(read)
    if (binary) continue
    const full = join(root, ...rel.split('/'))
    const r = opts.match === undefined ? hitFrom(full, located(text, opts.config)) : matching(full, text, opts.match, opts.around, opts.config, budget)
    if (r.kind === 'refused') return refuse(`the lines it matches come to more than ${SEARCH_MATCHED / 1024 / 1024} MB, too many to check in time`)
    if (r.kind === 'hit') out.push(r)
  }
  if (pattern && Date.now() - started > SEARCH_MS) return late()
  return out
}

const BINARY_NAME = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|mp[34]|m4[av]|mov|webm|ogg|wav|flac|zip|gz|tgz|bz2|xz|zst|7z|rar|jar|pdf|woff2?|ttf|otf|eot|wasm|so|dylib|dll|exe|bin|class|o|a|pyc|node)$/i

// One buffer for the small files of a search, read and decoded one after another.
let scratch: Buffer | undefined

/**
 * A regular file's bytes: a view of a shared buffer for a small one, valid until the next call.
 * The size when it is over `max`; undefined when it is not a regular file after all.
 */
function readTreeFile(path: string, max: number): Buffer | number | undefined {
  scratch ??= Buffer.allocUnsafe(1 << 20)
  const fd = openSync(path, 'r')
  let size: number
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) return undefined
    size = st.size
    const n = readSync(fd, scratch, 0, size < scratch.length ? scratch.length : 8000, 0)
    // grep and rg print no lines of a binary file: a NUL near the start, and not UTF-16. Its
    // size does not matter then, and the rest of it is not read.
    const head = scratch.subarray(0, Math.min(n, 8000))
    if (head.includes(0) && asText(head).binary) return undefined
    if (size < scratch.length && n < scratch.length) return scratch.subarray(0, n)
  } finally {
    closeSync(fd)
  }
  if (size > max) return size
  const bytes = readCapped(path, max, size)
  return bytes.length > max ? bytes.length : bytes
}

/**
 * Which folders could have a `.contextiaignore` that applies, so a search over thousands of files
 * asks for a list only where one exists in the folder or above it.
 */
function ignoreLists(): { near(dir: string): boolean } {
  const memo = new Map<string, boolean>()
  const near = (dir: string): boolean => {
    let v = memo.get(dir)
    if (v === undefined) {
      const up = dirname(dir)
      v = existsSync(join(dir, IGNORE_FILE)) || (up !== dir && near(up))
      memo.set(dir, v)
    }
    return v
  }
  return { near }
}

/**
 * The files a search under `root` (a real path) reads, relative to it and by their real path,
 * or undefined past `limit`. Symlinked folders are not followed; a symlinked file is given by
 * its target.
 */
function treeFiles(root: string, scope: TreeScope, limit: number, lists: { near(dir: string): boolean }): Array<{ rel: string; real: string }> | undefined {
  const keep = scopeFilter(scope)
  const out: Array<{ rel: string; real: string }> = []
  const file = (rel: string, real: string): boolean => {
    if (BINARY_NAME.test(rel) || !keep.file(rel)) return true
    out.push({ rel, real })
    return out.length <= limit
  }
  const skipped = (dir: string): boolean => lists.near(dirname(dir)) && allowedBy(dir, true) !== undefined
  const target = (full: string): string | undefined => {
    try {
      const t = realpathSync(full)
      return statSync(t).isFile() ? t : undefined
    } catch {
      return undefined
    }
  }
  // In .git a search prints nothing a person wrote but the config, where a remote's URL can
  // carry a token (grep -r and rg --hidden read it). git grep does not look there.
  const gitDir = (rel: string): boolean => {
    if (!scope.hidden || scope.git === 'tracked' || !keep.dir(rel)) return true
    for (const name of ['config', 'FETCH_HEAD']) {
      const full = join(root, rel, name)
      if (existsSync(full) && !file(`${rel}/${name}`, full)) return false
    }
    return true
  }
  // rg with -g: a file the glob names is read even if hidden or ignored, but not inside a folder
  // git ignores. Without -g, the files git lists are the ones rg reads.
  const globbed = scope.git === 'unignored' && (scope.include?.length ?? 0) > 0
  const ignoredDirs = globbed ? gitIgnoredDirs(root) : undefined
  const walkFrom = (dir: string, rel: string): boolean => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return true
    }
    for (const e of entries) {
      const r = rel === '' ? e.name : `${rel}/${e.name}`
      const full = join(dir, e.name)
      if (e.isDirectory()) {
        if (e.name === '.git') {
          if (!gitDir(r)) return false
          continue
        }
        if (SKIP_DIRS.has(e.name) || !keep.dir(r) || ignoredDirs?.has(r) || skipped(full)) continue
        if (!walkFrom(full, r)) return false
      } else if (e.isSymbolicLink()) {
        // grep -r and rg read a symlinked file under the folder, not a symlinked folder.
        const t = target(full)
        if (t !== undefined && !file(r, t)) return false
      } else if (e.isFile() && !file(r, full)) return false
    }
    return true
  }
  const listed = scope.git === undefined || globbed ? undefined : gitFiles(root, scope.git)
  if (listed === undefined) return walkFrom(root, '') ? out : undefined
  if (!gitDir('.git')) return undefined
  for (const entry of listed) {
    const rel = entry.replace(/\/$/, '')
    const parts = rel.split('/')
    if (parts.some((p) => SKIP_DIRS.has(p)) || !keep.dir(parts.slice(0, -1).join('/'))) continue
    const full = join(root, rel)
    // A nested repository or a submodule is listed as a folder: everything in it is searched.
    let st: Stats
    try {
      st = lstatSync(full)
    } catch {
      continue // in the index, gone from the disk
    }
    if (st.isDirectory()) {
      if (!keep.dir(rel) || skipped(full)) continue
      if (!walkFrom(full, rel)) return undefined
    } else if (st.isSymbolicLink()) {
      const t = target(full)
      if (t !== undefined && !file(rel, t)) return undefined
    } else if (st.isFile() && !file(rel, full)) return undefined
  }
  return out
}

/**
 * The files git lists under `dir` (relative, `/`-separated): the tracked ones, or also the
 * untracked ones it does not ignore. Undefined when git cannot say: not a repository, no git.
 */
function gitFiles(dir: string, which: 'tracked' | 'unignored'): string[] | undefined {
  try {
    const args = ['ls-files', '-z', ...(which === 'unignored' ? ['--cached', '--others', '--exclude-standard'] : [])]
    const out = execFileSync('git', args, { cwd: dir, timeout: 1500, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    return [...new Set(out.toString('utf8').split('\0').filter((x) => x !== ''))]
  } catch {
    return undefined
  }
}

/** The folders git ignores under `dir`, relative and without the trailing slash; undefined when git cannot say. */
function gitIgnoredDirs(dir: string): Set<string> | undefined {
  try {
    const args = ['ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--directory']
    const out = execFileSync('git', args, { cwd: dir, timeout: 1500, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true })
    return new Set(out.toString('utf8').split('\0').filter((x) => x.endsWith('/')).map((x) => x.slice(0, -1)))
  } catch {
    return undefined
  }
}

// ripgrep's own types (rg --type-list), for the common ones: the first list is certain, the
// second what rg may add. -t keeps files of either list; -T leaves out only the first. A type
// not here keeps every file.
const RG_TYPES: Record<string, [string[], string[]]> = {
  c: [['*.c', '*.h'], ['*.H', '*.cats', '*.c.in', '*.h.in', '*.H.in']],
  cpp: [['*.cpp', '*.cc', '*.cxx', '*.hpp', '*.hh', '*.hxx'], ['*.C', '*.H', '*.h', '*.inl', '*.ixx', '*.cppm', '*.c++', '*.h++', '*.in']],
  cs: [['*.cs'], ['*.csx']],
  css: [['*.css'], ['*.scss', '*.sass', '*.less']],
  go: [['*.go'], []],
  html: [['*.html', '*.htm'], ['*.ejs', '*.xhtml']],
  java: [['*.java'], ['*.jsp', '*.jspx', '*.properties']],
  js: [['*.js', '*.jsx', '*.mjs', '*.cjs'], ['*.vue']],
  json: [['*.json'], ['*.jsonl', '*.json5', '*.jsonc', '*.sarif', '*.geojson', 'composer.lock']],
  kotlin: [['*.kt', '*.kts'], []],
  md: [['*.md', '*.markdown'], ['*.mdown', '*.mdwn', '*.mkd', '*.mkdn', '*.mdx']],
  php: [['*.php'], ['*.php3', '*.php4', '*.php5', '*.php7', '*.php8', '*.pht', '*.phtml', '*.inc']],
  py: [['*.py'], ['*.pyi', '*.pyw', '*.pyx', '*.pxd', 'SConstruct', 'SConscript']],
  ruby: [['*.rb'], ['*.rbw', '*.gemspec', '*.rake', '*.ru', '*.erb', 'Gemfile', 'Rakefile', 'Vagrantfile', '.irbrc', 'config.ru']],
  rust: [['*.rs'], []],
  sh: [
    ['*.sh', '*.bash', '*.zsh'],
    ['*.ksh', '*.csh', '*.tcsh', '*.bashrc', '*.cshrc', '*.kshrc', '.bashrc', 'bashrc', '.bash_profile', 'bash_profile', '.bash_login', 'bash_login', '.bash_logout', 'bash_logout', '.profile', 'profile', '.login', '.logout', '.zshrc', 'zshrc', '.zshenv', 'zshenv', '.zprofile', 'zprofile', '.zlogin', 'zlogin', '.zlogout', 'zlogout', '.cshrc', '.kshrc', '.tcshrc'],
  ],
  sql: [['*.sql'], ['*.psql']],
  swift: [['*.swift'], []],
  toml: [['*.toml'], ['Cargo.lock']],
  ts: [['*.ts', '*.tsx'], ['*.cts', '*.mts']],
  txt: [['*.txt'], []],
  xml: [['*.xml'], ['*.xml.dist', '*.dtd', '*.xsl', '*.xslt', '*.xsd', '*.xjb', '*.rng', '*.sch', '*.xhtml']],
  yaml: [['*.yaml', '*.yml'], []],
  config: [['*.cfg', '*.conf', '*.config', '*.ini'], []],
  vue: [['*.vue'], []],
  svelte: [['*.svelte'], []],
  docker: [['*Dockerfile*'], ['*.dockerfile', 'Containerfile']],
  make: [['*.mk', '*.mak', 'Makefile', 'makefile', 'GNUmakefile'], ['*.am', '*.in', '[Gg][Nn][Uu]makefile', '[Mm]akefile']],
}
const RG_ALIASES: Record<string, string> = { markdown: 'md', python: 'py', rb: 'ruby', typescript: 'ts', javascript: 'js', yml: 'yaml', kt: 'kotlin', rs: 'rust' }

function rgType(name: string): [string[], string[]] | undefined {
  return RG_TYPES[RG_ALIASES[name] ?? name]
}

/**
 * Which folders and files (paths relative to the searched folder, `/`-separated) a search scope
 * keeps. Where a filter could be read two ways, the reading that checks more files wins: an
 * include glob with a slash matches at any depth, an exclude glob with a slash is not applied,
 * and a file an include keeps is not left out by an exclude.
 */
function scopeFilter(scope: TreeScope): { dir(rel: string): boolean; file(rel: string): boolean } {
  const anyCase = (g: string): RegExp => globToRegExp(g.replace(/^\.\//, '').replace(/^\/+/, ''), { foldCase: true, anyDepth: true })
  const exact = (g: string): RegExp => globToRegExp(g, { foldCase: false })
  const includes = (scope.include ?? []).map((g) => (g.includes('/') ? { path: anyCase(g.replace(/\/$/, '/**')), name: undefined } : { path: undefined, name: anyCase(g) }))
  const typed = (scope.types ?? []).map(rgType)
  // An unknown type: every file is kept, as if no -t were given.
  const typeNames = typed.some((t) => t === undefined) ? [] : typed.flatMap((t) => [...t![0], ...t![1]]).map(anyCase)
  const filtered = includes.length > 0 || (typed.length > 0 && typeNames.length > 0)
  const excludes = (scope.exclude ?? []).filter((g) => !g.includes('/')).map(exact)
  const excludeDirs = (scope.excludeDir ?? []).map((g) => exact(g.replace(/\/+$/, '')))
  const typesNot = (scope.typesNot ?? []).flatMap((t) => rgType(t)?.[0] ?? []).map(exact)
  const hiddenOk = scope.hidden
  const included = (rel: string, parts: string[]): boolean =>
    includes.some((i) => (i.path !== undefined ? i.path.test(rel) : parts.some((p) => i.name!.test(p)))) ||
    typeNames.some((t) => t.test(parts[parts.length - 1]!))
  return {
    dir(rel: string): boolean {
      if (rel === '') return true
      const parts = rel.split('/')
      if (!hiddenOk && parts.some((p) => p.startsWith('.'))) return false
      return !parts.some((p) => excludeDirs.some((re) => re.test(p)))
    },
    file(rel: string): boolean {
      const parts = rel.split('/')
      const name = parts[parts.length - 1]!
      if (!hiddenOk && parts.slice(0, -1).some((p) => p.startsWith('.'))) return false
      // A file an include names is read even when its name starts with a dot (rg -g '.env*').
      if (filtered) return included(rel, parts)
      if (!hiddenOk && name.startsWith('.')) return false
      return !excludes.some((re) => re.test(name)) && !typesNot.some((re) => re.test(name))
    },
  }
}

/**
 * The files a glob names, from the first base. A `shell` glob, as bash expands it, skips names
 * that start with a dot unless the pattern spells the dot; a `find` glob does not. `**` is any
 * depth. At most 500 files.
 */
export function expandGlob(pattern: string, base: string[], kind: 'shell' | 'find'): string[] {
  const norm = pattern.replace(/\\/g, '/')
  const absolute = isAbsolute(norm) || /^~[\\/]/.test(pattern)
  const start = absolute ? (norm.startsWith('~/') ? homedir() : norm.startsWith('/') ? '/' : norm.slice(0, 3)) : (base[0] ?? process.cwd())
  const rest = absolute ? (norm.startsWith('~/') ? norm.slice(2) : norm.startsWith('/') ? norm.slice(1) : norm.slice(3)) : norm
  const parts = rest.split('/').filter((p) => p !== '' && p !== '.')
  const out: string[] = []
  const step = (dir: string, i: number, depth: number): void => {
    if (out.length >= 500 || depth > 40) return
    if (i === parts.length) {
      out.push(dir)
      return
    }
    const part = parts[i]!
    if (!/[*?[]/.test(part)) return step(join(dir, part), i + 1, depth)
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    if (part === '**') {
      step(dir, i + 1, depth + 1)
      for (const e of entries) {
        if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue
        if (kind === 'shell' && e.name.startsWith('.')) continue
        step(join(dir, e.name), i, depth + 1)
      }
      return
    }
    const re = globToRegExp(part, { foldCase: false })
    for (const e of entries) {
      if (kind === 'shell' && e.name.startsWith('.') && !part.startsWith('.')) continue
      if (re.test(e.name)) step(join(dir, e.name), i + 1, depth + 1)
    }
  }
  step(start, 0, 0)
  return [...new Set(out)]
}

/** True when a path names the allow list itself. */
export function isIgnoreFile(p: string): boolean {
  const name = p.split(/[\\/]/).pop() ?? ''
  return name.toLowerCase() === IGNORE_FILE
}
