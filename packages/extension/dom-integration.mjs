// End-to-end check of the content script against the DOM shapes the supported
// sites actually use.
//
//   npm run test:dom --workspace @sbr0nch/contextia-extension
//
// This loads the built extension into Chromium and drives real composers, which
// is the only way to catch the class of bug it exists for. `getText` used to
// read `textContent`, and because every one of these editors is block-based,
// that concatenated a multi-line prompt into one unbroken run of characters:
// secrets at a block boundary stopped matching and nothing was flagged. The unit
// suite was green throughout, because happy-dom and a hand-built fixture agreed
// with the implementation about what a composer looks like.
//
// Each case asserts against the badge the extension itself renders, so what is
// verified is what a user would see. The attached-file cases assert on what the
// page's own listeners receive, and the welcome cases on the page a first
// install opens.

import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync, statSync, utimesSync } from 'node:fs'
import { resolve, dirname, join } from 'node:path'
import { PERSONAL_DATA } from '@sbr0nch/contextia-engine'
import { tmpdir } from 'node:os'
import { createHash } from 'node:crypto'
import { zipXml } from './zip-text.mjs'
import { launchWithExtension } from './browser.mjs'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(here, 'dist')

const AWS = 'AKIAIOSFODNN7EXAMPLE'
const GH = 'ghp_' + 'a'.repeat(36)

const page = (body) => `<!doctype html><html><head><meta charset="utf-8"><title>chat</title>
<style>body{margin:0;background:#111;color:#eee;font:15px system-ui}
 .box{width:640px;margin:120px auto;padding:12px;border:1px solid #333;border-radius:10px}
 .ProseMirror p, .ql-editor p{margin:.5em 0}</style></head>
<body><div class="box">${body}</div></body></html>`

// Every case holds two secrets split across separate blocks, which is where
// concatenation without a separator destroys the match.
const CASES = [
  {
    name: 'Lexical, paragraphs',
    html: `<div id="prompt-textarea" contenteditable="true"><p>deploy with ${AWS}</p><p>token ${GH}</p></div>`,
    expect: 2,
  },
  {
    name: 'ProseMirror, paragraphs',
    html: `<div class="ProseMirror" contenteditable="true"><p>deploy with ${AWS}</p><p>token ${GH}</p></div>`,
    expect: 2,
  },
  {
    name: 'Quill, paragraphs',
    html: `<div class="ql-editor" contenteditable="true"><p>deploy with ${AWS}</p><p>token ${GH}</p></div>`,
    expect: 2,
  },
  {
    name: 'contenteditable, div blocks',
    html: `<div contenteditable="true">deploy with ${AWS}<div>token ${GH}</div></div>`,
    expect: 2,
  },
  {
    name: 'textarea, newlines',
    html: `<main><textarea style="width:600px;height:80px">deploy with ${AWS}\ntoken ${GH}</textarea></main>`,
    expect: 2,
  },
  {
    name: 'single block, one secret',
    html: `<div class="ProseMirror" contenteditable="true"><p>deploy with ${AWS}</p></div>`,
    expect: 1,
  },
  {
    name: 'clean prompt stays quiet',
    html: `<div class="ProseMirror" contenteditable="true"><p>hello there</p><p>how are you</p></div>`,
    expect: 0,
  },
]

async function badgeCount(pg) {
  // The indicator lives in the page; its count element carries the number the
  // user sees. Empty means nothing flagged.
  return pg.evaluate(() => {
    const walk = (root) => {
      const hit = root.querySelector?.('.cx-count')
      if (hit) return hit.textContent?.trim() ?? ''
      for (const el of root.querySelectorAll?.('*') ?? []) {
        if (el.shadowRoot) {
          const inner = walk(el.shadowRoot)
          if (inner !== null) return inner
        }
      }
      return null
    }
    const found = walk(document)
    return found === null ? null : found === '' ? 0 : Number(found)
  })
}

// Block mode must stop a send that comes right after the secret appears. The
// content script rescans on a 150 ms debounce, so the findings it decided from
// could be stale: measured in Chromium, an Enter pressed 0 to 100 ms after the
// secret landed reached the site, and one at 200 ms did not. Each case types the
// secret, presses Enter after the delay, and asks whether the page saw the Enter.
const RACE_DELAYS = [0, 20, 100]
async function blockRace(ctx, sw) {
  let failed = 0
  await sw.evaluate(() => chrome.storage.local.set({ settings: { mode: 'block' } }))
  try {
    for (const delay of RACE_DELAYS) {
      const pg = await ctx.newPage()
      await pg.route('**/*', (r) =>
        r.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: page(`<form><textarea id="t" style="width:600px;height:80px"></textarea></form>
<script>window.sent=0;document.getElementById('t').addEventListener('keydown',e=>{if(e.key==='Enter')window.sent++})</script>`),
        }),
      )
      await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
      await pg.waitForTimeout(700)
      await pg.focus('#t')
      await pg.keyboard.insertText('token ' + GH)
      if (delay) await pg.waitForTimeout(delay)
      await pg.keyboard.press('Enter')
      await pg.waitForTimeout(300)
      const sent = await pg.evaluate(() => window.sent)
      const ok = sent === 0
      if (!ok) failed++
      console.log(`  ${ok ? 'ok  ' : 'FAIL'}  block, Enter ${String(delay).padStart(3)} ms after the secret   reached the site ${sent} time(s)`)
      await pg.close()
    }
  } finally {
    await sw.evaluate(() => chrome.storage.local.remove('settings'))
  }
  return failed
}

// A page can hold more than one editor: the chat composer, and the box that opens when a
// sent message is edited. The handlers decided from the first visible composer, so a send
// from the second one was judged on the first one's (empty) text and went through.
const TWO_EDITORS = [
  { name: 'Enter in the edit box, which holds the secret', press: '#edit', secretIn: '#edit', expectSent: 0 },
  { name: 'click on the edit box\'s own send button', click: '#edit-send', secretIn: '#edit', expectSent: 0 },
  { name: 'Enter in the main composer, which holds the secret', press: '#prompt-textarea', secretIn: '#prompt-textarea', expectSent: 0 },
  { name: 'Enter in the edit box when only the main composer holds a secret', press: '#edit', secretIn: '#prompt-textarea', expectSent: 1 },
  { name: 'Enter in the edit box, nothing anywhere', press: '#edit', secretIn: null, expectSent: 1 },
]
async function twoEditors(ctx, sw) {
  let failed = 0
  await sw.evaluate(() => chrome.storage.local.set({ settings: { mode: 'block' } }))
  try {
    for (const c of TWO_EDITORS) {
      const pg = await ctx.newPage()
      await pg.route('**/*', (r) =>
        r.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: page(`<textarea id="prompt-textarea" style="width:500px;height:50px"></textarea>
<form id="f" onsubmit="event.preventDefault(); window.sent++"><textarea id="edit" style="width:500px;height:50px"></textarea><button id="edit-send" type="submit">Send</button></form>
<script>window.sent=0
for (const id of ['prompt-textarea','edit']) document.getElementById(id).addEventListener('keydown',e=>{if(e.key==='Enter')window.sent++})</script>`),
        }),
      )
      await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
      await pg.waitForTimeout(700)
      if (c.secretIn) {
        await pg.focus(c.secretIn)
        await pg.keyboard.insertText('token ' + GH)
        await pg.waitForTimeout(400) // past the debounce: this case is about WHICH editor, not about timing
      }
      if (c.press) {
        await pg.focus(c.press)
        await pg.keyboard.press('Enter')
      } else {
        await pg.click(c.click)
      }
      await pg.waitForTimeout(300)
      const sent = await pg.evaluate(() => window.sent)
      const ok = sent === c.expectSent
      if (!ok) failed++
      console.log(`  ${ok ? 'ok  ' : 'FAIL'}  two editors: ${c.name.padEnd(62)} reached the site ${sent} time(s), expected ${c.expectSent}`)
      await pg.close()
    }
  } finally {
    await sw.evaluate(() => chrome.storage.local.remove('settings'))
  }
  return failed
}

