// Records the attached-file check for the website and the README: a .env attached to a chat,
// held by the extension, and attached as a redacted copy.
//
//   npm run record:files --workspace @sbr0nch/contextia-extension
//
// Writes docs/media/ext-files.mp4, ext-files.webp (the last frame, for readers who turn motion
// off) and ext-files.gif. Needs ffmpeg on PATH. The chat page is the same neutral page the
// store pictures use, with an attach button and a list of what the page received, so the
// picture shows what the site would get. The pointer is drawn by the page: a headless browser
// records no cursor.

import { chromium } from 'playwright'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(here, 'dist')
const MEDIA = resolve(here, '../../docs/media')
// The page is laid out at 960x560 and drawn 1.4 times larger, so the video is sharp without a
// device scale factor (a recorded video is taken at the size of the page in CSS pixels).
const ZOOM = 1.4
const W = Math.round(960 * ZOOM)
const H = Math.round(560 * ZOOM)

function executablePath() {
  if (existsSync(chromium.executablePath())) return undefined
  for (const p of ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser']) if (existsSync(p)) return p
  return undefined
}

const CHAT = `<!doctype html>
<html><head><meta charset="utf-8"><title>Chat</title><style>
  :root { color-scheme: light; zoom: ${ZOOM} }
  * { box-sizing: border-box }
  body { margin:0; background:#FBFBFA; color:#1c1c1e;
         font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
         height:560px; display:flex; flex-direction:column; overflow:hidden }
  header { padding:14px 22px; border-bottom:1px solid #E7E7E3; font-weight:600; font-size:13.5px; color:#6b6b70 }
  main { flex:1; display:flex; flex-direction:column; align-items:center; justify-content:flex-end; padding:0 24px 26px; gap:16px }
  .thread { width:100%; max-width:760px; display:flex; flex-direction:column; gap:14px }
  .turn { max-width:80%; padding:11px 15px; border-radius:12px; font-size:14.5px }
  .turn.you { align-self:flex-end; background:#EFEFEC }
  .turn.bot { align-self:flex-start; color:#3a3a3e }
  .files { width:100%; max-width:760px; display:flex; flex-direction:column; gap:8px }
  .file { border:1px solid #DCDCD7; border-radius:12px; background:#fff; padding:10px 14px }
  .file b { font-size:13.5px }
  .file small { color:#6b6b70; margin-left:6px }
  .file pre { margin:6px 0 0; font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace; white-space:pre-wrap; word-break:break-all; color:#3a3a3e }
  .composer { width:100%; max-width:760px; display:flex; gap:10px; align-items:center;
              background:#FFFFFF; border:1px solid #DCDCD7; border-radius:14px; padding:12px 14px }
  .attach { width:34px; height:34px; flex:0 0 34px; border-radius:9px; border:1px solid #DCDCD7; background:#fff; font-size:17px; color:#3a3a3e }
  #prompt { flex:1; min-height:26px; outline:none; white-space:pre-wrap; font-size:14.5px }
  #prompt p { margin:0 }
  .send { width:34px; height:34px; flex:0 0 34px; border-radius:9px; border:0; background:#1c1c1e; color:#FFFFFF; font-size:16px }
  #pointer { position:fixed; left:0; top:0; width:22px; height:22px; z-index:2147483647; pointer-events:none;
             transition: transform .7s cubic-bezier(.3,.7,.2,1); transform: translate(700px, 440px) }
</style></head>
<body>
  <header>New chat</header>
  <main>
    <div class="thread">
      <div class="turn you">The payments service will not start on staging. Config attached.</div>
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
    // What the site received: the name, the size and the first lines, as a chat site's preview shows them.
    pick.addEventListener('change', async () => {
      for (const f of pick.files) {
        const box = document.createElement('div')
        box.className = 'file'
        const name = document.createElement('b')
        name.textContent = f.name
        const size = document.createElement('small')
        size.textContent = f.size + ' bytes, as the site received it'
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
const ENV = [
  '# payments service, staging',
  j('DATABASE_URL=postgres://payments:', 'Rk7vQ2', 'mX9pL4t', '@db.staging.internal:5432/payments'),
  j('STRIPE_SECRET_KEY=', 'sk_', 'live_', '51Hx7vR2mN8pL4kT9wZ3bY6cH1dF5gJ0aE2iU7oS4nM8rV1xC3'),
  j('AWS_ACCESS_KEY_ID=', 'AKIAIOSFODNN7', 'EXAMPLE'),
  'PORT=8080',
  'LOG_LEVEL=info',
  '',
].join('\n')

async function pointTo(page, locator) {
  const b = await locator.boundingBox()
  if (!b) return
  await page.evaluate(([x, y]) => {
    const pointer = document.getElementById('pointer')
    // Last in the document, so it is drawn over the extension's dialog, which has the same z-index.
    document.documentElement.append(pointer)
    pointer.style.transform = `translate(${x}px, ${y}px)`
  }, [(b.x + b.width / 2) / ZOOM - 3, (b.y + b.height / 2) / ZOOM - 2])
  await page.waitForTimeout(850)
}

async function main() {
  if (!existsSync(DIST)) {
    console.error('contextia: build the extension first (npm run build --workspace @sbr0nch/contextia-extension)')
    process.exit(1)
  }
  await mkdir(MEDIA, { recursive: true })
  let src = ''
  let start = 0
  const profile = await mkdtemp(join(tmpdir(), 'contextia-rec-'))
  const videos = await mkdtemp(join(tmpdir(), 'contextia-video-'))
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    viewport: { width: W, height: H },
    deviceScaleFactor: 1,
    recordVideo: { dir: videos, size: { width: W, height: H } },
    executablePath: executablePath(),
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--no-sandbox', '--hide-scrollbars'],
  })
  try {
    // The welcome page opens on first install; this recording is about the chat tab.
    await new Promise((r) => setTimeout(r, 6000))
    for (const p of ctx.pages()) await p.close()
    // A page of its own, so its video starts here.
    const page = await ctx.newPage()
    const opened = Date.now()
    await page.route('**/*', (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: CHAT }))
    await page.goto('https://chatgpt.com/', { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(600)
    start = (Date.now() - opened) / 1000

    const attach = page.locator('#attach')
    await pointTo(page, attach)
    const chooser = page.waitForEvent('filechooser')
    await attach.click()
    await (await chooser).setFiles({ name: 'payments.env', mimeType: 'text/plain', buffer: Buffer.from(ENV) })

    const go = page.getByRole('button', { name: 'Attach a redacted copy' })
    await go.waitFor({ timeout: 10000 })
    await page.waitForTimeout(2600)
    await pointTo(page, go)
    await page.waitForTimeout(500)
    await go.click()
    await page.locator('.file pre').waitFor({ timeout: 10000 })
    await page.evaluate(() => (document.getElementById('pointer').style.transform = 'translate(560px, 160px)'))
    await page.waitForTimeout(4200)
    await page.close()
    src = await page.video().path()
  } finally {
    await ctx.close()
  }

  const mp4 = join(MEDIA, 'ext-files.mp4')
  // The video starts when the page opens: cut it where the chat is on screen.
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(start), '-i', src, '-vf', 'scale=1344:-2:flags=lanczos', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', '-an', mp4])
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-sseof', '-0.3', '-i', mp4, '-frames:v', '1', '-update', '1', '-c:v', 'libwebp', '-quality', '88', join(MEDIA, 'ext-files.webp')])
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', mp4, '-vf', 'fps=12,scale=960:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4', join(MEDIA, 'ext-files.gif')])
  await rm(videos, { recursive: true, force: true })
  await rm(profile, { recursive: true, force: true })
  console.log('contextia: written docs/media/ext-files.mp4, .webp, .gif')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
