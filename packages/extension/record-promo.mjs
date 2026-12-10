// Records the short demo of the extension: a key pasted into a chat is underlined, redacted in
// one click, and a .env attached to the chat is replaced by a redacted copy.
//
//   npm run record:promo --workspace @sbr0nch/contextia-extension
//
// Writes docs/media/ext-demo.mp4 (the chat alone, for the README and the website), ext-demo.webp
// (its last frame, for readers who turn motion off), ext-demo.gif, and
// docs/store-assets/promo-1920x1080.mp4: the same chat between a title card and an end card,
// for YouTube and the Chrome Web Store's promo video. Needs ffmpeg on PATH, and the network for
// the brand fonts. The chat page is the neutral one the store pictures use; the pointer is drawn
// by the page, since a headless browser records no cursor.

import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm, readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(here, 'dist')
const MEDIA = resolve(here, '../../docs/media')
const ASSETS = resolve(here, '../../docs/store-assets')
const LOGO = resolve(here, '../../docs/brand/contextia-logo-paper.svg')
// Laid out at 960x540 and drawn twice as large: a recorded video is taken at the page's size in
// CSS pixels, so this is how it comes out sharp at 1920x1080.
const ZOOM = 2
const W = 960 * ZOOM
const H = 540 * ZOOM
const FPS = 30

