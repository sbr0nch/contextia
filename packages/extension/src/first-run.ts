// Whether to open the welcome page. Pure, so the rule is tested without a browser.

export interface InstallFacts {
  /** runtime.onInstalled's reason: 'install', 'update', 'chrome_update', 'shared_module_update'. */
  reason: string
  /** management.getSelf()'s installType: 'admin' when an enterprise policy installed it. */
  installType?: string | undefined
  /** What the browser's managed storage holds (the administrator's policy), or null if unreadable. */
  managed: Record<string, unknown> | null
}

/**
 * Open the welcome page on a first install only: never on an update (the person already knows
 * the extension), and never when an administrator deployed it, either by installing it through
 * policy or by setting a policy for it (people in a managed fleet did not choose to install it,
 * and their administrator tells them about it).
 */
export function opensWelcome(facts: InstallFacts): boolean {
  if (facts.reason !== 'install') return false
  if (facts.installType === 'admin') return false
  return !facts.managed || Object.keys(facts.managed).length === 0
}
