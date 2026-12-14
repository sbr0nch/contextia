import { detectors, PERSONAL_DATA, parseDictionaryCsv, categoryOf, termKey, MAX_ENTRIES, type DictionaryEntry, type Finding } from '@sbr0nch/contextia-engine'
import {
  getSettings,
  setSettings,
  addToList,
  getPolicy,
  applyPolicy,
  POLICY_KEY,
  withPersonalData,
  personalDataOn,
  siteHost,
  getLog,
  getStats,
  clearAll,
  type Mode,
  type Policy,
  type Settings,
} from './storage.js'
import { M365_COPILOT, SUGGESTED_SITES, builtInOrigins, grantedExtraOrigins, hostOf, originFor } from './sites.js'
import { markNode } from './brand.js'
import { isLoopbackUrl, DEFAULT_STATS_URL } from './reporter.js'
import { api } from './api.js'
import { showLoadError } from './load-error.js'
import { CONFIDENTIAL } from './redactable.js'

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: 'warn', label: 'Warn', hint: 'Flag and let me decide' },
  { id: 'auto-redact', label: 'Auto-redact', hint: 'Redact before send' },
  { id: 'block', label: 'Block', hint: 'Stop send until resolved' },
  { id: 'off', label: 'Off', hint: 'Disable on this browser' },
]

function el(tag: string, cls = '', text = ''): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

function effectiveList(s: Settings): string[] {
  return s.enabledDetectors ?? detectors.filter((d) => d.defaultEnabled).map((d) => d.id)
}

function effectiveEnabled(s: Settings): Set<string> {
  return new Set(effectiveList(s))
}

/**
 * The person's own list from what the page shows: a personal-data choice the policy forces is
 * not saved as theirs.
 */
function ownList(enabled: Set<string>): string[] {
  if (policy.personalData === undefined) return [...enabled]
  return withPersonalData([...enabled], personalDataOn(settings.enabledDetectors))
}

function lines(v: string): string[] {
  return v.split('\n').map((s) => s.trim()).filter(Boolean)
}

// `settings` is the person's own (what this page saves); `shown` is what applies once the
// organization's policy is put over it (what this page shows).
let settings: Settings
let policy: Policy = {}
let shown: Settings

async function persist(next: Partial<Settings>): Promise<void> {
  settings = { ...settings, ...next }
  shown = applyPolicy(settings, policy)
  await setSettings(settings)
}

// The list in Options: one line a name, the newest first. A long imported file is counted, not shown.
const LIST_SHOWN = 300
const KIND_NAME: Record<string, string> = { PERSON: 'person', COMPANY: 'company', TERM: 'name' }
const kindName = (category: string): string => KIND_NAME[category] ?? category.toLowerCase()

/** A name with the shorter ways of writing it that share its placeholder ("Keller" for "Anna Keller"). */
function groupsOf(list: readonly DictionaryEntry[]): Array<{ key: string; term: string; category: string; also: string[] }> {
  const groups = new Map<string, { key: string; term: string; category: string; also: string[] }>()
  for (const e of list) {
    const key = termKey(e.entity ?? e.term)
    const g = groups.get(key)
    if (g) {
      if (e.entity !== undefined) g.also.push(e.term)
      continue
    }
    groups.set(key, { key, term: e.entity ?? e.term, category: e.category, also: e.entity !== undefined ? [e.term] : [] })
  }
  return [...groups.values()].reverse()
}

const LOCK_TEXT = 'Set by your organization'
const lockNote = (text = LOCK_TEXT): HTMLElement => el('div', 'cx-lock', text)

function card(title: string, sub = ''): HTMLElement {
  const c = el('section', 'cx-card')
  const head = el('div', 'cx-card-head')
  head.append(el('h2', '', title))
  if (sub) head.append(el('span', 'cx-card-sub', sub))
  c.append(head)
  return c
}

/** `name` is what a screen reader announces: the switch itself has no text, only a track. */
function toggle(checked: boolean, onChange: (v: boolean) => void, name: string, disabled = false): HTMLElement {
  const wrap = el('label', 'cx-toggle')
  const cb = document.createElement('input')
  cb.type = 'checkbox'
  cb.setAttribute('aria-label', name)
  cb.checked = checked
  cb.disabled = disabled
  cb.addEventListener('change', () => onChange(cb.checked))
  wrap.append(cb, el('span', 'cx-track'))
  return wrap
}

