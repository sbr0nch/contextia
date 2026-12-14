import { describe, it, expect, afterEach } from 'vitest'
import { detectors, PERSONAL_DATA } from '@sbr0nch/contextia-engine'
import {
  DEFAULT_SETTINGS,
  applyPolicy,
  getEffectiveSettings,
  getPolicy,
  personalDataOn,
  readPolicy,
  refreshPolicy,
  POLICY_KEY,
  setSettings,
  siteHost,
  withPersonalData,
} from '../src/storage.js'
import { M365_COPILOT, SUGGESTED_SITES, grantedExtraOrigins, hostOf, originFor, syncExtraSites } from '../src/sites.js'
import { readFileSync } from 'node:fs'

const defaults = detectors.filter((d) => d.defaultEnabled).map((d) => d.id)
const g = globalThis as unknown as { chrome: Record<string, any> }

afterEach(() => {
  delete g.chrome['storage'].managed
  delete g.chrome['permissions']
  delete g.chrome['scripting']
  delete g.chrome['runtime'].getManifest
})

describe('readPolicy', () => {
  it('keeps every well-formed field', () => {
    const raw = {
      mode: 'block',
      enabledDetectors: ['private_key'],
      personalData: true,
      severityOverrides: { jwt: 'critical' },
      allowlist: { values: ['demo-key'] },
      redactlist: { patterns: ['ACME-\\d+'] },
      userAllowlist: false,
      signature: true,
      localStatsUrl: 'http://127.0.0.1:8787/__contextia/events',
      extraSites: ['chat.example.com', 'https://m365.cloud.microsoft/chat', 'https://*.corp.example/*'],
    }
    expect(readPolicy(raw)).toEqual({
      ...raw,
      allowlist: { values: ['demo-key'], patterns: [] },
      redactlist: { values: [], patterns: ['ACME-\\d+'] },
      extraSites: ['chat.example.com', 'm365.cloud.microsoft', '*.corp.example'],
    })
  })

  // A typo in a policy file must lock nothing rather than break the page.
  it('leaves out fields of the wrong shape', () => {
    expect(
      readPolicy({
        mode: 'loud',
        enabledDetectors: 'private_key',
        personalData: 'yes',
        severityOverrides: { jwt: 'high', email: 'warning' },
        allowlist: { values: [1] },
        redactlist: 'ACME',
        userAllowlist: 0,
        signature: null,
        localStatsUrl: 'https://stats.example.com/events', // never off the machine
        extraSites: ['not a host', 'http://plain.example.com'],
      }),
    ).toEqual({ severityOverrides: { email: 'warning' }, extraSites: [] })
    expect(readPolicy(undefined)).toEqual({})
    expect(readPolicy(null)).toEqual({})
    expect(readPolicy('block')).toEqual({})
    expect(readPolicy(Object.assign(() => {}, { mode: 'block' }))).toEqual({})
    expect(readPolicy({ severityOverrides: ['critical'] })).toEqual({})
    expect(readPolicy({ severityOverrides: 'critical' })).toEqual({})
  })

  it('accepts each mode, and sets no field it was not given', () => {
    for (const mode of ['warn', 'auto-redact', 'block', 'off']) expect(readPolicy({ mode })).toEqual({ mode })
    expect(Object.keys(readPolicy({ mode: 'warn' }))).toEqual(['mode'])
    expect(Object.keys(readPolicy({}))).toEqual([])
  })
})

describe('siteHost', () => {
  it('turns a host, URL or match pattern on https into the host name', () => {
    expect(siteHost(' Chat.Example.com ')).toBe('chat.example.com')
    expect(siteHost('https://chat.example.com:8443/c/1')).toBe('chat.example.com')
    expect(siteHost('*.example.com')).toBe('*.example.com')
    expect(siteHost('a.example.com')).toBe('a.example.com')
    expect(siteHost('chat.x.io')).toBe('chat.x.io')
  })
  it('refuses anything else', () => {
    for (const v of ['', 'localhost', 'http://chat.example.com', 'ftp://x.example.com', 'a b.com', '-bad.example.com', 'chat.example.com evil', 'chat.example.com:abc']) {
      expect(siteHost(v), v).toBeNull()
    }
  })
})

describe('personal data switch', () => {
  it('adds the personal-data detectors to the defaults, and takes them away again', () => {
    const on = withPersonalData(null, true)
    expect(on).toEqual([...defaults, ...PERSONAL_DATA])
    expect(personalDataOn(on)).toBe(true)
    const off = withPersonalData(on, false)
    expect(off).toEqual(defaults)
    expect(personalDataOn(off)).toBe(false)
    expect(personalDataOn(null)).toBe(false)
    expect(personalDataOn(['email'])).toBe(false) // one of them is not the switch on
  })
  it('keeps the other choices in the list', () => {
    expect(withPersonalData(['private_key', 'email'], true)).toEqual(['private_key', ...PERSONAL_DATA])
  })
})

