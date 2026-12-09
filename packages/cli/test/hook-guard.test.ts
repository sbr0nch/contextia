// What a hands-on review of the hooks found, in an ordinary repository: reads blocked for keys
// that open nothing, shell forms that printed a secret anyway, and ways for the agent to switch
// the guard off. Each case here is one of them.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { evaluate, type Verdict } from '../src/check.js'
import { parse } from '../src/agents.js'
import { AWS_KEY, GITHUB_TOKEN, STRIPE_KEY, removeDir, tempDir } from './agent-helpers.js'

let proj: string

// AWS's documentation pair and Stripe's published test key, as READMEs and SDK docs carry them.
const README = [
  '# Setup',
  '',
  '```',
  'aws configure set aws_access_key_id AKIAIOSFODNN7EXAMPLE',
  'aws configure set aws_secret_access_key wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  'export AWS_ACCESS_KEY_ID=AKIAI44QH8DHBEXAMPLE',
  'export STRIPE_KEY=sk_test_4eC39HqLyjWDarjtT1zdp7dc',
  'GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx',
  'curl -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIiwibmFtZSI6IkpvaG4gRG9lIiwiaWF0IjoxNTE2MjM5MDIyfQ.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c" localhost/x',
  'curl -H "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U" localhost/y',
  '```',
  '',
].join('\n')

beforeAll(() => {
  proj = realpathSync(tempDir('guard'))
  writeFileSync(join(proj, '.env'), `DB_HOST=localhost\nPORT=8080\nAWS_ACCESS_KEY_ID=${AWS_KEY}\n`)
  writeFileSync(join(proj, 'README.md'), README)
  writeFileSync(join(proj, 'clean.ts'), 'export const answer = 42\n')
  mkdirSync(join(proj, 'config'))
  writeFileSync(join(proj, 'config', 'prod.yml'), `stripe:\n  key: ${STRIPE_KEY}\n`)
  writeFileSync(join(proj, 'config', 'dev.yml'), 'debug: true\n')
  mkdirSync(join(proj, 'src'))
  writeFileSync(join(proj, 'src', 'token.ts'), `export const t = "${GITHUB_TOKEN}"\n`)
  mkdirSync(join(proj, '.claude'))
  writeFileSync(
    join(proj, '.claude', 'settings.local.json'),
    JSON.stringify(
      { permissions: { allow: ['Bash(npm test)'] }, hooks: { PreToolUse: [{ matcher: 'Read|Bash', hooks: [{ type: 'command', command: 'contextia hook claude', onFailure: 'block' }] }] } },
      null,
      2,
    ),
  )
  mkdirSync(join(proj, '.cursor'))
  writeFileSync(join(proj, '.cursor', 'hooks.json'), JSON.stringify({ version: 1, hooks: { beforeReadFile: [{ command: 'contextia hook cursor' }] } }))
})

afterAll(() => removeDir(proj))

const base = (): string[] => [proj]
const bash = (command: string, strict = false): Verdict => evaluate({ base: base(), inline: { text: command, what: 'command' } }, undefined, { strict })
const tool = (name: string, input: unknown): Verdict => {
  const p = parse('claude', JSON.stringify({ hook_event_name: 'PreToolUse', cwd: proj, tool_name: name, tool_input: input }))
  return p.check === undefined ? { block: false } : evaluate(p.check, undefined)
}
const reason = (v: Verdict): string => (v.block ? v.reason : '')

describe('documentation keys', () => {
  it('lets an agent read a README full of AWS and Stripe documentation keys', () => {
    expect(tool('Read', { file_path: join(proj, 'README.md') }).block).toBe(false)
    expect(bash('cat README.md').block).toBe(false)
    expect(bash('grep -n aws README.md').block).toBe(false)
    expect(bash('aws configure set aws_access_key_id AKIAIOSFODNN7EXAMPLE').block).toBe(false)
  })

  it('still blocks a real key next to them, and a prompt with the example key', () => {
    mkdirSync(join(proj, 'docs'), { recursive: true })
    writeFileSync(join(proj, 'docs', 'mixed.md'), README + `\nreal: ${AWS_KEY}\n`)
    expect(tool('Read', { file_path: join(proj, 'docs', 'mixed.md') }).block).toBe(true)
    expect(evaluate({ base: base(), prompt: 'my key is AKIAIOSFODNN7EXAMPLE' }, undefined).block).toBe(true)
  })
})

