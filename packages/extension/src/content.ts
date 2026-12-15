import {
  compileDictionary,
  hintEntries,
  linkNames,
  nameHints,
  type CompiledDictionary,
  type Config,
  type DictionaryEntry,
  type Finding,
  type NameHint,
} from '@sbr0nch/contextia-engine'
import { findSecrets, redactable, type Extras } from './scan.js'
import {
  forgetPlaceholders,
  hasPlaceholders,
  kindOf,
  placeholdersIn,
  previewFound,
  replaceFound,
  replacementsFor,
  restore,
  tabPlaceholders,
  valueOf,
} from './replace.js'
import { ADD_CATEGORIES, cleanTerm, placeholderAt, restoreHtml, shown, type AddCategory } from './restore.js'
import { ValuesCard } from './values-card.js'
import { mask } from './mask.js'
import { FileGuard } from './file-guard.js'
import { composerAt, composersFor, findComposer, type Composer } from './composer.js'
import { Hud } from './ui.js'
import { api } from './api.js'
import { scoreSendButton, isSendTarget } from './send-button.js'
import { shouldBlockSend, needsAttention } from './gate.js'
import {
  DEFAULT_SETTINGS,
  POLICY_KEY,
  applyPolicy,
  getPolicy,
  getSettings,
  readPolicy,
  toEngineConfig,
  setSettings,
  addToList,
  appendLog,
  bumpStats,
  logEntryFor,
  personalDataOn,
  type LogAction,
  type LogEntry,
  type Policy,
  type Settings,
} from './storage.js'

const SITE = location.hostname
let settings: Settings // what applies: the person's own under the policy
let own: Settings
let policy: Policy = {}
let hud: Hud
let composer: Composer | null = null
let findings: Finding[] = []
let files: FileGuard | null = null
const sessionAllow = new Set<string>() // allow-once values, this tab only
// Names the person marked in this tab (right-click, "replace with a placeholder"). Memory only.
const tabTerms: DictionaryEntry[] = []
let termsVersion = 0
// Names suggested in this tab that the person said are not names (NameHint.key). Memory only.
const notNames = new Set<string>()
let hints: NameHint[] = []
let card: ValuesCard | null = null
const logged = new Set<string>() // de-dupes the "flagged" log/stat per secret

void init()

async function init(): Promise<void> {
  ;[own, policy] = await Promise.all([getSettings(), getPolicy()])
  settings = applyPolicy(own, policy)
  hud = new Hud({
    canAllow: () => policy.userAllowlist !== false,
    onRedactAll: () => doRedact('redacted'),
    onRedactOne: (f) => doRedactOne(f),
    onAllowOnce: (f) => {
      sessionAllow.add(f.match)
      recordAllow(f)
      scan()
    },
    onAllowAll: (fs) => {
      for (const f of fs) {
        sessionAllow.add(f.match)
        recordAllow(f)
      }
      scan()
    },
    onAllowPattern: (f) => void allowPattern(f),
    onPutBack: (p) => putBack(p),
    onAcceptNames: (hs) => acceptNames(hs),
    onNotAName: (h) => {
      notNames.add(h.key)
      scan()
    },
    onKeepName: (h) => keepName(h),
  })
  if (settings.mode !== 'off') {
    hud.mount()
    document.addEventListener('input', onInput, true)
    document.addEventListener(
      'paste',
      (e) => {
        const from = e.composedPath?.()[0] ?? e.target
        setTimeout(() => scan(from), 0)
      },
      true,
    )
    document.addEventListener('keydown', onKeydown, true)
    document.addEventListener('click', onSendClick, true)
    document.addEventListener('submit', onSubmit, true)
    // the values back, on this computer only (restore.ts)
    card = new ValuesCard()
    document.addEventListener('mousemove', onPointer, { capture: true, passive: true })
    document.addEventListener('copy', onCopy, true)
    api.runtime.onMessage.addListener(onMessage)
    window.addEventListener('scroll', () => hud.setState(findings, composer, settings.mode, scanTruncated), true)
    files = new FileGuard({
      mode: () => settings.mode,
      canAllow: () => policy.userAllowlist !== false,
      // files are checked for values; a confidential marking is looked for in the message
      scan: (text) => {
        const { dictionary } = extras()
        return findSecrets(text, effectiveConfig(), settings.redactlist, sessionAllow, dictionary ? { dictionary } : {}).findings
      },
      replace: (text, fs) => replaceFound(text, fs, settings.pseudonyms),
      replacements: (text, fs) => replacementsFor(text, fs, settings.pseudonyms),
      ask: (d) => hud.askFiles(d),
      notice: (text, tone) => hud.notice(text, tone),
      progress: (text) => hud.progress(text),
      ownUi: fromHud,
      found: logNew,
      redacted: (fs) => {
        void bumpStats({ redacted: fs.length })
        void appendLog(fs.map((f) => entry(f, 'redacted')))
        for (const f of fs) report(f, 'redact')
      },
      blocked: (fs) => {
        void appendLog(fs.map((f) => entry(f, 'blocked')))
        for (const f of fs) report(f, 'block')
      },
      sentAnyway: markLeaked,
    })
    files.install()
    scan()
  }
  // The person's settings or the administrator's policy changed. Applied at once, so a mode
  // switched to Block holds for the very next key press.
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return
    const s = changes['settings']
    const p = changes[POLICY_KEY]
    if (!s && !p) return
    if (s) own = { ...DEFAULT_SETTINGS, ...(s.newValue as Partial<Settings> | undefined) }
    if (p) policy = readPolicy(p.newValue)
    settings = applyPolicy(own, policy)
    files?.forget() // a file cleared under the old settings is checked again under the new ones
    scan()
  })
}

