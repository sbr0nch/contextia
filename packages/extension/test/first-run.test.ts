import { describe, it, expect } from 'vitest'
import { opensWelcome } from '../src/first-run.js'

describe('opensWelcome', () => {
  it('opens on a first install by the person', () => {
    expect(opensWelcome({ reason: 'install', installType: 'normal', managed: {} })).toBe(true)
    expect(opensWelcome({ reason: 'install', installType: 'development', managed: null })).toBe(true)
    expect(opensWelcome({ reason: 'install', managed: {} })).toBe(true) // management not offered
  })

  it('never on an update, of the extension or of the browser', () => {
    for (const reason of ['update', 'chrome_update', 'browser_update', 'shared_module_update']) {
      expect(opensWelcome({ reason, installType: 'normal', managed: {} }), reason).toBe(false)
    }
  })

  it('not when an administrator installed it', () => {
    expect(opensWelcome({ reason: 'install', installType: 'admin', managed: {} })).toBe(false)
    expect(opensWelcome({ reason: 'install', installType: 'admin', managed: null })).toBe(false)
  })

  it('not when an administrator set a policy for it, whatever the policy says', () => {
    expect(opensWelcome({ reason: 'install', installType: 'normal', managed: { mode: 'block' } })).toBe(false)
    expect(opensWelcome({ reason: 'install', installType: 'normal', managed: { anything: 1 } })).toBe(false)
  })
})
