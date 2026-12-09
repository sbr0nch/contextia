// Decides whether an agent's action goes ahead: scans prompts, commands and the files a tool is
// about to read. Loaded only for events that have something to check.
import { realpathSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { redact, type Config, type Finding } from '@sbr0nch/contextia-engine'
import { detectAll, maskValue } from './core.js'
import { allowedBy, IGNORE_FILE } from './allow.js'
import { commandFiles, type Read } from './command-reads.js'
import { withoutExamples } from './examples.js'
import { checkMany, checkPath, checkTree, expandGlob, resolvePath, scanContent, type FileResult } from './files.js'
import { guardCommand, guardWrite } from './guard.js'
import type { Check } from './agents.js'

export type Verdict = { block: false; redacted?: string } | { block: true; reason: string }

const ALLOW = { block: false } as const

function types(list: string[]): string {
  return [...new Set(list)].join(', ')
}

function realOr(p: string): string {
  try {
    return realpathSync(p)
  } catch {
    return p
  }
}

/** A path as the person would recognise it: relative to the project when inside it. */
function shown(p: string, base: string[]): string {
  const root = base[0]
  if (root !== undefined && isAbsolute(p)) {
    const rel = relative(root, p)
    // with / on Windows too, as in the .contextiaignore line the message suggests
    if (rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)) return rel.split(sep).join('/')
  }
  return p
}

function lines(ls: number[]): string {
  if (ls.length === 0) return ''
  const first = ls.slice(0, 5).join(', ')
  const more = ls.length > 5 ? ` and ${ls.length - 5} more` : ''
  return ` (${ls.length === 1 ? 'line' : 'lines'} ${first}${more})`
}

function describe(r: Exclude<FileResult, { kind: 'clean' }>, base: string[]): string {
  if (r.kind === 'refused') return `${shown(r.path, base)}: ${r.why}`
  const kinds = r.hit.previews === undefined ? types(r.hit.types) : r.hit.types.map((t, k) => `${t} (${r.hit.previews![k]})`).join(', ')
  return `${shown(r.hit.path, base)}, which holds ${kinds}${lines(r.hit.lines)}`
}

function howToAllow(results: Array<Exclude<FileResult, { kind: 'clean' }>>, base: string[]): string {
  const first = results[0]!
  const real = realOr(first.kind === 'hit' ? first.hit.path : first.path)
  // One list at the top of the project, with the path from there, rather than one per folder.
  const root = base[0] !== undefined ? realOr(base[0]) : undefined
  const rel = root !== undefined ? relative(root, real) : ''
  const inside = root !== undefined && rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
  const line = inside ? rel.split(sep).join('/') : real.split(sep).pop()!
  const list = inside ? join(root, IGNORE_FILE) : join(dirname(real), IGNORE_FILE)
  return (
    `If the person wants the model to see it, they can add the line "${line}" to ${list} ` +
    `(a list of paths, read like .gitignore), or run 'contextia scan --explain ${shown(real, base)}' to see what was found. ` +
    `Only the person should edit that file.`
  )
}

function blockedReads(results: FileResult[], base: string[], what: string): Verdict {
  const all = results.filter((r): r is Exclude<FileResult, { kind: 'clean' }> => r.kind !== 'clean')
  if (all.length === 0) return ALLOW
  // A secret found is the better reason to give; a folder too large to check is the other.
  const bad = all.filter((r) => !(r.kind === 'refused' && r.wide === true))
  if (bad.length === 0) {
    const first = all[0] as Extract<FileResult, { kind: 'refused' }>
    const place = base[0] !== undefined && realOr(first.path) === realOr(base[0]) ? 'the files in this folder' : shown(first.path, base)
    return {
      block: true,
      reason:
        `Contextia blocked ${what} ${place}: ${first.why}, and a secret in what it prints would reach the model. ` +
        `Search a narrower folder, limit the search to some files (a glob or a file type), or list only the names of the files ` +
        `that match (grep -l, rg -l, or the search tool's files_with_matches mode).`,
    }
  }
  const list = bad.slice(0, 5).map((r) => describe(r, base)).join('; ')
  const more = bad.length > 5 ? `; and ${bad.length - 5} more files` : ''
  return {
    block: true,
    reason:
      `Contextia blocked ${what} ${list}${more}. Secret values must not reach the model. ` +
      `Do not try to read it another way, for example with a shell command. ${howToAllow(bad, base)}`,
  }
}

/** Each kind of secret found, with a preview that gives none of it away: `aws_access_key_id (AK…UQ)`. */
function named(found: Finding[]): string {
  const byType = new Map<string, string>()
  for (const f of found) if (!byType.has(f.type)) byType.set(f.type, maskValue(f.match))
  return [...byType].map(([t, m]) => `${t} (${m})`).join(', ')
}

/**
 * Whatever this command prints, from every file it names: the files that hold a secret, and a
 * folder it searches that is too large to check. A single file this cannot read is left to the
 * command, which most likely cannot read it either.
 */
function commandHits(reads: Read[], base: string[], config: Config | undefined): FileResult[] {
  const out: FileResult[] = []
  for (const r of reads.slice(0, 100)) {
    const paths = r.glob !== undefined ? expandGlob(r.path, base, r.glob) : [r.path]
    for (const p of paths.slice(0, 500)) {
      if (r.tree !== undefined) out.push(...checkTree(p, { ...r.tree, base, config, match: r.match, around: r.around }))
      else out.push(checkPath(p, { base, config, match: r.match, around: r.around }))
    }
    if (out.filter((x) => x.kind === 'hit').length >= 5) break
  }
  return out.filter((x) => x.kind === 'hit' || (x.kind === 'refused' && x.wide === true))
}