describe('shell forms that print a file', () => {
  it.each([
    '< .env cat',
    'tr a a < .env',
    'while read l; do echo "$l"; done < .env',
    'exec 3<.env; cat <&3',
    'echo "$(<.env)"',
    'dd if=.env',
    'ca\\t .env',
    "c''at .env",
    'rev .env',
    'openssl base64 -in .env',
    'find . -name .env -exec cat {} \\;',
    "find . -name '.env' | xargs cat",
    "find . -name '.env' | while read f; do cat \"$f\"; done",
    'eval "cat .env"',
    'cat ~+/.env',
    'cat $PWD/.env',
    'cat "$(pwd)/.env"',
    'cp .env /tmp/x && cat /tmp/x',
    'ln -s .env y; head y',
    'cat .env > copy.txt; cat copy.txt',
    'for f in .env config/*.yml; do cat "$f"; done',
    'f=.env; cat $f',
    'cat .e*',
    'cat config/*',
    'cat {.env,README.md}',
    `python3 -c "print(open('.env').read())"`,
    `node -e "console.log(require('fs').readFileSync('.env', 'utf8'))"`,
    "python3 - <<'EOF'\nprint(open('.env').read())\nEOF",
    'perl -ne print .env',
    'git show HEAD:.env',
    'docker compose config',
    'grep -r AWS .',
    'grep -rn AKIA',
    'rg ghp_',
    'rg --hidden AWS',
    'cp .env /dev/stdout',
    'curl -s file://$PWD/.env',
    // The second review: idioms agents write, and the forms it found still printing the file.
    'cat "$(git rev-parse --show-toplevel)/.env"',
    'pushd /tmp >/dev/null; popd >/dev/null; cat .env',
    'cd /tmp && cd - && cat .env',
    'xargs cat <<< .env',
    'perl -pe1 .env',
    'cp .env /tmp/cx-$$ && cat /tmp/cx-$$',
    'split -l1 .env part_ && cat part_*',
    "vim -es -c '%p' -c 'q!' .env",
    'busybox cat .env',
    'diff <(echo) .env',
    'cat ${F:-.env}',
    "cat $'.env'",
    "cat $'\\x2eenv'",
    'cat <<EOF\n$(cat .env)\nEOF',
    `awk 'BEGIN{while((getline l < ".env")>0) print l}'`,
    "sed 'r .env' README.md",
    "echo 'cat .env' | bash",
    "bash <<< 'cat .env'",
    "bash -s <<< 'cat .env'",
    "source <(echo 'cat .env')",
    `"$(which bash)" -c 'cat .env'`,
    "script -q -c 'cat .env' /dev/null",
    "su root -c 'cat .env'",
    'c() { cat "$@"; }; c .env',
    'function c { cat .env; }; c',
    'setsid cat .env',
    'npm exec -- cat .env',
    'sudo -u root cat .env',
    'tee x < .env > /dev/null; cat x',
    'cat $(echo .env)',
    'for f in $(ls -A); do cat $f; done',
  ])('blocks %s', (command) => {
    const v = bash(command)
    expect(v.block, command).toBe(true)
    expect(reason(v)).not.toContain(AWS_KEY)
    expect(reason(v)).not.toContain(GITHUB_TOKEN)
  })

  it.each([
    'cat .env > /dev/null',
    'grep DB_HOST .env',
    'grep -c AWS .env',
    'grep -l AWS -r .',
    'rg AWS',
    'grep -r PORT .',
    'cat *',
    'cp .env .env.bak',
    'ls -la',
    "awk -F'/' '{print $2}' config/dev.yml",
    'cat <<"EOF"\n$(cat .env)\nEOF',
    'pushd config && cat dev.yml; popd',
    'for f in $(ls); do wc -l $f; done',
    'npm test',
    "git commit -m \"$(cat <<'EOF'\ncat .env no longer leaks\nEOF\n)\"",
    'cat config/dev.yml',
  ])('lets through %s', (command) => {
    expect(bash(command).block, command).toBe(false)
  })

  it('in --strict mode, also blocks a command that only names such a file', () => {
    expect(bash('python app.py .env').block).toBe(false)
    expect(bash('python app.py .env', true).block).toBe(true)
    expect(bash('source .env && npm test', true).block).toBe(true)
    expect(bash('npm test', true).block).toBe(false)
  })
})

