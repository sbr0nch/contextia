// Regenerate the store images from the current build.
//
//   npm run screenshots --workspace @sbr0nch/contextia-extension
//
// Two kinds of output:
//   docs/store-assets/   1-6 *.jpg at 1280x800 (Chrome Web Store, Firefox AMO, Edge
//                        Add-ons all take this size), promo-small 440x280, promo-marquee
//                        1400x560. Paper-and-ink frames with one real capture each.
//   docs/media/ext-*.png the raw captures at 2x, for the website and the README.
//
// Every capture is the shipped extension running in Chromium. The chat page it runs on is
// deliberately generic, not a copy of any real product: a store listing that mocks up
// someone else's interface is misleading whatever the intent, and reviewers treat it so.
//
// Fonts for the frames come from Google Fonts, so this needs network. Colours and type
// follow the website's DESIGN.md ("Dossier": paper #F7F7F4, ink #111111, acid #D9F24A,
// Archivo expanded caps, black redaction bars).

import { chromium } from 'playwright'
import { mkdtemp, rm, mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(here, 'dist')
const STORE = resolve(here, '../../docs/store-assets')
const MEDIA = resolve(here, '../../docs/media')
const LOGO = resolve(here, '../../docs/brand/contextia-logo-paper.svg')
const LOGO_INK = resolve(here, '../../docs/brand/contextia-logo-ink.svg')

function executablePath() {
  const pinned = chromium.executablePath()
  if (existsSync(pinned)) return undefined
  for (const p of ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (existsSync(p)) return p
  }
  return undefined
}

// A neutral chat page. No product's name, logo, colours or layout.
const CHAT = `<!doctype html>
<html><head><meta charset="utf-8"><title>Chat</title><style>
  :root { color-scheme: light }
  * { box-sizing: border-box }
  body { margin:0; background:#FBFBFA; color:#1c1c1e;
         font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
         height:100vh; display:flex; flex-direction:column }
  header { padding:14px 22px; border-bottom:1px solid #E7E7E3; font-weight:600; font-size:13.5px; color:#6b6b70 }
  main { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; padding:0 24px 26px; gap:20px }
  .thread { width:100%; max-width:720px; display:flex; flex-direction:column; gap:16px }
  .turn { max-width:80%; padding:11px 15px; border-radius:12px; font-size:14.5px }
  .turn.you { align-self:flex-end; background:#EFEFEC }
  .turn.bot { align-self:flex-start; color:#3a3a3e }
  .composer { width:100%; max-width:720px; display:flex; gap:10px; align-items:flex-end;
              background:#FFFFFF; border:1px solid #DCDCD7; border-radius:14px; padding:14px 14px 14px 18px }
  #prompt { flex:1; min-height:26px; outline:none; white-space:pre-wrap; word-break:break-word; font-size:14.5px }
  #prompt p { margin:0 }
  .send { width:34px; height:34px; flex:0 0 34px; border-radius:9px; border:0; background:#1c1c1e;
          color:#FFFFFF; font-size:16px }
  .attach { width:34px; height:34px; flex:0 0 34px; border-radius:9px; border:1px solid #DCDCD7; background:#FFFFFF;
            font-size:17px; color:#3a3a3e }
</style></head>
<body>
  <header>New chat</header>
  <main>
    <div class="thread">
      <div class="turn you">Our staging deploy started failing this morning.</div>
      <div class="turn bot">Paste the deploy output and the config it reads, and I'll go through it.</div>
    </div>
    <div class="composer">
      <button class="attach" id="attach" aria-label="Attach a file">&#128206;</button>
      <input type="file" id="pick" hidden>
      <div id="prompt" contenteditable="true" role="textbox" aria-label="Message"></div>
      <button class="send" aria-label="Send">&#8593;</button>
    </div>
  </main>
  <script>document.getElementById('attach').addEventListener('click', () => document.getElementById('pick').click())</script>
</body></html>`

// Assembled from parts so this file holds no complete credential-shaped literal.
// Every value is fake; the AWS pair is the one from AWS's own documentation.
const j = (...p) => p.join('')
const SAMPLE = [
  'Here is the output, what is wrong?',
  '',
  j('DATABASE_URL=postgres://deploy:', 'Tr0ub4dor-77', '@db.staging.internal:5432/app'),
  j('AWS_ACCESS_KEY_ID=', 'AKIAIOSFODNN7', 'EXAMPLE'),
  j('STRIPE_KEY=', 'sk_', 'live_', '51Hx9QaK2mZt7RwLp4Vn8Ce3Bj6Ud0Fy'),
  'Error: 403 Forbidden while pushing the image',
].join('\n')

const ENV_FILE = [
  '# payments service, staging',
  j('DATABASE_URL=postgres://payments:', 'Rk7vQ2', 'mX9pL4t', '@db.staging.internal:5432/payments'),
  j('STRIPE_SECRET_KEY=', 'sk_', 'live_', '51Hx7vR2mN8pL4kT9wZ3bY6cH1dF5gJ0aE2iU7oS4nM8rV1xC3'),
  j('AWS_ACCESS_KEY_ID=', 'AKIAIOSFODNN7', 'EXAMPLE'),
  'PORT=8080',
  '',
].join('\n')

// Fill the composer the way the real editors hold text: one <p> per line (ProseMirror,
// Lexical, Quill). A single text node with newlines would hide line-mapping bugs.
async function type(page, text) {
  const el = page.locator('#prompt')
  await el.click()
  await el.evaluate((n, t) => {
    n.replaceChildren(
      ...t.split('\n').map((line) => {
        const p = document.createElement('p')
        if (line) p.textContent = line
        else p.appendChild(document.createElement('br'))
        return p
      }),
    )
    n.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }, text)
  await page.waitForTimeout(700) // the content script debounces input
}

/** The whole chat view, written to `file`. */
async function view(page, file) {
  const buf = await page.screenshot({ type: 'png' })
  await writeFile(file, buf)
  return buf
}

/** Screenshot a region that covers every given locator, plus padding, clamped to the viewport. */
async function region(page, locators, pad, file) {
  const boxes = []
  for (const l of locators) {
    const b = await l.boundingBox().catch(() => null)
    if (b) boxes.push(b)
  }
  const vp = page.viewportSize()
  const x0 = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad)
  const y0 = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad)
  const x1 = Math.min(vp.width, Math.max(...boxes.map((b) => b.x + b.width)) + pad)
  const y1 = Math.min(vp.height, Math.max(...boxes.map((b) => b.y + b.height)) + pad)
  const buf = await page.screenshot({ clip: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }, type: 'png' })
  await writeFile(file, buf)
  return buf
}

