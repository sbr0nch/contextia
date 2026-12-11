# contextia check

```bash
contextia check
```

Two questions, answered on your computer in a few seconds:

1. **Which keys has an AI already seen?** Coding agents keep their chats on disk. `check`
   reads them and lists each key that was in a message sent to the model or written by it: a
   pasted token, a `.env` the agent read before a hook stopped it, a key in a command's output.
2. **Which keys can your agents still open?** The files where command-line tools keep their
   sign-ins (`~/.aws/credentials`, `~/.npmrc`, `gh`'s token, `~/.docker/config.json`, ...),
   SSH keys without a passphrase, keys written in shell startup and history files, and
   environment variables that hold one. An agent that can run commands can read all of these,
   whatever project it was opened in.

It then says which of your agents have Contextia's hook, and the command for the ones that do
not.

```
CONTEXTIA check · what an AI has seen, and what your agents can open · contextia 2.5.0

Keys an AI has already seen in the chats saved on this computer
  critical  GitHub token       ghp_…q7R8  Claude Code, 2 chats, last 2026-12-08
  critical  Stripe live key    sk…78      Cursor, “Fix the webhook”, 2026-11-21
  Deleting a chat does not take a key back: replace these keys with new ones.
  How, for each provider: https://contextia.dev/guides/pasted-api-key-into-ai-chat

Keys your agents can open outside any project, without asking you
  ~/.aws/credentials   2 AWS keys
  ~/.ssh/id_ed25519    a private key without a passphrase
  ~/.zsh_history       1 key in commands typed
  environment          2 variables: GITHUB_TOKEN, OPENAI_API_KEY
  Every command an agent runs gets these variables. The hook checks the command, not what it prints.

Contextia on your agents
  Claude Code  on
  Cursor       off  contextia install cursor

Read: Claude Code 61 chats, Cursor 12 chats.
Nothing was sent anywhere: the check ran on this machine.
```

Values are never printed: each key is shown by its kind and a masked preview, the same one
`contextia scan` uses. Nothing is changed or deleted.

## Options

| | |
|---|---|
| `contextia check export.zip` | Also read chats exported from chatgpt.com or claude.ai: the `.zip` as downloaded, or the `conversations.json` in it. Each key is listed with the chat's title. |
| `--verify` | Ask each key's own provider whether it still works, as `scan --verify` does: live, not live or unknown. Each key goes to its provider only. Without it, `check` makes no request. |
| `--all` | Also list the values found only by the name they were given (`PASSWORD=...`), which are counted, not listed, by default. Turns on the warning detectors too. |
| `--json` | The same for a script: kinds, masked previews, where and when, never a value. |

Exit codes: 1 when a key is found, 0 when none, 2 for a usage error or a file that cannot be
read.

## Where it reads

| Agent | Chats | What counts as sent |
|---|---|---|
| Claude Code | `~/.claude/projects/**/*.jsonl` (or `$CLAUDE_CONFIG_DIR`) | User and assistant messages, tool calls and the tool results the model got. A prompt a hook blocked is not counted: Claude Code keeps it in a line of its own, which is not read. What a tool reports to the app only (the whole file before an edit) is not counted either. |
| Codex | `~/.codex/sessions/**` and `archived_sessions` (or `$CODEX_HOME`) | The items of the conversation (`response_item`), not the events shown in the app. |
| Gemini CLI | `~/.gemini/tmp/*/chats/session-*.json`, and chats saved with `/chat save` | User and model messages, with tool calls and results; not the app's notices. |
| GitHub Copilot CLI | `~/.copilot/session-state` (or `$COPILOT_HOME`) | Its format is not documented: every message-like event, without the hooks' own events. Where a hook changed a prompt before it was sent, the changed prompt. |
| VS Code chat | `Code/User/workspaceStorage/*/chatSessions` in the app data folder, Insiders and VSCodium too | Each request and its response. |
| Cursor | `Cursor/User/globalStorage/state.vscdb` in the app data folder | The chat rows of its database (`composerData`, `bubbleId`), not the rest of the table, which holds Cursor's own sign-in. Needs Node.js 22.5 or later, which the standalone binary has; on an older Node.js the report says that Cursor was not read and why. |
| Windsurf | | Not read: it keeps its chats in a format Contextia cannot read. The report says so when Windsurf is on the computer. |

The app data folder is `%APPDATA%` on Windows, `~/Library/Application Support` on macOS and
`~/.config` on Linux.

Chats on chatgpt.com and claude.ai, and in their desktop apps, are kept online, not on your
computer. Export them (ChatGPT: Settings, Data controls, Export data; Claude: Settings, Privacy,
Export data) and run `contextia check` on the file you receive.

Pictures and files sent as base64, and opaque blobs (signatures on thinking blocks, encrypted
reasoning), are skipped. Text that comes back many times (a file read in several chats) is
scanned once. Keys printed in provider documentation (`AKIAIOSFODNN7EXAMPLE`, BIP39's test
phrases) are left out, as the hooks leave them out.

## Within reach

- **Credential files**, counted by what they hold rather than by being there: a file whose
  token lives in the system keychain (`credsStore`, `aws configure sso`, an npm token written as
  `${NPM_TOKEN}`) is not listed. AWS, npm and Yarn, PyPI, Docker, Kubernetes, `.netrc`, Git's
  credential store, GitHub CLI and `hub`, GitLab CLI, Google Cloud, Azure, Terraform, Cargo,
  RubyGems, Maven, Gradle, Composer, Vault, Hugging Face, Stripe CLI, Fly.io, DigitalOcean,
  Cloudflare, Vercel, Netlify, Supabase, ngrok, PostgreSQL's `.pgpass`, MySQL's `.my.cnf`,
  `s3cmd`, rclone, and the agents' own sign-ins (Claude Code, Codex, Gemini CLI).
- **SSH keys** in `~/.ssh` that open without a passphrase. One with a passphrase is not listed.
- **Shell files**: startup files (`.bashrc`, `.zshrc`, `.profile`, the PowerShell profile, ...)
  and histories (bash, zsh, fish, PowerShell's PSReadLine, `psql`, `mysql`, Python, Node.js),
  scanned like any file.
- **Environment variables** whose name says they hold a secret (`*_TOKEN`, `*_API_KEY`,
  `*_PASSWORD`, ...) or whose value is a key in a known format. Only the names are printed.
  Every command an agent runs gets them, and `env` or `printenv` would show them: the hook sees
  the command, not its output.

Keys in the project you work in are what `contextia scan .` and the hooks are for; `check` looks
outside it.

## What to do with what it finds

- **A key an AI has seen:** replace it with a new one at its provider, then delete the old one.
  Deleting the chat does not undo it: the provider has already received the message, and may
  keep it. [What to do, provider by provider](https://contextia.dev/guides/pasted-api-key-into-ai-chat).
  `contextia check --verify` says which of them still work.
- **A key within reach:** where the tool offers it, keep the key in the system keychain or a
  credential helper instead of a file (`gh auth login` does by default, `docker-credential-*`,
  `aws configure sso`), add a passphrase to an SSH key (`ssh-keygen -p -f ~/.ssh/id_ed25519`),
  and take tokens out of shell startup files. Then `contextia install` for the agents that are
  off.

`contextia check` reads only what it lists above; a key elsewhere on the computer (a project
folder, a download) is not looked for. Detection is rule-based and can miss an unusual format.
