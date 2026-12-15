// Text files attached to a chat are checked before the site gets them.
//
// Three ways a file reaches a page: picked in an <input type="file"> (input and change events),
// dropped (drop), or pasted (paste with files on the clipboard). Each is caught by a capture
// listener on the window, which runs before the site's own handlers. When a batch holds a file
// that may be text, the event is held (preventDefault and stopImmediatePropagation), the files
// are read and scanned, and an equivalent event carrying the outcome is dispatched where the
// original was going. Word, Excel, PowerPoint and OpenDocument files are read as the text in
// their XML (office.ts). When every file is plainly binary (images, PDFs, archives) nothing is
// held: the site gets the browser's own event, at once.

import { pseudonymSpans, redact, type Finding } from '@sbr0nch/contextia-engine'
import type { Mode } from './storage.js'
import { classifyFile, decodeText, encodeText, isTextFile, sniff, SNIFF_BYTES, type Encoding } from './file-kind.js'
import { OfficeError, readOffice, writeOffice, type OfficeDoc, type Replacement } from './office.js'
import {
  ApprovedFiles,
  FILE_CAP,
  OFFICE_CAP,
  actionsFor,
  copyFailedNotice,
  heldPasteNotice,
  notAttachedNotice,
  notHandedOverNotice,
  planFor,
  redactedNotice,
  scanInSlices,
  uncheckedNotice,
  type Approval,
  type Choice,
  type Verdict,
} from './file-plan.js'

/** What the dialog shows for one attach. */
export interface FileDialog {
  /** Files with secrets, each with what was found in it. */
  flagged: { name: string; findings: Finding[] }[]
  /** Files that could not be checked (too large or unreadable): attached as they are, or in Block left out. */
  unchecked: { name: string; reason: 'too-large' | 'unreadable' }[]
  /** How many other files of the attach (nothing found, or not text) go through as they are. */
  others: number
  /** "Attach anyway" is offered. */
  offerOriginal: boolean
  /** Block mode: unchecked files are left out, and the original is never attached. */
  block: boolean
}

export interface FileGuardDeps {
  mode(): Mode
  /** False when the policy takes allowing away. */
  canAllow(): boolean
  /** Find secrets in a piece of text, with the settings that apply now. */
  scan(text: string): Finding[]
  ask(dialog: FileDialog): Promise<Choice>
  notice(text: string, tone: 'info' | 'alert'): void
  /** Say that a slow check is running; null when it is over. */
  progress(text: string | null): void
  /** True for an event from Contextia's own panels. */
  ownUi(e: Event): boolean
  found(findings: Finding[]): void
  redacted(findings: Finding[]): void
  blocked(findings: Finding[]): void
  sentAnyway(findings: Finding[]): void
  /** How found values are replaced in a redacted copy; ⟨redacted:type⟩ when not given. */
  replace?(text: string, findings: readonly Finding[]): string
  /** The same, as the spans replaced and what each became: for an Office file, whose text is spread over its XML. */
  replacements?(text: string, findings: readonly Finding[]): Replacement[]
}

/** ⟨redacted:type⟩ for each value, where `redact` would put it. */
export function redactedSpans(_text: string, findings: readonly Finding[]): Replacement[] {
  return pseudonymSpans(findings).map((s) => ({ start: s.start, end: s.end, text: `⟨redacted:${s.finding.type}⟩` }))
}

interface Inspected {
  verdict: Verdict
  text?: string
  encoding?: Encoding
  office?: OfficeDoc
  approval?: Approval
}

const pause = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

/**
 * The bytes of a blob, in an array of our own. In a Firefox content script the buffer a page's
 * File hands back belongs to the page, and an array over it cannot be cut (subarray and slice
 * are refused), so the bytes are copied into an array made here.
 */
async function bytesOf(blob: Blob): Promise<Uint8Array> {
  const theirs = new Uint8Array(await blob.arrayBuffer())
  const ours = new Uint8Array(theirs.length)
  ours.set(theirs)
  return ours
}

/** Read and scan one file. Never throws: a file that cannot be read is reported as unchecked. */
export async function inspect(file: File, scan: (text: string) => Finding[]): Promise<Inspected> {
  const kind = classifyFile(file.name, file.type)
  if (kind === 'binary') return { verdict: { kind: 'pass' } }
  if (kind === 'office') return inspectOffice(file, scan)
  try {
    if (file.size > FILE_CAP) {
      const head = await bytesOf(file.slice(0, SNIFF_BYTES))
      return isTextFile(kind, sniff(head)) ? { verdict: { kind: 'unchecked', reason: 'too-large' } } : { verdict: { kind: 'pass' } }
    }
    const bytes = await bytesOf(file)
    if (!isTextFile(kind, sniff(bytes.subarray(0, SNIFF_BYTES)))) return { verdict: { kind: 'pass' } }
    const { text, encoding } = decodeText(bytes)
    const findings = await scanInSlices(text, scan, pause)
    return findings.length ? { verdict: { kind: 'flagged', findings }, text, encoding } : { verdict: { kind: 'pass' } }
  } catch {
    return { verdict: { kind: 'unchecked', reason: 'unreadable' } }
  }
}

