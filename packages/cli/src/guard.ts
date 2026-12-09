// What keeps an agent from switching the guard off: writing itself a `.contextiaignore`,
// removing the hook from its own settings (or the folder that holds them), or uninstalling,
// emptying or replacing Contextia. The person does these by hand; an agent that was just blocked
// should not be able to.
//
// A tool that writes a file names its path, so a write to these files is stopped outright. A
// shell command is text, and a program can build a file name at run time, so for commands this
// stops the direct ways and the obvious disguises (quotes, escapes, a name split in two, `cd`
// first), not a determined script. The hooks' own settings can also be locked where the host
// allows it: see docs/DEPLOYMENT.md (Claude Code's managed settings).
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { IGNORE_FILE } from './allow.js'
import { ansiC, program, segments, words } from './command-reads.js'
import { expandGlob, isIgnoreFile, resolvePath } from './files.js'

/** What a write tool is about to change in a file, when the host says. */
export interface Change {
  /** The text the edit replaces (Edit's old_string, a patch's removed lines). */
  before: string[]
  /** The text it puts in (Write's content, Edit's new_string). */
  after: string[]
  /** True when `after` is the whole new file (Write), false for an edit, undefined when unknown. */
  whole?: boolean | undefined
  /** Each replacement of an edit, when the host gives them, so it can be applied to the file. */
  pairs?: Array<{ old: string; new: string; all: boolean }> | undefined
}

// The files that hold an agent's hooks, as `contextia install` writes them, in the project or
// the home folder.
const HOOK_FILE =
  /(^|\/)(\.claude\/settings(\.local)?\.json|managed-settings\.json|\.cursor\/hooks\.json|\.windsurf\/hooks\.json|\.codeium\/windsurf\/hooks\.json|\.gemini\/settings\.json|\.github\/hooks\/[^/]+\.json|\.copilot\/hooks\/[^/]+\.json|\.codex\/hooks\.json)$/i

export function isHookFile(p: string): boolean {
  return HOOK_FILE.test(p.replace(/\\/g, '/'))
}

// Where those files are, from a project folder and from the home folder.
const PROJECT_HOOKS = ['.claude/settings.json', '.claude/settings.local.json', '.cursor/hooks.json', '.windsurf/hooks.json', '.gemini/settings.json', '.codex/hooks.json']
const HOME_HOOKS = ['.claude/settings.json', '.cursor/hooks.json', '.codeium/windsurf/hooks.json', '.gemini/settings.json', '.codex/hooks.json']

const IGNORE_REASON =
  `Contextia blocked this action: it changes ${IGNORE_FILE}, the list of files the model may read. ` +
  `Only the person edits that list, by hand.`

function hookReason(file: string): string {
  return (
    `Contextia blocked this action: it changes the hooks in ${file}, and Contextia's hook is one of them. ` +
    `Only the person changes the hooks, by hand. Other settings in that file can be edited.`
  )
}

function folderReason(file: string): string {
  return (
    `Contextia blocked this action: it would remove ${file}, which holds Contextia's hook. ` +
    `Only the person changes the hooks, by hand.`
  )
}

const REMOVE_REASON =
  'Contextia blocked this action: it would remove or stop Contextia, which checks what the model reads. ' +
  "Only the person does that, with 'contextia uninstall'."

const PROGRAM_REASON =
  "Contextia blocked this action: it would change or replace Contextia's own program, which checks what the model reads. " +
  "Only the person updates it (npm install -g @sbr0nch/contextia) or removes it ('contextia uninstall')."

