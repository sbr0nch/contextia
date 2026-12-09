# Contextia for Claude Code

Blocks a prompt before it reaches the model when it contains a secret: an API
key, token, private key, connection string, and more. Self-contained (the
detection engine is bundled): it needs only Node, nothing else to install.
Everything runs on-device; nothing is sent anywhere.

## Install

```
/plugin marketplace add sbr0nch/contextia
/plugin install contextia@contextia
/reload-plugins
```

Now, if you submit a prompt that contains a secret, Claude Code stops it and
tells you what was found. Remove it and send again.

## What it checks

- **Prompts** (`hooks/guard.mjs`): the text you send, on `UserPromptSubmit`.
- **Files** (`hooks/read-guard.mjs`): before Claude reads or searches a file
  (`Read`, `Grep`), the file is read from disk and checked; a file that holds a
  secret is not read, and Claude is told which kind of secret and on which line,
  never the value. A `Grep` is stopped only when a line it would print holds a
  secret; in its default mode it prints file names only and runs. A file you
  name in the prompt with `@` (`@.env`) is checked
  the same way, since Claude Code puts its content in the prompt without a tool
  call.
- **Shell commands** (`hooks/read-guard.mjs`): before `Bash` or `PowerShell`
  runs, a command with a secret written in it is blocked, and so is one that
  prints a file holding a secret with the usual tools (`cat .env`, `head`,
  `tail`, `grep`, `sed`, `Get-Content` and the like, also after `cd` or inside
  `bash -c`).
- **The allow list**: `Write` and `Edit` are matched only to stop Claude from
  editing `.contextiaignore` (below).

To let Claude read a file that holds a secret, add its path to a file named
`.contextiaignore` in the file's folder or any folder above it, read like
`.gitignore`:

```gitignore
# fixtures with fake keys
test/fixtures/**
.env.example
```

A blocked read names the `.contextiaignore` to edit and the line to add. Only
you edit it: Claude's own edits of it are blocked. A prompt with a secret
written in it is blocked whatever the list says.

A hook sees the command, not what it prints: a program that reads the file
itself (a script, `python -c`, `git show`) is not stopped. Searches across a
whole folder are not checked either. See [docs/AGENTS.md](../../docs/AGENTS.md)
for the full list, and for `contextia install claude`, which sets up the same
checks from the CLI (plus MCP calls with a secret written in them). Use one or
the other, not both.

## Update

Two steps, and the second is the one people miss. Refreshing the marketplace
pulls the new catalog; it does not update the copy you already have installed.

```
/plugin marketplace update contextia
/plugin update contextia@contextia
/reload-plugins
```

Claude Code enables auto-update by default only for Anthropic's own
marketplaces. Third-party ones, this included, start with it off, so nothing
arrives on its own until you turn it on: `/plugin`, the **Marketplaces** tab,
select `contextia`, then **Enable auto-update**.

## Uninstall

```
/plugin uninstall contextia@contextia
```

Or open `/plugin`, go to the **Installed** tab, and disable or uninstall it
there.

## If `/plugin` is not available

The `/plugin` panel is part of the Claude Code terminal CLI. In the web app or a
cloud session it answers `/plugin isn't available in this environment`, and the
commands above do nothing for you. Two other routes:

**Claude desktop app**: use its plugin browser rather than the slash command.

**Cloud sessions and shared projects**: declare the marketplace and the plugin in
`.claude/settings.json`, committed to the repository so everyone working in it
gets the same guard:

```json
{
  "extraKnownMarketplaces": {
    "contextia": {
      "source": { "source": "github", "repo": "sbr0nch/contextia" }
    }
  },
  "enabledPlugins": ["contextia@contextia"]
}
```

Updates there follow the pinned repository rather than a command you run: push
to the marketplace and the next session picks it up.

## Configuration (optional)

By default the plugin blocks on the critical detectors. To customise which
detectors run, or to add allowlists, set `CONTEXTIA_CONFIG` to a JSON file using
the engine's `Config` shape:

```jsonc
// contextia.config.json
{
  "enabledDetectors": ["aws_access_key_id", "aws_secret_access_key", "github_token"],
  "allowlist": { "values": ["AKIAEXAMPLE"], "patterns": ["EXAMPLE_[A-Z]+"] }
}
```

```
export CONTEXTIA_CONFIG=/path/to/contextia.config.json
```

If the variable is unset or the file can't be read, the engine defaults apply.
It reads a local file only; nothing is fetched. Both hooks use it: a value on
the allowlist is not reported in a prompt or in a file.

## Notes

- It **blocks**; it does not rewrite. Claude Code hooks can't edit the prompt
  text, so redaction lives in the CLI's proxy (`contextia run -- claude`) and in
  the browser extension.
- Blocks on the default (critical) detectors.
- When a hook cannot check (its input unreadable, its bundled code missing),
  it blocks and says why, rather than let the action through unchecked.
- The read guard adds about 60 ms to each `Read` or `Grep` (one Node process
  per call); scanning costs about 130 ms per MB of file.
- A guardrail, not a guarantee. Rule-based detection can miss unusual formats.
