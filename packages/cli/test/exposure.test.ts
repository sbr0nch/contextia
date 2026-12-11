import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { deflateRawSync } from 'node:zlib'
import {
  agentStates,
  fileLines,
  filesInReach,
  readClaude,
  readCodex,
  readCopilot,
  readCursor,
  readExport,
  readGemini,
  readVsCode,
  render,
  runCheck,
  secretVariables,
  Seen,
  stringsOf,
  unprotectedKey,
  whereText,
  zipEntries,
  type CheckIo,
} from '../src/exposure.js'
import { install, type Env, type Launch } from '../src/install.js'
import { styleFor } from '../src/style.js'
import { AWS_KEY, GITHUB_TOKEN, STRIPE_KEY, removeDir, tempDir } from './agent-helpers.js'

// `contextia check` reads files that belong to other tools. Every test builds a home folder of
// its own, with the files as those tools write them.

const LAUNCH: Launch = { node: '/opt/node/bin/node', script: '/opt/lib/node_modules/@sbr0nch/contextia/dist/cli.js' }
const OPENAI_KEY = ['sk', 'proj', 'Q7d2LmV9xK4pT1rW8sZ3bN6cY0hJ5fA'].join('-') + 'gUe2RtY7iK9oP3aS5dF'
const AWS_SECRET = ['Zq8vT3nX7wK2', 'pL9mR4sY6bH1cJ5dF0gA', 'eW3uI8oM'].join('')
const PEM = (body: string, header = ''): string => `-----BEGIN RSA PRIVATE KEY-----\n${header}${body}\n-----END RSA PRIVATE KEY-----\n`
const plain = styleFor({ isTTY: false }, {})

let home: string
let env: Env

beforeEach(() => {
  home = tempDir('check')
  env = { home, cwd: home, platform: 'linux', vars: {} }
})

afterEach(() => {
  removeDir(home)
})

function put(rel: string, content: string | Buffer): string {
  const file = join(home, rel)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
  return file
}

const jsonl = (...rows: unknown[]): string => rows.map((r) => JSON.stringify(r)).join('\n') + '\n'

function seenTypes(seen: Seen): string[] {
  return seen.keys().map((k) => k.type).sort()
}

describe('stringsOf: what a message holds', () => {
  it('collects every string, without pictures, signatures or base64 blobs', () => {
    const blob = 'A'.repeat(5000)
    const got = stringsOf({
      content: [
        { type: 'text', text: 'here is the config file' },
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: blob } },
        { type: 'thinking', thinking: 'the model thinks about it', signature: 'EqQBCkYIBRgCKkB' + 'x'.repeat(400) },
        { type: 'tool_result', content: blob },
      ],
    })
    expect(got).toEqual(['here is the config file', 'the model thinks about it'])
  })
})

describe('fileLines', () => {
  it('reads lines longer than its buffer, and a last line without a newline', () => {
    const long = 'x'.repeat(3 * 1024 * 1024 + 17)
    const file = put('lines.txt', `first\n${long}\nthird\n\nlast`)
    expect([...fileLines(file)].map((l) => (l.length > 100 ? l.length : l))).toEqual(['first', long.length, 'third', '', 'last'])
  })
})

