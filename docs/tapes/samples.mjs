// Writes the files the tapes show into the current directory. Every value is fake and
// assembled from parts, so this repository holds no complete credential-shaped literal
// (secret scanners on push would rightly stop it). The AWS pair is AWS's own doc example.
import { writeFileSync } from 'node:fs'

const j = (...p) => p.join('')

writeFileSync('deploy.log', [
  '2026-12-08T09:14:02Z deploy staging started',
  j('[env] DATABASE_URL=postgres://deploy:', 'Tr0ub4dor-77', '@db.staging.internal:5432/app'),
  j('[env] AWS_ACCESS_KEY_ID=', 'AKIAIOSFODNN7', 'EXAMPLE'),
  j('[env] aws_secret_access_key = ', 'wJalrXUtnFEMI/K7MDENG/', 'bPxRfiCYEXAMPLEKEY'),
  j('[curl] -H "Authorization: Bearer ', 'sk-proj-', 'Xr4fT9qLm2Vb8Nc1', 'Zk7Pw3Hy6Jd0Sa5Ge', '"'),
  '[push] 403 Forbidden: github.com/acme/infra',
  '',
].join('\n'))

// What a hurried paste looks like: a password in a sentence, a name with a space in it,
// a key the copy split in two, a Basic header, a key in a link.
writeFileSync('messy.txt', [
  "can't log in after the reset, pasting everything i have:",
  j('my password is ', 'Gh7!kq2', 'Lmz9x'),
  j('pass word : ', 'Tr0ub4dor', '&3vault'),
  j('OPENAI key: sk-', ' proj-', 'Xr4fT9qLm2Vb8Nc1', 'Zk7Pw3Hy6Jd0Sa5Ge'),
  j("curl -H 'Authorization: Basic ", 'ZGVwbG95OnMz', 'Y3IzdC1QYTU1', "' https://ci.acme.dev/hook"),
  j('https://files.acme.dev/export?api_key=', 'f3a9c2e7b1d84f60', '9e2a7c5b3d1f8e04'),
  '',
].join('\n'))

// The request a coding agent would send to the model API.
writeFileSync('prompt.json', JSON.stringify({
  model: 'claude-sonnet',
  max_tokens: 512,
  messages: [{
    role: 'user',
    content: j('why do I get 401 with this key? ', 'sk-proj-', 'Xr4fT9qLm2Vb8Nc1', 'Zk7Pw3Hy6Jd0Sa5Ge'),
  }],
}, null, 2) + '\n')

// What Claude Code hands the plugin's UserPromptSubmit hook when you press Enter.
writeFileSync('hook-input.json', JSON.stringify({
  hook_event_name: 'UserPromptSubmit',
  prompt: j('deploy fails, env: DATABASE_URL=postgres://deploy:', 'Tr0ub4dor-77', '@db:5432/app'),
}, null, 2) + '\n')
