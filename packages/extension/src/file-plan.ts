// What happens to the files of one attach: which are checked, what each mode does with a file
// that holds secrets, what the dialog says, and which decisions are remembered for a moment.
// Pure: the page events and the dialog are in file-guard.ts and ui.ts.

import type { Finding } from '@sbr0nch/contextia-engine'
import type { Mode } from './storage.js'
import { isOfficeFile } from './file-kind.js'

/**
 * Text files larger than this are not read. At the engine's speed (about 60 ms per million
 * characters on a laptop, measured) a file this size is checked in well under two seconds, in
 * slices the page stays responsive between; chat sites take text files far larger, and a
 * 10 MB log or export is already more than a person reads before attaching it. What a larger
 * file gets depends on the mode: see planFor.
 */
export const FILE_CAP = 10 * 1024 * 1024

/**
 * Word, Excel, PowerPoint and OpenDocument files larger than this are not read. Most of such a
 * file is pictures; only its text parts are unpacked and checked (office.ts).
 */
export const OFFICE_CAP = 50 * 1024 * 1024

/**
 * The engine reads at most a million characters per call, and one call blocks the page while
 * it runs. Long text is scanned in slices of WINDOW characters: each slice owns the matches
 * that start in its middle and sees HALF characters of context on each side of them, so every
 * match up to HALF characters long is found whole, by exactly one slice (the same scheme as
 * the CLI's detectAll, with smaller slices so that no single one holds the page for long).
 * The longest secrets a file holds are private key blocks, a few thousand characters.
 */
export const WINDOW = 262_144
export const HALF = 32_768

/** One slice of a long text: scan [off, off + size), keep matches that start in [lo, hi). */
export interface Slice {
  off: number
  lo: number
  hi: number
}

/** The slices that cover a text of `length` characters. */
export function slices(length: number, size = WINDOW, half = HALF): Slice[] {
  if (size <= 2 * half) throw new RangeError('a slice must be longer than its context on both sides')
  const out: Slice[] = []
  for (let off = 0; ; off += size - 2 * half) {
    const last = off + size >= length
    out.push({ off, lo: off === 0 ? 0 : off + half, hi: last ? Infinity : off + size - half })
    if (last) return out
  }
}

/**
 * Scan text of any length in slices, waiting on `pause` between them so the page can paint and
 * take input. `scan` sees one slice of text and returns findings with offsets into it.
 */
export async function scanInSlices(
  text: string,
  scan: (slice: string) => Finding[],
  pause: () => Promise<void>,
  size = WINDOW,
  half = HALF,
): Promise<Finding[]> {
  const out: Finding[] = []
  const all = slices(text.length, size, half)
  for (const [i, s] of all.entries()) {
    if (i > 0) await pause()
    for (const f of scan(text.slice(s.off, s.off + size))) {
      const start = f.start + s.off
      if (start < s.lo || start >= s.hi) continue
      const end = f.end + s.off
      out.push({ ...f, id: `${f.type}:${start}:${end}`, start, end })
    }
  }
  return out.sort((a, b) => a.start - b.start || b.end - a.end || a.type.localeCompare(b.type))
}

/** What the check found in one file. */
export type Verdict =
  | { kind: 'pass' } // not text, or text with nothing found
  | { kind: 'flagged'; findings: Finding[] }
  | { kind: 'unchecked'; reason: 'too-large' | 'unreadable' }

/** What the person chose in the dialog, or what the mode chose for them. */
export type Choice = 'redact' | 'original' | 'drop'

/** What becomes of one file. */
export type Action = 'keep' | 'redact' | 'drop'

/** How an attach is handled, decided once its files are checked. */
export interface Plan {
  /** Show the dialog. */
  ask: boolean
  /** The dialog offers "Attach anyway". */
  offerOriginal: boolean
  /** Attach redacted copies without asking, and say so. */
  autoRedact: boolean
  /** Files that could not be checked are left out (Block), not attached with a note. */
  dropUnchecked: boolean
}

/**
 * The plan for an attach in a mode. Off does nothing (the check never runs). Warn asks, and
 * offers the original unless the policy takes allowing away. Auto-redact attaches redacted
 * copies. Block asks, never offers the original, and leaves out a file it could not read: text
 * the engine never looked at is unknown, not clean, as for a message too long to scan
 * (gate.ts).
 */
export function planFor(verdicts: readonly Verdict[], mode: Mode, canAllow: boolean): Plan {
  const flagged = verdicts.some((v) => v.kind === 'flagged')
  return {
    ask: flagged && (mode === 'warn' || mode === 'block'),
    offerOriginal: mode === 'warn' && canAllow,
    autoRedact: flagged && mode === 'auto-redact',
    dropUnchecked: mode === 'block',
  }
}

/**
 * What becomes of each file, in order. A file with nothing found is kept whatever the choice.
 * A flagged file follows the choice, except that Block never keeps the original. A file that
 * could not be checked is kept, except in Block.
 */
export function actionsFor(verdicts: readonly Verdict[], mode: Mode, choice: Choice): Action[] {
  if (mode === 'off') return verdicts.map(() => 'keep')
  return verdicts.map((v): Action => {
    if (v.kind === 'pass') return 'keep'
    if (v.kind === 'unchecked') return mode === 'block' ? 'drop' : 'keep'
    if (choice === 'redact') return 'redact'
    return choice === 'original' && mode !== 'block' ? 'keep' : 'drop'
  })
}

/** The labels of the detectors that matched, once each, in the order first found. */
export function secretTypes(findings: readonly Finding[]): string[] {
  return [...new Set(findings.map((f) => f.label))]
}

const MAX_TYPES = 4