describe('Claude Code chats', () => {
  const cwd = '/home/dev/api'

  function session(id: string, rows: unknown[], dir = '-home-dev-api'): string {
    return put(join('.claude', 'projects', dir, `${id}.jsonl`), jsonl(...rows))
  }

  it('finds keys in prompts, tool calls and tool results, with the project and the date', () => {
    session('s1', [
      { type: 'user', sessionId: 's1', cwd, timestamp: '2026-11-02T10:00:00Z', message: { role: 'user', content: `deploy with ${GITHUB_TOKEN}` } },
      { type: 'assistant', sessionId: 's1', cwd, timestamp: '2026-11-02T10:00:05Z', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Bash', input: { command: `curl -u ${STRIPE_KEY}: https://api.stripe.com` } }] } },
      { type: 'user', sessionId: 's1', cwd, timestamp: '2026-11-02T10:00:09Z', message: { role: 'user', content: [{ type: 'tool_result', content: `AWS_ACCESS_KEY_ID=${AWS_KEY}\nAWS_SECRET_ACCESS_KEY=${AWS_SECRET}\n` }] } },
    ])
    const seen = new Seen({})
    expect(readClaude(env, seen)).toBe(1)
    expect(seenTypes(seen)).toEqual(['aws_access_key_id', 'aws_secret_access_key', 'github_token', 'stripe_live_key'])
    const gh = seen.keys().find((k) => k.type === 'github_token')!
    expect(gh.where).toEqual([{ source: 'claude', chats: 1, last: '2026-11-02T10:00:00.000Z', projects: [cwd], titles: [] }])
    expect(gh.preview).not.toContain(GITHUB_TOKEN.slice(4, 30))
    expect(seen.chats.get('claude')?.size).toBe(1)
  })

  it('does not count a prompt a hook blocked, a queued prompt, or what a tool told the app only', () => {
    session('s2', [
      { type: 'queue-operation', operation: 'enqueue', content: `my key is ${GITHUB_TOKEN}` },
      {
        type: 'system',
        subtype: 'informational',
        content: `UserPromptSubmit operation blocked by hook:\nContextia blocked this prompt: it contains github_token.\n\nOriginal prompt: my key is ${GITHUB_TOKEN}`,
      },
      { type: 'user', sessionId: 's2', message: { role: 'user', content: [{ type: 'tool_result', content: 'file edited' }] }, toolUseResult: { originalFile: `STRIPE=${STRIPE_KEY}` } },
      { type: 'last-prompt', leafUuid: 'x' },
    ])
    const seen = new Seen({})
    readClaude(env, seen)
    expect(seen.size).toBe(0)
    expect(seen.chats.get('claude')?.size).toBe(1)
  })

  it('leaves out the keys AWS and BIP39 print in their documentation', () => {
    session('s3', [
      { type: 'user', sessionId: 's3', message: { role: 'user', content: 'AKIAIOSFODNN7EXAMPLE and abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about' } },
      { type: 'user', sessionId: 's3', message: { role: 'user', content: 'legal winner thank year wave sausage worth useful legal winner thank yellow' } },
    ])
    const seen = new Seen({})
    readClaude(env, seen)
    expect(seen.size).toBe(0)
  })

  it('counts a key once per value, with every chat it was in and the newest date', () => {
    session('a', [{ type: 'user', sessionId: 'a', timestamp: '2026-10-01T00:00:00Z', message: { content: `token ${GITHUB_TOKEN}` } }])
    session('b', [{ type: 'user', sessionId: 'b', timestamp: '2026-12-01T00:00:00Z', message: { content: `again: \`${GITHUB_TOKEN}\`.` } }], '-home-dev-web')
    // a subagent's file belongs to the session that started it
    session(join('a', 'subagents', 'agent-1'), [{ type: 'assistant', sessionId: 'a', timestamp: '2026-10-01T00:01:00Z', message: { content: [{ type: 'text', text: GITHUB_TOKEN }] } }])
    const seen = new Seen({})
    readClaude(env, seen)
    const keys = seen.keys()
    expect(keys).toHaveLength(1)
    expect(keys[0]!.where[0]).toMatchObject({ chats: 2, last: '2026-12-01T00:00:00.000Z' })
    expect(seen.chats.get('claude')?.size).toBe(2)
  })

  it('merges a markdown-quoted value with the bare one', () => {
    const url = 'postgres://app:Xk29fLq7Vb3@db.internal:5432/app'
    session('m', [
      { type: 'user', sessionId: 'm', message: { content: `connect to ${url}` } },
      { type: 'assistant', sessionId: 'm', message: { content: [{ type: 'text', text: `I used \`${url}\`.` }] } },
    ])
    const seen = new Seen({})
    readClaude(env, seen)
    expect(seen.keys().filter((k) => k.type === 'db_connection_string')).toHaveLength(1)
  })

  it('keeps a value found only by its name apart, so it can be listed or counted', () => {
    session('n', [{ type: 'user', sessionId: 'n', message: { content: 'DB_PASSWORD=Hunter2Hunter2xyz' } }])
    const seen = new Seen({})
    readClaude(env, seen)
    expect(seen.keys().map((k) => [k.type, k.byName])).toEqual([['env_secret', true]])
  })

  it('reads CLAUDE_CONFIG_DIR when it is set', () => {
    put(join('elsewhere', 'projects', 'p', 's.jsonl'), jsonl({ type: 'user', sessionId: 's', message: { content: GITHUB_TOKEN } }))
    const seen = new Seen({})
    readClaude({ ...env, vars: { CLAUDE_CONFIG_DIR: join(home, 'elsewhere') } }, seen)
    expect(seen.size).toBe(1)
  })
})

describe('Codex chats', () => {
  it('reads response items, the first file format, and not the events shown in the app', () => {
    put(
      join('.codex', 'sessions', '2026', '11', '02', 'rollout-1.jsonl'),
      jsonl(
        { timestamp: '2026-11-02T09:00:00Z', type: 'session_meta', payload: { id: 'c1', cwd: '/work/shop' } },
        { timestamp: '2026-11-02T09:00:01Z', type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `key ${GITHUB_TOKEN}` }] } },
        { timestamp: '2026-11-02T09:00:02Z', type: 'response_item', payload: { type: 'function_call_output', call_id: 'x', output: `STRIPE=${STRIPE_KEY}` } },
        { timestamp: '2026-11-02T09:00:03Z', type: 'event_msg', payload: { type: 'user_message', message: `shown only: ${OPENAI_KEY}` } },
        { timestamp: '2026-11-02T09:00:04Z', type: 'response_item', payload: { type: 'reasoning', encrypted_content: 'gAAAA' + 'b'.repeat(3000) } },
      ),
    )
    put(join('.codex', 'sessions', 'rollout-old.jsonl'), jsonl({ id: 'old', timestamp: '2025-05-01T00:00:00Z' }, { type: 'message', role: 'user', content: [{ type: 'input_text', text: OPENAI_KEY.replace('Q7', 'Z9') }] }))
    const seen = new Seen({})
    expect(readCodex(env, seen)).toBe(2)
    expect(seenTypes(seen)).toEqual(['github_token', 'openai_key', 'stripe_live_key'])
    expect(seen.keys().find((k) => k.type === 'github_token')!.where[0]!.projects).toEqual(['/work/shop'])
  })
})

