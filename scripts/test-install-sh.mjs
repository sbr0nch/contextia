#!/usr/bin/env node
// Run install.sh against a local copy of a GitHub release.
//
//   npm run test:install-sh
//   CONTEXTIA_BIN=packages/cli/dist-bin/contextia-linux-x64 npm run test:install-sh
//
// A server on 127.0.0.1 answers like github.com/sbr0nch/contextia/releases: /latest/download/<f>
// redirects to /download/v<latest>/<f>. Each fake binary is a script that names its target, so
// a check can see which one was installed; with CONTEXTIA_BIN, one more release holds that real
// binary as the asset for this machine. install.sh runs with PATH set to a directory holding only the tools it is allowed
// to use, so a dependency on anything else fails here, and with a fake `uname` and `sysctl`, so
// every platform's choice can be checked on one machine. POSIX only: on Windows it says so and
// exits 0.

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform === 'win32') {
  console.log('install.sh is for macOS and Linux; nothing to test on Windows')
  process.exit(0)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = join(root, 'install.sh')
const REAL = process.env.CONTEXTIA_BIN ? resolve(process.env.CONTEXTIA_BIN) : ''
const LATEST = '9.9.9'
const OLDER = '9.9.8'
const TARGETS = ['linux-x64', 'linux-arm64', 'macos-arm64', 'macos-x64']
const HOST = `${process.platform === 'darwin' ? 'macos' : process.platform}-${process.arch}`

const box = mkdtempSync(join(tmpdir(), 'contextia-install-'))
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
// The system's own tools first: a PATH can start with wrappers that are not the real command.
const SYSTEM = ['/usr/bin', '/bin', '/usr/sbin', '/sbin', '/usr/local/bin', '/opt/homebrew/bin']
const which = (name) => [...SYSTEM, ...(process.env.PATH ?? '').split(delimiter)].map((d) => join(d, name)).find(existsSync)

// --- the release: two versions, one fake binary per target, SHA256SUMS -----------------------
function release(version, { tamper = '', omit = '', broken = '', real = false } = {}) {
  const dir = join(box, 'release', 'download', `v${version}`)
  mkdirSync(dir, { recursive: true })
  const lines = []
  for (const t of TARGETS) {
    const file = join(dir, `contextia-${t}`)
    if (real && t === HOST) copyFileSync(REAL, file)
    else writeFileSync(file, `#!/bin/sh\n${t === broken ? 'exit 3' : `echo "contextia ${version} (${t})"`}\n`)
    if (t !== omit) lines.push(`${sha(file)}  contextia-${t}`)
    if (t === tamper) writeFileSync(file, readFileSync(file, 'utf8') + '# changed after the checksum\n')
  }
  writeFileSync(join(dir, 'SHA256SUMS'), lines.join('\n') + '\n')
}
release(LATEST)
release(OLDER)
release('9.9.7', { tamper: 'linux-x64' })
release('9.9.6', { omit: 'linux-x64' })
release('9.9.5', { broken: 'linux-x64' })
if (REAL) release('9.9.4', { real: true })

const requests = []
const server = createServer((req, res) => {
  requests.push(req.url)
  const latest = /^\/latest\/download\/([^/]+)$/.exec(req.url)
  if (latest) {
    res.writeHead(302, { location: `/download/v${LATEST}/${latest[1]}` })
    return res.end()
  }
  const file = join(box, 'release', ...decodeURIComponent(req.url).split('/').filter((p) => p && p !== '..'))
  if (!/^\/download\/v[\d.]+\/[^/]+$/.test(req.url) || !existsSync(file)) {
    res.writeHead(404)
    return res.end('Not Found')
  }
  res.writeHead(200, { 'content-type': 'application/octet-stream' })
  res.end(readFileSync(file))
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const BASE = `http://127.0.0.1:${server.address().port}`

// --- PATH: only the tools install.sh may use ---------------------------------------------------
const BASIC = ['uname', 'mkdir', 'mktemp', 'rm', 'awk', 'cut', 'chmod', 'cp', 'mv']
function tools(name, { download = 'curl', checksum = which('sha256sum') ? 'sha256sum' : 'shasum', os = '', arch = '', translated = '' } = {}) {
  const dir = join(box, 'path', name)
  mkdirSync(dir, { recursive: true })
  for (const t of [...BASIC, download, checksum].filter(Boolean)) {
    const real = which(t)
    if (!real) throw new Error(`this machine has no ${t}`)
    if (t === 'uname' && os) continue
    symlinkSync(real, join(dir, t))
  }
  // shasum is a Perl script on macOS: it needs perl on PATH
  if (checksum === 'shasum' && which('perl')) symlinkSync(which('perl'), join(dir, 'perl'))
  if (os) {
    writeFileSync(join(dir, 'uname'), `#!/bin/sh\ncase "$1" in -s) echo ${os} ;; -m) echo ${arch} ;; esac\n`)
    chmodSync(join(dir, 'uname'), 0o755)
  }
  if (translated) {
    writeFileSync(join(dir, 'sysctl'), `#!/bin/sh\n[ "$2" = sysctl.proc_translated ] && echo ${translated}\n`)
    chmodSync(join(dir, 'sysctl'), 0o755)
  }
  return dir
}

let n = 0
function install({ shell = '/bin/sh', path, env = {}, dir } = {}) {
  const home = join(box, `home-${++n}`)
  mkdirSync(home)
  const target = dir ?? join(box, `bin-${n}`)
  return new Promise((done) => {
    const p = spawn(shell, [SCRIPT], {
      env: { HOME: home, PATH: path ?? tools('default'), CONTEXTIA_DOWNLOAD_URL: BASE, ...(dir === null ? {} : { CONTEXTIA_INSTALL_DIR: target }), ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    p.stdout.on('data', (d) => (out += d))
    p.stderr.on('data', (d) => (out += d))
    p.on('close', (code) => {
      const bin = join(dir === null ? join(home, '.local/bin') : target, 'contextia')
      done({ code, out, bin, installed: existsSync(bin) ? readFileSync(bin, 'utf8').replace(/^#!\/bin\/sh\n/, '').trim() : null })
    })
  })
}

const results = []
async function check(name, fn) {
  try {
    await fn()
    results.push([true, name, ''])
  } catch (e) {
    results.push([false, name, String(e.message).split('\n').slice(-3).join(' | ')])
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg)
}
const fake = (v, t) => `echo "contextia ${v} (${t})"`

try {
  const shells = ['/bin/sh', which('dash'), which('bash') && `${which('bash')}`].filter(Boolean)
  for (const shell of [...new Set(shells)]) {
    await check(`${shell}: installs the latest linux-x64 binary and says the directory is not on PATH`, async () => {
      const r = await install({ shell, path: tools(`sh-${n}`, { os: 'Linux', arch: 'x86_64' }) })
      assert(r.code === 0, `exit ${r.code}: ${r.out}`)
      assert(r.installed === fake(LATEST, 'linux-x64'), `installed: ${r.installed}`)
      assert(/Installed contextia 9\.9\.9 \(linux-x64\) to /.test(r.out) && /is not on your PATH/.test(r.out), r.out)
    })
  }

  for (const [os, arch, translated, want] of [
    ['Linux', 'aarch64', '', 'linux-arm64'],
    ['Linux', 'amd64', '', 'linux-x64'],
    ['Darwin', 'arm64', '', 'macos-arm64'],
    ['Darwin', 'x86_64', '0', 'macos-x64'],
    ['Darwin', 'x86_64', '1', 'macos-arm64'],
  ]) {
    await check(`${os} ${arch}${translated === '1' ? ' under Rosetta' : ''} gets contextia-${want}`, async () => {
      const r = await install({ path: tools(`t-${n}`, { os, arch, translated }) })
      assert(r.code === 0 && r.installed === fake(LATEST, want), `exit ${r.code}, installed ${r.installed}: ${r.out}`)
      assert(requests.includes(`/download/v${LATEST}/contextia-${want}`), 'not fetched through latest')
    })
  }

  for (const [os, arch, why] of [
    ['FreeBSD', 'amd64', /no binary for FreeBSD/],
    ['Linux', 'riscv64', /no binary for linux on riscv64/],
  ]) {
    await check(`${os} ${arch} is refused with a pointer to npm, and nothing is installed`, async () => {
      const r = await install({ path: tools(`no-${n}`, { os, arch }) })
      assert(r.code === 1 && why.test(r.out) && /npm install -g @sbr0nch\/contextia/.test(r.out) && r.installed === null, `exit ${r.code}: ${r.out}`)
    })
  }

  const linux = () => tools(`l-${n}`, { os: 'Linux', arch: 'x86_64' })
  await check('without CONTEXTIA_INSTALL_DIR it installs to ~/.local/bin', async () => {
    const r = await install({ path: linux(), dir: null })
    assert(r.code === 0 && r.bin.endsWith('/.local/bin/contextia') && r.installed === fake(LATEST, 'linux-x64'), `exit ${r.code}: ${r.out}`)
  })

  await check('a directory already on PATH gets no PATH advice', async () => {
    const dir = join(box, 'on-path')
    const path = linux()
    const r = await install({ path: `${dir}${delimiter}${path}`, dir })
    assert(r.code === 0 && !/not on your PATH/.test(r.out) && /Run: contextia help/.test(r.out), r.out)
  })

  await check('CONTEXTIA_VERSION picks that release, with or without the v', async () => {
    for (const v of [OLDER, `v${OLDER}`]) {
      const r = await install({ path: linux(), env: { CONTEXTIA_VERSION: v } })
      assert(r.code === 0 && r.installed === fake(OLDER, 'linux-x64'), `${v}: exit ${r.code}: ${r.out}`)
    }
  })

  await check('a version that does not exist fails with the URL, and nothing is installed', async () => {
    const r = await install({ path: linux(), env: { CONTEXTIA_VERSION: '0.0.1' } })
    assert(r.code === 1 && /could not download .*\/download\/v0\.0\.1\/contextia-linux-x64/.test(r.out) && r.installed === null, `exit ${r.code}: ${r.out}`)
  })

  await check('a binary that does not match SHA256SUMS is refused, and the installed one is kept', async () => {
    const dir = join(box, 'keep')
    const first = await install({ path: linux(), dir })
    assert(first.code === 0, first.out)
    const r = await install({ path: linux(), dir, env: { CONTEXTIA_VERSION: '9.9.7' } })
    assert(r.code === 1 && /checksum mismatch for contextia-linux-x64/.test(r.out), `exit ${r.code}: ${r.out}`)
    assert(r.installed === fake(LATEST, 'linux-x64'), `installed: ${r.installed}`)
  })

  await check('a binary with no line in SHA256SUMS is refused', async () => {
    const r = await install({ path: linux(), env: { CONTEXTIA_VERSION: '9.9.6' } })
    assert(r.code === 1 && /SHA256SUMS has no line for contextia-linux-x64/.test(r.out) && r.installed === null, `exit ${r.code}: ${r.out}`)
  })

  await check('a binary that does not run here is not installed', async () => {
    const r = await install({ path: linux(), env: { CONTEXTIA_VERSION: '9.9.5' } })
    assert(r.code === 1 && /does not run here/.test(r.out) && r.installed === null, `exit ${r.code}: ${r.out}`)
  })

  await check('a second install replaces the first', async () => {
    const dir = join(box, 'twice')
    await install({ path: linux(), dir, env: { CONTEXTIA_VERSION: OLDER } })
    const r = await install({ path: linux(), dir })
    assert(r.code === 0 && r.installed === fake(LATEST, 'linux-x64'), `exit ${r.code}: ${r.out}`)
  })

  await check('with no checksum tool it refuses to install', async () => {
    const r = await install({ path: tools(`none-${n}`, { os: 'Linux', arch: 'x86_64', checksum: '' }) })
    assert(r.code === 1 && /needs sha256sum, shasum or openssl/.test(r.out) && r.installed === null, `exit ${r.code}: ${r.out}`)
  })

  for (const [download, checksum] of [
    ['wget', which('sha256sum') ? 'sha256sum' : 'shasum'],
    ['curl', 'openssl'],
    ['curl', 'shasum'],
  ]) {
    if (!which(download) || !which(checksum)) {
      results.push([null, `with ${download} and ${checksum}`, `NOT PROVEN here: this machine has no ${which(download) ? checksum : download}`])
      continue
    }
    await check(`with ${download} and ${checksum}`, async () => {
      const r = await install({ path: tools(`${download}-${checksum}-${n}`, { os: 'Linux', arch: 'x86_64', download, checksum }) })
      assert(r.code === 0 && r.installed === fake(LATEST, 'linux-x64'), `exit ${r.code}: ${r.out}`)
    })
  }

  await check('the script never runs sudo', () => {
    const code = readFileSync(SCRIPT, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l))
    assert(!code.some((l) => /\bsudo\b/.test(l)), 'sudo found')
  })

  if (REAL) {
    await check(`the real binary for ${HOST} installs and runs`, async () => {
      const r = await install({ path: tools(`real-${n}`), env: { CONTEXTIA_VERSION: '9.9.4' } })
      assert(r.code === 0, `exit ${r.code}: ${r.out}`)
      const v = JSON.parse(readFileSync(join(root, 'packages/cli/package.json'), 'utf8')).version
      assert(new RegExp(`Installed contextia ${v.replace(/\./g, '\\.')} to `).test(r.out), r.out)
      const scan = await new Promise((done) => {
        const p = spawn(r.bin, ['scan'], { stdio: ['pipe', 'pipe', 'pipe'] })
        let out = ''
        p.stdout.on('data', (d) => (out += d))
        p.on('close', (code) => done({ code, out }))
        p.stdin.end('k = "AKIAIOSFODNN7EXAMPLE"\n')
      })
      assert(scan.code === 1 && /aws_access_key_id/.test(scan.out), `scan: exit ${scan.code}: ${scan.out}`)
    })
  }
} finally {
  server.close()
  rmSync(box, { recursive: true, force: true })
}

const line = '-'.repeat(70)
console.log(`\n${line}\ninstall.sh against a local release${REAL ? ` (real binary: ${REAL})` : ''}\n${line}`)
for (const [ok, name, why] of results) console.log(`  ${ok === null ? 'skip' : ok ? 'ok  ' : 'FAIL'}  ${name}${why ? `\n          ${why}` : ''}`)
const failed = results.filter(([ok]) => ok === false).length
const skips = results.filter(([ok]) => ok === null).length
console.log(failed ? `\n${failed} failed\n` : `\nall ${results.length - skips} passed${skips ? `, ${skips} NOT PROVEN on this machine` : ''}\n`)
process.exit(failed ? 1 : 0)
