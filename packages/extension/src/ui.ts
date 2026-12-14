import type { Finding, NameHint } from '@sbr0nch/contextia-engine'
import type { Composer } from './composer.js'
import type { Mode } from './storage.js'
import type { FileDialog } from './file-guard.js'
import { FILE_CAP, formatSize, secretsPhrase, type Choice } from './file-plan.js'
import { mask } from './mask.js'
import { markNode } from './brand.js'
import { alignSpan } from './align.js'
import { redactable } from './redactable.js'
import { PLACEHOLDER } from '@sbr0nch/contextia-engine'

export interface UIHandlers {
  onRedactAll: () => void
  onRedactOne: (finding: Finding) => void
  onAllowOnce: (finding: Finding) => void
  onAllowAll: (findings: Finding[]) => void
  onAllowPattern: (finding: Finding) => void
  /** Put one placeholder's value back into the message (an allow: hidden when allows are off). */
  onPutBack?: (placeholder: string) => void
  /** Replace suggested names: they become names of this tab and are replaced in the message. */
  onAcceptNames?: (hints: NameHint[]) => void
  /** A suggested name is not a name: not suggested again in this tab. */
  onNotAName?: (hint: NameHint) => void
  /** Replace a suggested name now and in every chat: it goes into the person's list. */
  onKeepName?: (hint: NameHint) => void
  /** False when an administrator's policy takes the allow buttons away. */
  canAllow?: () => boolean
}

// Brand palette (contextia.dev, "Dossier"): ink on white paper, acid for "found",
// vermilion only for "blocked" / critical, evergreen for "clean". See DESIGN.md in the
// website repo. System fonts only: the extension loads nothing from the network.
const INK = '#111111'
const INK3 = '#5E5E57'
const PAPER = '#FFFFFF'
const RULE = '#D3D3CC'
const ACID = '#D9F24A'
const VERM = '#C2371A'
const EVER = '#13463A'
const FONT = `ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`
const MONO = `ui-monospace, 'SF Mono', Menlo, Consolas, monospace`
const EASE = 'cubic-bezier(.2,.8,.2,1)'