describe('Gemini CLI chats', () => {
  it('reads the user and model messages, and the chats saved with /chat save', () => {
    put(
      join('.gemini', 'tmp', 'shop', 'chats', 'session-2026-11-02.json'),
      JSON.stringify({
        sessionId: 'g1',
        messages: [
          { type: 'user', timestamp: '2026-11-02T08:00:00Z', content: `use ${GITHUB_TOKEN}` },
          { type: 'info', content: `an app notice with ${STRIPE_KEY}` },
          { type: 'gemini', content: 'done', toolCalls: [{ name: 'read_file', result: [{ functionResponse: { response: { output: OPENAI_KEY } } }] }] },
        ],
      }),
    )
    put(join('.gemini', 'tmp', 'a'.repeat(64), 'checkpoint-deploy.json'), JSON.stringify([{ role: 'user', parts: [{ text: `AWS ${AWS_KEY} ${AWS_SECRET}` }] }]))
    const seen = new Seen({})
    expect(readGemini(env, seen)).toBe(2)
    expect(seenTypes(seen)).toEqual(['aws_access_key_id', 'aws_secret_access_key', 'github_token', 'openai_key'])
    expect(seen.keys().find((k) => k.type === 'github_token')!.where[0]!.projects).toEqual(['shop'])
    expect(seen.keys().find((k) => k.type === 'aws_access_key_id')!.where[0]!.projects).toEqual([])
  })
})

describe('Copilot CLI chats', () => {
  it('reads what the model was sent: the prompt as a hook changed it, not the hooks’ own events', () => {
    put(
      join('.copilot', 'session-state', 'k1', 'events.jsonl'),
      jsonl(
        { type: 'user.message', timestamp: '2026-11-03T00:00:00Z', data: { content: `key ${GITHUB_TOKEN}`, transformedContent: 'key ⟨redacted:github_token⟩' } },
        { type: 'hook.end', data: { output: `Contextia blocked ${STRIPE_KEY}` } },
        { type: 'tool.execution_complete', data: { result: { content: `OPENAI_API_KEY=${OPENAI_KEY}` } } },
      ),
    )
    const seen = new Seen({})
    expect(readCopilot(env, seen)).toBe(1)
    expect(seenTypes(seen)).toEqual(['openai_key'])
  })
})

describe('VS Code chats', () => {
  it('reads chat sessions from the app data folder on each system', () => {
    const appData = join(home, 'AppData', 'Roaming')
    const win: Env = { ...env, platform: 'win32', vars: { APPDATA: appData } }
    put(
      join('AppData', 'Roaming', 'Code', 'User', 'workspaceStorage', 'abc123', 'chatSessions', 'chat1.json'),
      JSON.stringify({ lastMessageDate: 1764600000000, requests: [{ message: { text: `why does ${GITHUB_TOKEN} fail` }, response: [{ value: 'It was revoked.' }] }] }),
    )
    put(join('AppData', 'Roaming', 'Code', 'User', 'workspaceStorage', 'abc123', 'other', 'chat2.json'), JSON.stringify({ text: STRIPE_KEY }))
    const seen = new Seen({})
    expect(readVsCode(win, seen)).toBe(1)
    expect(seenTypes(seen)).toEqual(['github_token'])
    expect(seen.keys()[0]!.where[0]!.last).toBe(new Date(1764600000000).toISOString())
  })
})

