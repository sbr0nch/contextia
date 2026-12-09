// Which files a person has let an agent read: `.contextiaignore` files, and the glob patterns
// they and Gemini's read_many_files use.
import { readFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'

export const IGNORE_FILE = '.contextiaignore'

// Paths are compared without regard to case where the file system usually ignores it.
const FOLD_CASE = process.platform === 'win32' || process.platform === 'darwin'

/**
 * A glob as a regular expression over a path with `/` separators. `*` and `?` stay inside one
 * segment, `**` crosses segments, `[...]` is a character class and `{a,b}` a choice. A backslash
 * makes the next character literal.
 */
export function globToRegExp(glob: string, opts: { anyDepth?: boolean; foldCase?: boolean } = {}): RegExp {
  let re = ''
  let braces = 0
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!
    if (c === '\\' && i + 1 < glob.length) {
      re += escape(glob[++i]!)
    } else if (c === '*') {
      if (glob[i + 1] === '*') {
        const atStart = i === 0 || glob[i - 1] === '/'
        i++
        if (atStart && glob[i + 1] === '/') {
          re += '(?:.*/)?'
          i++
        } else re += '.*'
      } else re += '[^/]*'
    } else if (c === '?') {
      re += '[^/]'
    } else if (c === '[') {
      const end = glob.indexOf(']', i + 2)
      if (end === -1) {
        re += '\\['
        continue
      }
      let body = glob.slice(i + 1, end)
      if (body.startsWith('!')) body = '^' + body.slice(1)
      re += '[' + body.replace(/\\/g, '\\\\') + ']'
      i = end
    } else if (c === '{') {
      braces++
      re += '(?:'
    } else if (c === ',' && braces > 0) {
      re += '|'
    } else if (c === '}' && braces > 0) {
      braces--
      re += ')'
    } else re += escape(c)
  }
  re += ')'.repeat(braces)
  const flags = opts.foldCase ?? FOLD_CASE ? 'i' : ''
  return new RegExp(opts.anyDepth ? `^(?:.*/)?${re}$` : `^${re}$`, flags)
}

function escape(c: string): string {
  return /[.*+?^${}()|[\]\\/]/.test(c) ? '\\' + c : c
}

interface Rule {
  re: RegExp
  dirOnly: boolean
}

/**
 * The lines of a `.contextiaignore`, read the way `.gitignore` is: `#` starts a comment; a
 * pattern without a slash matches a name at any depth; a leading or inner slash ties it to the
 * folder the file is in; a trailing slash matches folders only, and a folder covers everything
 * under it. `!` lines are skipped: this list only ever lets files through, and a negation is
 * easy to misread. Lines that climb out of the folder (`..`) are skipped too.
 */
export function parseIgnore(text: string): Rule[] {
  const rules: Rule[] = []
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim()
    if (line === '' || line.startsWith('#') || line.startsWith('!')) continue
    if (line.split('/').includes('..')) continue
    const dirOnly = line.endsWith('/')
    if (dirOnly) line = line.replace(/\/+$/, '')
    const anchored = line.includes('/')
    line = line.replace(/^\/+/, '')
    if (line === '') continue
    rules.push({ re: globToRegExp(line, { anyDepth: !anchored }), dirOnly })
  }
  return rules
}

/** True when `rel` (a path below the ignore file's folder, `/`-separated) or a folder above it matches. */
export function matchesRules(rules: Rule[], rel: string, isDir: boolean): boolean {
  if (rules.length === 0 || rel === '' || rel.startsWith('../')) return false
  const parts = rel.split('/')
  for (let n = parts.length; n > 0; n--) {
    const candidate = parts.slice(0, n).join('/')
    const dir = n < parts.length || isDir
    for (const r of rules) if ((dir || !r.dirOnly) && r.re.test(candidate)) return true
  }
  return false
}

const cache = new Map<string, Rule[]>()

function rulesIn(dir: string): Rule[] {
  let rules = cache.get(dir)
  if (rules === undefined) {
    try {
      rules = parseIgnore(readFileSync(join(dir, IGNORE_FILE), 'utf8'))
    } catch {
      rules = []
    }
    cache.set(dir, rules)
  }
  return rules
}

/**
 * The `.contextiaignore` that lets an agent read `real` (a resolved path, symlinks followed),
 * or undefined. Every folder from the file's own up to the root is checked, so a list in the
 * project root covers the project and one in the home folder covers everything under it.
 */
export function allowedBy(real: string, isDir = false): string | undefined {
  let dir = isDir ? real : dirname(real)
  for (;;) {
    const rel = relative(dir, real).split(sep).join('/')
    if (matchesRules(rulesIn(dir), rel, isDir)) return join(dir, IGNORE_FILE)
    const up = dirname(dir)
    if (up === dir) return undefined
    dir = up
  }
}