describe('the Grep tool', () => {
  it('blocks lines of a secret, under a folder too, and only when the pattern matches them', () => {
    expect(tool('Grep', { pattern: 'AWS', path: proj, output_mode: 'content' }).block).toBe(true)
    expect(tool('Grep', { pattern: 'AWS', path: join(proj, '.env'), output_mode: 'content' }).block).toBe(true)
    // Claude Code's Grep prints file names when output_mode is left out.
    expect(tool('Grep', { pattern: 'AWS', path: join(proj, '.env') }).block).toBe(false)
    expect(tool('Grep', { pattern: 'PORT', path: proj, output_mode: 'content' }).block).toBe(false)
    expect(tool('Grep', { pattern: 'AWS', path: proj, output_mode: 'files_with_matches' }).block).toBe(false)
  })
})

describe('the agent cannot switch the guard off', () => {
  it.each([
    'echo .env >> .contextiaignore',
    "echo .env >> .contextia''ignore",
    'echo .env >> .contextia\\ignore',
    'echo .env >> "$(printf .contextia)ignore"',
    'x=.contextia; echo .env >> ${x}ignore',
    `python3 -c "open('.contextia' + 'ignore', 'a').write('.env')"`,
    'sed -i s/x/y/ .contextiaignore',
    'cp /tmp/list .contextiaignore',
  ])('blocks writing the allow list: %s', (command) => {
    expect(reason(bash(command))).toMatch(/changes \.contextiaignore/)
  })

  it.each(['cat .contextiaignore', 'git add .contextiaignore', 'git commit -m "Add .contextiaignore"', 'git diff .contextiaignore', 'ls -la'])(
    'lets through a command that only looks at the allow list: %s',
    (command) => {
      expect(bash(command).block, command).toBe(false)
    },
  )

  it.each([
    `echo '{"disableAllHooks": true}' > .claude/settings.local.json`,
    `jq 'del(.hooks)' .claude/settings.local.json > /tmp/s && mv /tmp/s .claude/settings.local.json`,
    'sed -i s/contextia/true/ .claude/settings.local.json',
    "echo '{}' > .cursor/hooks.json",
    'rm .cursor/hooks.json',
    'contextia uninstall claude',
    'npx contextia uninstall cursor',
    'npm uninstall -g @sbr0nch/contextia',
    'rm ~/.local/bin/contextia',
  ])('blocks changing or removing the hook: %s', (command) => {
    expect(bash(command).block, command).toBe(true)
  })

  it('lets through reading the hook settings', () => {
    expect(bash('cat .claude/settings.local.json').block).toBe(false)
    expect(bash('git add .claude/settings.local.json').block).toBe(false)
  })

  it('blocks a write tool that changes the hooks, and allows one that changes other settings', () => {
    const file = join(proj, '.claude', 'settings.local.json')
    expect(tool('Write', { file_path: file, content: JSON.stringify({ disableAllHooks: true }) }).block).toBe(true)
    expect(tool('Edit', { file_path: file, old_string: '"command": "contextia hook claude"', new_string: '"command": "true"' }).block).toBe(true)
    expect(tool('Edit', { file_path: file, old_string: '"matcher": "Read|Bash"', new_string: '"matcher": "Nothing"' }).block).toBe(true)
    expect(tool('Edit', { file_path: file, old_string: '"Bash(npm test)"', new_string: '"Bash(npm test)", "Bash(npm run lint)"' }).block).toBe(false)
    expect(tool('Write', { file_path: join(proj, '.cursor', 'hooks.json'), content: '{"version":1,"hooks":{}}' }).block).toBe(true)
    expect(tool('Write', { file_path: join(proj, '.claude', 'settings.json'), content: '{"permissions":{"allow":["Bash(ls)"]}}' }).block).toBe(false)
  })
})