const sqlite = await import('node:sqlite' as string).catch(() => undefined)

describe('Cursor chats', () => {
  it.runIf(sqlite !== undefined)('reads the chat rows of its database and not its own sign-in', async () => {
    const { DatabaseSync } = sqlite as { DatabaseSync: new (f: string) => { exec(s: string): void; prepare(s: string): { run(...a: unknown[]): void }; close(): void } }
    const file = join(home, '.config', 'Cursor', 'User', 'globalStorage', 'state.vscdb')
    mkdirSync(dirname(file), { recursive: true })
    const db = new DatabaseSync(file)
    db.exec('CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB); CREATE TABLE cursorDiskKV (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)')
    db.prepare('INSERT INTO ItemTable VALUES (?, ?)').run('cursorAuth/accessToken', OPENAI_KEY)
    const kv = db.prepare('INSERT INTO cursorDiskKV VALUES (?, ?)')
    kv.run('composerData:c1', JSON.stringify({ name: 'Fix the deploy', lastUpdatedAt: 1764600000000 }))
    kv.run('bubbleId:c1:b1', JSON.stringify({ type: 1, text: `the token is ${GITHUB_TOKEN}`, richText: JSON.stringify({ root: { text: GITHUB_TOKEN } }) }))
    kv.run('bubbleId:c1:b2', Buffer.from(JSON.stringify({ type: 2, toolFormerData: { result: `STRIPE_KEY=${STRIPE_KEY}` } })))
    kv.run('composerData:c0', JSON.stringify({ name: 'Old chat', createdAt: 1700000000000, conversation: [{ type: 1, text: `AWS ${AWS_KEY} ${AWS_SECRET}` }] }))
    db.close()
    const seen = new Seen({})
    expect(readCursor(env, seen)).toBe(2)
    expect(seenTypes(seen)).toEqual(['aws_access_key_id', 'aws_secret_access_key', 'github_token', 'stripe_live_key'])
    expect(seen.keys().find((k) => k.type === 'github_token')!.where[0]!.titles).toEqual(['Fix the deploy'])
  })

  it('says why it cannot read them on a Node.js without SQLite', () => {
    put(join('.config', 'Cursor', 'User', 'globalStorage', 'state.vscdb'), '')
    const real = Object.getOwnPropertyDescriptor(process, 'getBuiltinModule')
    Object.defineProperty(process, 'getBuiltinModule', { value: () => undefined, configurable: true, writable: true })
    try {
      expect(readCursor(env, new Seen({}))).toBe('it keeps its chats in a database this Node.js cannot open (22.5 or later can)')
    } finally {
      if (real) Object.defineProperty(process, 'getBuiltinModule', real)
      else delete (process as { getBuiltinModule?: unknown }).getBuiltinModule
    }
  })

  it('says nothing when Cursor is not on this computer', async () => {
    expect(readCursor(env, new Seen({}))).toBe(0)
  })
})

// ---- exports ------------------------------------------------------------------------------

