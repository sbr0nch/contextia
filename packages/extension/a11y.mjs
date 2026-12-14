// Accessibility of what a person sees, in a real browser: axe-core on the toolbar popup,
// the settings page, the welcome page, the in-page indicator and the dialog that asks
// about an attached file, in light and dark colour schemes and at phone, tablet and
// desktop widths.
//
//   npm run test:a11y --workspace @sbr0nch/contextia-extension
//
// Measured when this was written: the popup had no title, no main landmark and a mode
// menu with no accessible name; the settings page had 85 checkboxes with no label (every
// detector toggle), which a screen reader announces as "checkbox, not checked" and nothing
// else. axe also checks colour contrast on the text it can see; it reported none.
//
// What axe cannot judge is not covered: whether the wording is clear, focus order in the
// in-page panel, and anything a screen reader does with the page that a rule does not name.
// The file dialog's keyboard handling is checked by hand below: focus moves into it, Tab
// stays inside it, Escape means "Don't attach", and focus returns where it was.

import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { launchWithExtension } from './browser.mjs'
import { detectors, PERSONAL_DATA } from '@sbr0nch/contextia-engine'

const here = dirname(fileURLToPath(import.meta.url))
const DIST = resolve(here, 'dist')
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
if (!existsSync(DIST)) {
  console.error('build the extension first: npm run build --workspace @sbr0nch/contextia-extension')
  process.exit(1)
}

const SCHEMES = ['light', 'dark']
const WIDTHS = [320, 768, 1280]
const PAGES = ['popup.html', 'options.html', 'welcome.html']

async function violations(pg) {
  await pg.evaluate(axeSource)
  return pg.evaluate(async () => {
    const r = await axe.run(document, { resultTypes: ['violations'] })
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, count: v.nodes.length, html: v.nodes[0].html.slice(0, 100) }))
  })
}

const { ctx, sw, close } = await launchWithExtension(DIST)
const id = new URL(sw.url()).host
let failed = 0
const results = []
const check = (name, found) => {
  const ok = found.length === 0
  if (!ok) failed++
  results.push(`  ${ok ? 'ok  ' : 'FAIL'}  ${name}`)
  for (const v of found) results.push(`          [${v.impact}] ${v.id} (x${v.count}): ${v.help}\n            ${v.html}`)
}