// One form, two editors: a system prompt and the message box. A send carries both, so a secret in
// either must stop it, whichever has the focus. The first editor in the form used to be the only one read.
const FORM_EDITORS = [
  { name: 'secret in the message box, focus on the button', secretIn: '#msg', focus: '#go', expectSent: 0 },
  { name: 'secret in the system prompt, message box focused', secretIn: '#sys', focus: '#msg', expectSent: 0 },
  { name: 'secret in the system prompt, nothing focused', secretIn: '#sys', focus: '#go', expectSent: 0 },
  { name: 'nothing secret in either', secretIn: null, focus: '#go', expectSent: 1 },
]
async function formEditors(ctx, sw) {
  let failed = 0
  await sw.evaluate(() => chrome.storage.local.set({ settings: { mode: 'block' } }))
  try {
    for (const c of FORM_EDITORS) {
      const pg = await ctx.newPage()
      await pg.route('**/*', (r) =>
        r.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: page(`<form id="f" onsubmit="event.preventDefault(); window.sent++"><textarea id="sys" style="width:500px;height:50px"></textarea><textarea id="msg" style="width:500px;height:50px"></textarea><button id="go" type="submit" aria-label="Send message">Send</button></form><script>window.sent=0</script>`),
        }),
      )
      await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
      await pg.waitForTimeout(700)
      if (c.secretIn) {
        await pg.focus(c.secretIn)
        await pg.keyboard.insertText('token ' + GH)
        await pg.waitForTimeout(400)
      }
      await pg.focus(c.focus)
      await pg.click('#go')
      await pg.waitForTimeout(300)
      const sent = await pg.evaluate(() => window.sent)
      const ok = sent === c.expectSent
      if (!ok) failed++
      console.log(`  ${ok ? 'ok  ' : 'FAIL'}  one form, two editors: ${c.name.padEnd(52)} reached the site ${sent} time(s), expected ${c.expectSent}`)
      await pg.close()
    }
  } finally {
    await sw.evaluate(() => chrome.storage.local.remove('settings'))
  }
  return failed
}

// ---------------------------------------------------------------------------------------------
// Attached files
//
// A text file a person attaches (picked, dropped or pasted) is held, read and scanned, and the
// site gets the original, a redacted copy, or nothing. Each case builds a page that takes files
// the way chat sites do and asserts on what that page's own listeners received: names, types,
// the bytes (by SHA-256), whether the event was the browser's own, and how long it took.
// Drops are real ones, made by the browser from files on disk (CDP Input.dispatchDragEvent);
// picks go through the browser's file input (Playwright setInputFiles); pastes are dispatched
// by the page, since a headless browser has no clipboard holding files.

const DBPW = 'S3cr3t' + 'Passw0rd'
const GHF = 'ghp_' + 'aB3dE6gH9jK2mN5pQ8rS1tV4wX7yZ0cF3hL6'
const SECRETS = [AWS, GHF, DBPW]
const ENV = ['# deploy settings', `AWS_ACCESS_KEY_ID=${AWS}`, `GITHUB_TOKEN=${GHF}`, `DATABASE_URL=postgres://app:${DBPW}@db.internal:5432/app`, 'DEBUG=true', 'REGION=eu-west-1', ''].join('\n')
// what a redacted copy holds: a numbered placeholder named after the key (each key is the first
// of its kind in its tab)
const PH = (type) => `[${type.toUpperCase()}_1]`
const ENV_REDACTED = ENV.replace(AWS, PH('aws_access_key_id')).replace(GHF, PH('github_token')).replace(`postgres://app:${DBPW}@db.internal:5432`, PH('db_connection_string'))
const ENV_SUMMARY = '.env contains 3 secrets: AWS access key ID, GitHub token, Connection string with credentials'
const T = new Date('2026-11-30T09:00:00Z')

const sha = (b) => createHash('sha256').update(b).digest('hex')
const logLines = (bytes) => {
  const out = []
  let n = 0
  for (let i = 0; n < bytes; i++) {
    const line = `2026-12-08T10:${String(i % 60).padStart(2, '0')}:00Z INFO request id=${(i * 7919).toString(16)} path=/api/v1/items/${i} user=u${i % 97} status=200 took=${i % 300}ms\n`
    out.push(line)
    n += line.length
  }
  return out.join('')
}

/** The files the cases attach, on disk, with the bytes the page must receive for each outcome. */
function fixtures() {
  const dir = mkdtempSync(join(tmpdir(), 'contextia-files-'))
  const fx = {}
  const put = (name, type, bytes, redacted = null) => {
    const path = join(dir, name)
    writeFileSync(path, bytes)
    fx[name] = { name, type, path, bytes: Buffer.from(bytes), sha: sha(bytes), redactedSha: redacted === null ? null : sha(redacted), size: statSync(path).size }
  }
  put('.env', '', Buffer.from(ENV), Buffer.from(ENV_REDACTED))
  put('notes.txt', 'text/plain', Buffer.from('Meeting moved to ten.\nBring the slides.\n'))
  put('pic.png', 'image/png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  // A PDF is not checked, even with a key in it: a site reads it as a document, and so does this test.
  put('doc.pdf', 'application/pdf', Buffer.concat([Buffer.from('%PDF-1.4\n%'), Buffer.from([0xe2, 0xe3, 0xcf, 0xd3]), Buffer.from(`\n1 0 obj << /Key (${AWS}) >> endobj\ntrailer << >>\n%%EOF\n`)]))
  put('settings.bak', '', Buffer.from(ENV), Buffer.from(ENV_REDACTED))
  put('blob.dat', '', Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(AWS)]))
  const csv = (k) => Buffer.concat([Buffer.from('name,email,note\nJosé,jose@example.com,café\nci,', 'latin1'), k, Buffer.from(',deploy\n', 'latin1')])
  put('export.csv', 'text/csv', csv(Buffer.from(AWS, 'latin1')), csv(Buffer.from(PH('aws_access_key_id'), 'utf8')))
  const ps = (k) => Buffer.from(`﻿AWS_ACCESS_KEY_ID=${k}\r\nREGION=eu-west-1\r\n`, 'utf16le')
  put('ps-env.txt', 'text/plain', ps(AWS), ps(PH('aws_access_key_id')))
  const big = (k) => logLines(9 * 1024 * 1024 - 300) + `2026-12-08T11:00:00Z WARN retry upload with key ${k} for bucket logs\n` + logLines(200)
  put('big.log', '', Buffer.from(big(AWS)), Buffer.from(big(PH('aws_access_key_id'))))
  put('huge.log', '', Buffer.from(logLines(11 * 1024 * 1024) + `key ${AWS}\n`))
  // a Word file with a connection string in a table (made with python-docx; see test/office.test.ts)
  put('mandat.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', readFileSync(join(here, 'test/fixtures/office/mandat.docx')))
  return { dir, fx }
}