function renderModes(app: HTMLElement): void {
  const c = card('Protection')
  const seg = el('div', 'cx-seg')
  const hint = el('div', 'cx-seg-hint')
  const paint = () => {
    for (const b of seg.children) {
      const on = (b as HTMLElement).dataset['mode'] === shown.mode
      b.classList.toggle('cx-seg-on', on)
    }
    hint.textContent = MODES.find((m) => m.id === shown.mode)?.hint ?? ''
  }
  for (const m of MODES) {
    const b = el('button', 'cx-seg-btn', m.label)
    b.dataset['mode'] = m.id
    ;(b as HTMLButtonElement).disabled = policy.mode !== undefined
    b.addEventListener('click', async () => {
      await persist({ mode: m.id })
      paint()
    })
    seg.append(b)
  }
  c.append(seg, hint)
  if (policy.mode !== undefined) c.append(lockNote())

  const sigRow = el('div', 'cx-line')
  const sigText = el('div')
  sigText.append(
    el('div', 'cx-line-t', 'Add a “redacted by Contextia” note'),
    el('div', 'cx-line-s', 'Prepends one line to redacted messages. Off by default.'),
  )
  if (policy.signature !== undefined) sigText.append(lockNote())
  sigRow.append(sigText, toggle(shown.signature, (v) => void persist({ signature: v }), 'Add a redacted-by-Contextia note to redacted messages', policy.signature !== undefined))
  c.append(sigRow)

  app.append(c)
  paint()
}

function renderDetectors(app: HTMLElement): void {
  const enabled = effectiveEnabled(shown)
  const countEl = el('span', 'cx-card-sub')
  const c = card('Detectors')
  c.querySelector('.cx-card-head')!.append(countEl)
  const listLocked = policy.enabledDetectors !== undefined
  const personalLocked = listLocked || policy.personalData !== undefined
  const locked = (id: string) => listLocked || (personalLocked && PERSONAL_DATA.includes(id))

  // One switch for the personal-data detectors, which are off by default.
  const pdRow = el('div', 'cx-line')
  pdRow.style.cssText = 'margin-top:0;padding-top:0;border-top:0;margin-bottom:12px'
  const pdText = el('div')
  pdText.append(
    el('div', 'cx-line-t', 'Personal data'),
    el('div', 'cx-line-s', 'Also flag email addresses, phone numbers, IBANs, card numbers, street addresses, public IP addresses, Swiss AHV and UID numbers, identity and tax numbers (Italy, Spain, France, Germany, UK, US, India).'),
  )
  if (personalLocked) pdText.append(lockNote())
  pdRow.append(
    pdText,
    toggle(personalDataOn(shown.enabledDetectors), async (on) => {
      await persist({ enabledDetectors: withPersonalData(effectiveList(settings), on) })
      void render()
    }, 'Personal data: also flag emails, phone numbers, IBANs, cards, identity and tax numbers', personalLocked),
  )
  c.append(pdRow)

  const bar = el('div', 'cx-bar')
  const search = document.createElement('input')
  search.type = 'text'
  search.placeholder = 'Filter detectors…'
  search.className = 'cx-search'
  const allOn = el('button', 'cx-chip', 'All on') as HTMLButtonElement
  const allOff = el('button', 'cx-chip', 'All off') as HTMLButtonElement
  bar.append(search, allOn, allOff)
  c.append(bar)

  const list = el('div', 'cx-detlist')
  const rows: { id: string; label: string; row: HTMLElement; cb: HTMLInputElement }[] = []

  const updateCount = () => {
    countEl.textContent = `${enabled.size} of ${detectors.length} on`
  }
  const setEnabled = (id: string, on: boolean) => {
    if (on) enabled.add(id)
    else enabled.delete(id)
  }

  for (const d of detectors) {
    const row = el('div', 'cx-det')
    const left = el('div', 'cx-det-l')
    left.append(el('span', `cx-sev ${d.severity}`), el('span', 'cx-det-name', d.label), el('span', 'cx-det-sev', d.severity))
    const cb = document.createElement('input')
    cb.type = 'checkbox'
    cb.setAttribute('aria-label', `${d.label} (${d.severity})`)
    cb.checked = enabled.has(d.id)
    cb.disabled = locked(d.id)
    const t = el('label', 'cx-toggle')
    t.append(cb, el('span', 'cx-track'))
    cb.addEventListener('change', () => {
      setEnabled(d.id, cb.checked)
      void persist({ enabledDetectors: ownList(enabled) })
      updateCount()
    })
    row.append(left, t)
    list.append(row)
    rows.push({ id: d.id, label: d.label.toLowerCase(), row, cb })
  }

  search.addEventListener('input', () => {
    const q = search.value.trim().toLowerCase()
    for (const r of rows) r.row.style.display = !q || r.label.includes(q) ? '' : 'none'
  })
  const bulk = (on: boolean) => {
    for (const r of rows) {
      if (r.row.style.display === 'none' || r.cb.disabled) continue // only what's visible, and not locked
      r.cb.checked = on
      setEnabled(r.id, on)
    }
    void persist({ enabledDetectors: ownList(enabled) })
    updateCount()
  }
  allOn.addEventListener('click', () => bulk(true))
  allOff.addEventListener('click', () => bulk(false))
  if (listLocked) {
    allOn.disabled = true
    allOff.disabled = true
    c.append(lockNote())
  }

  c.append(list)
  app.append(c)
  updateCount()
}

