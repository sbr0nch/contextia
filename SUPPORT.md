# Support

## Where to ask

- **A bug, a missed secret, or a false alarm**: open an issue at
  <https://github.com/sbr0nch/contextia/issues>. For a missed secret or a false alarm, paste the
  shape with the value replaced (`sk-proj-` followed by 40 `x`, not the real key) and say which
  surface caught it or not: extension, `contextia scan`, the proxy, or the Claude Code plugin.
- **A security problem**: not in a public issue. Follow [SECURITY.md](SECURITY.md).
- **Deploying it for a team**: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (browser policy, proxy,
  SIEM counts, the monthly report). A security or procurement review:
  [docs/PROCUREMENT.md](docs/PROCUREMENT.md).

## What is supported

- The latest release. A fix ships as a new version; older versions are not patched.
- Node.js 20 or later for the CLI and the proxy, on Linux, Windows and macOS.
- Chrome, Edge, Brave and other Chromium browsers with Manifest V3, and Firefox 121 or later.

There is no paid support and no service-level agreement. Contextia is maintained in spare time:
issues are read as time allows, with no fixed response time, and security reports come first.
Pull requests are welcome. Dependencies are updated once a month by Dependabot and merged only
when every test passes on Linux and Windows; the full suite also runs every week on Linux, Windows
and macOS, so a new Node.js release that breaks something shows up without a change here.

## If the project stops

Contextia is maintained by one person. That is a real risk, and these are the facts that limit it:

- **Nothing stops working.** There is no server, account or licence check. The extension, the CLI
  and the proxy keep running as they are, offline, for as long as the browsers and Node accept
  them.
- **What ages is detection.** A vendor that introduces a new key format after the last release
  would not be recognised by name. The parts that read a value's name (`API_KEY=`,
  `Authorization:`, "the password is") still catch most of those, and your own values and
  patterns can be added without a new release: `--redact-file` for the proxy, the redact list in
  the extension or in its policy.
- **Anyone can take it over.** The code is Apache-2.0 licensed. Every release attaches the source, the
  packages, a CycloneDX SBOM per package and SHA-256 checksums, and the npm packages carry
  provenance from the GitHub workflow that built them. [BUILDING.md](packages/extension/BUILDING.md)
  and [RELEASING.md](RELEASING.md) are the full steps to build and publish from a fork.