function executablePath() {
  if (existsSync(chromium.executablePath())) return undefined
  for (const p of ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser']) if (existsSync(p)) return p
  return undefined
}

const FONTS =
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..900&family=IBM+Plex+Mono:wght@400;500&display=block">'

const CHAT = `<!doctype html>
<html><head><meta charset="utf-8"><title>Chat</title>${FONTS}<style>
  :root { color-scheme: light; zoom: ${ZOOM} }
  * { box-sizing: border-box }
  body { margin:0; background:#FBFBFA; color:#1c1c1e;
         font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
         height:540px; display:flex; flex-direction:column; overflow:hidden }
  .caption { height:52px; flex:0 0 52px; display:flex; align-items:center; gap:14px; padding:0 28px;
             background:#F7F7F4; border-bottom:2px solid #111111;
             font:800 19px/1 Archivo,sans-serif; font-stretch:112%; text-transform:uppercase; letter-spacing:-0.005em; color:#111111 }
  .caption .n { font:500 12px/1 "IBM Plex Mono",monospace; letter-spacing:.08em; background:#D9F24A; padding:5px 7px }
  .caption .t { transition: opacity .25s }
  main { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; padding:0 24px 22px; gap:14px }
  .thread { width:100%; max-width:780px; display:flex; flex-direction:column; gap:12px }
  .turn { max-width:80%; padding:10px 15px; border-radius:12px; font-size:14.5px }
  .turn.you { align-self:flex-end; background:#EFEFEC }
  .turn.bot { align-self:flex-start; color:#3a3a3e }
  .files { width:100%; max-width:780px; display:flex; flex-direction:column; gap:8px }
  .file { border:1px solid #DCDCD7; border-radius:12px; background:#fff; padding:9px 14px }
  .file b { font-size:13.5px }
  .file small { color:#6b6b70; margin-left:6px }
  .file pre { margin:6px 0 0; font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; white-space:pre-wrap; word-break:break-all; color:#3a3a3e }
  .composer { width:100%; max-width:780px; display:flex; gap:10px; align-items:flex-start;
              background:#FFFFFF; border:1px solid #DCDCD7; border-radius:14px; padding:12px 14px }
  .attach { width:34px; height:34px; flex:0 0 34px; border-radius:9px; border:1px solid #DCDCD7; background:#fff; font-size:17px; color:#3a3a3e }
  #prompt { flex:1; min-height:34px; padding-top:5px; outline:none; white-space:pre-wrap; word-break:break-word; font-size:14.5px }
  #prompt p { margin:0 }
  .send { width:34px; height:34px; flex:0 0 34px; border-radius:9px; border:0; background:#1c1c1e; color:#FFFFFF; font-size:16px }
  #pointer { position:fixed; left:0; top:0; width:22px; height:22px; z-index:2147483647; pointer-events:none;
             transition: transform .7s cubic-bezier(.3,.7,.2,1); transform: translate(720px, 420px) }
</style></head>
<body>
  <div class="caption"><span class="n" id="n">1 / 4</span><span class="t" id="t"></span></div>
  <main>
    <div class="thread">
      <div class="turn you">Checkout works locally but fails on staging.</div>
      <div class="turn bot">Can you share the config and the error you get?</div>
    </div>
    <div class="files" id="files"></div>
    <div class="composer">
      <button class="attach" id="attach" aria-label="Attach a file">&#128206;</button>
      <input type="file" id="pick" hidden>
      <div id="prompt" contenteditable="true" role="textbox" aria-label="Message"></div>
      <button class="send" aria-label="Send">&#8593;</button>
    </div>
  </main>
  <svg id="pointer" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 14 L10.5 20.5 L13 19.3 L10 13 L16 13 Z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>
  <script>
    const pick = document.getElementById('pick')
    document.getElementById('attach').addEventListener('click', () => pick.click())
    pick.addEventListener('change', async () => {
      for (const f of pick.files) {
        const box = document.createElement('div')
        box.className = 'file'
        const name = document.createElement('b')
        name.textContent = f.name
        const size = document.createElement('small')
        size.textContent = 'as the chat received it'
        const pre = document.createElement('pre')
        pre.textContent = (await f.text()).trimEnd()
        box.append(name, size, pre)
        document.getElementById('files').append(box)
      }
    })
  </script>
</body></html>`

// Every value is fake and assembled from parts, so this file holds no credential-shaped literal.
const j = (...p) => p.join('')
const PASTE = j('STRIPE_SECRET_KEY=', 'sk_', 'live_', '51Hx7vR2mN8pL4kT9wZ3bY6cH1dF5gJ0aE2iU7oS4nM8rV1xC3')
const ENV = [
  '# checkout service, staging',
  j('DATABASE_URL=postgres://checkout:', 'Rk7vQ2', 'mX9pL4t', '@db.staging.internal:5432/shop'),
  j('AWS_ACCESS_KEY_ID=', 'AKIAIOSFODNN7', 'EXAMPLE'),
  'PORT=8080',
  '',
].join('\n')

async function caption(page, n, text) {
  await page.evaluate(([n, text]) => {
    const t = document.getElementById('t')
    t.style.opacity = '0'
    setTimeout(() => {
      document.getElementById('n').textContent = n + ' / 4'
      t.textContent = text
      t.style.opacity = '1'
    }, 250)
  }, [n, text])
  await page.waitForTimeout(400)
}

async function pointTo(page, locator, wait = 850) {
  const b = await locator.boundingBox()
  if (!b) return
  await page.evaluate(([x, y]) => {
    const pointer = document.getElementById('pointer')
    // Last in the document, so it is drawn over the extension's own interface.
    document.documentElement.append(pointer)
    pointer.style.transform = `translate(${x}px, ${y}px)`
  }, [(b.x + b.width / 2) / ZOOM - 3, (b.y + b.height / 2) / ZOOM - 2])
  await page.waitForTimeout(wait)
}

const CARD_CSS = `
  * { box-sizing:border-box; margin:0 }
  html,body { width:960px; height:540px; background:#F7F7F4; color:#111111; overflow:hidden }
  body { font-family:Archivo,sans-serif; -webkit-font-smoothing:antialiased; position:relative }
  h1 { font-weight:800; font-stretch:118%; text-transform:uppercase; letter-spacing:-0.01em; line-height:.98 }
  .mark { background:#D9F24A; padding:0 .12em; -webkit-box-decoration-break:clone; box-decoration-break:clone }
  .strip { position:absolute; left:56px; right:56px; top:34px; display:flex; gap:24px; padding:7px 0;
           border-top:2px solid #111111; border-bottom:2px solid #111111;
           font:500 12px "IBM Plex Mono",monospace; letter-spacing:.08em; text-transform:uppercase; color:#3D3D39 }
  .strip .chip { background:#D9F24A; color:#111111; padding:0 6px }
  .mono { font:500 13px "IBM Plex Mono",monospace; letter-spacing:.06em; text-transform:uppercase; color:#3D3D39 }
`
const STRIP = `<div class="strip"><span>Contextia</span><span>Chrome · Firefox · terminal</span><span>No account</span><span class="chip">Network calls: 0</span></div>`

function titleCard(logo) {
  return `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>${CARD_CSS}
    .copy { position:absolute; left:56px; top:118px; right:56px }
    .copy img { height:34px }
    h1 { margin-top:40px; font-size:64px }
    p { margin-top:30px; font-size:21px; line-height:1.45; color:#3D3D39; max-width:640px }
  </style></head><body>${STRIP}
    <div class="copy"><img src="data:image/svg+xml;base64,${logo}">
      <h1>Keep your keys<br>out of <span class="mark">AI chats.</span></h1>
      <p>A free browser extension that catches API keys and passwords before you send them. It runs on your device.</p>
    </div></body></html>`
}

function endCard(logo) {
  return `<!doctype html><html><head><meta charset="utf-8">${FONTS}<style>${CARD_CSS}
    .copy { position:absolute; left:56px; top:118px; right:56px }
    .copy img { height:34px }
    h1 { margin-top:40px; font-size:58px }
    .url { margin-top:28px; font:800 44px/1 Archivo,sans-serif; font-stretch:112%; }
    .mono { margin-top:34px; line-height:1.9 }
  </style></head><body>${STRIP}
    <div class="copy"><img src="data:image/svg+xml;base64,${logo}">
      <h1>Free for <span class="mark">Chrome</span> and <span class="mark">Firefox.</span></h1>
      <div class="url">contextia.dev</div>
      <div class="mono">Open source, Apache-2.0 · nothing leaves your machine<br>Also for the terminal and coding agents: npm i -g @sbr0nch/contextia</div>
    </div></body></html>`
}

async function renderCard(browser, html, file) {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: ZOOM })
  await page.setContent(html, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(200)
  await page.screenshot({ path: file, type: 'png' })
  await page.close()
}