function renderAllowlists(app: HTMLElement): void {
  const c = card('Allow & redact lists')
  const grid = el('div', 'cx-two')

  const allow = el('div', 'cx-field')
  allow.append(el('label', '', 'Allow (never flag): values'))
  const allowVal = document.createElement('textarea')
  allowVal.value = settings.allowlist.values.join('\n')
  allowVal.placeholder = 'one value per line'
  allow.append(allowVal, el('label', '', 'Allow: regex patterns'))
  const allowPat = document.createElement('textarea')
  allowPat.value = settings.allowlist.patterns.join('\n')
  allowPat.placeholder = 'one regex per line'
  allow.append(allowPat)

  const redact = el('div', 'cx-field')
  redact.append(el('label', '', 'Always redact (your data): values'))
  const redVal = document.createElement('textarea')
  redVal.value = settings.redactlist.values.join('\n')
  redVal.placeholder = 'one value per line'
  redact.append(redVal, el('label', '', 'Always redact: regex patterns'))
  const redPat = document.createElement('textarea')
  redPat.value = settings.redactlist.patterns.join('\n')
  redPat.placeholder = 'one regex per line'
  redact.append(redPat)

  grid.append(allow, redact)
  c.append(grid)
  if (policy.userAllowlist === false) {
    allowVal.disabled = true
    allowPat.disabled = true
    c.append(lockNote('Your organization does not let findings be allowed'))
  }
  const extra = (l: { values: string[]; patterns: string[] } | undefined) => (l ? l.values.length + l.patterns.length : 0)
  const adds = [
    extra(policy.allowlist) ? `allows ${extra(policy.allowlist)} more` : '',
    extra(policy.redactlist) ? `always redacts ${extra(policy.redactlist)} more` : '',
  ].filter(Boolean)
  if (adds.length > 0) c.append(lockNote(`Your organization also ${adds.join(' and ')}`))

  const save = el('button', 'cx-primary', 'Save lists') as HTMLButtonElement
  const saved = el('span', 'cx-saved', 'Saved')
  save.addEventListener('click', async () => {
    await persist({
      allowlist: { values: lines(allowVal.value), patterns: lines(allowPat.value) },
      redactlist: { values: lines(redVal.value), patterns: lines(redPat.value) },
    })
    saved.classList.add('cx-saved-on')
    setTimeout(() => saved.classList.remove('cx-saved-on'), 1400)
  })
  const actions = el('div', 'cx-actions')
  actions.append(save, saved)
  c.append(actions)
  app.append(c)
}

/** A switch with its title and explanation, locked when the policy sets it. */
function switchLine(title: string, sub: string, on: boolean, locked: boolean, save: (v: boolean) => void): HTMLElement {
  const row = el('div', 'cx-line')
  const text = el('div')
  text.append(el('div', 'cx-line-t', title), el('div', 'cx-line-s', sub))
  if (locked) text.append(lockNote())
  row.append(text, toggle(on, save, title, locked))
  return row
}

