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
| `personalData` | `true`: also emails, phone numbers, IBANs, cards, identity and tax numbers; `false`: never |
| `severityOverrides` | `{ "jwt": "critical" }` |
| `allowlist` | `{ "values": [...], "patterns": [...] }` never flagged, added to each person's own |
| `redactlist` | `{ "values": [...], "patterns": [...] }` always redacted: customer names, code names |
| `userAllowlist` | `false`: no Allow buttons, and each person's own allow list is ignored |
| `signature` | `true` or `false`: the one-line "redacted by Contextia" note |
| `localStatsUrl` | a loopback URL for the catch counts (see section 4); anything else is ignored |
| `extraSites` | more sites to watch: `["m365.cloud.microsoft", "chat.example.com"]` |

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
  the LLM API it was already calling; nothing else leaves the machine.
- This is a guardrail, not a guarantee. Rule-based detection can miss things.
  Pair it with the usual practices (secret managers, pre-commit scanning).
