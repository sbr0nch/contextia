# Changelog

## v2.8.0

- Extension: Word, Excel and PowerPoint attachments (.docx, .xlsx, .pptx and their template and
  macro kin) and OpenDocument ones (.odt, .ods, .odp) are checked like a text file. Read: the
  paragraphs, headers and footers, footnotes, comments and their authors, tracked deletions,
  field codes, text boxes, slide notes, a workbook's text cells, chart labels, the document's
  properties and the targets of links. Not read: numbers stored as numbers in a workbook, text
  inside images, and files embedded in the document. In Auto-redact, or with "Attach a redacted
  copy", the copy is the same kind of file with placeholders where the values were; everything
  else in it (images, styles, fonts) is copied as it was, and the picture of the first page some
  programs save with the file is replaced with a blank one. Files up to 50 MB are checked.
  Nothing is uploaded: the file is unpacked in the browser.
- Extension: a file whose redacted copy cannot be made is not attached, and the panel says so.
- Engine: 11 more national ID numbers, each with its check digit verified (a German ID card
  number when it is written with one, as on the card's machine-readable line): Austria's social
  insurance number, the Dutch BSN, the Belgian national register number, the Polish PESEL, the
  Swedish personnummer, the Finnish HETU, the Norwegian fødselsnummer and D-number, the Irish
  PPS number, the NHS number, the German ID card number and the Portuguese NIF. Most need their
  name nearby ("BSN", "PESEL", "NHS number"); the HETU and the Belgian number as printed on the
  card are found anywhere. All are off by default and part of the personal-data switch. The
  check digits agree with python-stdnum on 1,200 numbers (all but the German ID card, which it
  does not have), and nothing is reported in about 100 MB of third-party source code.
- Store listing: the description says what the extension does with personal data and files,
  in the five languages.
- The benchmark numbers are unchanged: 119 of 122 secrets by default, one false alarm.

## v2.7.1

- Engine: a JWT on its own is reported by default (as a warning). One pasted into a chat is most
  often a live session or API token. Left out: a token that has expired, Supabase's anon key,
  which is public by design, and strings that only look like a JWT (no JSON inside).
- Engine: an Azure AD (Entra ID) client secret is reported without its name next to it, when its
  `Q~` shape holds a random value. Before, it needed `client_secret`, `azure` or similar nearby.
- Engine: with personal data on, the part before the @ of a link's host
  (`https://KEY@o1.ingest.sentry.io`, `postgres://user:pass@host`) is no longer reported as an
  email address. An address later in a link (`?to=anna@example.com`) still is.
- Default detectors catch 119 of the 122 secrets in the benchmark, up from 117, with the same one
  false alarm ([docs/COMPARISON.md](docs/COMPARISON.md)).

## v2.7.0

- Extension: "Add to my list" next to a suggested name. The name is replaced now and kept in
  your list of names, so every chat replaces it from then on; a shorter way of writing it
  ("Keller" for "Anna Keller") keeps the same placeholder. The list stays in the browser's
  storage, like an imported CSV.
- Extension: the options page shows your list, newest first, with Remove for each name.
  Importing a CSV now adds to the list instead of replacing it; Clear list empties it.

## v2.6.0

- Engine: Swiss and DACH personal data. `swiss_ahv` (AHV/AVS numbers, with the EAN-13 check
  digit), `swiss_uid` (CHE company numbers, with the mod-11 check digit), `dach_phone` (phone
  numbers from Switzerland, Liechtenstein, Germany and Austria, as people write them),
  `street_address` (street and number, with the postcode and town that follow), `ip_address`
  (public IPv4 and IPv6) and `url`. All are off by default; the first five are part of the
  personal-data switch.
- Engine: a card number must start with 2 to 6, and the whole run of digits is read, so a phone
  number written with 0041, an AHV number or a QR-bill reference is no longer taken for a card.
- Engine: pseudonymization. `Pseudonymizer` replaces what is found with numbered placeholders
  that say what it was (`[EMAIL_1]`, `[IBAN_2]`, `[GITHUB_TOKEN_1]`), the same one for the same
  value however it is written, and can put the values back. `parseDictionaryCsv` and
  `dictionaryFindings` read a list of customers, projects and people and find them in any case,
  with umlauts written either way and, if asked, with a typo. `classify` scores how confidential
  a text says it is, with the words behind the score.
- Extension: found values are replaced with numbered placeholders (Settings, Pseudonymization;
  switch it off for `⟨redacted:type⟩`). Which value stands behind each one stays in the tab's
  memory. A CSV list of names can be imported, and a message that says it is confidential can be
  flagged (off by default; Block mode stops it). Activity counts what was caught by kind. The
  policy can set all of it (`pseudonyms`, `dictionary`, `confidential`, `confidentialTerms`).
- Extension: before sending, the panel shows the message as the AI will get it, lists the
  placeholders already in it with a Put back button, and a name it missed can be selected and
  replaced with a right-click ("Contextia: replace with a placeholder", in that tab). The new
  `contextMenus` permission carries no install warning.
- Engine: `nameHints` suggests names by rules, without a language model: after a title (Herr,
  Frau, Monsieur, Signora, Mr), after a greeting, under a closing, after a header label, a common
  first name or surname next to a capitalised word, the name an e-mail address spells, and the
  words before a legal form (AG, SA, Sagl, GmbH). `hintEntries` and `linkNames` give the ways one
  name is written ("Frau Keller", "Anna Keller") one placeholder. Nothing is replaced on its own.
- Extension: with Personal data on, the panel lists possible names, underlined in the message,
  with Replace, Replace all and Not a name.
- Extension: the values come back on this computer only. Pointing at a placeholder in the answer
  shows its value on a card the page's scripts cannot read, Ctrl+C copies the text with the values,
  and the toolbar popup lists the tab's placeholders and restores a pasted answer. The page itself
  keeps the placeholders. Setting "Show and copy the real values", policy field `restore`.
- Docs: [docs/VERIFY-WITH-WIRESHARK.md](docs/VERIFY-WITH-WIRESHARK.md), how to check with
  Wireshark that only placeholders leave and that the extension contacts no one else.
- CLI: `contextia proxy` and `contextia run` take `--dictionary names.csv`.
- A made-up test set in German, Italian and English, and edge cases written before the
  detectors: `npm run bench:pii` prints precision and recall by kind. See
  [docs/PSEUDONYMIZATION.md](docs/PSEUDONYMIZATION.md), which also says what this does not do.

## v2.5.0

- CLI: `contextia check` lists the keys an AI has already seen: it reads the chats Claude Code,
  Codex, Gemini CLI, Copilot CLI, VS Code chat and Cursor keep on this computer and reports each
  key that was in a message sent to the model or written by it, with the agent, the number of
  chats and the last date. A prompt a hook blocked is not counted. It also lists the keys an
  agent can open outside any project (the credential files of over 30 command-line tools, SSH keys
  without a passphrase, keys in shell startup and history files, and the names of environment
  variables that hold one) and which agents have the hook. Values are masked and nothing is
  sent; `--verify` asks each key's own provider whether it still works, `--json` is for scripts,
  and `contextia check export.zip` reads a chatgpt.com or claude.ai export. See
  [docs/CHECK.md](docs/CHECK.md).
- Engine: 12 words in the order of the BIP39 list (a library's copy of the list) are no longer
  reported as a wallet recovery phrase when their checksum happens to pass.
- Hooks: BIP39's own test phrases (`abandon ... about`, `legal winner thank year ...`,
  `zoo ... wrong`) are treated like AWS's documentation keys: they do not stop a read or a
  command. A prompt is still checked for them.

## v2.4.2

- CLI: `contextia install` with no tool finds the coding agents that have run on this computer
  (Claude Code, Cursor, Windsurf, Gemini CLI, GitHub Copilot, Codex), installs the hook for each
  and names the ones it did not find. `contextia uninstall` with no tool takes the hook out
  wherever it is. Naming tools works as before.
- CLI: `contextia help` is one short page with what most people need. `contextia help all` has
  every command and option, as `contextia <command> --help` does.
- README: coding agents come first, with the two commands they need and how long a check takes.
- Extension: its description is in English, Italian, Spanish, German and French, so the Chrome
  Web Store can show the listing in those languages.
- Privacy policy: who is responsible and how to reach them on GitHub, how the website is hosted,
  and your rights.

## v2.4.1

- Extension: in Auto-redact, a file with secrets was counted as redacted but not as caught,
  so the popup showed "0 secrets caught" next to its redacted entries. The two writes went
  out together and the second overwrote the first; they are now written one after the other.

## v2.4.0

The first npm release since 2.0.3: 2.1.0, 2.2.0 and 2.3.0 (notes below) were prepared but never
published to npm, so 2.4.0 contains them as well as the changes listed here.

**Coding agents and editors**

- `contextia install <tool>` adds a local hook to Claude Code, Cursor, Windsurf, Gemini CLI,
  GitHub Copilot (CLI and the VS Code agent) or OpenAI Codex, and `contextia uninstall <tool>`
  takes it out. The hook (`contextia hook <tool>`) checks each prompt, each file the agent is
  about to read and each command it is about to run, and stops one that holds a secret with the
  kind of secret and its line, never the value. `--project` limits it to one repository and
  `install --list` shows what is installed where. Install keeps everything else in the tool's
  settings file, changes nothing when run twice, and refuses a file that is not valid JSON.
- A command that prints a file holding a secret is stopped like a read of that file: `cat .env`,
  `head`, `tail`, `sed`, `Get-Content` and the like, and also `< .env sort`, `while read ... <
  .env`, `f=.env; cat $f`, `for f in *.env; do cat "$f"; done`, `find -exec cat`, `| xargs cat`,
  `cp .env x && cat x`, `eval`, `bash -c`, `echo 'cat .env' | bash`, `pushd`/`popd`, `$(git
  rev-parse --show-toplevel)/.env`, a process substitution, a shell function, a `python -c` or
  `node -e` one-liner that opens the file, an awk or sed script that reads it, `git show
  HEAD:.env` and `docker compose config`. A program that opens the file itself is not followed;
  `--strict` (or CONTEXTIA_STRICT=1) checks every file a command names.
- `grep`, `rg`, `git grep` and the agents' own search tools are stopped only when a line they
  would print holds a secret: a line the pattern matches, or one of the context lines `-A`, `-B`
  and `-C` add, in a file or under a folder. They are checked over the files they would search:
  their `--include`, `--exclude`, `--exclude-dir`, `-g`, `-t` and `-T` filters and the search
  tools' `glob` and `type` are followed, `git grep` reads the files git tracks and `rg` leaves
  out what `.gitignore` lists. Claude Code's `Grep` in its default mode prints file names only
  and is not checked. A search under a folder too large to check in about two seconds (more than
  20,000 files or 512 MB) is blocked, with a message that asks for a narrower folder or for file
  names only (`-l`).
- `contextia scan <folder>` leaves out the files a `.contextiaignore` lists, and says on stderr
  how many. A file named on the command line is still scanned.
- Keys printed in provider documentation (AWS's `AKIAIOSFODNN7EXAMPLE` pair, Stripe's published
  test key, jwt.io's sample token) and placeholders written in a key's shape
  (`AKIAXXXXXXXXXXXXXXXX`) do not stop a read or a command: a README full of them stopped one action in three in a hands-on review. A prompt
  is still checked for them.
- Copilot cannot block a prompt from a hook, so there the prompt is redacted instead and tool
  calls are blocked.
- A `.contextiaignore` file at the top of the repository lets an agent read the files it names.
  The hook stops the agent from writing that file, from changing the hooks in its own settings
  (`.claude/settings*.json`, `.cursor/hooks.json` and the others) or removing the folder that
  holds them, and from uninstalling, emptying or replacing Contextia's program, by the direct ways
  and the usual disguises; other settings in those files can still be edited.
- A block says the kind of secret with a masked preview (`AK…TL`), the line, where to allow the
  file, and `contextia scan --explain` to see why.
- `install --list` reports a hook whose command names a file that is gone, and exits 1;
  `uninstall` at user level says when the hooks are in the project; `--project` warns that the
  file names paths on this computer and must stay out of commits.
- The Claude Code plugin now also stops Claude from reading, searching or editing a file that
  holds a secret, a prompt that names one with `@`, and a shell command that prints one or has
  a secret written in it.
- What each tool can block and what a hook cannot see: docs/AGENTS.md.

**CLI**

- `contextia scan --verify` asks the provider that issued each key found whether it still works,
  at that provider's read-only "who am I" endpoint, and marks it live, not live or unknown: 26
  providers, AWS through a signed STS GetCallerIdentity. `--only-live` lists live keys only and
  exits 1 only when one is. Nothing is sent without the flag, and each key goes only to its own
  provider (PRIVACY.md has the details).
- A single-file `contextia` with Node.js built in, for Linux (x64, arm64), macOS (arm64, x64)
  and Windows (x64), is attached to each release with `install.sh` and SHA256SUMS:
  `curl -fsSL https://github.com/sbr0nch/contextia/releases/latest/download/install.sh | sh`.
- `scan --verify` read AWS's answer only as XML; an answer in JSON left every AWS key unknown.
  Both are read now, and XML is asked for.
- `scan` reads UTF-16 files (as PowerShell and Notepad save them) instead of skipping them as
  binary.
- `contextia proxy --reversible` restores values while the reply streams, instead of holding the
  whole reply: each value comes back as soon as its placeholder is complete, in Anthropic, OpenAI
  (chat and responses) and Gemini streams, text and tool-call arguments alike. Run with Claude
  Code against the live API. The same value gets the same placeholder throughout a request; with
  a new one each time, the model took its own earlier tool call for a different value and wrote a
  file again.
- A secret found by its format and by its name on the same characters is reported once, under
  its format's name, in plain and JSON output, the hooks and the proxy. It was reported twice
  everywhere but the styled view.

**Browser extension**

- Text files you pick, drop or paste into a chat are checked before the site gets them. With a
  secret in one, Warn asks: attach a redacted copy (same name, type and encoding, only the
  values replaced), attach it anyway, or leave it out. Auto-redact attaches the copy and says
  so; Block offers only the copy. Images, PDFs and other binary files pass untouched, with no
  delay. Files up to 10 MB are checked; a larger text file is attached with a note that it was
  not checked, or not attached in Block mode.
  In Firefox a held paste cannot be handed on, so a pasted file, once checked, is pasted again;
  its redacted copy goes in by dropping the file or using the site's attach button.
- A short welcome page on first install (not on updates, and not when an administrator
  deployed the extension), with a box to try the detection on your own text.
- Mistral, Grok, Poe, Meta AI, Qwen and Kimi are suggested in the settings, one click each.

**Detection**

- A key shorter than its usual format, at the end of a long line, looked cut off by a wrap, and
  the next line was joined to it. In a .env file that next line was `NEXT_NAME=value`, so the
  finding ran over several lines and `contextia redact` removed the variable names after it. A
  line with an `=` inside it is now never read as the rest of a key.

## v2.3.0

Not published to npm on its own; its changes ship there in 2.4.0.

**Licence**

- Contextia is released under the Apache License 2.0 from this version: the same freedom to
  use, change and ship it, with a patent grant, and whoever passes it on keeps `NOTICE` with it.
  Earlier versions were released under MIT and stay under it. Both npm packages and the
  extension now ship `LICENSE` and `NOTICE`.

**CLI: a report without a SIEM**

- `contextia report [files...]` reads the lines `--events-file` writes (or stdin) and prints what
  was found, blocked, redacted and sent after a warning, per source, by detector and by site.
  `--month YYYY-MM`, `--since` and `--until` pick the days (UTC); `--json` is for scripts. A
  browser catch is counted once: the extension writes one line when a secret appears and another
  for what happened to it, and the report keeps the two apart. People are named only with
  `--per-user`, since counts per person can be read as monitoring of employees.

**Detection: what a side-by-side run with gitleaks and TruffleHog found**

- About one WordPress salt in ten was missed: they are 64 random characters with punctuation, and
  one that starts with `[` or holds `%(` looked like a template. The eight WordPress key and salt
  names (`AUTH_KEY` to `NONCE_SALT`) with a 64-character value of mixed characters are now
  reported; the sample file's "put your unique phrase here" is not.
- A Stripe test-mode key made of filler (`sk_test_` and a row of `x`, as in a `.env.example`)
  is no longer reported.
- `docs/COMPARISON.md` and `bench/`: Contextia, gitleaks and TruffleHog on the same generated
  corpus (122 secrets, 14 pieces of personal data, 41 look-alikes), with the caveats. The corpus
  was corrected first where it was unfair to the others: OpenAI keys now carry `T3BlbkFJ`,
  Hugging Face tokens are letters only, and private keys, the PuTTY file and the age identity are
  real key material made from the seed.

**Extension**

- The badge on a blocked send reads "Blocked" beside the Contextia mark, without the lock emoji.

**For a security or procurement review**

- Each release attaches a CycloneDX SBOM per shipped package (engine, CLI, extension), written by
  `npm sbom` from the lockfile with the package as its subject and under its published name
  (`scripts/sbom.mjs`; npm alone names the private repository root and the folders). They show
  what was already true: nothing from third parties is shipped.
- `docs/PROCUREMENT.md`: what each part reads, stores and sends, the browser permissions, the
  supply chain, the testing, and the facts a privacy impact assessment asks for.
- `SUPPORT.md`: where to ask, what is supported, and what happens if the project stops.

Detection gaps found by planting 137 realistic secrets (random values in the shapes people paste:
config files, curl commands, connection strings, vendor tokens, key files, personal data, plain
sentences) and counting what the default configuration caught: 46 of 137. Every addition below was
also run over 413 MB of third-party code (37,672 files: this repository's `node_modules`, the Python
standard library, the Google Cloud SDK, npm and Ruby libraries), where a real credential is not
expected, and compared finding by finding with the previous build.

**Engine: new vendor formats** (default on, critical; 0 new findings on the 413 MB)

- OpenAI service-account and admin keys (`sk-svcacct-`, `sk-admin-`, `sk-None-`), Slack app-level
  (`xapp-`) and refresh (`xoxe-`) tokens: added to the existing detectors.
- `gitlab_token`: deploy, runner, CI job, trigger, feed, incoming mail, agent, OAuth and SCIM tokens
  (`gldt-`, `glrt-`, `glcbt-`, `glptt-`, `glft-`, `glimt-`, `glagent-`, `gloas-`, `glsoat-`, `glffct-`).
- Incoming webhook URLs that post as you: `discord_webhook`, `teams_webhook`.
- AI services: `pinecone_key`, `deepseek_key`.
- Hosting and tooling: `netlify_token`, `bitbucket_token` (`ATBB`, `ATCTT`), `heroku_token`
  (`HRKU-`), `grafana_cloud_token` (`glc_`), `sentry_org_token` (`sntrys_`).
- Cloud identity: `google_oauth_token` (`ya29.` access and `1//0` refresh tokens), `azure_sas_key`
  (`SharedAccessKey=`), `firebase_fcm_key`, `mapbox_secret_token` (`sk.eyJ`), `notion_legacy_token`
  (`secret_`), `braintree_token` (`access_token$production$`).

**Engine: secrets found by their name, not their shape** (default on, critical)

Most of what was missed had no vendor prefix: a password in a config file, a token in a header,
a key in a URL. Seven detectors read the name a value is given, then judge the value (not a
placeholder, template, path, URL, variable, constant, member chain, number, documentation example
or a value that names itself; tokens need 16 characters, passwords 8).

- `secret_assignment`: JSON, YAML, code (`const apiKey = "..."`, `api_key="..."` as a keyword
  argument, `token := "..."`, `client_secret => "..."`), Java properties, ADO.NET connection
  strings (`;Password=...;`), PHP `define()`, XML elements and .NET `<add key value>`. Spacing and
  spelling are tolerated: `API_KEY = value`, `password : value`, `api key: value`,
  `pass word: value`.
- `http_auth_header`: `Authorization` and `Proxy-Authorization` with any scheme (Basic is decoded
  and must hold `user:password`), and named headers such as `X-API-Key`, `X-Auth-Token`,
  `PRIVATE-TOKEN`, `Ocp-Apim-Subscription-Key`.
- `url_credential_param`: `?api_key=`, `&access_token=`, `#access_token=`, `client_secret=`,
  `password=` in a JDBC URL, Azure SAS `sig=`, S3 `X-Amz-Signature=`.
- `password_in_text`: a password written in a sentence, in Italian, English, Spanish, French,
  German, Portuguese, Dutch, Polish and Swedish ("la password del server è ...",
  "contraseña: ...", "Passwort: ...").
- `pgp_private_key`, `private_key_partial` (a PEM key pasted without its END line) and
  `putty_private_key`.

New findings on the 413 MB, before tuning and after: about 300, then 12. The 12 left are
realistic values in tests and documentation: a password in a gcloud example (4), a refresh token
in a Kubernetes test (5), signed URLs in boto tests and AWS docs (3). Each filter that removed the
rest has a fixture.

**Engine: personal data** (warning, off by default, like the other PII detectors)

- `iban` also reads an IBAN printed in groups of four (`IT60 X054 2811 1010 0000 0123 456`), with
  spaces or the no-break spaces a PDF gives; groups that follow it are dropped until the checksum
  holds.
- `italy_codice_fiscale`: checked with its check letter, a real day of the month (women's +40)
  and omocodia (digits written as letters).
- `italy_partita_iva`: Luhn check digit and a real provincial office code, after its label
  (P.IVA, Partita IVA, VAT number) or in the VIES form `IT` + 11 digits.

With every detector on, these three add no finding on the 413 MB.

**Engine: secrets as they arrive after a copy and paste** (default on)

A secret copied from a chat, a PDF, a terminal or a web page is often not the string that was
typed. The engine now also reads the text the way it was meant, and reports what it finds at the
right place in the original:

- Invisible characters (zero-width space, joiner and non-joiner, soft hyphen, word joiner, BOM)
  are dropped, full-width letters and digits are read as ASCII, and curly quotes and no-break spaces
  are read as straight quotes and spaces when they are near a word that names a secret.
- A vendor token split after its prefix (`sk- proj-...`, `ghp_` then a line break), wrapped by a
  terminal at 60 columns or more, or continued with a backslash and a line break is read whole.
- Base64 and URL-encoded values are decoded once and read for keys, tokens, passwords and
  connection strings; a finding says it was encoded (`OpenAI API key (base64-encoded)`).
  Decoding stops at 256 KB per text.
- `base64_credentials` (critical): a base64 `user:password` pair under a name that says what it is,
  as in Docker's `config.json` (`"auth": "..."`) and `.npmrc` (`_auth=`).
- `secret_assignment` reads a Kubernetes Secret's base64 value and no longer takes a sentence's
  full stop as part of the value.

Each reading only looks again at the text around what it changed; on prose, code and minified
bundles a scan takes about 1.5 to 2.5 times as long as in 2.2.0, and no detector grows faster than
the text (keyword-dense prose: 1.5 s per MB in a first version, 80 ms now).

All of the above, on the corpus: 99 or 100 of 137 caught by default (46 before), 24 to 26 more with
opt-in detectors, 12 or 13 missed. The misses were formats not covered yet (Slack webhook URLs,
Supabase, Docker Hub, Doppler, 1Password, ElevenLabs, Vercel, Okta and others: added below), values
only a corpus generator makes (an AWS key id outside base32), and documentation hosts such as
example.com, which are skipped on purpose.

**Engine: more formats, and a name that confirms a shape** (default on, critical)

- Formats with a fixed prefix: `slack_webhook`, `langsmith_key`, `supabase_key`, `dockerhub_token`,
  `doppler_service_token`, `onepassword_service_token`, `vercel_token` (`vcp_`, `vci_`).
- `session_cookie`: a session or auth cookie in a `Cookie:` or `Set-Cookie:` header or a curl
  `-b`/`--cookie`; only the value is redacted, and analytics and consent cookies (`_ga`, `_gid`,
  `OptanonConsent` and the like) are left alone.
- `seed_phrase`: a wallet recovery phrase of 12 to 24 BIP39 words, numbered or not, confirmed by
  its checksum (SHA-256 in the engine, no dependency).
- Shapes too common to trust alone, reported only with the vendor's name within 120 characters
  before or 60 after: `azure_ad_client_secret` (`Q~`), `elevenlabs_key`, `cohere_key`,
  `stripe_test_key` (warning), `ethereum_private_key` (64 hex next to "private key", "wallet",
  "mnemonic" and the like), `azure_devops_pat` (the 84-character `AZDO` form needs no name) and
  `okta_token` (`SSWS 00...` needs none).
- Not added: a Sentry DSN. It is meant to sit in a public web page (it only lets a client send
  events), so flagging it would teach people to ignore the warning.

**Engine: fewer false alarms**

- `url_credential_param` skips a signed URL that has already expired (`X-Amz-Date` plus
  `X-Amz-Expires`, `Expires=`, Azure SAS `se=`, Google `X-Goog-Expires`): the signature no longer
  opens anything. The engine reads no clock, so "expired" means before 1 November 2026, a date
  each release moves forward; anything later is still reported.
- `env_secret` no longer reads `PWD=` and `OLDPWD=` (the shell's directories, in every `env` dump)
  as passwords.

**Engine: personal data in one switch** (warning, off by default)

- European identity numbers with their check characters: `spain_dni` (DNI and NIE),
  `france_nir` (with the Corsican 2A and 2B), `germany_steuer_id` (next to its name), and for Italy
  `italy_id_card` (carta d'identità, next to its name) and `italy_phone` (`+39` always, a mobile
  number next to a word for phone).
- `PERSONAL_DATA` lists the personal-data detectors (emails, phone numbers, IBANs, cards, identity
  and tax numbers of Italy, Spain, France, Germany, the UK, the US and India); the CLI's
  `--personal` and the extension's "Personal data" switch turn them all on at once.

Measured again: 0 new findings from the default detectors on the 401 MB of third-party code
(36,075 files), and the 3 old ones from expired signed URLs gone. With every detector on, one
new finding: a valid NIE printed as an example in AWS documentation. On the corpus, 110 of 137
caught by default, 18 more with opt-in detectors, 9 missed: an AWS key id outside base32 (2, only a
generator makes them), three values whose checksum does not hold (not real numbers), and four bare
values that are reported once their name is next to them. Scanning prose and code takes 10 to 25%
longer than before these additions.

**Pre-commit and CI**

- `.pre-commit-hooks.yaml`: hooks `contextia` (fetches the CLI with npx) and `contextia-system`
  (the one installed). A commit that adds a secret stops, with the file and line.
- `action.yml`: a GitHub Action (`uses: sbr0nch/contextia@v2.3.0`) that scans the files a push or
  pull request changed and turns each finding into an annotation on its line, never with the
  value. `all: true` adds the warning detectors.
- `contextia scan` skips a file named on the command line that is binary (a NUL byte in its first
  8,000 bytes), as a hook passes images and archives by name.

**Proxy: counts for a SIEM**

- `--events-file <path>` (with `proxy` and `run`) appends every catch, the proxy's and the browser
  extension's, as one JSON line: time, host, user, site, detector, action, count. Never the value.
  A log agent (Splunk, Elastic, Wazuh, Fluent Bit) ships the file; Contextia itself still sends
  nothing anywhere. See docs/DEPLOYMENT.md.

**Browser extension: managed by policy**

- Every setting can be set by the administrator's policy (Chrome and Edge through
  `3rdparty.extensions`, Firefox through `policies.json`): mode, detectors, personal data,
  severities, allow and redact lists, whether people may allow a finding at all, the redacted-by
  note, the local dashboard URL, and more sites to watch. A field the policy sets is shown as
  "Set by your organization" and cannot be changed. Before, only the dashboard URL was read, and on
  Chrome not even that: the manifest had no `managed_schema`, which Chrome needs to pass a policy
  on. Tested with a real policy file in Chromium and in Firefox 161.
- The browser's first read of a policy can take five seconds, so nothing waits for it: the service
  worker reads it and keeps a copy that the pages and the composer script read at once.
- More sites: a "Sites" card adds Microsoft 365 Copilot (m365.cloud.microsoft) in one click, any
  other AI site by host name, and the sites the policy names. Each is granted by the browser
  (optional host permission) and the composer script is registered for exactly those; the built-in
  list does not grow, since a new built-in site makes Chrome disable the extension on update until
  the person accepts. Microsoft 365 Copilot has not been tried with a live work account.
- A "Personal data" switch in the detector list.

**Engine: fix**

- `secret_assignment` cut an unquoted value at `&`, so `password: Tr0ub&4dor` was redacted to
  `⟨redacted⟩&4dor` and the rest of the password went out. A bare value now keeps its `&`, and
  ends only at an `&` that starts another `name=`, as in a URL fragment.

- When a format detector and a name-based one (`env_secret`, `secret_assignment`,
  `http_auth_header` and the like) cover the same value, the placeholder now takes the format's
  name: `⟨redacted:openai_key⟩` instead of `⟨redacted:http_auth_header⟩`. What is redacted does
  not change, only the label the assistant sees.

**CLI**

- `contextia scan` at a terminal groups findings by file, shows each on its own line with the value
  masked and highlighted, lists a value once under its most specific name, and ends with what to
  run for a clean copy. Pipes, files, CI and `NO_COLOR` get exactly the lines they got before;
  `FORCE_COLOR=1` asks for the styled view anywhere.
- The proxy's start banner, its one line per request (`redacted`, `BLOCKED`, `flagged`) and
  `contextia run`'s banner are styled the same way at a terminal. The stats page at
  `/__contextia` uses the site's palette.
- `docs/tapes/`: VHS recordings of `scan`, a messy paste and the proxy, rendered to GIF and MP4 in
  `docs/media` with `npm run media:cli`.

**Browser extension**

- Highlights in a composer with more than one paragraph landed on the wrong characters. The engine
  scans the composer's `innerText`, where blank lines between paragraphs are collapsed; the
  highlights were placed on the raw text nodes, so every paragraph after the first shifted. Spans
  are now mapped across whitespace differences (`align.ts`) before they are drawn.
- One value reported twice ("AWS access key ID" and "Secret in KEY=value" on the same span) now
  shows once, as the specific finding (`dedupe.ts`).
- New look, matching contextia.dev: white sheets with an ink border instead of dark frosted
  glass, system fonts instead of Inter, acid yellow for "found" (highlighter, the badge, Redact
  all), vermilion only for blocked and critical, square corners. The blocked banner sizes to its
  text instead of wrapping into three lines on a phone. Store images regenerated from the build
  (`npm run screenshots`), on a light, neutral chat page.

## v2.2.0

Contains everything in v2.1.0 below and the changes after it. The `v2.1.0` tag and GitHub release
exist, but 2.1.0 was never published to npm (the last npm version before this one is 2.0.3) and the
version fields in that tag still said 2.0.4. 2.2.0 was not published either: it ships inside 2.3.0. The
changes after 2.1.0 were found the same way: by running each surface as a user does, in real
browsers and on Windows and macOS. Every fix has a test that fails without it.

**Proxy**

- Redact parsed the body and wrote it out again, which is not a faithful copy: `9007199254740993`
  became `9007199254740992`, `1.10` became `1.1`, a repeated key was dropped. The edit is now made
  on the text the client sent (a reader that agrees with `JSON.parse` on 80,000 random and mutated
  documents), so a body with nothing to redact is forwarded byte for byte. A secret used as an
  object key was never read; keys are scanned, blocked and redacted. A key that appears twice hides
  nothing: `JSON.parse` keeps the last value and another parser the first, so every occurrence
  is scanned (and redacted), in every mode. A first version of this refused such a body in Block
  mode but forwarded it unscanned in Redact and Warn.
- A 300 MB body took the proxy to 1,268 MB: it was read whole, with no limit. A body over 64 MB is
  answered 413 without being forwarded (peak memory for the same 300 MB: 130 MB), and the scan cap
  goes from 5 MB to 32 MB, so a 6 MB image request is no longer refused in Block mode. Decompression
  stops at the same cap. After a 413 the rest of the body is read and dropped (for at most 30 s),
  because on Windows and macOS the client otherwise saw a reset instead of the answer.
- `--reversible` did not restore a placeholder that a streamed reply cut across deltas
  (`⟨cx`, `:1`, `⟩`): the client received the placeholder. The text deltas are now joined
  per field before restoring, also in a tool call's `partial_json` (restored with the extra layer
  of escaping its text needs) and after a byte order mark. Tested with a stand-in streaming server,
  not a live model. The reply is still held until it is complete.
- An unreachable upstream was answered with `TypeError: fetch failed`; the reply now names the
  upstream and the cause (`ECONNREFUSED`).

**Engine**

- `env_secret` took seconds on keyword-dense text with no `=` (`AUTHAUTH...`: 3.3 s at 80 KB, quadratic):
  the name around the keyword is now bounded to 64 characters.
- `env_secret` only saw an assignment at the start of a line, so `OPENAI_API_KEY=sk-... python app.py`,
  `docker run -e DB_PASSWORD=...` and a secret in a sentence went unseen (found by wrapping every
  detector's fixtures in 15 real contexts: 32 of 3,015 failed, all this one). An UPPER_CASE
  assignment is now read in the middle of a line too; a lower-case key still needs a line start
  (case-insensitive it flagged 144 minified-code fragments in 3,311 files of `node_modules`; as
  built, none). A shell variable (`$NAME`), a regular expression literal and a mid-line value holding
  brackets, braces, commas or semicolons (a minified bundle) are not values.

**CLI**

- `contextia proxy` on a port that is taken crashed with `Unhandled error event`. It says the port
  is in use (or not allowed) and exits 1.

**Claude Code plugin**

- The block could be lost: the hook called `process.exit()` right after writing, and on a pipe
  written asynchronously the message never left the process and the prompt went through. It now
  exits from the write callback.

**Browser extension**

- A send from a form that holds several editors (a system prompt and a message box) was judged on
  the first editor only. It now judges every editor in the form.
- With two editors on the page (the composer, and the box that opens to edit a sent message)
  a send was judged on the first one: a secret in the edit box went through in Block mode, and
  a clean edit box was stopped for a secret sitting in the other. The editor is now taken from
  the event.
- Accessibility, measured with axe-core and the keyboard: the popup had no title or landmark and
  a mode menu with no name; the settings page had 85 unlabelled checkboxes; the in-page
  indicator was a `div` with no role or keyboard use; its panel went grey on a white page and
  its small text measured 1.6:1 (4.5:1 is the minimum). It is now a button that opens a dialog
  from Enter or Space, the panel is nearly opaque, and a blocked send is announced (role=alert).
- In Block mode an Enter pressed on Contextia's own indicator or on "Redact all" was read as a
  send and stopped, so a keyboard user could not resolve a block.
- When the browser's storage could not be read the popup spun forever and the settings page
  stayed blank with an uncaught error. Both now say so and offer "Try again".
- Seen in a real Firefox: a white scrollbar track inside the dark detector list, and the
  findings panel's title crowding its buttons. Fixed (dark scrollbars, a 320 px panel).

**Build and checks**

- A `Release` workflow publishes the two npm packages (trusted publishing, no stored token), builds the
  Chrome and Firefox zips and the source zip AMO asks for, and attaches them to the GitHub release;
  `npm run check:versions` fails when the five version fields, or a tag, disagree. `RELEASING.md`.
- `npm run test:pack` runs on Windows (it ran the installed CLI through npm's shell shim).
- Browser checks in CI: `test:a11y` (axe-core, keyboard), `test:states` (every screen in 18
  states at phone and desktop widths, with a fingerprint of each picture) and `test:firefox`
  (the extension installed in a real Firefox, driven with real key presses).
- A `Platforms` workflow runs the CLI, proxy and hook checks on Windows and macOS, Node 20 and 22;
  a scheduled `Mutation` workflow (`scripts/mutation.mjs`) scores the unit tests on the engine,
  proxy, core, JSON reader and the extension's pure modules.

**Behaviour that changes**: Block accepts bodies up to 32 MB (it refused anything over 5 MB) and a
request over 64 MB is answered 413;
`env_secret` finds more (upper-case assignments anywhere in a line); the findings panel is 320 px
wide instead of 300.

## v2.1.0

Found by running every surface the way a user does, with planted secrets and hostile
input, and by comparing with a second tool. Every fix has a test that fails without it.
`node scripts/benchmarks.mjs` reproduces the timings.

**Proxy**

- **A secret reached the upstream untouched in 9 of 13 request shapes**, with nothing on
  stderr: a `tool_result` (where the file an agent just read comes back), tool call
  arguments, the OpenAI Responses and legacy completions shapes, Gemini. The proxy read
  only `system` and `messages[].content` text. It now reads every string a request
  carries. Signed `thinking` fields and base64 media are left byte for byte.
- PATCH and DELETE bodies are scanned (it was POST and PUT). A text longer than the
  engine cap is scanned to the end instead of being refused in block mode or forwarded
  with its tail unread in redact mode.
- `--reversible` returned an invalid reply when the secret held a newline, a quote or a
  backslash (a PEM key, a connection string): both the JSON and the SSE answer stopped
  parsing. The value now goes back JSON-escaped.
- The proxy's own pages answered any web page the user had open: a text/plain POST
  put 99,999 fake events into the stats, and stats and the dashboard answered a foreign
  `Host`, which is what DNS rebinding sends. Both are refused.
- A 400 KB gzip body was expanded to 400 MB. Decompression stops at the 5 MB scan cap.

**Engine**

- `email`, `internal_hostname` and `db_connection_string` were quadratic (6.4 s, 6.3 s and
  3.7 s on 80 KB), and `private_key` took 11.7 s on 1 MB of repeated headers. On a
  paste, a prompt or a request that froze the browser tab, the proxy or the hook. All
  four are linear now and find what the regexes they replaced found, checked on 20,000
  random inputs each and on 9,809 real files.
- A token ending in `-` or `.` was not matched whole by 14 detectors (Discord, Telegram,
  GitLab, SendGrid, Square, OpenAI project keys, PyPI, PlanetScale, Figma, Airtable,
  Terraform Cloud, Flutterwave, Vault): about one token in 64.

**CLI**

- `contextia scan .` skipped every dotfile but `.env`, so `.env.production`, `.env.local`
  and `.aws/credentials` were never read. Present in every release since 0.1.0. It reads
  them now, follows symlinks to files and reads a file reachable under two names once.
- A file over the engine's 1,000,000-character cap printed a warning and "0 secrets found",
  exit 0, and `redact` printed the tail in clear. It is scanned in windows now.
- `scan --json` through a pipe stopped at 65,536 bytes (807,789 expected), so the JSON did not
  parse. Same run into a file was whole.
- An unknown command (`contextia scna .`) printed the help and exited 0, which in a
  pre-commit hook reads as clean. It exits 2. `--port abc` exits 2 with a message.
- The preview of a match showed 8 characters of anything over 10, two thirds of a
  12-character password. It shows at most a fifth. The browser extension had the same preview.

**Claude Code plugin**

- The hook crashed open: a missing bundle, a prompt field that was not text, or a stdin it
  could not read sent the prompt anyway, because the host treats a crash as non-blocking.
  It blocks, with a reason, whenever it cannot scan.

**Browser extension**

- In Block mode an Enter pressed within about 100 ms of the secret appearing went through:
  the handlers decided from a scan that runs 150 ms after the last input. They rescan first.

**Build**

- `npm run verify` failed on a fresh clone, so CI was red on the last five pushes to `main`,
  the 2.0.4 release included. The engine is built before typecheck and tests.
  `npm run test:clean` runs clone, `npm ci`, `verify`.
- `npm run test:pack` also fails when the committed plugin bundle is not what a build
  produces.

**Behaviour that changes**: exit 2 for an unknown command or bad port; shorter previews;
the proxy blocks and redacts more requests than before; `internal_hostname` stops at the
253 characters DNS allows.

## v2.0.4

- Dev dependencies move to TypeScript 7, vitest 4, esbuild 0.28, and the current
  `@types/node` and `@types/chrome`. All eight majors together, verified across
  every suite. `npm audit` goes from two high advisories to zero: the
  brace-expansion chain we could not fix without breaking the coverage run is
  gone with the newer tree.
- vitest 4 counts a branch vitest 3 did not, which turned up a case nobody had
  tested: a custom pattern that can match the empty string, such as `x*`. The
  guard against zero-length matches was already there, but nothing exercised it,
  so a regression would have gone unnoticed.


Two findings from putting the extension and the dashboard under load. Neither is
in the class that lets a secret through, and both were quiet failures rather
than loud ones.

- **The badge showed nothing on a prompt too long to scan.** Past the engine's
  one million character cap the tail goes unread, and an empty badge reads as
  "nothing found" when the honest answer is "we did not look". Block mode
  already refused to send; Warn, which is the default, said nothing at all. The
  badge now shows `?` and the indicator explains that the end of the message was
  not checked.
- **The proxy's per-site and per-detector counters grew without bound.** Both
  are keyed on strings supplied by the reporter, so a long-running proxy
  accumulated a key for every distinct value it was ever sent: measured at
  20,000 sites the stats payload reached 323 KB and the dashboard rendered
  20,052 rows, refreshing every two seconds. Counting stops at 200 distinct
  keys, and the dashboard shows the busiest 25.

What held up under the same load, worth recording: the extension scans a 200,000
character prompt in the same 180ms it takes for 1,000, without ever blocking the
main thread, and the dashboard absorbed 200,000 events in 1.8 seconds with exact
counts and nothing on stderr.

## v2.0.3

**`@sbr0nch/contextia-engine` could not be imported. Not in this release, in any
of them.** `exports` pointed at `./src/index.ts` while `files` shipped only
`dist`, and `exports` beats `main`, so every consumer got ERR_MODULE_NOT_FOUND
on the import line. Confirmed against the published tarballs for 0.1.0, 1.0.0,
1.2.0, 2.0.0 and 2.0.2: all of them. It survived five releases because nothing
in this repository consumes the package the way a stranger does. The CLI bundles
the engine from workspace source at build time, and the tests import `dist` by
absolute path, which bypasses `exports` entirely. Reported by someone who tried
to use it from another project and had to patch it locally.

`npm run test:pack` packs the tarballs, installs them into a project with no
workspace to fall back on, and imports them by name. Restore the old `exports`
and three of its six cases fail.


**The browser extension missed secrets in any multi-line prompt.** `getText()`
read `textContent`, which concatenates block elements with no separator at all.
Every editor on the supported sites is block-based, so a two-paragraph prompt
came back as one unbroken run of characters and the tokens at the block
boundaries stopped matching. Measured on the exact shape ChatGPT and Claude
produce: two planted secrets, zero flagged. Nothing appeared in the badge, so
there was no sign anything had gone wrong. It reads `innerText` now, collapsing
the blank line browsers insert between blocks so that writing the text back
reproduces the same number of blocks instead of doubling every line break.

**A client hanging up mid-request killed the proxy.** The body read rejects when
the socket goes away, the rejection escaped unhandled, and Node took the process
down with it. Ctrl+C in your agent was enough, and every request after that got
ECONNREFUSED: the guard was gone, and nothing said so. Rejections are caught
now, malformed requests are answered rather than fatal, and the response loop
stops reading upstream once the client has left. Streaming stays incremental,
which was worth checking while changing that loop.

- `npm run test:proxy` runs the proxy as a real process over a real socket:
  client aborts, an upstream that dies mid-response, a malformed request, and 50
  concurrent requests. The unit suite drives the server in-process with
  well-behaved clients, so none of this was reachable from it. Put the old
  `void handle(...)` back and all eight cases fail.
- `npm run test:dom` drives the built extension in Chromium against the DOM
  shapes the supported sites use: Lexical and ProseMirror paragraphs, Quill,
  plain contenteditable, and a textarea. It asserts against the badge the
  extension itself renders, so what is checked is what a user would see. Put the
  old `textContent` back and four of the seven cases fail, which is the only
  reason to trust a regression test.
- `npm run test:docs` runs the commands the documentation tells people to run
  and checks they do what is promised, including the exit codes a pre-commit
  hook depends on. Three defects so far have come from the docs rather than the
  code, and none of them were reachable by testing functions.
- CI runs both.

## v2.0.2

The 2.0.1 logo fix broke the logo. Parsing the mark as XML without an `xmlns`
puts every element in no namespace, so the browser treats them as unknown tags
and paints nothing. Size, child count and `querySelector` all still behave,
which is why nothing caught it: the only symptom is an invisible mark in the
popup, the options page and the in-page badge. `MARK_SVG` declares the namespace
now, `svgNode()` adds it when markup omits it, and a test asserts `namespaceURI`
rather than trusting geometry.

- `npm run screenshots` regenerates the store screenshots from the current build
  with Playwright. The old set was captured by hand once, never again, and had
  drifted to a two-major-old UI and the previous logo. The demo page is
  deliberately generic: a listing that mocks up a real chat product's interface
  is misleading whatever the intent.
- `contextia scan .` and `contextia scan src/` used to die on an EISDIR stack
  trace and exit 0. That is the documented usage for pre-commit hooks and CI,
  where exiting 0 on a crash reads as a clean scan. Directories are walked now,
  skipping dependency and build trees, and an unreadable path exits 2.
- `env_secret` matched 272 times across 3623 files of third-party code, every
  one of them wrong: the pattern was written for `.env` lines but runs on any
  text, so `nextToken = punctuator;` reads as KEY=value because the key contains
  "token". A value ending in a statement terminator is code, and secret material
  carries digits or base64 padding. Same corpus, 284 findings down to 13.

## v2.0.1

Every surface now ships the same version number, including the ones that did not
change. They had drifted (the plugin sat at 1.2.1 while the packages were at
1.3.0) and drift is what makes a release take an evening instead of ten minutes.

- The popup, options page and in-page badge built their SVG by assigning a
  constant to `innerHTML`. Nothing was ever interpolated into that markup, so it
  was not exploitable, but AMO and the Chrome Web Store flag every `innerHTML`
  write and an extension that sells caution should not be arguing the point.
  They now parse the markup once with `DOMParser` and append a real node.
  No behaviour change.
- `npm run preflight` checks the things that stay invisible until a store
  reviewer finds them: version drift across the six channels, `innerHTML` in a
  built bundle, em dashes in tracked files, a dirty tree. It prints the
  per-channel checklist with the version filled in.
- `RELEASING.md` writes down where each of the six version numbers lives and the
  order to publish in. The Claude Code plugin needs two files bumped, not one,
  which is why the last plugin update never reached anyone.

## v2.0.0

Security and correctness pass. Two changes break existing setups, which is why
this is a major: the proxy no longer answers on the network, and Block mode now
refuses requests it used to forward. Read the first two entries before upgrading.

- **The proxy now binds loopback only.** It previously listened on every
  interface, so the prompts passing through it and the stats dashboard were
  reachable from the local network. Use `--host` to opt out deliberately; doing
  so prints a warning.
- **Block mode fails closed.** A request body the proxy cannot read is unknown,
  not clean, and is now refused with `contextia_unscannable` instead of being
  forwarded. This covers gzip/deflate/br bodies (previously passed through
  unscanned, secrets and all), bodies over the 5 MB cap, bodies that are not
  JSON, and text longer than the engine scan cap. Warn and redact modes still
  forward, but log a warning and count the request in a new `unscanned` stat.
- **Compressed request bodies are decoded before scanning**, so a gzipped prompt
  is redacted like any other instead of slipping through.
- **The Claude Code plugin hook fails closed** on a prompt too long to scan in
  full, rather than allowing the part it never read.
- Overlapping findings now redact the union of their spans. A short warning
  overlapping a longer critical used to suppress it and leave the rest of the
  secret in clear.
- `detectDetailed()` reports whether input hit the scan cap, so an empty result
  is no longer indistinguishable from a clean scan. The CLI warns on truncation;
  the extension treats a truncated scan as unresolved in Block mode.
- `Expect: 100-continue` is no longer relayed upstream. Clients that send it
  (curl does, above 1 KB) previously got a 502 from every request.
- Dev dependencies moved to vitest 3, happy-dom 20 and esbuild 0.25, clearing
  all three critical advisories (a happy-dom VM escape and a vitest arbitrary
  file read, both reachable by anyone running the suite on an untrusted branch).
  None of these ship: the published packages contain only `dist`. Four advisories
  remain, all the same brace-expansion DoS surfacing through glob, minimatch and
  test-exclude. Its only fix, brace-expansion 5.x, changes the export shape and
  breaks minimatch, so taking it would trade an audit line for a broken coverage
  run. Left in place deliberately until the chain upstream moves.
- An invalid allowlist pattern no longer throws on every scan. Allowlist
  patterns are typed by the user in settings, so one stray bracket used to
  break detection entirely; bad patterns are skipped and the rest still apply.
- The send gate moved into `gate.ts` as two pure functions, so Block mode's
  refusal to send on a partially scanned composer is covered by tests instead of
  being buried in DOM handlers.
- `docs/DEPLOYMENT.md` now shows `--host` for the shared-proxy setup, which the
  loopback default would otherwise have silently broken, with a note on what
  exposing it means.
- The README states the reversible-mode trade-off: restoring puts the real value
  back into the response, so it lands wherever the agent writes its replies.
- The stats dashboard escapes detector and site labels, which arrive from the
  browser reporter and were rendered as markup.

## v1.3.0

- Optional **local stats endpoint**: the browser extension can mirror catch
  **counts** (detector, site, action, count; never the secret value) to a
  loopback dashboard, so terminal and browser detections show up in one place.
  Off by default; the extension refuses any non-loopback URL, and can be
  preconfigured by enterprise policy via `chrome.storage.managed`.
- Proxy: accepts `POST /__contextia/events` (loopback only) and folds the counts
  into the existing stats and dashboard, including a new by-site breakdown and a
  `leaked` counter (submitted despite a warning). The endpoint rejects any body
  carrying a field outside the counts whitelist.
- Extension: submitting in Warn mode despite an active warning now counts as
  `leaked` in the popup and emits a matching `leaked` event, so the local
  dashboard matches the popup's caught-vs-leaked distinction.
- The extension is **zero network by default**; the only network path is the
  opt-in, loopback-guarded reporter, covered by tests.
- Wider `KEY=value` coverage: `ENCRYPTION_KEY`, `SIGNING_KEY`, `MASTER_KEY` and
  `SESSION_KEY` assignments are now caught, without flagging non-secret names like
  `ENCRYPTION_ALGORITHM` or `PRIMARY_KEY`.
- 17 more detectors, a distinctive-prefix parity pass against the gitleaks rule
  set: Resend, HashiCorp Vault, Dynatrace, Typeform, Prefect, RubyGems, Clojars,
  Duffel, Frame.io, Shippo, EasyPost, Alibaba Cloud AccessKey, age, ReadMe,
  Intra42, Facebook, and Sentry user tokens. Each carries a distinctive literal
  prefix (so false positives stay near zero) and passes the automatic FP gate.
  Resend also matches as a standalone token, not only inside `RESEND_API_KEY=`.
- Structured personal-data detectors (83 total), opt-in like the existing PII
  ones: US Social Security Number (area/group/serial validation), US ITIN, India
  Aadhaar (Verhoeff checksum), India PAN, UK National Insurance number, E.164
  phone numbers, and crypto: Bitcoin private keys (WIF, on by default as they are
  secrets), Ethereum and Bitcoin (bech32) addresses. Free-text categories that
  need an NLP model (names, addresses) are deliberately out of scope for the
  deterministic on-device engine.

## v1.2.1

- Claude Code plugin: optional `CONTEXTIA_CONFIG` environment variable to point at
  a JSON config (the engine's `Config` shape) that scopes detectors and adds
  allowlists. Unset falls back to the defaults; it reads a local file only.

## v1.2.0

- 11 more detectors (58 total): Figma, Airtable, Terraform Cloud, Dropbox, xAI
  (Grok), Flutterwave, Razorpay, Fireworks AI, Atlassian, and Tailscale tokens.
- Optional one-line "redacted by Contextia" note on redacted requests, a signal
  to the model that the placeholders are deliberate. On by default in the CLI
  proxy (disable with `--no-signature`); off by default in the extension (a
  toggle in settings).
- Browser extension: composer detection now handles shadow-DOM-mounted editors
  and nested focus; redesigned, searchable settings; the logo across the in-page
  badge, popup, and options; and a clean-state card when nothing is flagged.

## v1.1.0

- 6 more detectors (47 total): OpenRouter, Groq, Perplexity, Replicate, Notion,
  and Discord bot tokens.
- The browser extension now runs on Gemini, Google AI Studio, Microsoft Copilot,
  Perplexity, and DeepSeek, in addition to ChatGPT and Claude.
- Documented proxy use with any base-URL-configurable agent (Claude Code, Cursor,
  Windsurf, aider, API scripts).

## v1.0.0

First stable release. One on-device engine across four surfaces: the terminal
CLI and AI-DLP proxy, a Claude Code plugin, the browser extension, and the engine
library.

Since the initial preview: added the `contextia run -- <agent>` wrapper (starts
the proxy and launches the agent with no manual base-URL setup); a self-contained
**Claude Code plugin** that blocks a prompt containing a secret before it reaches
the model; reversible tokenization, per-finding rationale, and a custom
always-redact list; credit-card (Luhn) and IBAN (mod-97) detectors; and the
Contextia brand/logo across every surface.

### Detection engine (`packages/engine`)
- 41 detectors (34 critical, 7 warning): cloud and service credentials (AWS
  access key id & secret access key paired-only, GCP, Azure, GitHub, GitLab,
  Anthropic, OpenAI, Slack, Stripe live key & webhook secret, npm, SendGrid,
  Twilio, Google OAuth, Shopify, Hugging Face, DigitalOcean, Postman, Linear,
  Square, and ten more generated from permissively-licensed rule sets), PEM
  private key blocks, `.env`-style secrets, and DB connection strings; plus
  warning-level detectors for JWTs, generic high-entropy strings, internal
  hostnames, private IPs, email addresses, Luhn-valid credit-card numbers, and
  mod-97-valid IBANs.
- Deterministic `detect()` and an overlap-aware `redact()`, both pure functions
  with no DOM or network dependency.
- `customFindings()` for the user's own values/patterns; value and pattern
  allowlisting; per-detector severity overrides.
- Every finding carries a plain-language rationale explaining why it was flagged
  (never contains the secret value).
- A detector generator with an automatic false-positive gate, so new rules can
  only ship if their fixtures hold.
- 267 unit tests, 100% coverage; an acceptance gate enforcing the full roster,
  zero missed criticals, zero critical false positives, and an aggregate false
  positive rate under 2%.

### Terminal / AI-DLP (`packages/cli`)
- `contextia scan` (with `--json` and `--explain`), `redact`, and `list`.
- `contextia proxy`: a local proxy that sits between your AI agent and the LLM
  (Anthropic/OpenAI shapes) and warns, redacts, or blocks secrets before they
  leave the machine, with a live local stats dashboard.
- `--reversible` redaction: each secret becomes a unique token via a local,
  per-request vault and is restored in the LLM's response, so the answer stays
  usable while the real value never reaches the provider.
- `--redact-file` for your own always-redact values and patterns.

### Browser extension (`packages/extension`)
- Manifest V3, Chromium and Firefox. Composer detection on chatgpt.com and
  claude.ai.
- Inline indicator, highlighted findings with hover detail (including the
  rationale), and a popover with Redact / Allow once / Allow all / Allow pattern
  actions.
- Four modes: Warn, Auto-redact, Block, Off. Block intercepts both the Enter
  key and the page's send button (detected by a resilient, selector-agnostic
  heuristic so a site redesign doesn't silently break it).
- Local-only popup and options pages: stats (including allowed exceptions), a
  detections log that never stores the matched secret value, detector toggles,
  an allowlist, and a custom always-redact list for your own data.
- Zero network requests, verified by source-level guards, unit tests, and an
  end-to-end Chromium check with request interception.
- Cross-platform packaging (`npm run package`, `npm run package:firefox`).

### Project
- MIT licensed. Privacy policy, store listing copy, and third-party attribution
  (`NOTICE`) included.
