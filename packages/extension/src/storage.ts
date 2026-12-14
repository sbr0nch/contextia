import { detectors, PERSONAL_DATA, cleanCategory, MAX_ENTRIES, termKey, type Config, type Severity, type Finding, type DictionaryEntry } from '@sbr0nch/contextia-engine'
import { api } from './api.js'
import { isLoopbackUrl } from './reporter.js'

export type Mode = 'warn' | 'auto-redact' | 'block' | 'off'

export interface Allowlist {
  values: string[]
  patterns: string[]
}

export interface Settings {
  mode: Mode
  /** null = engine defaults (criticals on, warnings off). */
  enabledDetectors: string[] | null
  severityOverrides: Record<string, Severity>
  allowlist: Allowlist
  /** The user's own values/patterns to always flag and redact. */
  redactlist: Allowlist
  /** Append a one-line note that Contextia redacted the text. Off by default. */
  signature: boolean
  /** Mirror catch counts to the local dashboard. Off by default → zero-network. */
  localStatsEnabled: boolean
  /**
   * Optional loopback URL override. Empty = use the proxy's default endpoint.
   * Only loopback URLs are ever used; anything else is ignored.
   */
  localStatsUrl: string
  /**
   * Replace what is found with numbered placeholders that say what it was ([EMAIL_1], [IBAN_2]),
   * the same placeholder for the same value within the tab. Off: ⟨redacted:type⟩ as before.
   */
  pseudonyms: boolean
  /**
   * Show what a placeholder stands for when the pointer is on it, and put the values back in text
   * copied from the page. On this computer only: the page keeps the placeholders.
   */
  restore: boolean
  /** The person's own list of names (customers, projects, people), imported from a CSV. */
  dictionary: DictionaryEntry[]
  /** Warn when a text says it is confidential ("Streng vertraulich", "Riservato"). Off by default. */
  confidential: boolean
  /** The person's own words that mark a confidential text (a project, a system). */
  confidentialTerms: string[]
}

export type LogAction = 'flagged' | 'redacted' | 'allowed' | 'blocked'

/** A detection record. It deliberately never stores the matched secret value. */
export interface LogEntry {
  ts: number
  site: string
  type: string
  severity: Severity
  action: LogAction
}

export interface Stats {
  caught: number
  redacted: number
  leaked: number
  allowed: number
}

export const DEFAULT_SETTINGS: Settings = {
  mode: 'warn',
  enabledDetectors: null,
  severityOverrides: {},
  allowlist: { values: [], patterns: [] },
  redactlist: { values: [], patterns: [] },
  signature: false,
  localStatsEnabled: false,
  localStatsUrl: '',
  pseudonyms: true,
  restore: true,
  dictionary: [],
  confidential: false,
  confidentialTerms: [],
}

const SETTINGS_KEY = 'settings'
const LOG_KEY = 'log'
const STATS_KEY = 'stats'
const LOG_MAX = 200

export async function getSettings(): Promise<Settings> {
  const r = await api.storage.local.get(SETTINGS_KEY)
  return { ...DEFAULT_SETTINGS, ...((r[SETTINGS_KEY] as Partial<Settings>) ?? {}) }
}

export async function setSettings(settings: Settings): Promise<void> {
  await api.storage.local.set({ [SETTINGS_KEY]: settings })
}

/**
 * What an administrator can set through the browser's enterprise policy (storage.managed;
 * managed_schema.json describes it to Chrome and Edge). A field the policy sets wins over the
 * person's own choice and shows as locked in Options.
 */