/** Read and scan a Word, Excel, PowerPoint or OpenDocument file. */
async function inspectOffice(file: File, scan: (text: string) => Finding[]): Promise<Inspected> {
  if (file.size > OFFICE_CAP) return { verdict: { kind: 'unchecked', reason: 'too-large' } }
  try {
    const office = await readOffice(await bytesOf(file))
    const findings = await scanInSlices(office.text, scan, pause)
    return findings.length ? { verdict: { kind: 'flagged', findings }, text: office.text, office } : { verdict: { kind: 'pass' } }
  } catch (e) {
    return { verdict: { kind: 'unchecked', reason: e instanceof OfficeError ? e.reason : 'unreadable' } }
  }
}

/** The Office file with each finding replaced by its placeholder, same name and type. */
export async function redactedOfficeCopy(
  file: File,
  office: OfficeDoc,
  findings: readonly Finding[],
  replacements: (text: string, findings: readonly Finding[]) => Replacement[] = redactedSpans,
): Promise<File> {
  const bytes = await writeOffice(office, replacements(office.text, findings))
  return new File([bytes as BlobPart], file.name, { type: file.type, lastModified: file.lastModified })
}

/** The file with each finding replaced by its placeholder, same name, type and encoding. */
export function redactedCopy(
  file: File,
  text: string,
  encoding: Encoding,
  findings: readonly Finding[],
  replace: (text: string, findings: readonly Finding[]) => string = redact,
): File {
  const bytes = encodeText(replace(text, findings), encoding)
  return new File([bytes as BlobPart], file.name, { type: file.type, lastModified: file.lastModified })
}

function stop(e: Event): void {
  e.preventDefault()
  e.stopImmediatePropagation()
}

/** What a Firefox content script has besides the page's DOM. */
interface FirefoxContentScope {
  wrappedJSObject?: { DataTransfer: typeof DataTransfer }
  cloneInto?: <T>(value: T, into: Window) => T
}

/**
 * Files in a DataTransfer the page can read. In a Firefox content script each item remembers who
 * added it, and the page does not see the files a content script added, so there the transfer
 * and the files in it are made in the page's own realm.
 */
function transfer(files: readonly File[], strings: readonly [string, string][] = []): DataTransfer {
  const page = (window as unknown as FirefoxContentScope).wrappedJSObject
  const { cloneInto } = globalThis as unknown as FirefoxContentScope
  const inPage = page && cloneInto ? { page, cloneInto } : null
  const dt = inPage ? new inPage.page.DataTransfer() : new DataTransfer()
  for (const f of files) dt.items.add(inPage ? inPage.cloneInto(f, window) : f)
  for (const [type, data] of strings) dt.setData(type, data)
  return dt
}

let pasteFiles: boolean | undefined

/** Whether a paste event made here carries files. Firefox keeps only text in one. */
function pasteCarriesFiles(): boolean {
  pasteFiles ??= new ClipboardEvent('paste', { clipboardData: transfer([new File([''], 'probe.txt', { type: 'text/plain' })]) }).clipboardData?.files.length === 1
  return pasteFiles
}

/** The non-file data of a drop or paste (a link, the file's name as text), read while it can be. */
function stringsOf(dt: DataTransfer): [string, string][] {
  return [...dt.types].filter((t) => t !== 'Files').map((t) => [t, dt.getData(t)])
}

/**
 * A file handed back through an input is a new File over the same bytes. Picking the very same
 * file again then counts as a change, so a site that ignored the event the check dispatched gets
 * the browser's own event on the second try. A file from a folder pick keeps its object, which
 * carries the path inside the folder.
 */
function forInput(f: File): File {
  return f.webkitRelativePath ? f : new File([f], f.name, { type: f.type, lastModified: f.lastModified })
}

function checkingText(files: readonly File[]): string {
  return files.length === 1 ? `Checking ${files[0]!.name} for secrets…` : `Checking ${files.length} files for secrets…`
}