/** The popup and options page at their own size. */
async function pageCapture(ctx, url, file, width) {
  const page = await ctx.newPage()
  await page.setViewportSize({ width, height: 900 })
  await page.goto(url)
  await page.waitForTimeout(700)
  // The body's own height: the document can report the viewport's height when it is taller.
  const h = await page.evaluate(() => Math.ceil(document.body.getBoundingClientRect().height))
  await page.setViewportSize({ width, height: Math.min(h, 1100) })
  await page.waitForTimeout(250)
  const buf = await page.screenshot({ type: 'png' })
  await writeFile(file, buf)
  await page.close()
  return buf
}

const FONTS =
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..900&family=IBM+Plex+Mono:wght@400;500&display=block">'

const BASE_CSS = `
  * { box-sizing:border-box; margin:0 }
  html,body { width:100%; height:100%; background:#F7F7F4; color:#111111; overflow:hidden }
  body { font-family:Archivo,sans-serif; -webkit-font-smoothing:antialiased }
  h1 { font-weight:800; font-stretch:118%; text-transform:uppercase; letter-spacing:-0.01em; line-height:.98 }
  .mark { background:#D9F24A; color:#111111; -webkit-box-decoration-break:clone; box-decoration-break:clone; padding:0 .12em }
  .bar { display:inline-block; position:relative; background:#111111; height:.74em; vertical-align:baseline }
  .bar i { position:absolute; right:0; bottom:0; transform:translateY(50%); background:#D9F24A; color:#111111;
           font:500 12px/1 "IBM Plex Mono",monospace; font-style:normal; text-transform:none; letter-spacing:0; padding:5px 7px; white-space:nowrap }
  .strip { position:absolute; left:64px; right:64px; top:36px; display:flex; gap:24px; padding:7px 0;
           border-top:2px solid #111111; border-bottom:2px solid #111111;
           font:500 12px "IBM Plex Mono",monospace; letter-spacing:.08em; text-transform:uppercase; color:#3D3D39 }
  .strip .chip { background:#D9F24A; color:#111111; padding:0 6px }
  .shot { display:block; border:2px solid #111111; background:#FFFFFF }
  .foot { position:absolute; left:64px; bottom:40px; display:flex; gap:14px; align-items:center;
          font:13px "IBM Plex Mono",monospace; color:#5E5E57 }
  .foot img { height:22px }
`

