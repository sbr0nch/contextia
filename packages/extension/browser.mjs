// Launch Chromium with the built extension loaded. Shared by the browser checks.
//
// Playwright's default `headless: true` runs "chromium headless shell", a build that
// does not run extensions at all: no service worker, no content script. With Playwright
// 1.62 on GitHub's runners that is what the old call got, so test:dom could not test
// anything there, and the failure looked like a timeout in the test, not like a browser
// that never loaded the extension. `channel: 'chromium'` selects the full browser in
// new headless mode, which does. The check below turns the silent case into a clear one.

import { chromium } from 'playwright'
import { mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** A browser binary found on this machine, for sandboxes where Playwright's own download is not present. */
function localChromium() {
  if (process.env.CONTEXTIA_BROWSER) return process.env.CONTEXTIA_BROWSER // an explicit choice wins
  if (existsSync(chromium.executablePath())) return undefined // Playwright's own build is here: use the channel
  for (const p of ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (existsSync(p)) return p
  }
  return undefined
}

/**
 * A first install opens the welcome page (background.ts), once the browser has read its policy:
 * that read takes Chromium about five seconds. Wait for the tab here, so it cannot open over a
 * page a test is driving and send that page to the background, where its timers slow down.
 * Resolves to the page, or null when none opened within the time.
 */
async function welcomeTab(ctx, ms = 15000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const p = ctx.pages().find((pg) => pg.url().endsWith('/welcome.html'))
    if (p) return p
    await new Promise((r) => setTimeout(r, 100))
  }
  return null
}

/**
 * @param {string} dist  the built extension folder
 * @param {{ viewport?: {width:number,height:number}, keepWelcome?: boolean }} [opts]
 * @returns {Promise<{ ctx: import('playwright').BrowserContext, sw: import('playwright').Worker, close: () => Promise<void>, welcome: { opened: boolean, ms: number, page: import('playwright').Page | null } }>}
 */
export async function launchWithExtension(dist, opts = {}) {
  if (!existsSync(dist)) throw new Error(`build the extension first: ${dist} does not exist`)
  const profile = await mkdtemp(join(tmpdir(), 'contextia-browser-'))
  const exe = localChromium()
  const started = Date.now()
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: true,
    ...(exe ? { executablePath: exe } : { channel: 'chromium' }),
    ...(opts.viewport ? { viewport: opts.viewport } : {}),
    args: [`--disable-extensions-except=${dist}`, `--load-extension=${dist}`, '--no-sandbox'],
  })
  const close = async () => {
    await ctx.close()
    await rm(profile, { recursive: true, force: true })
  }
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 15000 }).catch(() => null))
  if (!sw) {
    await close()
    throw new Error(
      'the browser started but did not load the extension (no service worker in 15 s). ' +
        'This is what chromium headless shell does; use the full browser (channel: chromium).',
    )
  }
  const page = await welcomeTab(ctx)
  const welcome = { opened: page !== null, ms: Date.now() - started, page }
  if (page && !opts.keepWelcome) {
    await page.close()
    welcome.page = null
  }
  return { ctx, sw, close, welcome }
}