export interface Policy {
  mode?: Mode
  /** The exact detectors to run. */
  enabledDetectors?: string[]
  /** true: also the personal-data detectors; false: never them. */
  personalData?: boolean
  severityOverrides?: Record<string, Severity>
  /** Values and patterns never flagged, for everyone. Added to the person's own. */
  allowlist?: Allowlist
  /** Values and patterns always flagged and redacted (company names, project code names). */
  redactlist?: Allowlist
  /** false: nobody can allow a finding (no Allow buttons, and their own allow list is ignored). */
  userAllowlist?: boolean
  signature?: boolean
  /** Loopback URL that receives the catch counts; setting it turns the counts on. */
  localStatsUrl?: string
  /** More sites to watch, as host names (`chat.example.com`). Each still needs the browser's grant. */
  extraSites?: string[]
  /** Numbered placeholders ([EMAIL_1]) or ⟨redacted:type⟩. */
  pseudonyms?: boolean
  /** Show and copy the values behind the placeholders on this computer. */
  restore?: boolean
  /** Names everyone's list holds (customers, projects). Added to the person's own. */
  dictionary?: DictionaryEntry[]
  /** Warn when a text says it is confidential. */
  confidential?: boolean
  /** Words that mark a confidential text in this organization. Added to the person's own. */
  confidentialTerms?: string[]
}

