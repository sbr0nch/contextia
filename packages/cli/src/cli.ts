import { appendFileSync, createReadStream, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { asText } from './files.js'
import { allowedBy } from './allow.js'
import { createInterface } from 'node:readline'
import { hostname, userInfo } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import type { AddressInfo } from 'node:net'
import { redact, detectors, parseDictionaryCsv, compileDictionary, type Finding } from '@sbr0nch/contextia-engine'
import { configFor, detectAll, locate, maskValue, onePerSpan, type ScanOptions } from './core.js'
import { startProxy, createProxyServer, auditLines, type AuditEvent, type ProxyMode, type CustomRules, type OwnRules } from './proxy.js'
import { styleFor, contextLine } from './style.js'
import { ReportBuilder, formatReport, monthRange, validDay } from './report.js'
import { verifiedScan } from './scan-verify.js'

declare const __CONTEXTIA_VERSION__: string

// Don't crash when the reader closes the pipe early (e.g. `… | head`).
process.stdout.on('error', (err: NodeJS.ErrnoException) => {
  if (err.code === 'EPIPE') process.exit(0)
  throw err
})

const argv = process.argv.slice(2)
const command = argv[0] ?? 'help'
const flags = new Set(argv.filter((a) => a.startsWith('--')))
const paths = argv.slice(1).filter((a) => !a.startsWith('--'))
const opts: ScanOptions = { all: flags.has('--all'), personal: flags.has('--personal') }

const useColor = process.stdout.isTTY && !process.env['NO_COLOR']
// The styled views below are for a person at a terminal; every other reader keeps the plain lines.
const out = styleFor(process.stdout)
const err = styleFor(process.stderr)
const COLOR = { critical: '\x1b[31m', warning: '\x1b[33m', dim: '\x1b[2m', reset: '\x1b[0m' }
const paint = (code: string, s: string): string => (useColor ? code + s + COLOR.reset : s)

function flagValue(name: string): string | undefined {
  const eq = argv.find((a) => a.startsWith(name + '='))
  if (eq) return eq.slice(name.length + 1)
  const i = argv.indexOf(name)
  const next = argv[i + 1]
  if (i >= 0 && next !== undefined && !next.startsWith('--')) return next
  return undefined
}

// Directories a scan should never descend into. Scanning a dependency tree
// finds other people's fixtures, not your secrets, and buries the real hits.
const SKIP_DIRS = new Set(['node_modules', '.git', '.hg', '.svn', '.venv', 'dist', 'dist-firefox', 'coverage', '.next', 'build', 'vendor'])

// Binary-ish extensions: reading them as utf8 produces noise, not findings.
const SKIP_EXT = /\.(png|jpe?g|gif|webp|ico|svg|pdf|zip|gz|tgz|xz|7z|rar|mp[34]|mov|woff2?|ttf|eot|wasm|so|dylib|dll|exe|class|jar|pyc|lock)$/i

// Files in a scanned folder that a `.contextiaignore` lists: left out, as the agent hooks leave
// them, and counted for the summary. A file named on the command line is always scanned.
let leftOut = 0

// Dotfiles are read: `.env.production`, `.aws/credentials`, `.npmrc` and `.netrc`
// are where secrets live. A symlink to a file is read; a symlink to a directory
// is not followed, so a loop cannot trap the walk.
function walk(dir: string, out: string[], seen: Set<string> = new Set(), listed = false): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name)
    const dirLike = e.isDirectory()
    let fileLike = e.isFile()
    if (e.isSymbolicLink()) {
      try {
        fileLike = statSync(full).isFile()
      } catch {
        continue // dangling link
      }
    }
    if (dirLike) {
      if (!SKIP_DIRS.has(e.name)) walk(full, out, seen, listed || allowedBy(realpathSync(full), true) !== undefined)
    } else if (fileLike && !SKIP_EXT.test(e.name)) {
      // the same file under two names (a symlink inside the tree) is read once
      const real = realpathSync(full)
      if (seen.has(real)) continue
      seen.add(real)
      if (listed || allowedBy(real) !== undefined) leftOut++
      else out.push(full)
    }
  }
}

