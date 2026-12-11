#!/usr/bin/env node
// Run the commands the documentation tells people to run.
//
//   npm run test:docs
//
// Three of the defects found on the day this was written came from the docs
// rather than the code: `contextia scan .` died on a stack trace and exited 0,
// the plugin update instructions left users on the old version, and the slash
// commands do not exist in two environments out of three. None of that is
// caught by testing functions, because the failure is in the promise, not the
// implementation.
//
// This covers the CLI, which is the part a script can actually execute. The
// rest is prose and still needs a human to try it.

import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cliCommand, cliLabel } from '../packages/cli/cli-command.mjs'

// CONTEXTIA_BIN=<file> runs every check against a standalone binary instead of dist/cli.js.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const results = []
function check(name, fn) {
  try {
    fn()
    results.push([true, name, ''])
  } catch (e) {
    results.push([false, name, e.message.split('\n')[0]])
  }
}

function run(args, opts = {}) {
  try {
    const stdout = execFileSync(...cliCommand(args), {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      input: opts.input ?? '',
      cwd: opts.cwd ?? root,
    })
    return { code: 0, stdout }
  } catch (e) {
    return { code: e.status ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' }
  }
}

const assert = (cond, msg) => {
  if (!cond) throw new Error(msg)
}

// A throwaway tree with one planted secret and one clean file.
const box = mkdtempSync(join(tmpdir(), 'contextia-docs-'))
mkdirSync(join(box, 'src'), { recursive: true })
writeFileSync(join(box, '.env'), 'API_KEY=sk_live_abcd1234efgh5678\n')
writeFileSync(join(box, 'src/clean.ts'), 'export const answer = 42\n')
writeFileSync(join(box, 'src/leak.ts'), 'const key = "AKIAIOSFODNN7EXAMPLE"\n')

try {
  // README: `contextia scan .env src/`
  check('scan accepts a file and a directory together', () => {
    const r = run(['scan', '.env', 'src/'], { cwd: box })
    assert(r.code === 1, `expected exit 1 with findings, got ${r.code}`)
    assert(!/at Object|EISDIR|node:fs/.test(r.stderr ?? ''), 'crashed with a stack trace')
  })

  // A clean tree must exit 0, or the hook is useless as a gate.
  check('scan of a clean directory exits 0', () => {
    const clean = mkdtempSync(join(tmpdir(), 'contextia-clean-'))
    writeFileSync(join(clean, 'ok.ts'), 'export const a = 1\n')
    const r = run(['scan', clean])
    rmSync(clean, { recursive: true, force: true })
    assert(r.code === 0, `expected exit 0, got ${r.code}`)
  })

  check('scan of a directory finds the planted secret', () => {
    const r = run(['scan', 'src'], { cwd: box })
    assert(/aws_access_key_id/.test(r.stdout), 'did not report the planted key')
  })

  check('an unreadable path exits 2 rather than pretending it is clean', () => {
    const r = run(['scan', join(box, 'does-not-exist')])
    assert(r.code === 2, `expected exit 2, got ${r.code}`)
  })

  // README: `git diff | contextia scan`
  check('scan reads stdin', () => {
    const r = run(['scan'], { input: '+const k = "AKIAIOSFODNN7EXAMPLE"\n' })
    assert(r.code === 1, `expected exit 1, got ${r.code}`)
    assert(/aws_access_key_id/.test(r.stdout), 'missed the key on stdin')
  })

  // README: `contextia scan --json`
  check('scan --json emits parseable JSON', () => {
    const r = run(['scan', '--json', 'src/leak.ts'], { cwd: box })
    const rows = JSON.parse(r.stdout)
    assert(Array.isArray(rows) && rows.length > 0, 'no rows')
    assert(rows.every((x) => x.file && x.type && x.line), 'a row is missing fields')
  })

  // README: `contextia scan --explain`
  check('scan --explain prints a reason per finding', () => {
    const r = run(['scan', '--explain', 'src/leak.ts'], { cwd: box })
    assert(/why:/.test(r.stdout), 'no explanation printed')
  })

  // contextia help: `contextia scan --verify .`. An AWS key ID with no secret beside it
  // cannot be checked, so nothing is sent: the finding is unknown and the exit code is the
  // scan's. With --only-live nothing is listed and the exit is 0. (Requests themselves are
  // tested in packages/cli/test/verify-process.test.ts, where a spy answers them.)
  check('scan --verify marks a key it cannot check as unknown; --only-live then exits 0', () => {
    const r = run(['scan', '--verify', 'src/leak.ts'], { cwd: box })
    assert(r.code === 1, `expected exit 1, got ${r.code}`)
    assert(/aws_access_key_id .* unknown: no AWS secret access key found next to this key ID/.test(r.stdout), r.stdout)
    const live = run(['scan', '--only-live', 'src/leak.ts'], { cwd: box })
    assert(live.code === 0 && live.stdout === '', `exited ${live.code}: ${live.stdout}`)
  })

  // README: `contextia redact server.log > clean.log`
  check('redact removes the secret and keeps the rest', () => {
    const r = run(['redact', 'src/leak.ts'], { cwd: box })
    assert(!r.stdout.includes('AKIAIOSFODNN7EXAMPLE'), 'the secret survived redaction')
    assert(r.stdout.includes('const key'), 'the surrounding text was lost')
  })

  // --json is what a CI step parses. It must stay valid for a clean tree, and for
  // file names a shell happily creates.
  check('scan --json stays valid JSON: empty on a clean tree, and with hostile file names', () => {
    const clean = run(['scan', '--json', 'src/clean.ts'], { cwd: box })
    assert(clean.code === 0 && JSON.parse(clean.stdout).length === 0, 'a clean scan did not print []')
    const odd = mkdtempSync(join(tmpdir(), 'contextia-odd-'))
    try {
      // Windows cannot create a file called with a quote, a newline, a tab or a backslash:
      // those names are not proven there, and said so in the result.
      const names =
        process.platform === 'win32'
          ? ['caf\u00e9 \ud83d\ude00.txt', 'with space.txt', 'semi;colon,comma.txt']
          : ['a "quoted" name.txt', 'new\nline.txt', 'tab\there.txt', 'caf\u00e9 \ud83d\ude00.txt', 'back\\slash.txt']
      for (const n of names) writeFileSync(join(odd, n), 'k = "AKIAIOSFODNN7EXAMPLE"\n')
      const r = run(['scan', '--json', '.'], { cwd: odd })
      const rows = JSON.parse(r.stdout)
      assert(r.code === 1 && rows.length === names.length, `expected ${names.length} rows, got ${rows.length}`)
      for (const n of names) assert(rows.some((x) => x.file.replace(/\\/g, '/') === './' + n || x.file === n), `file name lost: ${JSON.stringify(n)}`)
      assert(rows.every((x) => x.preview && !x.preview.includes('AKIAIOSFODNN7EXAMPLE')), 'a preview carries the whole key')
    } finally {
      rmSync(odd, { recursive: true, force: true })
    }
  })

  // A pre-commit hook and the GitHub Action pass every changed file by name, images and archives
  // included. A file with a NUL byte near its start is binary: skipped, not read as text.
  check('scan skips a binary file named on the command line, and still reads the text one', () => {
    const bin = join(box, 'logo.bin')
    writeFileSync(bin, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x00]), Buffer.from('AKIAIOSFODNN7EXAMPLE')]))
    try {
      const r = run(['scan', '--json', 'logo.bin', 'src/leak.ts'], { cwd: box })
      const rows = JSON.parse(r.stdout)
      assert(r.code === 1 && rows.length === 1 && rows[0].file === 'src/leak.ts', `got ${r.stdout}`)
      assert(run(['scan', 'logo.bin'], { cwd: box }).code === 0, 'a binary file alone did not exit 0')
    } finally {
      rmSync(bin, { force: true })
    }
  })

  // PowerShell's `>` and Notepad save UTF-16: every other byte is NUL, which is not a binary file.
  check('scan reads a UTF-16 file, with and without a byte-order mark', () => {
    const files = { 'u16le.env': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('KEY=AKIAZ7Q4N2RXWB5KJ3TL\n', 'utf16le')]), 'u16bare.env': Buffer.from('KEY=AKIAZ7Q4N2RXWB5KJ3TL\n', 'utf16le') }
    try {
      for (const [name, bytes] of Object.entries(files)) {
        writeFileSync(join(box, name), bytes)
        const r = run(['scan', '--json', name], { cwd: box })
        assert(r.code === 1 && JSON.parse(r.stdout).length === 1, `${name}: got ${r.code} ${r.stdout}`)
      }
    } finally {
      for (const name of Object.keys(files)) rmSync(join(box, name), { force: true })
    }
  })

  // `contextia scan . --json | jq` is the pipe a CI step uses. The scan exited with
  // process.exit() straight after writing, and a pipe is written asynchronously, so
  // the output stopped at the first 65,536 bytes: measured 65,536 of 807,789, and
  // the JSON did not parse. The same run into a file was whole, which is why
  // nothing noticed.
  check('scan --json through a pipe is complete when the output is large', () => {
    const many = mkdtempSync(join(tmpdir(), 'contextia-many-'))
    try {
      const FILES = 1500
      for (let i = 0; i < FILES; i++) writeFileSync(join(many, `f${i}.env`), `k = "AKIAIOSFODNN7EXAMPLE"\nPASSWORD=Sup3rS3cretPass${i}\n`)
      const r = run(['scan', '--json', '.'], { cwd: many }) // run() reads through a pipe
      let rows
      try {
        rows = JSON.parse(r.stdout)
      } catch (e) {
        throw new Error(`the JSON stopped at ${r.stdout.length} bytes and does not parse`)
      }
      assert(rows.length === FILES * 2, `expected ${FILES * 2} rows, got ${rows.length}`)
      assert(r.code === 1, `exit ${r.code}`)
    } finally {
      rmSync(many, { recursive: true, force: true })
    }
  })

  // A big customer: a log with 300,000 lines. Measured at 1.3 s; the budget is 20x that, so
  // this catches a scan that has become quadratic and says nothing about a slow runner.
  check('scan of a 20 MB, 300,000-line file finishes within 25 s', () => {
    const dir = mkdtempSync(join(tmpdir(), 'contextia-bigfile-'))
    try {
      const lines = []
      for (let i = 1; i <= 300_000; i++) lines.push(`line ${i}: const value = compute(${i}) // lorem ipsum dolor sit amet`)
      lines.push('k = "AKIAIOSFODNN7EXAMPLE"')
      writeFileSync(join(dir, 'big.log'), lines.join('\n') + '\n')
      const t0 = Date.now()
      const r = run(['scan', join(dir, 'big.log')])
      const s = (Date.now() - t0) / 1000
      assert(r.code === 1 && /aws_access_key_id/.test(r.stdout), 'did not find the key at the end of the file')
      assert(s < 25, `took ${s.toFixed(1)} s`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  check('list names the detectors', () => {
    const r = run(['list'])
    assert(r.code === 0 && /aws_access_key_id/.test(r.stdout), 'roster missing')
  })

  check('version and help answer', () => {
    assert(run(['version']).code === 0, 'version failed')
    assert(/contextia install /.test(run(['help']).stdout), 'help printed no commands')
    assert(/Usage:/.test(run(['help', 'all']).stdout), 'help all printed no usage')
  })

  check('an invalid --mode is refused with exit 2', () => {
    const r = run(['proxy', '--mode', 'nonsense'])
    assert(r.code === 2, `expected exit 2, got ${r.code}`)
  })

  // `contextia scan .` is the documented pre-commit and CI use. It used to skip
  // every dotfile but `.env`, so `.env.production`, `.env.local` and
  // `.aws/credentials`, where secrets actually live, were never read, and
  // symlinked files were dropped without a word. Each of these held a planted
  // secret that scanning the file by name did find.
  check('scan of a directory reads dotfiles, dot-directories and symlinked files', () => {
    const tree = mkdtempSync(join(tmpdir(), 'contextia-dots-'))
    try {
      mkdirSync(join(tree, '.aws'))
      mkdirSync(join(tree, 'config'))
      // built at run time: a literal key of this shape trips push protection
      const stripe = ['sk', 'live', 'a1B2c3D4a1B2c3D4a1B2c3D4'].join('_')
      writeFileSync(join(tree, '.env.production'), `STRIPE_SECRET_KEY=${stripe}\n`)
      writeFileSync(join(tree, '.env.local'), 'DB_PASSWORD=Sup3rS3cretPass\n')
      writeFileSync(join(tree, '.aws/credentials'), '[default]\naws_access_key_id = AKIAIOSFODNN7EXAMPLE\n')
      writeFileSync(join(tree, 'config/real.txt'), 'AKIAIOSFODNN7EXAMPLE\n')
      const outside = mkdtempSync(join(tmpdir(), 'contextia-outside-'))
      writeFileSync(join(outside, 'target.txt'), 'AKIAIOSFODNN7EXAMPLE\n')
      symlinkSync(join(outside, 'target.txt'), join(tree, 'link.txt')) // a link to a file elsewhere
      const out = run(['scan', '.', '--json'], { cwd: tree }).stdout
      rmSync(outside, { recursive: true, force: true })
      // paths are printed with the platform's separator: compare with /
      const files = new Set(JSON.parse(out).map((r) => r.file.replace(/\\/g, '/').replace(/^\.\//, '')))
      for (const f of ['.env.production', '.env.local', '.aws/credentials', 'config/real.txt', 'link.txt']) {
        assert(files.has(f), `scan . did not read ${f} (read: ${[...files].join(', ')})`)
      }
    } finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  // The same file under two names (a symlink inside the tree) used to be reported twice,
  // so "2 secrets found" for one secret.
  check('a file reachable under two names is scanned and reported once', () => {
    const tree = mkdtempSync(join(tmpdir(), 'contextia-twice-'))
    try {
      mkdirSync(join(tree, '.aws'))
      writeFileSync(join(tree, '.aws/credentials'), 'aws_access_key_id = AKIAIOSFODNN7EXAMPLE\n')
      symlinkSync(join(tree, '.aws/credentials'), join(tree, 'creds-link'))
      symlinkSync(join(tree, '.aws'), join(tree, 'dir-link')) // a link to a directory is not followed
      symlinkSync(tree, join(tree, 'loop')) // and a loop cannot trap the walk
      const rows = JSON.parse(run(['scan', '.', '--json'], { cwd: tree }).stdout)
      const files = new Set(rows.map((r) => r.file))
      assert(files.size === 1, `one file was reported under ${files.size} names: ${[...files].join(', ')}`)
    } finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  check('scan of a directory still skips .git and node_modules', () => {
    const tree = mkdtempSync(join(tmpdir(), 'contextia-skip-'))
    try {
      for (const d of ['.git', 'node_modules']) {
        mkdirSync(join(tree, d))
        writeFileSync(join(tree, d, 'x.txt'), 'AKIAIOSFODNN7EXAMPLE\n')
      }
      assert(run(['scan', '.'], { cwd: tree }).code === 0, 'descended into a dependency or VCS tree')
    } finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  // docs/AGENTS.md: the files a .contextiaignore lists are let through by the hooks. `scan .`
  // leaves them out the same way and says how many; a file named outright is still scanned.
  check('scan of a directory leaves out what .contextiaignore lists, and says how many', () => {
    const tree = mkdtempSync(join(tmpdir(), 'contextia-ignore-'))
    try {
      const stripe = ['sk', 'live', 'a1B2c3D4a1B2c3D4a1B2c3D4'].join('_')
      mkdirSync(join(tree, 'test/fixtures'), { recursive: true })
      writeFileSync(join(tree, '.contextiaignore'), 'test/fixtures/\nsample.env\n')
      writeFileSync(join(tree, 'test/fixtures/keys.txt'), `STRIPE_SECRET_KEY=${stripe}\n`)
      writeFileSync(join(tree, 'test/fixtures/more.txt'), `STRIPE_SECRET_KEY=${stripe}\n`)
      writeFileSync(join(tree, 'sample.env'), `STRIPE_SECRET_KEY=${stripe}\n`)
      writeFileSync(join(tree, '.env'), `STRIPE_SECRET_KEY=${stripe}\n`)
      const r = run(['scan', '.', '--json'], { cwd: tree })
      const files = new Set(JSON.parse(r.stdout).map((x) => x.file.replace(/\\/g, '/').replace(/^\.\//, '')))
      assert(files.size === 1 && files.has('.env'), `scanned: ${[...files].join(', ')}`)
      assert(/3 files in the folders scanned were left out: a \.contextiaignore lists them/.test(r.stderr ?? ''), `no note on stderr: ${r.stderr}`)
      assert(run(['scan', 'sample.env'], { cwd: tree }).code === 1, 'a file named outright was not scanned')
    } finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  // A secret past the engine's 1,000,000 character cap used to give
  // "0 secrets found", exit 0, and a redact that printed it in clear.
  check('scan and redact reach a secret in the tail of a file over the engine cap', () => {
    const tree = mkdtempSync(join(tmpdir(), 'contextia-big-'))
    try {
      const f = join(tree, 'big.log')
      writeFileSync(f, 'x'.repeat(1_100_000) + '\nAKIAIOSFODNN7EXAMPLE\n')
      const s = run(['scan', f])
      assert(s.code === 1, `scan exited ${s.code} on a file with a secret in its tail`)
      const r = run(['redact', f])
      assert(!r.stdout.includes('AKIAIOSFODNN7EXAMPLE'), 'redact printed the tail secret in clear')
    } finally {
      rmSync(tree, { recursive: true, force: true })
    }
  })

  // `contextia scna .` printed the help and exited 0. In a pre-commit hook a
  // typo then reads as "nothing found".
  check('an unknown command exits 2, and help still exits 0', () => {
    const typo = run(['scna', '.'])
    assert(typo.code === 2, `a typo exited ${typo.code}`)
    assert(/unknown command/i.test(typo.stderr ?? ''), 'no message about the unknown command')
    for (const args of [[], ['help'], ['--help'], ['-h']]) {
      const h = run(args)
      assert(h.code === 0 && /contextia help all/.test(h.stdout), `help via [${args.join(' ')}] exited ${h.code}`)
    }
  })

  check('a bad --port exits 2 with a message, not a stack trace', () => {
    for (const port of ['abc', '99999', '-1', '80.5', '']) {
      const r = run(['proxy', '--port', port])
      assert(r.code === 2, `--port '${port}' exited ${r.code}`)
      assert(!/node:net|at Object|RangeError/.test(r.stderr ?? ''), `--port '${port}' crashed with a stack trace`)
    }
  })

  // --personal turns on the personal-data detectors on top of the defaults: an email address
  // is reported with it, and not without it.
  check('scan --personal also reports personal data, scan alone does not', () => {
    const r = run(['scan', '--json', '--personal'], { input: 'write to mario.rossi@example.com\n' })
    const rows = JSON.parse(r.stdout)
    assert(r.code === 1 && rows.some((f) => f.type === 'email'), `--personal got ${r.stdout}`)
    assert(run(['scan'], { input: 'write to mario.rossi@example.com\n' }).code === 0, 'an email was reported without --personal')
  })

  check('proxy --events-file that cannot be written exits 2 with a message', () => {
    const r = run(['proxy', '--port', '0', '--events-file', join(box, 'no-such-dir', 'events.jsonl')])
    assert(r.code === 2 && /cannot write --events-file/.test(r.stderr ?? ''), `exited ${r.code}: ${r.stderr}`)
  })

  // report: the summary for a person without a SIEM, read from the lines --events-file writes
  const ev = (ts, source, user, site, detector, action, count = 1) =>
    JSON.stringify({ ts, product: 'contextia', version: '2.3.0', source, host: 'pc', user, site, detector, action, count })
  const events = join(box, 'events.jsonl')
  writeFileSync(
    events,
    [
      ev('2026-12-01T09:00:00.000Z', 'browser', 'anna', 'chatgpt.com', 'openai_key', 'warn'),
      ev('2026-12-01T09:00:04.000Z', 'browser', 'anna', 'chatgpt.com', 'openai_key', 'redact'),
      ev('2026-12-02T10:00:00.000Z', 'proxy', 'marco', 'api.anthropic.com', 'aws_access_key', 'block', 2),
      ev('2026-11-30T10:00:00.000Z', 'proxy', 'marco', 'api.openai.com', 'github_token', 'warn'),
      'a line from something else',
    ].join('\n') + '\n',
  )
  check('report --month counts what was found and what never reached the AI', () => {
    const r = run(['report', '--month', '2026-12', events])
    assert(r.code === 0, `exited ${r.code}: ${r.stderr}`)
    assert(/Found\s+1\s+2\s+3/.test(r.stdout), `found row: ${r.stdout}`)
    assert(/3 of 3 never reached the AI/.test(r.stdout), r.stdout)
    assert(/1 outside the period, 1 not Contextia events/.test(r.stdout), r.stdout)
  })
  check('report names no person unless --per-user', () => {
    const plain = run(['report', events]).stdout
    assert(!/anna|marco/.test(plain), 'a name was printed without --per-user')
    assert(/By person[\s\S]*marco/.test(run(['report', '--per-user', events]).stdout), 'no By person table with --per-user')
  })
  check('report --json from stdin is machine-readable', () => {
    const r = run(['report', '--json', '--since', '2026-12-02'], { input: readFileSync(events, 'utf8') })
    const j = JSON.parse(r.stdout)
    assert(j.found.proxy === 2 && j.blocked.proxy === 2 && j.lines === 1 && !('byUser' in j), r.stdout)
  })
  check('report with a bad --month or a missing file exits 2 with a message', () => {
    const bad = run(['report', '--month', '2026-13', events])
    assert(bad.code === 2 && /--month wants YYYY-MM/.test(bad.stderr ?? ''), `exited ${bad.code}: ${bad.stderr}`)
    const missing = run(['report', join(box, 'none.jsonl')])
    assert(missing.code === 2 && /cannot read/.test(missing.stderr ?? ''), `exited ${missing.code}: ${missing.stderr}`)
  })

  // ---- docs/AGENTS.md: install, uninstall, --list and the hook, on a throwaway home ----
  const agentHome = join(box, 'agent-home')
  const agentProj = join(box, 'agent-proj')
  mkdirSync(agentHome)
  mkdirSync(join(agentProj, '.git'), { recursive: true })
  writeFileSync(join(agentProj, '.env'), 'AWS_ACCESS_KEY_ID=AKIAZ7Q4N2RXWB5KJ3TL\n')
  const runAgent = (args, input = '') => {
    try {
      const stdout = execFileSync(...cliCommand(args), {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        input,
        cwd: agentProj,
        env: { ...process.env, HOME: agentHome, USERPROFILE: agentHome, COPILOT_HOME: '', CODEX_HOME: '', CONTEXTIA_CONFIG: '' },
      })
      return { code: 0, stdout, stderr: '' }
    } catch (e) {
      return { code: e.status ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' }
    }
  }
  const agentTools = ['claude', 'cursor', 'windsurf', 'gemini', 'copilot', 'codex']

  check('--help leads with install, and help all lists hook, install and uninstall', () => {
    const help = run(['--help']).stdout
    for (const c of ['contextia install ', 'contextia install --list', 'contextia uninstall', 'contextia help all']) assert(help.includes(c), `--help lacks ${c}`)
    const all = run(['help', 'all']).stdout
    for (const c of ['hook <tool>', 'install [tool...]', 'uninstall [tool...]', 'install --list']) assert(all.includes(c), `help all lacks ${c}`)
  })
  check('install <tool> writes each tool, a second run changes nothing, --list shows them', () => {
    for (const tool of agentTools) {
      const r = runAgent(['install', tool])
      assert(r.code === 0 && r.stdout.startsWith(`${tool}: updated `), `install ${tool}: ${r.code} ${r.stdout}${r.stderr}`)
      assert(/nothing changed/.test(runAgent(['install', tool]).stdout), `install ${tool} twice changed the file`)
    }
    const listed = runAgent(['install', '--list']).stdout
    for (const tool of agentTools) assert(new RegExp(`^${tool}\\s+user\\s`, 'm').test(listed), `--list lacks ${tool}: ${listed}`)
  })
  check('install <tool> --project writes into the repository', () => {
    const r = runAgent(['install', 'claude', '--project'])
    assert(r.code === 0 && r.stdout.includes(join(agentProj, '.claude', 'settings.local.json')), r.stdout + r.stderr)
    assert(runAgent(['uninstall', 'claude', '--project']).code === 0, 'uninstall --project failed')
  })
  check('hook claude blocks a prompt with a secret and a Read of .env, and .contextiaignore allows the file', () => {
    const prompt = runAgent(['hook', 'claude'], JSON.stringify({ hook_event_name: 'UserPromptSubmit', cwd: agentProj, prompt: 'AKIAIOSFODNN7EXAMPLE' }))
    assert(prompt.code === 2 && /"decision":"block"/.test(prompt.stdout), `prompt: ${prompt.code} ${prompt.stdout}`)
    const read = JSON.stringify({ hook_event_name: 'PreToolUse', cwd: agentProj, tool_name: 'Read', tool_input: { file_path: '.env' } })
    const denied = runAgent(['hook', 'claude'], read)
    assert(denied.code === 2 && /"permissionDecision":"deny"/.test(denied.stdout), `read: ${denied.code} ${denied.stdout}`)
    writeFileSync(join(agentProj, '.contextiaignore'), '.env\n')
    const allowed = runAgent(['hook', 'claude'], read)
    rmSync(join(agentProj, '.contextiaignore'))
    assert(allowed.code === 0 && allowed.stdout === '', `with .contextiaignore: ${allowed.code} ${allowed.stdout}`)
  })
  check('uninstall <tool> removes what install wrote, and --list then shows nothing', () => {
    for (const tool of agentTools) {
      const r = runAgent(['uninstall', tool])
      assert(r.code === 0 && /^(updated|removed) /.test(r.stdout.slice(tool.length + 2)), `uninstall ${tool}: ${r.stdout}${r.stderr}`)
    }
    assert(/not installed for any tool/.test(runAgent(['install', '--list']).stdout), 'something is still installed')
  })
  // ---- README and docs/CHECK.md: contextia check, on a throwaway home ----
  const checkHome = join(box, 'check-home')
  const runCheck = (args) => {
    // Only what a shell needs: the variables of the machine running this would be found too.
    const keep = ['PATH', 'Path', 'SystemRoot', 'TEMP', 'TMP', 'NODE_OPTIONS']
    const env = Object.fromEntries(keep.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]]))
    try {
      const stdout = execFileSync(...cliCommand(args), {
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        cwd: box,
        env: { ...env, HOME: checkHome, USERPROFILE: checkHome, APPDATA: join(checkHome, 'AppData', 'Roaming'), NO_COLOR: '1' },
      })
      return { code: 0, stdout, stderr: '' }
    } catch (e) {
      return { code: e.status ?? -1, stdout: e.stdout ?? '', stderr: e.stderr ?? '' }
    }
  }
  check('check on a clean home finds nothing and exits 0', () => {
    mkdirSync(checkHome)
    const r = runCheck(['check'])
    assert(r.code === 0 && /None found/.test(r.stdout) && /Nothing was sent anywhere/.test(r.stdout), `exited ${r.code}: ${r.stdout}${r.stderr}`)
  })
  check('check finds a key in a saved Claude Code chat and in ~/.aws/credentials, exit 1, values masked', () => {
    const token = 'gh' + 'p_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
    mkdirSync(join(checkHome, '.claude', 'projects', 'p'), { recursive: true })
    writeFileSync(join(checkHome, '.claude', 'projects', 'p', 's.jsonl'), JSON.stringify({ type: 'user', sessionId: 's', timestamp: '2026-11-02T10:00:00Z', message: { content: `token ${token}` } }) + '\n')
    mkdirSync(join(checkHome, '.aws'))
    writeFileSync(join(checkHome, '.aws', 'credentials'), '[default]\naws_access_key_id = AKIAZ7Q4N2RXWB5KJ3TL\naws_secret_access_key = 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\n')
    const r = runCheck(['check'])
    assert(r.code === 1, `exited ${r.code}: ${r.stderr}`)
    for (const want of [/GitHub token .*Claude Code, 1 chat, 2026-11-02/, /~[\\/]\.aws[\\/]credentials +1 AWS key/, /Claude Code +off +contextia install claude/]) assert(want.test(r.stdout), `no ${want}: ${r.stdout}`)
    assert(!r.stdout.includes(token), 'the token was printed')
    const j = JSON.parse(runCheck(['check', '--json']).stdout)
    assert(j.seen[0].type === 'github_token' && j.files[0].count === 1, JSON.stringify(j))
  })
  check('check reads a ChatGPT export named on the command line, and refuses a missing one with exit 2', () => {
    const file = join(box, 'conversations.json')
    const token = 'gh' + 'p_' + 'Z9y8X7w6V5u4T3s2R1q0P9o8N7m6L5k4J3i2'
    writeFileSync(file, JSON.stringify([{ title: 'Deploy', mapping: { a: { message: { create_time: 1764000000, content: { parts: [token] } } } } }]))
    const r = runCheck(['check', file])
    assert(r.code === 1 && /conversations\.json, “Deploy”/.test(r.stdout), `exited ${r.code}: ${r.stdout}`)
    const missing = runCheck(['check', join(box, 'none.zip')])
    assert(missing.code === 2 && /cannot read/.test(missing.stderr), `exited ${missing.code}: ${missing.stderr}`)
  })

  check('install and hook with a wrong tool exit 2 with a message', () => {
    const a = runAgent(['install', 'vim'])
    assert(a.code === 2 && /unknown tool vim/.test(a.stderr), `install vim: ${a.code} ${a.stderr}`)
    const b = runAgent(['hook', 'vim'], '{}')
    assert(b.code === 2 && b.stderr !== '', `hook vim: ${b.code} ${b.stderr}`)
  })
} finally {
  rmSync(box, { recursive: true, force: true })
}

const line = '-'.repeat(70)
console.log(`\n${line}\nDocumented commands: ${cliLabel}\n${line}`)
for (const [ok, name, why] of results) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${why ? `\n          ${why}` : ''}`)
}
const failed = results.filter(([ok]) => !ok).length
console.log(failed ? `\n${failed} failed\n` : `\nall ${results.length} passed\n`)
process.exit(failed ? 1 : 0)
