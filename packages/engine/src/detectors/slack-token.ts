import type { Detector } from '../types.js'
import { matchAll } from './_util.js'

// Bot, user, app-level (xapp-) and refresh (xoxe-) tokens.
const RE = /\b(?:xox[baprs]|xapp|xoxe)-[A-Za-z0-9-]{10,}/g

export const slackToken: Detector = {
  id: 'slack_token',
  label: 'Slack token',
  severity: 'critical',
  defaultEnabled: true,
  scan: (text) => matchAll(RE, text),
  fixtures: {
    positives: [
      'xoxb-' + '12345678901234567890',
      'xoxp-abcdefghij-klmnopqrst',
      'token: xoxs-' + 'A'.repeat(15),
      'xapp-1-A0123456789-' + '1'.repeat(13), // app-level token
      'xoxe-1-' + 'M'.repeat(30), // refresh token
    ],
    negatives: [
      'xox-nope',
      'xoxz-1234567890', // z is not a valid token type
      'normal text without a token',
      'xapp-short', // an app-level prefix with no body
    ],
  },
}