/** The line that says how many files a `.contextiaignore` kept out of the scan, or ''. */
function leftOutNote(): string {
  if (leftOut === 0) return ''
  return `${leftOut} file${leftOut === 1 ? '' : 's'} in the folders scanned ${leftOut === 1 ? 'was' : 'were'} left out: a .contextiaignore lists ${leftOut === 1 ? 'it' : 'them'}.`
}

/**
 * Resolve the paths given on the command line to readable files.
 *
 * Directories are walked, because `contextia scan .` and `contextia scan src/`
 * are the documented usage and used to die on an EISDIR stack trace while still
 * exiting 0, which in a pre-commit hook or CI reads as "nothing found".
 * Anything unreadable is now reported and exits non-zero.
 */
function inputs(): Array<{ name: string; text: string }> {
  if (paths.length === 0) return [{ name: '(stdin)', text: readFileSync(0, 'utf8') }]
  const files: string[] = []
  for (const p of paths) {
    let st
    try {
      st = statSync(p)
    } catch {
      process.stderr.write(`contextia: cannot read ${p}\n`)
      process.exit(2)
    }
    if (st.isDirectory()) walk(p, files)
    else files.push(p)
  }
  const out: Array<{ name: string; text: string }> = []
  for (const f of files) {
    let bytes: Buffer
    try {
      bytes = readFileSync(f)
    } catch {
      process.stderr.write(`contextia: cannot read ${f}\n`)
      process.exit(2)
    }
    // UTF-16 (a file saved by PowerShell or Notepad) is decoded. Other bytes with a NUL in the
    // first 8000 are a binary file (git's own test): an image or an archive a hook or a CI job
    // passed by name. Read as text it gives noise, not findings.
    const { text, binary } = asText(bytes)
    if (binary) continue
    out.push({ name: f, text })
  }
  return out
}

function cmdScan(): void {
  if (flags.has('--verify') || flags.has('--only-live')) return cmdScanVerify()
  const config = configFor(opts)
  const json = flags.has('--json')
  if (!json && out.on) return scanStyled(config)
  const rows: Array<Record<string, unknown>> = []
  let total = 0
  for (const { name, text } of inputs()) {
    for (const f of locate(text, detectAll(text, config))) {
      total++
      if (json) {
        rows.push({ file: name, line: f.line, col: f.col, type: f.type, severity: f.severity, preview: maskValue(f.match), rationale: f.rationale })
      } else {
        const loc = paint(COLOR.dim, `${name}:${f.line}:${f.col}`)
        const sev = paint(f.severity === 'critical' ? COLOR.critical : COLOR.warning, f.severity.padEnd(8))
        process.stdout.write(`${loc}  ${sev} ${f.type.padEnd(24)} ${maskValue(f.match)}\n`)
        if (flags.has('--explain')) process.stdout.write(`${paint(COLOR.dim, '          why:')} ${f.rationale}\n`)
      }
    }
  }
  if (json) process.stdout.write(JSON.stringify(rows, null, 2) + '\n')
  else process.stderr.write(`\n${total} secret${total === 1 ? '' : 's'} found\n`)
  if (leftOut > 0) process.stderr.write(`${leftOutNote()}\n`)
  // Not process.exit(): stdout may be a pipe, which is written asynchronously, and
  // exiting here cut a large --json output at 65,536 bytes. Let the stream drain.
  process.exitCode = total > 0 ? 1 : 0
}

