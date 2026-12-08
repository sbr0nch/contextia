// The real grep, rg and git grep as the judge: every search here is run for real in a project with
// secrets in tracked, ignored, hidden and untracked files, and whenever its output holds a secret
// the hook must have blocked it. The other way round (blocked, yet nothing printed) is counted:
// some of it is the price of reading a filter the cautious way.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync, execSync } from 'node:child_process'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { evaluate } from '../src/check.js'
import { AWS_KEY, GITHUB_TOKEN, STRIPE_KEY, removeDir, tempDir } from './agent-helpers.js'

const has = (cmd: string): boolean => {
  try {
    execFileSync(cmd, ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
const ready = has('rg') && has('git') && has('grep')

let proj: string
const SECRETS = [AWS_KEY, GITHUB_TOKEN, STRIPE_KEY]

beforeAll(() => {
  if (!ready) return
  proj = realpathSync(tempDir('oracle'))
  const put = (rel: string, text: string): void => {
    mkdirSync(join(proj, rel, '..'), { recursive: true })
    writeFileSync(join(proj, rel), text)
  }
  put('.gitignore', '.env\nlocal/\n*.log\n')
  put('.env', `PORT=8080\nSTRIPE_SECRET_KEY=${STRIPE_KEY}\nAWS_ACCESS_KEY_ID=${AWS_KEY}\n`)
  put('config/prod.yml', `aws:\n  access_key: ${AWS_KEY}\nport: 8080\n`)
  put('config/dev.yml', 'aws:\n  access_key: none\nport: 3000\n')
  put('local/creds.yml', `token: ${GITHUB_TOKEN}\n`)
  put('.hidden/deep/notes.txt', `deploy:\n  token: ${GITHUB_TOKEN}\n`)
  put('src/app.ts', `export const port = 8080\n// deploy token below\nconst t = "${GITHUB_TOKEN}"\n`)
  put('src/pay.ts', 'export const key = process.env.STRIPE_SECRET_KEY\n')
  put('docs/setup.md', `Deploy steps:\n\n    export STRIPE_SECRET_KEY=${STRIPE_KEY}\n`)
  put('server.log', `GET /health 200\nAuthorization: token ${GITHUB_TOKEN}\n`)
  put('sub/.env.local', `TOKEN=${GITHUB_TOKEN}\n`)
  const git = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: proj, stdio: 'ignore' })
  git('init', '-q')
  git('add', '.gitignore', 'config', 'src', 'docs')
  git('commit', '-qm', 'init')
  // A token in a remote's URL lands in .git/config, which grep -r and rg --hidden print.
  git('remote', 'add', 'origin', `https://x-access:${GITHUB_TOKEN}@example.com/app.git`)
})

afterAll(() => {
  if (ready) removeDir(proj)
})

const TOOLS = [
  'grep -rn P .',
  'grep -rn --include=*.yml P .',
  'grep -rn --include=*.ts --include=*.md P .',
  'grep -rn --exclude=.env P .',
  'grep -rn --exclude-dir=local --exclude-dir=.hidden P .',
  'grep -rnA1 P .',
  'grep -rnB2 P src',
  'grep -rnw P .',
  'grep -rni P .',
  'grep -d recurse -n P .',
  'rg -n P',
  'rg -n --hidden P',
  'rg -n --no-ignore P',
  'rg -n -uu P',
  "rg -n -g '*.yml' P",
  "rg -n -g '!*.yml' --hidden P",
  "rg -n --hidden -g '.env*' P",
  "rg -n -g '.env*' P",
  "rg -n -g '*.log' P",
  "rg -n --hidden -g '*.yml' P",
  'grep -rn --exclude-dir=.git P .',
  'rg -n -t yaml P',
  'rg -n -t ts -t md P',
  'rg -n -T yaml -uu P',
  'rg -n -A1 P',
  'rg -n -C1 --hidden --no-ignore P',
  'rg -n -i P',
  'git grep -n P',
  'git grep -n --untracked P',
  'git grep -n --no-index P',
  'git grep -n -A1 P',
  "git grep -n P -- '*.yml'",
]
const PATTERNS = ['token', 'deploy', 'KEY', 'access', 'port', 'AKIA', 'ghp_', '^[a-z]', 'nothing-matches']

describe.skipIf(!ready)('searches judged by the real tools', () => {
  it('blocks every search whose output holds a secret', () => {
    const leaks: string[] = []
    const falseBlocks: string[] = []
    let printed = 0
    for (const t of TOOLS) {
      for (const p of PATTERNS) {
        const command = t.replace(' P', ` '${p}'`)
        let out = ''
        try {
          out = execSync(command, { cwd: proj, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
        } catch (e) {
          out = String((e as { stdout?: string }).stdout ?? '')
        }
        const leaked = SECRETS.some((s) => out.includes(s))
        const blocked = evaluate({ base: [proj], inline: { text: command, what: 'command' } }, undefined).block
        if (leaked) printed++
        if (leaked && !blocked) leaks.push(command)
        if (!leaked && blocked) falseBlocks.push(command)
      }
    }
    expect(leaks, `printed a secret and was let through:\n${leaks.join('\n')}`).toEqual([])
    // Most of these print a secret. Of the rest, few are blocked: -B is read as lines on both sides.
    expect(printed).toBeGreaterThan(100)
    expect(falseBlocks.length, `blocked with nothing printed:\n${falseBlocks.join('\n')}`).toBeLessThanOrEqual(5)
  }, 120_000)
})
