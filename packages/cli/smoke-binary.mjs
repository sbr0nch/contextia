// Checks a standalone binary (build-binary.mjs) the way someone without Node.js uses it: a copy
// in a directory of its own, run from another directory, with nothing on PATH.
//
//   node smoke-binary.mjs dist-bin/contextia-linux-x64
//
// The full checks run against the binary too (CONTEXTIA_BIN, see cli-command.mjs). This one is
// about what differs for a binary: no package.json to read, no node_modules beside it, no
// Node.js on the machine, and the proxy's local pages served from inside the binary.

import { spawn, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { waitForPort } from './wait-port.mjs'

const source = process.argv[2]
if (!source) {
  console.error('usage: node smoke-binary.mjs <binary>')
  process.exit(2)
}
const { version } = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'package.json'), 'utf8'))

const box = mkdtempSync(join(tmpdir(), 'contextia-bin-'))
const BIN = join(box, 'bin', basename(source))
mkdirSync(dirname(BIN))
copyFileSync(resolve(source), BIN)
chmodSync(BIN, 0o755)
const work = join(box, 'work')
mkdirSync(work)
// An empty directory as PATH: no node, no npm. Windows still needs SystemRoot to load its DLLs.
const env = { PATH: join(box, 'bin-empty'), NO_COLOR: '1', ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) }
mkdirSync(env.PATH)

const AWS = 'AKIAIOSFODNN7EXAMPLE'
writeFileSync(join(work, 'leak.ts'), `const key = "${AWS}"\n`)
writeFileSync(join(work, 'clean.ts'), 'export const answer = 42\n')

const results = []
const check = async (name, fn) => {
  try {
    await fn()
    results.push([true, name, ''])
  } catch (e) {
    results.push([false, name, String(e.message).split('\n')[0]])
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg)
}
const run = (args, input = '') => {
  const r = spawnSync(BIN, args, { cwd: work, env, input, encoding: 'utf8' })
  if (r.error) throw r.error
  return { code: r.status, out: r.stdout, err: r.stderr }
}

try {
  await check(`--version says ${version}, and nothing on stderr`, () => {
    const r = run(['--version'])
    assert(r.code === 0 && r.out.trim() === `contextia ${version}`, `exit ${r.code}: ${r.out}`)
    assert(r.err === '', `stderr: ${r.err}`)
  })
  await check('help and list answer', () => {
    assert(/contextia install /.test(run(['help']).out), 'help printed no install command')
    assert(/Usage:/.test(run(['help', 'all']).out), 'help all printed no usage')
    assert(/aws_access_key_id/.test(run(['list']).out), 'list printed no detectors')
  })
  await check('scan finds a planted key and exits 1; a clean file exits 0', () => {
    const r = run(['scan', 'leak.ts'])
    assert(r.code === 1 && /aws_access_key_id/.test(r.out), `exit ${r.code}: ${r.out}`)
    assert(run(['scan', 'clean.ts']).code === 0, 'clean file did not exit 0')
  })
  await check('scan reads stdin and --json parses', () => {
    const r = run(['scan', '--json'], `k = "${AWS}"\n`)
    assert(r.code === 1 && JSON.parse(r.out)[0].type === 'aws_access_key_id', r.out)
  })
  await check('redact replaces the key and keeps the rest', () => {
    const r = run(['redact', 'leak.ts'])
    assert(!r.out.includes(AWS) && r.out.includes('const key'), r.out)
  })
  await check('scan --verify marks a key it cannot check as unknown, without a request', () => {
    const r = run(['scan', '--verify', 'leak.ts'])
    assert(r.code === 1 && /unknown: no AWS secret access key found next to this key ID/.test(r.out), r.out)
  })
  await check('proxy serves its local pages, redacts a request on its way upstream, and logs the event', async () => {
    let seen = ''
    const upstream = createServer((req, res) => {
      const parts = []
      req.on('data', (c) => parts.push(c))
      req.on('end', () => {
        seen = Buffer.concat(parts).toString()
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end('{"ok":true}')
      })
    })
    await new Promise((r) => upstream.listen(0, '127.0.0.1', r))
    const port = 20000 + Math.floor(Math.random() * 20000)
    const p = spawn(BIN, ['proxy', '--port', String(port), '--mode', 'redact', '--events-file', 'events.jsonl', '--upstream', `http://127.0.0.1:${upstream.address().port}`], { cwd: work, env, stdio: 'ignore' })
    try {
      await waitForPort(port, p)
      const base = `http://127.0.0.1:${port}`
      const page = await fetch(`${base}/__contextia`)
      assert(page.status === 200 && /text\/html/.test(page.headers.get('content-type') ?? ''), `dashboard: ${page.status}`)
      assert(/Contextia/.test(await page.text()), 'dashboard has no title')
      const sent = await fetch(`${base}/v1/messages`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'x', messages: [{ role: 'user', content: `key ${AWS}` }] }),
      })
      assert(sent.status === 200, `forwarded request: ${sent.status}`)
      assert(seen.includes('messages') && !seen.includes(AWS), `upstream received: ${seen.slice(0, 120)}`)
      const stats = await (await fetch(`${base}/__contextia/stats`)).json()
      assert(stats.requests === 1 && stats.redacted === 1, JSON.stringify(stats))
    } finally {
      p.kill()
      upstream.close()
    }
  })
  await check('install writes a hook that names the binary once, and that hook blocks a key', () => {
    const home = join(box, 'home')
    mkdirSync(home)
    const r = spawnSync(BIN, ['install', 'cursor', '--project'], { cwd: work, env: { ...env, HOME: home, USERPROFILE: home }, encoding: 'utf8' })
    assert(r.status === 0, `install exit ${r.status}: ${r.stdout}${r.stderr}`)
    const command = JSON.parse(readFileSync(join(work, '.cursor', 'hooks.json'), 'utf8')).hooks.beforeSubmitPrompt[0].command
    assert(command.split(basename(BIN)).length === 2, `the command names the binary more than once: ${command}`)
    const prompt = JSON.stringify({ hook_event_name: 'beforeSubmitPrompt', prompt: `key ${AWS}` })
    const answer = process.platform === 'win32'
      ? run(['hook', 'cursor'], prompt)
      : (() => {
          const s = spawnSync('/bin/sh', ['-c', command], { cwd: work, env, input: prompt, encoding: 'utf8' })
          return { code: s.status, out: s.stdout, err: s.stderr }
        })()
    assert(answer.code === 0 && JSON.parse(answer.out).continue === false, `exit ${answer.code}: ${answer.out}${answer.err}`)
  })
  await check('report reads the events file the proxy wrote', () => {
    const r = run(['report', '--json', 'events.jsonl'])
    assert(r.code === 0 && JSON.parse(r.out).redacted.proxy === 1, `exit ${r.code}: ${r.out}${r.err}`)
  })
} finally {
  rmSync(box, { recursive: true, force: true })
}

const line = '-'.repeat(70)
console.log(`\n${line}\nStandalone binary: ${resolve(source)}\n${line}`)
for (const [ok, name, why] of results) console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${why ? `\n          ${why}` : ''}`)
const failed = results.filter(([ok]) => !ok).length
console.log(failed ? `\n${failed} failed\n` : `\nall ${results.length} passed\n`)
process.exit(failed ? 1 : 0)