// `contextia scan` at a terminal: grouped by file, each finding on the line it sits on with
// the value masked and highlighted, and what to do next. Same findings, same exit code.
function scanStyled(config: ReturnType<typeof configFor>): void {
  const files = inputs()
  const w = (line = ''): void => void process.stdout.write(line + '\n')
  const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
  w(`${out.chip()} ${out.dim(`scan · ${plural(files.length, 'file')} · contextia ${__CONTEXTIA_VERSION__}`)}`)
  let total = 0
  const hit: string[] = []
  for (const { name, text } of files) {
    const found = locate(text, detectAll(text, config))
    if (found.length === 0) continue
    hit.push(name)
    w()
    w(out.bold(name))
    for (const f of found) {
      total++
      const at = `${f.line}:${f.col}`.padStart(7)
      const sev = f.severity === 'critical' ? out.crit('critical') : out.dim('warning ')
      w(`${out.dim(at)}  ${sev}  ${out.bold(f.label)}`)
      const [before, middle, after] = contextLine(text, f.start, f.end, maskValue(f.match))
      w(`         ${out.dim(before)}${out.found(middle)}${out.dim(after)}`)
      if (flags.has('--explain')) w(`         ${out.dim(`why: ${f.rationale}`)}`)
    }
  }
  w()
  if (total === 0) {
    w(`${out.ok('No secrets found.')} ${out.dim('Nothing was sent anywhere: the scan ran on this machine.')}`)
  } else {
    w(`${out.bold(`${plural(total, 'secret')} in ${plural(hit.length, 'file')}.`)} ${out.dim('Nothing was sent anywhere: the scan ran on this machine.')}`)
    const only = hit.length === 1 ? hit[0]! : undefined
    if (only !== undefined && only !== '(stdin)') {
      const clean = only.replace(/(\.[^./]+)?$/, (ext) => `.clean${ext}`)
      w(`${out.dim('A copy without them:')} contextia redact ${only} > ${clean}`)
    }
  }
  if (leftOut > 0) w(out.dim(leftOutNote()))
  process.exitCode = total > 0 ? 1 : 0
}

// --- scan --verify -----------------------------------------------------------------------
// The one scan path that makes requests, and only when asked: each credential found goes to its
// own provider's API, nowhere else (src/verify.ts). Output and exit codes: src/scan-verify.ts.
function cmdScanVerify(): void {
  const files = inputs()
  if (leftOut > 0) process.stderr.write(`${leftOutNote()}\n`)
  verifiedScan({
    files,
    config: configFor(opts),
    json: flags.has('--json'),
    explain: flags.has('--explain'),
    onlyLive: flags.has('--only-live'),
    style: out,
    version: __CONTEXTIA_VERSION__,
    onePerSpan,
    verify: { userAgent: `contextia/${__CONTEXTIA_VERSION__}` },
    stdout: (s) => void process.stdout.write(s),
    stderr: (s) => void process.stderr.write(s),
    progress: err.on && !flags.has('--json') ? (s) => void process.stderr.write(`${err.dim(s)}\n`) : undefined,
  }).then(
    (code) => {
      process.exitCode = code
    },
    (e: Error) => {
      process.stderr.write(`contextia: --verify failed: ${e.message}\n`)
      process.exit(2)
    },
  )
}

function cmdRedact(): void {
  const config = configFor(opts)
  for (const { text } of inputs()) {
    process.stdout.write(redact(text, detectAll(text, config)))
  }
}

function validMode(mode: string): mode is ProxyMode {
  if (['warn', 'redact', 'block'].includes(mode)) return true
  process.stderr.write(`contextia: invalid --mode '${mode}' (use warn | redact | block)\n`)
  process.exit(2)
}

function parseCustom(ruleFile: string | undefined): CustomRules | undefined {
  if (!ruleFile) return undefined
  try {
    const parsed = JSON.parse(readFileSync(ruleFile, 'utf8')) as { values?: unknown; patterns?: unknown }
    return {
      values: Array.isArray(parsed.values) ? (parsed.values as string[]) : [],
      patterns: Array.isArray(parsed.patterns) ? (parsed.patterns as string[]) : [],
    }
  } catch {
    process.stderr.write(`contextia: cannot read --redact-file ${ruleFile} (expected JSON { "values": [], "patterns": [] })\n`)
    process.exit(2)
  }
}

