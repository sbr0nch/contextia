# Browser store listings: paste-ready copy

Content for the Chrome Web Store, Microsoft Edge Add-ons, and Firefox AMO
consoles. Keep it honest. The same copy works for all three stores.

## Name
Contextia: Secret guard for AI chats

## Summary (max 132 chars)
Keeps keys, passwords and personal data out of AI chats, in what you type and the files you attach. All on your device.

## Category
Developer Tools

## Detailed description

> Do not list vendor or brand names here. The Chrome Web Store rejected v0.1.0
> under Yellow Argon (Spam and Placement) for "excessive keywords in the item's
> description", citing the roster of credential providers. Describe categories,
> not brands. The full detector list belongs in the repository.

Contextia checks what you send to an AI chat before the site gets it: what you type, what
you paste and the files you attach. All of it on your device.

What you see:
• A key, a password or a token in your message is underlined as you type. Redact it, allow it
  once, or allow it always.
• Values replaced become placeholders that say what was there, [EMAIL_1], [IBAN_2], the same
  placeholder for the same value, so the AI can still tell people apart. "Show what the AI gets"
  before you send.
• In the answer, point at a placeholder to see its value, and Ctrl+C copies the answer with your
  values back in. The values are kept in the tab's memory only, never stored, and gone when you
  close it.
• Put a value back when you do want to send it.
• Select a name, right-click, and replace it with a placeholder, or add it to your list so it is
  found in every chat. The list can also come from a CSV file of customers and projects.
• Attached files are read on your device: text files (.env, logs, configs, CSV) and Word, Excel,
  PowerPoint and OpenDocument files. Attach a redacted copy (the same file, still a Word or Excel
  file, with only the values replaced), attach it anyway, or leave it out. Images and PDFs are
  not read.
• Four modes: Warn, Auto-redact before sending, Block until resolved, or Off.

What it finds:
• Over 100 kinds of credential: cloud provider keys, source control and package registry tokens,
  payment and messaging service keys, AI provider keys, private keys, .env secrets, database
  connection strings and JWTs. Each finding says why it was flagged.
• With Personal data on: e-mail addresses, phone numbers, IBANs, card numbers, street addresses,
  and identity, tax and social-security numbers from 17 European and other countries, each
  checked by its check digit. Off unless you turn it on.
• Your own values and patterns, always redacted.
• Optionally, a text that marks itself confidential.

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

## What's new in 2.8.0 (AMO "Release notes"; Edge "What's new")

• Word, Excel, PowerPoint and OpenDocument files you attach are checked too: their text, headers,
  comments, notes and properties. The redacted copy is still a Word, Excel or PowerPoint file,
  with only the values replaced.
• Identity and social-security numbers from Austria, the Netherlands, Belgium, Poland, Sweden,
  Finland, Norway, Ireland and Portugal, German identity cards and passports, and UK NHS numbers,
  with Personal data on.
• A JWT pasted on its own (most often a live session token) and an Azure AD client secret
  without its name next to it are caught by default.

In 2.7:

• Right-click a selection to replace it with a placeholder, or to add it to your list for every
  chat.
• Names next to a title or a greeting are suggested, never replaced until you accept them.

## What was new in 2.4.2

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
Detect secrets and personal data in the AI chat composer, and in the files the
user attaches to the chat, and let the user redact, allow, or block them before
they are submitted. All processing is local to the device.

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
- contextMenus: adds "Contextia: replace with a placeholder" to the right-click
  menu when text is selected on the AI chat sites, so the user can replace a
  name or add it to their list. The selection is handled in the page; nothing
  is sent.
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