async function main() {
  if (!existsSync(DIST)) {
    console.error('contextia: build the extension first (npm run build --workspace @sbr0nch/contextia-extension)')
    process.exit(1)
  }
  await mkdir(MEDIA, { recursive: true })
  await mkdir(ASSETS, { recursive: true })
  const work = await mkdtemp(join(tmpdir(), 'contextia-promo-'))
  const profile = await mkdtemp(join(tmpdir(), 'contextia-rec-'))
  let src = ''
  let start = 0

  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
    recordVideo: { dir: work, size: { width: W, height: H } },
    executablePath: executablePath(),
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--no-sandbox', '--hide-scrollbars'],
  })
  try {
    // The welcome page opens on first install; this recording is about the chat tab.
    await new Promise((r) => setTimeout(r, 6000))
    for (const p of ctx.pages()) await p.close()
    const page = await ctx.newPage()
    const opened = Date.now()
    // The extension runs on its declared hosts: serve the neutral page under one of them. Only the
    // page itself is replaced, so the brand fonts still load.
    await page.route('https://chatgpt.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: CHAT }))
    await page.goto('https://chatgpt.com/', { waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready)
    await caption(page, 1, 'You paste an error with a key in it')
    await page.waitForTimeout(500)
    start = (Date.now() - opened) / 1000

    const prompt = page.locator('#prompt')
    await pointTo(page, prompt, 700)
    await prompt.click()
    await page.keyboard.type('Here is what I get: ', { delay: 45 })
    await page.waitForTimeout(250)
    await page.keyboard.insertText(PASTE) // a paste arrives in one piece
    await page.locator('.cx-indicator').waitFor({ timeout: 10000 })
    await page.waitForTimeout(600)
    await caption(page, 2, 'Contextia underlines it before you send')
    await page.waitForTimeout(1900)

    const indicator = page.locator('.cx-indicator')
    await pointTo(page, indicator)
    await indicator.click()
    const redactAll = page.locator('.cx-pop').getByRole('button', { name: 'Redact all' })
    await redactAll.waitFor({ timeout: 10000 })
    await page.waitForTimeout(900)
    await caption(page, 3, 'One click: the key becomes a placeholder')
    await page.waitForTimeout(700)
    await pointTo(page, redactAll)
    await redactAll.click()
    // The panel now says the message is clean; close it, as a person would, so it does not sit
    // over the composer for the rest of the film.
    await page.waitForTimeout(1300)
    await pointTo(page, indicator, 700)
    await indicator.click()
    await page.evaluate(() => (document.getElementById('pointer').style.transform = 'translate(640px, 300px)'))
    await page.waitForTimeout(1600)

    await caption(page, 4, 'Attach a .env: the chat gets a redacted copy')
    const attach = page.locator('#attach')
    await pointTo(page, attach)
    const chooser = page.waitForEvent('filechooser')
    await attach.click()
    await (await chooser).setFiles({ name: 'checkout.env', mimeType: 'text/plain', buffer: Buffer.from(ENV) })
    const go = page.getByRole('button', { name: 'Attach a redacted copy' })
    await go.waitFor({ timeout: 10000 })
    await page.waitForTimeout(2200)
    await pointTo(page, go)
    await page.waitForTimeout(300)
    await go.click()
    await page.locator('.file pre').waitFor({ timeout: 10000 })
    await page.evaluate(() => (document.getElementById('pointer').style.transform = 'translate(640px, 150px)'))
    await page.waitForTimeout(3800)
    await page.close()
    src = await page.video().path()
  } finally {
    await ctx.close()
  }

  // The chat alone, for the README and the website.
  const chat = join(work, 'chat.mp4')
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(start), '-i', src, '-vf', `fps=${FPS},format=yuv420p`, '-c:v', 'libx264', '-crf', '18', '-an', chat])
  const demo = join(MEDIA, 'ext-demo.mp4')
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', chat, '-vf', 'scale=1344:-2:flags=lanczos', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '22', '-movflags', '+faststart', '-an', demo])
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-sseof', '-0.3', '-i', demo, '-frames:v', '1', '-update', '1', '-c:v', 'libwebp', '-quality', '88', join(MEDIA, 'ext-demo.webp')])
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', demo, '-vf', 'fps=10,scale=880:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', join(MEDIA, 'ext-demo.gif')])

  // Between a title card and an end card, for YouTube and the store's promo video.
  const browser = await chromium.launch({ headless: true, executablePath: executablePath(), args: ['--no-sandbox'] })
  const logo = (await readFile(LOGO)).toString('base64')
  try {
    await renderCard(browser, titleCard(logo), join(work, 'title.png'))
    await renderCard(browser, endCard(logo), join(work, 'end.png'))
  } finally {
    await browser.close()
  }
  const chatLength = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', chat]).toString())
  const TITLE = 3.5
  const END = 4.5
  const FADE = 0.4
  const card = (img, sec) => ['-loop', '1', '-framerate', String(FPS), '-t', String(sec), '-i', img]
  execFileSync('ffmpeg', [
    '-loglevel', 'error', '-y',
    ...card(join(work, 'title.png'), TITLE),
    '-i', chat,
    ...card(join(work, 'end.png'), END),
    '-filter_complex',
    [
      `[0]scale=${W}:${H},fps=${FPS},format=yuv420p,setsar=1,settb=AVTB[a]`,
      `[1]scale=${W}:${H},fps=${FPS},format=yuv420p,setsar=1,settb=AVTB[b]`,
      `[2]scale=${W}:${H},fps=${FPS},format=yuv420p,setsar=1,settb=AVTB[c]`,
      `[a][b]xfade=transition=fade:duration=${FADE}:offset=${TITLE - FADE}[ab]`,
      `[ab][c]xfade=transition=fade:duration=${FADE}:offset=${TITLE + chatLength - 2 * FADE}[v]`,
    ].join(';'),
    '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-movflags', '+faststart', '-an',
    join(ASSETS, 'promo-1920x1080.mp4'),
  ])
  await rm(work, { recursive: true, force: true })
  await rm(profile, { recursive: true, force: true })
  console.log('contextia: written docs/media/ext-demo.mp4, .webp, .gif and docs/store-assets/promo-1920x1080.mp4')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
