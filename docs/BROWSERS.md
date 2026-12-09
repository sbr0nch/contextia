# Browser support

Contextia is a single codebase. The extension API is accessed through a thin
cross-browser shim (`src/api.ts`) that prefers Firefox's `browser` namespace and
falls back to Chromium's `chrome`, so the same content/popup/options code runs on
all targets.

## Chrome / Edge / Brave / other Chromium

Use the default build: these are all Chromium and load the same output.

```bash
npm run build --workspace @sbr0nch/contextia-extension     # -> dist/
npm run package --workspace @sbr0nch/contextia-extension   # -> contextia.zip
```

Load unpacked: `chrome://extensions` (or `edge://extensions`) → Developer mode →
Load unpacked → select `packages/extension/dist`.

## Firefox

Firefox needs an event-page background and an add-on id, so it gets its own
manifest via a build flag (the JavaScript is identical).

```bash
npm run build:firefox --workspace @sbr0nch/contextia-extension     # -> dist-firefox/
npm run package:firefox --workspace @sbr0nch/contextia-extension   # -> contextia-firefox.zip
```

Load temporarily: `about:debugging#/runtime/this-firefox` → Load Temporary
Add-on → pick `packages/extension/dist-firefox/manifest.json`.

Requires Firefox 121+. `npm run test:firefox` installs the add-on in a real Firefox
(the one on the PATH, or `FIREFOX_BIN`) and checks the welcome page, popup, settings,
typed secrets, Block, Redact all, and files picked and dropped; CI runs it on every
change. In Firefox a pasted file that was held is pasted again once cleared: Firefox
keeps files out of a paste event an extension makes.