// Records what the page's listeners receive. `seen` is a spy registered by the page on the window
// in the capture phase, before the extension's own listener (page scripts run first), so it sees
// the browser's event as it was: the type and date the browser gave each file.
const RECORDER = `
window.got = []
window.seen = []
window.record = (via, e, list) => window.got.push({ via, trusted: e.isTrusted, files: [...(list || [])] })
for (const t of ['change', 'drop']) window.addEventListener(t, (e) => {
  const list = t === 'drop' ? e.dataTransfer && e.dataTransfer.files : e.composedPath()[0].files
  if (e.isTrusted && list) for (const f of list) window.seen.push({ name: f.name, type: f.type, lastModified: f.lastModified })
}, true)
window.dump = () => Promise.all(window.got.map(async (g) => ({ via: g.via, trusted: g.trusted, files: await Promise.all(g.files.map(async (f) => {
  const buf = await f.arrayBuffer()
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', buf))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return { name: f.name, type: f.type, size: f.size, lastModified: f.lastModified, sha: hash, head: new TextDecoder().decode(buf.slice(0, 600)) }
})) })))
window.b64 = async (i, j) => { const b = new Uint8Array(await window.got[i].files[j].arrayBuffer()); let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s) }
// the longest stretch the page went without running a timer: a long task shows here
window.maxGap = 0
let last = performance.now()
setInterval(() => { const now = performance.now(); window.maxGap = Math.max(window.maxGap, now - last); last = now }, 10)
`
const FILE_PAGES = {
  input: `<input type="file" id="pick" multiple><script>${RECORDER}
document.getElementById('pick').addEventListener('change', (e) => record('change', e, e.target.files))</script>`,
  // a site that only acts on events the browser made
  strict: `<input type="file" id="pick" multiple><script>${RECORDER}
document.getElementById('pick').addEventListener('change', (e) => { if (e.isTrusted) record('change', e, e.target.files) })</script>`,
  // React 17 and later listen on the root container, in both phases, and read the target's files
  react: `<div id="root"><div class="composer"><button type="button">Attach</button><input type="file" id="pick" multiple hidden></div></div><script>${RECORDER}
const root = document.getElementById('root')
root.addEventListener('change', (e) => { if (e.target.type === 'file') record('root-capture', e, e.target.files) }, true)
root.addEventListener('change', (e) => { if (e.target.type === 'file') record('root-bubble', e, e.target.files) })</script>`,
  shadow: `<div id="host"></div><script>${RECORDER}
const sr = document.getElementById('host').attachShadow({ mode: 'open' })
const input = document.createElement('input')
input.type = 'file'; input.id = 'pick'; input.multiple = true
input.addEventListener('change', (e) => record('shadow-change', e, input.files))
sr.append(input)</script>`,
  drop: `<div id="zone" style="width:400px;height:200px;border:2px dashed #888">Drop files here</div><script>${RECORDER}
window.overlay = 0
document.addEventListener('dragenter', () => { window.overlay = 1 })
document.addEventListener('dragleave', () => { window.overlay = 0 })
document.addEventListener('dragover', (e) => e.preventDefault())
document.getElementById('zone').addEventListener('drop', (e) => { e.preventDefault(); window.overlay = 0; record('drop', e, e.dataTransfer.files) })</script>`,
  paste: `<div id="ed" contenteditable="true" style="width:500px;height:80px;border:1px solid #888"></div><script>${RECORDER}
const ed = document.getElementById('ed')
ed.addEventListener('paste', (e) => { if (e.clipboardData.files.length) { e.preventDefault(); record('paste', e, e.clipboardData.files) } })
window.pasteFiles = (specs) => {
  const dt = new DataTransfer()
  for (const s of specs) dt.items.add(new File([Uint8Array.from(atob(s.b64), (c) => c.charCodeAt(0))], s.name, { type: s.type, lastModified: s.lastModified }))
  ed.focus()
  ed.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true, composed: true }))
  return window.got.length // what the page had received by the time the paste returned
}</script>`,
}

async function openFilePage(ctx, kind) {
  const pg = await ctx.newPage()
  pg.__errors = []
  pg.on('pageerror', (e) => pg.__errors.push(e.message))
  await pg.route('**/*', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page(FILE_PAGES[kind]) }))
  await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
  await pg.waitForTimeout(700)
  return pg
}

const received = (pg) => pg.evaluate(() => window.dump())
const receivedCount = (pg) => pg.evaluate(() => window.got.length)
async function waitReceived(pg, n = 1, ms = 4000) {
  try {
    await pg.waitForFunction((k) => window.got.length >= k, n, { timeout: ms, polling: 10 })
    return true
  } catch {
    return false
  }
}
async function dialogText(pg, ms = 5000) {
  try {
    await pg.locator('.cx-modal').waitFor({ state: 'visible', timeout: ms })
    return (await pg.locator('.cx-modal').innerText()).replace(/\s+/g, ' ').trim()
  } catch {
    return null
  }
}
const dialogOpen = async (pg) => (await pg.locator('.cx-modal').count()) > 0
const buttons = (pg) => pg.locator('.cx-modal button').evaluateAll((bs) => bs.map((b) => b.dataset.choice))
const choose = (pg, choice) => pg.locator(`.cx-modal button[data-choice="${choice}"]`).click()
const noteText = async (pg, cls = '.cx-note.cx-on') => (await pg.locator(cls).allInnerTexts()).join(' ').replace(/\s+/g, ' ').trim()
const inputCount = (pg) => pg.locator('#pick').evaluate((i) => i.files.length)
const focusedChoice = (pg) =>
  pg.evaluate(() => {
    let a = document.activeElement
    while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement
    return a ? a.dataset.choice ?? a.tagName : null
  })

/** Problems with one received file against a fixture, as the original or as its redacted copy. */
function compare(rec, fx, as, seen) {
  const p = []
  if (!rec) return [`${fx.name}: not received`]
  const want = as === 'redacted' ? fx.redactedSha : fx.sha
  if (rec.name !== fx.name) p.push(`name ${JSON.stringify(rec.name)}, expected ${JSON.stringify(fx.name)}`)
  if (rec.sha !== want) p.push(`${fx.name}: the bytes are not the ${as} (${rec.size} bytes, starts ${JSON.stringify(rec.head.slice(0, 90))})`)
  if (as === 'redacted' && SECRETS.some((s) => rec.head.includes(s))) p.push(`${fx.name}: the copy still holds a secret`)
  const orig = seen?.find((s) => s.name === fx.name)
  if (orig && (rec.type !== orig.type || rec.lastModified !== orig.lastModified)) {
    p.push(`${fx.name}: type ${JSON.stringify(rec.type)} and date ${rec.lastModified}, the browser gave ${JSON.stringify(orig.type)} and ${orig.lastModified}`)
  }
  return p
}

async function dropFiles(pg, paths) {
  const cdp = await pg.context().newCDPSession(pg)
  const box = await pg.locator('#zone').boundingBox()
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const data = { items: [], files: paths, dragOperationsMask: 1 }
  for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.send('Input.dispatchDragEvent', { type, ...at, data })
  await cdp.detach()
}

const pasteSpec = (fx) => ({ name: fx.name, type: fx.type, lastModified: T.getTime(), b64: fx.bytes.toString('base64') })

async function setMode(sw, mode, policy = null) {
  await sw.evaluate(async ({ mode, policy }) => {
    await chrome.storage.local.set({ settings: { mode } })
    if (policy) await chrome.storage.local.set({ policy })
    else await chrome.storage.local.remove('policy')
  }, { mode, policy })
}

