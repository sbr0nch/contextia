// The files a shell command prints. `cat .env` in an agent's shell tool sends the file's content
// to the model as the command's output, which a hook never sees. What the hook does see is the
// command, so the files named by the usual ways of printing a file are checked like a read.
//
// This reads a command the way the shell would for the forms agents write: quotes, escapes,
// redirections, `cd`, simple variables (`f=.env; cat $f`), `for` and `while read` loops, globs,
// `find -exec`, `xargs`, `eval`, `sh -c`, a copy read back in the same line (`cp .env x && cat
// x`), the file names inside a `python -c` or `node -e` one-liner. It runs nothing. A command it
// cannot follow (a variable it never saw set, a name built at run time) is let through, and
// `--strict` then checks every word that names a file.

import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** One file, or set of files, whose content the command prints. */
export interface Read {
  /** A path, or a glob when `glob` is set; relative to the folder the command runs in. */
  path: string
  /** A shell glob skips names that start with a dot unless the pattern spells the dot; find's does not. */
  glob?: 'shell' | 'find' | undefined
  /** grep and the like print only the lines that match; undefined means any line. */
  match?: RegExp | undefined
  /** Lines printed before and after each matching line (`-A`, `-B`, `-C`); Infinity: the whole file. */
  around?: number | undefined
  /** `grep -r`, `rg`: a folder means every file under it, within these limits. */
  tree?: TreeScope | undefined
}

/** Which files under a folder a search prints from. Node_modules and the like are always left out. */
export interface TreeScope {
  /** Names that start with a dot too. */
  hidden: boolean
  /** Globs a file must match one of, when there are any: grep's --include, rg's -g, a search tool's glob. */
  include?: string[] | undefined
  /** Globs that leave a file or a folder out: grep's --exclude, rg's -g '!x'. */
  exclude?: string[] | undefined
  /** Globs that leave a folder out: grep's --exclude-dir. */
  excludeDir?: string[] | undefined
  /** rg's file types (-t), kept to files of one of them; and types left out (-T). */
  types?: string[] | undefined
  typesNot?: string[] | undefined
  /**
   * git grep: tracked files only. rg: the files git does not ignore, and a file an include glob
   * names even if git ignores it or it is hidden, as rg's -g does, outside ignored folders.
   */
  git?: 'tracked' | 'unignored' | undefined
}

export interface CommandFiles {
  reads: Read[]
  /** Every word that could name a file, for --strict. */
  words: string[]
}

// Programs that print the content of the files they are given, or lines of it. A script given
// before the files (sed, awk, jq) is checked as a path too: it names no file, so it is let through.
const PRINTERS = new Set([
  'cat', 'tac', 'nl', 'head', 'tail', 'less', 'more', 'most', 'bat', 'batcat', 'view', 'rev', 'comm', 'join',
  'sed', 'awk', 'gawk', 'mawk', 'cut', 'sort', 'uniq', 'paste', 'column', 'fold', 'fmt', 'pr', 'expand', 'unexpand',
  'strings', 'xxd', 'od', 'hexdump', 'hd', 'base64', 'base32', 'basenc', 'jq', 'yq', 'diff', 'sdiff', 'tee', 'dd',
  'iconv', 'dos2unix', 'unix2dos', 'look',
  // Windows
  'type', 'get-content', 'gc', 'more.com', 'format-hex',
])

const GREPS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'ack-grep', 'select-string', 'sls', 'findstr'])

// Commands that change the folder the rest of the line runs in.
const CHDIR = new Set(['cd', 'pushd', 'set-location', 'sl', 'chdir'])

// Shells that run the command given after `-c` (`-Command` for PowerShell).
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'mksh', 'fish', 'pwsh', 'powershell'])

// Programs that run a command given as one string after `-c`: `su root -c 'cat .env'`.
const RUNNERS = new Set(['su', 'runuser', 'script', 'sg'])

// Editors that print a file when scripted: `vim -es -c '%p' .env`, `ed -s .env <<< ,p`.
const EDITORS = new Set(['vim', 'vi', 'nvim', 'ex', 'ed', 'emacs'])

// Interpreters whose one-liners name files in string literals: `python -c "print(open('.env').read())"`.
const INTERPRETERS = new Set(['python', 'python2', 'python3', 'py', 'node', 'nodejs', 'deno', 'bun', 'ruby', 'perl', 'php', 'lua', 'rscript', 'osascript'])

// Words that run the program after them: `sudo cat .env`, `env -i cat .env`, `xargs cat`.
const WRAPPERS = new Set([
  'sudo', 'doas', 'env', 'command', 'builtin', 'exec', 'nice', 'nohup', 'time', 'timeout', 'stdbuf', 'xargs', 'unbuffer',
  'chronic', 'ionice', 'taskset', 'nocorrect', 'noglob', 'setsid', 'watch', 'firejail', 'unshare',
])

// The options of a wrapper that take a value: `sudo -u root cat .env`.
const WRAPPER_ARG: Record<string, RegExp> = {
  sudo: /^-[ugpCUrhtDR]$|^--(user|group|prompt|close-from|other-user|role|type|chdir|chroot|host|command-timeout)$/,
  doas: /^-[uC]$/,
  env: /^-[uCS]$|^--(unset|chdir|split-string)$/,
  nice: /^-n$|^--adjustment$/,
  timeout: /^-[sk]$|^--(signal|kill-after)$/,
  ionice: /^-[cnpPu]$|^--(class|classdata|pid|pgid|uid)$/,
  xargs: /^-[IdEnLPsa]$|^--(replace|delimiter|max-args|max-procs|arg-file|eof|max-lines|max-chars)$/,
  stdbuf: /^-[ioe]$/,
  watch: /^-[nd]$|^--(interval|differences)$/,
}

// Shell words that come before a command: `if cat .env; then`, `do cat "$f"; done`.
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'fi', 'while', 'until', 'do', 'done', '!', '{', '}', 'case', 'esac'])

// Programs that copy a file to another name: a later read of the copy is a read of the original.
const COPIERS = new Set(['cp', 'mv', 'ln', 'install', 'rsync', 'copy', 'move', 'copy-item', 'move-item', 'cpi', 'mi'])

// Copying to these prints.
const STDOUT = /^(\/dev\/(stdout|stderr|tty|fd\/[12])|-|con)$/i

/** One simple command, and whether its input is the previous one's output. */
interface Segment {
  text: string
  piped: boolean
}

