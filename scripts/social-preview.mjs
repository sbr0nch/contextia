// The image shown when a link to the repository or the website is shared (GitHub's social
// preview, and the website's og:image).
//
//   npm run social-preview            # docs/store-assets/social-preview-1280x640.png
//   npm run social-preview -- --out ../contextia-website/public/social-preview.png
//
// Same look as the store images (packages/extension/screenshots.mjs) and the website:
// paper #F7F7F4, ink #111111, acid #D9F24A, Archivo expanded caps, a black redaction bar.
// Fonts come from Google Fonts, so this needs network. Keep the words inside 64 px of the edges:
// LinkedIn and X crop the image to 1.91:1.

import { chromium } from 'playwright'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const i = process.argv.indexOf('--out')
const out = resolve(i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : resolve(root, 'docs/store-assets/social-preview-1280x640.png'))

const logo = (await readFile(resolve(root, 'docs/brand/contextia-logo-paper.svg'))).toString('base64')

const html = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..900&family=IBM+Plex+Mono:wght@400;500&display=block">
<style>
  * { box-sizing:border-box; margin:0 }
  html,body { width:1280px; height:640px; background:#F7F7F4; color:#111111; overflow:hidden }
  body { font-family:Archivo,sans-serif; -webkit-font-smoothing:antialiased; position:relative }
  .strip { position:absolute; left:72px; right:72px; top:56px; display:flex; gap:28px; padding:9px 0;
           border-top:2px solid #111111; border-bottom:2px solid #111111;
           font:500 15px "IBM Plex Mono",monospace; letter-spacing:.08em; text-transform:uppercase; color:#3D3D39 }
  .strip .chip { background:#D9F24A; color:#111111; padding:0 7px }
  h1 { position:absolute; left:72px; top:178px; font-weight:800; font-stretch:118%; font-size:100px;
       text-transform:uppercase; letter-spacing:-0.01em; line-height:.98 }
  .bar { display:inline-block; position:relative; background:#111111; width:4.6em; height:.74em; vertical-align:baseline }
  .bar i { position:absolute; right:0; bottom:0; transform:translateY(50%); background:#D9F24A; color:#111111;
           font:500 19px/1 "IBM Plex Mono",monospace; font-style:normal; text-transform:none; letter-spacing:0;
           padding:7px 10px; white-space:nowrap }
  .what { position:absolute; left:72px; top:430px; font:500 17px "IBM Plex Mono",monospace;
          letter-spacing:.06em; text-transform:uppercase; color:#3D3D39 }
  .foot { position:absolute; left:72px; right:72px; bottom:56px; display:flex; justify-content:space-between; align-items:center }
  .foot img { height:34px }
  .foot span { font-size:25px; color:#3D3D39 }
</style></head><body>
  <div class="strip"><span>File: contextia</span><span>Open source, Apache 2.0</span><span class="chip">Network calls: 0</span></div>
  <h1>Paste the log.<br>Not the <span class="bar"><i>⟨redacted:env_secret⟩</i></span>.</h1>
  <p class="what">Browser extension · CLI · hooks for coding agents</p>
  <div class="foot"><img src="data:image/svg+xml;base64,${logo}"><span>Keeps API keys out of AI chats and coding agents.</span></div>
</body></html>`

function executablePath() {
  if (existsSync(chromium.executablePath())) return undefined
  return ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(existsSync)
}

const browser = await chromium.launch({ headless: true, executablePath: executablePath(), args: ['--no-sandbox'] })
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 })
  await page.setContent(html, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(200)
  await page.screenshot({ path: out, type: 'png' })
  console.log(`contextia: ${out}`)
} finally {
  await browser.close()
}