// Pseudonymization: placeholders, the person's list of names, confidential markings. The text
// here says what it does and what it does not; it never promises anonymity.
function renderPseudonyms(app: HTMLElement): void {
  const c = card('Pseudonymization')
  c.append(
    switchLine(
      'Numbered placeholders',
      'Replace what is found with [EMAIL_1], [IBAN_2], [CUSTOMER_1] instead of ⟨redacted⟩. The same value gets the same placeholder in this tab, so the AI can still tell people and accounts apart. Which value is behind a placeholder stays in the tab’s memory and is gone when the tab is closed.',
      shown.pseudonyms,
      policy.pseudonyms !== undefined,
      (v) => void persist({ pseudonyms: v }),
    ),
    switchLine(
      'Show and copy the real values',
      'Point at a placeholder in the AI’s answer to see what it stands for; text you copy from the page with Ctrl+C gets the real values back. On this computer only: the page keeps the placeholders, because its scripts belong to the AI provider and could read anything written into it. For an answer copied with the site’s own Copy button, paste it into Contextia’s toolbar popup.',
      shown.restore,
      policy.restore !== undefined,
      (v) => void persist({ restore: v }),
    ),
  )

  // the person's list, from a CSV chosen here and read here
  const list = el('div', 'cx-field')
  list.append(el('label', '', 'Your list: customers, projects, people'))
  list.append(
    el(
      'div',
      'cx-line-s',
      'A CSV with one name per line: name;category;fuzzy (category and fuzzy are optional). “Müller AG” also finds MUELLER AG; with fuzzy, a typo or a missing letter too. A suggested name you add with “Add to my list” in a chat comes here too. Importing adds to the list. It is all kept in this browser’s storage.',
    ),
  )
  const status = el('div', 'cx-muted')
  const names = el('div', 'cx-log cx-names')
  const paintList = () => {
    const groups = groupsOf(settings.dictionary)
    const n = groups.length
    status.textContent = n === 0 ? 'No list yet.' : `${n} name${n === 1 ? '' : 's'} in your list, the newest first.`
    names.replaceChildren()
    names.hidden = n === 0
    for (const g of groups.slice(0, LIST_SHOWN)) {
      const row = el('div', 'cx-row')
      const text = el('div')
      text.append(el('span', 'cx-name', g.term), el('span', 'cx-muted', ` ${kindName(g.category)}${g.also.length ? `, also ${g.also.map((a) => `“${a}”`).join(', ')}` : ''}`))
      const remove = el('button', '', 'Remove') as HTMLButtonElement
      remove.setAttribute('aria-label', `Remove ${g.term}`)
      remove.addEventListener('click', async () => {
        await persist({ dictionary: settings.dictionary.filter((e) => termKey(e.entity ?? e.term) !== g.key) })
        paintList()
      })
      row.append(text, remove)
      names.append(row)
    }
    if (n > LIST_SHOWN) names.append(el('div', 'cx-muted', `and ${n - LIST_SHOWN} more, from the file you imported`))
  }
  paintList()
  const problems = el('div', 'cx-muted')
  const file = document.createElement('input')
  file.type = 'file'
  file.accept = '.csv,.txt,text/csv,text/plain'
  file.hidden = true
  file.addEventListener('change', async () => {
    const f = file.files?.[0]
    file.value = ''
    if (!f) return
    const { entries, errors } = parseDictionaryCsv(await f.text())
    const { list: next, full } = addToList(settings.dictionary, entries)
    await persist({ dictionary: next })
    paintList()
    if (full > 0) errors.push(`${full} name${full === 1 ? '' : 's'} left out: the list holds ${MAX_ENTRIES}`)
    problems.textContent = errors.length ? `${errors.length} line${errors.length === 1 ? '' : 's'} left out: ${errors.slice(0, 3).join('; ')}${errors.length > 3 ? '…' : ''}` : ''
  })
  const pick = el('button', 'cx-primary', 'Import CSV…') as HTMLButtonElement
  pick.addEventListener('click', () => file.click())
  const clear = el('button', '', 'Clear list') as HTMLButtonElement
  clear.addEventListener('click', async () => {
    await persist({ dictionary: [] })
    paintList()
    problems.textContent = ''
  })
  const actions = el('div', 'cx-actions')
  actions.append(pick, clear, file)
  list.append(status, names, problems, actions)
  if (policy.dictionary?.length) list.append(lockNote(`Your organization adds ${policy.dictionary.length} more`))
  c.append(list)

  c.append(
    switchLine(
      'Warn about confidential texts',
      'Flag a message that says it is confidential: “Streng vertraulich”, “Nur für den internen Gebrauch”, “Riservato”, “For internal use only”, “Strictement confidentiel”. In Block mode the send waits until you allow it.',
      shown.confidential,
      policy.confidential !== undefined,
      (v) => void persist({ confidential: v }),
    ),
  )
  const words = el('div', 'cx-field')
  words.append(el('label', '', 'Your own words that mark a confidential text'))
  const terms = document.createElement('textarea')
  terms.value = settings.confidentialTerms.join('\n')
  terms.placeholder = 'one per line, e.g. a project or a system name'
  words.append(terms)
  if (policy.confidentialTerms?.length) words.append(lockNote(`Your organization adds ${policy.confidentialTerms.length} more`))
  const save = el('button', 'cx-primary', 'Save words') as HTMLButtonElement
  const saved = el('span', 'cx-saved', 'Saved')
  save.addEventListener('click', async () => {
    await persist({ confidentialTerms: lines(terms.value) })
    saved.classList.add('cx-saved-on')
    setTimeout(() => saved.classList.remove('cx-saved-on'), 1400)
  })
  const wordActions = el('div', 'cx-actions')
  wordActions.append(save, saved)
  words.append(wordActions)
  c.append(words)

  c.append(
    el(
      'p',
      'cx-muted',
      'This is pseudonymization, not anonymization. Contextia replaces values with a fixed format (e-mail, phone, IBAN, AHV, card number, address, keys) and the names in your list. With Personal data on, words that are almost certainly names (after Herr, Frau, Monsieur, Signora, in a greeting or a signature) are suggested in the panel and replaced when you accept them; “Add to my list” keeps one for every chat. A name it missed: select it in the message, right-click and choose “Contextia: replace with a placeholder”. The words around a placeholder can still say who it is. Pseudonymized data is still personal data under the Swiss FADP and the GDPR.',
    ),
  )
  app.append(c)
}