async function fileCases(ctx, sw) {
  const { dir, fx } = fixtures()
  for (const f of Object.values(fx)) utimesSync(f.path, T, T) // one modification time, so "the same file" is the same
  const results = []
  const run = async (name, fn, { mode = 'warn', policy = null, kind = 'input' } = {}) => {
    await setMode(sw, mode, policy)
    const pg = await openFilePage(ctx, kind)
    let problems
    try {
      problems = await fn(pg)
    } catch (e) {
      problems = [`threw: ${String(e.message ?? e).split('\n')[0]}`]
    }
    if (pg.__errors.length) problems.push(`page error: ${pg.__errors[0]}`)
    await pg.close()
    results.push(problems.length === 0)
    console.log(`  ${problems.length ? 'FAIL' : 'ok  '}  ${name}${problems.map((p) => `\n          ${p}`).join('')}`)
  }
  const pick = (pg, ...names) => pg.setInputFiles('#pick', names.map((n) => fx[n].path))
  const seen = (pg) => pg.evaluate(() => window.seen)

  try {
    // --- a plain file input --------------------------------------------------------------------
    await run('input: a clean text file reaches the page byte-identical, at once', async (pg) => {
      const t0 = Date.now()
      await pick(pg, 'notes.txt')
      const ok = await waitReceived(pg)
      const ms = Date.now() - t0
      const [r] = await received(pg)
      const p = ok ? compare(r.files[0], fx['notes.txt'], 'original', await seen(pg)) : ['nothing received']
      if (ms > 500) p.push(`took ${ms} ms`)
      if (await dialogOpen(pg)) p.push('a dialog opened')
      console.log(`          (received ${ms} ms after the pick)`)
      return p
    })

    await run('input: images and PDFs are not held: the browser\'s own event, same bytes', async (pg) => {
      await pick(pg, 'pic.png', 'doc.pdf')
      const now = await receivedCount(pg) // no waiting: a held event would not be here yet
      const [r] = await received(pg)
      const p = now === 1 ? [] : [`received ${now} events as the pick returned, expected 1`]
      if (r && !r.trusted) p.push('the page got a dispatched event, not the browser\'s own')
      if (r) p.push(...compare(r.files[0], fx['pic.png'], 'original'), ...compare(r.files[1], fx['doc.pdf'], 'original'))
      return p
    })

    await run('input: a file with secrets is held; the dialog names it, never a value, and takes focus', async (pg) => {
      await pick(pg, '.env')
      const text = await dialogText(pg)
      await pg.waitForTimeout(300)
      const p = []
      if (await receivedCount(pg)) p.push('the page received the file before a choice was made')
      if (!text?.includes(ENV_SUMMARY)) p.push(`dialog says ${JSON.stringify(text)}`)
      if (SECRETS.some((s) => text?.includes(s))) p.push('the dialog shows a secret value')
      const b = await buttons(pg)
      if (b.join() !== 'redact,original,drop') p.push(`buttons ${b.join()}`)
      if ((await focusedChoice(pg)) !== 'redact') p.push(`focus is on ${await focusedChoice(pg)}, not the first button`)
      if ((await inputCount(pg)) !== 0) p.push('the original waits in the input while it is checked')
      return p
    })

    await run('input: "Attach a redacted copy": same name, type and date, only the secrets replaced', async (pg) => {
      await pick(pg, '.env')
      await dialogText(pg)
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      const p = compare(r?.files[0], fx['.env'], 'redacted', await seen(pg))
      if (await dialogOpen(pg)) p.push('the dialog stayed open')
      return p
    })

    await run('input: a Word file: the dialog names what is in it; the copy is a Word file without it', async (pg) => {
      await pick(pg, 'mandat.docx')
      const text = await dialogText(pg)
      const p = []
      if (!text?.includes('mandat.docx contains 1 secret: Connection string with credentials')) p.push(`dialog says ${JSON.stringify(text)}`)
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      if (!r) return [...p, 'nothing received']
      const f = r.files[0]
      // the browser's own type for the name, and the file's date on disk
      if (f.name !== 'mandat.docx' || f.type !== fx['mandat.docx'].type || f.lastModified !== T.getTime()) p.push(`got ${f.name}, ${f.type}, ${f.lastModified}`)
      const xml = zipXml(Buffer.from(await pg.evaluate(() => window.b64(0, 0)), 'base64'))
      if (xml === null) p.push('the copy is not a zip archive')
      else {
        if (xml.includes('Tr8kW2pQ!x9')) p.push('the copy still holds the password')
        if (!xml.includes('DATABASE_URL=[DB_CONNECTION_STRING_1]/erp')) p.push('no placeholder where the connection string was')
        if (!xml.includes('CH93 0076')) p.push('the copy lost text it should keep (an IBAN, with personal data off)')
      }
      return p
    })

    await run('input: "Attach anyway": the original, byte-identical', async (pg) => {
      await pick(pg, '.env')
      await dialogText(pg)
      await choose(pg, 'original')
      await waitReceived(pg)
      const [r] = await received(pg)
      return compare(r?.files[0], fx['.env'], 'original', await seen(pg))
    })

    await run('input: "Don\'t attach": the page gets nothing, the input is empty', async (pg) => {
      await pick(pg, '.env')
      await dialogText(pg)
      await choose(pg, 'drop')
      await pg.waitForTimeout(600)
      const p = []
      if (await receivedCount(pg)) p.push('the page received a file')
      if ((await inputCount(pg)) !== 0) p.push('the input still holds the file')
      return p
    })

    await run('input: Escape means "Don\'t attach"', async (pg) => {
      await pick(pg, '.env')
      await dialogText(pg)
      await pg.keyboard.press('Escape')
      await pg.waitForTimeout(600)
      const p = []
      if (await receivedCount(pg)) p.push('the page received a file')
      if (await dialogOpen(pg)) p.push('the dialog is still open')
      return p
    })

    await run('input: a mixed attach: only the file with secrets is asked about, the rest go as they are', async (pg) => {
      await pick(pg, 'notes.txt', '.env', 'pic.png')
      const text = await dialogText(pg)
      const p = []
      if (!text?.includes(ENV_SUMMARY) || /notes\.txt|pic\.png/.test(text ?? '')) p.push(`dialog says ${JSON.stringify(text)}`)
      if (!text?.includes('2 other files are attached as they are.')) p.push('the dialog does not say the other two files go as they are')
      await choose(pg, 'redact')
      await waitReceived(pg)
      const all = await received(pg)
      if (all.length !== 1 || all[0].files.length !== 3) p.push(`received ${JSON.stringify(all.map((g) => g.files.map((f) => f.name)))}`)
      const s = await seen(pg)
      p.push(...compare(all[0]?.files[0], fx['notes.txt'], 'original', s), ...compare(all[0]?.files[1], fx['.env'], 'redacted', s), ...compare(all[0]?.files[2], fx['pic.png'], 'original', s))
      return p
    })

    await run('input: a file of unknown type that reads as text is checked (settings.bak)', async (pg) => {
      await pick(pg, 'settings.bak')
      const text = await dialogText(pg)
      const p = text?.includes('settings.bak contains 3 secrets') ? [] : [`dialog says ${JSON.stringify(text)}`]
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      return [...p, ...compare(r?.files[0], fx['settings.bak'], 'redacted')]
    })

    await run('input: a file of unknown type with binary bytes goes through as it is (blob.dat)', async (pg) => {
      await pick(pg, 'blob.dat')
      await waitReceived(pg)
      const [r] = await received(pg)
      const p = compare(r?.files[0], fx['blob.dat'], 'original')
      if (await dialogOpen(pg)) p.push('a dialog opened')
      return p
    })

    await run('input: a Windows-1252 CSV: the copy changes the key and no other byte', async (pg) => {
      await pick(pg, 'export.csv')
      await dialogText(pg)
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      return compare(r?.files[0], fx['export.csv'], 'redacted', await seen(pg))
    })

    await run('input: a UTF-16 file from PowerShell: the copy stays UTF-16 with its byte order mark', async (pg) => {
      await pick(pg, 'ps-env.txt')
      await dialogText(pg)
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      return compare(r?.files[0], fx['ps-env.txt'], 'redacted', await seen(pg))
    })

    await run('input: a 9 MB log is checked in slices, the page stays responsive, the key near its end is found', async (pg) => {
      await pg.evaluate(() => (window.maxGap = 0))
      const t0 = Date.now()
      await pick(pg, 'big.log')
      let progress = ''
      for (let i = 0; i < 40 && !progress; i++) {
        progress = await noteText(pg)
        if (!progress) await pg.waitForTimeout(50)
      }
      const ok = await waitReceived(pg, 1, 30000)
      const ms = Date.now() - t0
      const gap = await pg.evaluate(() => window.maxGap)
      const [r] = await received(pg)
      const p = ok ? compare(r.files[0], fx['big.log'], 'redacted') : ['nothing received in 30 s']
      if (!/Checking big\.log for secrets/.test(progress)) p.push(`no progress note while checking (saw ${JSON.stringify(progress)})`)
      if (gap > 300) p.push(`the page went ${Math.round(gap)} ms without running a timer`)
      console.log(`          (${(fx['big.log'].size / 1048576).toFixed(1)} MB checked and redacted in ${ms} ms; longest pause of the page ${Math.round(gap)} ms)`)
      return p
    }, { mode: 'auto-redact' })

    await run('input: a text file over 10 MB, Warn: attached unchecked, with a note that says so', async (pg) => {
      await pick(pg, 'huge.log')
      await waitReceived(pg, 1, 8000)
      const [r] = await received(pg)
      const p = compare(r?.files[0], fx['huge.log'], 'original')
      const note = await noteText(pg)
      if (!note.includes('huge.log was not checked for secrets: larger than 10 MB.')) p.push(`note says ${JSON.stringify(note)}`)
      return p
    })

    await run('input: a text file over 10 MB, Block: not attached, and an alert says so', async (pg) => {
      await pick(pg, 'huge.log')
      await pg.waitForTimeout(1200)
      const p = []
      if (await receivedCount(pg)) p.push('the page received the file')
      if ((await inputCount(pg)) !== 0) p.push('the input still holds the file')
      const alert = await noteText(pg, '.cx-note.cx-alert-note.cx-on')
      if (alert !== 'Not attached: huge.log is larger than 10 MB, too large to check.') p.push(`alert says ${JSON.stringify(alert)}`)
      return p
    }, { mode: 'block' })

    // --- a second try: the short-lived cache of cleared files -----------------------------------
    await run('cache: a site that ignores dispatched events gets the browser\'s own on the second try', async (pg) => {
      await pick(pg, 'notes.txt')
      await pg.waitForTimeout(800)
      const p = (await receivedCount(pg)) ? ['the strict page took a dispatched event'] : []
      await pick(pg, 'notes.txt')
      const now = await receivedCount(pg)
      await waitReceived(pg)
      const [r] = await received(pg)
      if (now !== 1) p.push('the second try was held again')
      if (r && !r.trusted) p.push('the second try was not the browser\'s own event')
      return [...p, ...compare(r?.files[0], fx['notes.txt'], 'original')]
    }, { kind: 'strict' })

    await run('cache: the second try of a file redacted a moment ago carries the copy, with no dialog', async (pg) => {
      await pick(pg, '.env')
      await dialogText(pg)
      await choose(pg, 'redact')
      await pg.waitForTimeout(500)
      await pick(pg, '.env')
      await waitReceived(pg)
      const [r] = await received(pg)
      const p = (await dialogOpen(pg)) ? ['a second dialog opened'] : []
      if (r && !r.trusted) p.push('the second try was not the browser\'s own event')
      return [...p, ...compare(r?.files[0], fx['.env'], 'redacted')]
    }, { kind: 'strict' })

    // --- modes and policy ------------------------------------------------------------------------
    await run('mode Off: nothing is held, nothing is asked', async (pg) => {
      await pick(pg, '.env')
      const now = await receivedCount(pg)
      const [r] = await received(pg)
      const p = now === 1 && r?.trusted ? [] : ['the file did not pass at once as the browser\'s own event']
      await pg.waitForTimeout(300)
      if (await dialogOpen(pg)) p.push('a dialog opened')
      return [...p, ...compare(r?.files[0], fx['.env'], 'original')]
    }, { mode: 'off' })

    await run('mode Auto-redact: a redacted copy without asking, and a note', async (pg) => {
      await pick(pg, 'notes.txt', '.env')
      await waitReceived(pg)
      const [r] = await received(pg)
      const p = compare(r?.files[0], fx['notes.txt'], 'original').concat(compare(r?.files[1], fx['.env'], 'redacted'))
      if (await dialogOpen(pg)) p.push('a dialog opened')
      const note = await noteText(pg)
      if (note !== 'Attached a redacted copy of .env: 3 secrets replaced.') p.push(`note says ${JSON.stringify(note)}`)
      return p
    }, { mode: 'auto-redact' })

    await run('mode Block: no "Attach anyway", and Escape attaches nothing', async (pg) => {
      await pick(pg, '.env')
      const text = await dialogText(pg)
      const p = []
      if ((await buttons(pg)).join() !== 'redact,drop') p.push(`buttons ${(await buttons(pg)).join()}`)
      if (!text?.includes('Block mode attaches a file with secrets only as a redacted copy.')) p.push(`dialog says ${JSON.stringify(text)}`)
      await pg.keyboard.press('Escape')
      await pg.waitForTimeout(500)
      if (await receivedCount(pg)) p.push('the page received a file')
      return p
    }, { mode: 'block' })

    await run('mode Block: "Attach a redacted copy"', async (pg) => {
      await pick(pg, '.env')
      await dialogText(pg)
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      return compare(r?.files[0], fx['.env'], 'redacted')
    }, { mode: 'block' })

    await run('policy: allowing taken away: no "Attach anyway", and the dialog says why', async (pg) => {
      await pick(pg, '.env')
      const text = await dialogText(pg)
      const p = (await buttons(pg)).join() === 'redact,drop' ? [] : [`buttons ${(await buttons(pg)).join()}`]
      if (!text?.includes('Your organization does not let a file with secrets be attached as it is.')) p.push(`dialog says ${JSON.stringify(text)}`)
      return p
    }, { mode: 'warn', policy: { userAllowlist: false } })

    await run('policy: a mode set by the organization wins over the person\'s own', async (pg) => {
      await pick(pg, '.env')
      const text = await dialogText(pg)
      const p = (await buttons(pg)).join() === 'redact,drop' ? [] : [`buttons ${(await buttons(pg)).join()}`]
      if (!text?.includes('Block mode')) p.push(`dialog says ${JSON.stringify(text)}`)
      return p
    }, { mode: 'warn', policy: { mode: 'block' } })

    await run('records: counted and logged like text, reported to the dashboard, never a value', async (pg) => {
      await sw.evaluate(async () => {
        await chrome.storage.local.remove(['log', 'stats'])
        self.__cx = []
        if (!self.__cxSpy) {
          self.__cxSpy = true
          chrome.runtime.onMessage.addListener((m) => void (m && m.type === 'cx-event' && self.__cx.push(m.event)))
        }
      })
      const p = []
      await pick(pg, '.env')
      await dialogText(pg)
      await choose(pg, 'redact')
      await waitReceived(pg)
      // the same secrets in a second attach: found again, so not counted again; "Attach anyway" counts them as sent
      await pick(pg, 'settings.bak')
      await dialogText(pg)
      await choose(pg, 'original')
      await waitReceived(pg, 2)
      await pg.waitForTimeout(400)
      const { log, stats } = await sw.evaluate(() => chrome.storage.local.get(['log', 'stats']))
      const events = await sw.evaluate(() => self.__cx)
      const count = (xs, k, v) => xs.filter((x) => x[k] === v).length
      if (count(log, 'action', 'flagged') !== 3 || count(log, 'action', 'redacted') !== 3) p.push(`log: ${JSON.stringify(log.map((e) => e.action))}`)
      if (!log.every((e) => e.site === 'claude.ai' && Object.keys(e).sort().join() === 'action,severity,site,ts,type')) p.push('a log entry has other fields or another site')
      if (stats?.caught !== 3 || stats?.redacted !== 3 || stats?.leaked !== 3) p.push(`stats: ${JSON.stringify(stats)}`)
      if (count(events, 'action', 'warn') !== 3 || count(events, 'action', 'redact') !== 3 || count(events, 'action', 'leaked') !== 3) p.push(`events: ${JSON.stringify(events.map((e) => e.action))}`)
      const stored = JSON.stringify({ log, stats, events })
      if (SECRETS.some((s) => stored.includes(s))) p.push('a secret value was stored or reported')
      return p
    })

    // Auto-redact asks nothing, so what was found and what was redacted are written in the
    // same tick. 2.4.0 lost the first: the popup said 0 caught next to 3 redacted.
    await run('records: Auto-redact counts what it caught as well as what it redacted', async (pg) => {
      await sw.evaluate(() => chrome.storage.local.remove(['log', 'stats']))
      await pick(pg, '.env')
      await waitReceived(pg)
      await pg.waitForTimeout(400)
      const { log, stats } = await sw.evaluate(() => chrome.storage.local.get(['log', 'stats']))
      const actions = (log ?? []).map((e) => e.action).sort().join()
      const p = actions === 'flagged,flagged,flagged,redacted,redacted,redacted' ? [] : [`log: ${actions}`]
      if (stats?.caught !== 3 || stats?.redacted !== 3) p.push(`stats: ${JSON.stringify(stats)}`)
      return p
    }, { mode: 'auto-redact' })

    await run('records: "Don\'t attach" is logged as blocked', async (pg) => {
      await sw.evaluate(() => chrome.storage.local.remove(['log', 'stats']))
      await pick(pg, '.env')
      await dialogText(pg)
      await choose(pg, 'drop')
      await pg.waitForTimeout(500)
      const { log } = await sw.evaluate(() => chrome.storage.local.get('log'))
      const actions = (log ?? []).map((e) => e.action).sort().join()
      return actions === 'blocked,blocked,blocked,flagged,flagged,flagged' ? [] : [`log: ${actions}`]
    })

    // --- a React-style listener on the root container, and an input in a shadow root -------------
    await run('React-style root listener: a clean file reaches both phases', async (pg) => {
      await pick(pg, 'notes.txt')
      await waitReceived(pg, 2)
      const all = await received(pg)
      const p = all.map((g) => g.via).join() === 'root-capture,root-bubble' ? [] : [`received ${all.map((g) => g.via).join()}`]
      return [...p, ...all.flatMap((g) => compare(g.files[0], fx['notes.txt'], 'original'))]
    }, { kind: 'react' })

    await run('React-style root listener: the redacted copy reaches both phases', async (pg) => {
      await pick(pg, '.env')
      await dialogText(pg)
      const p = (await receivedCount(pg)) ? ['the root saw the file before a choice was made'] : []
      await choose(pg, 'redact')
      await waitReceived(pg, 2)
      const all = await received(pg)
      return [...p, ...all.flatMap((g) => compare(g.files[0], fx['.env'], 'redacted')), ...(all.length === 2 ? [] : [`${all.length} events`])]
    }, { kind: 'react' })

    await run('an input inside a shadow root: held, and the copy reaches its own listener', async (pg) => {
      await pick(pg, '.env')
      await dialogText(pg)
      await pg.waitForTimeout(200)
      const p = (await receivedCount(pg)) ? ['the change inside the shadow root reached the page before a choice'] : []
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      return [...p, ...compare(r?.files[0], fx['.env'], 'redacted')]
    }, { kind: 'shadow' })

    // --- drops, made by the browser from files on disk -------------------------------------------
    await run('drop: a clean file reaches the drop zone byte-identical', async (pg) => {
      await dropFiles(pg, [fx['notes.txt'].path])
      await waitReceived(pg)
      const [r] = await received(pg)
      return compare(r?.files[0], fx['notes.txt'], 'original', await seen(pg))
    }, { kind: 'drop' })

    await run('drop: an image is not held', async (pg) => {
      await dropFiles(pg, [fx['pic.png'].path])
      await waitReceived(pg)
      const [r] = await received(pg)
      const p = r?.trusted ? [] : ['the drop was held and dispatched again']
      return [...p, ...compare(r?.files[0], fx['pic.png'], 'original')]
    }, { kind: 'drop' })

    await run('drop: a file with secrets: "Attach a redacted copy"', async (pg) => {
      await dropFiles(pg, [fx['.env'].path])
      const text = await dialogText(pg)
      const p = text?.includes(ENV_SUMMARY) ? [] : [`dialog says ${JSON.stringify(text)}`]
      if (await receivedCount(pg)) p.push('the zone received the file before a choice')
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      return [...p, ...compare(r?.files[0], fx['.env'], 'redacted', await seen(pg))]
    }, { kind: 'drop' })

    await run('drop: "Don\'t attach" drops nothing and ends the drag, so the site\'s overlay closes', async (pg) => {
      await dropFiles(pg, [fx['.env'].path])
      await dialogText(pg)
      const during = await pg.evaluate(() => window.overlay)
      await choose(pg, 'drop')
      await pg.waitForTimeout(500)
      const p = (await receivedCount(pg)) ? ['the zone received a file'] : []
      if (during !== 1) p.push('the page never showed its overlay (the drag did not start)')
      if ((await pg.evaluate(() => window.overlay)) !== 0) p.push('the overlay is still open')
      return p
    }, { kind: 'drop' })

    await run('drop: a mixed drop: clean and image as they are, the .env redacted, in order', async (pg) => {
      await dropFiles(pg, [fx['notes.txt'].path, fx['.env'].path, fx['pic.png'].path])
      await dialogText(pg)
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      return [...compare(r?.files[0], fx['notes.txt'], 'original'), ...compare(r?.files[1], fx['.env'], 'redacted'), ...compare(r?.files[2], fx['pic.png'], 'original')]
    }, { kind: 'drop' })

    await run('drop: the same file again within a minute: the copy, with no second dialog', async (pg) => {
      await dropFiles(pg, [fx['.env'].path])
      await dialogText(pg)
      await choose(pg, 'redact')
      await waitReceived(pg)
      await dropFiles(pg, [fx['.env'].path])
      await waitReceived(pg, 2, 2000)
      const all = await received(pg)
      const p = (await dialogOpen(pg)) ? ['a second dialog opened'] : []
      return [...p, ...compare(all[1]?.files[0], fx['.env'], 'redacted')]
    }, { kind: 'drop' })

    // --- pastes ------------------------------------------------------------------------------------
    await run('paste: a clean file is pasted byte-identical', async (pg) => {
      await pg.evaluate((s) => window.pasteFiles(s), [pasteSpec(fx['notes.txt'])])
      await waitReceived(pg)
      const [r] = await received(pg)
      return compare(r?.files[0], fx['notes.txt'], 'original')
    }, { kind: 'paste' })

    await run('paste: an image is not held', async (pg) => {
      const now = await pg.evaluate((s) => window.pasteFiles(s), [pasteSpec(fx['pic.png'])])
      const [r] = await received(pg)
      return [...(now === 1 ? [] : ['the image had not reached the page when the paste returned']), ...compare(r?.files[0], fx['pic.png'], 'original')]
    }, { kind: 'paste' })

    await run('paste: a file with secrets: "Attach a redacted copy"', async (pg) => {
      const now = await pg.evaluate((s) => window.pasteFiles(s), [pasteSpec(fx['.env'])])
      const text = await dialogText(pg)
      const p = now === 0 && text?.includes(ENV_SUMMARY) ? [] : [`received ${now} at once; dialog says ${JSON.stringify(text)}`]
      await choose(pg, 'redact')
      await waitReceived(pg)
      const [r] = await received(pg)
      return [...p, ...compare(r?.files[0], fx['.env'], 'redacted')]
    }, { kind: 'paste' })

    await run('paste: "Don\'t attach": nothing is pasted', async (pg) => {
      await pg.evaluate((s) => window.pasteFiles(s), [pasteSpec(fx['.env'])])
      await dialogText(pg)
      await choose(pg, 'drop')
      await pg.waitForTimeout(500)
      return (await receivedCount(pg)) ? ['the page received a paste'] : []
    }, { kind: 'paste' })
  } finally {
    await setMode(sw, 'warn').catch(() => {})
    await sw.evaluate(() => chrome.storage.local.remove(['settings', 'policy', 'log', 'stats'])).catch(() => {})
    rmSync(dir, { recursive: true, force: true })
  }
  return { failed: results.filter((ok) => !ok).length, count: results.length }
}