export class FileGuard {
  private readonly ours = new WeakSet<Event>()
  private readonly held = new WeakSet<HTMLInputElement>()
  private readonly approved = new ApprovedFiles()
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly deps: FileGuardDeps) {}

  install(win: Window = window): void {
    win.addEventListener('input', this.onPick, true)
    win.addEventListener('change', this.onPick, true)
    win.addEventListener('drop', this.onDrop, true)
    win.addEventListener('paste', this.onPaste, true)
  }

  /** Forget what was cleared. Called when the settings or the policy change. */
  forget(): void {
    this.approved.clear()
  }

  /**
   * Whether the event must be held, and the files to use if it need not be (cleared a moment
   * ago, some as redacted copies). Synchronous: it decides before the site's handlers run.
   */
  private prepare(files: readonly File[]): { hold: boolean; cleared: File[]; replaced: boolean } {
    const now = Date.now()
    let hold = false
    let replaced = false
    const cleared = files.map((f) => {
      const a = this.approved.get(f, now)
      if (a?.kind === 'replace') {
        replaced = true
        return a.file
      }
      if (!a && classifyFile(f.name, f.type) !== 'binary') hold = true
      return f
    })
    return { hold, cleared, replaced }
  }

  private fire(target: EventTarget, e: Event): void {
    this.ours.add(e)
    target.dispatchEvent(e)
  }

  // input and change on <input type="file">. The input event comes first and reaches the
  // window even from inside a shadow root; change does not leave a shadow root, so for an
  // input in one, the change that follows is caught on that root.
  private onPick = (e: Event): void => {
    if (this.ours.has(e) || this.deps.mode() === 'off') return
    const el = e.composedPath()[0]
    if (!(el instanceof HTMLInputElement) || el.type !== 'file') return
    if (this.held.has(el)) return stop(e) // the change that follows a held input
    const files = [...(el.files ?? [])]
    if (files.length === 0) return
    const { hold, cleared, replaced } = this.prepare(files)
    if (!hold) {
      if (replaced) el.files = transfer(cleared).files // the browser's event goes on, with the copies in place
      return
    }
    stop(e)
    this.held.add(el)
    const root = el.getRootNode()
    if (root instanceof ShadowRoot) root.addEventListener('change', this.onPick, { capture: true, once: true })
    // The originals must not wait in the input: a form submitted meanwhile would send them.
    el.value = ''
    this.run(files, (out) => {
      this.held.delete(el)
      if (out.length === 0) return
      el.files = transfer(out.map(forInput)).files
      this.fire(el, new Event('input', { bubbles: true, composed: true }))
      this.fire(el, new Event('change', { bubbles: true }))
    })
  }

  private onDrop = (e: DragEvent): void => {
    if (this.ours.has(e) || this.deps.mode() === 'off') return
    const dt = e.dataTransfer
    if (!dt || dt.files.length === 0) return
    if (this.deps.ownUi(e)) return e.preventDefault() // a drop on the dialog's backdrop attaches nothing
    const files = [...dt.files]
    const { hold, replaced } = this.prepare(files)
    if (!hold && !replaced) return
    stop(e)
    const target = e.composedPath()[0] ?? e.target ?? document
    const strings = stringsOf(dt)
    const init: DragEventInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: e.clientX,
      clientY: e.clientY,
      screenX: e.screenX,
      screenY: e.screenY,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
      button: e.button,
      buttons: e.buttons,
    }
    this.run(files, (out) => {
      if (out.length === 0) {
        // Nothing to attach: end the drag the way a cancelled one ends, so the site's
        // "drop files here" overlay closes.
        this.fire(target, new DragEvent('dragleave', { ...init, relatedTarget: null, dataTransfer: new DataTransfer() }))
        return
      }
      this.fire(target, new DragEvent('drop', { ...init, dataTransfer: transfer(out, strings) }))
    })
  }

  private onPaste = (e: ClipboardEvent): void => {
    if (this.ours.has(e) || this.deps.mode() === 'off') return
    const cd = e.clipboardData
    if (!cd || cd.files.length === 0) return
    const files = [...cd.files]
    const { hold, replaced } = this.prepare(files)
    if (!hold && !replaced) return
    stop(e)
    const target = e.composedPath()[0] ?? e.target ?? document
    const strings = stringsOf(cd)
    this.run(files, (out) => {
      // With every file left out, the rest of the clipboard (often just the file's name as
      // text) is not pasted either: it was not what the person meant to paste.
      if (out.length === 0) return
      if (!pasteCarriesFiles()) {
        // Firefox: the files cannot go on in a paste made here. The originals cleared now pass
        // as the browser's own paste for a minute; a redacted copy can only be dropped or picked.
        const { text, tone } = heldPasteNotice(out, files)
        this.deps.notice(text, tone)
        return
      }
      const clipboardData = transfer(out, strings)
      this.fire(target, new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true, composed: true }))
    })
  }

  /** Check the files of one attach after the attaches before it, then hand over the outcome. */
  private run(files: File[], deliver: (out: File[]) => void): void {
    this.queue = this.queue
      .then(async () => {
        let out: File[]
        try {
          out = await this.check(files)
        } catch {
          // Not expected (each file's own failure is handled): fail the way the mode would.
          out = this.deps.mode() === 'block' ? files.filter((f) => classifyFile(f.name, f.type) === 'binary') : files
        }
        try {
          deliver(out)
        } catch {
          // The page would not take the files back. Say so, rather than lose them without a word.
          if (out.length) this.deps.notice(notHandedOverNotice(out.map((f) => f.name)), 'alert')
        }
      })
      .catch(() => {}) // one attach that went wrong must not stop the ones after it
  }

  /** The files to attach, in order: originals, redacted copies, and none of the ones left out. */
  async check(files: readonly File[]): Promise<File[]> {
    const now = Date.now()
    const results: Inspected[] = []
    const slow = setTimeout(() => this.deps.progress(checkingText(files)), 400)
    try {
      for (const f of files) {
        const approval = this.approved.get(f, now)
        results.push(approval ? { verdict: { kind: 'pass' }, approval } : await inspect(f, (t) => this.deps.scan(t)))
      }
    } finally {
      clearTimeout(slow)
      this.deps.progress(null)
    }
    const mode = this.deps.mode()
    if (mode === 'off') return [...files] // turned off while the files were read
    const verdicts = results.map((r) => r.verdict)
    const flaggedAt = verdicts.flatMap((v, i) => (v.kind === 'flagged' ? [i] : []))
    const findingsAt = (i: number): Finding[] => {
      const v = verdicts[i]!
      return v.kind === 'flagged' ? v.findings : []
    }
    const uncheckedAt = verdicts.flatMap((v, i) => (v.kind === 'unchecked' ? [{ name: files[i]!.name, reason: v.reason }] : []))
    if (flaggedAt.length) this.deps.found(flaggedAt.flatMap(findingsAt))

    const plan = planFor(verdicts, mode, this.deps.canAllow())
    let choice: Choice = 'original'
    if (plan.ask) {
      choice = await this.deps.ask({
        flagged: flaggedAt.map((i) => ({ name: files[i]!.name, findings: findingsAt(i) })),
        unchecked: uncheckedAt,
        others: verdicts.filter((v) => v.kind === 'pass').length,
        offerOriginal: plan.offerOriginal,
        block: mode === 'block',
      })
    } else if (plan.autoRedact) {
      choice = 'redact'
    }

    const actions = actionsFor(verdicts, mode, choice)
    const decided = Date.now() // a second try passes for a minute from the answer, not from when the dialog opened
    const out: File[] = []
    const redactedFiles: { name: string; count: number }[] = []
    const failed: string[] = []
    for (const [i, f] of files.entries()) {
      const r = results[i]!
      if (r.approval) {
        out.push(r.approval.kind === 'replace' ? r.approval.file : f)
        continue
      }
      const action = actions[i]!
      const found = findingsAt(i)
      if (action === 'keep') {
        out.push(f)
        this.approved.set(f, { kind: 'original' }, decided)
        if (found.length) this.deps.sentAnyway(found)
      } else if (action === 'redact') {
        let copy: File
        try {
          copy = r.office
            ? await redactedOfficeCopy(f, r.office, found, this.deps.replacements)
            : redactedCopy(f, r.text!, r.encoding!, found, this.deps.replace)
        } catch {
          // Never the original in place of a copy that could not be made.
          failed.push(f.name)
          this.deps.blocked(found)
          continue
        }
        out.push(copy)
        this.approved.set(f, { kind: 'replace', file: copy }, decided)
        this.approved.set(copy, { kind: 'original' }, decided)
        this.deps.redacted(found)
        redactedFiles.push({ name: f.name, count: found.length })
      } else if (found.length) {
        this.deps.blocked(found)
      }
    }

    if (failed.length) this.deps.notice(copyFailedNotice(failed), 'alert')
    const notes: string[] = []
    if (plan.autoRedact && redactedFiles.length) notes.push(redactedNotice(redactedFiles))
    if (uncheckedAt.length && !plan.ask) {
      if (plan.dropUnchecked) this.deps.notice(notAttachedNotice(uncheckedAt), 'alert')
      else notes.push(uncheckedNotice(uncheckedAt))
    }
    if (notes.length) this.deps.notice(notes.join(' '), 'info')
    return out
  }
}