const STRIP = `<div class="strip"><span>Contextia</span><span>Browser extension</span><span>Chrome · Edge · Firefox</span><span class="chip">Network calls: 0</span></div>`

/** A redaction bar `w` em wide with the engine's placeholder for `type` on its corner. */
const bar = (w, type) => `<span class="bar" style="width:${w}em"><i>⟨redacted:${type}⟩</i></span>`

function frame({ title, body, shot, logo, shotStyle = '' }) {
  return `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>${BASE_CSS}
    .copy { position:absolute; left:64px; top:122px; width:372px }
    h1 { font-size:40px }
    p { margin-top:24px; font-size:18px; line-height:1.5; color:#3D3D39 }
    .shot { position:absolute; ${shotStyle} }
  </style></head><body>
    ${STRIP}
    <div class="copy"><h1>${title}</h1><p>${body}</p></div>
    <img class="shot" src="data:image/png;base64,${shot.toString('base64')}">
    <div class="foot"><img src="data:image/svg+xml;base64,${logo}"><span>on-device · open source · Apache-2.0</span></div>
  </body></html>`
}

async function render(browser, html, size, file) {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1 })
  await page.setContent(html, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(200)
  await page.screenshot({ path: file, type: 'jpeg', quality: 93 })
  await page.close()
  console.log(`  ${file.split('/').slice(-2).join('/')}`)
}