try {
  // a list of names, so Options shows it with its Remove buttons
  const dictionary = [
    { term: 'Anna Keller', category: 'PERSON', fuzzy: true },
    { term: 'Keller', category: 'PERSON', fuzzy: false, entity: 'Anna Keller' },
    { term: 'Brunner Logistik AG', category: 'COMPANY', fuzzy: true },
  ]
  await sw.evaluate((dictionary) => chrome.storage.local.set({ settings: { mode: 'block', dictionary } }), dictionary)
  for (const scheme of SCHEMES) {
    for (const width of WIDTHS) {
      for (const file of PAGES) {
        const pg = await ctx.newPage()
        await pg.emulateMedia({ colorScheme: scheme })
        await pg.setViewportSize({ width, height: 800 })
        await pg.goto(`chrome-extension://${id}/${file}`)
        await pg.waitForTimeout(400)
        check(`${file}, ${scheme}, ${width}px`, await violations(pg))
        await pg.close()
      }
    }
  }

  // The in-page indicator, closed and with its panel open, on pages of every background it
  // can land on: it floats over the host page, so its contrast is only as good as its
  // background is independent of that page. A white page (the light theme of every chat
  // site) turned it grey and the secondary text measured 1.6:1.
  for (const [name, bg] of [['white page', '#ffffff'], ['mid-grey page', '#888888'], ['dark page', '#111111']]) {
    const pg = await ctx.newPage()
    await pg.route('**/*', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html lang="en"><head><title>chat</title></head><body style="margin:0;background:${bg};color:${bg === '#111111' ? '#fff' : '#000'}"><main><h1>Chat</h1><textarea aria-label="Message" style="width:400px;height:60px"></textarea></main></body></html>`,
      }),
    )
    await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
    await pg.waitForTimeout(600)
    await pg.focus('textarea')
    await pg.keyboard.insertText('deploy with AKIAIOSFODNN7EXAMPLE and ghp_' + 'aB3dE6gH9jK2mN5pQ8rS1tV4wX7yZ0cF3hL6')
    await pg.waitForTimeout(600)
    check(`in-page indicator, panel closed, on a ${name}`, await violations(pg))
    await pg.locator('.cx-indicator').first().click().catch(() => {})
    await pg.waitForTimeout(400)
    check(`in-page indicator, panel open, on a ${name}`, await violations(pg))
    await pg.close()
  }

  // What axe has no rule for: that the indicator can be used without a mouse, and that a
  // blocked send is announced to someone who cannot see the banner.
  {
    const pg = await ctx.newPage()
    await pg.route('**/*', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html lang="en"><head><title>chat</title></head><body><main><h1>Chat</h1><textarea aria-label="Message" style="width:400px;height:60px"></textarea></main></body></html>',
      }),
    )
    await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
    await pg.waitForTimeout(600)
    await pg.focus('textarea')
    await pg.keyboard.insertText('token ghp_' + 'aB3dE6gH9jK2mN5pQ8rS1tV4wX7yZ0cF3hL6')
    await pg.waitForTimeout(600)
    const probe = (fn) => pg.evaluate(fn)
    const ind = pg.locator('.cx-indicator').first()
    const problems = []
    const role = await ind.getAttribute('role')
    if (role !== 'button') problems.push(`the indicator has role "${role}", not "button"`)
    if ((await ind.getAttribute('tabindex')) !== '0') problems.push('the indicator cannot take keyboard focus (no tabindex=0)')
    if (!(await ind.getAttribute('aria-label'))) problems.push('the indicator has no accessible name that says what it found')
    await ind.focus().catch(() => {})
    await pg.keyboard.press('Enter')
    await pg.waitForTimeout(250)
    if ((await ind.getAttribute('aria-expanded')) !== 'true') problems.push('Enter on the indicator does not open the panel (aria-expanded is not "true")')
    if (!(await pg.locator('.cx-pop.cx-on').count())) problems.push('Enter on the indicator does not show the panel')
    if ((await pg.locator('.cx-pop').first().getAttribute('role')) !== 'dialog') problems.push('the panel is not a dialog')
    await pg.keyboard.press('Escape')
    await pg.waitForTimeout(250)
    if (await pg.locator('.cx-pop.cx-on').count()) problems.push('Escape does not close the panel')
    // a blocked send: the page must hold an alert with the message
    await pg.focus('textarea')
    await pg.keyboard.press('Enter')
    await pg.waitForTimeout(300)
    const alertText = await pg.locator('[role="alert"]').first().textContent().catch(() => null)
    if (!alertText || !/blocked/i.test(alertText)) problems.push(`a blocked send is not announced: role=alert text is ${JSON.stringify(alertText)}`)
    check('in-page indicator works from the keyboard and announces a blocked send', problems.map((p) => ({ impact: 'serious', id: 'keyboard-and-announcements', help: p, count: 1, html: '' })))
    await pg.close()
  }

  // The panel with names the rules suggest (the "Personal data" switch on).
  {
    await sw.evaluate((enabled) => chrome.storage.local.set({ settings: { mode: 'warn', enabledDetectors: enabled } }), [...detectors.filter((d) => d.defaultEnabled).map((d) => d.id), ...PERSONAL_DATA])
    const pg = await ctx.newPage()
    await pg.route('**/*', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: '<!doctype html><html lang="en"><head><title>chat</title></head><body><main><h1>Chat</h1><textarea aria-label="Message" style="width:400px;height:60px"></textarea></main></body></html>',
      }),
    )
    await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
    await pg.waitForTimeout(600)
    await pg.focus('textarea')
    await pg.keyboard.insertText('Grüezi Frau Keller, die Brunner Logistik AG zahlt auf anna.keller@example.com. Freundliche Grüsse Anna Keller')
    await pg.waitForTimeout(600)
    await pg.locator('.cx-indicator').first().click().catch(() => {})
    await pg.waitForTimeout(400)
    const names = await pg.locator('.cx-pop .cx-name').allInnerTexts()
    const found = await violations(pg)
    if (!names.includes('Anna Keller')) found.push({ impact: 'serious', id: 'names-shown', help: `the panel does not list the suggested names: ${names.join(', ')}`, count: 1, html: '' })
    check('in-page panel with suggested names', found)
    await pg.close()
    await sw.evaluate(() => chrome.storage.local.set({ settings: { mode: 'block' } }))
  }

  // The welcome page's try-it box with findings in it, which the plain page does not show.
  for (const scheme of SCHEMES) {
    const pg = await ctx.newPage()
    await pg.emulateMedia({ colorScheme: scheme })
    await pg.setViewportSize({ width: 768, height: 800 })
    await pg.goto(`chrome-extension://${id}/welcome.html`)
    await pg.waitForTimeout(300)
    await pg.getByRole('button', { name: 'Fill in an example' }).click()
    await pg.waitForTimeout(300)
    check(`welcome.html with the try-it box showing findings, ${scheme}`, await violations(pg))
    await pg.close()
  }

  // The dialog that asks about an attached file with secrets, and the notes that stand in for
  // it, on pages of every background they can land on.
  const ENV = Buffer.from('AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE\nGITHUB_TOKEN=ghp_' + 'aB3dE6gH9jK2mN5pQ8rS1tV4wX7yZ0cF3hL6\n')
  const envFile = { name: '.env', mimeType: '', buffer: ENV }
  const chatWithAttach = async (bg) => {
    const pg = await ctx.newPage()
    await pg.route('**/*', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html lang="en"><head><title>chat</title></head><body style="margin:0;background:${bg};color:${bg === '#111111' ? '#fff' : '#000'}"><main><h1>Chat</h1><textarea aria-label="Message" style="width:400px;height:60px"></textarea><button type="button" id="attach">Attach</button><input type="file" multiple aria-label="Attach files"></main><script>window.keys = []; document.addEventListener('keydown', (e) => window.keys.push(e.key))</script></body></html>`,
      }),
    )
    await pg.goto('https://claude.ai/', { waitUntil: 'domcontentloaded' })
    await pg.waitForTimeout(600)
    return pg
  }
  const attach = async (pg, files) => {
    await pg.focus('#attach')
    await pg.setInputFiles('input[type=file]', files)
    await pg.locator('.cx-modal').waitFor({ state: 'visible', timeout: 5000 }).catch(() => {})
    await pg.waitForTimeout(200)
  }
  const problem = (help) => ({ impact: 'serious', id: 'file-check', help, count: 1, html: '' })
  for (const [mode, label] of [['warn', 'Warn'], ['block', 'Block']]) {
    await sw.evaluate((m) => chrome.storage.local.set({ settings: { mode: m } }), mode)
    for (const [name, bg] of [['white page', '#ffffff'], ['mid-grey page', '#888888'], ['dark page', '#111111']]) {
      const pg = await chatWithAttach(bg)
      await attach(pg, [envFile, { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('nothing here') }])
      const open = await pg.locator('.cx-modal').count()
      check(`file dialog, ${label}, on a ${name}`, open ? await violations(pg) : [problem('the dialog did not open')])
      await pg.close()
    }
  }
  await sw.evaluate(() => chrome.storage.local.set({ settings: { mode: 'auto-redact' } }))
  for (const [name, bg] of [['white page', '#ffffff'], ['dark page', '#111111']]) {
    const pg = await chatWithAttach(bg)
    await pg.setInputFiles('input[type=file]', [envFile])
    await pg.waitForTimeout(600)
    const role = await pg.locator('.cx-note.cx-on').getAttribute('role').catch(() => null)
    check(`note after an automatic redaction, on a ${name}`, [...(role === 'status' ? [] : [problem('the note about a redacted copy is not in a status region')]), ...(await violations(pg))])
    await pg.close()
  }
  await sw.evaluate(() => chrome.storage.local.set({ settings: { mode: 'block' } }))
  {
    const pg = await chatWithAttach('#ffffff')
    await pg.setInputFiles('input[type=file]', [{ name: 'huge.log', mimeType: 'text/plain', buffer: Buffer.alloc(11 * 1024 * 1024, 'log line\n') }])
    await pg.waitForTimeout(800)
    const alertText = await pg.locator('.cx-note.cx-on[role="alert"]').textContent().catch(() => null)
    const announced = /Not attached/.test(alertText ?? '') ? [] : [problem(`a file that is not attached is not announced: role=alert text is ${JSON.stringify(alertText)}`)]
    check('alert for a file that is not attached, on a white page', [...announced, ...(await violations(pg))])
    await pg.close()
  }

  // The dialog from the keyboard: focus moves in, Tab and Shift+Tab stay inside, keys do not
  // reach the page, Escape means "Don't attach", and focus goes back where it was.
  await sw.evaluate(() => chrome.storage.local.set({ settings: { mode: 'warn' } }))
  {
    const pg = await chatWithAttach('#ffffff')
    const problems = []
    const focused = () =>
      pg.evaluate(() => {
        let a = document.activeElement
        while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement
        return a ? (a.dataset.choice ?? (a.id || a.tagName)) : null
      })
    await attach(pg, [envFile])
    const box = pg.locator('.cx-modal')
    if ((await box.getAttribute('role')) !== 'dialog' || (await box.getAttribute('aria-modal')) !== 'true') problems.push('the dialog is not a modal dialog')
    const name = await pg.evaluate(() => {
      const root = document.getElementById('contextia-hud').shadowRoot
      return root.getElementById(root.querySelector('.cx-modal').getAttribute('aria-labelledby'))?.textContent ?? null
    })
    if (name !== '1 file with secrets') problems.push(`the dialog is named ${JSON.stringify(name)}`)
    if ((await focused()) !== 'redact') problems.push(`focus did not move into the dialog (it is on ${await focused()})`)
    const order = []
    for (let i = 0; i < 3; i++) {
      await pg.keyboard.press('Tab')
      order.push(await focused())
    }
    if (order.join() !== 'original,drop,redact') problems.push(`Tab moves through ${order.join()}, not original,drop,redact`)
    await pg.keyboard.press('Shift+Tab')
    if ((await focused()) !== 'drop') problems.push(`Shift+Tab from the first button goes to ${await focused()}, not the last`)
    await pg.keyboard.press('a')
    const keys = await pg.evaluate(() => window.keys)
    if (keys.length) problems.push(`keys reached the page while the dialog was open: ${keys.join(' ')}`)
    await pg.keyboard.press('Escape')
    await pg.waitForTimeout(300)
    if (await pg.locator('.cx-modal').count()) problems.push('Escape does not close the dialog')
    if ((await pg.locator('input[type=file]').evaluate((i) => i.files.length)) !== 0) problems.push('Escape attached the file')
    if ((await focused()) !== 'attach') problems.push(`focus went to ${await focused()}, not back to the Attach button`)
    // Enter on a focused button chooses it
    await attach(pg, [envFile])
    await pg.keyboard.press('Tab')
    await pg.keyboard.press('Enter')
    await pg.waitForTimeout(400)
    if (await pg.locator('.cx-modal').count()) problems.push('Enter on "Attach anyway" did not close the dialog')
    if ((await pg.locator('input[type=file]').evaluate((i) => i.files.length)) !== 1) problems.push('Enter on "Attach anyway" did not attach the file')
    check('file dialog works from the keyboard', problems.map(problem))
    await pg.close()
  }
} finally {
  await sw.evaluate(() => chrome.storage.local.remove('settings')).catch(() => {})
  await close()
}

const line = '-'.repeat(70)
console.log(`\n${line}\nAccessibility (axe-core)\n${line}`)
console.log(results.join('\n'))
console.log(failed ? `\n${failed} check(s) with problems\n` : `\nall ${results.filter((r) => r.startsWith('  ok')).length} checks clean\n`)
process.exit(failed ? 1 : 0)