/** Splits a command at `|`, `;`, `&`, newlines, `(`, `)`, `$(` and backticks, outside quotes. */
export function segments(command: string): Segment[] {
  const out: Segment[] = []
  let cur = ''
  let piped = false
  let quote: '"' | "'" | '' = ''
  const end = (next: boolean): void => {
    out.push({ text: cur, piped })
    cur = ''
    piped = next
  }
  for (let i = 0; i < command.length; i++) {
    const c = command[i]!
    if (quote) {
      if (c === quote) quote = ''
      else if (c === '\\' && quote === '"' && i + 1 < command.length) {
        cur += c + command[++i]
        continue
      }
      cur += c
      continue
    }
    if (c === '"' || c === "'") {
      quote = c
      cur += c
      continue
    }
    if (c === '\\' && i + 1 < command.length) {
      cur += c + command[++i]
      continue
    }
    // `2>&1`, `&>` and `<&3` are redirections, not a command ending in the background.
    const redirect = c === '&' && (command[i - 1] === '>' || command[i - 1] === '<' || command[i + 1] === '>')
    if (c === '|') {
      if (command[i + 1] === '|') {
        i++
        end(false)
      } else {
        if (command[i + 1] === '&') i++
        end(true)
      }
      continue
    }
    if (!redirect && c === '&') {
      if (command[i + 1] === '&') i++
      end(false)
      continue
    }
    if (';\n()`'.includes(c) || (c === '$' && command[i + 1] === '(')) {
      if (c === '$') i++
      end(false)
      continue
    }
    cur += c
  }
  end(false)
  return out.map((s) => ({ text: s.text.trim(), piped: s.piped })).filter((s) => s.text !== '')
}

// `my\ file` is `my file`, but `C:\app\.env` is a Windows path: a backslash before a letter,
// a digit or `.` is kept.
function unescape(word: string): string {
  return word.replace(/\\([^A-Za-z0-9._-])/g, '$1')
}

const OPERATOR = /^(<<<|<<-?|[0-9]*<&[0-9-]*|[0-9]*<>?|&>>?|[0-9]*>>?[|&]?[0-9-]*)$/

const C_ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v' }

/** The text of a `$'...'` word: `$'\x2eenv'` is `.env`. */
export function ansiC(s: string): string {
  return s.replace(/\\(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3}|c.|.)/g, (_m, e: string) => {
    const c = e[0]!
    if (c === 'x' || c === 'u' || c === 'U') return String.fromCodePoint(Math.min(parseInt(e.slice(1), 16), 0x10ffff))
    if (/[0-7]/.test(c)) return String.fromCharCode(parseInt(e, 8) & 255)
    if (c === 'c') return String.fromCharCode(e.charCodeAt(1) & 31)
    return C_ESCAPES[c] ?? c
  })
}

