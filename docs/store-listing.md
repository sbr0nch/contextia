# Browser store listings: paste-ready copy

Content for the Chrome Web Store, Microsoft Edge Add-ons, and Firefox AMO
consoles. Keep it honest. The same copy works for all three stores.

## Name
Contextia: Secret guard for AI chats

## Summary (max 132 chars)
Catch API keys, tokens, credentials before you paste them into ChatGPT or Claude. Local and on-device: nothing leaves your machine.

## Category
Developer Tools

## Detailed description

> Do not list vendor or brand names here. The Chrome Web Store rejected v0.1.0
> under Yellow Argon (Spam and Placement) for "excessive keywords in the item's
> description", citing the roster of credential providers. Describe categories,
> not brands. The full detector list belongs in the repository.

Contextia is a local, privacy-first guard that flags secrets in the chat composer
before they ever leave your machine.

Developers paste code, logs and configs into AI chats every day, and attach
.env files, logs and configs, and those often contain live API keys, tokens,
private keys and connection strings. Contextia catches them at the moment of
typing, pasting or attaching, entirely on your device.

What it does:
• Detects over 100 kinds of credential, covering cloud provider keys, source
  control and package registry tokens, payment and messaging service keys, AI
  provider keys, PEM private keys, .env secrets, database connection strings
  and JWTs.
• Optionally flags personal data as well: card numbers validated by checksum,
  IBANs and national identifiers. Off unless you turn them on.
• Explains why each match was flagged, so it is never a mystery.
• Underlines the offending text and offers Redact, Allow once, Allow all, or
  Allow this pattern always.
• Checks text files you attach, drop or paste into a chat before the site gets
  them, and can attach a redacted copy instead: same name, format and encoding,
  only the secret values replaced. Images, PDFs and other binary files pass
  untouched.
• Lets you add your own values and regular expressions to always redact.
• Four modes: Warn, Auto-redact before sending, Block until resolved, or Off.
• Keeps a local detections log and counters on your device. Never the secret
  value itself.

Privacy by construction:
• Nothing leaves your machine. No accounts, no servers, no telemetry, no third
  parties.
• Zero network requests by default. You may optionally mirror catch counts,
  never the secret, to a dashboard on your own machine over loopback. It is off
  unless you enable it and refuses any address that is not loopback.
• Runs only on the AI chat sites listed in the permissions. Any other site
  (Microsoft 365 Copilot, for one) is added by you in its settings, one site at a
  time, and the browser asks you before it gets access.
• Managed browsers: every setting can be set and locked by your organization's
  policy.
• Open source under the Apache 2.0 licence. Audit every line:
  https://github.com/sbr0nch/contextia

Contextia is a safety net, not a guarantee: rule-based detection can miss things,
so treat it as a guardrail, not proof that a paste is clean.

## What's new in 2.4.2 (AMO "Release notes"; Edge "What's new")

• The extension's description is now in Italian, Spanish, German and French
  too.

In 2.4.1:

• The toolbar counter now counts the secrets caught in files redacted
  automatically. Before, it could show 0 caught next to the redacted entries.

In 2.4.0:

• Attached files are checked: a .env, a log or a config you pick, drop or paste
  into a chat is read on your device before the site gets it. Attach a redacted
  copy, attach it anyway, or leave it out.
• A short welcome page on first install, with a box to try the detection on
  your own text.
• Mistral, Grok, Poe, Meta AI, Qwen and Kimi can be added in one click in the
  settings.
• A key at the end of a long line no longer takes the next line of a .env file
  with it.

Since 2.2:

• Over 100 kinds of credential, up from 80, including secrets recognised by
  their name (a password in a config line or a sentence) and keys broken up by
  a copy and paste.
• Personal data in one switch: card numbers, IBANs, phone numbers, identity and
  tax numbers (Italy, Spain, France, Germany, UK, US, India).
• Add Microsoft 365 Copilot or any other AI chat site in the settings.
• Every setting can be set and locked by your organization's browser policy.
• Highlights land on the right words in messages with several paragraphs.
• Now under the Apache 2.0 licence.

## Notes to reviewer (AMO)

Source: contextia-source-X.Y.Z.zip (the version being submitted), the same as https://github.com/sbr0nch/contextia.
Build with Node 22 or later and npm 10 or later:

    npm ci
    npm run build:engine
    cd packages/extension
    node build.mjs --firefox