/** "contains 2 secrets: AWS access key ID, GitHub token". Never a value. */
export function secretsPhrase(findings: readonly Finding[]): string {
  const n = findings.length
  const types = secretTypes(findings)
  const shown = types.slice(0, MAX_TYPES).join(', ')
  const more = types.length > MAX_TYPES ? ` and ${types.length - MAX_TYPES} more` : ''
  return `contains ${n} secret${n === 1 ? '' : 's'}: ${shown}${more}`
}

/** "<name> contains N secrets: <types>", the line the dialog shows for a file. */
export function fileSummary(name: string, findings: readonly Finding[]): string {
  return `${name} ${secretsPhrase(findings)}`
}

/** A size the way people read it: "512 KB", "12.4 MB". */
export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  const mb = bytes / (1024 * 1024)
  return `${mb >= 100 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`
}

/** The short notice after an auto-redacted attach. */
export function redactedNotice(files: readonly { name: string; count: number }[]): string {
  const total = files.reduce((s, f) => s + f.count, 0)
  const secrets = `${total} secret${total === 1 ? '' : 's'} replaced`
  if (files.length === 1) return `Attached a redacted copy of ${files[0]!.name}: ${secrets}.`
  return `Attached redacted copies of ${files.length} files: ${secrets}.`
}

/** The quiet note for files attached without being checked (Warn and Auto-redact). */
export function uncheckedNotice(files: readonly { name: string; reason: 'too-large' | 'unreadable' }[]): string {
  const names = files.map((f) => f.name).join(', ')
  const one = files.length === 1
  if (files.every((f) => f.reason === 'too-large')) {
    return `${names} ${one ? 'was' : 'were'} not checked for secrets: ${tooLarge(files)}.`
  }
  return `${names} ${one ? 'was' : 'were'} not checked for secrets: the browser could not read ${one ? 'it' : 'them'}.`
}

/** The alert for files Block mode left out because it could not check them. */
export function notAttachedNotice(files: readonly { name: string; reason: 'too-large' | 'unreadable' }[]): string {
  const names = files.map((f) => f.name).join(', ')
  const one = files.length === 1
  if (files.every((f) => f.reason === 'too-large')) {
    if (files.some((f) => isOfficeFile(f.name, ''))) return `Not attached: ${names} ${one ? 'is' : 'are'} too large to check.`
    return `Not attached: ${names} ${one ? 'is' : 'are'} larger than ${formatSize(FILE_CAP)}, too large to check.`
  }
  return `Not attached: ${names} could not be read, so ${one ? 'it was' : 'they were'} not checked.`
}

/**
 * Why files were too large to check. A text file is over FILE_CAP; an Office file is over
 * OFFICE_CAP, or holds more text than is unpacked from one file, so no one size is said for it.
 */
export function tooLarge(files: readonly { name: string }[]): string {
  return files.some((f) => isOfficeFile(f.name, '')) ? 'too large' : `larger than ${formatSize(FILE_CAP)}`
}

/** A redacted copy of these files could not be made, so they were left out. */
export function copyFailedNotice(names: readonly string[]): string {
  return `Not attached: a redacted copy of ${names.join(', ')} could not be made in this browser.`
}

/** The files were checked, but the page would not take them back. */
export function notHandedOverNotice(names: readonly string[]): string {
  return `Not attached: ${names.join(', ')} could not be handed to the page. Attach ${names.length === 1 ? 'it' : 'them'} again.`
}

/**
 * Firefox keeps files out of a paste event made by a script, so a held paste cannot go on. What
 * to tell the person: paste again (the files just cleared then pass as the browser's own paste),
 * or, for a redacted copy, which can only replace the file in a drop or a pick, to do that.
 */
export function heldPasteNotice(out: readonly File[], held: readonly File[]): { text: string; tone: 'info' | 'alert' } {
  const copies = out.filter((f) => !held.includes(f)).map((f) => f.name)
  if (copies.length) {
    const one = copies.length === 1
    return {
      text: `Not attached: Firefox cannot paste a redacted copy of ${copies.join(', ')}. Drop ${one ? 'the file' : 'the files'} on the page or use its attach button, and the copy goes in ${one ? 'its' : 'their'} place.`,
      tone: 'alert',
    }
  }
  const names = out.map((f) => f.name)
  return { text: `Checked ${names.join(', ')}. Paste again to attach ${names.length === 1 ? 'it' : 'them'}: Firefox does not let a held paste go on.`, tone: 'info' }
}

/** What a file has been cleared as: the original, or the copy to attach in its place. */
export type Approval = { kind: 'original' } | { kind: 'replace'; file: File }

/** The fields a file is known by: what a second pick of the same file from disk repeats. */
export interface FileId {
  name: string
  size: number
  lastModified: number
}

const keyOf = (f: FileId): string => `${f.name}\u0000${f.size}\u0000${f.lastModified}`

/**
 * Files cleared in the last minute. A site that ignores the event the check hands back (one
 * that only acts on events the browser itself made) gets nothing the first time; the person
 * tries again, and that attempt passes at once with what was decided: the original, or the
 * redacted copy in its place. A file the person chose not to attach is never remembered, so
 * trying again asks again. Cleared whenever the settings or the policy change.
 */
export class ApprovedFiles {
  private entries = new Map<string, { approval: Approval; until: number }>()

  constructor(private readonly ttl = 60_000) {}

  get(file: FileId, now: number): Approval | undefined {
    const key = keyOf(file)
    const e = this.entries.get(key)
    if (!e) return undefined
    if (now >= e.until) {
      this.entries.delete(key)
      return undefined
    }
    return e.approval
  }

  set(file: FileId, approval: Approval, now: number): void {
    this.entries.set(keyOf(file), { approval, until: now + this.ttl })
  }

  clear(): void {
    this.entries.clear()
  }

  get size(): number {
    return this.entries.size
  }
}