/**
 * --dictionary: a CSV of names to redact as well (customers, projects, people), one per line:
 * name;category;fuzzy. Read here, once; lines that cannot be used are counted on stderr.
 */
function ownRules(ruleFile: string | undefined, dictionaryFile: string | undefined): OwnRules | undefined {
  const custom = parseCustom(ruleFile)
  if (!dictionaryFile) return custom
  let csv: string
  try {
    csv = readFileSync(dictionaryFile, 'utf8')
  } catch {
    process.stderr.write(`contextia: cannot read --dictionary ${dictionaryFile}\n`)
    process.exit(2)
  }
  const { entries, errors } = parseDictionaryCsv(csv)
  if (errors.length) process.stderr.write(`contextia: --dictionary: ${errors.length} line${errors.length === 1 ? '' : 's'} left out (${errors[0]})\n`)
  return { ...(custom ?? { values: [], patterns: [] }), dictionary: compileDictionary(entries) }
}

/**
 * --events-file: every catch, as one JSON line of counts (never the value), appended for a log
 * agent to ship to a SIEM. Checked once at start, so a path that cannot be written stops here.
 */
function eventsWriter(file: string | undefined): ((events: AuditEvent[]) => void) | undefined {
  if (file === undefined) return undefined
  let user = ''
  try {
    user = userInfo().username
  } catch {
    // no user name on this system (a container without a passwd entry)
  }
  const who = { version: __CONTEXTIA_VERSION__, host: hostname(), user }
  const write = (text: string): void => appendFileSync(file, text, { mode: 0o600 })
  try {
    write('')
  } catch (e) {
    process.stderr.write(`contextia: cannot write --events-file ${file}: ${(e as Error).message}\n`)
    process.exit(2)
  }
  return (events) => {
    try {
      write(auditLines(events, who))
    } catch (e) {
      process.stderr.write(`contextia: cannot write --events-file ${file}: ${(e as Error).message}\n`)
    }
  }
}

function findingLogger(mode: ProxyMode): (f: Finding[], info: { path: string }) => void {
  return (f, info) => {
    const verb = mode === 'block' ? 'BLOCKED' : mode === 'redact' ? 'redacted' : 'flagged'
    const types = [...new Set(f.map((x) => x.type))].join(', ')
    if (!err.on) {
      process.stderr.write(`contextia: ${verb} ${f.length} secret(s) on ${info.path}: ${types}\n`)
      return
    }
    // one line per request, readable at a glance while the agent works
    const time = new Date().toTimeString().slice(0, 8)
    const tag = mode === 'block' ? err.crit(' BLOCKED ') : mode === 'redact' ? err.found(' redacted ') : err.dim(' flagged ')
    const n = `${f.length} secret${f.length === 1 ? '' : 's'}`
    process.stderr.write(`${err.dim(time)} ${tag} ${err.bold(n.padEnd(10))} ${err.dim(info.path)}  ${types}\n`)
  }
}

function validPort(raw: string | undefined): number {
  const text = raw ?? '8787'
  const n = Number(text)
  if (text.trim() !== '' && Number.isInteger(n) && n >= 0 && n <= 65535) return n
  process.stderr.write(`contextia: invalid --port '${text}' (use a whole number from 0 to 65535)\n`)
  process.exit(2)
}

function cmdProxy(): void {
  const mode = flagValue('--mode') ?? 'redact'
  if (!validMode(mode)) return
  const port = validPort(flagValue('--port'))
  const server = startProxy({
    port,
    mode,
    host: flagValue('--host'),
    upstream: flagValue('--upstream'),
    all: flags.has('--all'),
    personal: flags.has('--personal'),
    custom: ownRules(flagValue('--redact-file'), flagValue('--dictionary')),
    reversible: flags.has('--reversible'),
    signature: !flags.has('--no-signature'),
    onFinding: findingLogger(mode),
    onEvents: eventsWriter(flagValue('--events-file')),
  })
  // listen() reports a taken port as an 'error' event; unhandled, it was a stack trace.
  server.on('error', (err: NodeJS.ErrnoException) => {
    const why =
      err.code === 'EADDRINUSE'
        ? `port ${port} is already in use. Pick another with --port, or stop what is using it.`
        : err.code === 'EACCES'
          ? `not allowed to listen on port ${port}. Use a port above 1023, or run with the right permissions.`
          : `cannot listen on port ${port}: ${err.message}`
    process.stderr.write(`contextia: ${why}\n`)
    process.exit(1)
  })
}

