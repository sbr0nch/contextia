<p align="center">
  <img src="docs/brand/contextia-logo.png" alt="Contextia" width="360">
</p>

# Contextia

**Keep API keys and passwords out of AI chats.** Contextia notices a secret in what you are
about to send to ChatGPT, Claude, Gemini and other assistants, before you send it, and replaces
it with a placeholder in one click. It runs on your device: free, open source, no account.

**Install:** [Chrome, Edge, Brave](https://chromewebstore.google.com/detail/contextia/kldddgogldmgapnfhhffdmlooaghmfha) · [Firefox](https://addons.mozilla.org/firefox/addon/contextia/) ·
[coding agents and terminal](#coding-agents) · [contextia.dev](https://contextia.dev)

![A key pasted into a chat is underlined and replaced by a placeholder; a .env attached to the chat goes in as a redacted copy](docs/media/ext-demo.gif)

[![CI](https://github.com/sbr0nch/contextia/actions/workflows/ci.yml/badge.svg)](https://github.com/sbr0nch/contextia/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@sbr0nch/contextia?label=%40sbr0nch%2Fcontextia)](https://www.npmjs.com/package/@sbr0nch/contextia)
[![Chrome Web Store](https://img.shields.io/chrome-web-store/v/kldddgogldmgapnfhhffdmlooaghmfha?label=Chrome)](https://chromewebstore.google.com/detail/contextia/kldddgogldmgapnfhhffdmlooaghmfha)
[![Firefox Add-ons](https://img.shields.io/amo/v/contextia?label=Firefox)](https://addons.mozilla.org/firefox/addon/contextia/)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](./LICENSE)
[![on-device](https://img.shields.io/badge/data-never%20leaves%20device-00D084)](#privacy)

| Where | What it does | Get it |
|---|---|---|
| ChatGPT, Claude, Gemini, AI Studio, Copilot, Perplexity, DeepSeek, and any chat site you add | Underlines a secret as you type or paste, checks the files you attach, redacts in one click | [Chrome](https://chromewebstore.google.com/detail/contextia/kldddgogldmgapnfhhffdmlooaghmfha), [Firefox](https://addons.mozilla.org/firefox/addon/contextia/) |
| Your terminal and CI | Scans files and diffs, as a pre-commit hook or a GitHub Action | `npm i -g @sbr0nch/contextia` |
| Claude Code, Cursor, Windsurf, Gemini CLI, Copilot, Codex | Stops a prompt, a file read or a command that holds a secret | `contextia install` |
| Your computer | Lists the keys an AI has already seen in your saved chats, and the ones your agents can open | `contextia check` |
| Any agent that talks to an LLM API | A local proxy that redacts the request before it leaves your machine | `contextia proxy` |

> A safety net, not a guarantee. Detection is rule-based and can miss things, so
> treat it as a guardrail, not proof that a paste is clean.

---

## Coding agents

Two commands, once:

```bash
npm i -g @sbr0nch/contextia
contextia install
```

`install` finds Claude Code, Cursor, Windsurf, Gemini CLI, GitHub Copilot and Codex on your
computer and adds a local hook to each. From then on each prompt, each file the agent reads and
each command it runs (`cat .env` included) is checked on your machine first, and one that holds
a secret is stopped with the kind of secret and the line, never the value. A check takes about
60 ms ([measured](docs/AGENTS.md#speed)); nothing else changes in how you work.

![Claude Code asked to read .env, stopped by the hook](docs/media/cli-agent.gif)

`contextia install --list` shows what is installed, and where. Name a tool to add only that
one, even before it has run (`contextia install cursor`); `--project` limits it to the
repository you are in. `contextia uninstall` takes out only Contextia's entries. To let an agent read one file anyway, add its path to
`.contextiaignore` at the top of the repository. The hook stops the agent from writing that
file, from changing its own hook settings and from uninstalling Contextia, by the direct ways;
a program written to build those names at run time can still get past it, which is why a
team should lock the hooks in managed settings ([docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)).
Keys printed in provider documentation (AWS's `AKIAIOSFODNN7EXAMPLE`) do not stop a read.
What each tool can block, and what a hook cannot see (a script that opens the file itself, for one):
[docs/AGENTS.md](docs/AGENTS.md).

### What an AI has already seen

```bash
contextia check
```

Agents keep their chats on disk. `check` reads them (Claude Code, Codex, Gemini CLI, Copilot
CLI, VS Code chat, Cursor) and lists each key that was sent to the model, with the agent, the
number of chats and the date. It also lists the keys an agent could still open outside any
project: `~/.aws/credentials`, `~/.npmrc`, SSH keys without a passphrase, tokens in shell
history, environment variables. Values are masked; nothing is sent, and with `--verify` each key
goes only to its provider, to ask whether it still works. A chatgpt.com or claude.ai export can
be read too: `contextia check export.zip`. What it reads, and what it does not:
[docs/CHECK.md](docs/CHECK.md).

No Node.js? The release has a single-file `contextia` for Linux, macOS and Windows, and
`contextia install` works the same from it:

```bash
curl -fsSL https://github.com/sbr0nch/contextia/releases/latest/download/install.sh | sh
```

(Windows: download `contextia-windows-x64.exe` from the
[latest release](https://github.com/sbr0nch/contextia/releases/latest).)

## Terminal: scan, redact, verify

Scan files or a diff for secrets, with a plain-language reason for each hit:

![contextia scan](docs/media/cli-scan.gif)

Found a key and want to know whether it still works? `--verify` asks the provider that issued
it, at its read-only "who am I" endpoint, and marks each one live, not live or unknown (26
providers, AWS through a signed STS call). Nothing is sent without the flag, and each key goes
only to its own provider. `--only-live` lists the live ones only.

![contextia scan --verify](docs/media/cli-verify.gif)

## A local proxy for any agent

A **local proxy** between your AI agent and the LLM is a second layer, for a team or for an
agent without hooks. It redacts (or
blocks) secrets before the request leaves your machine, and never sends anything
anywhere else:

![contextia proxy](docs/media/cli-proxy.gif)

```bash
contextia proxy --mode redact
ANTHROPIC_BASE_URL=http://localhost:8787 claude   # point your agent at it
#   live stats at http://localhost:8787/__contextia
```

For a team, `--events-file events.jsonl` appends each catch as one JSON line of counts (never the
value) for your SIEM, and `contextia report --month 2026-12 events.jsonl` sums it up when there is
no SIEM: found, blocked, redacted, sent anyway, by detector and site. See
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

`--reversible` swaps each secret for a local token and restores the originals in
the model's reply, so the answer stays usable while the real value never leaves.

![contextia proxy --reversible](docs/media/cli-reversible.gif)

Understand the trade-off before you turn it on. Restoring means the real value
is written back into the response your agent receives, so it can end up wherever
that agent puts the reply: a terminal scrollback, a log file, a file it edits.
The vault is per-request, so a model can only ever get back a value that was in
that same request, but on this path the secret does reach your disk again.
Leave it off if what you want is for the value never to reappear at all.
A streamed reply streams as before: each value comes back as soon as its
placeholder is complete, and only the few characters that could still be the
start of one are held back, even when the model splits a placeholder across
deltas. This works for Anthropic, OpenAI (chat and responses) and Gemini streams,
in the text and in tool-call arguments. The same value gets the same placeholder
throughout a request, so the model can tell that two of them are one key.

Works with any agent that lets you set its API base URL. The proxy is tested
with clients that speak the Anthropic, OpenAI (chat and responses) and Gemini
request formats, through `contextia run`, and with Claude Code against the live
API (`--reversible` included: the API saw only placeholders, the files Claude
Code wrote held the real values). Cursor, Windsurf and aider are expected to
work wherever they accept a base URL override, but they have not been run
against it here. Either use `contextia run -- <agent>` (it wires everything up),
or point the agent's base URL at the proxy manually.

## Pre-commit and CI

Stop a commit that adds a secret, with [pre-commit](https://pre-commit.com). In
`.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/sbr0nch/contextia
    rev: v2.8.0
    hooks:
      - id: contextia          # needs Node 20+; fetches the CLI with npx once
      # - id: contextia-system # or: the contextia you installed with npm i -g
```

Fail a GitHub Actions job when a push or pull request adds one. Each finding becomes an
annotation on its line; the value itself is never printed:

```yaml
on: [push, pull_request]
jobs:
  secrets:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: sbr0nch/contextia@v2.8.0
        # with:
        #   paths: src config   # default: the files the push or pull request changed
        #   all: true           # also personal data (emails, IBANs, phone numbers)
```

Binary files a hook or a job passes by name (images, archives) are skipped.

## Browser extension

Live detection in the chat composer on **ChatGPT, Claude, Gemini, Google AI
Studio, Microsoft Copilot, Perplexity and DeepSeek**: findings are underlined
inline, with Redact / Allow once / Allow all / Allow pattern, and modes for Warn,
Auto-redact, Block, or Off. Microsoft 365 Copilot and any other AI site can be added in one click
in its settings, and Mistral, Grok, Poe, Meta AI, Qwen and Kimi are suggested there.

Files are checked too: a text file you pick, drop or paste into a chat (a `.env`, a log, a
config, a key) is read on your machine before the site gets it, and so is a Word, Excel,
PowerPoint or OpenDocument file (`.docx`, `.xlsx`, `.pptx`, `.odt`, `.ods`, `.odp`): its text,
headers, comments, notes, links and properties. If it holds a secret you choose: attach a
redacted copy (same name, format and encoding, only the values replaced; an Office file stays an
Office file that opens as before), attach it anyway, or leave it out. Images, PDFs, old `.doc`
and `.xls` files and other binary files pass untouched.

![A .env attached to a chat, held, and attached as a redacted copy](docs/media/ext-files.gif)

Install it from the [Chrome Web Store](https://chromewebstore.google.com/detail/contextia/kldddgogldmgapnfhhffdmlooaghmfha) (Chrome, Edge, Brave) or
[Firefox Add-ons](https://addons.mozilla.org/firefox/addon/contextia/). Every setting can be set and locked by your organization's browser
policy ([`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)). To build it yourself: `npm run build` in
`packages/extension`, then load `dist/` unpacked.

## Claude Code plugin

Block a prompt inside **Claude Code** when it contains a secret, natively. No
proxy, nothing to install but the plugin itself (the engine is bundled):

```
/plugin marketplace add sbr0nch/contextia
/plugin install contextia@contextia
/reload-plugins
```

`/plugin` is a terminal CLI panel. In the web app or a cloud session it is not
available; see [`plugins/contextia`](plugins/contextia) for the
`.claude/settings.json` route.

It stops a prompt that contains a secret, or names a file that does (`@.env`), and it stops
Claude from reading, searching or editing such a file. Hooks can't rewrite text, so this
**blocks**. For redaction use the proxy (`contextia run -- claude`). See
[`plugins/contextia`](plugins/contextia), and [Coding agents](#coding-agents)
for the same checks in other tools.

## What it detects

147 detectors, 109 on by default (`contextia list` prints them): AWS, GitHub, GitLab, Stripe, Slack, OpenAI, Anthropic,
Google, Azure, Twilio, SendGrid, Figma, Atlassian, Terraform Cloud, Dropbox, Vercel, Okta and
more, plus PEM private keys, `.env` secrets, session cookies, wallet recovery phrases, database
connection strings and JWTs. Personal data (emails, phone numbers from Switzerland, Liechtenstein,
Germany, Austria and Italy, IBANs, card numbers, street addresses, public IP addresses, Swiss AHV
and UID numbers with their check digits, identity and tax numbers from Italy, Spain, France,
Germany, Austria, the Netherlands, Belgium, Poland, Sweden, Finland, Norway, Ireland, Portugal,
the UK (National Insurance and NHS numbers), the US and India, each with its check digit) is one
switch away: `--personal` in the terminal, "Personal
data" in the extension. Add your own values/patterns to always redact.

In the extension, what is found can be replaced with numbered placeholders that say what was
there (`[EMAIL_1]`, `[IBAN_2]`, `[CUSTOMER_1]` from your own CSV list of customers and projects),
the same placeholder for the same value while the tab is open, so the AI can still tell people
apart. Pointing at a placeholder in the answer shows its value, and Ctrl+C copies the answer with
the values back, on your computer only. It can also flag a text that says it is confidential
("Streng vertraulich", "Riservato"). Names it sees after Herr, Frau, Signora or Monsieur, in a
greeting, a signature or an e-mail header are suggested, and replaced when you accept them, in
that chat or, with "Add to my list", in every chat. This
is pseudonymization, not anonymization: a name nobody listed or accepted stays in the text.
[docs/PSEUDONYMIZATION.md](docs/PSEUDONYMIZATION.md) has what it does, what it does not, and the
results on a made-up test set in German, Italian and English.

Next to gitleaks and TruffleHog on the same 122 secrets, pasted the way people paste them,
Contextia's defaults caught 119, gitleaks 64 and TruffleHog (run offline) 41, with one false
alarm each for Contextia and gitleaks on 41 look-alikes. The corpus is ours and the other two are
built for repositories, which favours Contextia: [docs/COMPARISON.md](docs/COMPARISON.md) has
the caveats, what each one missed, and how to run it yourself.

## Privacy

**Nothing leaves your machine**: no accounts, servers, analytics or telemetry.
By default the browser extension makes zero network requests; it can optionally
mirror catch **counts** (never the secret) to a **loopback** dashboard on your own
device, and nowhere else. The proxy only forwards your agent's own request to the
LLM API it was already calling. `scan --verify` and `check --verify`, only when you ask for it,
send each key to the provider that issued it and nowhere else. `contextia check` reads the chats
your agents saved on this computer and prints only masked previews. A local detections log never stores the matched
secret value. Full policy: [`PRIVACY.md`](./PRIVACY.md).

## Architecture

npm workspace, three packages:

| Package | What it is |
|---|---|
| `@sbr0nch/contextia-engine` | The detection core. Pure functions, no DOM, no network, dependency-light. |
| `@sbr0nch/contextia` | The terminal CLI + AI-DLP proxy. |
| extension | The Manifest V3 browser extension. |

The engine is environment-agnostic so every surface reuses it without a rewrite.

```bash
npm install
npm run verify   # typecheck + tests (100% engine coverage) + acceptance + build
```

The other test commands, and what each one covers: [`docs/TESTING.md`](./docs/TESTING.md).

## License

[Apache-2.0](./LICENSE), from 2.3.0; earlier versions were released under MIT and stay under it.
Third-party rule patterns and their licenses are recorded in [`NOTICE`](./NOTICE). Security policy: [`SECURITY.md`](./SECURITY.md).

Maintained in spare time by one person: issues are read as time allows, and pull requests are
welcome. Support, and what happens if the project stops: [`SUPPORT.md`](./SUPPORT.md). For a security or procurement review (data,
permissions, SBOM, testing): [`docs/PROCUREMENT.md`](./docs/PROCUREMENT.md). To see with Wireshark
what leaves your computer: [`docs/VERIFY-WITH-WIRESHARK.md`](./docs/VERIFY-WITH-WIRESHARK.md).