function read(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

function hooksOf(text: string): string | undefined {
  try {
    const j = JSON.parse(text) as Record<string, unknown>
    return JSON.stringify([j['hooks'], j['disableAllHooks'], j['allowManagedHooksOnly'], j['hooksConfig']])
  } catch {
    return undefined
  }
}

function real(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}

// The copy of Contextia that is running this check: its folder, and the binary when it is one.
function ownCopy(): string[] {
  const out: string[] = []
  const script = process.argv[1]
  if (script !== undefined && (process.argv[2] === 'hook' || /contextia/i.test(real(script)))) out.push(dirname(real(script)))
  if (/^contextia/i.test(basename(process.execPath))) out.push(real(process.execPath))
  return out
}

// A hook entry Contextia wrote: it names Contextia, or it ends in `hook <tool>` (a copy in a
// folder with another name, as `contextia install` recognises its own entry).
const OUR_ENTRY = /contextia|(^|[\s'"[,])"?hook"?[\s,]+"?(claude|cursor|windsurf|gemini|copilot|codex)\b/i

/** What the hooks in these files run: the script or binary each names, and the running copy. */
function programRoots(hooks: string[]): string[] {
  const out = ownCopy()
  for (const f of hooks) {
    const text = (read(f) ?? '').replace(/\\\\/g, '\\')
    for (const m of text.matchAll(/(?:[A-Za-z]:\\|\/)[^'"\s,]*?(?:\.[mc]?js|[\\/]contextia(?:\.exe|\.cmd)?)(?=['"\s,]|$)/g)) {
      out.push(/\.[mc]?js$/.test(m[0]) ? dirname(real(m[0])) : real(m[0]))
    }
  }
  return [...new Set(out)]
}

/** True when `full` is Contextia's program: the npm package, the plugin, a `contextia` binary, what a hook runs. */
export function isProgram(full: string, roots: string[] = ownCopy()): boolean {
  const paths = [full, real(full)].map((p) => p.replace(/\\/g, '/'))
  for (const p of paths) {
    if (/@sbr0nch\/contextia(\/|$)/i.test(p) || /\/\.claude\/plugins\/.*contextia/i.test(p)) return true
    if (/(^|\/)contextia(\.exe|\.cmd|\.ps1)?$/i.test(p)) {
      if (/\/(s?bin|\.bin|Scripts)\/[^/]+$/i.test(p)) return true
      try {
        if (statSync(p).isFile()) return true
      } catch {
        // not there
      }
    }
  }
  return paths.some((p) => roots.some((m) => p === m.replace(/\\/g, '/') || p.startsWith(m.replace(/\\/g, '/') + '/')))
}

/** The hook files on this machine that hold Contextia's hook, for the project around `dir` and the home folder. */
function activeHooks(dir: string): string[] {
  const found: string[] = []
  const look = (root: string, rels: string[], extra: string[]): void => {
    for (const r of rels) found.push(join(root, r))
    for (const d of extra) {
      try {
        for (const f of readdirSync(join(root, d))) if (f.endsWith('.json')) found.push(join(root, d, f))
      } catch {
        // no such folder
      }
    }
  }
  let d = resolve(dir)
  for (let k = 0; k < 8; k++) {
    look(d, PROJECT_HOOKS, ['.github/hooks'])
    if (existsSync(join(d, '.git'))) break
    const up = dirname(d)
    if (up === d) break
    d = up
  }
  const home = homedir()
  look(home, HOME_HOOKS, [])
  look(process.env['COPILOT_HOME'] || join(home, '.copilot'), [], ['hooks'])
  return [...new Set(found)].filter((f) => OUR_ENTRY.test(read(f) ?? ''))
}

/** Why a write to `path` is refused, or undefined when it may go ahead. */
export function guardWrite(path: string, base: string[], change: Change | undefined): string | undefined {
  if (isIgnoreFile(path)) return IGNORE_REASON
  if (isProgram(resolvePath(path, base), programRoots(activeHooks(base[0] ?? process.cwd())))) return PROGRAM_REASON
  if (!isHookFile(path)) return undefined
  const full = resolvePath(path, base)
  const now = read(full) ?? ''
  const touches = (t: string): boolean => /hook|contextia|matcher|onfailure|failclosed|"timeout"/i.test(t)
  if (change !== undefined && change.whole === true) {
    // A whole new file: fine if the hooks in it are the same as now.
    const next = change.after.join('')
    if (hooksOf(now || '{}') !== undefined && hooksOf(now || '{}') === hooksOf(next)) return undefined
    return now === '' && !touches(next) ? undefined : hookReason(path)
  }
  if (change !== undefined && change.whole === false) {
    // An edit: apply it, and see whether the hooks are still the same.
    if (change.pairs !== undefined && hooksOf(now) !== undefined) {
      let next = now
      let applied = true
      for (const p of change.pairs) {
        if (p.old === '' || !next.includes(p.old)) {
          applied = false
          break
        }
        next = p.all ? next.split(p.old).join(p.new) : next.replace(p.old, () => p.new)
      }
      if (applied) return hooksOf(next) === hooksOf(now) ? undefined : hookReason(path)
    }
    return [...change.before, ...change.after].some(touches) ? hookReason(path) : undefined
  }
  // The host did not say what changes: refused only when the file holds Contextia's hook.
  return /contextia/i.test(now) ? hookReason(path) : undefined
}

// A command that only looks: listing, reading, searching, and git commands that change no file.
const LOOKS = new Set([
  'cat', 'head', 'tail', 'less', 'more', 'bat', 'batcat', 'nl', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ls', 'dir', 'stat', 'file',
  'wc', 'diff', 'cmp', 'jq', 'echo', 'printf', 'test', '[', 'realpath', 'readlink', 'basename', 'dirname', 'md5sum',
  'sha1sum', 'sha256sum', 'shasum', 'type', 'get-content', 'gc', 'select-string', 'code', 'open', 'true', 'pwd', 'cd',
  'contextia',
])
const GIT_LOOKS = new Set(['add', 'commit', 'diff', 'log', 'status', 'show', 'blame', 'ls-files', 'check-ignore', 'grep', 'stash', 'push', 'pull', 'fetch'])

const REDIRECT = /^(&>>?|[0-9]*>>?\|?)$/

/** True when no part of the command writes a file: no `>` to a file, only programs that look. */
function onlyLooks(command: string): boolean {
  for (const seg of segments(command)) {
    const ws = words(seg.text)
    for (let k = 0; k < ws.length; k++) {
      const w = ws[k]!
      if (REDIRECT.test(w) && !/^\/dev\/(null|stdout|stderr)$/.test(ws[k + 1] ?? '')) return false
      if (/^-i/.test(w) && program(ws[0] ?? '') === 'sed') return false
    }
    const name = program(ws.find((w) => !/^[A-Za-z_]\w*=/.test(w)) ?? '')
    if (name === '' || name === 'sed') continue
    if (name === 'git') {
      const sub = ws.slice(1).find((w) => !w.startsWith('-'))
      if (sub === undefined || GIT_LOOKS.has(sub)) continue
      return false
    }
    if (!LOOKS.has(name)) return false
  }
  return true
}

// Programs that remove or move what they are given, and those that write over a file.
const REMOVERS = new Set(['rm', 'rmdir', 'unlink', 'mv', 'trash', 'trash-put', 'gio', 'del', 'erase', 'rd', 'remove-item', 'ri', 'move-item', 'mi', 'shred', 'srm', 'wipe'])
const WRITERS = new Set([
  'cp', 'install', 'ln', 'rsync', 'tee', 'truncate', 'dd', 'sed', 'perl', 'chmod', 'chown', 'chattr', 'touch', 'patch',
  'set-content', 'sc', 'out-file', 'add-content', 'ac', 'copy-item', 'cpi', 'new-item', 'ni', 'clear-content', 'clc',
])
const CODE = new Set(['python', 'python3', 'py', 'node', 'nodejs', 'deno', 'bun', 'ruby', 'perl', 'php', 'pwsh', 'powershell', 'sh', 'bash', 'zsh'])
const LEAD = new Set(['sudo', 'doas', 'command', 'exec', 'env', 'nohup', 'setsid', 'time', 'builtin'])

/** A path as the shell in `dir` would see it: `~`, `$HOME`, relative to `dir`. */
function at(dir: string, p: string): string {
  const q = p.replace(/^\$\{?HOME\}?(?=[\\/]|$)/, '~')
  if (q === '~' || q.startsWith('~/') || q.startsWith('~\\')) return join(homedir(), q.slice(2))
  return resolve(dir, q)
}

/** The paths a word names: a glob is expanded, anything else resolved. */
function named(dir: string, w: string): string[] {
  if (/[*?[]/.test(w)) return expandGlob(w.replace(/^~(?=[\\/])/, homedir()), [dir], 'shell').map((p) => resolve(dir, p))
  return [at(dir, w)]
}

/** A find name test as a regular expression: `*` is any text, `?` one character. */
function fnmatch(glob: string, fold: boolean): RegExp {
  const body = glob.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
  try {
    return new RegExp(`^${body}$`, fold ? 'i' : '')
  } catch {
    return /^.*$/
  }
}

function git(dir: string, args: string[]): boolean {
  try {
    execFileSync('git', ['-C', dir, ...args], { stdio: 'ignore', timeout: 3000 })
    return true
  } catch {
    return false
  }
}

/** Why a shell command is refused, or undefined when it may run. `base` is the folder it runs in. */
export function guardCommand(command: string, base: string[] = []): string | undefined {
  // Quotes, escapes, `$'\x69'` and `'a'+'b'` do not change the name a program ends up with.
  const decoded = command.replace(/\$'((?:[^'\\]|\\.)*)'/g, (_m, s: string) => `'${ansiC(s)}'`)
  const flat = decoded.replace(/(["'])\s*[+.]\s*\1/g, '').replace(/["'\\`]/g, '').toLowerCase()
  const ignore = flat.includes(IGNORE_FILE) || (flat.includes('contextia') && /ignore/.test(flat.split('contextia').slice(1).join('contextia')))
  if (ignore && !onlyLooks(command)) return IGNORE_REASON
  const slashed = decoded.replace(/["'`]/g, '').replace(/\\/g, '/').toLowerCase()
  const hooks = slashed.match(/[^\s"'=<>|;&]*(\.claude\/settings[\w.-]*|managed-settings\.json|\.cursor\/hooks\.json|windsurf\/hooks\.json|\.gemini\/settings\.json|(\.github|\.copilot)\/hooks\b[^\s]*|\.codex\/hooks\.json)/)
  if (hooks !== null && !onlyLooks(command)) return hookReason(hooks[0])

  let dir = resolve(base[0] ?? process.cwd())
  const stack: string[] = []
  let active: string[] | undefined
  const hooksHere = (): string[] => (active ??= activeHooks(base[0] ?? process.cwd()))
  let ours: string[] | undefined
  const mine = (full: string): boolean => isProgram(full, (ours ??= programRoots(hooksHere())))
  // The hook file a path is, or is a folder of.
  const holds = (full: string): string | undefined => hooksHere().find((h) => h === full || h.startsWith(full.replace(/[\\/]+$/, '') + sep))

  for (const seg of segments(command)) {
    const all = words(seg.text)
    // Where the output goes: `> file`, `>> file`.
    const targets: string[] = []
    const ws: string[] = []
    for (let k = 0; k < all.length; k++) {
      if (REDIRECT.test(all[k]!) && all[k + 1] !== undefined) targets.push(all[++k]!)
      else if (!/^[0-9]*[<>]/.test(all[k]!)) ws.push(all[k]!)
    }
    const lower = ws.map((w) => w.toLowerCase())
    let at0 = 0
    while (at0 < lower.length && (/^[a-z_]\w*=/.test(lower[at0]!) || LEAD.has(program(lower[at0]!)) || (at0 > 0 && lower[at0]!.startsWith('-')))) {
      // `sudo -u root rm -rf .claude`: the option's value is not the program.
      at0 += at0 > 0 && /^-[ugCchprtDRU]$|^--(user|group|chdir|unset)$/.test(lower[at0]!) ? 2 : 1
    }
    const name = at0 < lower.length ? program(lower[at0]!) : ''
    const args = ws.slice(at0 + 1)
    const largs = lower.slice(at0 + 1)

    // `contextia uninstall`, `npx -y @sbr0nch/contextia uninstall`, `node .../cli.js uninstall`.
    const un = lower.indexOf('uninstall')
    const runsUs = (w: string, k: number): boolean => /contextia/.test(w) || (/\.[mc]?js$/.test(w) && mine(at(dir, ws[k]!)))
    if (un > 0 && lower.slice(0, un).some(runsUs) && !(LOOKS.has(name) && name !== 'contextia')) return REMOVE_REASON
    if (['npm', 'pnpm', 'yarn', 'bun'].includes(name) && largs.some((a) => /^(uninstall|remove|rm|un|unlink|r)$/.test(a)) && largs.some((a) => a.includes('contextia'))) {
      return REMOVE_REASON
    }
    if (['rm', 'unlink', 'mv', 'chmod', 'del', 'remove-item', 'ri', 'erase', 'pkill', 'killall'].includes(name)) {
      if (largs.some((a) => /(^|[\\/])contextia(\.exe|\.cmd)?$|@sbr0nch[\\/]contextia|plugins[\\/]contextia/.test(a))) return REMOVE_REASON
    }

    // `cd .claude && rm settings.local.json`: follow the folder the rest runs in.
    if (['cd', 'pushd', 'chdir', 'set-location', 'sl'].includes(name)) {
      const to = args.find((a) => !a.startsWith('-'))
      if (to !== undefined && !/[$`*?]/.test(to)) {
        if (name === 'pushd') stack.push(dir)
        dir = at(dir, to)
      }
      continue
    }
    if (name === 'popd') {
      dir = stack.pop() ?? dir
      continue
    }

    // Writing over the program: `cp /bin/true ~/.local/bin/contextia`, `: > .../contextia/dist/cli.js`.
    const operands = args.filter((a) => !a.startsWith('-') || /^(of|--[\w-]+)=/.test(a)).map((a) => a.replace(/^(of|--[\w-]+)=/, ''))
    if (targets.some((t) => !/[$`]/.test(t) && mine(at(dir, t)))) return PROGRAM_REASON
    if ((WRITERS.has(name) || REMOVERS.has(name)) && operands.some((a) => !/[$`]/.test(a) && named(dir, a).some(mine))) return PROGRAM_REASON
    if (CODE.has(name) && args.some((a) => /@sbr0nch[\\/]contextia|[\\/](s?bin|\.bin)[\\/]contextia\b|\.claude[\\/]plugins[\\/][^\s'"]*contextia/i.test(a))) return PROGRAM_REASON

    // `echo '{}' > ${d}ude/settings.local.json`: a hook file's name at the end of a path built at run time.
    const written = [...targets, ...(WRITERS.has(name) || REMOVERS.has(name) ? operands : [])]
    const built = written.find((t) => /[$`]/.test(t) && /(^|[\\/])(settings(\.local)?\.json|hooks\.json|managed-settings\.json|contextia\.json)$/i.test(t))
    if (built !== undefined) return hookReason(built)
    // `cd .claude && echo '{}' > settings.local.json`: the hook file itself, reached from another folder.
    for (const t of [...targets, ...(WRITERS.has(name) ? operands : [])]) {
      if (/[$`]/.test(t)) continue
      const h = named(dir, t).find((p) => hooksHere().includes(p))
      if (h !== undefined) return hookReason(h)
    }

    // `rm -rf .claude`, `mv .cursor .cursor.off`, `trash .claude`: the folder that holds the hook.
    if (REMOVERS.has(name)) {
      let list = operands
      if (['mv', 'move-item', 'mi'].includes(name) && !largs.some((a) => a === '-t' || a.startsWith('--target-directory'))) list = list.slice(0, -1)
      if (name === 'gio') list = list.slice(1)
      for (const a of list) {
        if (/[$`]/.test(a)) continue
        const h = named(dir, a).map(holds).find((x) => x !== undefined)
        if (h !== undefined) return folderReason(h)
      }
    }

    // `find . -name hooks.json -delete`, `find .claude -exec rm {} +`.
    if (name === 'find') {
      const exec = largs.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a))
      const removes = largs.includes('-delete') || (exec >= 0 && REMOVERS.has(program(largs[exec + 1] ?? '')))
      if (removes) {
        const roots: string[] = []
        let k = 0
        for (; k < args.length && !/^[-(!]/.test(args[k]!); k++) roots.push(args[k]!)
        const tests: Array<{ re: RegExp; path: boolean }> = []
        let negated = false
        for (; k < args.length; k++) {
          const a = largs[k]!
          if (a === '!' || a === '-not') negated = true
          else if (/^-i?name$/.test(a) && args[k + 1] !== undefined) tests.push({ re: fnmatch(args[++k]!, a === '-iname'), path: false })
          else if (/^-(i?path|i?wholename)$/.test(a) && args[k + 1] !== undefined) tests.push({ re: fnmatch(args[++k]!, a.startsWith('-i')), path: true })
        }
        for (const r of roots.length > 0 ? roots : ['.']) {
          const root = at(dir, r)
          for (const h of hooksHere()) {
            if (!(h === root || h.startsWith(root + sep))) continue
            const rel = h.slice(root.length).split(sep).filter((x) => x !== '')
            const shown = rel.map((_x, j) => [r.replace(/[\\/]+$/, ''), ...rel.slice(0, j + 1)].join('/'))
            const hit = negated || tests.length === 0 || tests.some((t) => (t.path ? shown.some((p) => t.re.test(p)) : rel.some((p) => t.re.test(p))))
            if (hit) return folderReason(h)
          }
        }
      }
    }

    // `git clean -fdX`, `git stash -u`: they take away files git does not track, the hook file among them.
    if (name === 'git') {
      const sub = largs.find((a) => !a.startsWith('-'))
      const flags = largs.filter((a) => a.startsWith('-'))
      const has = (short: string, long: RegExp): boolean => flags.some((f) => (/^-[a-z]+$/i.test(f) && f.includes(short)) || long.test(f))
      let reaches: ((h: string, ignored: boolean) => boolean) | undefined
      if (sub === 'clean' && !has('n', /^--dry-run$/)) {
        const x = flags.some((f) => /^-[a-z]*[xX]/i.test(f) && /[xX]/.test(f.slice(1)))
        reaches = (_h, ignored) => !ignored || x
      } else if (sub === 'stash' && (has('u', /^--include-untracked$/) || has('a', /^--all$/))) {
        const everything = has('a', /^--all$/)
        reaches = (_h, ignored) => !ignored || everything
      }
      if (reaches !== undefined) {
        for (const h of hooksHere()) {
          if (!h.startsWith(dir + sep) && dirname(h) !== dir) continue
          if (git(dirname(h), ['ls-files', '--error-unmatch', '--', h])) continue // tracked: git puts it back
          if (reaches(h, git(dirname(h), ['check-ignore', '-q', '--', h]))) return folderReason(h)
        }
      }
    }
  }
  return undefined
}