describe('applyPolicy', () => {
  const own = {
    ...DEFAULT_SETTINGS,
    mode: 'warn' as const,
    enabledDetectors: ['private_key', 'email'],
    allowlist: { values: ['mine'], patterns: [] },
    redactlist: { values: ['my-project'], patterns: [] },
  }

  it('changes nothing without a policy', () => {
    expect(applyPolicy(own, {})).toEqual(own)
  })

  it('puts every field the policy sets over the person’s own', () => {
    const s = applyPolicy(own, {
      mode: 'block',
      enabledDetectors: ['aws_access_key_id'],
      severityOverrides: { jwt: 'critical' },
      signature: true,
      localStatsUrl: 'http://localhost:9000/events',
    })
    expect(s.mode).toBe('block')
    expect(s.enabledDetectors).toEqual(['aws_access_key_id'])
    expect(s.severityOverrides).toEqual({ jwt: 'critical' })
    expect(s.signature).toBe(true)
    expect(s.localStatsEnabled).toBe(true)
    expect(s.localStatsUrl).toBe('http://localhost:9000/events')
  })

  it('adds its allow and redact lists to the person’s own', () => {
    const s = applyPolicy(own, {
      allowlist: { values: ['shared-demo'], patterns: ['^test-'] },
      redactlist: { values: ['ACME', 'my-project'], patterns: [] },
    })
    expect(s.allowlist).toEqual({ values: ['mine', 'shared-demo'], patterns: ['^test-'] })
    expect(s.redactlist).toEqual({ values: ['my-project', 'ACME'], patterns: [] })
  })

  it('drops the person’s own allow list when allowing is not permitted', () => {
    expect(applyPolicy(own, { userAllowlist: false }).allowlist).toEqual({ values: [], patterns: [] })
    expect(applyPolicy(own, { userAllowlist: false, allowlist: { values: ['ok'], patterns: [] } }).allowlist).toEqual({ values: ['ok'], patterns: [] })
  })

  it('forces the personal-data detectors on or off', () => {
    expect(personalDataOn(applyPolicy(DEFAULT_SETTINGS, { personalData: true }).enabledDetectors)).toBe(true)
    const off = applyPolicy({ ...own, enabledDetectors: withPersonalData(null, true) }, { personalData: false })
    expect(off.enabledDetectors).toEqual(defaults)
  })
})

describe('managed storage', () => {
  it('keeps a copy of the browser’s policy, which the pages read', async () => {
    g.chrome['storage'].managed = { get: async () => ({ mode: 'block', userAllowlist: false, junk: 1 }) }
    await setSettings({ ...DEFAULT_SETTINGS, mode: 'warn', allowlist: { values: ['x'], patterns: [] } })
    expect(await getPolicy()).toEqual({}) // nothing read yet
    expect(await refreshPolicy()).toEqual({ mode: 'block', userAllowlist: false })
    expect((await chrome.storage.local.get(POLICY_KEY))[POLICY_KEY]).toEqual({ mode: 'block', userAllowlist: false })
    expect(await getPolicy()).toEqual({ mode: 'block', userAllowlist: false })
    // the content scripts and pages watch this key name
    expect(Object.keys(await chrome.storage.local.get(null)).sort()).toEqual(['policy', 'settings'])
    const { settings } = await getEffectiveSettings()
    expect(settings.mode).toBe('block')
    expect(settings.allowlist.values).toEqual([])
  })

  it('writes only when the policy changed, and drops the copy when the policy goes', async () => {
    let writes = 0
    const set = g.chrome['storage'].local.set
    g.chrome['storage'].local.set = async (o: Record<string, unknown>) => { writes++; await set(o) }
    g.chrome['storage'].managed = { get: async () => ({ mode: 'block' }) }
    await refreshPolicy()
    await refreshPolicy()
    expect(writes).toBe(1)
    g.chrome['storage'].managed = { get: async () => ({}) }
    await refreshPolicy()
    expect(await chrome.storage.local.get(null)).toEqual({})
    g.chrome['storage'].local.set = set
  })

  it('is an empty policy when the browser has none, or throws', async () => {
    expect(await refreshPolicy()).toEqual({})
    g.chrome['storage'].managed = { get: async () => { throw new Error('Managed storage manifest not found') } }
    expect(await refreshPolicy()).toEqual({})
    expect(await chrome.storage.local.get(null)).toEqual({})
  })
})

