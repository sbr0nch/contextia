// `contextia hook <tool>`: run by a coding agent's hook system before a prompt is sent, a file
// is read or a command runs. Reads the host's JSON on stdin and answers in that host's format.
//
// It runs on every prompt and every read, so this module loads nothing heavy: the engine and
// the file code are imported only when an event has something to check.
import { readFileSync } from 'node:fs'
import type { Config } from '@sbr0nch/contextia-engine'
import { InputError, isTool, parse, TOOLS, type Parsed, type Tool } from './agents.js'
import type { Verdict } from './check.js'

export interface Answer {
  stdout: string
  stderr: string
  code: number
}

// A hook payload is small; a file's content sent along (Cursor) can be large. Past this the
// input is not read to the end, and the action is blocked as too large to check.
const MAX_STDIN = 64 * 1024 * 1024

const json = (x: unknown): string => JSON.stringify(x)

/** The answer to an event, in the format of the host that sent it. */
export function answer(p: Parsed, v: Verdict): Answer {
  const none: Answer = { stdout: '', stderr: '', code: 0 }
  switch (p.host) {
    case 'claude':
    case 'codex': {
      if (!v.block) return none
      const out =
        p.shape === 'prompt'
          ? { decision: 'block', reason: v.reason }
          : { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: v.reason } }
      // Claude Code reads the JSON with exit code 2 as well. Exit code 2 is also how Cursor,
      // Copilot and Devin, which run Claude Code's hooks, know that the action is blocked.
      return p.host === 'claude' ? { stdout: json(out), stderr: v.reason, code: 2 } : { stdout: json(out), stderr: '', code: 0 }
    }
    case 'cursor': {
      // Cursor's permission events block on a missing or malformed answer, so allowing is
      // said out loud too.
      const code = v.block && p.compat ? 2 : 0
      if (p.shape === 'prompt') return { stdout: json(v.block ? { continue: false, user_message: v.reason } : { continue: true }), stderr: '', code }
      if (p.shape === 'read') return { stdout: json(v.block ? { permission: 'deny', user_message: v.reason } : { permission: 'allow' }), stderr: '', code }
      if (p.shape === 'tool') {
        return { stdout: json(v.block ? { permission: 'deny', user_message: v.reason, agent_message: v.reason } : { permission: 'allow' }), stderr: '', code }
      }
      return { stdout: '{}', stderr: '', code: 0 }
    }
    case 'windsurf':
      // Cascade reads only the exit code, and shows stderr when it is 2.
      return v.block ? { stdout: '', stderr: v.reason, code: 2 } : none
    case 'gemini':
      return v.block ? { stdout: json({ decision: 'deny', reason: v.reason }), stderr: '', code: 0 } : none
    case 'copilot':
      if (v.block) return { stdout: json({ permissionDecision: 'deny', permissionDecisionReason: v.reason }), stderr: v.reason, code: 2 }
      if (v.redacted !== undefined) return { stdout: json({ modifiedTransformedPrompt: v.redacted }), stderr: '', code: 0 }
      return none
  }
}

/**
 * The answer when the event cannot be checked: blocked, by exit code 2, which every host reads
 * as a block, with the host's JSON where it reads JSON alongside it. Most hosts treat a hook
 * that crashes as one that allowed the action.
 */
export function failClosed(tool: Tool, reason: string, parsed?: Parsed): Answer {
  if (parsed !== undefined && parsed.shape !== 'other') {
    const a = answer(parsed, { block: true, reason })
    return { stdout: tool === 'windsurf' ? '' : a.stdout, stderr: reason, code: 2 }
  }
  const out: Record<Tool, unknown> = {
    claude: { decision: 'block', reason },
    codex: { decision: 'block', reason },
    gemini: { decision: 'deny', reason },
    copilot: { permissionDecision: 'deny', permissionDecisionReason: reason },
    cursor: { continue: false, permission: 'deny', user_message: reason },
    windsurf: undefined,
  }
  return { stdout: out[tool] === undefined ? '' : json(out[tool]), stderr: reason, code: 2 }
}

// Reading can fail, and from inside the process some failures look like an empty stdin: Node
// reopens a closed stdin as /dev/null, and a directory reads as nothing. Every host sends a
// JSON payload, so no input at all means the event could not be read, which is not the same
// as an event with nothing in it.
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    total += chunk.length
    if (total > MAX_STDIN) throw new InputError(`the input is larger than ${MAX_STDIN / 1024 / 1024} MB, too large to check`)
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') throw new InputError('no input was received on stdin')
  return text
}

// Optional: CONTEXTIA_CONFIG names a JSON file in the engine's Config shape (detectors to turn
// on, values and patterns to allow), as for the Claude Code plugin. Unreadable means defaults.
function loadConfig(): Config | undefined {
  const path = process.env['CONTEXTIA_CONFIG']
  if (!path) return undefined
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Config
  } catch {
    return undefined
  }
}

/** Write the answer, then exit from the write callback: a dropped answer is an action let through. */
function send(a: Answer): void {
  const exit = (): never => process.exit(a.code)
  process.stdout.on('error', exit)
  process.stderr.on('error', () => undefined)
  const out = (): void => {
    if (a.stdout === '') exit()
    else process.stdout.write(a.stdout, exit)
  }
  if (a.stderr === '') out()
  else process.stderr.write(a.stderr + '\n', out)
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

export interface HookOptions {
  /**
   * False: on a prompt, check only the files it names, not its text. The Claude Code plugin
   * scans the text in its own prompt guard.
   */
  promptText?: boolean
  /** What to tell the person when the event could not be checked. */
  repair?: string
  /**
   * Check every word of a shell command that names a file holding a secret, not only the files
   * the command is known to print: `python app.py .env`, `source .env`. `contextia hook <tool>
   * --strict`, or CONTEXTIA_STRICT=1.
   */
  strict?: boolean
}

/** Decide on one event, without touching stdin or stdout. Exported for the tests and the plugin. */
export async function decide(tool: Tool, raw: string, opts: HookOptions = {}): Promise<Answer> {
  let parsed: Parsed | undefined
  try {
    parsed = parse(tool, raw)
    if (parsed.check === undefined) return answer(parsed, { block: false })
    if (opts.promptText === false && parsed.check.prompt !== undefined) parsed.check.prompt = ''
    const { evaluate } = await import('./check.js')
    return answer(parsed, evaluate(parsed.check, loadConfig(), { strict: opts.strict }))
  } catch (e) {
    const what = parsed?.shape === 'prompt' ? 'this prompt' : 'this action'
    return failClosed(
      tool,
      `Contextia could not check ${what} (${errorText(e)}), so it was blocked rather than let through unchecked. ` +
        (opts.repair ?? `If this keeps happening, run 'contextia install ${tool}' again, or 'contextia uninstall ${tool}' to remove the hook.`),
      parsed,
    )
  }
}

export async function runHook(tool: string | undefined, opts: HookOptions = {}): Promise<void> {
  opts = { ...opts, strict: opts.strict ?? (process.argv.slice(3).includes('--strict') || process.env['CONTEXTIA_STRICT'] === '1') }
  if (!isTool(tool)) {
    process.stderr.write(`contextia: hook needs one of ${TOOLS.join(', ')}; got '${tool ?? ''}'. The action was blocked.\n`, () =>
      process.exit(2),
    )
    return
  }
  let raw: string
  try {
    raw = await readStdin()
  } catch (e) {
    send(
      failClosed(
        tool,
        `Contextia could not read the hook input (${errorText(e)}), so the action was blocked rather than let through unchecked.`,
      ),
    )
    return
  }
  send(await decide(tool, raw, opts))
}
