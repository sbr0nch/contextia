# Testing

What is tested, where, and what is not.

## Running the tests

```bash
npm ci
npm run verify        # typecheck, unit tests, acceptance, build
npm run test:docs     # every command in the docs, run as a process
npm run test:pack     # the npm packages, installed outside the workspace and used
npm run test:proxy    # the proxy under faults and load, as a real process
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
| Proxy | Every request shape a client sends: messages, tool results, tool calls, the Responses API, Gemini | `cli/test/proxy-shapes.test.ts` |
| Proxy | What reaches the upstream: headers, methods, size limits, compressed bodies | `proxy-behaviour.test.ts`, `proxy-local.test.ts` |
| Proxy | Its local pages refuse other origins and other hosts (DNS rebinding) | `proxy-local.test.ts` |
| Proxy | `--reversible` restores values in JSON, event streams and text, including values split across events | `proxy-reversible.test.ts` |
| Proxy | The JSON reader agrees with `JSON.parse` on random and mutated documents, and keeps numbers and duplicate keys intact | `json.test.ts` |
| Proxy | An upstream that drops, a client that disappears, malformed requests, 50 at once | `npm run test:proxy` |
| CLI | Dotfiles, symlinks, large files, pipes, exit codes, `--json` | `npm run test:docs`, `core.test.ts` |
| Plugin hook | Blocks when it cannot read its input, and the block survives a slow pipe | `hook.test.ts` |
| Extension | Composers built on textarea, Lexical, ProseMirror and Quill; Block mode with Enter pressed right after a paste; a second editor on the page | `npm run test:dom` |
| Extension | Accessibility (axe-core and keyboard) on the popup, settings and indicator | `test:a11y` |
| Extension | 18 screens in different states and widths, compared with stored pictures | `test:states` |
| Extension | Firefox: install, popup, settings, typing, Block, Redact all | `test:firefox` |
| Extension | Settings from a browser policy: which fields are read, how they combine with the person's own, the schema the manifest names | `policy.test.ts` |
| All | Linux, Windows and macOS on Node 20 and 22 | `.github/workflows/` |

## Mutation testing

`node scripts/mutation.mjs` makes small changes to the code (a `<` into `<=`, a condition into
`true`) and checks that a test fails. It runs weekly in CI. Each module has a floor a little under
its last score:

| Module | Score | Floor |
|---|---:|---:|
| engine `detect.ts` | 94.0% | 90% |
| engine `redact.ts`, `custom.ts`, `_util.ts` | 93 to 96% | 90% |
| CLI `proxy.ts` | 84.0% | 80% |
| CLI `core.ts` | 84.8% | 80% |
| CLI `json.ts` | 94.6% | 80% |
| extension `gate`, `storage`, `reporter`, `mask` | 100% | 95% |
| extension `send-button.ts` | 86.7% | 80% |

The changes that survive are mostly equivalent: a fallback that leads to the same result, or a
bound past the end of a list that a comparison already rejects. `MUTATE_SHOW=1` lists them. DOM
and process code (`content.ts`, `ui.ts`, `options.ts`, `popup.ts`, `cli.ts`) is covered by the
browser and process tests above, which this tool cannot count.

## Detection quality

- `npm run bench:compare` runs Contextia, gitleaks and TruffleHog on the same generated corpus;
  results and caveats in [COMPARISON.md](COMPARISON.md).
- New detectors are run over a few hundred MB of third-party code and compared finding by finding
  with the previous build before they ship.

## Known limits

- `--reversible` holds a streamed response until it ends, then restores it: the agent gets it in
  one piece. Split values are tested against a fake upstream, not a live model.
- The signed content of a `thinking` block is not read.
- Block mode refuses bodies over 32 MB; Redact and Warn forward them with a warning; over 64 MB the
  proxy answers 413. A body is held in memory while it is scanned.
- A single match longer than 250,000 characters is not found in a large file scan.
- `env_secret` does not read a lowercase name in the middle of a line, and a value made only of
  letters is not reported: both trade a few misses for far fewer false alarms.

## Not tested

- Safari, and Edge as a separate browser (it runs the Chrome build).
- The live sites with real accounts: the tests run the extension on local pages that rebuild the
  composers.
- A real agent with a real model behind the proxy, streaming.
- Ctrl+C and SIGTERM on Windows.
