#!/usr/bin/env node
// Contextia read guard for Claude Code. Runs before Claude reads or searches a file (Read,
// Grep), before a shell command (Bash, PowerShell) and when a prompt names a file with @path: if
// the file, or a file the command prints (`cat .env`), holds a secret, or the command has one
// written in it, the action is blocked with a reason. Write and Edit are matched only to stop
// Claude from editing .contextiaignore, the person's list of files the model may read. The hook code is bundled in
// ../vendor/hook.js and the engine in ../vendor/engine.js, so this needs only Node, and nothing
// is sent anywhere.

const REPAIR = 'Reinstall or update the plugin, or disable it to go on.'

// The bundle is loaded here, not at the top, so a missing or broken bundle is caught instead of
// crashing the process: Claude Code treats a crash as a non-blocking error and lets the read
// through. The answer is a block both ways it can be read: the JSON, and exit code 2.
try {
  const { runHook } = await import('../vendor/hook.js')
  await runHook('claude', { promptText: false, repair: REPAIR })
} catch (err) {
  const reason =
    `Contextia could not check this action (${err instanceof Error ? err.message : String(err)}), ` +
    `so it was blocked rather than let through unchecked. ${REPAIR}`
  process.stderr.write(reason + '\n')
  process.stdout.write(JSON.stringify({ decision: 'block', reason }), () => process.exit(2))
}
