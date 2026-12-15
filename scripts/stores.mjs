// Sends a release to the Chrome Web Store and to Firefox Add-ons (AMO).
//
//   node scripts/stores.mjs check                 # are the keys there, and do they work? changes nothing
//   node scripts/stores.mjs publish 2.8.0 out     # out/ holds the release files of that version
//
// Keys, from the environment (repository secrets in release.yml; RELEASING.md says how to make
// them). A store whose keys are missing is skipped with a notice, so a release without them
// still finishes, and its zips are uploaded by hand as before.
//   CWS_SERVICE_ACCOUNT   the JSON key of a Google Cloud service account added to the Chrome
//                         Web Store dashboard (Account, Service accounts)
//   CWS_PUBLISHER_ID      the publisher ID, from the dashboard's Account page
//   AMO_JWT_ISSUER        AMO API key ("JWT issuer"), from addons.mozilla.org/developers/addon/api/key/
//   AMO_JWT_SECRET        AMO API secret ("JWT secret")
//
// Chrome gets out/contextia-chrome-<version>.zip and submits it for review; it is published when
// Google approves it. Firefox gets out/contextia-firefox-<version>.zip as a listed version, with
// out/contextia-source-<version>.zip as its source and the CHANGELOG section as release notes.
// A version already in a store is not sent again, so a failed run can simply be re-run.
// No dependencies: Node 22 or later (fetch, FormData, Blob).

import { createSign, createHmac, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, basename } from 'node:path'

const CWS_ITEM = process.env.CWS_ITEM_ID || 'kldddgogldmgapnfhhffdmlooaghmfha'
const CWS_API = process.env.CWS_API || 'https://chromewebstore.googleapis.com'
const AMO_API = process.env.AMO_API || 'https://addons.mozilla.org'
const AMO_ADDON = process.env.AMO_ADDON || 'contextia'
const SCOPE = 'https://www.googleapis.com/auth/chromewebstore'
const POLL_MS = Number(process.env.STORES_POLL_MS || 5000)

const b64url = (b) => Buffer.from(b).toString('base64url')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const notice = (msg) => console.log(process.env.GITHUB_ACTIONS ? `::notice::${msg}` : msg)

class StoreError extends Error {}

async function call(url, init, what) {
  const res = await fetch(url, init)
  const text = await res.text()
  let body
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    body = { raw: text.slice(0, 500) }
  }
  if (!res.ok) {
    const detail = body?.error?.message || body?.detail || body?.raw || JSON.stringify(body).slice(0, 500)
    throw new StoreError(`${what}: HTTP ${res.status}: ${detail}`)
  }
  return body
}

// ---------------------------------------------------------------- Chrome Web Store (API v2)

function chromeKeys() {
  const raw = process.env.CWS_SERVICE_ACCOUNT
  const publisher = process.env.CWS_PUBLISHER_ID
  if (!raw || !publisher) return null
  let account
  try {
    account = JSON.parse(raw)
  } catch {
    throw new StoreError('Chrome: CWS_SERVICE_ACCOUNT is not JSON: paste the whole key file, braces included')
  }
  if (!account.client_email || !account.private_key) {
    throw new StoreError('Chrome: CWS_SERVICE_ACCOUNT has no client_email or private_key: it should be a service account key file')
  }
  return { account, publisher: publisher.trim() }
}

async function chromeToken({ account }) {
  const now = Math.floor(Date.now() / 1000)
  const aud = account.token_uri || 'https://oauth2.googleapis.com/token'
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({ iss: account.client_email, scope: SCOPE, aud, iat: now, exp: now + 3600 }))
  const signer = createSign('RSA-SHA256')
  signer.update(`${head}.${claims}`)
  const jwt = `${head}.${claims}.${b64url(signer.sign(account.private_key))}`
  const body = new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt })
  const res = await call(aud, { method: 'POST', body }, 'Chrome: getting a token for the service account')
  if (!res.access_token) throw new StoreError('Chrome: the token answer has no access_token')
  return res.access_token
}

const chromeItem = (keys) => `${CWS_API}/v2/publishers/${encodeURIComponent(keys.publisher)}/items/${CWS_ITEM}`

async function chromeStatus(keys, token) {
  return call(`${chromeItem(keys)}:fetchStatus`, { headers: { Authorization: `Bearer ${token}` } },
    'Chrome: reading the item (is the service account added in the dashboard, and the publisher ID right?)')
}

const versionsIn = (status) =>
  [status.publishedItemRevisionStatus, status.submittedItemRevisionStatus]
    .flatMap((r) => r?.distributionChannels ?? [])
    .map((c) => c.crxVersion)
    .filter(Boolean)