/** A ZIP archive, deflated or stored, in the ZIP64 layout when asked. */
function zip(files: Array<{ name: string; data: string; store?: boolean }>, zip64 = false): Buffer {
  const parts: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const f of files) {
    const raw = Buffer.from(f.data)
    const body = f.store ? raw : deflateRawSync(raw)
    const name = Buffer.from(f.name)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(f.store ? 0 : 8, 8)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    parts.push(local, name, body)
    const extra = Buffer.alloc(zip64 ? 28 : 0)
    if (zip64) {
      extra.writeUInt16LE(0x0001, 0)
      extra.writeUInt16LE(24, 2)
      extra.writeBigUInt64LE(BigInt(raw.length), 4)
      extra.writeBigUInt64LE(BigInt(body.length), 12)
      extra.writeBigUInt64LE(BigInt(offset), 20)
    }
    const cd = Buffer.alloc(46)
    cd.writeUInt32LE(0x02014b50, 0)
    cd.writeUInt16LE(f.store ? 0 : 8, 10)
    cd.writeUInt32LE(zip64 ? 0xffffffff : body.length, 20)
    cd.writeUInt32LE(zip64 ? 0xffffffff : raw.length, 24)
    cd.writeUInt16LE(name.length, 28)
    cd.writeUInt16LE(extra.length, 30)
    cd.writeUInt32LE(zip64 ? 0xffffffff : offset, 42)
    central.push(cd, name, extra)
    offset += 30 + name.length + body.length
  }
  const cdBuf = Buffer.concat(central)
  const tail: Buffer[] = []
  if (zip64) {
    const rec = Buffer.alloc(56)
    rec.writeUInt32LE(0x06064b50, 0)
    rec.writeBigUInt64LE(44n, 4)
    rec.writeBigUInt64LE(BigInt(files.length), 24)
    rec.writeBigUInt64LE(BigInt(files.length), 32)
    rec.writeBigUInt64LE(BigInt(cdBuf.length), 40)
    rec.writeBigUInt64LE(BigInt(offset), 48)
    const loc = Buffer.alloc(20)
    loc.writeUInt32LE(0x07064b50, 0)
    loc.writeBigUInt64LE(BigInt(offset + cdBuf.length), 8)
    tail.push(rec, loc)
  }
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(zip64 ? 0xffff : files.length, 8)
  eocd.writeUInt16LE(zip64 ? 0xffff : files.length, 10)
  eocd.writeUInt32LE(cdBuf.length, 12)
  eocd.writeUInt32LE(zip64 ? 0xffffffff : offset, 16)
  return Buffer.concat([...parts, cdBuf, ...tail, eocd])
}

const CHATGPT = JSON.stringify([
  {
    title: 'Deploy script help',
    conversation_id: 'g-1',
    create_time: 1764000000,
    mapping: {
      root: { message: null },
      a: { message: { author: { role: 'user' }, create_time: 1764000100.5, content: { content_type: 'text', parts: [`my token ${GITHUB_TOKEN}`] } } },
      b: { message: { author: { role: 'assistant' }, create_time: 1764000200, content: { content_type: 'text', parts: ['Never paste tokens.'] } } },
    },
  },
])

const CLAUDE_AI = JSON.stringify([
  {
    uuid: 'c-1',
    name: 'Payments',
    created_at: '2026-09-01T00:00:00Z',
    chat_messages: [{ sender: 'human', created_at: '2026-09-01T00:00:01Z', text: 'see attached', attachments: [{ file_name: '.env', extracted_content: `STRIPE_SECRET_KEY=${STRIPE_KEY}` }] }],
  },
])

describe('exports from chatgpt.com and claude.ai', () => {
  it('reads ChatGPT conversations.json, with the chat title and date', () => {
    const seen = new Seen({})
    expect(readExport(put('conversations.json', CHATGPT), seen)).toBe(1)
    const k = seen.keys()[0]!
    expect(k.type).toBe('github_token')
    expect(k.where[0]).toMatchObject({ source: 'export:conversations.json', chats: 1, titles: ['Deploy script help'], last: new Date(1764000100500).toISOString() })
    expect(whereText(k.where[0]!)).toBe(`conversations.json, “Deploy script help”, ${new Date(1764000100500).toISOString().slice(0, 10)}`)
  })

  it('reads a Claude export with the text of attached files', () => {
    const seen = new Seen({})
    readExport(put('claude.json', CLAUDE_AI), seen)
    expect(seenTypes(seen)).toEqual(['stripe_live_key'])
  })

  it('reads the .zip as downloaded, deflated, stored, and in the ZIP64 layout', () => {
    const archive = zip([
      { name: 'chat.html', data: '<html>' + GITHUB_TOKEN + '</html>' },
      { name: 'conversations.json', data: CHATGPT },
      { name: 'projects.json', data: JSON.stringify([{ uuid: 'p', name: 'Infra', docs: [{ filename: 'notes.md', content: `OPENAI_API_KEY=${OPENAI_KEY}` }] }]), store: true },
    ])
    for (const [name, bytes] of [['export.zip', archive], ['export64.zip', zip([{ name: 'data/conversations.json', data: CLAUDE_AI }], true)]] as const) {
      const seen = new Seen({})
      readExport(put(name, bytes), seen)
      expect(seen.size).toBeGreaterThan(0)
    }
    const seen = new Seen({})
    readExport(join(home, 'export.zip'), seen)
    // chat.html repeats the chats for a browser: not read again
    expect(seenTypes(seen)).toEqual(['github_token', 'openai_key'])
    expect(zipEntries(join(home, 'export64.zip'), () => true).map((e) => e.name)).toEqual(['data/conversations.json'])
  })

  it('refuses a ZIP without chats and a file that is not one', () => {
    expect(() => readExport(put('photos.zip', zip([{ name: 'a.jpg', data: 'x' }])), new Seen({}))).toThrow(/no conversations.json/)
    expect(() => readExport(put('fake.zip', 'not a zip'), new Seen({}))).toThrow(/not a ZIP/)
    expect(() => readExport(put('bad.json', '{oops'), new Seen({}))).toThrow(/not JSON/)
  })
})

