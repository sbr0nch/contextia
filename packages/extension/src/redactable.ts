import type { Finding } from '@sbr0nch/contextia-engine'

/**
 * The finding type of a text that says it is confidential. It is a warning about the whole text,
 * not a value: there is nothing in it to redact, so it is shown and can be allowed, never replaced.
 */
export const CONFIDENTIAL = 'confidential'

/** Whether a finding names a value that can be replaced in the text. */
export const redactable = (f: Pick<Finding, 'type'>): boolean => f.type !== CONFIDENTIAL
