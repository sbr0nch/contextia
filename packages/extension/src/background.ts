import { api } from './api.js'
import { getEffectiveSettings, refreshPolicy } from './storage.js'
import { isLoopbackUrl, postEvents, DEFAULT_STATS_URL, type CxEvent } from './reporter.js'
import { syncExtraSites } from './sites.js'
import { opensWelcome } from './first-run.js'

// Service worker. Beyond existing, it batches secret-free catch events from the
// content scripts and forwards them to an optional LOCAL stats endpoint. If no
// endpoint is configured (the default), nothing is ever sent: zero network.

// A first install opens the local welcome page (see first-run.ts for when it does not).
api.runtime.onInstalled.addListener((details) => {
  void (async () => {
    let installType: string | undefined
    try {
      installType = (await api.management?.getSelf?.())?.installType
    } catch {
      installType = undefined // not offered here: decide from the policy alone
    }
    let managed: Record<string, unknown> | null
    try {
      managed = (await api.storage.managed.get(null)) as Record<string, unknown>
    } catch {
      managed = null // no managed storage, or (Firefox) no policy names the add-on
    }
    if (opensWelcome({ reason: details.reason, installType, managed })) {
      await api.tabs.create({ url: api.runtime.getURL('welcome.html') })
    }
  })()
})

// Sites added beyond the built-in ones (in Options, or by policy) get the content script once the
// browser has granted access to them. Kept in step whenever a grant or the policy changes.
void syncExtraSites()
api.permissions?.onAdded?.addListener(() => void syncExtraSites())
api.permissions?.onRemoved?.addListener(() => void syncExtraSites())
api.runtime.onStartup?.addListener(() => void syncExtraSites()) // Firefox forgets registered scripts on restart

// The administrator's policy: read now and whenever it changes, and kept where the pages and
// content scripts read it without waiting (see refreshPolicy).
void refreshPolicy()
api.storage.onChanged.addListener((_changes, area) => {
  if (area === 'managed') void refreshPolicy()
})

// The endpoint can be set by enterprise policy (chrome.storage.managed) or by the
// user in Options. Policy wins; either way it must be loopback or it's ignored.
async function endpoint(): Promise<string | null> {
  const { settings: s } = await getEffectiveSettings()
  if (!s.localStatsEnabled) return null // off by default → nothing is sent
  const url = s.localStatsUrl.trim() || DEFAULT_STATS_URL
  return isLoopbackUrl(url) ? url : null
}

let buffer: CxEvent[] = []
let timer: ReturnType<typeof setTimeout> | undefined

async function flush(): Promise<void> {
  timer = undefined
  if (buffer.length === 0) return
  const url = await endpoint()
  const batch = buffer
  buffer = []
  if (!url) return // feature off: drop, never queue indefinitely
  try {
    await postEvents(url, batch)
  } catch {
    // fire-and-forget: a missing/asleep endpoint must never affect the page
  }
}

api.runtime.onMessage.addListener((msg: unknown) => {
  const m = msg as { type?: string; event?: CxEvent } | null
  if (m?.type === 'cx-event' && m.event) {
    buffer.push(m.event)
    if (buffer.length >= 50) void flush()
    else if (!timer) timer = setTimeout(() => void flush(), 2000)
  }
})