// `contextia run [opts] [--] <cmd>`: start the proxy on an ephemeral port, point
// the child's ANTHROPIC/OPENAI base URL at it, and run the agent, with no manual setup.
// The `--` separator is optional: PowerShell strips a bare `--`, so we parse the
// known run-options and treat the first non-option token as the command.
function cmdRun(): void {
  const rest = argv.slice(1) // tokens after `run`
  let mode = 'redact'
  let all = false
  let personal = false
  let reversible = false
  let signature = true
  let upstream: string | undefined
  let redactFile: string | undefined
  let dictionaryFile: string | undefined
  let eventsFile: string | undefined
  let i = 0
  for (; i < rest.length; i++) {
    const a = rest[i] as string
    if (a === '--') { i++; break } // explicit separator: command starts after it
    if (a === '--all') { all = true; continue }
    if (a === '--personal') { personal = true; continue }
    if (a === '--reversible') { reversible = true; continue }
    if (a === '--no-signature') { signature = false; continue }
    const valued = (name: string): string | undefined =>
      a === name ? rest[++i] : a.startsWith(name + '=') ? a.slice(name.length + 1) : undefined
    const m = valued('--mode'); if (m !== undefined) { mode = m; continue }
    const u = valued('--upstream'); if (u !== undefined) { upstream = u; continue }
    const r = valued('--redact-file'); if (r !== undefined) { redactFile = r; continue }
    const d = valued('--dictionary'); if (d !== undefined) { dictionaryFile = d; continue }
    const ev = valued('--events-file'); if (ev !== undefined) { eventsFile = ev; continue }
    if (a.startsWith('--')) { process.stderr.write(`contextia: unknown option '${a}' for run\n`); process.exit(2) }
    break // first non-option token: the command to launch
  }
  const cmd = rest[i]
  const cmdArgs = rest.slice(i + 1)
  if (!cmd) {
    process.stderr.write('contextia: usage: contextia run [--mode m] [--all] [--personal] [--reversible] [--no-signature] [--redact-file p] [--dictionary p] [--events-file p] [--] <command> [args...]\n')
    process.exit(2)
  }
  if (!validMode(mode)) return

  const server = createProxyServer({
    port: 0,
    mode,
    upstream,
    all,
    personal,
    custom: ownRules(redactFile, dictionaryFile),
    reversible,
    signature,
    onFinding: findingLogger(mode),
    onEvents: eventsWriter(eventsFile),
  })
  server.listen(0, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    if (err.on) {
      const what = mode === 'block' ? 'blocked' : mode === 'redact' ? 'redacted' : 'flagged'
      process.stderr.write(`${err.chip()} ${err.dim('guarding')} ${err.bold([cmd, ...cmdArgs].join(' '))} ${err.dim(`· secrets are ${what} before they leave this machine`)}\n`)
    } else process.stderr.write(`contextia: guarding (mode=${mode}) → ${cmd} ${cmdArgs.join(' ')}\n`)
    const child = spawn(cmd, cmdArgs, {
      stdio: 'inherit',
      env: { ...process.env, ANTHROPIC_BASE_URL: url, OPENAI_BASE_URL: url, OPENAI_API_BASE: url },
    })
    const stop = (): void => { child.kill('SIGTERM') }
    process.on('SIGINT', stop)
    process.on('SIGTERM', stop)
    child.on('error', (e) => {
      server.close()
      process.stderr.write(`contextia: cannot launch '${cmd}': ${e.message}\n`)
      process.exit(127)
    })
    child.on('exit', (code, signal) => {
      server.close()
      process.exit(signal ? 1 : code ?? 0)
    })
  })
}

