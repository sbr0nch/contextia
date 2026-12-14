import { compileDictionary, type CompiledDictionary, type Config, type Finding } from '@sbr0nch/contextia-engine'
import { findSecrets, redactable, type Extras } from './scan.js'
import { replaceFound } from './replace.js'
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
  appendLog,
  bumpStats,
  logEntryFor,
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

// The person's list, compiled once for as long as it does not change.
let compiled: { from: Settings['dictionary']; dict: CompiledDictionary } | null = null
function extras(): Extras {
  if (settings.dictionary.length === 0) compiled = null
  else if (compiled?.from !== settings.dictionary) compiled = { from: settings.dictionary, dict: compileDictionary(settings.dictionary) }
  return {
    ...(compiled ? { dictionary: compiled.dict } : {}),
    ...(settings.confidential ? { confidential: settings.confidentialTerms.map((term) => ({ term, weight: 55 })) } : {}),
  }
}

function scan(from?: EventTarget | null): void {
  if (settings.mode === 'off') {
    findings = []
    scanTruncated = false
    return
  }
  composer = composerAt(from ?? null) ?? findComposer()
  const text = composer?.getText() ?? ''
  if (!text) scanTruncated = false
  findings = text ? scanText(text) : []
  hud.setState(findings, composer, settings.mode, scanTruncated)
  updateSendButton()
  if (findings.length) {
    logNew(findings)
    // a confidential marking stays on screen: there is nothing in it to redact
    if (settings.mode === 'auto-redact' && findings.some(redactable)) doRedact('redacted')
  }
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
  hud.setState(findings, composer, settings.mode, scanTruncated)
  hud.flashBlocked(findings.length)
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
function recordAllow(f: Finding): void {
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

function entry(f: Finding, action: LogAction): LogEntry {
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
