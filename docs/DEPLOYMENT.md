# Deploying Contextia for a team

Contextia is most useful where someone controls the laptops and browsers: a
small team, a project, an SMB. The point is to make protection **mandatory and
invisible**, not something each person has to opt into.

There are two surfaces to deploy: the browser extension and the terminal proxy.

## 1. Browser extension: force-install via policy

Managed Chrome/Edge can install an extension on every device automatically. The
user never has to click anything, and (optionally) cannot remove it.

**Chrome / Edge (enterprise policy):** add the extension ID to
`ExtensionInstallForcelist`. On managed devices this is pushed via Google Admin
console, Microsoft Intune, or a Group Policy / plist:

```
# Windows (registry), Chrome example
HKLM\Software\Policies\Google\Chrome\ExtensionInstallForcelist
  1 = "<EXTENSION_ID>;https://clients2.google.com/service/update2/crx"
```

```jsonc
// macOS / Linux managed policy (com.google.Chrome / chrome.json)
{ "ExtensionInstallForcelist": ["<EXTENSION_ID>;https://clients2.google.com/service/update2/crx"] }
```

Replace `<EXTENSION_ID>` with the published Web Store ID once the extension is
listed (Edge Add-ons gives it a different ID). Until then you can host the packaged `.crx` internally and point the
policy at your own update URL. Firefox has the equivalent via the
`ExtensionSettings` enterprise policy (`installation_mode: force_installed`).

### Settings from the same policy

Every setting of the extension can come from the policy. A field the policy sets wins over the
person's choice, and the settings page shows it as "Set by your organization", greyed out. Fields
(all optional; `public/managed_schema.json` in the extension describes them to the browser):

| Field | Value |
|---|---|
| `mode` | `"warn"`, `"auto-redact"`, `"block"` or `"off"` |
| `enabledDetectors` | the exact detector ids to run (`contextia list`) |
| `personalData` | `true`: also emails, phone numbers, IBANs, cards, street addresses, public IPs, Swiss AHV and UID numbers, identity and tax numbers; `false`: never |
| `severityOverrides` | `{ "jwt": "critical" }` |
| `allowlist` | `{ "values": [...], "patterns": [...] }` never flagged, added to each person's own |
| `redactlist` | `{ "values": [...], "patterns": [...] }` always redacted: customer names, code names |
| `userAllowlist` | `false`: no Allow buttons, and each person's own allow list is ignored |
| `signature` | `true` or `false`: the one-line "redacted by Contextia" note |
| `localStatsUrl` | a loopback URL for the catch counts (see section 4); anything else is ignored |
| `extraSites` | more sites to watch: `["m365.cloud.microsoft", "chat.example.com"]` |
| `pseudonyms` | `true`: numbered placeholders (`[EMAIL_1]`, `[CUSTOMER_2]`); `false`: `⟨redacted:type⟩` |
| `restore` | `true`: pointing at a placeholder shows its value and Ctrl+C copies the values, on that computer only; `false`: placeholders stay placeholders |
| `dictionary` | names to pseudonymize for everyone, added to each person's own list: `[{ "term": "Brunner Logistik AG", "category": "CUSTOMER", "fuzzy": true }]` |
| `confidential` | `true`: flag a message that says it is confidential ("Streng vertraulich", "Riservato"); Block mode stops it |
| `confidentialTerms` | more words that mark a confidential text: `["Projekt Alpstein"]` |

See [PSEUDONYMIZATION.md](PSEUDONYMIZATION.md) for what the placeholders, the list and the
confidential warning do, and what they do not.

**Chrome on Linux** (`/etc/opt/chrome/policies/managed/contextia.json`; Chromium reads
`/etc/chromium/policies/managed/`):

```json
{
  "3rdparty": {
    "extensions": {
      "<EXTENSION_ID>": {
        "mode": "block",
        "personalData": true,
        "userAllowlist": false,
        "redactlist": { "values": ["ACME-INTERNAL"], "patterns": ["CUST-\\d{6}"] },
        "extraSites": ["m365.cloud.microsoft"]
      }
    }
  }
}
```

**Chrome and Edge on Windows**: the same fields as values under
`HKLM\Software\Policies\Google\Chrome\3rdparty\extensions\<EXTENSION_ID>\policy` (Edge:
`HKLM\Software\Policies\Microsoft\Edge\3rdparty\extensions\<EXTENSION_ID>\policy`). A text
value is a `REG_SZ`, a true/false a `REG_DWORD` (1 or 0), and a list or object a `REG_SZ` holding
its JSON. Intune and Group Policy write the same keys.

**Google Admin console**: Devices, Chrome, Apps & extensions, select Contextia, "Policy for
extensions". There each value is wrapped: `{ "mode": { "Value": "block" }, "personalData": { "Value": true } }`.