const STYLE = `
:host { all: initial; }

/* The sheet every floating panel is printed on. Opaque white with an ink border, so it
   reads the same on a light page and on a dark one. */
.glass {
  background: ${PAPER};
  border: 2px solid ${INK};
  border-radius: 2px;
}

.cx-indicator {
  position: fixed; right: 14px; bottom: 14px; z-index: 2147483646;
  display: flex; align-items: center; gap: 6px;
  font: 700 11px/1 ${FONT}; letter-spacing: .01em;
  padding: 6px 9px; cursor: pointer; user-select: none;
  color: ${INK}; transition: background .14s ${EASE}, color .14s ${EASE};
}
.cx-indicator:hover { background: #F7F7F4; }
.cx-indicator.cx-alert { background: ${ACID}; color: ${INK}; }
.cx-indicator.cx-blocked { background: ${VERM}; color: ${PAPER}; }
.cx-indicator:focus-visible { outline: 2px solid ${ACID}; outline-offset: 2px; }
.cx-mark { width: 15px; height: 15px; display: inline-flex; color: ${EVER}; }
.cx-mark svg { width: 100%; height: 100%; display: block; }
.cx-indicator.cx-alert .cx-mark { color: ${INK}; }
.cx-indicator.cx-blocked .cx-mark { color: ${PAPER}; }
.cx-count { font: 700 11px/1 ${MONO}; font-variant-numeric: tabular-nums; }

/* clean-state card shown when the composer has no findings */
.cx-empty { padding: 14px; display: flex; align-items: center; gap: 11px; }
.cx-emark { width: 22px; height: 22px; flex: 0 0 auto; display: inline-flex; color: ${EVER}; }
.cx-emark svg { width: 100%; height: 100%; }
.cx-empty-t { font-weight: 700; color: ${INK}; font-size: 12px; }
.cx-empty-s { font-size: 11px; color: ${INK3}; margin-top: 2px; }

/* open/close for the floating panels: a short fade, no bounce */
.cx-pop, .cx-tip, .cx-banner {
  opacity: 0; pointer-events: none;
  transition: opacity .14s ${EASE}, transform .14s ${EASE};
}
.cx-pop.cx-on, .cx-tip.cx-on, .cx-banner.cx-on { opacity: 1; pointer-events: auto; }

.cx-pop {
  position: fixed; right: 14px; bottom: 52px; z-index: 2147483647;
  width: 320px; max-width: calc(100vw - 24px); max-height: 52vh; overflow: auto; color-scheme: light; scrollbar-color: ${INK3} transparent; color: ${INK};
  font: 12px/1.45 ${FONT};
  transform-origin: bottom right; transform: translateY(6px);
}
.cx-pop.cx-on { transform: none; }
.cx-head { padding: 9px 9px 9px 12px; display:flex; justify-content:space-between; align-items:center; gap:8px; background: ${INK}; color: ${PAPER}; }
.cx-title { font: 700 11px/1.2 ${MONO}; letter-spacing: .06em; text-transform: uppercase; min-width: 0; }
.cx-go, .cx-ghost, .cx-mini { white-space: nowrap; font-family: ${FONT}; }
.cx-go { background: ${ACID}; color: ${INK}; border: 0; border-radius: 0; padding: 6px 10px; font-weight: 700; cursor: pointer; font-size: 11px; transition: background .14s ${EASE}; }
.cx-go:hover { background: ${PAPER}; }
.cx-head .cx-ghost { background: transparent; color: ${PAPER}; border-color: #5E5E57; }
.cx-head .cx-ghost:hover { border-color: ${PAPER}; background: transparent; color: ${PAPER}; }
.cx-row { padding: 11px 12px; }
.cx-row + .cx-row { border-top: 1px solid ${RULE}; }
.cx-row-top { display:flex; align-items:center; gap:8px; justify-content:space-between; }
.cx-row-label { display:flex; align-items:center; gap:7px; min-width:0; }
.cx-name { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight: 700; }
.cx-prev { color:${INK3}; font:11px/1.4 ${MONO}; margin-top:4px; }
.cx-sev { width:7px; height:7px; flex:0 0 auto; box-sizing: border-box; }
.cx-sev.critical { background:${VERM}; } .cx-sev.warning { border: 1.5px solid ${INK3}; }
.cx-row-act { margin-top:8px; display:flex; gap:6px; }
.cx-ghost { background: ${PAPER}; color:${INK}; border:1px solid ${INK}; border-radius:0; padding:4px 9px; font-size:11px; cursor:pointer; transition: background .14s ${EASE}; }
.cx-ghost:hover { background:${ACID}; }
.cx-mini { background:${INK}; color:${PAPER}; border:0; border-radius:0; padding:5px 10px; font-size:11px; font-weight:700; cursor:pointer; transition: background .14s ${EASE}, color .14s ${EASE}; }
.cx-mini:hover { background:${ACID}; color:${INK}; }

/* The message as the AI would get it, and the placeholders in it. */
.cx-preview { margin-top: 8px; padding: 8px; max-height: 160px; overflow: auto; border: 1px solid ${RULE}; white-space: pre-wrap; word-break: break-word; font: 11px/1.45 ${MONO}; color: ${INK}; }
.cx-ph { background: ${ACID}; color: ${INK}; font: 700 11px/1.3 ${MONO}; padding: 0 2px; }
.cx-sub { padding: 7px 12px; border-top: 1px solid ${RULE}; background: #F7F7F4; font: 700 10px/1.2 ${MONO}; letter-spacing: .06em; text-transform: uppercase; color: ${INK3}; }
.cx-hint { padding: 8px 12px; border-top: 1px solid ${RULE}; color: ${INK3}; font-size: 11px; }

/* Names the rules suggest, not replaced yet: a dashed line under them, no fill. */
.cx-hl.cx-maybe { background: transparent; border-bottom: 2px dashed ${INK3}; }
.cx-row .cx-go { border: 1px solid ${INK}; }
.cx-also { color:${INK3}; font-size: 11px; margin-top: 3px; }

/* What was found, marked like a highlighter pen. Translucent, because this layer sits on
   top of the page's own text and must not hide it. Critical gets a vermilion rule under it. */
.cx-overlay { position: fixed; inset: 0; pointer-events: none; z-index: 2147483645; }
.cx-hl { position: fixed; pointer-events: none; border-radius: 0; border-bottom: 2px solid ${VERM}; background: ${ACID}66; transition: background .12s ${EASE}; }
.cx-hl.warning { border-bottom-color: ${INK3}; background: ${ACID}40; }
.cx-hit { position: fixed; pointer-events: auto; cursor: help; background: transparent; }

.cx-tip {
  position: fixed; z-index: 2147483647; max-width: 250px; color:${INK};
  padding: 9px 11px; font: 11px/1.45 ${FONT};
  transform: translateY(2px);
}
.cx-tip.cx-on { transform: none; }
.cx-tip-label { display:flex; align-items:center; gap:7px; font-weight:700; }
.cx-tip-prev { color:${INK3}; font:11px/1.4 ${MONO}; margin:6px 0 6px; }
.cx-tip-why { color:#3D3D39; font-size:11px; line-height:1.45; margin:0 0 9px; }
.cx-tip-act { display:flex; gap:6px; }

.cx-banner {
  position: fixed; left: 50%; bottom: 58px; z-index: 2147483647;
  display:flex; align-items:center; gap:12px; color:${PAPER};
  background: ${VERM}; border:2px solid ${INK}; border-radius:2px;
  padding:8px 8px 8px 13px; font:700 12px/1.3 ${FONT};
  /* left:50% leaves only half the screen for shrink-to-fit; size to the content instead */
  width: max-content; max-width: calc(100vw - 24px);
  transform: translateX(-50%) translateY(6px);
}
.cx-banner.cx-on { transform: translateX(-50%); }

/* A short message about attached files: what was done, or what was not checked. Ink on paper;
   vermilion when a file was kept out. */
.cx-note {
  position: fixed; left: 50%; bottom: 58px; z-index: 2147483647;
  display: flex; align-items: center; gap: 9px; color: ${INK};
  padding: 9px 13px; font: 600 12px/1.4 ${FONT};
  width: max-content; max-width: calc(100vw - 24px); box-sizing: border-box;
  opacity: 0; pointer-events: none;
  transform: translateX(-50%) translateY(6px);
  transition: opacity .14s ${EASE}, transform .14s ${EASE};
}
.cx-note.cx-on { opacity: 1; pointer-events: auto; transform: translateX(-50%); }
.cx-note .cx-mark { flex: 0 0 auto; }
.cx-note.cx-alert-note { background: ${VERM}; color: ${PAPER}; }
.cx-note.cx-alert-note .cx-mark { color: ${PAPER}; }

/* The dialog for files with secrets: modal, over a scrim that keeps clicks off the page. */
.cx-scrim {
  position: fixed; inset: 0; z-index: 2147483647;
  display: flex; align-items: center; justify-content: center; padding: 12px;
  background: rgba(17, 17, 17, .42);
}
.cx-modal {
  width: 440px; max-width: 100%; max-height: calc(100vh - 24px); overflow: auto; box-sizing: border-box;
  color: ${INK}; font: 13px/1.45 ${FONT}; color-scheme: light; scrollbar-color: ${INK3} transparent;
}
.cx-modal-body { padding: 14px 16px 2px; }
.cx-file { margin: 0 0 10px; display: flex; gap: 8px; align-items: baseline; }
.cx-file .cx-sev { position: relative; top: -1px; }
.cx-file-name { font-weight: 700; word-break: break-all; }
.cx-file-note { color: ${INK3}; font-size: 12px; margin: 0 0 10px; }
.cx-modal-act { display: flex; flex-wrap: wrap; gap: 8px; padding: 8px 16px 16px; }
.cx-modal-act button { padding: 8px 12px; font-size: 12px; }
.cx-modal .cx-go { border: 1px solid ${INK}; }
.cx-modal button:focus-visible { outline: 2px solid ${INK}; outline-offset: 2px; }
`