describe('extra sites', () => {
  const BUILT_IN = ['https://chatgpt.com/*', 'https://claude.ai/*']
  function stub(origins: string[], registered: { id: string; matches: string[] }[] = []) {
    const calls: string[] = []
    g.chrome['runtime'].getManifest = () => ({ content_scripts: [{ matches: BUILT_IN, js: ['content.js'] }] })
    g.chrome['permissions'] = { getAll: async () => ({ origins }) }
    g.chrome['scripting'] = {
      getRegisteredContentScripts: async () => registered,
      unregisterContentScripts: async () => void calls.push('unregister'),
      registerContentScripts: async (s: { matches: string[] }[]) => void calls.push(`register ${s[0]!.matches.join(' ')}`),
    }
    return calls
  }

  it('lists only the granted https sites beyond the built-in ones', async () => {
    stub([...BUILT_IN, 'http://127.0.0.1/*', 'https://m365.cloud.microsoft/*', 'https://a.example.com/*'])
    expect(await grantedExtraOrigins()).toEqual(['https://a.example.com/*', 'https://m365.cloud.microsoft/*'])
  })

  it('registers the content script on them', async () => {
    const calls = stub([...BUILT_IN, 'https://b.example.com/*', 'https://a.example.com/*'])
    await syncExtraSites()
    expect(calls).toEqual(['register https://a.example.com/* https://b.example.com/*'])
  })

  it('leaves a registration that already matches alone, and replaces one that does not', async () => {
    let calls = stub(['https://a.example.com/*'], [{ id: 'cx-extra-sites', matches: ['https://a.example.com/*'] }])
    await syncExtraSites()
    expect(calls).toEqual([])
    calls = stub(['https://b.example.com/*'], [{ id: 'cx-extra-sites', matches: ['https://a.example.com/*'] }])
    await syncExtraSites()
    expect(calls).toEqual(['unregister', 'register https://b.example.com/*'])
  })

  it('unregisters when the last site is removed', async () => {
    const calls = stub(BUILT_IN, [{ id: 'cx-extra-sites', matches: ['https://a.example.com/*'] }])
    await syncExtraSites()
    expect(calls).toEqual(['unregister'])
  })

  it('does nothing without the scripting API, and never throws', async () => {
    await expect(syncExtraSites()).resolves.toBeUndefined()
    stub(['https://a.example.com/*'])
    g.chrome['scripting'].registerContentScripts = async () => { throw new Error('Duplicate script ID') }
    await expect(syncExtraSites()).resolves.toBeUndefined()
  })

  it('names Microsoft 365 Copilot by its hosts', () => {
    expect(M365_COPILOT.map(originFor).map(hostOf)).toEqual([...M365_COPILOT])
    expect(originFor('m365.cloud.microsoft')).toBe('https://m365.cloud.microsoft/*')
  })
})

describe('suggested AI chats', () => {
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'))
  const hosts = SUGGESTED_SITES.flatMap((s) => [...s.hosts])

  it('are plain host names, asked for at the host level', () => {
    for (const h of hosts) {
      expect(siteHost(h), h).toBe(h)
      expect(h.startsWith('*.'), h).toBe(false)
      expect(hostOf(originFor(h))).toBe(h)
    }
  })

  // A host added to the manifest disables the extension on update until the person accepts it.
  it('are not in the manifest, and not the Microsoft 365 hosts it offers separately', () => {
    const declared = JSON.stringify([manifest.host_permissions, manifest.content_scripts])
    for (const h of hosts) {
      expect(declared.includes(h), h).toBe(false)
      expect(M365_COPILOT.includes(h), h).toBe(false)
    }
  })

  it('name each chat once', () => {
    expect(new Set(hosts).size).toBe(hosts.length)
    expect(new Set(SUGGESTED_SITES.map((s) => s.name)).size).toBe(SUGGESTED_SITES.length)
    expect(SUGGESTED_SITES.map((s) => s.name)).toEqual(['Mistral Le Chat', 'Grok', 'Poe', 'Meta AI', 'Qwen Chat', 'Kimi'])
  })
})

describe('managed schema', () => {
  const schema = JSON.parse(readFileSync(new URL('../public/managed_schema.json', import.meta.url), 'utf8'))
  const manifest = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url), 'utf8'))

  it('is the schema the manifest names', () => {
    expect(manifest.storage.managed_schema).toBe('managed_schema.json')
  })

  // Every field readPolicy understands is described to the browser, and nothing else.
  it('describes exactly the fields the extension reads', () => {
    const full = {
      mode: 'warn', enabledDetectors: [], personalData: true, severityOverrides: {},
      allowlist: { values: [], patterns: [] }, redactlist: { values: [], patterns: [] },
      userAllowlist: true, signature: true, localStatsUrl: 'http://127.0.0.1:8787/x', extraSites: [],
      pseudonyms: true, restore: true, dictionary: [], confidential: true, confidentialTerms: [],
    }
    expect(Object.keys(readPolicy(full)).sort()).toEqual(Object.keys(schema.properties).sort())
    expect(schema.properties.mode.enum).toEqual(['warn', 'auto-redact', 'block', 'off'])
  })

  // A permission with a warning disables the extension on update until the person accepts it.
  // contextMenus (the right-click "replace with a placeholder") has none, in Chrome and in Firefox.
  it('asks only for permissions without an install-time warning', () => {
    expect(manifest.permissions).toEqual(['storage', 'scripting', 'contextMenus'])
    expect(manifest.optional_host_permissions).toContain('https://*/*')
  })
})