// ---- keys within reach --------------------------------------------------------------------

function opensshKey(cipher: string): string {
  const magic = Buffer.from('openssh-key-v1\0', 'latin1')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(cipher.length)
  const body = Buffer.concat([magic, len, Buffer.from(cipher), Buffer.alloc(40, 7)]).toString('base64')
  return `-----BEGIN OPENSSH PRIVATE KEY-----\n${body.match(/.{1,70}/g)!.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`
}

describe('unprotectedKey', () => {
  it('tells a key without a passphrase from one with', () => {
    expect(unprotectedKey(opensshKey('none'))).toBe(true)
    expect(unprotectedKey(opensshKey('aes256-ctr'))).toBe(false)
    expect(unprotectedKey(PEM('MIIEow'))).toBe(true)
    expect(unprotectedKey(PEM('MIIEow', 'Proc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,ABC\n\n'))).toBe(false)
    expect(unprotectedKey('-----BEGIN ENCRYPTED PRIVATE KEY-----\nMIIF\n-----END ENCRYPTED PRIVATE KEY-----')).toBe(false)
    expect(unprotectedKey('PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\n')).toBe(true)
    expect(unprotectedKey('PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: aes256-cbc\n')).toBe(false)
    expect(unprotectedKey('ssh-ed25519 AAAAC3Nza user@host')).toBeUndefined()
  })
})

describe('filesInReach', () => {
  it('counts the credentials each file holds, not the files that hold none', () => {
    put('.aws/credentials', `[default]\naws_access_key_id = ${AWS_KEY}\naws_secret_access_key = ${AWS_SECRET}\n\n[prod]\naws_access_key_id=${AWS_KEY}\naws_secret_access_key=${AWS_SECRET}\n`)
    put('.npmrc', '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n')
    put('.docker/config.json', JSON.stringify({ auths: { 'ghcr.io': {} }, credsStore: 'osxkeychain' }))
    put('.config/gh/hosts.yml', `github.com:\n    oauth_token: ${GITHUB_TOKEN}\n    user: dev\n`)
    put('.git-credentials', 'https://dev:s3cr3tpass@github.com\n')
    put('.kube/config', 'users:\n- name: eks\n  user:\n    exec:\n      command: aws\n')
    put('.ssh/id_ed25519', opensshKey('none'))
    put('.ssh/id_ed25519.pub', 'ssh-ed25519 AAAA dev')
    put('.ssh/id_rsa', opensshKey('aes256-ctr'))
    put('.zsh_history', `: 1700000000:0;curl -H "Authorization: Bearer ${GITHUB_TOKEN}" https://api.github.com\n: 1700000001:0;ls\n`)
    put('.bashrc', `export PATH=$HOME/bin:$PATH\nexport OPENAI_API_KEY=${OPENAI_KEY}\n`)
    const got = filesInReach(env, {}, false).map((f) => [f.path.slice(home.length + 1).replace(/\\/g, '/'), f.what])
    expect(got).toEqual([
      ['.aws/credentials', '2 AWS keys'],
      ['.git-credentials', '1 Git password'],
      ['.config/gh/hosts.yml', '1 GitHub token'],
      ['.ssh/id_ed25519', 'a private key without a passphrase'],
      ['.bashrc', '1 key written in it'],
      ['.zsh_history', '1 key in commands typed'],
    ])
  })

  it('finds the Windows places: %APPDATA% for gh, and the PowerShell history', () => {
    const win: Env = { ...env, platform: 'win32', vars: { APPDATA: join(home, 'AppData', 'Roaming') } }
    put('AppData/Roaming/GitHub CLI/hosts.yml', `github.com:\n  oauth_token: ${GITHUB_TOKEN}\n`)
    put('AppData/Roaming/Microsoft/Windows/PowerShell/PSReadLine/ConsoleHost_history.txt', `$env:STRIPE_KEY="${STRIPE_KEY}"\r\n`)
    put('_netrc', 'machine api.heroku.com login dev password abcdef123456\n')
    expect(filesInReach(win, {}, false).map((f) => f.what)).toEqual(['1 password', '1 GitHub token', '1 key in commands typed'])
  })
})

