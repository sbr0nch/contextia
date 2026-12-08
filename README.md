<p align="center">
  <img src="docs/brand/contextia-logo.png" alt="Contextia" width="360">
</p>

# Contextia

**Keep secrets out of AI.** Contextia catches API keys, tokens, private keys and
other credentials *before* they reach an AI assistant, in your terminal and in
your browser. Everything runs on-device.

[![CI](https://github.com/sbr0nch/contextia/actions/workflows/ci.yml/badge.svg)](https://github.com/sbr0nch/contextia/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@sbr0nch/contextia?label=%40sbr0nch%2Fcontextia)](https://www.npmjs.com/package/@sbr0nch/contextia)
[![license](https://img.shields.io/badge/license-Apache--2.0-blue)](./LICENSE)
[![on-device](https://img.shields.io/badge/data-never%20leaves%20device-00D084)](#privacy)

> A safety net, not a guarantee. Detection is rule-based and can miss things, so
> treat it as a guardrail, not proof that a paste is clean.

---

## Terminal (CLI + AI-DLP proxy)

```bash
npm i -g @sbr0nch/contextia
```

Scan files or a diff for secrets, with a plain-language reason for each hit:

![contextia scan](docs/media/cli-scan.gif)

Or run it as a **local proxy** between your AI agent and the LLM. It redacts (or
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

Understand the trade-off before you turn it on. Restoring means the real value
is written back into the response your agent receives, so it can end up wherever
that agent puts the reply: a terminal scrollback, a log file, a file it edits.
The vault is per-request, so a model can only ever get back a value that was in
that same request, but on this path the secret does reach your disk again.
Leave it off if what you want is for the value never to reappear at all.
The reply is held until it is complete, then restored, so a streamed answer
reaches the agent all at once. A placeholder cut across streamed deltas is
restored (tested on the Anthropic, OpenAI chat and OpenAI responses stream
formats with a stand-in server, not with a live model).

Works with any agent that lets you set its API base URL. The proxy is tested
with clients that speak the Anthropic, OpenAI (chat and responses) and Gemini
request formats, and through `contextia run`. Claude Code, Cursor, Windsurf and
aider are expected to work wherever they accept a base URL override, but they
have not been run against it here. Either use `contextia run -- <agent>` (it
wires everything up), or point the agent's base URL at the proxy manually.

## Pre-commit and CI

Stop a commit that adds a secret, with [pre-commit](https://pre-commit.com). In
`.pre-commit-config.yaml`:

```yaml
repos:
  - repo: https://github.com/sbr0nch/contextia
    rev: v2.3.0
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
      - uses: sbr0nch/contextia@v2.3.0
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
in its settings. Every setting can be set and locked by your organization's browser policy
([`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)). Build it from `packages/extension`
(`npm run build`) and load `dist/` unpacked, or install from the browser stores.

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

It runs on `UserPromptSubmit` and stops the prompt if a secret is detected.
Hooks can't rewrite text, so this **blocks**. For redaction use the proxy
(`contextia run -- claude`). See [`plugins/contextia`](plugins/contextia).

## What it detects

130 detectors, 108 on by default (`contextia list` prints them): AWS, GitHub, GitLab, Stripe, Slack, OpenAI, Anthropic,
Google, Azure, Twilio, SendGrid, Figma, Atlassian, Terraform Cloud, Dropbox, Vercel, Okta and
more, plus PEM private keys, `.env` secrets, session cookies, wallet recovery phrases, database
connection strings and JWTs. Personal data (emails, phone numbers, IBANs, card numbers, identity
and tax numbers from Italy, Spain, France, Germany, the UK, the US and India) is one switch away:
`--personal` in the terminal, "Personal data" in the extension. Add your own values/patterns to
always redact.

Next to gitleaks and TruffleHog on the same 122 secrets, pasted the way people paste them,
Contextia's defaults caught 117, gitleaks 64 and TruffleHog (run offline) 41, with one false
alarm each for Contextia and gitleaks on 41 look-alikes. The corpus is ours and the other two are
built for repositories, which favours Contextia: [docs/COMPARISON.md](docs/COMPARISON.md) has
the caveats, what each one missed, and how to run it yourself.

## Privacy

**Nothing leaves your machine**: no accounts, servers, analytics or telemetry.
By default the browser extension makes zero network requests; it can optionally
mirror catch **counts** (never the secret) to a **loopback** dashboard on your own
device, and nowhere else. The proxy only forwards your agent's own request to the
LLM API it was already calling. A local detections log never stores the matched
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
Third-party rule patterns and their licenses are recorded in [`NOTICE`](./NOTICE). Security policy: [`SECURITY.md`](./SECURITY.md). Support, and what happens
if the project stops: [`SUPPORT.md`](./SUPPORT.md). For a security or procurement review (data,
permissions, SBOM, testing): [`docs/PROCUREMENT.md`](./docs/PROCUREMENT.md).