// The editor being typed in is the one to watch, not the first one on the page
const onInput = debounce((e: Event) => scan(e.composedPath?.()[0] ?? e.target), 150)

function effectiveConfig(): Config {
  const base = toEngineConfig(settings)
  return {
    ...base,
    allowlist: {
      values: [...(base.allowlist?.values ?? []), ...sessionAllow],
      patterns: base.allowlist?.patterns ?? [],
    },
  }
}

// The person's list and the names marked in this tab, compiled once for as long as they do not change.
let compiled: { from: Settings['dictionary']; terms: number; dict: CompiledDictionary } | null = null
function extras(): Extras {
  if (settings.dictionary.length + tabTerms.length === 0) compiled = null
  else if (compiled?.from !== settings.dictionary || compiled.terms !== termsVersion) {
    compiled = { from: settings.dictionary, terms: termsVersion, dict: compileDictionary([...settings.dictionary, ...linkNames(tabTerms)]) }
  }
  return {
    ...(compiled ? { dictionary: compiled.dict } : {}),
    ...(settings.confidential ? { confidential: settings.confidentialTerms.map((term) => ({ term, weight: 55 })) } : {}),
  }
}

function scan(from?: EventTarget | null): void {
  if (settings.mode === 'off') {
    findings = []
    hints = []
    scanTruncated = false
    return
  }
  composer = composerAt(from ?? null) ?? findComposer()
  const text = composer?.getText() ?? ''
  if (!text) scanTruncated = false
  findings = text ? scanText(text) : []
  hints = text ? namesIn(text) : []
  hud.setState(findings, composer, settings.mode, scanTruncated, extraFor(text))
  updateSendButton()
  if (findings.length) {
    logNew(findings)
    // a confidential marking stays on screen: there is nothing in it to redact
    if (settings.mode === 'auto-redact' && findings.some(redactable)) doRedact('redacted')
  }
}

/**
 * Names the rules suggest (the engine's nameHints), when personal data is looked for: not the
 * ones already replaced or found, not the ones the person said are not names, and not a name the
 * person put back (allowed in this tab). Never replaced until the person accepts one.
 */
function namesIn(text: string): NameHint[] {
  if (!personalDataOn(settings.enabledDetectors)) return []
  return nameHints(text, { covered: findings, ignore: notNames })
    .map((h) => ({ ...h, spans: h.spans.filter((sp) => !sessionAllow.has(text.slice(sp.start, sp.end))) }))
    .filter((h) => h.spans.length > 0)
}

/**
 * Replace suggested names the person accepted: they become names of this tab, like a name marked
 * with the right-click menu, and the places they are written are replaced in the message now.
 */
