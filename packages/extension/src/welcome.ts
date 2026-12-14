// The page a first install opens: what Contextia does, a box to try it in, where it works, the
// mode in force, and where the other parts live. Everything on it is local: the try-it box runs
// the engine in this page, and nothing is loaded from the network.

import { redact, Pseudonymizer } from '@sbr0nch/contextia-engine'
import { applyPolicy, getPolicy, getSettings, POLICY_KEY, toEngineConfig, type Mode, type Policy, type Settings } from './storage.js'
import { findSecrets } from './scan.js'
import { builtInOrigins, hostOf } from './sites.js'
import { markNode } from './brand.js'
import { mask } from './mask.js'
import { api } from './api.js'
import { showLoadError } from './load-error.js'

const MODES: Record<Mode, { label: string; hint: string }> = {
  warn: { label: 'Warn', hint: 'A secret is underlined and named; you decide whether to redact it, allow it or send it.' },
  'auto-redact': { label: 'Auto-redact', hint: 'Each secret is replaced by a placeholder before the message or file is sent.' },
  block: { label: 'Block', hint: 'A message or file with a secret is not sent until the secret is redacted.' },
  off: { label: 'Off', hint: 'Nothing is checked in this browser.' },
}

// The AWS documentation's example key and a connection string with a made-up password.
const EXAMPLE = 'AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE\nDATABASE_URL=postgres://app:' + 'S3cr3t-Passw0rd' + '@db.internal:5432/app\nDEBUG=true'

function el(tag: string, cls = '', text = ''): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

function card(title: string, sub = ''): HTMLElement {
  const c = el('section', 'cx-card')
  const head = el('div', 'cx-card-head')
  head.append(el('h2', '', title))
  if (sub) head.append(el('span', 'cx-card-sub', sub))
  c.append(head)
  return c
}

let settings: Settings
let policy: Policy = {}

function renderTry(app: HTMLElement): void {
  const c = card('Try it', 'nothing leaves this page')
  const field = el('div', 'cx-field')
  const label = el('label', '', 'Type or paste something with a key or a password in it') as HTMLLabelElement
  label.htmlFor = 'cx-try'
  const box = document.createElement('textarea')
  box.id = 'cx-try'
  box.spellcheck = false
  box.placeholder = 'API_KEY=…'
  field.append(label, box)

  const example = el('button', '', 'Fill in an example') as HTMLButtonElement
  const actions = el('div', 'cx-actions')
  actions.style.marginTop = '0'
  actions.append(example)

  const out = el('div', 'cx-try-out')
  out.id = 'cx-try-out'
  out.setAttribute('aria-live', 'polite')

  const show = () => {
    const text = box.value
    out.replaceChildren()
    if (!text.trim()) {
      out.append(el('div', 'cx-muted', 'What Contextia would catch shows here.'))
      return
    }
    const { findings } = findSecrets(text, toEngineConfig(settings), settings.redactlist)
    if (findings.length === 0) {
      out.append(el('div', 'cx-try-clean', 'Nothing found. This text would go through as it is.'))
      return
    }
    const n = findings.length
    out.append(el('div', 'cx-try-count', `${n} secret${n === 1 ? '' : 's'} found`))
    for (const f of findings) {
      const row = el('div', 'cx-row')
      const left = el('div')
      left.append(el('span', `cx-sev ${f.severity}`), document.createTextNode(f.label))
      row.append(left, el('span', 'cx-try-mask', mask(f.match)))
      out.append(row)
    }
    // as a chat tab would write it: placeholders numbered from 1, or ⟨redacted:type⟩
    const redacted = settings.pseudonyms ? new Pseudonymizer().pseudonymize(text, findings).text : redact(text, findings)
    out.append(el('div', 'cx-try-sub', 'Redacted, the chat would get:'), el('pre', 'cx-pre', redacted))
  }
  let t: ReturnType<typeof setTimeout> | undefined
  box.addEventListener('input', () => {
    if (t) clearTimeout(t)
    t = setTimeout(show, 120)
  })
  example.addEventListener('click', () => {
    box.value = EXAMPLE
    show()
    box.focus()
  })
  show()
  c.append(field, actions, out)
  app.append(c)
}

function renderSites(app: HTMLElement): void {
  const c = card('Where it works')
  const sites = el('div', 'cx-sites')
  for (const o of builtInOrigins()) sites.append(el('span', 'cx-site', hostOf(o)))
  const more = el('p', 'cx-muted', 'Microsoft 365 Copilot and other AI chats can be added in one click in the settings.')
  more.style.margin = '10px 0 0'
  c.append(sites, more)
  app.append(c)
}

function renderMode(app: HTMLElement): void {
  const m = MODES[settings.mode]
  const c = card('Your mode', m.label)
  const hint = el('p', '', m.hint)
  hint.style.margin = '0'
  c.append(hint)
  if (policy.mode !== undefined) c.append(el('div', 'cx-lock', 'Set by your organization'))
  const link = el('a', 'cx-link', 'Change it in the settings') as HTMLAnchorElement
  link.href = 'options.html'
  const p = el('p', '')
  p.style.margin = '10px 0 0'
  p.append(link)
  c.append(p)
  app.append(c)
}

function renderElsewhere(app: HTMLElement): void {
  const c = card('Also from Contextia')
  const list = el('ul', 'cx-list')
  const item = (what: string, cmd: string) => {
    const li = el('li')
    li.append(document.createTextNode(what), el('code', 'cx-cmd', cmd))
    list.append(li)
  }
  item('A command line tool that checks files and diffs: ', 'npm i -g @sbr0nch/contextia')
  item('A local proxy that redacts secrets from what a coding agent sends: ', 'contextia proxy')
  item('A plugin that stops a Claude Code prompt with a secret in it: ', '/plugin marketplace add sbr0nch/contextia')
  const where = el('p', 'cx-muted')
  where.style.margin = '10px 0 0'
  const site = el('a', 'cx-link', 'contextia.dev') as HTMLAnchorElement
  site.href = 'https://contextia.dev'
  site.target = '_blank'
  site.rel = 'noopener noreferrer'
  where.append(document.createTextNode('How to set each one up: '), site)
  c.append(list, where)
  app.append(c)
}

async function render(): Promise<void> {
  const app = document.getElementById('app')
  if (!app) return
  try {
    let own: Settings
    ;[own, policy] = await Promise.all([getSettings(), getPolicy()])
    settings = applyPolicy(own, policy)
  } catch {
    showLoadError(app, () => void render())
    return
  }
  const typed = (document.getElementById('cx-try') as HTMLTextAreaElement | null)?.value ?? ''
  app.replaceChildren()

  const brand = el('div', 'cx-brand')
  brand.setAttribute('role', 'heading') // the page's level-one heading, without changing how it looks
  brand.setAttribute('aria-level', '1')
  const mark = el('span', 'cx-mark')
  mark.replaceChildren(markNode())
  brand.append(mark, el('span', '', 'Contextia'))
  app.append(brand)

  app.append(
    el('p', 'cx-lede', 'Contextia catches API keys, tokens, passwords and private keys before they reach an AI chat.'),
    el('p', 'cx-lede-2', 'It checks what you type, paste and attach, in your browser. Nothing you write is sent anywhere.'),
  )
  renderTry(app)
  renderSites(app)
  renderMode(app)
  renderElsewhere(app)
  if (typed) {
    const box = document.getElementById('cx-try') as HTMLTextAreaElement
    box.value = typed
    box.dispatchEvent(new Event('input'))
  }
}

// The mode or the policy can change while the page is open.
api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes['settings'] || changes[POLICY_KEY])) void render()
})

void render()