/** A placeholder in the message being written, as the panel lists it. */
export interface Replaced {
  placeholder: string
  /** What it replaced: "Email address". */
  label: string
  /** The value, masked as every value in this panel is. */
  masked: string
}

/** What the panel shows besides the findings. */
export interface Extra {
  /** The message as the AI would get it after "Redact all". */
  preview?: string
  /** Placeholders already in the message, each of which can be put back. */
  replaced?: Replaced[]
  /** Names the rules suggest, not replaced until the person says so. */
  names?: NameHint[]
}

export class Hud {
  private host: HTMLElement
  private root: ShadowRoot
  private overlay!: HTMLElement
  private indicator!: HTMLElement
  private label!: HTMLElement
  private countEl!: HTMLElement
  private popover!: HTMLElement
  private tooltip!: HTMLElement
  private banner!: HTMLElement
  private region!: HTMLElement
  private note!: HTMLElement
  private alertNote!: HTMLElement
  private open = false
  private previewOpen = false
  private lastFindings: Finding[] = []
  private lastExtra: Extra = {}
  private tipTimer: ReturnType<typeof setTimeout> | undefined
  private bannerTimer: ReturnType<typeof setTimeout> | undefined
  private noteTimer: ReturnType<typeof setTimeout> | undefined
  private alertTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private handlers: UIHandlers) {
    this.host = document.createElement('div')
    this.host.id = 'contextia-hud'
    this.root = this.host.attachShadow({ mode: 'open' })
  }

  mount(): void {
    const style = document.createElement('style')
    style.textContent = STYLE
    this.root.appendChild(style)

    this.overlay = el('div', 'cx-overlay')
    this.indicator = el('div', 'cx-indicator glass')
    // A div that opens a panel is invisible to the keyboard and to a screen reader unless it
    // says it is a button and can take focus.
    this.indicator.setAttribute('role', 'button')
    this.indicator.tabIndex = 0
    this.indicator.setAttribute('aria-haspopup', 'dialog')
    this.indicator.setAttribute('aria-expanded', 'false')
    this.indicator.setAttribute('aria-label', 'Contextia: no secrets detected')
    const mark = el('span', 'cx-mark')
    mark.replaceChildren(markNode())
    this.label = el('span', '', 'Contextia')
    this.countEl = el('span', 'cx-count')
    // The space is not drawn (this is a flex box) but keeps the label and the count two
    // words, so the visible text reads "Blocked 2" and matches the accessible name.
    this.indicator.append(mark, this.label, ' ', this.countEl)
    this.indicator.addEventListener('click', () => this.setOpen(!this.open))
    this.indicator.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        e.stopPropagation() // the page's own Enter handling must not see this one
        this.setOpen(!this.open)
      } else if (e.key === 'Escape' && this.open) {
        e.stopPropagation()
        this.setOpen(false)
      }
    })

    this.popover = el('div', 'cx-pop glass')
    this.popover.setAttribute('role', 'dialog')
    this.popover.setAttribute('aria-label', 'Detected secrets')
    this.popover.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        this.setOpen(false)
        this.indicator.focus()
      }
    })
    this.tooltip = el('div', 'cx-tip glass')
    this.tooltip.addEventListener('mouseenter', () => this.cancelTip())
    this.tooltip.addEventListener('mouseleave', () => this.scheduleTipHide())
    this.banner = el('div', 'cx-banner')
    // A blocked send is shown for a few seconds; this is how it reaches someone who cannot see it.
    this.banner.setAttribute('role', 'alert')

    // Notes about attached files. Separate from the banner, which a rescan of the composer hides.
    this.note = el('div', 'cx-note glass')
    this.note.setAttribute('role', 'status')
    this.alertNote = el('div', 'cx-note cx-alert-note glass')
    this.alertNote.setAttribute('role', 'alert')

    // One landmark for everything the extension puts on the page, so it is not loose content
    const region = el('div', 'cx-region')
    region.setAttribute('role', 'region')
    region.setAttribute('aria-label', 'Contextia')
    region.append(this.overlay, this.indicator, this.popover, this.tooltip, this.banner, this.note, this.alertNote)
    this.region = region
    this.root.append(region)
    document.body.appendChild(this.host)
  }

  /** A short note about attached files. An alert (a file kept out) stays longer than a status. */
  notice(text: string, tone: 'info' | 'alert'): void {
    const alert = tone === 'alert'
    const node = this.showNote(alert ? this.alertNote : this.note, text)
    if (alert) {
      if (this.alertTimer) clearTimeout(this.alertTimer)
      this.alertTimer = setTimeout(() => node.classList.remove('cx-on'), 8000)
    } else {
      delete node.dataset['progress']
      if (this.noteTimer) clearTimeout(this.noteTimer)
      this.noteTimer = setTimeout(() => node.classList.remove('cx-on'), 6000)
    }
  }

  /** "Checking report.csv for secrets…" while a slow check runs; null takes it away. */
  progress(text: string | null): void {
    if (text !== null) {
      if (this.noteTimer) clearTimeout(this.noteTimer) // stays until the check ends
      this.showNote(this.note, text).dataset['progress'] = '1'
    } else if (this.note.dataset['progress']) {
      delete this.note.dataset['progress']
      this.note.classList.remove('cx-on')
    }
  }

  private showNote(node: HTMLElement, text: string): HTMLElement {
    const mark = el('span', 'cx-mark')
    mark.replaceChildren(markNode())
    node.replaceChildren(mark, el('span', '', text))
    node.classList.add('cx-on')
    return node
  }

  /**
   * Ask what to do with attached files that hold secrets. Modal: focus moves to the first button
   * and stays in the dialog, Escape means "Don't attach", and focus goes back where it was.
   */
  askFiles(d: FileDialog): Promise<Choice> {
    return new Promise((resolve) => {
      const before = deepActiveElement()
      const n = d.flagged.length
      const scrim = el('div', 'cx-scrim')
      const box = el('div', 'cx-modal glass')
      box.setAttribute('role', 'dialog')
      box.setAttribute('aria-modal', 'true')
      box.setAttribute('aria-labelledby', 'cx-files-title')
      box.setAttribute('aria-describedby', 'cx-files-body')

      const head = el('div', 'cx-head')
      const title = el('span', 'cx-title', n === 1 ? '1 file with secrets' : `${n} files with secrets`)
      title.id = 'cx-files-title'
      head.append(title)

      const body = el('div', 'cx-modal-body')
      body.id = 'cx-files-body'
      for (const f of d.flagged) {
        const line = el('p', 'cx-file')
        const crit = f.findings.some((x) => x.severity === 'critical')
        const text = el('span')
        text.append(el('span', 'cx-file-name', f.name), document.createTextNode(` ${secretsPhrase(f.findings)}`))
        line.append(el('span', `cx-sev ${crit ? 'critical' : 'warning'}`), text)
        body.append(line)
      }
      for (const u of d.unchecked) {
        const line = el('p', 'cx-file')
        const why = u.reason === 'too-large' ? `is larger than ${formatSize(FILE_CAP)} and was not checked` : 'could not be read and was not checked'
        const text = el('span')
        text.append(el('span', 'cx-file-name', u.name), document.createTextNode(` ${why}: ${d.block ? 'it is not attached' : 'it is attached as it is'}.`))
        line.append(el('span', 'cx-sev warning'), text)
        body.append(line)
      }
      if (d.others > 0) {
        body.append(el('p', 'cx-file-note', d.others === 1 ? '1 other file is attached as it is.' : `${d.others} other files are attached as they are.`))
      }
      body.append(el('p', 'cx-file-note', 'A redacted copy is the same file with each secret replaced by a placeholder.'))
      if (d.block) body.append(el('p', 'cx-file-note', 'Block mode attaches a file with secrets only as a redacted copy.'))
      else if (!d.offerOriginal) body.append(el('p', 'cx-file-note', 'Your organization does not let a file with secrets be attached as it is.'))

      const act = el('div', 'cx-modal-act')
      const buttons: HTMLButtonElement[] = []
      const button = (cls: string, label: string, choice: Choice) => {
        const b = el('button', cls, label) as HTMLButtonElement
        b.type = 'button'
        b.dataset['choice'] = choice
        b.addEventListener('click', () => close(choice))
        buttons.push(b)
        act.append(b)
      }
      button('cx-go', n === 1 ? 'Attach a redacted copy' : 'Attach redacted copies', 'redact')
      if (d.offerOriginal) button('cx-ghost', 'Attach anyway', 'original')
      button('cx-ghost', "Don't attach", 'drop')

      box.append(head, body, act)
      scrim.append(box)

      // While the dialog is open its keys are its own: the page's shortcuts must not act on them.
      const onKey = (e: KeyboardEvent) => {
        const inside = e.composedPath().includes(box)
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopImmediatePropagation()
          close('drop')
        } else if (e.key === 'Tab') {
          e.preventDefault()
          e.stopImmediatePropagation()
          const at = buttons.indexOf(this.root.activeElement as HTMLButtonElement)
          const next = at === -1 ? 0 : (at + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length
          buttons[next]!.focus()
        } else if (inside) {
          e.stopImmediatePropagation()
        }
      }
      const close = (choice: Choice) => {
        window.removeEventListener('keydown', onKey, true)
        scrim.remove()
        if (before?.isConnected) before.focus({ preventScroll: true })
        resolve(choice)
      }
      window.addEventListener('keydown', onKey, true)
      this.region.append(scrim)
      buttons[0]!.focus()
    })
  }

  /**
   * `truncated` means the composer was longer than the engine could read, so the
   * tail went unscanned. Showing a quiet zero there is the one thing this must
   * not do: the user reads an empty badge as "nothing found", when the honest
   * answer is that we did not look.
   */
  setState(findings: Finding[], composer: Composer | null, mode: Mode, truncated = false, extra: Extra = {}): void {
    const has = findings.length > 0
    const names = extra.names?.length ?? 0
    const blocked = mode === 'block' && (has || truncated)
    this.indicator.classList.toggle('cx-alert', (has || truncated || names > 0) && !blocked)
    this.indicator.classList.toggle('cx-blocked', blocked)
    this.label.textContent = blocked ? 'Blocked' : truncated && !has ? 'Too long to check' : 'Contextia'
    // the count is what the panel asks about; a suggested name never blocks a send, so Blocked counts secrets only
    const shown = blocked ? findings.length : findings.length + names
    this.countEl.textContent = shown ? String(shown) : truncated ? '?' : ''
    const secrets = `${findings.length} secret${findings.length === 1 ? '' : 's'}`
    const maybe = `${names} possible name${names === 1 ? '' : 's'}`
    // the visible text ("Contextia 4", "Blocked 2") starts the name, as a screen reader user hears it
    this.indicator.setAttribute(
      'aria-label',
      blocked
        ? `Contextia: send blocked, ${secrets} to resolve${names ? `, ${maybe}` : ''}`
        : has && names
          ? `Contextia: ${shown} to check, ${secrets} and ${maybe}`
          : has
            ? `Contextia: ${secrets} detected`
            : truncated
              ? 'Contextia: this message is too long to check'
              : names
                ? `Contextia: ${maybe}, no secrets detected`
                : 'Contextia: no secrets detected',
    )
    this.indicator.title = truncated
      ? 'This message is longer than Contextia can scan. The end of it was not checked for secrets.'
      : ''
    this.lastFindings = findings
    this.lastExtra = extra
    this.renderPopover(findings, extra)
    this.drawHighlights(findings, composer, extra.names ?? [])
    if (!has && !truncated) {
      this.hideTip()
      this.hideBanner()
    }
  }

  flashBlocked(count: number): void {
    this.banner.replaceChildren(el('span', '', `Send blocked: ${count} secret${count > 1 ? 's' : ''} to resolve`))
    const btn = el('button', 'cx-go', 'Redact all') as HTMLButtonElement
    btn.addEventListener('click', () => {
      this.handlers.onRedactAll()
      this.hideBanner()
    })
    this.banner.append(btn)
    this.banner.classList.add('cx-on')
    if (this.bannerTimer) clearTimeout(this.bannerTimer)
    this.bannerTimer = setTimeout(() => this.hideBanner(), 4200)
  }
  private hideBanner(): void {
    this.banner.classList.remove('cx-on')
  }

  private setOpen(open: boolean): void {
    this.open = open
    this.popover.classList.toggle('cx-on', open)
    this.indicator.setAttribute('aria-expanded', String(open))
  }

  private renderPopover(findings: Finding[], extra: Extra = {}): void {
    this.popover.replaceChildren()
    if (findings.length === 0) {
      const wrap = el('div', 'cx-empty')
      const mk = el('span', 'cx-emark')
      mk.replaceChildren(markNode())
      const txt = el('div')
      txt.append(el('div', 'cx-empty-t', 'No secrets detected'), el('div', 'cx-empty-s', 'Contextia is watching this message.'))
      wrap.append(mk, txt)
      this.popover.append(wrap)
      this.renderExtra(extra)
      return
    }
    const head = el('div', 'cx-head')
    head.append(el('span', 'cx-title', `${findings.length} secret${findings.length > 1 ? 's' : ''} detected`))
    const canAllow = this.handlers.canAllow?.() !== false
    const allowAll = el('button', 'cx-ghost', 'Allow all') as HTMLButtonElement
    allowAll.addEventListener('click', () => this.handlers.onAllowAll(findings))
    const go = el('button', 'cx-go', 'Redact all') as HTMLButtonElement
    go.addEventListener('click', () => this.handlers.onRedactAll())
    if (canAllow) head.append(allowAll)
    head.append(go)
    this.popover.append(head)

    for (const f of findings) {
      const row = el('div', 'cx-row')
      const top = el('div', 'cx-row-top')
      const lbl = el('div', 'cx-row-label')
      lbl.append(el('span', `cx-sev ${f.severity}`), el('span', 'cx-name', f.label))
      const redact = el('button', 'cx-mini', 'Redact') as HTMLButtonElement
      redact.addEventListener('click', () => this.handlers.onRedactOne(f))
      top.append(lbl)
      if (redactable(f)) top.append(redact)
      const act = el('div', 'cx-row-act')
      const once = el('button', 'cx-ghost', 'Allow once') as HTMLButtonElement
      once.addEventListener('click', () => this.handlers.onAllowOnce(f))
      const pat = el('button', 'cx-ghost', 'Allow pattern') as HTMLButtonElement
      pat.addEventListener('click', () => this.handlers.onAllowPattern(f))
      act.append(once, pat)
      row.append(top, el('div', 'cx-prev', mask(f.match)))
      if (canAllow) row.append(act)
      this.popover.append(row)
    }
    this.renderExtra(extra)
  }

  /**
   * Below the findings: what the AI would get, the placeholders already in the message (each can be
   * put back), and how to add a name Contextia missed.
   */
  private renderExtra(extra: Extra): void {
    if (extra.preview !== undefined) {
      const box = el('div', 'cx-row')
      const toggle = el('button', 'cx-ghost', this.previewOpen ? 'Hide what the AI gets' : 'Show what the AI gets') as HTMLButtonElement
      toggle.setAttribute('aria-expanded', String(this.previewOpen))
      toggle.addEventListener('click', () => {
        this.previewOpen = !this.previewOpen
        this.renderPopover(this.lastFindings, this.lastExtra)
      })
      box.append(toggle)
      if (this.previewOpen) {
        const pre = el('div', 'cx-preview')
        pre.setAttribute('aria-label', 'The message after Redact all')
        let at = 0
        for (const m of extra.preview.matchAll(PLACEHOLDER)) {
          pre.append(document.createTextNode(extra.preview.slice(at, m.index)), el('mark', 'cx-ph', m[0]))
          at = m.index + m[0].length
        }
        pre.append(document.createTextNode(extra.preview.slice(at)))
        box.append(pre)
      }
      this.popover.append(box)
    }
    this.renderNames(extra.names ?? [])
    const replaced = extra.replaced ?? []
    if (replaced.length > 0) {
      const head = el('div', 'cx-sub', replaced.length === 1 ? '1 placeholder in this message' : `${replaced.length} placeholders in this message`)
      this.popover.append(head)
      const canAllow = this.handlers.canAllow?.() !== false && this.handlers.onPutBack !== undefined
      for (const r of replaced) {
        const row = el('div', 'cx-row')
        const top = el('div', 'cx-row-top')
        const lbl = el('div', 'cx-row-label')
        lbl.append(el('span', 'cx-ph', r.placeholder), el('span', 'cx-name', r.label))
        top.append(lbl)
        if (canAllow) {
          const back = el('button', 'cx-ghost', 'Put back') as HTMLButtonElement
          back.title = 'Send the real value instead of the placeholder'
          back.addEventListener('click', () => this.handlers.onPutBack?.(r.placeholder))
          top.append(back)
        }
        row.append(top, el('div', 'cx-prev', r.masked))
        this.popover.append(row)
      }
    }
    this.popover.append(el('div', 'cx-hint', 'Missed a name? Select it, right-click, then “Contextia: replace with a placeholder”.'))
  }

  /**
   * Names the rules suggest. Shown in full: the person has to read them to say whether they are
   * names, and they are in the message on screen anyway. Nothing is replaced until a button says so.
   */
  private renderNames(names: NameHint[]): void {
    if (names.length === 0) return
    this.popover.append(el('div', 'cx-sub', names.length === 1 ? '1 possible name, not replaced' : `${names.length} possible names, not replaced`))
    for (const h of names) {
      const row = el('div', 'cx-row')
      const top = el('div', 'cx-row-top')
      const lbl = el('div', 'cx-row-label')
      lbl.append(el('span', 'cx-name', h.term))
      const go = el('button', 'cx-mini', 'Replace') as HTMLButtonElement
      go.setAttribute('aria-label', `Replace ${h.term}`)
      go.addEventListener('click', () => this.handlers.onAcceptNames?.([h]))
      top.append(lbl, go)
      const no = el('button', 'cx-ghost', 'Not a name') as HTMLButtonElement
      no.setAttribute('aria-label', `Not a name: ${h.term}`)
      no.addEventListener('click', () => this.handlers.onNotAName?.(h))
      const keep = el('button', 'cx-ghost', 'Add to my list') as HTMLButtonElement
      keep.setAttribute('aria-label', `Add to my list: ${h.term}`)
      keep.title = 'Replaced now and in every chat. Your list is in Contextia’s settings.'
      keep.addEventListener('click', () => this.handlers.onKeepName?.(h))
      const act = el('div', 'cx-row-act')
      act.append(keep, no)
      const kind = h.category === 'COMPANY' ? 'Company' : 'Person'
      row.append(top, el('div', 'cx-also', h.variants.length ? `${kind}, also written ${h.variants.map((v) => `“${v}”`).join(', ')}` : kind), act)
      this.popover.append(row)
    }
    if (names.length > 1) {
      const row = el('div', 'cx-row')
      const all = el('button', 'cx-go', `Replace all ${names.length} names`) as HTMLButtonElement
      all.addEventListener('click', () => this.handlers.onAcceptNames?.(names))
      row.append(all)
      this.popover.append(row)
    }
  }

  private drawHighlights(findings: Finding[], composer: Composer | null, names: NameHint[] = []): void {
    this.overlay.replaceChildren()
    this.scheduleTipHide() // a redraw shouldn't leave a stale tooltip pinned
    if (!composer || composer.isTextarea) return
    for (const h of names) {
      for (const sp of h.spans) {
        const range = rangeForOffsets(composer.el, composer.getText(), sp.start, sp.end)
        if (!range) continue
        for (const rect of range.getClientRects()) {
          const hl = el('div', 'cx-hl cx-maybe')
          place(hl, rect.left, rect.top, rect.width, rect.height)
          this.overlay.appendChild(hl)
        }
      }
    }
    for (const f of findings) {
      const range = rangeForOffsets(composer.el, composer.getText(), f.start, f.end)
      if (!range) continue
      for (const rect of range.getClientRects()) {
        const hl = el('div', `cx-hl ${f.severity}`)
        place(hl, rect.left, rect.top, rect.width, rect.height)
        this.overlay.appendChild(hl)
        const hit = el('div', 'cx-hit')
        place(hit, rect.left, rect.bottom - 6, rect.width, 9)
        hit.addEventListener('mouseenter', () => this.showTip(f, rect))
        hit.addEventListener('mouseleave', () => this.scheduleTipHide())
        this.overlay.appendChild(hit)
      }
    }
  }

  private showTip(f: Finding, rect: DOMRect): void {
    this.cancelTip()
    this.tooltip.replaceChildren()
    const head = el('div', 'cx-tip-label')
    head.append(el('span', `cx-sev ${f.severity}`), el('span', '', `${f.label} · ${f.severity}`))
    const act = el('div', 'cx-tip-act')
    const redact = el('button', 'cx-mini', 'Redact') as HTMLButtonElement
    redact.addEventListener('click', () => {
      this.handlers.onRedactOne(f)
      this.hideTip()
    })
    const allow = el('button', 'cx-ghost', 'Allow once') as HTMLButtonElement
    allow.addEventListener('click', () => {
      this.handlers.onAllowOnce(f)
      this.hideTip()
    })
    if (redactable(f)) act.append(redact)
    if (this.handlers.canAllow?.() !== false) act.append(allow)
    this.tooltip.append(head, el('div', 'cx-tip-prev', mask(f.match)), el('div', 'cx-tip-why', f.rationale), act)

    const top = Math.max(8, rect.top - 92)
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - 262)
    this.tooltip.style.top = `${top}px`
    this.tooltip.style.left = `${left}px`
    this.tooltip.classList.add('cx-on')
  }
  private scheduleTipHide(): void {
    this.cancelTip()
    this.tipTimer = setTimeout(() => this.hideTip(), 220)
  }
  private cancelTip(): void {
    if (this.tipTimer) clearTimeout(this.tipTimer)
  }
  private hideTip(): void {
    this.cancelTip()
    this.tooltip.classList.remove('cx-on')
  }

  destroy(): void {
    this.host.remove()
  }
}