function acceptNames(accepted: readonly NameHint[]): void {
  if (!composer || accepted.length === 0) return
  for (const h of accepted) {
    for (const e of hintEntries(h, ADDED_LABEL[h.category])) {
      if (!tabTerms.some((t) => t.term === e.term && t.category === e.category)) tabTerms.push(e)
    }
  }
  termsVersion++
  replaceAccepted(accepted)
}

/**
 * "Add to my list": the name goes into the person's own list, kept in this browser's storage
 * like a list imported in Options, so it is replaced in every chat from now on. Replaced here now.
 */
function keepName(h: NameHint): void {
  if (!composer) return
  const { list, added, full } = addToList(own.dictionary, hintEntries(h))
  if (full > 0 && added === 0) {
    hud.notice('Your list is full. Remove names in Contextia’s settings, then add this one.', 'info')
    return
  }
  own = { ...own, dictionary: list }
  settings = applyPolicy(own, policy)
  void setSettings(own)
  replaceAccepted([h])
  hud.notice(`“${h.term}” is in your list now and is replaced in every chat. You can remove it in Contextia’s settings.`, 'info')
}

/** Replace the places accepted names are written in the message, now that the list knows them. */
function replaceAccepted(accepted: readonly NameHint[]): void {
  if (!composer) return
  const text = composer.getText()
  const keys = new Set(accepted.map((h) => h.key))
  const names = scanText(text).filter((f) => f.type === 'dictionary' && f.entity !== undefined && keys.has(f.entity))
  if (names.length > 0) {
    composer.setText(replaceFound(text, names, settings.pseudonyms))
    void bumpStats({ redacted: names.length })
    void appendLog(names.map((f) => entry(f, 'redacted')))
    for (const f of names) report(f, 'redact')
  }
  setTimeout(scan, 0)
}

/**
 * What the panel shows besides the findings: the message as the AI would get it after "Redact all"
 * (when there is something to redact and the person decides), and the placeholders already in it.
 */
function extraFor(text: string): { preview?: string; replaced: Array<{ placeholder: string; label: string; masked: string }>; names: NameHint[] } {
  const values = findings.filter(redactable)
  const seen = new Set<string>()
  const replaced = []
  for (const { placeholder } of placeholdersIn(text)) {
    if (seen.has(placeholder)) continue
    seen.add(placeholder)
    replaced.push({ placeholder, label: kindOf(placeholder)?.label ?? 'Value', masked: mask(valueOf(placeholder)!) })
  }
  if (values.length === 0 || settings.mode === 'auto-redact') return { replaced, names: hints }
  return { preview: withSignature(previewFound(text, values, settings.pseudonyms), values.length), replaced, names: hints }
}

// True when the last scan hit the engine's input cap, so part of the composer
// was never read. In Block mode that counts as unresolved: an unread tail is
// unknown, not clean.
let scanTruncated = false

// Detected secrets plus the user's own "always redact" values (see scan.ts).
function scanText(text: string): Finding[] {
  const scanned = findSecrets(text, effectiveConfig(), settings.redactlist, sessionAllow, extras())
  scanTruncated = scanned.truncated
  return scanned.findings
}

// In Block mode, dim the site's send button so it's clear why nothing happens.
let dimmedButton: HTMLElement | null = null
function updateSendButton(): void {
  const shouldDim = shouldBlockSend({ findings, truncated: scanTruncated }, settings.mode)
  if (!shouldDim) {
    if (dimmedButton) {
      restoreButton(dimmedButton)
      dimmedButton = null
    }
    return
  }
  const btn = findSendButton()
  if (!btn) return
  if (dimmedButton && dimmedButton !== btn) restoreButton(dimmedButton)
  btn.style.opacity = '0.45'
  btn.style.cursor = 'not-allowed'
  btn.title = 'Contextia: resolve the flagged secrets before sending'
  dimmedButton = btn
}
function restoreButton(b: HTMLElement): void {
  b.style.opacity = ''
  b.style.cursor = ''
  b.removeAttribute('title')
}

function doRedactOne(f: Finding): void {
  if (!composer || !redactable(f)) return
  composer.setText(replaceFound(composer.getText(), [f], settings.pseudonyms))
  void bumpStats({ redacted: 1 })
  void appendLog([entry(f, 'redacted')])
  report(f, 'redact')
  setTimeout(scan, 0)
}

