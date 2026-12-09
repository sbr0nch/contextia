import { api } from './api.js'

// Sites beyond the ones built into the manifest. Adding a site to the manifest makes Chrome
// disable the extension on update until the person accepts the new permission, so every other
// site is asked for at run time instead: the person (or the policy's list, with one click) grants
// access to it, and the content script is registered for exactly the sites granted.

/** Microsoft 365 Copilot Chat for work and school accounts (copilot.cloud.microsoft forwards to it). */
export const M365_COPILOT: readonly string[] = ['m365.cloud.microsoft', 'copilot.cloud.microsoft']

/**
 * Other well-known AI chats, offered in Options with one click each. Not in the manifest: a new
 * host permission there disables the extension on update until the person accepts it. Each host
 * is the one the chat itself runs on (kimi.com and meta.ai forward to their www host), and the
 * whole host is the chat, so a host-level match covers it and nothing else.
 */
export const SUGGESTED_SITES: readonly { name: string; hosts: readonly string[] }[] = [
  { name: 'Mistral Le Chat', hosts: ['chat.mistral.ai'] },
  { name: 'Grok', hosts: ['grok.com'] },
  { name: 'Poe', hosts: ['poe.com'] },
  { name: 'Meta AI', hosts: ['www.meta.ai'] },
  { name: 'Qwen Chat', hosts: ['chat.qwen.ai'] },
  { name: 'Kimi', hosts: ['www.kimi.com'] },
]

const SCRIPT_ID = 'cx-extra-sites'

export const originFor = (host: string): string => `https://${host}/*`

/** `https://chat.example.com/*` → `chat.example.com`. */
export const hostOf = (origin: string): string => origin.replace(/^https:\/\//, '').replace(/\/\*$/, '')

/** The match patterns the manifest already covers. */
export function builtInOrigins(): string[] {
  const m = api.runtime.getManifest()
  return (m.content_scripts ?? []).flatMap((c) => c.matches ?? [])
}

/** The extra sites the browser has granted, as match patterns, sorted. */
export async function grantedExtraOrigins(): Promise<string[]> {
  const { origins = [] } = await api.permissions.getAll()
  const built = new Set(builtInOrigins())
  return origins.filter((o) => o.startsWith('https://') && !built.has(o)).sort()
}

/** Register the content script on the granted extra sites, and only there. */
export async function syncExtraSites(): Promise<void> {
  try {
    if (!api.scripting?.registerContentScripts) return
    const want = await grantedExtraOrigins()
    const have = await api.scripting.getRegisteredContentScripts({ ids: [SCRIPT_ID] })
    const current = [...(have[0]?.matches ?? [])].sort()
    if (have.length > 0 && current.join(' ') === want.join(' ')) return
    if (have.length > 0) await api.scripting.unregisterContentScripts({ ids: [SCRIPT_ID] })
    if (want.length === 0) return
    await api.scripting.registerContentScripts([
      { id: SCRIPT_ID, matches: want, js: ['content.js'], runAt: 'document_idle' },
    ])
  } catch {
    // a site list that cannot be registered must never stop the worker
  }
}