/** The focused element, looking inside open shadow roots, which document.activeElement does not. */
function deepActiveElement(): HTMLElement | null {
  let a = document.activeElement as HTMLElement | null
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement as HTMLElement
  return a
}

function el(tag: string, className = '', text = ''): HTMLElement {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function place(node: HTMLElement, left: number, top: number, width: number, height: number): void {
  node.style.left = `${left}px`
  node.style.top = `${top}px`
  node.style.width = `${width}px`
  node.style.height = `${height}px`
}

// Map [start,end) offsets into the scanned text (the composer's getText) onto a DOM Range
// over the editor's text nodes. The two texts differ at line breaks: see alignSpan.
function rangeForOffsets(el: HTMLElement, scanned: string, from: number, to: number): Range | null {
  const span = alignSpan(scanned, el.textContent ?? '', from, to)
  if (!span) return null
  const [start, end] = span
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let pos = 0
  let startNode: Node | undefined
  let startOff = 0
  let node = walker.nextNode()
  while (node) {
    const len = node.textContent?.length ?? 0
    if (!startNode && start <= pos + len) {
      startNode = node
      startOff = start - pos
    }
    if (startNode && end <= pos + len) {
      const range = document.createRange()
      range.setStart(startNode, startOff)
      range.setEnd(node, end - pos)
      return range
    }
    pos += len
    node = walker.nextNode()
  }
  return null
}
