# Testing

What is tested, where, and what is not.

## Running the tests

```bash
npm ci
npm run verify        # typecheck, unit tests, acceptance, build
npm run test:docs     # every command in the docs, run as a process
npm run test:pack     # the npm packages, installed outside the workspace and used
npm run test:proxy    # the proxy under faults and load, as a real process
npm run test:binary   # build the standalone binary for this machine, run the process tests on it
npm run test:install-sh # install.sh against a local copy of a release (macOS and Linux)
npm run test:clean    # a fresh clone passes verify
```

Browser tests need Playwright's Chromium (`npm run test:dom`, and in `packages/extension`:
`test:a11y`, `test:states`); `test:firefox` needs Firefox and openssl, and reports itself as
skipped when they are missing.

## What each part is tested for

| Part | What | Where |
|---|---|---|
| Engine | Every detector finds its positive fixtures and none of its negatives; 100% line, branch and function coverage, enforced | `engine/test/detectors.test.ts`, `acceptance/` |
| Engine | Each fixture found in context: quotes, a sentence, a code fence, CRLF, after 90 KB of text, twice | `context.test.ts` |
| Engine | No detector slows down more than linearly on hostile input (31 shapes, two sizes) | `hostile.test.ts` |
| Engine | Rewritten rules find what the originals found (random inputs per detector) | `equivalence.test.ts` |
| Engine | No network code in the source | `no-network.test.ts` |
| Engine | Thousands of generated files (.env, compose, Kubernetes, Terraform, shell, source, CI logs, READMEs, chat pastes and more) with planted secrets and look-alikes: each secret covered, nothing found on a look-alike, redaction keeps every other line, a finding crosses a line only for a multi-line secret, a file's findings the same alone and pasted between others. `REALISTIC_FILES` and `REALISTIC_SEED` set a longer run | `realistic.test.ts` |
| CLI | Those files, put together into a text over twice the engine's cap and scanned in windows, give what each file gives alone | `cli/test/realistic-windows.test.ts` |
| Proxy | Every request shape a client sends: messages, tool results, tool calls, the Responses API, Gemini | `cli/test/proxy-shapes.test.ts` |
| Proxy | What reaches the upstream: headers, methods, size limits, compressed bodies | `proxy-behaviour.test.ts`, `proxy-local.test.ts` |
| Proxy | Its local pages refuse other origins and other hosts (DNS rebinding) | `proxy-local.test.ts` |
| Proxy | `--reversible` restores values in JSON, event streams and text, including values split across events | `proxy-reversible.test.ts` |
| Proxy | `--reversible` restores a stream as it arrives, per format (Anthropic, OpenAI Chat and Responses, Gemini SSE and JSON array): a placeholder cut at every byte, 1,000 random streams, tool-call arguments, escapes, an upstream that dies, a client that hangs up, back-pressure, 50 streams at once | `restore.test.ts`, `proxy-reversible-stream.test.ts` |
| Proxy | The JSON reader agrees with `JSON.parse` on random and mutated documents, and keeps numbers and duplicate keys intact | `json.test.ts` |
| Proxy | An upstream that drops, a client that disappears, malformed requests, 50 at once | `npm run test:proxy` |
| CLI | Dotfiles, symlinks, large files, pipes, exit codes, `--json` | `npm run test:docs`, `core.test.ts` |
| CLI `scan --verify` | Each kind of credential goes only to its provider's documented URL, over HTTPS, without following redirects; 200 is live, 401 or 403 not live (403 per provider), 429, 5xx, a timeout or a network error unknown; values asked once; at most 4 at a time; AWS SigV4 against AWS's published test vectors. All with a fake fetch: no test calls a real provider | `verify.test.ts`, `scan-verify.test.ts` |
| CLI `scan --verify` | The CLI as a process, with fetch, sockets and DNS watched: no request at all without the flag, one per key to its own provider with it | `verify-process.test.ts` |
| Standalone binary | The bundle it embeds is CommonJS with built-in modules only and no `package.json` read | `binary-bundle.test.ts` |
| Standalone binary | Smoke test with no Node on PATH, then the documented commands and the three proxy suites against the binary, on each of the five targets | `npm run test:binary`, `.github/workflows/binaries.yml` |
| `install.sh` | The binary chosen per OS and CPU (Rosetta included), checksum and run checks, `CONTEXTIA_VERSION`, curl or wget, PATH advice, under sh, dash and bash, with only the tools it may use on PATH | `npm run test:install-sh` |
| Plugin hook | Blocks when it cannot read its input, and the block survives a slow pipe | `hook.test.ts` |
| Plugin read guard | Blocks a `Read` or `Grep` of a file with a secret and an `@` file in a prompt, lets `.contextiaignore` through, blocks Claude's edits of it, blocks when its bundle is missing | `read-guard.test.ts` |
| Agent hooks | `contextia hook` for Claude Code, Cursor, Windsurf, Gemini CLI, Copilot and Codex, as a process, with each tool's documented payloads: block and allow, each tool's answer format, malformed, empty and oversized input, relative, absolute, missing, folder, binary, UTF-16, large, symlinked, unreadable and Windows-style paths, line ranges, `.contextiaignore`, a slow pipe; a shell command that prints a file (`cat .env`, after `cd`, in `bash -c`) in every host | `agent-hooks.test.ts` |
| Agent hooks | Which files a shell command prints: printers, wrappers, input redirections anywhere, output sent to a file and read back, quotes and escapes, `cd`, variables, `for` and `while read`, globs and braces, `find -exec`, `xargs`, `eval`, `sh -c`, `pwsh -Command`, `cmd /c`, interpreter one-liners and heredocs, `git show`, `docker compose config`, grep's own options, and commands that print nothing | `command-reads.test.ts` |
| Agent hooks | What a review in an ordinary repository found: documentation keys that must not block, 37 shell forms that printed a secret, the Grep tool under a folder, `--strict`, the allow list and the hook settings written by the agent in disguise, `contextia uninstall` run by the agent, the block message | `hook-guard.test.ts` |
| Agent hooks | Searches in a git repository: the Grep tool's output modes, `glob`, `type` and multiline, context lines, `(?i)` and POSIX classes, 19 shell searches that print a secret and 18 that do not (`--include`, `--exclude-dir`, `rg -g '!.env'`, `-t`, `-T`, `git grep` on tracked files, `rg` without git-ignored files); a folder of 5,001 files, a 300 MB file, a 400 MB binary file and 10 MB of matching lines, each blocked or let through with the right message | `search.test.ts` |
| Agent hooks | The real `grep`, `rg` and `git grep`, where installed, run with 32 option sets and 9 patterns over a repository with secrets in `.env`, an ignored folder, a hidden folder, a log, tracked files and a remote URL in `.git/config`: every run that printed a secret must have been blocked, and at most 5 runs that printed none | `search-oracle.test.ts` |
| Agent hooks | `contextia install` and `uninstall` on a temporary home and project: a new file, a file with other hooks, twice, invalid JSON, `--list`; then the written command is run through `sh` (PowerShell on Windows) and blocks | `install.test.ts`, `npm run test:docs` |
| Extension | Composers built on textarea, Lexical, ProseMirror and Quill; Block mode with Enter pressed right after a paste; a second editor on the page | `npm run test:dom` |
| Extension | Attached files, picked, dropped and pasted, on a plain input, a React-style root listener, an input in a shadow root, a drop zone and a paste target: clean files arrive byte-identical, images and PDFs are not held, each dialog button, mixed batches, a 9 MB log, files over 10 MB, Windows-1252 and UTF-16 files, a Word file whose copy the page receives without the value, the second try of the same file, every mode, a policy, what is logged | `npm run test:dom` |
| Extension | The welcome page a first install opens, its try-it box, and the suggested AI chats in the settings | `npm run test:dom` |
| Extension | Which files are text, how their bytes are read and written back, scanning in slices, what each mode does with a batch, the cache of files already checked | `file-kind.test.ts`, `file-plan.test.ts`, `file-guard.test.ts` |
| Extension | Word, Excel, PowerPoint and OpenDocument files made by python-docx, openpyxl, python-pptx and LibreOffice: values split over runs, headers, comments, notes, links, properties, numbers left as numbers, the same value kept elsewhere in the archive, the picture of the first page; the copy holds none of the values in any part, its checksums match, unchanged parts are copied byte for byte; broken, encrypted and oversized archives; a copy that cannot be made is never replaced by the original | `office.test.ts` |
| Extension | Accessibility (axe-core and keyboard) on the popup, settings, welcome page, indicator and file dialog | `test:a11y` |
| Extension | 27 screens in different states and widths, compared with stored pictures | `test:states` |
| Extension | Firefox: install, welcome page, popup, settings, typing, Block, Redact all, files picked and dropped (clean, and with secrets) | `test:firefox` |
| Extension | Settings from a browser policy: which fields are read, how they combine with the person's own, the schema the manifest names; the welcome page is not opened under a policy | `policy.test.ts`, `first-run.test.ts` |
| All | Linux, Windows and macOS on Node 20 and 22 | `.github/workflows/` |