// A single, functional note: it tells the model the placeholders are deliberate
// redactions (so it won't ask for the values) and carries attribution. One line,
// opt-in, and never duplicated.
const SIGNATURE_MARK = 'redacted locally by Contextia'
function withSignature(text: string, count: number): string {
  if (!settings.signature || text.includes(SIGNATURE_MARK)) return text
  const s = count === 1 ? 'secret' : 'secrets'
  return `[${count} ${s} ${SIGNATURE_MARK}, contextia.dev]\n${text}`
}

function doRedact(action: LogAction): void {
  const values = findings.filter(redactable)
  if (!composer || values.length === 0) return
  const redacted = withSignature(replaceFound(composer.getText(), values, settings.pseudonyms), values.length)
  composer.setText(redacted)
  void bumpStats({ redacted: values.length })
  void appendLog(values.map((f) => entry(f, action)))
  for (const f of values) report(f, 'redact')
  setTimeout(scan, 0)
}

// The findings the handlers decide from come from a scan that runs 150 ms after
// the last input. A send that lands inside that window used to be decided from
// stale findings and went through. Rescan right now, before every decision.
// An Enter pressed on Contextia's own indicator or on its "Redact all" button is not a send.
// It was read as one: in Block mode it was stopped before the button saw it, so a keyboard
// user could not resolve a block.
function fromHud(e: Event): boolean {
  return (e.composedPath?.() ?? []).some((n) => n instanceof Element && n.id === 'contextia-hud')
}

function decide(e: Event): boolean {
  if (fromHud(e)) return false
  if (settings.mode === 'off') return false
  // composedPath()[0] sees through a shadow root, where e.target is the host
  const origin = e.composedPath?.()[0] ?? e.target
  // a form can carry several editors (a system prompt and a message box): judge each one
  for (const c of composersFor(origin)) {
    scan(c.el)
    if (needsAttention({ findings, truncated: scanTruncated }, settings.mode)) return true
  }
  scan(origin)
  return needsAttention({ findings, truncated: scanTruncated }, settings.mode)
}

function onKeydown(e: KeyboardEvent): void {
  if (e.key !== 'Enter' || e.shiftKey) return
  if (!decide(e)) return
  if (settings.mode === 'block') blockSubmit(e)
  else if (settings.mode === 'warn') markLeaked()
}

// Block mode stops a click on the send button; warn mode lets it through but
// records that the flagged secret was sent anyway.
function onSendClick(e: MouseEvent): void {
  if (!isSendTarget(e.target)) return
  if (!decide(e)) return
  if (settings.mode === 'block') blockSubmit(e)
  else if (settings.mode === 'warn') markLeaked()
}

function onSubmit(e: Event): void {
  if (!decide(e)) return
  if (settings.mode === 'block') blockSubmit(e)
  else if (settings.mode === 'warn') markLeaked()
}

// Warn mode: the user submitted despite an active warning, or attached a file with secrets
// anyway. Count it as leaked (once per unique secret) and mirror it to the local dashboard:
// counts only.
const leaked = new Set<string>()
function markLeaked(sent: Finding[] = findings): void {
  const fresh = sent.filter((f) => !leaked.has(f.type + '|' + f.match))
  for (const f of fresh) leaked.add(f.type + '|' + f.match)
  if (fresh.length === 0) return
  void bumpStats({ leaked: fresh.length })
  for (const f of fresh) report(f, 'leaked')
}

// Send-button detection (resilient scoring) lives in ./send-button so it can be
// unit-tested in isolation. Enter-key blocking works regardless of any of this.
function findSendButton(): HTMLElement | null {
  const scope: ParentNode = composer?.el.closest('form') ?? document
  let best: HTMLElement | null = null
  let bestScore = 2 // require a real signal, not just "some button"
  for (const b of scope.querySelectorAll<HTMLElement>('button, [role="button"]')) {
    const s = scoreSendButton(b)
    if (s > bestScore) {
      bestScore = s
      best = b
    }
  }
  return best
}

function blockSubmit(e: Event): void {
  e.preventDefault()
  e.stopImmediatePropagation()
  void appendLog(findings.map((f) => entry(f, 'blocked')))
  for (const f of findings) report(f, 'block')
  hud.setState(findings, composer, settings.mode, scanTruncated, extraFor(composer?.getText() ?? ''))
  hud.flashBlocked(findings.length)
}

