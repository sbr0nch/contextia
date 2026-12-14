import { getSettings, setSettings, getPolicy, applyPolicy, getStats, getLog, clearAll, type Mode } from './storage.js'
import { api } from './api.js'
import { markNode, svgNode } from './brand.js'
import { showLoadError } from './load-error.js'

const MODE_LABELS: Record<Mode, string> = {
  warn: 'Warn: flag, let me decide',
  'auto-redact': 'Auto-redact before send',
  block: 'Block send until resolved',
  off: 'Off',
}

function el(tag: string, cls = '', text = ''): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

function sevDot(sev: string): HTMLElement {
  return el('span', `cx-sev ${sev}`)
}

function timeAgo(ts: number): string {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000))
  if (s < 60) return `${s}s ago`
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

const SPINNER = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="34" height="34"><g fill="none" stroke="#13463A" stroke-width="11" stroke-linecap="round"><path d="M40 30 C24 30 24 42 24 60 C24 78 24 90 40 90"/><path d="M80 30 C96 30 96 42 96 60 C96 78 96 90 80 90"/></g><circle cx="50" cy="60" r="7" fill="#13463A"><animate attributeName="opacity" values="1;.2;1" dur="1.1s" repeatCount="indefinite"/></circle><circle cx="70" cy="60" r="7" fill="#13463A"><animate attributeName="opacity" values="1;.2;1" dur="1.1s" begin="0.55s" repeatCount="indefinite"/></circle></svg>`

async function render(): Promise<void> {
  const app = document.getElementById('app')
  if (app && !app.hasChildNodes()) {
    const wrap = document.createElement('div')
    wrap.style.cssText = 'display:flex;justify-content:center;padding:44px 0'
    wrap.append(svgNode(SPINNER))
    app.replaceChildren(wrap)
  }
  let loaded
  try {
    loaded = await Promise.all([getSettings(), getStats(), getLog(), getPolicy()])
  } catch {
    if (app) showLoadError(app, () => void render())
    return
  }
  const [own, stats, log, policy] = loaded
  const settings = applyPolicy(own, policy)
  if (!app) return
  app.replaceChildren()

  const brand = el('div', 'cx-brand')
  brand.setAttribute('role', 'heading') // the page's level-one heading, without changing how it looks
  brand.setAttribute('aria-level', '1')
  const mark = el('span', 'cx-mark')
  mark.replaceChildren(markNode())
  brand.append(mark, el('span', '', 'Contextia'))

  const headline = el('div', 'cx-headline')
  const num = document.createElement('b')
  num.textContent = String(stats.caught)
  headline.append(num, document.createTextNode(` secrets caught · ${stats.allowed} allowed · ${stats.leaked} leaked`))

  const field = el('div', 'cx-field')
  const modeLabel = el('label', '', 'Mode') as HTMLLabelElement
  modeLabel.htmlFor = 'cx-mode'
  field.append(modeLabel)
  const sel = document.createElement('select')
  sel.id = 'cx-mode'
  ;(Object.keys(MODE_LABELS) as Mode[]).forEach((m) => {
    const o = document.createElement('option')
    o.value = m
    o.textContent = MODE_LABELS[m]
    if (m === settings.mode) o.selected = true
    sel.append(o)
  })
  // saved into the person's own settings; a mode the policy sets cannot be changed here
  sel.addEventListener('change', () => void setSettings({ ...own, mode: sel.value as Mode }))
  field.append(sel)
  if (policy.mode !== undefined) {
    sel.disabled = true
    field.append(el('div', 'cx-muted', 'Set by your organization'))
  }

  const section = el('div', 'cx-section')
  section.append(el('h2', '', 'Recent'))
  const list = el('div', 'cx-log')
  if (log.length === 0) list.append(el('div', 'cx-muted', 'Nothing flagged yet.'))
  for (const e of log.slice(0, 6)) {
    const row = el('div', 'cx-row')
    const left = el('div')
    left.append(sevDot(e.severity), document.createTextNode(e.type))
    row.append(left, el('span', 'cx-muted', `${e.action} · ${timeAgo(e.ts)}`))
    list.append(row)
  }
  section.append(list)

  const actions = el('div', 'cx-actions')
  const opts = el('button', '', 'Settings') as HTMLButtonElement
  opts.addEventListener('click', () => api.runtime.openOptionsPage())
  const clear = el('button', '', 'Clear data') as HTMLButtonElement
  clear.addEventListener('click', async () => {
    await clearAll()
    void render()
  })
  actions.append(opts, clear)

  app.append(brand, headline, field, section, actions)
  void renderTab(app, actions)
}

/** Ask the content script of the active tab. Null when the tab has none (not an AI chat). */
async function askTab<T>(msg: object): Promise<T | null> {
  try {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true })
    if (tab?.id === undefined) return null
    return ((await api.tabs.sendMessage(tab.id, msg)) as T | undefined) ?? null
  } catch {
    return null
  }
}

interface TabValues {
  items: Array<{ placeholder: string; label: string; shown: string }>
  restore: boolean
}

/**
 * The placeholders of the tab this popup was opened over, what each stands for, and a box that
 * puts the values back into a pasted answer: for an answer copied with the site's own Copy button,
 * which copies the placeholders. The values come from the tab's memory and are shown here, in the
 * extension's own page, never in the site's.
 */
async function renderTab(app: HTMLElement, before: HTMLElement): Promise<void> {
  const values = await askTab<TabValues>({ type: 'cx-tab-values' })
  if (!values || values.items.length === 0) return
  const section = el('div', 'cx-section')
  section.append(el('h2', '', 'Placeholders in this tab'))
  const list = el('div', 'cx-log')
  for (const it of values.items) {
    const row = el('div', 'cx-row')
    const left = el('div', 'cx-ph-l')
    left.append(el('span', 'cx-ph', it.placeholder), el('span', 'cx-muted', ` ${it.label}`))
    row.append(left, el('span', 'cx-ph-v', it.shown))
    list.append(row)
  }
  section.append(list)
  if (values.restore) {
    const box = document.createElement('textarea')
    box.id = 'cx-restore'
    box.placeholder = 'Paste an answer here to get the real values back'
    box.setAttribute('aria-label', 'Answer with placeholders')
    const out = el('div', 'cx-restored')
    out.setAttribute('aria-live', 'polite')
    const copy = el('button', 'cx-primary', 'Copy with the real values') as HTMLButtonElement
    copy.hidden = true
    let restored = ''
    box.addEventListener('input', () => {
      void (async () => {
        const r = await askTab<{ text: string }>({ type: 'cx-restore', text: box.value })
        restored = r?.text ?? ''
        out.textContent = restored
        copy.hidden = restored === '' || restored === box.value
      })()
    })
    copy.addEventListener('click', () => {
      void navigator.clipboard.writeText(restored).then(
        () => (copy.textContent = 'Copied'),
        () => (copy.textContent = 'Not copied'),
      )
    })
    section.append(box, out, copy)
  }
  const forget = el('button', '', 'Forget them now') as HTMLButtonElement
  forget.addEventListener('click', () => {
    void askTab({ type: 'cx-forget' }).then(() => section.remove())
  })
  const note = el('div', 'cx-muted', 'Kept in this tab’s memory only, until it is closed or reloaded.')
  const act = el('div', 'cx-actions')
  act.append(forget)
  section.append(note, act)
  app.insertBefore(section, before)
}

void render()