async function main() {
  if (!existsSync(DIST)) {
    console.error('contextia: build the extension first (npm run build --workspace @sbr0nch/contextia-extension)')
    process.exit(1)
  }
  await mkdir(STORE, { recursive: true })
  await mkdir(MEDIA, { recursive: true })
  const logo = (await readFile(LOGO)).toString('base64')
  const logoInk = (await readFile(LOGO_INK)).toString('base64')

  const profile = await mkdtemp(join(tmpdir(), 'contextia-shots-'))
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: 860, height: 600 },
    deviceScaleFactor: 2,
    executablePath: executablePath(),
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--no-sandbox', '--hide-scrollbars'],
  })

  try {
    // The extension only runs on its declared hosts: serve the neutral page under one of them.
    const page = await ctx.newPage()
    await page.route('**/*', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: CHAT }))
    await page.goto('https://chatgpt.com/', { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(900)

    console.log('contextia: capturing')
    // First, with the composer empty: a .env attached to the chat, held, with the choice of a
    // redacted copy.
    const chooser = page.waitForEvent('filechooser')
    await page.locator('#attach').click()
    await (await chooser).setFiles({ name: 'payments.env', mimeType: 'text/plain', buffer: Buffer.from(ENV_FILE) })
    await page.getByRole('button', { name: 'Attach a redacted copy' }).waitFor({ timeout: 10000 })
    await page.waitForTimeout(500)
    const files = await view(page, join(MEDIA, 'ext-file-dialog.png'))
    await page.getByRole('button', { name: "Don't attach" }).click()
    await page.waitForTimeout(300)

    await type(page, SAMPLE)
    const composer = page.locator('.composer')
    const indicator = page.locator('.cx-indicator')
    const popover = page.locator('.cx-pop')

    const detected = await view(page, join(MEDIA, 'ext-detected.png'))

    await indicator.click()
    await page.waitForTimeout(500)
    const panel = await view(page, join(MEDIA, 'ext-panel.png'))
    await indicator.click()
    await page.waitForTimeout(300)

    const hit = page.locator('.cx-hit').first()
    await hit.hover({ force: true }).catch(() => {})
    await page.waitForTimeout(600)
    const why = await region(page, [composer, page.locator('.cx-tip')], 28, join(MEDIA, 'ext-why.png'))
    await page.mouse.move(5, 5)
    await page.waitForTimeout(500)

    await indicator.click()
    await page.waitForTimeout(400)
    await popover.getByRole('button', { name: 'Redact all' }).click()
    await page.waitForTimeout(800)
    const redacted = await view(page, join(MEDIA, 'ext-redacted.png'))

    const id = ctx.serviceWorkers().map((w) => new URL(w.url()).host).find(Boolean)
    if (!id) throw new Error('no extension service worker: the extension did not load')
    const popup = await pageCapture(ctx, `chrome-extension://${id}/popup.html`, join(MEDIA, 'ext-popup.png'), 320)
    const options = await pageCapture(ctx, `chrome-extension://${id}/options.html`, join(MEDIA, 'ext-options.png'), 760)

    console.log('contextia: composing')
    const composer2 = await chromium.launch({ headless: true, executablePath: executablePath(), args: ['--no-sandbox'] })
    const S = { width: 1280, height: 800 }
    const right = 'left:476px; top:122px; width:740px'
    const inside = right // the badge and the panel sit at the right edge: keep them whole
    await render(composer2, frame({
      title: 'Catches the key <span class="mark">before you hit send.</span>',
      body: 'Paste a log or a config into an AI chat. Every credential in it is underlined, on your own machine.',
      shot: detected, logo, shotStyle: right,
    }), S, join(STORE, '1-detected.jpg'))
    await render(composer2, frame({
      title: 'Says what it found, and why.',
      body: 'Each finding is named: a Postgres URL with a password, an AWS key, a live Stripe key. Redact it, allow it once, or allow that pattern for good.',
      shot: panel, logo, shotStyle: inside,
    }), S, join(STORE, '2-review.jpg'))
    await render(composer2, frame({
      title: `One click, and the key is ${bar(6.4, 'stripe_live_key')}.`,
      body: 'Each secret becomes a typed placeholder. The assistant still gets your question and can still help.',
      shot: redacted, logo, shotStyle: right,
    }), S, join(STORE, '3-redacted.jpg'))
    await render(composer2, frame({
      title: 'Nothing leaves your computer.',
      body: 'No account, no server, no analytics. The counts and the recent list stay in your browser, and never the secret itself.',
      shot: popup, logo, shotStyle: 'left:620px; top:122px; width:440px',
    }), S, join(STORE, '4-popup.jpg'))
    await render(composer2, frame({
      title: 'Your rules.',
      body: 'Warn, redact before sending, or block. Add your own values and patterns. Switch on card, IBAN and ID checks when you need them.',
      shot: options, logo, shotStyle: 'left:540px; top:122px; width:676px',
    }), S, join(STORE, '5-settings.jpg'))
    await render(composer2, frame({
      title: 'Files <span class="mark">too.</span>',
      body: 'A .env, a log or a config attached to the chat is read on your machine first. Attach a redacted copy, the original, or nothing.',
      shot: files, logo, shotStyle: right,
    }), S, join(STORE, '6-files.jpg'))

    await render(composer2, `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>${BASE_CSS}
      html,body { background:#111111; color:#F7F7F4 }
      body { padding:32px 30px }
      img { height:22px }
      h1 { margin-top:30px; font-size:34px; color:#F7F7F4 }
      p { margin-top:16px; font:500 12px "IBM Plex Mono",monospace; letter-spacing:.08em; text-transform:uppercase; color:#9A9A92 }
    </style></head><body>
      <img src="data:image/svg+xml;base64,${logoInk}">
      <h1>Keep keys out of <span class="mark">AI chats.</span></h1>
      <p>On-device · open source · free</p>
    </body></html>`, { width: 440, height: 280 }, join(STORE, 'promo-small-440x280.jpg'))

    await render(composer2, `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>${BASE_CSS}
      .copy { position:absolute; left:72px; top:70px; width:580px }
      .copy img { height:26px }
      h1 { margin-top:44px; font-size:50px }
      p { margin-top:30px; font-size:18px; color:#3D3D39; line-height:1.5; width:470px }
      .shot { position:absolute; left:676px; top:56px; width:672px }
    </style></head><body>
      <div class="copy"><img src="data:image/svg+xml;base64,${logo}">
        <h1>Paste the log.<br>Not the ${bar(4.3, 'env_secret')}.</h1>
        <p>Finds API keys, tokens and passwords in what you send to an AI chat, and takes them out on your machine.</p></div>
      <img class="shot" src="data:image/png;base64,${panel.toString('base64')}">
    </body></html>`, { width: 1400, height: 560 }, join(STORE, 'promo-marquee-1400x560.jpg'))
    void why
    await composer2.close()
  } finally {
    await ctx.close()
    await rm(profile, { recursive: true, force: true })
  }
  console.log(`contextia: written to ${STORE} and ${MEDIA}`)
}

await main()