/**
 * Put one placeholder's value back into the message: the person decided this one may go. It is an
 * allow like "Allow once", so the value is not flagged or replaced again in this tab, and it is
 * not offered when the policy takes allows away.
 */
function putBack(placeholder: string): void {
  const value = valueOf(placeholder)
  if (!composer || value === undefined || policy.userAllowlist === false) return
  sessionAllow.add(value)
  composer.setText(composer.getText().split(placeholder).join(value))
  const kind = kindOf(placeholder)
  if (kind) recordAllow({ type: kind.type, severity: kind.severity })
  setTimeout(scan, 0)
}

const ADDED_AS: Record<AddCategory, string> = { PERSON: 'a person', COMPANY: 'a company', TERM: 'a name' }
const ADDED_LABEL: Record<AddCategory, string> = { PERSON: 'Person you marked', COMPANY: 'Company you marked', TERM: 'Name you marked' }

/**
 * A name the person selected and asked to have replaced (the context menu, background.ts). It is
 * looked for like a name in their list, in this tab only, until the tab is closed.
 */
function addTerm(text: string, category: AddCategory): void {
  const term = cleanTerm(text)
  if (!term) {
    hud.notice('Select a name of 2 to 80 characters to replace it.', 'info')
    return
  }
  if (!tabTerms.some((t) => t.term === term && t.category === category)) {
    tabTerms.push({ term, category, fuzzy: true, label: ADDED_LABEL[category] })
    termsVersion++
  }
  hud.notice(`“${term}” is now replaced as ${ADDED_AS[category]} in this tab.`, 'info')
  scan()
}

/** Requests from the context menu and from the toolbar popup. The page cannot send these. */
function onMessage(msg: unknown, _sender: unknown, reply: (r: unknown) => void): boolean {
  const m = msg as { type?: string; text?: unknown; category?: unknown } | null
  switch (m?.type) {
    case 'cx-add-term':
      if (typeof m.text === 'string' && ADD_CATEGORIES.includes(m.category as AddCategory)) addTerm(m.text, m.category as AddCategory)
      return false
    case 'cx-tab-values':
      reply({
        items: tabPlaceholders().map((p) => ({ placeholder: p.placeholder, label: p.kind?.label ?? p.category, shown: shown(p.category, p.kind?.type, p.value) })),
        restore: settings.restore,
      })
      return false
    case 'cx-restore':
      reply({ text: typeof m.text === 'string' ? restore(m.text) : '' })
      return false
    case 'cx-forget':
      forgetPlaceholders()
      tabTerms.length = 0
      notNames.clear()
      termsVersion++
      card?.hide()
      scan()
      reply({ ok: true })
      return false
    default:
      return false
  }
}

// Pointing at a placeholder shows its value on a card (values-card.ts). The text under the pointer is
// read, never changed. Nothing happens until this tab has handed out a placeholder.
let pointerFrame = 0
function onPointer(e: MouseEvent): void {
  if (!settings.restore || !hasPlaceholders() || pointerFrame) return
  const { clientX: x, clientY: y } = e
  pointerFrame = requestAnimationFrame(() => {
    pointerFrame = 0
    const hit = placeholderUnder(x, y)
    if (!hit) {
      card?.scheduleHide()
      return
    }
    const kind = kindOf(hit.placeholder)
    const value = valueOf(hit.placeholder)!
    const category = hit.placeholder.slice(1, hit.placeholder.lastIndexOf('_'))
    card?.show({ placeholder: hit.placeholder, label: kind?.label ?? category, shown: shown(category, kind?.type, value), value }, hit.rect)
  })
}

