# Releasing

Contextia ships to seven places from one repository. They drift the moment they
carry different numbers, so they do not: **every surface ships the same version,
every time**, even the ones that did not change. Republishing an unchanged
package costs nothing. Guessing which of seven numbers is current costs an evening.

Run `npm run preflight` before anything else. It refuses to pass on a version
mismatch or on `innerHTML` in a built bundle (store validators reject it), and
it prints the checklist below filled in with the version it found.

## The seven channels

| Channel | Version lives in | Published by |
|---|---|---|
| npm `@sbr0nch/contextia-engine` | `packages/engine/package.json` | the `Release` workflow, from a tag |
| npm `@sbr0nch/contextia` | `packages/cli/package.json` | the `Release` workflow, from a tag |
| GitHub release | the git tag | the `Release` workflow, with every package and the standalone binaries attached |
| Chrome Web Store | `packages/extension/package.json` | the `Release` workflow, with the store keys; otherwise you upload `contextia-chrome-X.Y.Z.zip` |
| Firefox AMO | `packages/extension/package.json` | the `Release` workflow, with the store keys; otherwise you upload `contextia-firefox-X.Y.Z.zip` + the source zip |
| Edge Add-ons | `packages/extension/package.json` | you: upload the same `contextia-chrome-X.Y.Z.zip` |
| Claude Code plugin | `plugins/contextia/.claude-plugin/plugin.json` **and** `.claude-plugin/marketplace.json` | merging to `main` |

The plugin needs **both** files bumped. Claude Code only offers an update when
the marketplace entry changes, so bumping only the plugin manifest ships nothing.

The extension manifest has no version of its own: the build injects it from
`packages/extension/package.json`. The pre-commit hook and the GitHub Action
fetch the CLI from npm at a pinned number, so `.pre-commit-hooks.yaml` and
`action.yml` carry it too. `npm run check:versions` fails if these seven places
disagree, and the `Release` workflow runs it against the tag.

## One-time setup

npm trusted publishing, so no token is stored anywhere: on npmjs.com open each of
`@sbr0nch/contextia` and `@sbr0nch/contextia-engine`, Settings, Trusted Publisher,
GitHub Actions, repository `sbr0nch/contextia`, workflow `release.yml`. (A
repository secret `NPM_TOKEN` is used instead if one exists.) Without either, the
tag builds everything and the npm step fails; nothing is half-published.

### Store keys

With four repository secrets (Settings, Secrets and variables, Actions), the `stores` job of the
`Release` workflow submits the new version to the Chrome Web Store and to Firefox AMO after npm.
Without them it prints a notice and skips, and the zips on the release are uploaded by hand.

| Secret | What it is | Where it comes from |
|---|---|---|
| `CWS_SERVICE_ACCOUNT` | the whole JSON key of a Google Cloud service account | Google Cloud console: a project with the Chrome Web Store API enabled, IAM, Service accounts, the account, Keys, Add key, JSON |
| `CWS_PUBLISHER_ID` | the publisher ID | Chrome Web Store developer dashboard, Account; the service account's email is added on the same page |
| `AMO_JWT_ISSUER` | the "JWT issuer", `user:12345:67` | <https://addons.mozilla.org/developers/addon/api/key/> |
| `AMO_JWT_SECRET` | the "JWT secret" | the same page |

Check them with Actions, `Stores`, Run workflow, version left empty. It signs in to both stores
and reads the item, and changes nothing. `node scripts/stores.mjs check` does the same locally
with the four values in the environment. With a version filled in, the same workflow sends that
GitHub release's zips to both stores: for a release made before the keys existed, or to retry
after Chrome refused because an earlier version was still in review.

What the job does, `scripts/stores.mjs publish X.Y.Z`:

- **Chrome**: uploads `contextia-chrome-X.Y.Z.zip` and submits it for review; the store publishes
  it when the review passes. A version already in the store is skipped. If an earlier version is
  still in review, the API cannot submit another one: the job fails with that message, and the
  zip is uploaded by hand once the review ends (or the job re-run).
- **Firefox**: uploads `contextia-firefox-X.Y.Z.zip` to the listed channel with
  `contextia-source-X.Y.Z.zip` as its source, then sets the release notes (the release's section
  of `CHANGELOG.md`, as plain text, without the bullets that start `CLI:`, `Hooks:`, `Proxy:` or
  `README:`, which are not about the extension; so label each bullet with its part) and the notes to reviewer (the build steps below, under
  "Firefox AMO"). The licence carries over from the previous version. A version already on AMO
  is skipped.

Re-running the job is safe for the same reason. Neither store publishes before its review.

