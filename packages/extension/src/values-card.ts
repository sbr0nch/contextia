import { markNode } from './brand.js'

// The card that shows what a placeholder stands for, when the pointer is on it.
//
// It lives in a closed shadow root: the page's scripts cannot reach into it, and this content
// script runs in its own world, so a page that changed attachShadow does not see it either. The
// rest of Contextia's panels show masked values only and stay in an open root.

const INK = '#111111'
const INK3 = '#5E5E57'
const PAPER = '#FFFFFF'
const ACID = '#D9F24A'
const FONT = `ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif`
const MONO = `ui-monospace, 'SF Mono', Menlo, Consolas, monospace`

const STYLE = `
:host { all: initial; }
.card {
  position: fixed; z-index: 2147483647; max-width: 300px; box-sizing: border-box;
  background: ${PAPER}; color: ${INK}; border: 2px solid ${INK}; border-radius: 2px;
  padding: 8px 10px; font: 12px/1.4 ${FONT}; color-scheme: light;
  display: none;
}
.card.on { display: block; }
.top { display: flex; align-items: center; gap: 6px; color: ${INK3}; font: 11px/1.3 ${MONO}; }
.mark { width: 13px; height: 13px; display: inline-flex; color: ${INK}; }
.mark svg { width: 100%; height: 100%; }
.value { margin: 5px 0 7px; font-weight: 700; word-break: break-word; white-space: pre-wrap; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.note { color: ${INK3}; font-size: 11px; }
button { font: 700 11px/1 ${FONT}; background: ${INK}; color: ${PAPER}; border: 0; border-radius: 0; padding: 5px 9px; cursor: pointer; }
button:hover, button:focus-visible { background: ${ACID}; color: ${INK}; outline: none; }
`

export interface CardContent {
  placeholder: string
  /** What it replaced: "Email address". */
  label: string
  /** The value as the card shows it: in full, or masked for a key. */
  shown: string
  /** The value the Copy button copies: always the real one. */
  value: string
}

export class ValuesCard {
  private readonly host: HTMLElement
  private readonly card: HTMLElement
  private readonly top: HTMLElement
  private readonly valueEl: HTMLElement
  private readonly copyBtn: HTMLButtonElement
  private current: CardContent | null = null
  private hideTimer: ReturnType<typeof setTimeout> | undefined
  private hovered = false

  constructor() {
    this.host = document.createElement('div')
    this.host.id = 'contextia-values'
    const root = this.host.attachShadow({ mode: 'closed' })
    const style = document.createElement('style')
    style.textContent = STYLE
    this.card = document.createElement('div')
    this.card.className = 'card'
    this.card.setAttribute('role', 'tooltip')
    this.top = document.createElement('div')
    this.top.className = 'top'
    this.valueEl = document.createElement('div')
    this.valueEl.className = 'value'
    const row = document.createElement('div')
    row.className = 'row'
    const note = document.createElement('span')
    note.className = 'note'
    note.textContent = 'Only on this computer'
    this.copyBtn = document.createElement('button')
    this.copyBtn.type = 'button'
    this.copyBtn.textContent = 'Copy'
    this.copyBtn.addEventListener('click', () => void this.copy())
    row.append(note, this.copyBtn)
    this.card.append(this.top, this.valueEl, row)
    this.card.addEventListener('mouseenter', () => {
      this.hovered = true
      this.cancelHide()
    })
    this.card.addEventListener('mouseleave', () => {
      this.hovered = false
      this.scheduleHide()
    })
    root.append(style, this.card)
  }

  /** Show the card under (or, near the bottom of the window, over) the placeholder's box. */
  show(content: CardContent, rect: DOMRect): void {
    if (!this.host.isConnected) document.documentElement.appendChild(this.host)
    this.cancelHide()
    if (this.current?.placeholder !== content.placeholder) {
      this.current = content
      const mark = document.createElement('span')
      mark.className = 'mark'
      mark.replaceChildren(markNode())
      this.top.replaceChildren(mark, document.createTextNode(`${content.placeholder} · ${content.label}`))
      this.valueEl.textContent = content.shown
      this.copyBtn.textContent = 'Copy'
    }
    this.card.classList.add('on')
    const h = this.card.offsetHeight || 80
    const below = rect.bottom + 6
    const top = below + h > window.innerHeight - 8 ? Math.max(8, rect.top - h - 6) : below
    const left = Math.min(Math.max(8, rect.left), window.innerWidth - 308)
    this.card.style.top = `${top}px`
    this.card.style.left = `${Math.max(8, left)}px`
  }

  /** Hide shortly after the pointer left the placeholder, unless it moved onto the card. */
  scheduleHide(): void {
    if (this.hovered || !this.current) return
    this.cancelHide()
    this.hideTimer = setTimeout(() => this.hide(), 250)
  }

  hide(): void {
    this.cancelHide()
    this.current = null
    this.hovered = false
    this.card.classList.remove('on')
  }

  private cancelHide(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer)
  }

  private async copy(): Promise<void> {
    if (!this.current) return
    try {
      await navigator.clipboard.writeText(this.current.value)
      this.copyBtn.textContent = 'Copied'
    } catch {
      this.copyBtn.textContent = 'Not copied'
    }
  }
}
