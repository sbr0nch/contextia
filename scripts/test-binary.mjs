#!/usr/bin/env node
// Build the standalone binary for this machine and run the process-level checks against it:
// the binary smoke test, the documented commands, the three proxy suites and install.sh.
//
//   npm run test:binary
//   CONTEXTIA_BIN=path/to/contextia npm run test:binary    # test a binary already built
//
// binaries.yml runs this on each platform it builds for.

import { spawnSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const cli = join(root, 'packages/cli')
const OS = { linux: 'linux', darwin: 'macos', win32: 'windows' }[process.platform] ?? process.platform
const node = (args, env = {}) => spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit', env: { ...process.env, ...env } }).status

let bin = process.env.CONTEXTIA_BIN ? resolve(process.env.CONTEXTIA_BIN) : ''
if (!bin) {
  bin = join(cli, 'dist-bin', `contextia-${OS}-${process.arch}${process.platform === 'win32' ? '.exe' : ''}`)
  if (node([join(cli, 'build-binary.mjs'), '--out', bin]) !== 0) process.exit(1)
}

const suites = [
  [join(cli, 'smoke-binary.mjs'), bin],
  [join(root, 'scripts/docs-commands.mjs')],
  [join(cli, 'proxy-resilience.mjs')],
  [join(cli, 'process-faults.mjs')],
  [join(cli, 'proxy-load.mjs')],
  [join(root, 'scripts/test-install-sh.mjs')],
]
const failed = suites.filter((args) => node(args, { CONTEXTIA_BIN: bin }) !== 0).map(([f]) => f.slice(root.length + 1))
console.log(failed.length ? `standalone binary: failed in ${failed.join(', ')}` : `standalone binary: every suite passed against ${bin}`)
process.exit(failed.length ? 1 : 0)