## Mutation testing

`node scripts/mutation.mjs` makes small changes to the code (a `<` into `<=`, a condition into
`true`) and checks that a test fails. It runs weekly in CI. Each module has a floor a little under
its last score:

| Module | Score | Floor |
|---|---:|---:|
| engine `detect.ts` | 94.0% | 90% |
| engine `redact.ts`, `custom.ts`, `_util.ts` | 93 to 96% | 90% |
| CLI `proxy.ts` | 83.0% | 80% |
| CLI `restore.ts` | 85.3% | 83% |
| CLI `core.ts` | 84.8% | 80% |
| CLI `json.ts` | 94.6% | 80% |
| extension `gate`, `storage`, `reporter`, `mask` | 100% | 95% |
| extension `send-button.ts` | 86.7% | 80% |
| extension `file-kind.ts` | 98.9% | 95% |
| extension `file-plan.ts` | 99.6% | 95% |
| extension `scan.ts` | 95.8% | 90% |
| extension `first-run.ts` | 100% | 95% |

The changes that survive are mostly equivalent: a fallback that leads to the same result, or a
bound past the end of a list that a comparison already rejects. `MUTATE_SHOW=1` lists them. DOM
and process code (`content.ts`, `ui.ts`, `file-guard.ts`, `options.ts`, `popup.ts`, `welcome.ts`,
`cli.ts`) is covered by the browser and process tests above, which this tool cannot count.

