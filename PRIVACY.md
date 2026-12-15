# Privacy Policy

**Last updated: 2026-12-14**

Contextia detects secrets in text before you send it to an AI chat assistant or a
coding agent: a browser extension, a command-line tool with a local proxy, and hooks
for coding agents. It is designed to be private by construction.

## The short version

**Contextia collects nothing and sends nothing off your device. Everything runs
on your machine.**

By default the extension makes **zero network requests**. There are no accounts,
no servers, no analytics, no telemetry, and no third parties.

The one exception is entirely opt-in and never leaves your machine: you may point
the extension at a **local (loopback) stats endpoint**, e.g. the CLI proxy's
dashboard on `http://127.0.0.1`, so your terminal and browser detections appear
in one place. When enabled it sends only **aggregate counts** (detector type,
site, action, count; **never the matched secret value**), and only to a loopback
address; the extension refuses any URL that isn't `127.0.0.1`/`localhost`, so it
can never send off-machine. It is off unless you set it.

The command-line tool sends a credential off your machine in one case only: when
you run `contextia scan --verify` or `contextia check --verify`, each credential
found is sent to the provider that issued it, and to no one else, to ask whether
it still works. See
[The command-line tool](#the-command-line-tool).

You can check this yourself, with Wireshark, in about fifteen minutes:
[docs/VERIFY-WITH-WIRESHARK.md](docs/VERIFY-WITH-WIRESHARK.md).

## What Contextia processes

To do its job, the extension reads the text you type or paste into the chat
composer on the supported AI chat sites (ChatGPT, Claude, Gemini, Google AI
Studio, Microsoft Copilot, Perplexity, DeepSeek, and any other site you or
your organization add, such as Microsoft 365 Copilot) and scans it locally
for credential patterns. This processing happens entirely in your browser, in
memory. The text you type is never transmitted anywhere by Contextia.

When you attach a text file, or a Word, Excel, PowerPoint or OpenDocument file,
on one of those sites (by picking it, dropping it or pasting it), the extension
reads the file in your browser, before the site receives it, and scans it the
same way. If you choose "Attach a redacted copy", the copy is made in your
browser too. Contextia never sends the file or its contents anywhere; what
reaches the site is what you chose to attach. Images, PDFs and other binary
files are not read.

On first install the extension opens a local welcome page, part of the
extension, where you can try the detection on text you type. It loads nothing
from the network.

When a value is replaced with a numbered placeholder (`[EMAIL_1]`), the
extension keeps which value each placeholder stands for in the memory of that
tab, so the same value gets the same placeholder and you can see it again in
the answer. It is never written to disk and never sent, and it is gone when the
tab is closed or reloaded. "Forget them now" in the popup clears it sooner.

With personal data on, the extension also suggests words in your message that
look like names (after Herr, Frau, Monsieur or Signora, in a greeting or a
signature). It finds them with rules in your browser; nothing is sent to find
them. The names you accept with Replace, and the ones you mark "Not a name",
are kept in the same tab's memory, and go with it. A name you add with "Add to
my list" is kept with your list of names, below, until you remove it.

## What Contextia stores

Contextia stores a small amount of data **locally on your device only**, using the
browser's `chrome.storage.local` API. This never leaves your machine and is never
synced. It consists of:

- **Settings**: your selected mode, which detectors are enabled, and your
  allowlists.
- **A local detections log**: for each detection, a timestamp, the site, the
  detector type, the severity, and the action taken (flagged / redacted / allowed
  / blocked). **The matched secret value itself is never stored.**
- **Aggregate counters**: e.g. how many secrets were caught.
- **Your list of names**, if you import one or add names to it from a chat
  (customers, projects, people to replace with placeholders), and the words of
  your own that mark a confidential text. They are kept with your settings. The
  options page lists the names, each with a Remove button.
- **A copy of your organization's policy**, if your browser is managed and the
  administrator set one for Contextia, so the settings it fixes apply at once.

You can clear all of this at any time from the extension's popup or options page.

> Note: if you explicitly choose "Allow this pattern always," the value or pattern
> you allowlisted is saved in your local settings, because that is the feature you
> asked for. It still never leaves your device.

## Permissions

- **`storage`**: to save your settings and the local log on your device.
- **Host access to the supported AI chat sites**: so the extension can read the
  composer on those sites to scan it locally.
- **Optional host access to `127.0.0.1` / `localhost`**: requested only if you
  turn on the local stats endpoint, so the extension can post counts to your own
  machine. Not requested otherwise.
- **`scripting` and optional host access to other https sites**: requested one
  site at a time, only when you add a site in the settings (for example
  Microsoft 365 Copilot), so the extension can scan that site's composer the same
  way. Nothing is requested otherwise, and removing the site takes the access
  back.
- **`contextMenus`**: one right-click entry on the supported sites, "Contextia:
  replace with a placeholder", for a name you select. The name is kept in that
  tab's memory and nowhere else.

## The command-line tool

The `contextia` command (the npm package `@sbr0nch/contextia` or the standalone
binary) scans files and text on your machine. It has no accounts, analytics or
telemetry, and it makes network requests only when you run one of these:

- **`contextia proxy` and `contextia run`** forward your AI agent's own requests
  to the AI provider the agent was already calling (or to the `--upstream` you
  set), after the secrets in them have been flagged, redacted or blocked.
- **`contextia check --verify`** asks about each key that `contextia check`
  found, the same way as `scan --verify` below. Without `--verify`, `check` makes
  no request: it reads, on your computer, the chats your coding agents saved
  there, the credential files of command-line tools, SSH keys, shell startup and
  history files and the names of your environment variables, prints what it finds
  with each value masked, and changes nothing.
- **`contextia scan --verify`** (and `--only-live`, which implies it) asks, for
  each credential found, whether that credential still works. Each one is sent
  only to the provider that issued it, over HTTPS, to that provider's read-only
  "who am I" endpoint, which changes nothing in the account: a GitHub token only
  to `api.github.com`, a Stripe key only to `api.stripe.com`, and so on. The host
  is fixed in the code for each kind of credential; it is never taken from the
  text being scanned. For an AWS key pair the key ID is sent to
  `sts.amazonaws.com` and the secret key only signs the request; the secret key
  itself is not sent. Kinds of credential with no such check, and anything that
  is not a credential, are not sent anywhere. Each value is asked once, with no
  retries; a SendGrid or Mailgun key that the provider's US host rejects is asked
  once more, at the same provider's EU host. The request identifies itself as
  `contextia/<version>`. The provider sees the request the way it sees any use
  of that credential, including your IP address. The answers are printed and not
  stored. Without `--verify` or `--only-live`, `contextia scan` makes no network
  request.

`contextia hook`, `install` and `uninstall` make no network request. The hook
reads what the coding agent passes it (the prompt, the path of a file it is about
to read, the command it is about to run) and the files these name, on your
machine: the file to be read, the files a command would print, the files under a
folder a search covers. It answers the agent with the kind of secret found, its
line and a short preview that shows at most a fifth of the value (`AK…TL`),
never the value itself. `install` and `uninstall` change only the settings file
of the tool you name.

Contextia has no server: nothing is ever sent to its authors, and nothing goes to
any host other than the ones described here.

## Data sharing

None. Contextia does not collect, sell, or share any data with anyone. What it
sends off your device is only what is described above, each time at your request,
to the hosts named there.

## The website

contextia.dev is hosted by Vercel Inc. in the United States. Like any web host,
Vercel receives your IP address, the page you ask for, the time and your browser's
user agent, and keeps them in its logs for a short time to deliver the site and
protect it from abuse. They are used for nothing else and combined with nothing.
Vercel takes part in the EU-U.S. Data Privacy Framework and is bound by its Data
Processing Addendum, which includes the EU Standard Contractual Clauses. Legal
basis: a legitimate interest in running a secure website (GDPR Art. 6(1)(f)).

The site sets no cookies, stores nothing in your browser, runs no analytics and
loads nothing from other sites. Once an hour the site's server, not your browser,
asks sentrikat.com for the latest vulnerability scan of Contextia's code; nothing
about you is sent.

When you install Contextia from the Chrome Web Store, Firefox Add-ons, npm or
GitHub, those services handle your download under their own privacy policies.

## Who is responsible

Contextia is written and maintained by Denis Sota, in Switzerland. Contact him
on GitHub: open an issue, or, for anything you would rather keep private, send a
private report from the repository's Security tab
(<https://github.com/sbr0nch/contextia/security/advisories/new>).

## Your rights

You can ask what is held about you, and ask for it to be corrected or deleted, or
object to it. For the extension and the command-line tool the answer is nothing,
because nothing is sent; for the website, at most a line in Vercel's logs, kept for
a short time. Ask through the private report in the repository's Security tab
(<https://github.com/sbr0nch/contextia/security/advisories/new>). You can also complain to a data
protection authority: in Switzerland the Federal Data Protection and Information
Commissioner (FDPIC), in the EU the authority of the country you live in.

## Changes

If this policy changes, the updated version will be published in this repository
and on contextia.dev/privacy with a new "Last updated" date.

## Contact

Bugs and requests: open an issue at <https://github.com/sbr0nch/contextia/issues>.
Privacy questions and anything else you would rather not post in public: the
private report in the repository's Security tab
(<https://github.com/sbr0nch/contextia/security/advisories/new>). Security problems: see [SECURITY.md](SECURITY.md).