async function chromeCheck() {
  const keys = chromeKeys()
  if (!keys) return notice('Chrome Web Store: not set up (CWS_SERVICE_ACCOUNT and CWS_PUBLISHER_ID)'), false
  const token = await chromeToken(keys)
  const s = await chromeStatus(keys, token)
  const live = s.publishedItemRevisionStatus?.distributionChannels?.[0]?.crxVersion ?? 'none'
  const review = s.submittedItemRevisionStatus?.state ?? 'nothing submitted'
  console.log(`Chrome Web Store: keys work. Live version ${live}; submission: ${review}.`)
  return true
}

async function chromePublish(version, dir) {
  const keys = chromeKeys()
  if (!keys) return notice('Chrome Web Store: not set up, skipped. Upload the Chrome zip from the release by hand.'), 'skipped'
  const zip = join(dir, `contextia-chrome-${version}.zip`)
  if (!existsSync(zip)) throw new StoreError(`Chrome: ${zip} is missing`)
  const token = await chromeToken(keys)
  const auth = { Authorization: `Bearer ${token}` }
  const before = await chromeStatus(keys, token)
  if (versionsIn(before).includes(version)) return console.log(`Chrome Web Store: ${version} is already there.`), 'already'
  if (before.submittedItemRevisionStatus?.state === 'PENDING_REVIEW') {
    throw new StoreError('Chrome: another version is still in review, and the store takes no new one until it is done. Re-run this job after the review, or cancel that submission in the dashboard.')
  }

  const up = await call(`${CWS_API}/upload/v2/publishers/${encodeURIComponent(keys.publisher)}/items/${CWS_ITEM}:upload`,
    { method: 'POST', headers: { ...auth, 'Content-Type': 'application/zip' }, body: await readFile(zip) }, 'Chrome: uploading the zip')
  let state = up.uploadState
  for (let i = 0; state === 'IN_PROGRESS' && i < 60; i++) {
    await sleep(POLL_MS)
    state = (await chromeStatus(keys, token)).lastAsyncUploadState
  }
  if (state !== 'SUCCEEDED') throw new StoreError(`Chrome: the upload ended as ${state}. The dashboard says why.`)

  const pub = await call(`${chromeItem(keys)}:publish`,
    { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ publishType: 'DEFAULT_PUBLISH' }) },
    'Chrome: submitting for review')
  for (const w of pub.warningInfo?.warnings ?? []) console.log(`  warning: ${w.reason}: ${w.description}`)
  console.log(`Chrome Web Store: ${version} uploaded and submitted (${pub.state ?? 'submitted'}). It goes live when Google approves it.`)
  return 'sent'
}

// ---------------------------------------------------------------- Firefox Add-ons (AMO API v5)

function amoKeys() {
  const iss = process.env.AMO_JWT_ISSUER
  const secret = process.env.AMO_JWT_SECRET
  return iss && secret ? { iss: iss.trim(), secret: secret.trim() } : null
}

// A fresh token for each request: AMO wants a unique jti, and a token lives at most 5 minutes.
function amoAuth({ iss, secret }) {
  const now = Math.floor(Date.now() / 1000)
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const claims = b64url(JSON.stringify({ iss, jti: randomUUID(), iat: now, exp: now + 60 }))
  const sig = b64url(createHmac('sha256', secret).update(`${head}.${claims}`).digest())
  return { Authorization: `JWT ${head}.${claims}.${sig}` }
}

const amoAddon = `${AMO_API}/api/v5/addons/addon/${AMO_ADDON}`

async function amoCheck() {
  const keys = amoKeys()
  if (!keys) return notice('Firefox Add-ons: not set up (AMO_JWT_ISSUER and AMO_JWT_SECRET)'), false
  const me = await call(`${AMO_API}/api/v5/accounts/profile/`, { headers: amoAuth(keys) }, 'Firefox: checking the API key')
  const addon = await call(`${amoAddon}/`, { headers: amoAuth(keys) }, 'Firefox: reading the add-on')
  const authors = (addon.authors ?? []).map((a) => a.id)
  if (authors.length && !authors.includes(me.id)) throw new StoreError(`Firefox: the key belongs to ${me.name || me.id}, who is not an author of ${AMO_ADDON}`)
  console.log(`Firefox Add-ons: keys work (${me.name || me.username}). Live version ${addon.current_version?.version ?? 'none'}.`)
  return true
}

async function amoHas(keys, version) {
  const res = await fetch(`${amoAddon}/versions/${encodeURIComponent(version)}/`, { headers: amoAuth(keys) })
  if (res.status === 404) return false
  if (!res.ok) throw new StoreError(`Firefox: looking for version ${version}: HTTP ${res.status}`)
  return true
}

function form(fields) {
  const f = new FormData()
  for (const [k, v] of Object.entries(fields)) {
    if (typeof v === 'string') f.append(k, v)
    else f.append(k, new Blob([v.data]), v.name)
  }
  return f
}

