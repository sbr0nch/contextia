import type { Detector } from '../types.js'
import { armoredBlocks } from './_armor.js'

// PEM private-key blocks: an optional algorithm word (RSA, EC, DSA, OPENSSH,
// ENCRYPTED, ...) then BEGIN/END PRIVATE KEY armor.
//
// BEGIN and END are found separately (armoredBlocks). A single lazy `BEGIN[\s\S]*?END` is
// quadratic on a text with many BEGINs and no END: each one scans to the end of
// the input (11.8 s on 1 MB). Whatever is between them is the key's, in whatever form it was
// pasted: lines, one JSON string with `\n` escapes, an indented YAML block. A BEGIN with another
// BEGIN before its END was cut off; private_key_partial reports it.
const BEGIN = /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/g
const END = /-----END (?:[A-Z0-9]+ )?PRIVATE KEY-----/g

export const privateKey: Detector = {
  id: 'private_key',
  label: 'Private key block',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'A PEM private key authenticates as you; anyone who reads it can impersonate the key holder.',
  scan: (text) =>
    armoredBlocks(text, BEGIN, END)
      .filter((b) => b.complete)
      .map(({ start, end, match }) => ({ start, end, match })),
  fixtures: {
    positives: [
      '-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX\n-----END RSA PRIVATE KEY-----',
      '-----BEGIN PRIVATE KEY-----\nMIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAw\n-----END PRIVATE KEY-----',
      '-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAA\n-----END OPENSSH PRIVATE KEY-----',
      '{"private_key": "-----BEGIN PRIVATE KEY-----\\nMIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAw\\n-----END PRIVATE KEY-----\\n"}', // JSON
    ],
    negatives: [
      '-----BEGIN CERTIFICATE-----\nMIIDdzCCAl+gAwIBAgIEAgAAuTANBgkqhkiG\n-----END CERTIFICATE-----',
      '-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE\n-----END PUBLIC KEY-----',
      'load the private key from the keystore before signing the request',
    ],
  },
}