/** The kind of value a log entry is about, as its placeholder would name it. */
function kindOf(type: string): string {
  if (type === 'dictionary') return 'YOUR LIST'
  if (type === CONFIDENTIAL) return 'CONFIDENTIAL'
  return categoryOf({ type } as Finding)
}

/** Ask the browser for access to sites; true when granted. Must run inside a click. */
async function grant(hosts: readonly string[]): Promise<boolean> {
  try {
    return await api.permissions.request({ origins: hosts.map(originFor) })
  } catch {
    return false
  }
}

async function renderSites(app: HTMLElement): Promise<void> {
  const c = card('Sites')
  let granted: string[] = []
  try {
    granted = (await grantedExtraOrigins()).map(hostOf)
  } catch {
    // no permissions API here: the built-in sites still work
  }

  c.append(el('div', 'cx-line-s', 'Built in:'))
  const built = el('div', 'cx-sites')
  built.style.marginTop = '6px'
  for (const o of builtInOrigins()) built.append(el('span', 'cx-site', hostOf(o)))
  c.append(built)

  // Microsoft 365 Copilot (work and school accounts), one click
  const m365 = el('div', 'cx-line')
  const m365Text = el('div')
  m365Text.append(
    el('div', 'cx-line-t', 'Microsoft 365 Copilot'),
    el('div', 'cx-line-s', 'Copilot Chat for work and school accounts (m365.cloud.microsoft). Reload its tab after turning this on.'),
  )
  const m365On = M365_COPILOT.every((h) => granted.includes(h))
  m365.append(m365Text, toggle(m365On, async (on) => {
    if (on) await grant(M365_COPILOT)
    else await api.permissions.remove({ origins: M365_COPILOT.map(originFor) }).catch(() => false)
    void render()
  }, 'Watch Microsoft 365 Copilot'))
  c.append(m365)

  // Other well-known AI chats, one click each. The browser asks the person for access to that
  // site; once granted it is listed under "Other AI sites" with a way to remove it.
  const suggested = SUGGESTED_SITES.filter((s) => !s.hosts.every((h) => granted.includes(h)))
  if (suggested.length > 0) {
    const row = el('div', 'cx-line cx-line-stack')
    row.append(el('div', 'cx-line-t', 'More AI chats'), el('div', 'cx-line-s', 'Add one with a click, then reload its tab.'))
    const chips = el('div', 'cx-suggest')
    for (const s of suggested) {
      const b = el('button', 'cx-chip') as HTMLButtonElement
      b.dataset['hosts'] = s.hosts.join(' ')
      b.setAttribute('aria-label', `Add ${s.name}, ${s.hosts.join(', ')}`)
      // The space is not drawn (the chip is a flex box) but keeps the name and the host
    // apart in the visible text, which the accessible name has to contain.
    b.append(el('span', '', `+ ${s.name}`), ' ', el('span', 'cx-suggest-host', s.hosts.join(', ')))
      b.addEventListener('click', async () => {
        if (await grant(s.hosts)) void render()
      })
      chips.append(b)
    }
    row.append(chips)
    c.append(row)
  }

  // Sites the organization asks for that this browser has not granted yet
  const pending = (policy.extraSites ?? []).filter((h) => !granted.includes(h))
  if (pending.length > 0) {
    const ask = el('div', 'cx-line')
    const askText = el('div')
    askText.append(
      el('div', 'cx-line-t', 'Your organization adds sites'),
      el('div', 'cx-line-s', pending.join(', ')),
    )
    const allow = el('button', 'cx-primary', 'Allow') as HTMLButtonElement
    allow.style.marginLeft = 'auto'
    allow.addEventListener('click', async () => {
      await grant(pending)
      void render()
    })
    ask.append(askText, allow)
    c.append(ask)
  }

  // Any other site, by host name
  const others = granted.filter((h) => !M365_COPILOT.includes(h))
  const field = el('div', 'cx-field')
  field.style.marginTop = '14px'
  field.append(el('label', '', 'Other AI sites'))
  for (const h of others) {
    const row = el('div', 'cx-site-row', h)
    const remove = el('button', '', 'Remove') as HTMLButtonElement
    remove.setAttribute('aria-label', `Remove ${h}`)
    remove.addEventListener('click', async () => {
      await api.permissions.remove({ origins: [originFor(h)] }).catch(() => false)
      void render()
    })
    row.append(remove)
    field.append(row)
  }
  const add = el('div', 'cx-add')
  const input = document.createElement('input')
  input.type = 'text'
  input.placeholder = 'chat.example.com'
  input.setAttribute('aria-label', 'Host name of another AI site')
  const addBtn = el('button', '', 'Add site') as HTMLButtonElement
  const status = el('span', 'cx-saved')
  addBtn.addEventListener('click', async () => {
    const host = siteHost(input.value)
    if (!host) {
      status.textContent = 'Not a host name'
      status.classList.add('cx-saved-on')
      setTimeout(() => status.classList.remove('cx-saved-on'), 1600)
      return
    }
    if (await grant([host])) void render()
  })
  add.append(input, addBtn, status)
  field.append(add)
  c.append(field)
  app.append(c)
}