const approvalNotes = (version) => `Source: contextia-source-${version}.zip, the same as https://github.com/sbr0nch/contextia (tag v${version}).
Build with Node 22 or later and npm 10 or later:

    npm ci
    npm run build:engine
    cd packages/extension
    node build.mjs --firefox

dist-firefox/ is the content of the uploaded zip; only version_name in manifest.json differs (it carries a build number and a time). esbuild bundles src/ and the detection engine from packages/engine; nothing is minified. test/no-network.test.ts fails the build if any network primitive appears in the extension source.`

async function releaseNotes(dir, version) {
  const file = join(dir, 'NOTES.md')
  const md = existsSync(file) ? await readFile(file, 'utf8') : ''
  // AMO shows plain text: keep the words, drop the markdown around them. A bullet labelled with a
  // part the extension does not contain (CLI, Hooks, ...) says nothing to the add-on's users.
  const text = md
    .replace(/\n {2,}/g, ' ') // a wrapped bullet becomes one line
    .split('\n')
    .filter((line) => !NOT_THE_EXTENSION.test(line))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/^- /gm, '• ')
    .trim()
  return (text || `No change to the extension itself: ${version} is released with the other parts of Contextia so that all of them carry one version number.`).slice(0, 3000)
}
const NOT_THE_EXTENSION = /^- (CLI|Hooks|Proxy|README|Claude Code plugin|Plugin|Binaries|GitHub Action|Pre-commit):/i

async function amoPublish(version, dir) {
  const keys = amoKeys()
  if (!keys) return notice('Firefox Add-ons: not set up, skipped. Upload the Firefox zip and the source zip from the release by hand.'), 'skipped'
  const zip = join(dir, `contextia-firefox-${version}.zip`)
  const src = join(dir, `contextia-source-${version}.zip`)
  for (const f of [zip, src]) if (!existsSync(f)) throw new StoreError(`Firefox: ${f} is missing`)
  if (await amoHas(keys, version)) return console.log(`Firefox Add-ons: ${version} is already there.`), 'already'

  const up = await call(`${AMO_API}/api/v5/addons/upload/`,
    { method: 'POST', headers: amoAuth(keys), body: form({ upload: { data: await readFile(zip), name: basename(zip) }, channel: 'listed' }) },
    'Firefox: uploading the zip')
  let detail = up
  for (let i = 0; !detail.processed && i < 120; i++) {
    await sleep(POLL_MS)
    detail = await call(`${AMO_API}/api/v5/addons/upload/${up.uuid}/`, { headers: amoAuth(keys) }, 'Firefox: waiting for validation')
  }
  if (!detail.processed) throw new StoreError('Firefox: validation did not finish in 10 minutes. Re-run this job.')
  if (!detail.valid) {
    const errors = (detail.validation?.messages ?? []).filter((m) => m.type === 'error').map((m) => `  ${m.message}`)
    throw new StoreError(`Firefox: the zip did not pass validation:\n${errors.join('\n') || '  (no message: see the upload in the Developer Hub)'}`)
  }

  const created = await call(`${amoAddon}/versions/`,
    { method: 'POST', headers: amoAuth(keys), body: form({ upload: up.uuid, source: { data: await readFile(src), name: basename(src) } }) },
    'Firefox: creating the version')
  await call(`${amoAddon}/versions/${created.id}/`,
    { method: 'PATCH', headers: { ...amoAuth(keys), 'Content-Type': 'application/json' },
      body: JSON.stringify({ release_notes: { 'en-US': await releaseNotes(dir, version) }, approval_notes: approvalNotes(version) }) },
    'Firefox: adding the release notes')
  console.log(`Firefox Add-ons: ${version} submitted with its source. It goes live when Mozilla's review passes, usually within a day.`)
  return 'sent'
}

// ---------------------------------------------------------------- main

async function both(fn) {
  const failures = []
  for (const [store, run] of [['Chrome', fn.chrome], ['Firefox', fn.firefox]]) {
    try {
      await run()
    } catch (e) {
      failures.push(e)
      console.error(process.env.GITHUB_ACTIONS ? `::error::${e.message}` : e.message)
      if (!(e instanceof StoreError)) console.error(e)
      void store
    }
  }
  return failures.length ? 1 : 0
}

const [cmd, version, dir = 'out'] = process.argv.slice(2)
if (cmd === 'check') {
  process.exitCode = await both({ chrome: chromeCheck, firefox: amoCheck })
} else if (cmd === 'publish' && /^\d+\.\d+\.\d+$/.test(version ?? '')) {
  process.exitCode = await both({ chrome: () => chromePublish(version, dir), firefox: () => amoPublish(version, dir) })
} else {
  console.error('usage: node scripts/stores.mjs check | publish <x.y.z> [dir]')
  process.exitCode = 2
}
