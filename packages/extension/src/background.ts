import { api } from './api.js'
import { getEffectiveSettings, refreshPolicy } from './storage.js'
import { isLoopbackUrl, postEvents, DEFAULT_STATS_URL, type CxEvent } from './reporter.js'
import { builtInOrigins, grantedExtraOrigins, syncExtraSites } from './sites.js'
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
api.permissions?.onAdded?.addListener(() => void sync())
api.permissions?.onRemoved?.addListener(() => void sync())
api.runtime.onStartup?.addListener(() => void sync()) // Firefox forgets registered scripts on restart
api.runtime.onInstalled.addListener(() => void syncMenu())

async function sync(): Promise<void> {
  await syncExtraSites()
  await syncMenu()
}

// Right-click on a selected name, on the sites Contextia watches: "Contextia: replace with a
// placeholder", as a person, a company or something else. The content script of the tab then
// looks for that name like one in the person's list, until the tab is closed (content.ts).
const MENU = 'cx-add'
const MENU_ITEMS: ReadonlyArray<readonly [string, string]> = [
  ['PERSON', 'A person'],
  ['COMPANY', 'A company'],
  ['TERM', 'Something else'],
]

async function syncMenu(): Promise<void> {
  const menus = api.contextMenus
  if (!menus) return
  try {
    const documentUrlPatterns = [...builtInOrigins(), ...(await grantedExtraOrigins())]
    await menus.removeAll()
    const done = (): void => void api.runtime.lastError // a menu that already exists is not an error here
    menus.create({ id: MENU, title: 'Contextia: replace with a placeholder', contexts: ['selection'], documentUrlPatterns }, done)
    for (const [id, title] of MENU_ITEMS) {
      menus.create({ id: `${MENU}:${id}`, parentId: MENU, title, contexts: ['selection'], documentUrlPatterns }, done)
    }
  } catch {
    // no menu is no reason to stop the worker
  }
}

api.contextMenus?.onClicked.addListener((info, tab) => {
  const id = String(info.menuItemId)
  if (!id.startsWith(`${MENU}:`) || tab?.id === undefined) return
  const msg = { type: 'cx-add-term', category: id.slice(MENU.length + 1), text: info.selectionText ?? '' }
  try {
    const p = api.tabs.sendMessage(tab.id, msg) as unknown as Promise<unknown> | undefined
    if (p && typeof p.then === 'function') p.catch(() => {}) // a tab without the content script
  } catch {
    // the tab went away
  }
})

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