function renderIntegration(app: HTMLElement): void {
  const c = card('Local dashboard', 'optional')

  const row = el('div', 'cx-line')
  const txt = el('div')
  txt.append(
    el('div', 'cx-line-t', 'Mirror catches to the local proxy dashboard'),
    el('div', 'cx-line-s', 'Sends counts only (never the secret) to http://127.0.0.1:8787 by default. Off unless you turn it on.'),
  )
  const statsLocked = policy.localStatsUrl !== undefined
  if (statsLocked) txt.append(lockNote())
  const t = toggle(shown.localStatsEnabled, async (on) => {
    if (!on) {
      await persist({ localStatsEnabled: false })
      return
    }
    const url = settings.localStatsUrl.trim() || DEFAULT_STATS_URL
    if (!isLoopbackUrl(url)) {
      void render() // revert the toggle
      return
    }
    const origin = new URL(url).hostname === 'localhost' ? 'http://localhost/*' : 'http://127.0.0.1/*'
    let granted = true
    try {
      granted = await api.permissions.request({ origins: [origin] })
    } catch {
      granted = true // policy-granted browsers have no prompt
    }
    await persist({ localStatsEnabled: granted })
    if (!granted) void render()
  }, 'Mirror catches to the local proxy dashboard', statsLocked)
  row.append(txt, t)
  c.append(row)

  // Advanced: point at a non-default loopback port. Empty = the default above.
  const field = el('div', 'cx-field')
  field.append(el('label', '', 'Custom endpoint (optional, loopback only)'))
  const input = document.createElement('input')
  input.type = 'text'
  input.placeholder = DEFAULT_STATS_URL
  input.value = shown.localStatsUrl
  input.disabled = statsLocked
  field.append(input)
  const status = el('span', 'cx-saved')
  const save = el('button', '', 'Save endpoint') as HTMLButtonElement
  save.disabled = statsLocked
  save.addEventListener('click', async () => {
    const url = input.value.trim()
    if (url !== '' && !isLoopbackUrl(url)) {
      status.textContent = 'Not a loopback URL'
      status.classList.add('cx-saved-on')
      setTimeout(() => status.classList.remove('cx-saved-on'), 1600)
      return
    }
    await persist({ localStatsUrl: url })
    status.textContent = 'Saved'
    status.classList.add('cx-saved-on')
    setTimeout(() => status.classList.remove('cx-saved-on'), 1600)
  })
  const actions = el('div', 'cx-actions')
  actions.append(save, status)
  c.append(field, actions)
  app.append(c)
}