// The welcome page: opened by a first install (browser.mjs waits for it), and its try-it box.
async function welcomeCases(ctx, sw, welcome) {
  const lines = []
  const check = (ok, name, detail = '') => lines.push([ok, name, detail])
  check(welcome.opened, 'welcome: a first install opens the welcome page', `after ${welcome.ms} ms`)
  const id = new URL(sw.url()).host
  const pg = welcome.page ?? (await ctx.newPage())
  if (!welcome.page) await pg.goto(`chrome-extension://${id}/welcome.html`)
  await pg.waitForTimeout(400)
  const out = () => pg.locator('#cx-try-out').innerText().then((t) => t.replace(/\s+/g, ' ').trim())
  await pg.locator('#cx-try').fill(`deploy with ${AWS} today`)
  await pg.waitForTimeout(400)
  const one = await out()
  check(/^1 secret found/i.test(one) && one.includes('AWS access key ID') && !one.includes(AWS.slice(4, 16)) && one.includes(PH('aws_access_key_id')), 'welcome: the try-it box names a typed key, masked, and shows the redacted text', one.slice(0, 120))
  await pg.locator('#cx-try').fill('nothing to see here')
  await pg.waitForTimeout(400)
  const clean = await out()
  check(clean.startsWith('Nothing found'), 'welcome: the try-it box says when nothing is found', clean)
  await pg.getByRole('button', { name: 'Fill in an example' }).click()
  await pg.waitForTimeout(200)
  const ex = await out()
  check(/^2 secrets found/i.test(ex), 'welcome: the example holds two secrets, and both are found', ex.slice(0, 120))
  const mode = (await pg.locator('.cx-card').nth(2).innerText()).replace(/\s+/g, ' ')
  check(/Your mode Warn/.test(mode) && (await pg.locator('a[href="options.html"]').count()) === 1, 'welcome: shows the mode in force, with a link to the settings', mode.slice(0, 80))
  const remote = await pg.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((u) => !u.startsWith('chrome-extension://')))
  check(remote.length === 0, 'welcome: loads nothing from the network', remote.join(' '))
  await pg.close()

  // settings: a suggested AI chat asks the browser for exactly its own host
  const opts = await ctx.newPage()
  await opts.addInitScript(() => {
    window.__asked = []
    chrome.permissions.request = async (p) => (window.__asked.push(p), false)
  })
  await opts.goto(`chrome-extension://${id}/options.html`)
  await opts.waitForTimeout(500)
  const chips = await opts.locator('.cx-suggest button').count()
  await opts.getByRole('button', { name: 'Add Grok, grok.com' }).click()
  await opts.waitForTimeout(200)
  const asked = await opts.evaluate(() => window.__asked)
  check(chips === 6 && JSON.stringify(asked) === JSON.stringify([{ origins: ['https://grok.com/*'] }]), 'settings: six suggested AI chats; a click asks for that host only', `${chips} chips; asked ${JSON.stringify(asked)}`)
  await opts.close()

  for (const [ok, name, detail] of lines) console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `\n          ${detail}` : ''}`)
  return { failed: lines.filter(([ok]) => !ok).length, count: lines.length }
}

// Pseudonymization, phase 2: what the AI would get, putting one value back, a name marked by hand,
// and the values back on this computer only (Ctrl+C, the card under the pointer, the popup).
const ANSWER = 'Liebe <b>[PERSON_1]</b>, die Rückerstattung geht auf [IBAN_1]. Bei Fragen: [EMAIL_1]. Gruss'
const restorePage = (composer) => `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;font:15px system-ui">
<div id="answer" style="width:600px;margin:30px auto;line-height:1.6">${ANSWER}</div><form style="width:600px;margin:20px auto">${composer}</form></body></html>`
const BOX = '<textarea id="t" style="width:600px;height:100px"></textarea>'
const EDIT = '<div id="t" contenteditable="true" style="min-height:80px;border:1px solid #999"><p><br></p></div>'
const PERSONAL = ['email', 'iban', 'dach_phone']

async function restoreCases(ctx, sw) {
  const lines = []
  const check = (ok, name, detail = '') => lines.push([ok, name, detail])
  const open = async (settings, composer = BOX) => {
    await sw.evaluate((s) => chrome.storage.local.set({ settings: s, log: [], stats: {} }), settings)
    const pg = await ctx.newPage()
    await pg.route('**/*', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: restorePage(composer) }))
    await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
    await pg.waitForTimeout(700)
    await pg.click('#t')
    return pg
  }
  const text = (pg) => pg.evaluate(() => { const t = document.getElementById('t'); return t.value ?? t.innerText.replace(/\n+$/, '') })
  const inHud = (pg, sel) => pg.evaluate((sel) => [...document.getElementById('contextia-hud').shadowRoot.querySelectorAll(sel)].map((n) => n.textContent), sel)
  const clickHud = (pg, label, within = '') =>
    pg.evaluate(([label, within]) => {
      const r = document.getElementById('contextia-hud').shadowRoot
      const scope = within ? [...r.querySelectorAll('.cx-row')].find((n) => n.textContent.includes(within)) : r
      ;[...scope.querySelectorAll('button')].find((b) => b.textContent === label).click()
    }, [label, within])
  const openPanel = (pg) => pg.evaluate(() => document.getElementById('contextia-hud').shadowRoot.querySelector('.cx-indicator').click())
  const copyAnswer = (pg) =>
    pg.evaluate(() => {
      const a = document.getElementById('answer')
      getSelection().selectAllChildren(a)
      const dt = new DataTransfer()
      const ev = new ClipboardEvent('copy', { clipboardData: dt, bubbles: true, cancelable: true })
      a.dispatchEvent(ev)
      return { plain: dt.getData('text/plain'), html: dt.getData('text/html'), page: a.textContent }
    })

  // put one value back
  let pg = await open({ mode: 'auto-redact', enabledDetectors: PERSONAL })
  await pg.keyboard.insertText('Bitte an anna@example.com, IBAN CH93 0076 2011 6238 5295 7')
  await pg.waitForTimeout(700)
  await openPanel(pg)
  await pg.waitForTimeout(150)
  const listed = (await inHud(pg, '.cx-sub')).join() + ' ' + (await inHud(pg, '.cx-row .cx-prev')).join(' ')
  check((await text(pg)) === 'Bitte an [EMAIL_1], IBAN [IBAN_1]' && listed.startsWith('2 placeholders in this message') && !listed.includes('anna@'), 'phase 2: the panel lists the placeholders in the message, values masked', listed)
  await clickHud(pg, 'Put back', '[EMAIL_1]')
  await pg.waitForTimeout(700)
  const back = await text(pg)
  const { log } = await sw.evaluate(() => chrome.storage.local.get('log'))
  check(back === 'Bitte an anna@example.com, IBAN [IBAN_1]' && log.some((e) => e.action === 'allowed' && e.type === 'email') && !JSON.stringify(log).includes('anna'), 'phase 2: Put back returns the value, logged as an allow without it', back)
  await pg.close()

  // the preview, in warn mode
  pg = await open({ mode: 'warn', enabledDetectors: PERSONAL })
  await pg.keyboard.insertText('Mail an anna@example.com und ben@example.com')
  await pg.waitForTimeout(600)
  await openPanel(pg)
  await pg.waitForTimeout(150)
  await clickHud(pg, 'Show what the AI gets')
  await pg.waitForTimeout(150)
  const pv = (await inHud(pg, '.cx-preview'))[0]
  await clickHud(pg, 'Redact all')
  await pg.waitForTimeout(500)
  check(pv === 'Mail an [EMAIL_1] und [EMAIL_2]' && (await text(pg)) === pv, 'phase 2: the preview shows what Redact all then sends', `${pv} / ${await text(pg)}`)
  await pg.close()

  // a name marked by hand, then the answer's values back
  pg = await open({ mode: 'auto-redact', enabledDetectors: PERSONAL }, EDIT)
  const tab = await sw.evaluate(async () => (await chrome.tabs.query({ url: 'https://claude.ai/*' })).at(-1).id)
  await sw.evaluate((id) => chrome.tabs.sendMessage(id, { type: 'cx-add-term', category: 'PERSON', text: ' Hans  Müller ' }), tab)
  await pg.waitForTimeout(200)
  await pg.click('#t')
  await pg.keyboard.insertText('Termin mit Hans Müller und HANS MUELLER, Mail hans@example.com')
  await pg.waitForTimeout(800)
  const marked = await text(pg)
  check(marked === 'Termin mit [PERSON_1] und [PERSON_1], Mail [EMAIL_1]', 'phase 2: a name marked by hand is replaced, written either way', marked)
  const copied = await copyAnswer(pg)
  check(
    copied.plain === 'Liebe Hans Müller, die Rückerstattung geht auf [IBAN_1]. Bei Fragen: hans@example.com. Gruss' && copied.html.includes('>Hans Müller</b>') && copied.page.includes('[PERSON_1]') && !copied.page.includes('Hans'),
    'phase 2: Ctrl+C gets the values back, the page keeps the placeholders',
    copied.plain,
  )
  const at = await pg.evaluate(() => {
    const node = [...document.getElementById('answer').childNodes].find((n) => n.nodeType === 3 && n.data.includes('[EMAIL_1]'))
    const r = document.createRange()
    r.setStart(node, node.data.indexOf('[EMAIL_1]'))
    r.setEnd(node, node.data.indexOf('[EMAIL_1]') + 9)
    const b = r.getBoundingClientRect()
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 }
  })
  await pg.mouse.move(at.x, at.y)
  await pg.waitForTimeout(300)
  const cdp = await ctx.newCDPSession(pg)
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true })
  const seen = []
  const walk = (n, inCard) => {
    const here = inCard || (n.attributes ?? []).includes('contextia-values')
    if (here && n.nodeType === 3) seen.push(n.nodeValue)
    for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) walk(c, here)
  }
  walk(root, false)
  const hidden = await pg.evaluate(() => document.getElementById('contextia-values')?.shadowRoot === null)
  check(seen.join(' ').includes('hans@example.com') && hidden, 'phase 2: pointing at a placeholder shows its value, in a card the page cannot read', seen.join(' '))
  await cdp.detach()

  // the toolbar popup over this tab
  const id = new URL(sw.url()).host
  const popup = await ctx.newPage()
  await popup.addInitScript((tab) => (chrome.tabs.query = async () => [{ id: tab }]), tab)
  await popup.goto(`chrome-extension://${id}/popup.html`)
  await popup.waitForTimeout(600)
  const listedHere = await popup.evaluate(() => document.body.innerText)
  await popup.fill('#cx-restore', 'Sehr geehrter [PERSON_1], Ihre Adresse [EMAIL_1] ist korrekt.')
  await popup.waitForTimeout(400)
  const restored = await popup.evaluate(() => document.querySelector('.cx-restored')?.textContent)
  check(
    listedHere.includes('[PERSON_1]') && listedHere.includes('Person you marked') && restored === 'Sehr geehrter Hans Müller, Ihre Adresse hans@example.com ist korrekt.',
    'phase 2: the popup lists the tab’s placeholders and restores a pasted answer',
    restored,
  )
  await popup.getByRole('button', { name: 'Forget them now' }).click()
  await popup.waitForTimeout(300)
  const after = await copyAnswer(pg)
  check(after.plain === '', 'phase 2: Forget them now: nothing left to put back', after.plain)
  await popup.close()
  await pg.close()

  // names the rules suggest: shown, replaced only when the person says so
  // the "Personal data" switch: every personal-data detector on
  pg = await open({ mode: 'auto-redact', enabledDetectors: [...PERSONAL_DATA] }, EDIT)
  await pg.keyboard.insertText('Grüezi Frau Keller, die Brunner Logistik AG zahlt. Herr Muster ruft an. Freundliche Grüsse Anna Keller')
  await pg.waitForTimeout(800)
  const untouched = await text(pg)
  const badge = await pg.evaluate(() => document.getElementById('contextia-hud').shadowRoot.querySelector('.cx-indicator').getAttribute('aria-label'))
  await openPanel(pg)
  await pg.waitForTimeout(150)
  const offered = (await inHud(pg, '.cx-row .cx-name')).join(' | ')
  const dashed = await pg.evaluate(() => document.getElementById('contextia-hud').shadowRoot.querySelectorAll('.cx-maybe').length)
  check(
    untouched.includes('Frau Keller') && badge === 'Contextia: 3 possible names, no secrets detected' && offered === 'Anna Keller | Brunner Logistik AG | Muster' && dashed >= 4,
    'names: suggested in the panel and underlined, nothing replaced on its own',
    `${badge} / ${offered} / ${dashed}`,
  )
  await clickHud(pg, 'Not a name', 'Muster')
  await pg.waitForTimeout(500)
  const left = (await inHud(pg, '.cx-row .cx-name')).join(' | ')
  await clickHud(pg, 'Replace all 2 names')
  await pg.waitForTimeout(800)
  const named = await text(pg)
  check(
    left === 'Anna Keller | Brunner Logistik AG' && named === 'Grüezi Frau [PERSON_1], die [COMPANY_1] zahlt. Herr Muster ruft an. Freundliche Grüsse [PERSON_1]',
    'names: Not a name drops one, Replace all gives one placeholder per person',
    `${left} / ${named}`,
  )
  await pg.keyboard.insertText(' Kopie an Anna Keller.')
  await pg.waitForTimeout(800)
  check((await text(pg)).endsWith('Kopie an [PERSON_1].'), 'names: an accepted name stays replaced in the rest of the tab', await text(pg))
  await pg.close()

  // "Add to my list": replaced now, kept in the person's list, so a new tab replaces it too
  pg = await open({ mode: 'auto-redact', enabledDetectors: [...PERSONAL_DATA] }, EDIT)
  await pg.keyboard.insertText('Grüezi Frau Keller. Freundliche Grüsse Anna Keller')
  await pg.waitForTimeout(800)
  await openPanel(pg)
  await pg.waitForTimeout(150)
  await clickHud(pg, 'Add to my list', 'Anna Keller')
  await pg.waitForTimeout(800)
  const kept = await text(pg)
  const saved = await sw.evaluate(() => chrome.storage.local.get('settings').then((r) => r.settings.dictionary.map((e) => `${e.term}${e.entity ? `>${e.entity}` : ''}`).join(' | ')))
  await pg.close()
  pg = await ctx.newPage()
  await pg.route('**/*', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: restorePage(EDIT) }))
  await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
  await pg.waitForTimeout(700)
  await pg.click('#t')
  await pg.keyboard.insertText('Bitte Anna Keller anrufen, Herr Keller weiss Bescheid.')
  await pg.waitForTimeout(800)
  const later = await text(pg)
  check(
    kept === 'Grüezi Frau [PERSON_1]. Freundliche Grüsse [PERSON_1]' && saved === 'Anna Keller | Keller>Anna Keller' && later === 'Bitte [PERSON_1] anrufen, Herr [PERSON_1] weiss Bescheid.',
    'names: Add to my list replaces it now and in a new tab',
    `${kept} / ${saved} / ${later}`,
  )
  await pg.close()
  const options = await ctx.newPage()
  await options.goto(`chrome-extension://${new URL(sw.url()).host}/options.html`)
  await options.waitForTimeout(600)
  const inList = await options.locator('.cx-names .cx-row').allInnerTexts()
  await options.getByRole('button', { name: 'Remove Anna Keller' }).click()
  await options.waitForTimeout(300)
  const gone = await sw.evaluate(() => chrome.storage.local.get('settings').then((r) => r.settings.dictionary.length))
  const status = await options.getByText(/^No list yet/).count()
  check(
    inList.length === 1 && /Anna Keller\s+person, also “Keller”/.test(inList[0]) && gone === 0 && status === 1,
    'names: Options lists the name with its short form, and Remove takes both away',
    `${inList.join(' / ')} / ${gone}`,
  )
  await options.close()

  // personal data off: no names suggested
  pg = await open({ mode: 'warn' }, EDIT)
  await pg.keyboard.insertText('Grüezi Frau Keller')
  await pg.waitForTimeout(700)
  const quiet = await pg.evaluate(() => document.getElementById('contextia-hud').shadowRoot.querySelector('.cx-indicator').getAttribute('aria-label'))
  check(quiet === 'Contextia: no secrets detected', 'names: not suggested when personal data is off', quiet)
  await pg.close()

  // turned off: the copy is the browser's own
  pg = await open({ mode: 'auto-redact', enabledDetectors: PERSONAL, restore: false })
  await pg.keyboard.insertText('an hans@example.com')
  await pg.waitForTimeout(700)
  check((await copyAnswer(pg)).plain === '', 'phase 2: with the setting off, copying is left to the browser')
  await pg.close()

  for (const [ok, name, detail] of lines) console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}${!ok && detail ? `\n          ${detail}` : ''}`)
  return { failed: lines.filter(([ok]) => !ok).length, count: lines.length }
}

async function main() {
  if (!existsSync(DIST)) {
    console.error('build the extension first: npm run build --workspace @sbr0nch/contextia-extension')
    process.exit(1)
  }
  const { ctx, sw, close, welcome } = await launchWithExtension(DIST, { viewport: { width: 900, height: 700 }, keepWelcome: true })

  let failed = 0
  let extra = 0
  try {
    const w = await welcomeCases(ctx, sw, welcome) // first: it closes the welcome tab the install opened
    failed += w.failed
    extra += w.count
    failed += await blockRace(ctx, sw)
    failed += await twoEditors(ctx, sw)
    failed += await formEditors(ctx, sw)
    for (const c of CASES) {
      const pg = await ctx.newPage()
      await pg.route('**/*', (r) =>
        r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page(c.html) }),
      )
      await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
      await pg.waitForTimeout(700)

      // Nudge the composer so the content script scans, the way typing would.
      await pg.evaluate(() => {
        const el = document.querySelector('textarea, [contenteditable="true"]')
        el?.dispatchEvent(new InputEvent('input', { bubbles: true }))
      })
      await pg.waitForTimeout(700)

      const got = await badgeCount(pg)
      const ok = got === c.expect
      if (!ok) failed++
      console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${c.name.padEnd(30)} expected ${c.expect}, flagged ${got}`)
      await pg.close()
    }
    const f = await fileCases(ctx, sw)
    failed += f.failed
    extra += f.count
    const r = await restoreCases(ctx, sw)
    failed += r.failed
    extra += r.count
  } finally {
    await close()
  }

  console.log(failed ? `\n${failed} case(s) failed\n` : `\nall ${CASES.length + RACE_DELAYS.length + TWO_EDITORS.length + FORM_EDITORS.length + extra} cases passed\n`)
  process.exit(failed ? 1 : 0)
}

await main()