/** report: a summary of an --events-file, for a person who does not run a SIEM. */
async function cmdReport(): Promise<void> {
  const VALUE_FLAGS = new Set(['--month', '--since', '--until'])
  const files: string[] = []
  const rest = argv.slice(1)
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i] as string
    if (VALUE_FLAGS.has(a)) i++
    else if (!a.startsWith('--')) files.push(a)
  }
  const fail = (msg: string): never => {
    process.stderr.write(`contextia: ${msg}\n`)
    process.exit(2)
  }
  const month = flagValue('--month')
  let since = flagValue('--since')
  let until = flagValue('--until')
  if (month !== undefined) {
    if (since !== undefined || until !== undefined) fail('use --month or --since/--until, not both')
    const range = monthRange(month)
    if (range === null) fail(`--month wants YYYY-MM, got '${month}'`)
    ;({ since, until } = range as { since: string; until: string })
  }
  for (const [name, v] of [['--since', since], ['--until', until]] as const) {
    if (v !== undefined && !validDay(v)) fail(`${name} wants a day as YYYY-MM-DD, got '${v}'`)
  }
  if (since !== undefined && until !== undefined && since > until) fail('--since is after --until')
  for (const f of files) {
    try {
      if (!statSync(f).isFile()) fail(`${f} is not a file`)
    } catch (e) {
      fail(`cannot read ${f}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`)
    }
  }
  if (files.length === 0 && process.stdin.isTTY) fail('report reads an --events-file: give its path, or pipe it in')

  const builder = new ReportBuilder({ since, until })
  const sources = files.length ? files.map((f) => createReadStream(f, { encoding: 'utf8' })) : [process.stdin]
  for (const input of sources) {
    for await (const line of createInterface({ input, crlfDelay: Infinity })) builder.add(line)
  }
  const report = builder.result()
  if (flags.has('--json')) {
    const { byUser, ...shared } = report
    const body = { since: since ?? null, until: until ?? null, ...shared, ...(flags.has('--per-user') ? { byUser } : {}) }
    process.stdout.write(JSON.stringify(body, null, 2) + '\n')
    return
  }
  const period = month ?? (since !== undefined || until !== undefined ? `${since ?? 'start'} to ${until ?? 'today'}` : 'all of the file')
  process.stdout.write(formatReport(report, period, flags.has('--per-user')))
}

function cmdList(): void {
  for (const d of detectors) {
    const sev = paint(d.severity === 'critical' ? COLOR.critical : COLOR.warning, d.severity.padEnd(8))
    process.stdout.write(`${sev} ${d.id.padEnd(24)} ${d.defaultEnabled ? 'on ' : 'off'}  ${d.label}\n`)
  }
}

function cmdVersion(): void {
  process.stdout.write(`contextia ${__CONTEXTIA_VERSION__}\n`)
}

// ---- Coding agents: hook, install, uninstall -----------------------------------------------
// The code lives in hook.ts and install.ts and is loaded only for these commands. `contextia
// hook` normally starts in main.ts, which skips loading this file; this path serves a direct
// import of cli.ts.

async function cmdHook(): Promise<void> {
  const { runHook } = await import('./hook.js')
  await runHook(argv[1])
}

// `contextia check`: the code is in exposure.ts, loaded only for this command.
async function cmdCheck(): Promise<void> {
  const [{ runCheck }, { currentLaunch, defaultEnv }] = await Promise.all([import('./exposure.js'), import('./install.js')])
  process.exitCode = await runCheck(argv.slice(1), {
    version: __CONTEXTIA_VERSION__,
    env: defaultEnv(),
    launch: currentLaunch(),
    stdout: (s) => void process.stdout.write(s),
    stderr: (s) => void process.stderr.write(s),
    style: out,
    errStyle: err,
    verify: { userAgent: `contextia/${__CONTEXTIA_VERSION__}` },
  })
}