dist-firefox/ is the content of the uploaded zip; only `version_name` in
manifest.json differs (it carries a build number and a time). esbuild bundles
src/ and the detection engine from packages/engine; nothing is minified.
test/no-network.test.ts fails the build if any network primitive appears in
the extension source.

## Notes for certification (Edge)

No account or login is needed. Open https://chatgpt.com (or https://claude.ai),
type `my key is AKIAIOSFODNN7EXAMPLE` in the message box: the key is underlined
and the Contextia badge appears; clicking it shows Redact and Allow. To see the
file check, save a text file named `test.env` with the line
`AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE` and attach it to the chat: Contextia
holds it and offers to attach a redacted copy. The extension makes no network
requests. Source: https://github.com/sbr0nch/contextia

## Single purpose (required field)
Detect secrets in the AI chat composer, and in text files the user attaches to
the chat, and let the user redact, allow, or block them before they are
submitted. All processing is local to the device.

## Permission justifications (required)
- storage: persist the user's settings, allow/redact lists, and a local detections
  log on the device. Nothing is synced or transmitted.
- host access (chatgpt.com, claude.ai, gemini.google.com, aistudio.google.com,
  copilot.microsoft.com, www.perplexity.ai, chat.deepseek.com): read the composer
  text, and the text files the user attaches, on these AI chat sites to scan
  them locally. No other hosts are requested. No remote code.
- optional host access (http://127.0.0.1/*, http://localhost/*): requested only if
  the user turns on the optional local stats endpoint, so the extension can post
  aggregate counts (never the secret) to a dashboard on the user's own machine.
  Loopback only; not requested otherwise.
- scripting, and optional host access (https://*/*): when the user adds another
  AI chat site in the settings (for example Microsoft 365 Copilot at
  m365.cloud.microsoft), the extension requests access to that one site and
  registers its own bundled content script there, the same one it runs on the
  built-in sites. Nothing is requested until the user adds a site; no remote code.
- storage.managed (managed_schema.json): lets an organization's browser policy set
  the extension's settings. It reads the policy only; nothing is sent.

## Data usage disclosures (store privacy form)
- Does this item collect or use user data? No data is collected or transmitted
  off the device.
- All processing is local. The optional local stats endpoint sends only aggregate
  counts (never the secret value) to a loopback address on the user's own machine,
  and only if the user enables it. No analytics, no tracking, no third parties.

## Privacy policy URL
https://contextia.dev/privacy

The same text as PRIVACY.md in the repository. If the site is down for any
reason, https://github.com/sbr0nch/contextia/blob/main/PRIVACY.md works too.

## Assets to upload
- Icon: 128×128 (packages/extension/public/icons/icon-128.png)
- Screenshots 1280×800, in `docs/store-assets/` (`npm run screenshots --workspace
  @sbr0nch/contextia-extension` makes them from the build):
  1. `1-detected.jpg`: a detection in the composer (underline + indicator)
  2. `2-review.jpg`: the panel with Redact / Allow once / Allow pattern
  3. `3-redacted.jpg`: the message after Redact all
  4. `4-popup.jpg`: the popup with counts and the recent list
  5. `5-settings.jpg`: the settings page
  6. `6-files.jpg`: a `.env` attached to the chat, held, with the choice of a redacted copy
- Chrome promo: `promo-small-440x280.jpg`, `promo-marquee-1400x560.jpg`.
- GitHub social preview and the website's og:image: `social-preview-1280x640.png` (`npm run social-preview`).

## Build to upload
- Chrome / Edge: `npm run package` → `packages/extension/contextia.zip`
- Firefox: `npm run package:firefox` → `packages/extension/contextia-firefox.zip`

## Per-store notes
- **Chrome Web Store** ($5 one-time): https://chrome.google.com/webstore/devconsole
  Fill Single purpose + per-permission justifications + data disclosures.
- **Microsoft Edge** (free): https://partner.microsoft.com/dashboard/microsoftedge
  Accepts the same MV3 `contextia.zip`.
- **Firefox AMO** (free): https://addons.mozilla.org/developers/
  Upload `contextia-firefox.zip`; source is public so review is fast.