const MODES: readonly Mode[] = ['warn', 'auto-redact', 'block', 'off']
const SEVERITIES: readonly Severity[] = ['critical', 'warning']
const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) && v.every((x) => typeof x === 'string') ? (v as string[]) : undefined
const list = (v: unknown): Allowlist | undefined => {
  if (!v || typeof v !== 'object') return undefined
  const o = v as Record<string, unknown>
  const values = o['values'] === undefined ? [] : strings(o['values'])
  const patterns = o['patterns'] === undefined ? [] : strings(o['patterns'])
  return values && patterns ? { values, patterns } : undefined
}
/** `chat.example.com`, or a URL or match pattern on https, becomes the host name; anything else is dropped. */
export function siteHost(v: string): string | null {
  const t = v.trim().toLowerCase()
  const m = /^(?:https:\/\/)?((?:\*\.)?[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+)(?::\d+)?(?:\/.*)?$/.exec(t)
  return m ? m[1]! : null
}

/** A list of names as a policy or old settings hold it, keeping only well-formed entries. */
export function readDictionary(v: unknown): DictionaryEntry[] | undefined {
  if (!Array.isArray(v)) return undefined
  const out: DictionaryEntry[] = []
  for (const e of v) {
    if (out.length >= MAX_ENTRIES) break
    if (!e || typeof e !== 'object') continue
    const o = e as Record<string, unknown>
    if (typeof o['term'] !== 'string' || o['term'].trim().length < 2) continue
    out.push({
      term: o['term'].trim(),
      category: cleanCategory(typeof o['category'] === 'string' ? o['category'] : ''),
      fuzzy: o['fuzzy'] === true,
    })
  }
  return out
}

/**
 * The person's list with more names added at the end: a name already in it (written the same way,
 * in capitals or not) is not added twice, and the list stops at MAX_ENTRIES.
 */
export function addToList(list: readonly DictionaryEntry[], more: readonly DictionaryEntry[]): { list: DictionaryEntry[]; added: number; full: number } {
  const have = new Set(list.map((e) => termKey(e.term)))
  const fresh = more.filter((e) => {
    const key = termKey(e.term)
    if (key === '' || have.has(key)) return false
    have.add(key)
    return true
  })
  const room = Math.max(0, MAX_ENTRIES - list.length)
  return { list: [...list, ...fresh.slice(0, room)], added: Math.min(room, fresh.length), full: Math.max(0, fresh.length - room) }
}

/**
 * The policy as the browser hands it over, keeping only well-formed fields. A field of the
 * wrong type is left out, so a typo in a policy file locks nothing instead of breaking the page.
 */
export function readPolicy(raw: unknown): Policy {
  if (!raw || typeof raw !== 'object') return {}
  const r = raw as Record<string, unknown>
  const p: Policy = {}
  if (MODES.includes(r['mode'] as Mode)) p.mode = r['mode'] as Mode
  const enabled = strings(r['enabledDetectors'])
  if (enabled) p.enabledDetectors = enabled
  if (typeof r['personalData'] === 'boolean') p.personalData = r['personalData']
  const sev = r['severityOverrides']
  if (sev && typeof sev === 'object' && !Array.isArray(sev)) {
    const entries = Object.entries(sev).filter(([, v]) => SEVERITIES.includes(v as Severity))
    p.severityOverrides = Object.fromEntries(entries) as Record<string, Severity>
  }
  const allow = list(r['allowlist'])
  if (allow) p.allowlist = allow
  const red = list(r['redactlist'])
  if (red) p.redactlist = red
  if (typeof r['userAllowlist'] === 'boolean') p.userAllowlist = r['userAllowlist']
  if (typeof r['signature'] === 'boolean') p.signature = r['signature']
  if (typeof r['localStatsUrl'] === 'string' && isLoopbackUrl(r['localStatsUrl'])) p.localStatsUrl = r['localStatsUrl']
  const sites = strings(r['extraSites'])
  if (sites) p.extraSites = [...new Set(sites.map(siteHost).filter((h): h is string => h !== null))]
  if (typeof r['pseudonyms'] === 'boolean') p.pseudonyms = r['pseudonyms']
  if (typeof r['restore'] === 'boolean') p.restore = r['restore']
  const dictionary = readDictionary(r['dictionary'])
  if (dictionary) p.dictionary = dictionary
  if (typeof r['confidential'] === 'boolean') p.confidential = r['confidential']
  const terms = strings(r['confidentialTerms'])
  if (terms) p.confidentialTerms = terms.map((t) => t.trim()).filter(Boolean)
  return p
}

// The browser's first read of managed storage can take seconds (Chromium waits for its policy
// service), so nothing waits on it: the service worker reads the policy and keeps a copy under
// this key, which pages and content scripts read at once and watch for changes.
export const POLICY_KEY = 'policy'

/** Read the policy from the browser and keep the copy current. The service worker calls this. */
export async function refreshPolicy(): Promise<Policy> {
  let policy: Policy
  try {
    policy = readPolicy(await api.storage.managed.get(null))
  } catch {
    policy = {} // no managed storage here, or (Firefox) no policy names the add-on
  }
  const r = await api.storage.local.get(POLICY_KEY)
  if (JSON.stringify(r[POLICY_KEY] ?? {}) !== JSON.stringify(policy)) {
    if (Object.keys(policy).length === 0) await api.storage.local.remove(POLICY_KEY)
    else await api.storage.local.set({ [POLICY_KEY]: policy })
  }
  return policy
}

/** The policy set for this browser (the service worker's copy), or nothing when there is none. */
export async function getPolicy(): Promise<Policy> {
  const r = await api.storage.local.get(POLICY_KEY)
  return readPolicy(r[POLICY_KEY])
}

const defaultIds = (): string[] => detectors.filter((d) => d.defaultEnabled).map((d) => d.id)

/** Turn the personal-data detectors on or off in a list of enabled detectors (null = the defaults). */
export function withPersonalData(enabled: string[] | null, on: boolean): string[] {
  const base = (enabled ?? defaultIds()).filter((id) => !PERSONAL_DATA.includes(id))
  return on ? [...base, ...PERSONAL_DATA] : base
}

/** True when every personal-data detector is on. */
export function personalDataOn(enabled: string[] | null): boolean {
  return enabled !== null && PERSONAL_DATA.every((id) => enabled.includes(id))
}

const union = (a: Allowlist, b: Allowlist): Allowlist => ({
  values: [...new Set([...a.values, ...b.values])],
  patterns: [...new Set([...a.patterns, ...b.patterns])],
})

/** The settings that apply: the person's own, with every field the policy sets put over them. */
export function applyPolicy(user: Settings, policy: Policy): Settings {
  let enabled = policy.enabledDetectors ?? user.enabledDetectors
  if (policy.personalData !== undefined) enabled = withPersonalData(enabled, policy.personalData)
  const own = policy.userAllowlist === false ? { values: [], patterns: [] } : user.allowlist
  return {
    mode: policy.mode ?? user.mode,
    enabledDetectors: enabled,
    severityOverrides: policy.severityOverrides ?? user.severityOverrides,
    allowlist: policy.allowlist ? union(own, policy.allowlist) : own,
    redactlist: policy.redactlist ? union(user.redactlist, policy.redactlist) : user.redactlist,
    signature: policy.signature ?? user.signature,
    localStatsEnabled: policy.localStatsUrl !== undefined || user.localStatsEnabled,
    localStatsUrl: policy.localStatsUrl ?? user.localStatsUrl,
    pseudonyms: policy.pseudonyms ?? user.pseudonyms,
    restore: policy.restore ?? user.restore,
    dictionary: policy.dictionary ? [...user.dictionary, ...policy.dictionary] : user.dictionary,
    confidential: policy.confidential ?? user.confidential,
    confidentialTerms: policy.confidentialTerms ? [...new Set([...user.confidentialTerms, ...policy.confidentialTerms])] : user.confidentialTerms,
  }
}

/** The settings in force on this browser: the person's own under the administrator's policy. */
export async function getEffectiveSettings(): Promise<{ settings: Settings; policy: Policy }> {
  const [user, policy] = await Promise.all([getSettings(), getPolicy()])
  return { settings: applyPolicy(user, policy), policy }
}

/** Map persisted settings onto the engine's Config. */
export function toEngineConfig(s: Settings): Config {
  return {
    ...(s.enabledDetectors ? { enabledDetectors: s.enabledDetectors } : {}),
    severityOverrides: s.severityOverrides,
    allowlist: { values: s.allowlist.values, patterns: s.allowlist.patterns },
  }
}

/**
 * Build a detection log record from a finding. The matched secret value
 * (`finding.match`) is deliberately never read, so the log stays secret-free by
 * construction, enforced by test. This is the stable, secret-free telemetry
 * contract any embedder can rely on.
 */
export function logEntryFor(
  finding: Pick<Finding, 'type' | 'severity'>,
  site: string,
  action: LogAction,
  ts: number,
): LogEntry {
  return { ts, site, type: finding.type, severity: finding.severity, action }
}

export async function getLog(): Promise<LogEntry[]> {
  const r = await api.storage.local.get(LOG_KEY)
  return (r[LOG_KEY] as LogEntry[]) ?? []
}

// Log and counters are read, changed and written back. Two writes started in the same tick
// both read the old value and the later one wins, so an auto-redacted file counted what it
// redacted and lost what it caught. Each write here waits for the one before it.
let writes: Promise<unknown> = Promise.resolve()
function inTurn(write: () => Promise<void>): Promise<void> {
  const done = writes.then(write, write)
  writes = done.catch(() => {})
  return done
}

export function appendLog(entries: LogEntry[]): Promise<void> {
  if (entries.length === 0) return Promise.resolve()
  return inTurn(async () => {
    const current = await getLog()
    const next = [...entries, ...current].slice(0, LOG_MAX)
    await api.storage.local.set({ [LOG_KEY]: next })
  })
}

export async function getStats(): Promise<Stats> {
  const r = await api.storage.local.get(STATS_KEY)
  return { caught: 0, redacted: 0, leaked: 0, allowed: 0, ...(r[STATS_KEY] as Partial<Stats> | undefined) }
}

export function bumpStats(patch: Partial<Stats>): Promise<void> {
  return inTurn(async () => {
    const s = await getStats()
    await api.storage.local.set({
      [STATS_KEY]: {
        caught: s.caught + (patch.caught ?? 0),
        redacted: s.redacted + (patch.redacted ?? 0),
        leaked: s.leaked + (patch.leaked ?? 0),
        allowed: s.allowed + (patch.allowed ?? 0),
      },
    })
  })
}

export function clearAll(): Promise<void> {
  return inTurn(() => api.storage.local.remove([LOG_KEY, STATS_KEY]))
}