## Order

Numbers first, then artifacts, then the irreversible steps. npm and the stores
cannot be un-published, so nothing goes out before the tag exists.

1. **Bump every file in the table to the same number** and add a `## vX.Y.Z`
   section to `CHANGELOG.md` (the workflow uses it as the release notes). Then
   `npm install --package-lock-only`. Move `EXPIRED_BEFORE` in
   `packages/engine/src/detectors/url-credential-param.ts` to the first of the
   previous month (the engine reads no clock: signed URLs that expired before it
   are not reported).
2. `npm run verify`, then `npm run preflight`. Fix whatever fails. Do not
   continue on a FAIL.
3. Merge to `main` through a pull request and wait for CI to be green.
4. Optional dry run: Actions, `Release`, Run workflow. It builds and tests
   everything, the five standalone binaries included, and attaches the packages
   and the binaries to the run, without publishing.
5. **Tag the merge commit.** Lightweight, never annotated, so no name or email is
   written into the object:
   ```
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```
   The `Release` workflow checks the tag against the seven versions, runs the full
   suite, publishes the engine and then the CLI to npm with provenance, and
   creates the GitHub release with the two npm tarballs, the Chrome and Firefox
   zips, the source zip, a CycloneDX SBOM per package (`scripts/sbom.mjs`) and
   `SHA256SUMS`. A version already on npm is skipped, so
   re-running a failed run is safe.

   The standalone binaries (`contextia-linux-x64`, `contextia-linux-arm64`,
   `contextia-macos-arm64`, `contextia-macos-x64`, `contextia-windows-x64.exe`)
   are built and tested in the same run, each on a runner of its platform
   (`.github/workflows/binaries.yml`). The `attach-binaries` job then adds them
   to the release with `install.sh` and `NODE-LICENSE.txt`, and replaces
   `SHA256SUMS` with one that covers every file. It runs after npm, so a slow
   runner holds up only the binaries. Hosted macOS runners are sometimes never
   assigned: if a macOS job failed or was cancelled, open the run and choose
   **Re-run failed jobs**. The binaries are rebuilt from the same commit and
   `attach-binaries` runs again; nothing on npm changes.
6. Check npm: `npm view @sbr0nch/contextia version`, then prove the published
   artifact runs: `npx --yes @sbr0nch/contextia@X.Y.Z version`. Check the
   binaries the way a user gets them:
   `curl -fsSL https://github.com/sbr0nch/contextia/releases/download/vX.Y.Z/install.sh | CONTEXTIA_VERSION=X.Y.Z sh`,
   then `~/.local/bin/contextia version`.
7. **Chrome Web Store**: with the store keys, the `stores` job has submitted it; check the
   item in the developer dashboard shows the new version in review. By hand: upload
   `contextia-chrome-X.Y.Z.zip` from the release as a new version of the item. Listing text:
   `docs/store-listing.md`; images: `docs/store-assets/`.
8. **Firefox AMO**: with the store keys, the `stores` job has submitted it. By hand: upload
   `contextia-firefox-X.Y.Z.zip`, answer yes to the
   machine-generated code question, and upload `contextia-source-X.Y.Z.zip`. In
   the notes to reviewer give the Node version, `npm ci`, the
   `npm run build:firefox --workspace @sbr0nch/contextia-extension` command (the
   steps are in `packages/extension/BUILDING.md`), and point at
   `test/no-network.test.ts`, which fails the build if any network primitive
   appears in the source. Reviewers look for exactly that.
9. **Edge Add-ons** (Partner Center): upload the same Chrome zip. The first time
   it is a new listing; its ID differs from the Chrome one, so a policy for
   Edge names the Edge ID.
10. **Claude Code plugin**: nothing more. The merge in step 3 carried the new
   version in both manifests.

## Security fixes

If a released version was vulnerable, publish a GitHub Security Advisory as well
as the release. `Security > Advisories > New draft security advisory`, ecosystem
npm, with the affected range and the patched version. Users on the old version
get alerted and `npm audit` starts reporting it. A changelog entry does not do
either of those things.

## Things that have bitten us

- `server.listen(port)` with no host binds every interface. Pass the host.
- A body the scanner cannot read is unknown, not clean. Fail closed.
- Store validators flag every `innerHTML` write, even a constant one. Build
  nodes with `svgNode()` from `packages/extension/src/brand.ts`.
- Annotated tags embed the tagger's name, email and message. Use lightweight.
- Deleting a tag does not delete its GitHub release, and a release whose tag is
  gone becomes a draft that is easy to miss on the releases page.
