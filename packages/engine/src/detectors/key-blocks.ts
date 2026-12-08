import type { Detector } from '../types.js'
import { armoredBlocks } from './_armor.js'

// Key material that private_key does not read: an OpenPGP secret key block, a PuTTY key file,
// and a PEM private key pasted without its END line (cut off by a copy, a terminal, a limit).

const PGP_BEGIN = /-----BEGIN PGP PRIVATE KEY BLOCK-----/g
const PGP_END = /-----END PGP PRIVATE KEY BLOCK-----/g

const PEM_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/g
const PEM_END = /-----END (?:[A-Z0-9]+ )?PRIVATE KEY-----/g

const PUTTY_BEGIN = /PuTTY-User-Key-File-[1-3]: [^\r\n]{1,100}/g
const PUTTY_END = /Private-MAC: [0-9a-fA-F]{40,64}/g

const body = (lines: number, c: string): string => Array.from({ length: lines }, () => c.repeat(64)).join('\n')

export const pgpPrivateKey: Detector = {
  id: 'pgp_private_key',
  label: 'PGP private key block',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'A PGP private key signs and decrypts as you; anyone who reads it can impersonate you.',
  scan: (text) => armoredBlocks(text, PGP_BEGIN, PGP_END).map(({ start, end, match }) => ({ start, end, match })),
  fixtures: {
    positives: [
      `-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n${body(2, 'l')}\n=AbCd\n-----END PGP PRIVATE KEY BLOCK-----`,
      `-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: GnuPG v2\n\n${body(2, 'Q')}`, // cut off before END
    ],
    negatives: [
      '-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nmQENBF\n-----END PGP PUBLIC KEY BLOCK-----', // public
      'paste your -----BEGIN PGP PRIVATE KEY BLOCK----- here', // a mention, no key material
      `-----BEGIN PGP PRIVATE KEY BLOCK-----\nshort\nlines`, // no line of key material
    ],
  },
}

export const privateKeyPartial: Detector = {
  id: 'private_key_partial',
  label: 'Private key (cut off, no END line)',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'Part of a private key is still secret: the lines that were pasted can be enough to rebuild or recognise it.',
  // complete blocks are private_key's
  scan: (text) =>
    armoredBlocks(text, PEM_BEGIN, PEM_END)
      .filter((b) => !b.complete)
      .map(({ start, end, match }) => ({ start, end, match })),
  fixtures: {
    positives: [
      `-----BEGIN RSA PRIVATE KEY-----\n${body(2, 'M')}`,
      `-----BEGIN OPENSSH PRIVATE KEY-----\n${body(3, 'b')}\nb3BlbnNzaC1rZXk`,
      // cut off, and a whole key pasted after it: the whole one's END does not end the cut one
      `-----BEGIN RSA PRIVATE KEY-----\n${body(2, 'M')}\n$ cat b.pem\n-----BEGIN EC PRIVATE KEY-----\n${body(1, 'N')}\n-----END EC PRIVATE KEY-----`,
    ],
    negatives: [
      `-----BEGIN RSA PRIVATE KEY-----\n${body(2, 'M')}\n-----END RSA PRIVATE KEY-----`, // whole: private_key's
      'the file starts with -----BEGIN RSA PRIVATE KEY----- and ends with the END line', // a mention
      `-----BEGIN PRIVATE KEY-----\nnot base64 at all`,
    ],
  },
}

export const puttyPrivateKey: Detector = {
  id: 'putty_private_key',
  label: 'PuTTY private key file',
  severity: 'critical',
  defaultEnabled: true,
  rationale: 'A PuTTY key file holds an SSH private key; anyone who reads it can log in as you.',
  scan: (text) =>
    armoredBlocks(text, PUTTY_BEGIN, PUTTY_END)
      .filter((b) => b.complete)
      .map(({ start, end, match }) => ({ start, end, match })),
  fixtures: {
    positives: [
      `PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nComment: me\nPublic-Lines: 1\n${body(1, 'A')}\nPrivate-Lines: 1\n${body(1, 'B')}\nPrivate-MAC: ${'f'.repeat(64)}`,
      `PuTTY-User-Key-File-2: ssh-rsa\nEncryption: none\nPrivate-Lines: 1\n${body(1, 'C')}\nPrivate-MAC: ${'0'.repeat(40)}`,
    ],
    negatives: [
      'PuTTY-User-Key-File-3: ssh-ed25519', // a header alone
      `PuTTY-User-Key-File-3: ssh-rsa\nPrivate-MAC: short`,
      'save it as a PuTTY key file (.ppk)',
    ],
  },
}
