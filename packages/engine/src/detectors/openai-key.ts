import type { Detector } from '../types.js'
import { matchAll } from './_util.js'

// Precise: project, service-account and admin keys (sk-proj-…, sk-svcacct-…, sk-admin-…,
// and the older sk-None-…) or the legacy 48-char form. The (?!ant-) lookahead keeps it from
// swallowing Anthropic keys; bare short sk- is ignored.
// (?!\w) rather than \b after a class that holds "-": \b needs a word character next, so a
// token ending in "-" was not matched whole. Same as \b after a letter or a digit.
const RE = /\bsk-(?!ant-)(?:(?:proj|svcacct|admin|None)-[A-Za-z0-9_-]{20,}(?!\w)|[A-Za-z0-9]{48}\b)/g

export const openaiKey: Detector = {
  id: 'openai_key',
  label: 'OpenAI API key',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'An OpenAI API key grants billable access to your account; never paste it into a prompt.',
  scan: (text) => matchAll(RE, text),
  fixtures: {
    positives: [
      'sk-proj-' + 'a'.repeat(24),
      'sk-' + 'a'.repeat(48),
      'OPENAI_API_KEY=sk-' + 'T3BlbkFJ'.repeat(6),
      'sk-svcacct-' + 'b'.repeat(40), // service account key
      'sk-admin-' + 'C'.repeat(40), // admin key
    ],
    negatives: [
      'sk-ant-api03-' + 'a'.repeat(20), // Anthropic, not OpenAI
      'sk-short',
      'just text, no key here',
      'sk-svcacct-short', // a service-account prefix with no body
    ],
  },
}