describe('secretVariables', () => {
  it('names the variables that hold a key, by name or by format, and never returns a value', () => {
    const names = secretVariables(
      {
        OPENAI_API_KEY: OPENAI_KEY,
        DEPLOY_NOTE: `use ${GITHUB_TOKEN}`,
        PWD: '/home/dev',
        SSH_AUTH_SOCK: '/tmp/ssh-agent.sock',
        GIT_CONFIG_KEY_0: 'http.proxy',
        GPG_TTY: '/dev/pts/1',
        API_TOKEN_FILE: '/run/secrets/token',
        ENABLE_AUTH: 'true',
        SHORT_TOKEN: 'abc',
        DATABASE_PASSWORD: 'correct-horse-battery',
        AWS_ACCESS_KEY_ID: 'AKIAIOSFODNN7EXAMPLE',
      },
      {},
    )
    expect(names).toEqual(['DATABASE_PASSWORD', 'DEPLOY_NOTE', 'OPENAI_API_KEY'])
  })
})

describe('agentStates', () => {
  it('says which agents found on this computer have the hook', () => {
    mkdirSync(join(home, '.claude'))
    mkdirSync(join(home, '.cursor'))
    const launch: Launch = { node: process.execPath, script: put('contextia/dist/cli.js', '') }
    install('claude', 'user', launch, env)
    expect(agentStates(env, launch)).toEqual([
      { tool: 'claude', name: 'Claude Code', state: 'on' },
      { tool: 'cursor', name: 'Cursor', state: 'off' },
    ])
    // the hook names a Node or a script that is not there any more
    expect(agentStates(env, LAUNCH)[0]).toMatchObject({ tool: 'claude', state: 'on' })
    const moved = { ...env }
    install('claude', 'user', LAUNCH, moved)
    expect(agentStates(moved, LAUNCH)[0]).toMatchObject({ tool: 'claude', state: 'broken' })
  })
})

// ---- the command --------------------------------------------------------------------------

function io(overrides: Partial<CheckIo> = {}): { out: string[]; err: string[]; io: CheckIo } {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: { version: '9.9.9', env, launch: LAUNCH, stdout: (s) => out.push(s), stderr: (s) => err.push(s), style: plain, errStyle: plain, ...overrides },
  }
}

