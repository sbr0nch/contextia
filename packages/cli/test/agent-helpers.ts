// Shared by the tests of `contextia hook` and `contextia install`: the CLI built from source into
// a temporary folder (the tests run before `npm run build`), and a way to run it as a process.
import * as esbuild from 'esbuild'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

export const SRC = resolve(__dirname, '../src')

/** Build src/main.ts the way build.mjs does, into `dir`. Returns the path of cli.js. */
export async function buildCli(dir: string): Promise<string> {
  await esbuild.build({
    entryPoints: { cli: join(SRC, 'main.ts') },
    bundle: true,
    splitting: true,
    platform: 'node',
    target: 'node20',
    format: 'esm',
    outdir: dir,
    chunkNames: 'chunks/[name]-[hash]',
    define: { __CONTEXTIA_VERSION__: JSON.stringify('0.0.0-test') },
    logLevel: 'silent',
  })
  // The folder is outside the package: say that .js here is an ES module.
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}\n')
  return join(dir, 'cli.js')
}

export function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), `cx-${prefix}-`))
}

export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true })
}

export interface Ran {
  status: number | null
  out: string
  err: string
}

export interface RunOptions {
  cwd?: string
  env?: Record<string, string | undefined>
  /** Delay every write to stdout by 250 ms, as a pipe that drains slowly does. */
  slowStdout?: boolean
}

// A pipe is written asynchronously on some platforms: the bytes leave after write() returns.
// This preload delays stdout, which is where exiting straight after write() loses the answer.
const SLOW = `const w = process.stdout.write.bind(process.stdout)
process.stdout.write = (chunk, enc, cb) => { const done = typeof enc === 'function' ? enc : cb; setTimeout(() => { w(chunk); done && done() }, 250); return true }`

export function runCli(cli: string, args: string[], input: string | Buffer, opts: RunOptions = {}): Ran {
  const pre: string[] = []
  let dir: string | undefined
  if (opts.slowStdout) {
    dir = tempDir('slow')
    writeFileSync(join(dir, 'slow.cjs'), SLOW)
    pre.push('--require', join(dir, 'slow.cjs'))
  }
  try {
    const env: Record<string, string | undefined> = { ...process.env, CONTEXTIA_CONFIG: undefined, ...opts.env }
    for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k]
    const r = spawnSync(process.execPath, [...pre, cli, ...args], {
      input,
      cwd: opts.cwd,
      env: env as NodeJS.ProcessEnv,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    })
    return { status: r.status, out: r.stdout ?? '', err: r.stderr ?? '' }
  } finally {
    if (dir) removeDir(dir)
  }
}

// Credential-shaped strings are built from parts so that push protection does not flag the
// test file. AKIAIOSFODNN7EXAMPLE is AWS's documented example key.
export const AWS_KEY = ['AKIA', 'Z7Q4N2RXWB5KJ3TL'].join('')
export const GITHUB_TOKEN = 'gh' + 'p_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'
export const STRIPE_KEY = ['sk', 'live', 'a1B2c3D4a1B2c3D4a1B2c3D4'].join('_')