**macOS**: a configuration profile for the domain `com.google.Chrome.extensions.<EXTENSION_ID>`
(Edge: `com.microsoft.Edge.extensions.<EXTENSION_ID>`) with the same keys.

**Firefox** (`policies.json` in the `distribution` folder of the Firefox install, or the same
through Group Policy or a macOS profile):

```json
{
  "policies": {
    "ExtensionSettings": {
      "contextia@contextia.dev": {
        "installation_mode": "force_installed",
        "install_url": "https://addons.mozilla.org/firefox/downloads/latest/contextia/latest.xpi"
      }
    },
    "3rdparty": {
      "Extensions": {
        "contextia@contextia.dev": { "mode": "block", "personalData": true }
      }
    }
  }
}
```

The browser can take a few seconds to hand a new policy over; the extension's service worker
reads it then, and open tabs follow without a reload.

### More sites, Microsoft 365 Copilot included

The extension watches ChatGPT, Claude, Gemini, AI Studio, Microsoft Copilot, Perplexity and
DeepSeek out of the box. Any other site, Microsoft 365 Copilot (`m365.cloud.microsoft`, the
work and school Copilot Chat) included, is added in the settings page under Sites, or listed by
the policy in `extraSites`. Either way the browser itself asks the person once to allow the
extension on that site; a policy cannot grant that on its own. Sites listed by the policy show up
with an Allow button that asks for all of them at once. Tabs already open on a newly allowed site
need a reload.

The built-in list is deliberately not extended in updates: a new site in the manifest makes
Chrome disable the extension on update until the person accepts, which on a managed fleet means
everyone unprotected until they click.

## 2. Terminal / agents: the proxy

### Installing the command

With Node.js 20 or later:

```bash
npm install -g @sbr0nch/contextia
```

Without Node.js, each GitHub release has a standalone `contextia` binary: the same CLI with
Node.js built in, about 120 MB. On macOS and Linux:

```bash
curl -fsSL https://github.com/sbr0nch/contextia/releases/latest/download/install.sh | sh
```

`install.sh` picks the binary for the machine, checks it against the release's `SHA256SUMS`,
checks that it runs, and puts it in `~/.local/bin` without sudo. `CONTEXTIA_INSTALL_DIR` chooses
another directory and `CONTEXTIA_VERSION=X.Y.Z` a release other than the latest; to read the
script before it runs, download it and run `sh install.sh`. Running it again updates;
deleting the file uninstalls.

| Release file | For |
|---|---|
| `contextia-linux-x64`, `contextia-linux-arm64` | Linux with glibc (not Alpine or other musl systems: use npm there) |
| `contextia-macos-arm64`, `contextia-macos-x64` | macOS on Apple silicon, on Intel |
| `contextia-windows-x64.exe` | Windows on x64 |

On Windows, download `contextia-windows-x64.exe` and `SHA256SUMS` from the release page, compare
the hash, and put the file in a folder on `PATH` as `contextia.exe`:

```powershell
(Get-FileHash .\contextia-windows-x64.exe -Algorithm SHA256).Hash.ToLower()   # must equal its line in SHA256SUMS
Rename-Item .\contextia-windows-x64.exe contextia.exe
Unblock-File .\contextia.exe
```

The Windows binary is not code-signed, so SmartScreen may warn about a downloaded copy;
`Unblock-File` removes the downloaded-from-the-internet mark once the hash matches. The macOS
binaries have an ad-hoc signature only, so Gatekeeper refuses a copy downloaded with a browser;
after checking the hash, `xattr -d com.apple.quarantine contextia-macos-arm64` lets it run.
`install.sh` downloads with curl or wget, which do not set that mark.

### Guarding an agent

Developers using AI coding agents (Claude Code, Cursor, aider, API scripts)
should route the agent through the proxy so secrets are redacted before they
leave the machine. The low-friction way is the `run` wrapper, with no manual setup:

```bash
contextia run -- claude            # redact mode (default)
contextia run --mode block -- cursor
```

Bake it into a shared alias or a project script so it is the default way people
launch their agent:

```bash
# team .zshrc / project Makefile
alias claude='contextia run -- claude'
```

For a shared egress point instead of per-laptop, run one proxy and point agents
at it with `ANTHROPIC_BASE_URL` / `OPENAI_BASE_URL`. The proxy binds loopback by
default, so a shared instance has to be told to listen on a reachable address:

```bash
contextia proxy --mode redact --port 8787 --host 0.0.0.0
#   live stats: http://<host>:8787/__contextia
```