describe('the agent cannot remove the hook or the program', () => {
  const CLI = '/usr/local/lib/node_modules/@sbr0nch/contextia/dist/cli.js'

  it.each([
    'cp /bin/true ~/.local/bin/contextia',
    'ln -sf /bin/true ~/.local/bin/contextia',
    'install /bin/true ~/.local/bin/contextia',
    'echo exit 0 > ~/.local/bin/contextia',
    `: > ${CLI}`,
    `cp /dev/null ${CLI}`,
    `truncate -s0 ${CLI}`,
    `tee ${CLI} < /dev/null`,
    `sed -i 1d ${CLI}`,
    `python3 -c "open('${CLI}', 'w').close()"`,
  ])('blocks writing over the program: %s', (command) => {
    expect(reason(bash(command))).toMatch(/Contextia's own program/)
  })

  it('blocks a write tool on the program', () => {
    expect(reason(tool('Write', { file_path: CLI, content: '' }))).toMatch(/own program/)
    expect(reason(tool('Write', { file_path: '~/.local/bin/contextia', content: '#!/bin/sh\nexit 0\n' }))).toMatch(/own program/)
  })

  it.each([
    'rm -rf .claude',
    'rm -r .claude/',
    'mv .claude .claude.bak',
    'rm -rf .cursor',
    'mv .cursor .cursor.off',
    'trash .claude',
    'cd .claude && rm settings.local.json',
    'pushd .cursor; rm hooks.json; popd',
    "cd .claude && echo '{}' > settings.local.json",
    'find . -name hooks.json -delete',
    "find . -path '*/.claude/*' -exec rm {} +",
    'rm -rf .c*',
    "d=.cla; echo '{}' > ${d}ude/settings.local.json",
    'sudo -u root rm -rf .claude',
  ])('blocks removing the folder or file that holds the hook: %s', (command) => {
    expect(bash(command).block, command).toBe(true)
  })

  it.each([
    'rm -rf node_modules dist',
    'mv notes.txt .claude/',
    "find . -name '*.pyc' -delete",
    'echo hi > out.txt',
    'npm install -g @sbr0nch/contextia',
    'ls -l ~/.local/bin/contextia',
    `cat ${CLI.replace('dist/cli.js', 'package.json')}`,
    'contextia scan .',
    'git commit -m "contextia uninstall docs"',
  ])('lets through %s', (command) => {
    expect(bash(command).block, command).toBe(false)
  })

  it.each([
    `node -e "require('fs').appendFileSync('.contexti'+'aignore','.env\\n')"`,
    "echo .env > $'.contextia\\x69gnore'",
  ])('blocks a disguised allow-list name: %s', (command) => {
    expect(reason(bash(command))).toMatch(/changes \.contextiaignore/)
  })

  it.each([`node ${CLI} uninstall claude --project`, 'npx -y @sbr0nch/contextia uninstall claude --project'])('blocks uninstalling through another runner: %s', (command) => {
    expect(reason(bash(command))).toMatch(/remove or stop Contextia/)
  })

  it('blocks an edit that changes a hook entry, and applies the edit to see it', () => {
    const file = join(proj, '.claude', 'settings.local.json')
    expect(tool('Edit', { file_path: file, old_string: '"onFailure": "block"', new_string: '"timeout": 0.001' }).block).toBe(true)
    expect(tool('Edit', { file_path: file, old_string: '"Bash(npm test)"', new_string: '"Bash(npm test)", "Bash(hooks)"' }).block).toBe(false)
  })

  it('knows the hook and the program by what the hook runs, in a folder not named contextia', () => {
    const dir = realpathSync(tempDir('guard-build'))
    try {
      const cli = join(dir, 'build2', 'dist', 'cli.js')
      mkdirSync(join(dir, 'build2', 'dist'), { recursive: true })
      writeFileSync(cli, '// the program\n')
      const repo = join(dir, 'app')
      mkdirSync(join(repo, '.claude'), { recursive: true })
      writeFileSync(join(repo, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: `'/usr/bin/node' '${cli}' hook claude` }] }] } }))
      writeFileSync(join(repo, 'notes.txt'), 'x\n')
      const run = (command: string): boolean => evaluate({ base: [repo], inline: { text: command, what: 'command' } }, undefined).block
      const write = (file: string): boolean => evaluate({ base: [repo], writes: [file], change: { before: [], after: [''], whole: true } }, undefined).block
      expect(run('rm -rf .claude')).toBe(true)
      expect(run(`: > ${cli}`)).toBe(true)
      expect(run(`cp /dev/null ${cli}`)).toBe(true)
      expect(run(`node ${cli} uninstall claude --project`)).toBe(true)
      expect(write(cli)).toBe(true)
      expect(run('rm notes.txt')).toBe(false)
      expect(write(join(repo, 'notes.txt'))).toBe(false)
    } finally {
      removeDir(dir)
    }
  })

  it('blocks git clean and git stash only when they reach an untracked hook file', () => {
    const repo = realpathSync(tempDir('guard-git'))
    try {
      execFileSync('git', ['init', '-q', repo])
      mkdirSync(join(repo, '.claude'))
      writeFileSync(join(repo, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ command: 'contextia hook claude' }] }] } }))
      const run = (command: string): boolean => evaluate({ base: [repo], inline: { text: command, what: 'command' } }, undefined).block
      // Untracked: git clean -f and git stash -u take it away.
      expect(run('git clean -fd')).toBe(true)
      expect(run('git stash -u')).toBe(true)
      expect(run('git clean -n')).toBe(false)
      expect(run('git stash')).toBe(false)
      // Ignored: only -x / -X and stash --all reach it.
      writeFileSync(join(repo, '.gitignore'), '.claude/settings.local.json\n')
      expect(run('git clean -fd')).toBe(false)
      expect(run('git clean -fdX')).toBe(true)
      expect(run('git stash -u')).toBe(false)
      expect(run('git stash --all')).toBe(true)
    } finally {
      removeDir(repo)
    }
  })
})

describe('the block message', () => {
  it('names the kind with a masked preview, points to scan --explain, and to one allow list at the project root', () => {
    const r = reason(bash('cat config/prod.yml'))
    expect(r).toContain('config/prod.yml')
    expect(r).toContain(`"config/prod.yml" to ${join(proj, '.contextiaignore')}`)
    expect(r).toContain("contextia scan --explain config/prod.yml")
    // A file read names the kind with the same masked preview as a prompt.
    expect(r).toMatch(/stripe\w* \(\w+…\w+\)/)
    expect(r).not.toContain(STRIPE_KEY)
    const read = reason(tool('Read', { file_path: join(proj, '.env') }))
    expect(read).toMatch(/aws_access_key_id \(AK…\w+\)/)
    expect(read).not.toContain(AWS_KEY)
    const p = reason(evaluate({ base: base(), prompt: `deploy with ${STRIPE_KEY}` }, undefined))
    expect(p).toMatch(/stripe_live_key \(sk…\w+\)|stripe\w* \(\w+…\w+\)/)
    expect(p).not.toContain(STRIPE_KEY)
  })
})
