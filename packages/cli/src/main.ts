// The `contextia` executable. `contextia hook` runs on every prompt and every file read a coding
// agent makes, so it loads only the hook code, not the proxy, the reports or the terminal styling.

if (process.argv[2] === 'hook') {
  try {
    const { runHook } = await import('./hook.js')
    await runHook(process.argv[3])
  } catch (e) {
    // A hook that crashes is one most hosts let through: block instead, by exit code 2.
    process.stderr.write(
      `Contextia could not start its hook (${e instanceof Error ? e.message : String(e)}), so the action was blocked rather than let through unchecked.\n`,
      () => process.exit(2),
    )
  }
} else {
  await import('./cli.js')
}

export {}