async function cmdInstall(action: 'install' | 'uninstall'): Promise<void> {
  const { runInstall } = await import('./install.js')
  process.exitCode = runInstall(action, argv.slice(1))
}

const AGENT_HELP = `  install [tool...]    Add Contextia's hook to every coding agent found on this
                       computer, or to the tools named: claude, cursor,
                       windsurf, gemini, copilot, codex (--project for this
                       repository only; --list shows what is where)
  uninstall [tool...]  Take the hook out again: wherever it is, or from the
                       tools named
  hook <tool>          What an agent runs before a prompt, file read or
                       command; you never type it. Blocks a secret
  check [export.zip]   Which keys an AI has already seen in the chats saved on
                       this computer (or in a chatgpt.com or claude.ai export),
                       and which ones your agents can open: credential files,
                       SSH keys, shell files, environment (--verify, --all, --json)
`

const AGENT_EXAMPLES = `
  # Coding agents: check prompts and the files they read (see docs/AGENTS.md)
  contextia install                                 # every agent on this computer
  contextia install cursor                          # or name one
  contextia install --list                          # what is installed where
  contextia check                                   # what an AI has already seen
`

// ---- end of coding agents ------------------------------------------------------------------

// What most people need. Everything else is in `contextia help all`.
function cmdShortHelp(): void {
  process.stdout.write(`contextia ${__CONTEXTIA_VERSION__}: keep secrets out of AI, from the terminal

Coding agents (Claude Code, Cursor, Windsurf, Gemini CLI, Copilot, Codex):
  contextia install            Check every prompt, file read and command of the
                               agents on this computer. Run it once; that's all.
  contextia install --list     What is installed where
  contextia uninstall          Take it out again

This computer:
  contextia check              Which keys an AI has already seen in your saved
                               chats, and which ones your agents can open

Files and text:
  contextia scan [files...]    Find secrets (or pipe text in); exits 1 if any
  contextia scan --verify .    ...and ask each key's provider if it still works
  contextia redact <file>      Print it with secrets replaced by placeholders

Everything runs on your computer and sends nothing, except --verify.

More commands (run, proxy, report, list) and every option: contextia help all
`)
}

function cmdHelp(): void {
  process.stdout.write(`contextia ${__CONTEXTIA_VERSION__}: keep secrets out of AI, from the terminal

Usage:
  contextia <command> [options]

Commands:
  scan [files...]      Scan files (or stdin) for secrets; exits 1 if any are found
  redact [files...]    Print the input with secrets replaced by placeholder tokens
  proxy                Run a local proxy that scans/redacts/blocks what your AI
                       agent sends to the LLM (the AI-DLP surface for the terminal)
  run -- <cmd>         Launch a command (an AI agent) with the proxy already wired
                       in, no manual base-URL setup. e.g. contextia run -- claude
  report [files...]    Summarize an --events-file: secrets found, blocked,
                       redacted or sent anyway, by detector and site
  list                 List the available detectors
${AGENT_HELP}  version              Print the version
  help [all]           The short help, or this one

Options:
  --all                Also enable the warning detectors (off by default)
  --personal           Also enable the personal-data detectors: emails, phone
                       numbers, IBANs, cards, identity and tax numbers
  --json               (scan) machine-readable output
  --explain            (scan) print why each match was flagged
  --verify             (scan) ask each key's own provider whether it still works:
                       live, not live or unknown. Off by default: only with it
                       does scan send anything, each key to its provider's API
  --only-live          (scan) --verify, then list only the live keys; exit 1
                       only when one is live
  --mode <m>           (proxy) warn | redact | block        (default: redact)
  --port <n>           (proxy) listen port                  (default: 8787)
  --host <h>           (proxy) interface to bind            (default: 127.0.0.1)
                       Loopback by default. Any other value exposes your prompts
                       and the stats dashboard to the network.
  --upstream <url>     (proxy) force upstream API base URL  (default: auto)
  --redact-file <p>    (proxy) JSON { "values": [], "patterns": [] } of your own
                       data to always redact, on top of detected secrets
  --dictionary <p>     (proxy) CSV of names to redact too (customers, projects,
                       people): name;category;fuzzy, one per line
  --reversible         (proxy, redact mode) restore the original values in the
                       LLM's response via a local vault, as it streams
  --no-signature       (proxy, redact mode) don't prepend the one-line
                       "redacted by Contextia" note to redacted requests
  --events-file <p>    (proxy) append every catch, the proxy's and the browser
                       extension's, as one JSON line of counts (never the
                       value) for a log agent to send to your SIEM
  --month <YYYY-MM>    (report) only that month (UTC)
  --since <day>        (report) from that day, YYYY-MM-DD (UTC)
  --until <day>        (report) to that day, included
  --per-user           (report) also counts per person; check first that your
                       rules on workplace monitoring allow it

Examples:
  contextia scan .env src/                       # check files for secrets
  git diff | contextia scan                      # check a diff in a pre-commit hook
  contextia redact server.log > clean.log        # share a log without credentials
  contextia scan --verify .                      # which keys found still work
  contextia report --month 2026-12 events.jsonl  # what was caught this month

  # AI-DLP: wrap your agent so secrets are redacted before requests leave (one step)
  contextia run -- claude
  contextia run --mode block -- cursor              # or hard-block on a secret

  # …or run the proxy yourself and point an agent at it manually
  contextia proxy --mode redact
  ANTHROPIC_BASE_URL=http://localhost:8787 claude
  #   live stats at http://localhost:8787/__contextia
${AGENT_EXAMPLES}
Everything runs locally. No network requests beyond forwarding the agent's own
request to the LLM API it was already calling, and, only with --verify (scan,
check),
asking each key's provider about that key.
`)
}