/** Words of one simple command, quotes taken off. Redirection operators stay words of their own. */
export function words(segment: string): string[] {
  const out: string[] = []
  const re = /(<<<|<<-?|[0-9]*<&[0-9-]*|[0-9]*<>?|&>>?|[0-9]*>>?[|&]?[0-9-]*)|\$'((?:[^'\\]|\\.)*)'|\$?"((?:[^"\\]|\\.)*)"|'([^']*)'|((?:\$(?!['"])|[^\s"'<>\\$]|\\.)+)/g
  let m: RegExpExecArray | null
  let joined: string | null = null
  let last = -1
  while ((m = re.exec(segment)) !== null) {
    const piece = m[1] ?? (m[2] !== undefined ? ansiC(m[2]) : m[3] !== undefined ? unescape(m[3]) : m[4] ?? unescape(m[5] ?? ''))
    // `"a"b` and `a'b c'` are one word in a shell: join pieces with no space between them.
    if (m[1] === undefined && joined !== null && m.index === last) joined += piece
    else {
      if (joined !== null) out.push(joined)
      joined = piece
    }
    if (m[1] !== undefined) {
      out.push(joined)
      joined = null
    }
    last = re.lastIndex
  }
  if (joined !== null) out.push(joined)
  return out
}

/** A program's name as typed: `/bin/cat`, `cat.exe`, `\cat` and `c\at` are all `cat`. */
export function program(word: string): string {
  const plain = word.replace(/^.*[\\/]/, '').toLowerCase()
  const name = plain.endsWith('.exe') ? plain.slice(0, -4) : plain
  // In a shell a backslash before a letter is the letter: `ca\t` runs cat. A Windows path keeps it.
  if (!/^[A-Za-z]:/.test(word) && word.includes('\\')) {
    const bare = word.replace(/\\/g, '').replace(/^.*\//, '').toLowerCase()
    if (known(bare)) return bare
  }
  return name
}

function known(name: string): boolean {
  return (
    PRINTERS.has(name) || GREPS.has(name) || SHELLS.has(name) || WRAPPERS.has(name) || CHDIR.has(name) ||
    COPIERS.has(name) || INTERPRETERS.has(name) || RUNNERS.has(name) || EDITORS.has(name) ||
    ['eval', 'find', 'git', 'openssl', 'curl', 'wget', 'cmd', 'source', 'busybox', 'toybox', 'split', 'popd'].includes(name)
  )
}

/**
 * The command with what the shell would put in place of `$PWD`, `$(pwd)` and `~+` (the folder it
 * runs in) and `$HOME`, and with heredoc bodies taken out: they are data, not commands, except
 * for a shell or an interpreter reading them as its script.
 */
function prepare(command: string, top: string): { text: string; scripts: Array<{ shell: boolean; text: string }> } {
  const plain = command
    .replace(/\$\(\s*pwd\s*\)|`\s*pwd\s*`|\$\{PWD\}|\$PWD\b/g, '.')
    .replace(/\$\(\s*git\s+rev-parse\s+--show-toplevel\s*\)|`\s*git\s+rev-parse\s+--show-toplevel\s*`/g, top)
    .replace(/\$\{HOME\}|\$HOME\b/g, '~')
    .replace(/(^|[\s"'=:])~\+(?=[\\/\s"']|$)/g, '$1.')
    // `"$(which bash)" -c ...` runs bash; `$(echo .env)` is `.env`; `$(ls -A)` is every name there.
    .replace(/\$\(\s*(?:which|command\s+-v|type\s+-p)\s+([\w.+-]+)\s*\)|`\s*(?:which|command\s+-v)\s+([\w.+-]+)\s*`/g, (_m, a?: string, b?: string) => a ?? b ?? '')
    .replace(/\$\(\s*(?:echo|printf)\s+(?:-[neE]+\s+)?([^()`$]*?)\s*\)/g, '$1')
    .replace(/\$\(\s*ls((?:\s+-[a-zA-Z]+)*)((?:\s+[^\s()`$|;&<>-][^\s()`$|;&<>]*)?)\s*\)/g, (_m, opts: string, dir: string) => {
      const d = dir.trim() === '' ? '' : `${dir.trim().replace(/\/+$/, '')}/`
      return /a|A/.test(opts) ? `${d}* ${d}.*` : `${d}*`
    })
  const lines = plain.split('\n')
  const kept: string[] = []
  const scripts: Array<{ shell: boolean; text: string }> = []
  const open: Array<{ end: string; who: string; quoted: boolean; body: string[] }> = []
  for (const line of lines) {
    const doc = open[0]
    if (doc !== undefined) {
      if (line.replace(/^\t+/, '') === doc.end) {
        open.shift()
        const body = doc.body.join('\n')
        if (SHELLS.has(doc.who)) scripts.push({ shell: true, text: body })
        else if (INTERPRETERS.has(doc.who)) scripts.push({ shell: false, text: body })
        else if (!doc.quoted) {
          // `cat <<EOF` with `$(cat .env)` in it: an unquoted heredoc runs its substitutions.
          for (const m of body.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) scripts.push({ shell: true, text: m[1] ?? m[2] ?? '' })
        }
      } else doc.body.push(line)
      continue
    }
    kept.push(line)
    for (const m of line.matchAll(/(?<!<)<<-?(?!<)\s*(\\?)(["']?)([A-Za-z_][\w.-]*)\2/g)) {
      const before = segments(line.slice(0, m.index))
      const last = before[before.length - 1]
      const ws = last ? words(last.text) : []
      const who = ws.map(program).find((w) => !WRAPPERS.has(w) && !/^[A-Za-z_]\w*=/.test(w)) ?? ''
      open.push({ end: m[3]!, who, quoted: m[1] !== '' || m[2] !== '', body: [] })
    }
  }
  return { text: kept.join('\n'), scripts }
}

/** `a{b,c}d` is `abd acd`; one level, at most 50 words. */
function braces(word: string): string[] {
  const m = /^(.*?)(?<!\$)\{([^{}]*,[^{}]*)\}(.*)$/.exec(word)
  if (m === null) return [word]
  return m[2]!.split(',').flatMap((x) => braces(m[1]! + x + m[3]!)).slice(0, 50)
}

/** A grep pattern as a JavaScript one, or undefined when it cannot be read as one. */
function toRegExp(pats: string[], o: { fixed: boolean; basic: boolean; icase: boolean; word: boolean }): RegExp | undefined {
  const parts = pats.map((p) => {
    if (o.fixed) return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    let s = p
      .replace(/\[:alpha:\]/g, 'A-Za-z').replace(/\[:digit:\]/g, '0-9').replace(/\[:alnum:\]/g, 'A-Za-z0-9')
      .replace(/\[:upper:\]/g, 'A-Z').replace(/\[:lower:\]/g, 'a-z').replace(/\[:space:\]/g, '\\s')
      .replace(/\[:xdigit:\]/g, '0-9A-Fa-f').replace(/\[:punct:\]/g, '!-/:-@\\[-`{-~')
    // Basic regular expressions: `\(`, `\|`, `\{`, `\+`, `\?` are the operators, bare ones are literal.
    if (o.basic) s = s.replace(/\\([(){}|+?])|([(){}|+?])/g, (_m, esc: string | undefined, bare: string | undefined) => esc ?? '\\' + bare)
    return s
  })
  try {
    const body = parts.map((p) => `(?:${p})`).join('|')
    return new RegExp(o.word ? `(?<![\\w])(?:${body})(?![\\w])` : body, o.icase ? 'i' : '')
  } catch {
    return undefined
  }
}

interface GrepCall {
  match: RegExp | undefined
  around: number | undefined
  files: string[]
  tree: TreeScope | undefined
  /** -l, -c, -q: prints names or counts, not lines. */
  quiet: boolean
}

// Long options that take a value, so the word after them is not the pattern or a file.
const GREP_LONG_ARG = /^--(after-context|before-context|context|max-count|file|type|type-not|glob|iglob|max-depth|threads|color|colour|include|exclude|exclude-dir|label|binary-files|devices|directories|replace|encoding|sort|sortr|max-columns|pre|engine|ignore-file|path-separator|field-match-separator|context-separator|max-filesize)$/

// A word `git grep` takes for a revision rather than a path: HEAD~2, main^, a commit id.
const REVISION = /^(?:HEAD|FETCH_HEAD|ORIG_HEAD|@)(?:[~^]\d*)*$|^[0-9a-f]{7,40}$|[~^]|@\{/

/**
 * What grep, rg and the like print, from their arguments. `git-grep` is `git grep`, which reads
 * the files git tracks unless given --untracked or --no-index.
 */
function grepCall(name: string, args: string[]): GrepCall {
  const gitGrep = name === 'git-grep'
  const rg = name === 'rg' || name === 'ag' || name === 'ack' || name === 'ack-grep'
  const pats: string[] = []
  const positional: string[] = []
  let recursive = rg || gitGrep
  let hidden = !rg
  let noIgnore = false
  let untracked = false
  let noIndex = false
  let noExcludeStandard = false
  let fromFile = false
  let dashDash = false
  let icase = false
  let fixed = name === 'fgrep'
  let basic = name === 'grep' || gitGrep
  let word = false
  let wide = false
  let quiet = false
  let around = 0
  const include: string[] = []
  const exclude: string[] = []
  const excludeDir: string[] = []
  const types: string[] = []
  const typesNot: string[] = []
  // -A 3, --context=3: lines around each match are printed too. A count this cannot read: any line.
  const context = (v: string | undefined): void => {
    if (v !== undefined && /^\d+$/.test(v)) around = Math.max(around, Number(v))
    else wide = true
  }
  // rg's -g: `!x` leaves out files and folders named x.
  const glob = (v: string | undefined): void => {
    if (v === undefined || v === '') return
    if (v.startsWith('!')) {
      exclude.push(v.slice(1))
      if (!v.includes('/')) excludeDir.push(v.slice(1))
    } else include.push(v)
  }
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!
    if (a === '--') {
      positional.push(...args.slice(k + 1))
      dashDash = true
      break
    }
    if (!a.startsWith('-') || a === '-') {
      positional.push(a)
      continue
    }
    if (a === '-e' || a === '--regexp') {
      if (args[k + 1] !== undefined) pats.push(args[++k]!)
      continue
    }
    if (a.startsWith('--regexp=')) {
      pats.push(a.slice(9))
      continue
    }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=')
      const opt = eq === -1 ? a : a.slice(0, eq)
      const takes = GREP_LONG_ARG.test(opt)
      const value = eq !== -1 ? a.slice(eq + 1) : takes ? args[k + 1] : undefined
      if (eq === -1 && takes) k++
      if (/^--(recursive|dereference-recursive)$/.test(opt)) recursive = true
      else if (opt === '--directories') recursive ||= value === 'recurse'
      else if (opt === '--hidden') hidden = true
      else if (/^--(no-ignore|no-ignore-vcs|unrestricted)$/.test(opt)) [hidden, noIgnore] = [true, true]
      else if (opt === '--ignore-case' || (rg && opt === '--smart-case')) icase = true
      else if (opt === '--fixed-strings') fixed = true
      else if (/^--(extended-regexp|perl-regexp|pcre2?)$/.test(opt)) basic = false
      else if (opt === '--word-regexp') word = true
      else if (/^--(invert-match|passthru|passthrough|function-context)$/.test(opt)) wide = true
      else if (/^--(after-context|before-context|context)$/.test(opt)) context(value)
      else if (opt === '--null-data') around = Infinity
      else if (/^--(files-with-matches|files-without-match|name-only|count|quiet|silent|files|count-matches)$/.test(opt)) quiet = true
      else if (opt === '--include') glob(value)
      else if (opt === '--exclude' && value !== undefined) exclude.push(value)
      else if (opt === '--exclude-dir' && value !== undefined) excludeDir.push(value)
      else if (opt === '--glob' || opt === '--iglob') glob(value)
      else if (opt === '--type' && value !== undefined) types.push(value)
      else if (opt === '--type-not' && value !== undefined) typesNot.push(value)
      else if (opt === '--file') [fromFile, wide] = [true, true]
      else if (opt === '--untracked') untracked = true
      else if (opt === '--no-index') noIndex = true
      else if (opt === '--no-exclude-standard') noExcludeStandard = true
      continue
    }
    // Short options, maybe several in one word: `-rni`, `-A3`, `-uu`, `-5`.
    for (let j = 1; j < a.length; j++) {
      const f = a[j]!
      const lastChar = j === a.length - 1
      const value = (): string | undefined => (lastChar ? args[++k] : a.slice(j + 1))
      if ('ABC'.includes(f)) {
        context(value())
        break
      }
      if (/[0-9]/.test(f)) {
        const digits = /^\d+/.exec(a.slice(j))![0]
        context(digits)
        j += digits.length - 1
        continue
      }
      if (f === 'e') {
        const v = value()
        if (v !== undefined) pats.push(v)
        break
      }
      if (f === 'f') {
        // Patterns read from a file: which lines match is not known here.
        value()
        fromFile = true
        wide = true
        break
      }
      if (rg && f === 'g') {
        glob(value())
        break
      }
      if (rg && (f === 't' || f === 'T')) {
        const v = value()
        if (v !== undefined) (f === 't' ? types : typesNot).push(v)
        break
      }
      if (!rg && !gitGrep && f === 'd') {
        recursive ||= value() === 'recurse'
        break
      }
      // Other options that take a value: grep's -m -D; rg's -m -d -M -j -r (replace).
      if ('mdD'.includes(f) || (rg && 'Mjr'.includes(f))) {
        if (lastChar) k++
        break
      }
      if (f === 'r' || f === 'R') recursive = true
      else if (f === 'u' && rg) [hidden, noIgnore] = [true, true]
      else if (f === 'u' || f === '.') hidden = true
      else if (f === 'i' || f === 'y' || (rg && f === 'S')) icase = true
      else if (f === 'F') fixed = true
      else if (f === 'E' || f === 'P') basic = false
      else if (f === 'G') basic = true
      else if (f === 'w') word = true
      else if (f === 'v' || (gitGrep && f === 'W')) wide = true
      else if (f === 'z' && !rg) around = Infinity
      else if ('lLcq'.includes(f) || (gitGrep && f === 'O')) quiet = true
    }
  }
  if (pats.length === 0 && !fromFile && positional.length > 0) pats.push(positional.shift()!)
  if (rg) basic = false
  let files = positional
  if (gitGrep) {
    // `git grep KEY -- '*.env'`: a pathspec with a wildcard matches at any depth. `git grep KEY
    // HEAD`: a revision, searched as the files are now.
    const specs = files.filter((f) => /[*?[]/.test(f))
    include.push(...specs.map((s) => s.replace(/^\.\//, '')))
    files = files.filter((f) => !specs.includes(f) && (dashDash || !REVISION.test(f)))
  }
  if (files.length === 0 && recursive) files = ['.']
  const tree: TreeScope | undefined = recursive
    ? {
        hidden,
        include: include.length > 0 ? include : undefined,
        exclude: exclude.length > 0 ? exclude : undefined,
        excludeDir: excludeDir.length > 0 ? excludeDir : undefined,
        types: types.length > 0 ? types : undefined,
        typesNot: typesNot.length > 0 ? typesNot : undefined,
        git: gitGrep
          ? noIndex || (untracked && noExcludeStandard)
            ? undefined
            : untracked
              ? 'unignored'
              : 'tracked'
          : name === 'rg' && !noIgnore
            ? 'unignored'
            : undefined,
      }
    : undefined
  const match = wide || pats.length === 0 ? undefined : toRegExp(pats, { fixed, basic, icase, word })
  return { match, around: match !== undefined && around > 0 ? around : undefined, files, tree, quiet }
}

/** Arguments that are not options: `cp -r a b` gives `a b`; `-t dir` is the target. */
function operands(args: string[]): { list: string[]; target: string | undefined } {
  const list: string[] = []
  let target: string | undefined
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!
    if (a === '-t' || a === '--target-directory' || /^-destination$/i.test(a)) target = args[++k]
    else if (a.startsWith('--target-directory=')) target = a.slice(19)
    else if (/^-(path|literalpath)$/i.test(a)) list.push(args[++k] ?? '')
    else if (!a.startsWith('-')) list.push(a)
  }
  return { list: list.filter((x) => x !== ''), target }
}

function basename(p: string): string {
  return p.replace(/[\\/]+$/, '').replace(/^.*[\\/]/, '')
}

interface State {
  dir: string
  /** pushd's folders, for popd; and the folder before the last cd, for `cd -`. */
  stack: string[]
  prev: string
  /** Shell functions defined in the command: `c() { cat "$@"; }`. */
  funcs: Map<string, string>
  /** What the last echo or printf printed, for `echo 'cat .env' | bash`. */
  echoed: string | undefined
  vars: Map<string, string[]>
  copies: Map<string, string[]>
  reads: Read[]
  words: Set<string>
  /** What the last command listed (find, ls, echo), for `| xargs cat` and `| while read f`. */
  listed: Read[] | undefined
  /** Globs that came from find, which match names that start with a dot. */
  findGlobs: Set<string>
  /** Where this command's output goes when it is sent to a file: `cat .env > copy`. */
  sink: string | undefined
  depth: number
  top: string
}

/** The top folder of the git work tree `cwd` is in, for `$(git rev-parse --show-toplevel)`. */
function gitTop(cwd: string | undefined): string {
  if (cwd === undefined) return '.'
  let d = resolve(cwd)
  for (let k = 0; k < 64; k++) {
    if (existsSync(join(d, '.git'))) return d
    const up = dirname(d)
    if (up === d) break
    d = up
  }
  return '.'
}

/** The files a command prints, and every word in it that could name a file. `cwd` is where it runs. */
export function commandFiles(command: string, cwd?: string): CommandFiles {
  const st: State = {
    dir: '', stack: [], prev: '', funcs: new Map(), echoed: undefined, vars: new Map(), copies: new Map(), reads: [],
    words: new Set(), listed: undefined, findGlobs: new Set(), sink: undefined, depth: 0, top: gitTop(cwd),
  }
  run(command, st)
  // `cp .env x && cat x`: a read of the copy is a read of what was copied.
  for (let round = 0; round < 2; round++) {
    for (const r of [...st.reads]) {
      for (const src of st.copies.get(r.path) ?? []) {
        if (!st.reads.some((x) => x.path === src && x.match === r.match)) st.reads.push({ ...r, path: src })
      }
    }
  }
  const seen = new Set<string>()
  const reads = st.reads.filter((r) => {
    const key = `${r.glob ?? ''}|${JSON.stringify(r.tree ?? null)}|${r.around ?? ''}|${r.match?.source ?? ''}|${r.path}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { reads, words: [...st.words] }
}

/** The paths (and globs) a command prints, for the tests and the docs. */
export function commandReads(command: string): string[] {
  return [...new Set(commandFiles(command).reads.map((r) => r.path))]
}

function run(command: string, st: State): void {
  if (st.depth > 4) return
  st.depth++
  const prepared = prepare(command, st.top)
  const { scripts } = prepared
  let text = prepared.text
  // `c() { cat "$@"; }` and `function c { ... }`: kept for when `c` is called.
  text = text.replace(/(?:\bfunction\s+([A-Za-z_][\w-]*)\s*(?:\(\s*\))?|(?<![\w$])([A-Za-z_][\w-]*)\s*\(\s*\))\s*\{([^{}]*)\}/g, (_m, a?: string, b?: string, body?: string) => {
    st.funcs.set((a ?? b)!, body ?? '')
    return ':'
  })
  // `source <(echo 'cat .env')`: the shell runs what echo prints.
  for (const m of text.matchAll(/(?:\b(?:source|bash|sh|zsh|dash|ksh)|(?:^|(?<=[\s;&|]))\.)\s+<\(\s*(?:echo|printf)\s+([^()]*)\)/g)) {
    run(words(m[1]!).join(' '), st)
  }
  // `diff <(echo) .env`: a process substitution is a file name to the command, and a command of its own.
  const procs: string[] = []
  text = text.replace(/(?<![$<>])([<>])\(([^()]*)\)/g, (_m, _d: string, inner: string) => {
    procs.push(inner)
    return '/dev/fd/63'
  })
  // `echo "$(cat .env)"`: a command inside a substitution runs too, quoted or not.
  const inner = [...text.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? '')
  for (const seg of [...segments(text), ...inner.flatMap(segments), ...procs.flatMap(segments)]) simple(seg, st)
  for (const s of scripts) {
    if (s.shell) run(s.text, st)
    else literals(s.text, st)
  }
  st.depth--
}

/** The file names in a script's string literals: `open('.env')`, `readFileSync(".env")`. */
function literals(code: string, st: State): void {
  for (const m of code.matchAll(/(["'`])([^"'`\s$(){}<>|;,]{1,200})\1/g)) {
    const p = m[2]!
    if (!/[./\\]/.test(p) || !/[A-Za-z0-9]/.test(p)) continue // a bare word: 'utf8', 'fs'; a separator: '/'
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(p) && !/^file:\/\//i.test(p)) continue
    add(st, { path: p })
  }
}

function uriPath(url: string): string {
  const p = url.replace(/^file:\/\/(localhost(?=\/))?/i, '')
  try {
    return decodeURI(p)
  } catch {
    return p
  }
}

function at(st: State, p: string): string {
  if (st.dir === '' || /^([A-Za-z]:[\\/]|[\\/~]|[a-z]+:\/\/)/i.test(p)) return p
  return `${st.dir}/${p}`
}

function add(st: State, r: Read): void {
  if (r.path === '') return
  // A variable this never saw set; unless the same name was a copy's: `cp .env /tmp/x$$; cat /tmp/x$$`.
  if (/[$`]/.test(r.path) && !(st.sink === undefined && st.copies.has(at(st, r.path)))) return
  const path = at(st, r.path)
  if (r.glob === 'find') st.findGlobs.add(r.path)
  const glob = r.glob ?? (st.findGlobs.has(r.path) ? 'find' : /[*?[\]]/.test(r.path) ? 'shell' : undefined)
  if (st.sink !== undefined) {
    // Printed into a file, not to the model: a later read of that file is a read of this one.
    if (!/^\/dev\/null$|^nul$/i.test(st.sink)) st.copies.set(at(st, st.sink), [...(st.copies.get(at(st, st.sink)) ?? []), path])
    return
  }
  st.reads.push({ ...r, path, glob })
}

/** `$f`, `${f}`, `${f:-default}`: each value it was given in this command. Unknown ones are left as they are. */
function expand(word: string, st: State): string[] {
  let out = [word]
  for (const m of word.matchAll(/\$\{([A-Za-z_]\w*)(?:(:?[-=+])([^{}]*))?\}|\$([A-Za-z_]\w*)/g)) {
    const set = st.vars.get(m[1] ?? m[4]!)
    const op = m[2]
    let vals = set
    if (op !== undefined && op.endsWith('+')) vals = set === undefined ? [''] : [m[3] ?? '']
    else if (op !== undefined && set === undefined) vals = [m[3] ?? '']
    if (vals === undefined) continue
    out = out.flatMap((w) => vals.map((v) => w.split(m[0]).join(v))).slice(0, 50)
  }
  return out.flatMap(braces).slice(0, 100)
}

function simple(seg: Segment, st: State): void {
  const all = words(seg.text)
  // Redirections first, wherever they are: `< .env cat`, `tr a a < .env`, `exec 3<.env`.
  const rest: string[] = []
  const inputs: string[] = []
  let sink: string | undefined
  let here: string | undefined
  for (let k = 0; k < all.length; k++) {
    const w = all[k]!
    if (!OPERATOR.test(w)) {
      rest.push(w)
      continue
    }
    if (w === '<<<') here = all[++k]
    else if (/^<<-?$/.test(w)) k++
    else if (/^[0-9]*<&/.test(w)) continue
    else if (/^[0-9]*<>?$/.test(w)) {
      if (all[k + 1] !== undefined) inputs.push(all[++k]!)
    } else if (!(/&[0-9-]+$/.test(w) && !w.startsWith('&'))) {
      // The file after `>` is written, not read; where the output goes when it is stdout's.
      const target = all[++k]
      if (/^(1?>>?\|?|&>>?|>&)$/.test(w) && target !== undefined && !/^\/dev\/(stdout|stderr|tty)$/.test(target)) sink = target
    }
  }
  st.sink = sink
  try {
    command(seg, st, rest, inputs, here)
  } finally {
    st.sink = undefined
  }
}

function command(seg: Segment, st: State, rest: string[], inputs: string[], here?: string): void {
  // Input from a file is read whatever reads it: `while read l; do echo $l; done < .env`.
  for (const f of inputs.flatMap((w) => expand(w, st))) add(st, { path: f })

  let i = 0
  let viaXargs = false
  while (i < rest.length) {
    const w = rest[i]!
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) {
      const eq = w.indexOf('=')
      st.vars.set(w.slice(0, eq), expand(w.slice(eq + 1), st))
      i++
    } else if (KEYWORDS.has(w)) i++
    else if (WRAPPERS.has(program(w))) {
      const wrapper = program(w)
      if (wrapper === 'xargs') viaXargs = true
      i++
      if (wrapper === 'taskset' && i < rest.length && !rest[i]!.startsWith('-')) i++ // the CPU mask
      while (i < rest.length && (rest[i]!.startsWith('-') || /^\d+(\.\d+)?[smhd]?$/.test(rest[i]!))) {
        if (rest[i] === '--') {
          i++
          break
        }
        if (WRAPPER_ARG[wrapper]?.test(rest[i]!) === true) i++
        i++
      }
    } else break
  }
  const name = rest[i] === undefined ? '' : program(rest[i]!)
  const args = rest.slice(i + 1).flatMap((w) => expand(w, st))
  for (const a of args) if (!a.startsWith('-') && !/[$`]/.test(a)) st.words.add(at(st, a))
  for (const a of args) if (a.startsWith('--') && a.includes('=')) st.words.add(at(st, a.slice(a.indexOf('=') + 1)))
  for (const a of inputs) st.words.add(at(st, a))
  const listed = st.listed
  const echoed = st.echoed
  st.listed = undefined
  st.echoed = undefined
  // What the command reads on its input: a here-string, or what the command before it listed.
  const fed = here !== undefined ? words(here).map((p): Read => ({ path: p })) : seg.piped ? listed : undefined

  if (name === '') return
  // A program run through another one: `busybox cat .env`, `npm exec -- cat .env`, `npx -y cat .env`.
  const inner = (from: number): void => {
    let k = from
    while (k < args.length && args[k]!.startsWith('-') && args[k] !== '--') k += /^-(p|-package|c|-call)$/.test(args[k]!) ? 2 : 1
    if (args[k] === '--') k++
    st.listed = listed
    st.echoed = echoed
    command(seg, st, args.slice(k), [], here)
  }
  if (name === 'busybox' || name === 'toybox') return inner(0)
  if (['npm', 'pnpm', 'yarn'].includes(name) && (args[0] === 'exec' || args[0] === 'x')) return inner(1)
  if (['npx', 'pnpx', 'bunx'].includes(name)) return inner(0)
  const fn = st.funcs.get(rest[i]!)
  if (fn !== undefined) {
    // A function defined earlier in the line: its body runs with the arguments in place of $@, $1...
    const quoted = args.map((a) => `'${a.replace(/'/g, `'\\''`)}'`)
    return run(fn.replace(/"?\$[@*]"?/g, quoted.join(' ')).replace(/"?\$([1-9])"?/g, (_m, n: string) => quoted[Number(n) - 1] ?? ''), st)
  }
  if (['export', 'declare', 'typeset', 'local', 'readonly'].includes(name)) {
    for (const a of rest.slice(i + 1)) {
      const eq = a.indexOf('=')
      if (eq > 0 && /^[A-Za-z_]\w*$/.test(a.slice(0, eq))) st.vars.set(a.slice(0, eq), expand(a.slice(eq + 1), st))
    }
    return
  }
  if (name === 'for' && rest[i + 2] === 'in') {
    // `for f in .env config/*.yml; do cat "$f"; done`
    st.vars.set(rest[i + 1]!, rest.slice(i + 3).flatMap((w) => expand(w, st)))
    return
  }
  if (name === 'read') {
    // `find . -name '*.env' | while read f; do cat "$f"; done`
    const v = rest.slice(i + 1).filter((x) => !x.startsWith('-')).pop()
    if (v !== undefined && seg.piped && listed !== undefined) st.vars.set(v, listed.map((r) => r.path))
    return
  }
  if (CHDIR.has(name)) {
    const to = args.find((w) => w === '-' || !w.startsWith('-'))
    const was = st.dir
    if (to === '-') st.dir = st.prev
    else if (to === undefined) st.dir = name === 'cd' ? '~' : st.dir
    else if (!/[*?$`]/.test(to)) st.dir = at(st, to)
    else return
    if (name === 'pushd') st.stack.push(was)
    st.prev = was
    return
  }
  if (name === 'popd') {
    st.prev = st.dir
    st.dir = st.stack.pop() ?? st.dir
    return
  }
  // `bash -lc "cat .env"`, `pwsh -Command "Get-Content .env"`, `cmd /c type .env`, `eval "cat .env"`;
  // `echo 'cat .env' | bash` and `bash <<< 'cat .env'` run what comes in.
  if (SHELLS.has(name)) {
    const c = args.findIndex((w) => /^-[a-z]*c$|^-command$/i.test(w))
    if (c >= 0 && args[c + 1] !== undefined) run(args[c + 1]!, st)
    else if (here !== undefined) run(here, st)
    else if (seg.piped && echoed !== undefined) run(echoed, st)
    return
  }
  if (RUNNERS.has(name)) {
    // `su root -c 'cat .env'`, `script -q -c 'cat .env' /dev/null`, `sg docker 'cat .env'`.
    const c = args.findIndex((w) => /^-(c|-command)$/.test(w))
    if (c >= 0 && args[c + 1] !== undefined) run(args[c + 1]!, st)
    else {
      const eq = args.find((w) => w.startsWith('--command='))
      if (eq !== undefined) run(eq.slice(10), st)
      else if (name === 'sg' && args.filter((w) => !w.startsWith('-'))[1] !== undefined) run(args.filter((w) => !w.startsWith('-'))[1]!, st)
    }
    return
  }
  if (name === 'cmd' && args[0] !== undefined && /^\/[ck]$/i.test(args[0])) return run(args.slice(1).join(' '), st)
  if (name === 'eval' || name === 'invoke-expression' || name === 'iex') return run(args.join(' '), st)

  if (name === 'find') return find(args, st)
  if (name === 'ls' || name === 'dir' || name === 'get-childitem' || name === 'gci') {
    const dot = args.some((a) => /^-[a-zA-Z]*[aA]/.test(a) || /^-force$/i.test(a))
    const dirs = args.filter((a) => !a.startsWith('-'))
    st.listed = (dirs.length > 0 ? dirs : ['.']).map((d) => ({ path: `${d}/*`, glob: dot ? ('find' as const) : ('shell' as const) }))
    return
  }
  if (name === 'echo' || name === 'printf') {
    const said = args.filter((a) => !a.startsWith('-'))
    st.listed = said.map((a) => ({ path: a }))
    st.echoed = said.join(' ').replace(/\\n/g, '\n')
    return
  }
  if (name === 'tee') {
    // `tee copy < .env`: what tee reads is in each file it writes.
    const into = args.filter((a) => !a.startsWith('-'))
    const from = inputs.map((f) => at(st, f))
    for (const f of into) st.copies.set(at(st, f), [...(st.copies.get(at(st, f)) ?? []), ...from])
    return
  }
  if (name === 'split' || name === 'csplit') {
    // `split -l1 .env part_ && cat part_*`: the pieces are named after the prefix.
    const ops: string[] = []
    for (let k = 0; k < args.length; k++) {
      const a = args[k]!
      if (/^-[lbCnatf]$|^--(lines|bytes|line-bytes|number|suffix-length|separator|prefix)$/.test(a)) k++
      else if (!a.startsWith('-') || a === '-') ops.push(a)
    }
    const src = ops[0]
    if (src !== undefined && src !== '-') {
      const prefix = name === 'split' ? ops[1] ?? 'x' : 'xx'
      st.copies.set(at(st, `${prefix}*`), [...(st.copies.get(at(st, `${prefix}*`)) ?? []), at(st, src)])
    }
    return
  }
  if (EDITORS.has(name)) {
    // An editor run by an agent is scripted (`vim -es -c '%p' .env`, `ed -s .env`): it prints the file.
    if (name === 'emacs' && !args.some((a) => /^--?(batch|script)$/.test(a))) return
    for (let k = 0; k < args.length; k++) {
      const a = args[k]!
      if (/^(-[cSuUiTwWlf]|--cmd|--eval|--load|--funcall)$/.test(a)) k++
      else if (!a.startsWith('-') && !a.startsWith('+')) add(st, { path: a })
    }
    return
  }

  if (COPIERS.has(name)) {
    const { list, target } = operands(args)
    const dest = target ?? list.pop()
    if (dest === undefined) return
    if (STDOUT.test(dest)) {
      for (const s of list) add(st, { path: s })
      return
    }
    for (const s of list) {
      const src = at(st, s)
      const into = dest.replace(/[\\/]+$/, '')
      for (const d of [at(st, into), at(st, `${into}/${basename(s)}`)]) st.copies.set(d, [...(st.copies.get(d) ?? []), src])
    }
    return
  }

  if (name === 'git') return git(args, st)
  if (name === 'docker' || name === 'docker-compose' || name === 'podman-compose') {
    // `docker compose config` prints the compose file with the .env values put in.
    if (args.includes('config') && (name !== 'docker' || args.includes('compose'))) {
      const files = args.flatMap((a, k) => (a === '--env-file' ? [args[k + 1] ?? ''] : a.startsWith('--env-file=') ? [a.slice(11)] : []))
      for (const f of files.length > 0 ? files : ['.env']) add(st, { path: f })
    }
    return
  }
  if (name === 'openssl') {
    args.forEach((a, k) => {
      if (a === '-in' && args[k + 1] !== undefined) add(st, { path: args[k + 1]! })
    })
    return
  }
  if (name === 'curl' || name === 'wget') {
    // `curl file:///home/me/.env` prints the file.
    for (const a of args) if (/^file:\/\//i.test(a)) add(st, { path: uriPath(a) })
    return
  }
  if (INTERPRETERS.has(name)) {
    let code: string | undefined
    let next = args.length
    for (let k = 0; k < args.length; k++) {
      const a = args[k]!
      if (/^-(c|e|E|r|p|-eval|-print|command)$/.test(a) || /^-[a-z]*[ep]$/.test(a)) {
        code = args[k + 1]
        next = k + 2
        break
      }
      // `perl -pe1 .env`: the one-liner stuck to the option.
      if ((name === 'perl' || name === 'ruby') && /^-[a-zA-Z]*?[eE].+$/.test(a)) {
        code = a.replace(/^-[a-zA-Z]*?[eE]/, '')
        next = k + 1
        break
      }
    }
    if (code !== undefined) {
      literals(code, st)
      // `perl -ne 'print' .env`, `ruby -pe '' .env`: the files after the one-liner are read.
      if (name === 'perl' || name === 'ruby') for (const a of args.slice(next)) if (!a.startsWith('-')) add(st, { path: a })
    }
    return
  }

  if (GREPS.has(name)) {
    if (name === 'select-string' || name === 'sls' || name === 'findstr') {
      for (let k = 0; k < args.length; k++) {
        const a = args[k]!
        if (/^-(pattern|simplematch|encoding)$/i.test(a)) k++
        else if (/^-(path|literalpath)$/i.test(a) && args[k + 1] !== undefined) add(st, { path: args[++k]! })
        else if (!a.startsWith('-') && !a.startsWith('/')) add(st, { path: a })
      }
      return
    }
    const g = grepCall(name, args)
    if (g.quiet) return
    for (const f of g.files) add(st, { path: f, match: g.match, around: g.around, tree: g.tree })
    if (g.files.length === 0 && viaXargs && fed !== undefined) for (const r of fed) add(st, { ...r, match: g.match, around: g.around })
    return
  }

  if (!PRINTERS.has(name)) return
  if (viaXargs && fed !== undefined) for (const r of fed) add(st, r)
  if (name === 'awk' || name === 'gawk' || name === 'mawk' || name === 'sed') script(name, args, st)
  for (let k = 0; k < args.length; k++) {
    const w = args[k]!
    if (w.startsWith('-') && w !== '-') {
      // `--file=x`, and PowerShell's `-Path x`
      const eq = w.indexOf('=')
      if (w.startsWith('--') && eq > 0 && eq < w.length - 1) add(st, { path: w.slice(eq + 1) })
      else if (/^-(path|literalpath|filepath)$/i.test(w) && args[k + 1] !== undefined) add(st, { path: args[++k]! })
      continue
    }
    if (name === 'dd') {
      if (w.startsWith('if=')) add(st, { path: w.slice(3) })
      continue
    }
    if (w === '-' || /[{}]/.test(w)) continue
    add(st, { path: w })
  }
}

/**
 * What an awk or sed script reads or runs besides its files: `getline < ".env"`, `system("cat
 * .env")`, sed's `r .env` and `e cat .env`.
 */
function script(name: string, args: string[], st: State): void {
  const given: string[] = []
  for (let k = 0; k < args.length; k++) {
    const a = args[k]!
    if (a === '-e' || a === '--expression') given.push(args[++k] ?? '')
    else if (a.startsWith('--expression=')) given.push(a.slice(13))
    else if (/^-[fFv]$/.test(a)) k++
  }
  const code = given.length > 0 ? given : [args.find((a) => !a.startsWith('-')) ?? '']
  for (const c of code) {
    if (name !== 'sed') {
      literals(c, st)
      for (const m of c.matchAll(/system\s*\(\s*"([^"]*)"|"([^"]*)"\s*\|\s*getline/g)) run(m[1] ?? m[2] ?? '', st)
      continue
    }
    for (const line of c.split('\n')) {
      for (const part of line.split(/;(?![^{]*\})/)) {
        const m = /^\s*(?:(?:\d+|\$|\/(?:[^\\/]|\\.)*\/)(?:\s*,\s*(?:\d+|\$|\/(?:[^\\/]|\\.)*\/))?)?\s*!?\s*([rRe])\s*(.*)$/.exec(part)
        if (m === null || m[2]!.trim() === '') continue
        if (m[1] === 'e') run(m[2]!, st)
        else add(st, { path: m[2]!.trim() })
      }
    }
  }
}

/** find ROOT -name PATTERN -exec cat {} \; and find ... | xargs cat. */
function find(args: string[], st: State): void {
  const roots: string[] = []
  let k = 0
  for (; k < args.length && !/^[-(!]/.test(args[k]!); k++) roots.push(args[k]!)
  const names: string[] = []
  let exec: string[] | undefined
  for (; k < args.length; k++) {
    const a = args[k]!
    if (/^-i?name$/.test(a) && args[k + 1] !== undefined) names.push(args[++k]!)
    else if (/^-(exec|execdir|ok|okdir)$/.test(a)) {
      const end = args.findIndex((x, j) => j > k && (x === ';' || x === '+'))
      exec = args.slice(k + 1, end === -1 ? args.length : end)
      k = end === -1 ? args.length : end
    }
  }
  const list: Read[] = (roots.length > 0 ? roots : ['.']).flatMap((r): Read[] =>
    names.length > 0 ? names.map((n) => ({ path: `${r}/**/${n}`, glob: 'find' })) : [{ path: r, tree: { hidden: true } }],
  )
  for (const r of list) if (r.glob === 'find') st.findGlobs.add(r.path)
  if (exec === undefined) {
    st.listed = list
    return
  }
  // The command after -exec runs on each file found, in place of `{}`.
  const prog = exec[0] === undefined ? '' : program(exec[0])
  if (GREPS.has(prog)) {
    const g = grepCall(prog, exec.slice(1).filter((x) => x !== '{}'))
    if (!g.quiet) for (const r of list) add(st, { ...r, match: g.match, around: g.around })
  } else if (PRINTERS.has(prog) || SHELLS.has(prog) || INTERPRETERS.has(prog)) {
    for (const r of list) add(st, r)
  }
}

/** git show REV:path, git cat-file -p REV:path, git diff --no-index a b, git log -p -- path, git grep. */
function git(args: string[], st: State): void {
  let k = 0
  while (k < args.length && args[k]!.startsWith('-')) k += /^-[Cc]$/.test(args[k]!) ? 2 : 1
  const sub = args[k]
  const rest = args.slice(k + 1)
  const dash = rest.indexOf('--')
  const after = dash === -1 ? [] : rest.slice(dash + 1)
  switch (sub) {
    case 'show':
    case 'cat-file':
      for (const a of rest) {
        const m = /^[^:-][^:]*:(.+)$|^:(?:[0-3]:)?(.+)$/.exec(a)
        if (m !== null) add(st, { path: m[1] ?? m[2]! })
      }
      for (const a of after) add(st, { path: a })
      return
    case 'diff':
      if (rest.includes('--no-index')) for (const a of rest.filter((x) => !x.startsWith('-'))) add(st, { path: a })
      for (const a of after) add(st, { path: a })
      return
    case 'log':
    case 'whatchanged':
      if (rest.some((a) => /^-(p|u|-patch)$/.test(a))) for (const a of after) add(st, { path: a })
      return
    case 'blame':
    case 'annotate': {
      const files = rest.filter((a) => !a.startsWith('-'))
      if (files.length > 0) add(st, { path: files[files.length - 1]! })
      return
    }
    case 'grep': {
      const g = grepCall('git-grep', rest)
      if (!g.quiet) for (const f of g.files) add(st, { path: f, match: g.match, around: g.around, tree: g.tree })
      return
    }
    case 'ls-files':
      st.listed = [{ path: '.', tree: { hidden: true } }]
      return
  }
}
