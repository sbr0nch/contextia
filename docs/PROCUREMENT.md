# Contextia for a security or procurement review

The facts a reviewer usually asks for, in one place, each with where to check it. Contextia is
open source (Apache-2.0); everything below can be verified in this repository.

## What it is and where it runs

| Part | Runs | Reads | Does |
|---|---|---|---|
| Browser extension (Chrome, Edge, Brave, Firefox) | In the browser, on the AI chat sites it lists and any site added by the person or the policy | The text in the chat box | Highlights secrets; warns, redacts or blocks the send |
| `contextia scan` / `redact` | On the machine, in the terminal or CI (npm package or standalone binary) | Files, a diff, stdin | Lists secrets (exit 1) or prints a redacted copy. Only with `scan --verify`: asks each credential's own provider whether it still works |
| Proxy (`contextia proxy`, `contextia run`) | On the machine, bound to `127.0.0.1:8787` by default | The requests an AI agent sends to its LLM API | Redacts or blocks secrets before the request is forwarded |
| Claude Code plugin | In Claude Code, as a `UserPromptSubmit` hook | The prompt | Stops a prompt that holds a secret |

All four use the same detection engine. It is rule-based: about 135 detectors for vendor key
formats, private keys, connection strings, values named as secrets, and (off by default)
personal data. It is a safety net, not a guarantee: a value with no recognisable shape and no
name next to it is not found.

## Data

| Question | Answer | Where to check |
|---|---|---|
| What does it read? | The text in the chat box (extension), the files given to it (CLI), the agent's requests (proxy), the prompt (plugin) | [PRIVACY.md](../PRIVACY.md) |
| Where is it processed? | In memory, on the device | the source; no network code, below |
| What does it store? | Extension: settings, a log of the last 200 detections (time, site, detector, severity, action), counters, a copy of the policy, in the browser's local storage. Proxy: counts in memory for its local stats page; with `--events-file`, one JSON line per catch (time, host, user, site, detector, action, count), created readable by its owner only | `packages/extension/src/storage.ts`, `auditLines` in `packages/cli/src/proxy.ts` |
| Is the secret itself stored? | No. Logs and events are built from named fields that do not include it. The one exception is a value a person chooses to "always allow", kept in their local settings | tests in `packages/extension/test/storage.test.ts`, `packages/cli/test/audit.test.ts` |
| What leaves the device? | Nothing sent by Contextia, with two exceptions started by the person. The proxy forwards the agent's own request, redacted, to the API the agent was already calling. `contextia scan --verify` (off unless given) sends each credential found over HTTPS to the provider that issued it, and only there, to that provider's read-only "who am I" endpoint; the host is fixed per kind of credential in the code, never taken from the scanned text, and an AWS secret key only signs its request. The extension can mirror counts to a loopback address (`127.0.0.1` or `localhost`) when set, and refuses any other host | `packages/extension/test/no-network.test.ts` fails the build if a network call appears in the extension's code. `packages/cli/test/verify-process.test.ts` runs the CLI with fetch, sockets and DNS watched: no request without `--verify`, and with it one per credential, to its provider. `packages/cli/test/verify.test.ts` checks each kind against its documented host. The hosts: `CHECKERS` in `packages/cli/src/verify.ts` |
| Does any data reach the maintainers? | No. There is no server, account, analytics or telemetry | the source |
| Retention | Local log: the last 200 entries, cleared from the extension. Events file: as long as you keep it; rotate it like any log | |

### Facts for a privacy impact assessment

Contextia does not ship a DPIA template; whether one is needed, and its content, is for your data
protection officer. The facts they will ask for:

- **Data that may pass through**: anything people type into an AI chat or send through an agent,
  which can include personal data and credentials. Contextia reads it only to look for secrets,
  on the device, and does not keep it.
- **Purpose**: keep credentials and, when turned on, personal data out of what is sent to AI
  services.
- **Recipients**: none added by Contextia. The AI service the person or agent uses is the
  recipient it always was; with redaction on it receives less. With `contextia scan --verify`,
  each credential found goes to the provider that issued it, which already holds it.
- **Counts per person**: the events file names the operating-system user, and
  `contextia report --per-user` can rank people. In several countries that is monitoring of
  employees and needs an agreement with staff representatives first. Without `--per-user` the
  report names no one; a log agent can also drop the `user` field before shipping.
- **Policy**: an administrator can fix every extension setting through the browser's managed
  policy; people see which settings are set by the organization.

## Browser permissions

| Permission | Why |
|---|---|
| `storage` | Settings, the local log, the policy copy |
| `scripting` | Register the composer script on sites added at run time, and only those |
| `contextMenus` | One right-click entry on the watched sites: replace a selected name with a placeholder |
| Host access to the listed AI chat sites | Read the chat box there |
| Optional: `https://*/*` | Asked for one site at a time, when a person or the policy adds an AI site. Granting one host grants only that host |
| Optional: `127.0.0.1`, `localhost` | Only if the local stats endpoint is turned on |
| `storage.managed_schema` | Lets the administrator's policy reach the extension |

## Supply chain

- **No third-party code at run time.** The npm packages and the extension contain only
  Contextia's own code; build and test tools are development dependencies and are not shipped.
  The standalone binaries add the Node.js runtime and nothing else.
- **Standalone binaries.** Each release also attaches a `contextia` executable for Linux (x64,
  arm64), macOS (arm64, x64) and Windows (x64), for machines without Node.js. Each is built and
  tested by the `Release` workflow on a GitHub runner of its platform, from the tagged commit:
  the CLI bundled into one file and embedded in Node.js 24 as a single executable application
  (`packages/cli/build-binary.mjs`). Node's licence is attached as `NODE-LICENSE.txt`; the SBOM
  files do not list the Node.js runtime. The macOS binaries have an ad-hoc signature only (not a
  Developer ID, not notarized) and the Windows binary is not signed, so check them against
  `SHA256SUMS`; `install.sh` does that before installing.
- **SBOM.** Each release attaches a CycloneDX file per shipped package
  (`contextia-engine-X.Y.Z.cdx.json`, `contextia-cli-…`, `contextia-extension-…`), written by
  `npm sbom` from the lockfile (`scripts/sbom.mjs`).
- **Provenance.** The npm packages are published by the GitHub workflow with npm provenance, so
  npm shows the commit and workflow that built them.
- **Checksums and source.** Each GitHub release has `SHA256SUMS` for every file and the full
  source as a zip, the same one given to Firefox's reviewers.

## Testing

- Engine: 100% line, branch, function and statement coverage, enforced in CI; every detector has
  fixtures that must and must not match.
- Mutation testing (do the tests notice when the code is changed?): weekly in CI, with a floor per
  module, from 80% for the proxy to 95% for the extension's storage and gate
  (`scripts/mutation.mjs`, [docs/TESTING.md](TESTING.md)).
- False alarms: the detectors added in 2.3.0 were measured on about 400 MB of third-party code,
  finding by finding against the previous build ([CHANGELOG.md](../CHANGELOG.md)).
- The full suite runs on Linux and Windows with Node 20 and 22 on every change, macOS weekly; the
  extension is also tested in a real Chromium and a real Firefox. The standalone binaries go
  through the CLI's process tests on each of their five platforms before every release and when
  the files that build them change.

## Support, security, licence

- Support and what happens if the project stops: [SUPPORT.md](../SUPPORT.md).
- Reporting a vulnerability: [SECURITY.md](../SECURITY.md).
- Licence: Apache-2.0, [LICENSE](../LICENSE), with a patent grant from every contributor
  (section 3). Versions before 2.3.0 were released under MIT.