// `contextia proxy --help` prints the help rather than starting a proxy. After `--` the words
// are the agent's (`contextia run -- claude --help`), and install has a help of its own.
const own = argv.indexOf('--') === -1 ? argv : argv.slice(0, argv.indexOf('--'))
const wantsHelp = !['hook', 'install', 'uninstall', 'check'].includes(command) && (own.includes('--help') || own.includes('-h'))

if (command === 'version' || flags.has('--version') || argv.includes('-v')) {
  cmdVersion()
} else if (wantsHelp) {
  // `contextia scan --help` wants the options; a bare `contextia --help` the short version.
  if (['scan', 'redact', 'proxy', 'run', 'report', 'list'].includes(command)) cmdHelp()
  else cmdShortHelp()
} else {
  switch (command) {
    case 'scan':
      cmdScan()
      break
    case 'redact':
      cmdRedact()
      break
    case 'proxy':
      cmdProxy()
      break
    case 'run':
      cmdRun()
      break
    case 'report':
      cmdReport().catch((e: Error) => {
        process.stderr.write(`contextia: report failed: ${e.message}\n`)
        process.exit(2)
      })
      break
    case 'list':
      cmdList()
      break
    case 'hook':
      // Exit 2 on a failure to load: hosts read it as a block, and any other code lets the action through.
      cmdHook().catch((e: Error) => {
        process.stderr.write(`Contextia could not start its hook (${e.message}), so the action was blocked rather than let through unchecked.\n`, () => process.exit(2))
      })
      break
    case 'check':
      cmdCheck().catch((e: Error) => {
        process.stderr.write(`contextia: check failed: ${e.message}\n`)
        process.exit(2)
      })
      break
    case 'install':
    case 'uninstall':
      cmdInstall(command).catch((e: Error) => {
        process.stderr.write(`contextia: ${command} failed: ${e.message}\n`)
        process.exit(2)
      })
      break
    case 'help':
    case '--help':
    case '-h':
      if (argv[1] === 'all') cmdHelp()
      else cmdShortHelp()
      break
    default:
      // Help for a typo would exit 0, and in a pre-commit hook that reads as clean.
      process.stderr.write(`contextia: unknown command '${command}'. Run 'contextia help' for the list.\n`)
      process.exit(2)
  }
}