describe('contextia check', () => {
  it('on a clean computer: none found, exit 0, nothing sent', async () => {
    const c = io()
    expect(await runCheck([], c.io)).toBe(0)
    const text = c.out.join('')
    expect(text).toContain('Keys an AI has already seen')
    expect(text).toContain('None found (no saved chats found)')
    expect(text).toContain('None found in the usual credential files')
    expect(text).toContain('No coding agent found on this computer.')
    expect(text).toContain('Nothing was sent anywhere')
    expect(c.err.join('')).toBe('')
  })

  it('lists what it found, the advice, and the agents without the hook; exit 1', async () => {
    mkdirSync(join(home, '.cursor'))
    put(join('.claude', 'projects', 'p', 's.jsonl'), jsonl({ type: 'user', sessionId: 's', timestamp: '2026-11-02T10:00:00Z', message: { content: `${GITHUB_TOKEN} and DB_PASSWORD=Hunter2Hunter2xyz` } }))
    put('.npmrc', '//registry.npmjs.org/:_authToken=npm_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8\n')
    const c = io({ env: { ...env, vars: { GH_TOKEN: GITHUB_TOKEN } } })
    expect(await runCheck([], c.io)).toBe(1)
    const text = c.out.join('')
    expect(text).toMatch(/critical {2}GitHub token +gh.{1,3}….{1,4} +Claude Code, 1 chat, 2026-11-02/)
    expect(text).toContain('1 more value looks like a secret only by its name (PASSWORD=…): --all lists them.')
    expect(text).toContain('Deleting a chat does not take a key back')
    expect(text).toMatch(/~[\\/]\.npmrc +1 npm token/)
    expect(text).toContain('environment  1 variable: GH_TOKEN')
    expect(text).toMatch(/Claude Code +off {2}contextia install claude/)
    expect(text).toMatch(/Cursor +off {2}contextia install cursor/)
    expect(text).toContain('Read: Claude Code 1 chat.')
    expect(text).not.toContain(GITHUB_TOKEN)
    expect(text).not.toContain('Hunter2')

    const all = io({ env: { ...env, vars: { GH_TOKEN: GITHUB_TOKEN } } })
    await runCheck(['--all'], all.io)
    expect(all.out.join('')).toMatch(/critical {2}Secret in KEY=value +H…z +Claude Code/)
    expect(all.out.join('')).not.toContain('more value looks like')
  })

  it('--json: the same, for a script, with no value in it', async () => {
    put(join('.claude', 'projects', 'p', 's.jsonl'), jsonl({ type: 'user', sessionId: 's', message: { content: GITHUB_TOKEN } }))
    const c = io()
    expect(await runCheck(['--json'], c.io)).toBe(1)
    const j = JSON.parse(c.out.join('')) as Record<string, unknown>
    expect(j).toMatchObject({ seen: [{ type: 'github_token', byName: false, where: [{ source: 'claude', chats: 1 }] }], seenByNameOnly: 0, files: [], variables: [], read: [{ source: 'claude', chats: 1 }], notRead: [] })
    expect(c.out.join('')).not.toContain(GITHUB_TOKEN)
  })

  it('reads an export named on the command line', async () => {
    const c = io()
    expect(await runCheck([put('chatgpt.zip', zip([{ name: 'conversations.json', data: CHATGPT }]))], c.io)).toBe(1)
    expect(c.out.join('')).toContain('chatgpt.zip, “Deploy script help”')
    expect(c.out.join('')).toContain('Read: chatgpt.zip 1 chat.')
    expect(c.out.join('')).not.toContain('export them, then run')
  })

  it('--verify asks each key’s provider, and says so', async () => {
    put(join('.claude', 'projects', 'p', 's.jsonl'), jsonl({ type: 'user', sessionId: 's', message: { content: `${GITHUB_TOKEN} ${STRIPE_KEY}` } }))
    const asked: string[] = []
    const fetch = async (url: string): Promise<Response> => {
      asked.push(new URL(url).host)
      return new Response('{}', { status: url.includes('github') ? 200 : 401 })
    }
    const c = io({ verify: { fetch } })
    expect(await runCheck(['--verify'], c.io)).toBe(1)
    const text = c.out.join('')
    expect(text).toMatch(/GitHub token .* live {4} Claude Code/)
    expect(text).toMatch(/Stripe live key .* not live Claude Code/)
    expect(text).toContain('each key went only to its own provider')
    expect(asked.sort()).toEqual(['api.github.com', 'api.stripe.com'])
  })

  it('refuses an unknown option and a file it cannot read, with exit 2', async () => {
    const a = io()
    expect(await runCheck(['--fast'], a.io)).toBe(2)
    expect(a.err.join('')).toContain("unknown option '--fast' for check")
    const b = io()
    expect(await runCheck([join(home, 'missing.zip')], b.io)).toBe(2)
    expect(b.err.join('')).toContain('cannot read')
    const h = io()
    expect(await runCheck(['--help'], h.io)).toBe(0)
    expect(h.out.join('')).toContain('Usage: contextia check')
  })

  it('shows progress on a terminal only, and clears it', async () => {
    const tty = styleFor({ isTTY: true }, {})
    const c = io({ errStyle: tty })
    await runCheck([], c.io)
    expect(c.err.join('')).toContain('reading Claude Code chats...')
    expect(c.err.at(-1)).toBe('\r\x1b[K')
    const j = io({ errStyle: tty })
    await runCheck(['--json'], j.io)
    expect(j.err).toEqual([])
  })

  it('renders at most 40 keys and says how many more', () => {
    const seen = new Seen({})
    for (let i = 0; i < 45; i++) seen.add({ source: 'claude', chat: 'c' }, [`ghp_${String(i).padStart(2, '0')}c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8x9`])
    const text = render(
      { seen: seen.keys(), files: [], variables: [], agents: [], histories: { read: [{ source: 'claude', chats: 1 }], notRead: [{ source: 'windsurf', why: 'it keeps its chats in a format Contextia cannot read' }] }, exports: [] },
      { style: plain, version: '1', all: false, verified: false, env },
    )
    expect(text.match(/GitHub token/g)).toHaveLength(40)
    expect(text).toContain('…and 5 more: --json lists them all.')
    expect(text).toContain('Not read: Windsurf, because it keeps its chats in a format Contextia cannot read.')
  })
})