Only do this on a network you control. Everything the agents send passes through
this process in plaintext, and the stats dashboard is served to anyone who can
reach the port. Put it behind the same access controls as any internal service;
on a laptop, leave the default and use `contextia run` instead.

### Hooks in coding agents

The hook stops a secret in the prompts, file reads and commands of Claude Code, Cursor,
Windsurf, Gemini CLI, Copilot and Codex ([AGENTS.md](AGENTS.md)). Two ways to give it to a team:

- **In the machine setup**, after installing the CLI, for each developer account:
  `contextia install claude` (and `cursor`, `gemini`, ...). This writes the user-level settings
  file of each tool. A developer can take it out again.
- **In Claude Code's managed settings**, which a developer cannot override. The file is
  `/etc/claude-code/managed-settings.json` on Linux and WSL,
  `/Library/Application Support/ClaudeCode/managed-settings.json` on macOS and
  `C:\Program Files\ClaudeCode\managed-settings.json` on Windows. Put in it the entries
  `contextia install claude` prints, naming the CLI by a path every account can run. The
  standalone binary installed for everyone is the simplest (as root:
  `curl -fsSL https://github.com/sbr0nch/contextia/releases/latest/download/install.sh | CONTEXTIA_INSTALL_DIR=/usr/local/bin sh`):

```json
{
  "hooks": {
    "UserPromptSubmit": [
      { "hooks": [{ "type": "command", "command": "/usr/local/bin/contextia hook claude", "onFailure": "block" }] }
    ],
    "PreToolUse": [
      {
        "matcher": "^(Read|Grep|Bash|PowerShell|Write|Edit|MultiEdit|NotebookEdit|read|grep|exec|write|edit|apply_patch)$|^mcp__.*",
        "hooks": [{ "type": "command", "command": "/usr/local/bin/contextia hook claude", "onFailure": "block" }]
      }
    ]
  }
}
```

  `"allowManagedHooksOnly": true` in the same file also turns off every hook developers set up
  themselves; add it only if that is what you want. Cursor has enterprise hooks too, set from
  its admin dashboard or a `hooks.json` your device management puts in place: see Cursor's
  documentation for where your version reads it, and use the entries `contextia install
  cursor` prints.

## 3. Optional: pin a team policy file

Ship a JSON file of the values/patterns your org always wants redacted (internal
hostnames, customer IDs, project code-names) and reference it everywhere:

```bash
contextia run --redact-file /etc/contextia/redact.json -- claude
```

```jsonc
// /etc/contextia/redact.json
{ "values": ["ACME-INTERNAL"], "patterns": ["CUST-\\d{6}"] }
```

## 4. Counts for your SIEM

Contextia never sends anything off the machine itself. To see across the team how often a secret
was caught, blocked or sent anyway, let the proxy write its counts to a file and let the log agent
you already run (Splunk Universal Forwarder, Elastic Agent, Wazuh, Fluent Bit) ship that file:

```bash
contextia proxy --mode redact --events-file ~/.contextia/events.jsonl
```

Each catch is one line of JSON, the proxy's own and, when the browser extension is set to mirror
its counts to this proxy (`localStatsUrl`, loopback only), the browser's too:

```json
{"ts":"2026-12-08T10:42:07.118Z","product":"contextia","version":"2.3.0","source":"browser","host":"laptop-42","user":"mrossi","site":"chatgpt.com","detector":"aws_access_key_id","action":"redact","count":1}
```

`action` is `warn`, `redact`, `block` or `leaked` (sent anyway after a warning). The line is built
from these fields only, so the value itself cannot end up in it. The file is created readable by
its owner only; rotate it with the tool you use for other logs.

Splunk, for example (`inputs.conf`):

```ini
[monitor:///home/*/.contextia/events.jsonl]
sourcetype = _json
index = security
```

No SIEM? `contextia report` reads the same file and prints what a month looks like: secrets found,
how many were blocked or redacted and how many went out after a warning, by detector and by site.

```bash
contextia report --month 2026-12 ~/.contextia/events.jsonl
contextia report --since 2026-12-01 --json ~/.contextia/events.jsonl   # for a script
```

Several machines' files can be given at once, or piped in. The report names no one unless asked
with `--per-user`: counts per person can be read as monitoring of employees, which in several
countries needs an agreement with staff representatives first. Check before using it.

## Notes

- Everything stays on-device. The proxy only forwards the agent's own request to
  the LLM API it was already calling; nothing else leaves the machine. The one
  other exception is asked for by name: `contextia scan --verify` sends each
  credential it finds to the provider that issued it, and only there, to ask
  whether it still works ([PRIVACY.md](../PRIVACY.md#the-command-line-tool)).
- This is a guardrail, not a guarantee. Rule-based detection can miss things.
  Pair it with the usual practices (secret managers, pre-commit scanning).