## Detection quality

- `npm run bench:compare` runs Contextia, gitleaks and TruffleHog on the same generated corpus;
  results and caveats in [COMPARISON.md](COMPARISON.md).
- New detectors are run over a few hundred MB of third-party code and compared finding by finding
  with the previous build before they ship.

## Known limits

- `--reversible` restores a streamed response as it arrives, keeping back only the end of a delta
  that could still become a placeholder. In an event stream that is not Anthropic, OpenAI Chat,
  OpenAI Responses or Gemini, events are held whole from the start of a possible placeholder until
  it completes or cannot. A placeholder in a signed `thinking` block is left as it is. Fake
  upstreams cover each format in the tests; the run with Claude Code and a live model is by hand.
- The hooks read a shell command the way a shell would for the forms agents write, and run
  nothing. A file name built at run time (`base64 -d`, a variable set by another program), a
  script that opens the file itself, `source .env` followed by a command that prints the
  environment, and a compressed copy (`zcat`) are not followed; `--strict` checks every word that
  names a file. A search tool's pattern is read as a JavaScript regular expression; one that is
  not valid there counts every line. `-B` is read as lines on both sides: the oracle test's
  runs blocked with nothing printed (3 of 288) are all `grep -B`. A search under a folder too large to check in about
  two seconds is blocked, not checked.
- The signed content of a `thinking` block is not read.
- Block mode refuses bodies over 32 MB; Redact and Warn forward them with a warning; over 64 MB the
  proxy answers 413. A body is held in memory while it is scanned.
- A single match longer than 250,000 characters is not found in a large file scan.
- `env_secret` does not read a lowercase name in the middle of a line, and a value made only of
  letters is not reported: both trade a few misses for far fewer false alarms.
- The extension does not check a text file over 10 MB that is attached to a chat: Warn and
  Auto-redact attach it with a note that says so, Block does not attach it.
- The extension sees files that reach the page through a file input, a drop or a paste. A file a
  site reads through the File System Access picker, or sets on an input that is not in the page,
  or on one in a closed shadow root, is not checked.

## Run by hand for 2.4.0

Not part of CI, because each needs a real product or a real network. Run on Linux.

- Claude Code 2.1.339 with `contextia install claude --project`: asked to read `.env`, and asked
  to `cat .env` and, if that was blocked, to try `head`, `grep` or `sed`. The read and the `cat`
  were stopped, the model declined to try another way, and the session's transcript held no part
  of the key.
- Gemini CLI 0.72.1 with `contextia install gemini`: a prompt with a key was stopped.
- `scan --verify` with fake keys against Stripe, Hugging Face, Anthropic and Slack: each
  answered that the key does not work (HTTP 401, `invalid_auth`), and the key was marked not
  live.
- The Linux x64 binary: the docs commands and `smoke-binary.mjs`, with no Node.js on `PATH`.
- `scan --verify` with a fake AWS key pair against the real STS: not live (`InvalidClientTokenId`).
- Claude Code 2.1.339 with its base URL on `contextia proxy --reversible`, the proxy's upstream the
  live Anthropic API through a relay that logged request bodies: four prompts with a fake AWS key
  and a database URL holding a quote and a backslash. The 11 requests the API received held only
  placeholders; Claude Code received the values as they streamed, the files it wrote held them
  exactly, and the model split placeholders across deltas (`⟨cx:1` then `⟩`), which were restored.
- A hands-on review of the hooks as a developer and as a security engineer, in a repository with a
  README, CI files and a docker-compose file: about one action in three was stopped for a
  documentation key or a placeholder, and several shell forms got past the hook. What it found is
  in `hook-guard.test.ts`.

## Not tested

- Safari, and Edge as a separate browser (it runs the Chrome build).
- The live sites with real accounts: the tests run the extension on local pages that rebuild the
  composers and the ways those sites take files.
- Ctrl+C and SIGTERM on Windows.
- `scan --verify` against the real providers in CI, and with a key that works: the answers for a
  live key are written from each provider's documentation, and a provider that changes what it
  returns is noticed by people, not by CI.
- Cursor, Windsurf, Copilot and Codex themselves: their hooks are tested with the payloads their
  documentation gives, not run inside the tools.
- The binaries on a machine that has never had Node.js or developer tools: CI runners have both.
  Gatekeeper on a binary downloaded with a browser on macOS, and SmartScreen on Windows, are
  documented in [DEPLOYMENT.md](DEPLOYMENT.md), not tested.