/** The placeholder of this tab under the point, with its box on screen. */
function placeholderUnder(x: number, y: number): { placeholder: string; rect: DOMRect } | null {
  const d = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  let node: Node | null = null
  let offset = 0
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y)
    node = p?.offsetNode ?? null
    offset = p?.offset ?? 0
  } else if (d.caretRangeFromPoint) {
    const r = d.caretRangeFromPoint(x, y)
    node = r?.startContainer ?? null
    offset = r?.startOffset ?? 0
  }
  if (!(node instanceof Text)) return null
  const hit = placeholderAt(node.data, offset, (p) => valueOf(p) !== undefined)
  if (!hit) return null
  // the caret is the nearest one to the point, also when the point is beside the text: check the box
  const range = document.createRange()
  range.setStart(node, hit.start)
  range.setEnd(node, hit.end)
  for (const rect of range.getClientRects()) {
    if (x >= rect.left - 2 && x <= rect.right + 2 && y >= rect.top - 2 && y <= rect.bottom + 2) return { placeholder: hit.placeholder, rect }
  }
  return null
}

/**
 * Text copied from the page (Ctrl+C) gets its values back in the clipboard, as plain text and as
 * formatted text. The page keeps the placeholders. An editor that writes the clipboard itself (the
 * composer) is left to do so.
 */
function onCopy(e: ClipboardEvent): void {
  if (!settings.restore || !hasPlaceholders() || !e.clipboardData) return
  let text = ''
  let html = ''
  // text selected in a text box is not in the page's selection; focus can stay in the box when
  // the selection is elsewhere, so the box counts only when something in it is selected
  const active = document.activeElement
  const inBox = active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement
  if (inBox && (active.selectionEnd ?? 0) > (active.selectionStart ?? 0)) {
    text = active.value.slice(active.selectionStart ?? 0, active.selectionEnd ?? 0)
  } else {
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed) return
    text = sel.toString()
    const copy = document.createDocumentFragment()
    for (let i = 0; i < sel.rangeCount; i++) copy.append(sel.getRangeAt(i).cloneContents())
    html = new XMLSerializer().serializeToString(copy)
  }
  const n = placeholdersIn(text).length
  if (n === 0) return
  e.clipboardData.setData('text/plain', restore(text))
  if (html) e.clipboardData.setData('text/html', restoreHtml(html, valueOf))
  e.preventDefault()
  hud.notice(n === 1 ? 'Copied with the real value.' : `Copied with the real values (${n}).`, 'info')
}

async function allowPattern(f: Finding): Promise<void> {
  if (policy.userAllowlist === false) return
  const escaped = f.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  if (!own.allowlist.patterns.includes(escaped)) {
    // saved into the person's own settings, never with what the policy added
    own = { ...own, allowlist: { ...own.allowlist, patterns: [...own.allowlist.patterns, escaped] } }
    settings = applyPolicy(own, policy)
    await setSettings(own)
  }
  recordAllow(f)
  scan()
}

// An allow is a user decision, not a catch, so track it separately and the stats
// reflect "you chose to let this through" without inflating the caught count.
function recordAllow(f: Pick<Finding, 'type' | 'severity'>): void {
  void bumpStats({ allowed: 1 })
  void appendLog([entry(f, 'allowed')])
}

function logNew(fs: Finding[]): void {
  const fresh = fs.filter((f) => !logged.has(f.type + '|' + f.match))
  for (const f of fresh) logged.add(f.type + '|' + f.match)
  if (fresh.length) {
    void bumpStats({ caught: fresh.length })
    void appendLog(fresh.map((f) => entry(f, 'flagged')))
    for (const f of fresh) report(f, 'warn')
  }
}

function entry(f: Pick<Finding, 'type' | 'severity'>, action: LogAction): LogEntry {
  return logEntryFor(f, SITE, action, Date.now())
}

// Mirror a catch to the background reporter as a secret-free count. The reporter
// only forwards it if the user configured a local endpoint; otherwise it's a
// no-op. The matched value is never included.
function report(f: Finding, action: 'warn' | 'redact' | 'block' | 'leaked'): void {
  try {
    const p = api.runtime.sendMessage({
      type: 'cx-event',
      event: { ts: new Date().toISOString(), site: SITE, detector: f.type, action, count: 1 },
    }) as unknown as Promise<unknown> | undefined
    if (p && typeof p.then === 'function') p.catch(() => {})
  } catch {
    // background may be unavailable; reporting is best-effort, never blocking
  }
}

function debounce<T extends (...a: never[]) => void>(fn: T, ms: number): T {
  let t: ReturnType<typeof setTimeout> | undefined
  return ((...args: never[]) => {
    if (t) clearTimeout(t)
    t = setTimeout(() => fn(...args), ms)
  }) as T
}