async function renderActivity(app: HTMLElement): Promise<void> {
  const [log, stats] = await Promise.all([getLog(), getStats()])
  const c = card('Activity', `${stats.caught} caught · ${stats.allowed} allowed · ${stats.leaked} leaked`)

  // how many of each kind were caught, from the log (counts only: the log holds no values)
  const kinds = new Map<string, number>()
  for (const e of log) if (e.action === 'flagged') kinds.set(kindOf(e.type), (kinds.get(kindOf(e.type)) ?? 0) + 1)
  if (kinds.size > 0) {
    const sorted = [...kinds].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    c.append(el('div', 'cx-muted', `By kind: ${sorted.map(([k, n]) => `${k} ${n}`).join(' · ')}`))
  }

  const list = el('div', 'cx-log')
  if (log.length === 0) list.append(el('div', 'cx-muted', 'Nothing logged yet.'))
  for (const e of log.slice(0, 50)) {
    const row = el('div', 'cx-row')
    const left = el('div')
    left.append(el('span', `cx-sev ${e.severity}`), document.createTextNode(`${e.type} · ${e.site}`))
    row.append(left, el('span', 'cx-muted', e.action))
    list.append(row)
  }
  c.append(list)

  const clear = el('button', '', 'Clear log & stats') as HTMLButtonElement
  clear.addEventListener('click', async () => {
    await clearAll()
    void render()
  })
  const actions = el('div', 'cx-actions')
  actions.append(clear)
  c.append(actions)
  app.append(c)
}

async function render(): Promise<void> {
  const app = document.getElementById('app')
  if (!app) return
  try {
    ;[settings, policy] = await Promise.all([getSettings(), getPolicy()])
    shown = applyPolicy(settings, policy)
  } catch {
    showLoadError(app, () => void render())
    return
  }
  app.replaceChildren()

  const brand = el('div', 'cx-brand')
  brand.setAttribute('role', 'heading') // the page's level-one heading, without changing how it looks
  brand.setAttribute('aria-level', '1')
  const mark = el('span', 'cx-mark')
  mark.replaceChildren(markNode())
  brand.append(mark, el('span', '', 'Contextia'))
  app.append(brand)

  renderModes(app)
  renderDetectors(app)
  renderAllowlists(app)
  renderPseudonyms(app)
  await renderSites(app)
  renderIntegration(app)
  try {
    await renderActivity(app)
  } catch {
    // the rest of the page works without the activity card
  }
}

// An administrator's policy can arrive after the page opened (the service worker reads it).
api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[POLICY_KEY]) void render()
})

void render()