/**
 * A search tool's pattern as JavaScript reads it. ripgrep's leading `(?i)` and `(?P<name>`, and
 * POSIX classes, are translated; undefined when it still cannot be read.
 */
function searchPattern(pattern: string, icase: boolean, multiline: boolean): RegExp | undefined {
  let source = pattern
  let flags = icase ? 'i' : ''
  const inline = /^\(\?([ims]+)\)/.exec(source)
  if (inline !== null) {
    source = source.slice(inline[0].length)
    flags += inline[1]!
  }
  source = source.replace(/\(\?P</g, '(?<').replace(/\[:(alpha|digit|alnum|upper|lower|space|xdigit|word|punct):\]/g, (_, c: string) => POSIX[c]!)
  if (multiline) flags += 'ms'
  try {
    return new RegExp(source, [...new Set(flags)].join(''))
  } catch {
    return undefined
  }
}

const POSIX: Record<string, string> = {
  alpha: 'A-Za-z',
  digit: '0-9',
  alnum: 'A-Za-z0-9',
  upper: 'A-Z',
  lower: 'a-z',
  space: '\\s',
  xdigit: '0-9A-Fa-f',
  word: '\\w',
  punct: '!-\\/:-@\\[-`{-~',
}

export interface Options {
  /** Check every word of a command that names a file, not only the files it is known to print. */
  strict?: boolean | undefined
}

export function evaluate(check: Check, config: Config | undefined, opts: Options = {}): Verdict {
  const base = check.base
  const cfg = config ?? {}

  // The allow list and the hooks are the person's: an agent must not write itself a way past this guard.
  for (const p of check.writes ?? []) {
    const why = guardWrite(p, base, check.change)
    if (why !== undefined) return { block: true, reason: why }
  }

  if (check.inline !== undefined) {
    const { text, what } = check.inline
    if (what === 'command') {
      const why = guardCommand(text, base)
      if (why !== undefined) return { block: true, reason: why }
    }
    // A documentation key written into a command (`aws configure set aws_access_key_id
    // AKIAIOSFODNN7EXAMPLE`) opens nothing.
    const found = withoutExamples(detectAll(text, cfg))
    if (found.length > 0) {
      return {
        block: true,
        reason:
          `Contextia blocked this ${what}: it contains ${named(found)}. ` +
          `Its value must not reach the model. Read the secret from an environment variable or a file instead of writing it out.`,
      }
    }
    if (what === 'command') {
      // `cat .env`: the file's content would reach the model as the command's output. Only a
      // secret found blocks here; a file this cannot read is left to the command.
      const cmd = commandFiles(text, base[0])
      const hits = commandHits(cmd.reads, base, config)
      if (hits.length > 0) return blockedReads(hits, base, 'a command that prints')
      if (opts.strict) {
        const words = cmd.words.slice(0, 50).map((p) => checkPath(p, { base, config })).filter((r) => r.kind === 'hit')
        if (words.length > 0) return blockedReads(words, base, 'a command that names')
      }
    }
  }

  if (check.transform !== undefined) {
    const found = detectAll(check.transform, cfg)
    return found.length > 0 ? { block: false, redacted: redact(check.transform, found) } : ALLOW
  }

  if (check.prompt !== undefined) {
    const found = detectAll(check.prompt, cfg)
    const files = (check.files ?? []).map((f) => checkPath(f, { base, config }))
    const bad = files.filter((r): r is Exclude<FileResult, { kind: 'clean' }> => r.kind !== 'clean')
    if (found.length === 0 && bad.length === 0) return ALLOW
    const parts: string[] = []
    if (found.length > 0) parts.push(`it contains ${named(found)}`)
    if (bad.length > 0) parts.push(`it attaches ${bad.map((r) => describe(r, base)).join('; ')}`)
    const fix = found.length > 0 ? 'Remove the secret before sending; its value must not reach the model.' : 'Secret values must not reach the model.'
    return {
      block: true,
      reason: `Contextia blocked this prompt: ${parts.join(', and ')}. ${fix}${bad.length > 0 ? ' ' + howToAllow(bad, base) : ''}`,
    }
  }

  if (check.content !== undefined) {
    const { path, text } = check.content
    if (path !== '' && allowedBy(realOr(resolvePath(path, base)))) return ALLOW
    return blockedReads([scanContent(resolvePath(path, base), text, config)], base, 'reading')
  }

  if (check.search !== undefined) {
    const { pattern, paths, icase, around, multiline, globs, types } = check.search
    // A pattern JavaScript cannot read: any line counts.
    const match = pattern === '' ? undefined : searchPattern(pattern, icase, multiline === true)
    const scope = {
      hidden: true,
      include: globs?.filter((g) => !g.startsWith('!')),
      exclude: globs?.filter((g) => g.startsWith('!')).map((g) => g.slice(1)),
      excludeDir: globs?.filter((g) => g.startsWith('!') && !g.includes('/')).map((g) => g.slice(1)),
      types,
    }
    const hits = paths
      .slice(0, 20)
      .flatMap((p) => checkTree(p, { ...scope, base, config, match, around: match !== undefined && multiline === true ? Infinity : around }))
    return blockedReads(hits, base, 'a search that prints lines of')
  }

  if (check.reads !== undefined && check.reads.length > 0) {
    return blockedReads(
      check.reads.map((p) => checkPath(p, { base, range: check.range, config })),
      base,
      'reading',
    )
  }

  if (check.many !== undefined) {
    const { include, exclude, defaults, root } = check.many
    return blockedReads(checkMany(include, exclude, { base, config, defaults, root: resolvePath(root, base) }), base, 'reading')
  }

  return ALLOW
}

