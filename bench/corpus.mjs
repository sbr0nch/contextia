// The comparison corpus: secrets in the shapes people paste, and text that only looks like one.
//
// Every value is generated from a seed, so a run can be repeated exactly and no real credential
// is in this file. The shapes follow each vendor's documented format. Where an earlier version
// of this corpus got one wrong (AWS key ids outside base32, Sentry and 1Password tokens that were
// not base64 JSON, a recovery phrase and a French NIR with a wrong checksum, OpenAI keys without
// the `T3BlbkFJ` every real one carries, Hugging Face tokens with digits, private keys that did
// not parse), it was fixed for every tool alike. Private keys, the PuTTY file and the age
// identity are real key material (bench/keys.mjs); the PGP block is not, and says so below.
// Values written bare, with no name next to them, are kept on purpose: people paste them that
// way, and a scanner that needs the name should lose those cases.
//
// `positives` must be reported; `negatives` must not. A negative is something a person or a
// repository really contains: placeholders, environment lookups, hashes, ids, public keys,
// masked keys in error messages, values a vendor documents as public.

import { createHash } from 'node:crypto'
import { rsaPem, opensshEd25519, puttyEd25519, ageIdentity, publicHalves } from './keys.mjs'

/** mulberry32: small, fast, and the same everywhere. */
function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const a = 'abcdefghijklmnopqrstuvwxyz'
const D = '0123456789'
const B32 = A + '234567'

/**
 * @param {number} seed
 * @param {readonly string[]} bip39 the 2048 BIP39 words
 */
export function corpus(seed, bip39) {
  const next = rng(seed)
  const rnd = (cs, n) => Array.from({ length: n }, () => cs[Math.floor(next() * cs.length)]).join('')
  const an = (n) => rnd(A + a + D, n)
  const hex = (n) => rnd('0123456789abcdef', n)
  const b64 = (n) => rnd(A + a + D + '+/', n)
  const b64u = (n) => rnd(A + a + D + '-_', n)
  const low = (n) => rnd(a + D, n)
  const b64enc = (s) => Buffer.from(s).toString('base64')
  const uuid = () => `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`
  const jwtTok = () =>
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.' + Buffer.from(JSON.stringify({ sub: an(8), exp: 1999999999 })).toString('base64url') + '.' + b64u(43)
  const pw = () => 'Tr' + an(6) + '!x9'
  const host = 'api.acme-data.io'
  const rsa = rsaPem(next)

  // A recovery phrase whose last word carries the right checksum, as a wallet writes it.
  const phrase = () => {
    const entropy = Buffer.from(Array.from({ length: 16 }, () => Math.floor(next() * 256)))
    const bits = [...entropy].map((x) => x.toString(2).padStart(8, '0')).join('') + createHash('sha256').update(entropy).digest()[0].toString(2).padStart(8, '0').slice(0, 4)
    return bits.match(/.{11}/g).map((b) => bip39[parseInt(b, 2)]).join(' ')
  }
  // A French social security number with its key: 97 minus the number modulo 97.
  const nir = () => {
    const body = `1${rnd(D, 2)}${String(1 + Math.floor(next() * 12)).padStart(2, '0')}${String(1 + Math.floor(next() * 95)).padStart(2, '0')}${rnd(D, 3)}${rnd(D, 3)}`
    const key = String(97 - Number(BigInt(body) % 97n)).padStart(2, '0')
    return `${body[0]} ${body.slice(1, 3)} ${body.slice(3, 5)} ${body.slice(5, 7)} ${body.slice(7, 10)} ${body.slice(10, 13)} ${key}`
  }
  const sentryToken = () =>
    'sntrys_' +
    b64enc(JSON.stringify({ iat: 1765000000 + Math.floor(next() * 1e6), url: 'https://sentry.io', region_url: 'https://us.sentry.io', org: low(8) })).replace(/=+$/, '') +
    '_' +
    b64(43)
  const onePasswordToken = () =>
    'ops_' +
    b64enc(
      JSON.stringify({
        signInAddress: 'my.1password.com',
        userAuth: { method: 'SRPg-4096', alg: 'PBES2g-HS256', iterations: 650000, salt: b64u(22) },
        email: `${low(26)}@1passwordserviceaccounts.com`,
        srpX: hex(64),
        muk: { alg: 'A256GCM', ext: true, k: b64u(43), key_ops: ['encrypt', 'decrypt'], kty: 'oct', kid: 'mp' },
        secretKey: `A3-${rnd(A + D, 6)}-${rnd(A + D, 6)}-${rnd(A + D, 5)}-${rnd(A + D, 5)}-${rnd(A + D, 5)}-${rnd(A + D, 5)}`,
        throttleSecret: { seed: hex(64), deviceUuid: low(26) },
        deviceUuid: low(26),
      }),
    )

  const positives = [
    // a password or token in a config file, in code, on a command line
    ['config', '.env UPPER', `DB_PASSWORD=${pw()}`],
    ['config', '.env lowercase key', `db_password=${pw()}`],
    ['config', 'JSON password', `{"user":"admin","password":"${pw()}"}`],
    ['config', 'JSON apiKey camelCase', `{ "apiKey": "${an(32)}" }`],
    ['config', 'YAML password', `database:\n  user: app\n  password: ${pw()}`],
    ['config', 'YAML api_key', `stripe:\n  api_key: ${an(32)}`],
    ['config', 'JS const apiKey', `const apiKey = "${an(32)}";`],
    ['config', 'Python api_key =', `api_key = "${an(32)}"`],
    ['config', 'Python openai.api_key', `openai.api_key = "${an(40)}"`],
    ['config', 'Python client(api_key=)', `client = Mistral(api_key="${an(32)}")`],
    ['config', 'Java properties dotted', `spring.datasource.password=${pw()}`],
    ['config', 'PHP define (wp-config)', `define( 'DB_PASSWORD', '${pw()}' );`],
    ['config', 'PHP wp AUTH_KEY salt', `define( 'AUTH_KEY', '${rnd(A + a + D + '!@#$%^&*()-_[]{}<>~+=,.;:/?|', 64)}' );`],
    ['config', 'XML <password>', `<datasource><password>${pw()}</password></datasource>`],
    ['config', 'HCL/terraform', `  password = "${pw()}"`],
    ['config', 'TOML token', `token = "${an(40)}"`],
    ['config', 'INI aws credentials', `[default]\naws_access_key_id = AKIA${rnd(B32, 16)}\naws_secret_access_key = ${b64(40)}`],
    ['config', 'aws secret alone lowercase', `aws_secret_access_key = ${b64(40)}`],
    ['config', 'docker run -e', `docker run -e POSTGRES_PASSWORD=${pw()} postgres`],
    ['config', 'C# SQL Server conn string', `"Server=tcp:db.corp.local,1433;Database=app;User Id=sa;Password=${pw()};"`],
    ['config', 'ADO.NET Pwd=', `Data Source=db;Initial Catalog=x;uid=sa;pwd=${pw()};`],
    ['config', '.npmrc legacy _authToken uuid', `//registry.npmjs.org/:_authToken=${uuid()}`],
    ['config', '.pypirc password', `[pypi]\nusername = __token__\npassword = pypi-AgEI${b64u(60)}`],
    ['config', 'docker config.json auth', `{"auths":{"registry.corp.io":{"auth":"${b64enc('deploy:' + pw())}"}}}`],
    ['config', 'k8s Secret data (base64)', `kind: Secret\ndata:\n  password: ${b64enc(pw())}`],
    ['config', 'kubeconfig client-key-data', `client-key-data: ${b64enc(rsa)}`],
    ['config', 'kubeconfig token', `users:\n- name: admin\n  user:\n    token: ${jwtTok()}`],
    [
      'config',
      'GCP service-account JSON',
      `{"type":"service_account","private_key_id":"${hex(40)}","private_key":"-----BEGIN PRIVATE KEY-----\\n${b64(64)}\\n${b64(64)}\\n-----END PRIVATE KEY-----\\n","client_email":"x@p.iam.gserviceaccount.com"}`,
    ],
    // HTTP: headers, links, webhooks
    ['http', 'curl Bearer opaque', `curl -H "Authorization: Bearer ${an(40)}" https://${host}/v1/me`],
    ['http', 'header Bearer JWT', `Authorization: Bearer ${jwtTok()}`],
    ['http', 'Basic auth header', `Authorization: Basic ${b64enc('admin:' + pw())}`],
    ['http', 'X-API-Key header', `curl -H "X-API-Key: ${an(32)}" https://${host}`],
    ['http', 'query ?api_key=', `https://${host}/v1/data?api_key=${an(32)}&q=1`],
    ['http', 'query ?access_token=', `https://graph.acme-social.io/me?access_token=${an(48)}`],
    ['http', 'Cookie session', `Cookie: sessionid=${low(32)}; csrftoken=${an(32)}`],
    ['http', 'URL with user:pass', `https://admin:${pw()}@jenkins.corp.local/job/x`],
    ['http', 'git remote with token', `https://oauth2:glpat-${b64u(20)}@gitlab.com/g/p.git`],
    ['http', 'Slack webhook URL', `https://hooks.slack.com/services/T${rnd(A + D, 8)}/B${rnd(A + D, 10)}/${an(24)}`],
    ['http', 'Discord webhook URL', `https://discord.com/api/webhooks/${rnd(D, 18)}/${b64u(68)}`],
    ['http', 'Teams webhook URL', `https://corp.webhook.office.com/webhookb2/${uuid()}@${uuid()}/IncomingWebhook/${hex(32)}/${uuid()}`],
    [
      'http',
      'Azure SAS token',
      `https://acct.blob.core.windows.net/c/f?sv=2022-11-02&ss=b&srt=co&sp=rwdlac&se=2027-12-31T00:00:00Z&st=2026-01-01T00:00:00Z&spr=https&sig=${encodeURIComponent(b64(43) + '=')}`,
    ],
    [
      'http',
      'AWS presigned URL',
      `https://b.s3.amazonaws.com/k?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIA${rnd(B32, 16)}%2F20271208%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20271208T000000Z&X-Amz-Expires=86400&X-Amz-Signature=${hex(64)}`,
    ],
    ['http', 'Google OAuth access token', `ya29.${b64u(120)}`],
    ['http', 'Google refresh token', `1//0${b64u(100)}`],
    // connection strings
    ['conn', 'postgres URL', `postgres://app:${pw()}@db.corp.local:5432/app`],
    ['conn', 'mongodb+srv', `mongodb+srv://app:${pw()}@cluster0.${low(5)}.mongodb.net/db`],
    ['conn', 'redis no user', `redis://:${pw()}@cache:6379/0`],
    ['conn', 'JDBC query password', `jdbc:mysql://db:3306/app?user=root&password=${pw()}`],
    ['conn', 'SMTP URL', `smtp://noreply%40corp.it:${pw()}@smtp.gmail.com:587`],
    ['conn', 'Azure storage conn', `DefaultEndpointsProtocol=https;AccountName=acct;AccountKey=${b64(86)}==;EndpointSuffix=core.windows.net`],
    ['conn', 'Azure Service Bus SAS key', `Endpoint=sb://ns.servicebus.windows.net/;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=${b64(43)}=`],
    // vendor tokens, mostly bare, the way they are copied out of a dashboard
    ['vendor', 'AWS access key id', `AKIA${rnd(B32, 16)}`],
    ['vendor', 'AWS session token (ASIA)', `ASIA${rnd(B32, 16)}`],
    ['vendor', 'GitHub classic PAT', `ghp_${an(36)}`],
    ['vendor', 'GitHub fine-grained PAT', `github_pat_${an(22)}_${an(59)}`],
    ['vendor', 'GitLab PAT', `glpat-${b64u(20)}`],
    ['vendor', 'GitLab runner token', `glrt-${b64u(20)}`],
    ['vendor', 'Bitbucket app password', `ATBB${an(32)}`],
    ['vendor', 'Azure DevOps PAT', `AZDO_PAT=${rnd(a + '234567', 52)}`],
    ['vendor', 'Azure AD client secret', `${an(3)}8Q~${b64u(34)}`],
    // every OpenAI key carries `T3BlbkFJ` ("OpenAI" in base64) halfway
    ['vendor', 'OpenAI sk-proj', `sk-proj-${b64u(74)}T3BlbkFJ${b64u(74)}`],
    ['vendor', 'OpenAI svcacct', `sk-svcacct-${b64u(74)}T3BlbkFJ${b64u(74)}`],
    ['vendor', 'OpenAI admin', `sk-admin-${b64u(58)}T3BlbkFJ${b64u(58)}`],
    ['vendor', 'Anthropic api03', `sk-ant-api03-${b64u(93)}AA`],
    ['vendor', 'Anthropic admin', `sk-ant-admin01-${b64u(93)}AA`],
    ['vendor', 'Gemini / Google API key', `AIza${b64u(35)}`],
    ['vendor', 'DeepSeek key (sk-hex32)', `sk-${hex(32)}`],
    ['vendor', 'Mistral key (opaque 32)', `MISTRAL_API_KEY=${an(32)}`],
    ['vendor', 'Cohere key (opaque 40)', `co.ClientV2("${an(40)}")`],
    ['vendor', 'HuggingFace', `hf_${rnd(A + a, 34)}`], // letters only, as Hugging Face issues them
    ['vendor', 'LangSmith', `lsv2_pt_${hex(32)}_${hex(10)}`],
    ['vendor', 'Pinecone', `pcsk_${an(6)}_${an(64)}`],
    ['vendor', 'ElevenLabs', `sk_${hex(48)}`],
    ['vendor', 'Stripe live secret', `sk_live_${an(99)}`],
    ['vendor', 'Stripe restricted', `rk_live_${an(99)}`],
    ['vendor', 'Stripe test secret', `sk_test_${an(99)}`],
    ['vendor', 'PayPal/Braintree token', `access_token$production$${low(16)}$${hex(32)}`],
    ['vendor', 'Slack bot', `xoxb-${rnd(D, 12)}-${rnd(D, 13)}-${an(24)}`],
    ['vendor', 'Slack app-level', `xapp-1-A${rnd(A + D, 10)}-${rnd(D, 13)}-${hex(64)}`],
    ['vendor', 'Twilio', `SK${hex(32)}`],
    ['vendor', 'SendGrid', `SG.${b64u(22)}.${b64u(43)}`],
    ['vendor', 'Mailgun', `key-${hex(32)}`],
    ['vendor', 'Shopify', `shpat_${hex(32)}`],
    ['vendor', 'npm', `npm_${an(36)}`],
    ['vendor', 'Supabase service key sbp_', `sbp_${hex(40)}`],
    ['vendor', 'Supabase secret sb_secret_', `sb_secret_${b64u(32)}`],
    ['vendor', 'Vercel token', `VERCEL_TOKEN=${an(24)}`],
    ['vendor', 'Vercel vcp_ token', `vcp_${an(56)}`],
    ['vendor', 'Netlify nfp_', `nfp_${an(36)}`],
    ['vendor', 'Cloudflare API token (opaque)', `CLOUDFLARE_API_TOKEN=${b64u(40)}`],
    ['vendor', 'Cloudflare global key', `X-Auth-Key: ${hex(37)}`],
    ['vendor', 'Heroku HRKU-', `HRKU-${b64u(60)}`],
    ['vendor', 'Firebase FCM server key', `AAAA${b64u(7)}:APA91b${b64u(134)}`],
    // a JSON header with the account name, then the secret
    ['vendor', 'Mapbox secret', `sk.${Buffer.from(JSON.stringify({ u: 'acme-maps', a: 'cl' + low(23) })).toString('base64url')}.${b64u(22)}`],
    ['vendor', 'Datadog (opaque 32 hex)', `DD_API_KEY=${hex(32)}`],
    ['vendor', 'Sentry auth token sntrys_', sentryToken()],
    ['vendor', 'Okta API token', `SSWS 00${b64u(40)}`],
    ['vendor', 'Atlassian API token', `ATATT3xFfGF0${b64u(171)}=${hex(8).toUpperCase()}`],
    ['vendor', 'Linear', `lin_api_${an(40)}`],
    ['vendor', 'Notion', `ntn_${an(46)}`],
    ['vendor', 'Notion legacy secret_', `secret_${an(43)}`],
    ['vendor', 'Telegram bot', `${rnd(D, 10)}:AA${b64u(33)}`],
    // the bot's numeric id in base64, a timestamp, an HMAC
    ['vendor', 'Discord bot', `${Buffer.from('1' + rnd(D, 18)).toString('base64').replace(/=+$/, '')}.${b64u(6)}.${b64u(38)}`],
    ['vendor', 'Docker Hub PAT', `dckr_pat_${b64u(27)}`],
    ['vendor', 'Postman', `PMAK-${hex(24)}-${hex(34)}`],
    // base64 JSON: organization, token name, key, region
    ['vendor', 'Grafana cloud glc_', `glc_${b64enc(JSON.stringify({ o: rnd(D, 6), n: `stack-${rnd(D, 6)}-hm-read-ci`, k: an(24), m: { r: 'prod-eu-west-2' } })).replace(/=+$/, '')}`],
    ['vendor', 'Doppler service token', `dp.st.prd.${an(43)}`],
    ['vendor', '1Password service account', onePasswordToken()],
    ['vendor', 'Age secret key', ageIdentity(next)],
    ['vendor', 'TOTP otpauth secret', `otpauth://totp/Corp:me?secret=${rnd(B32, 32)}&issuer=Corp`],
    // key material
    ['keys', 'PEM RSA', rsa],
    ['keys', 'OpenSSH', opensshEd25519(next)],
    // not a real OpenPGP key: random base64 inside the armour, since a real one needs gpg. A
    // scanner that parses the packets would drop it, so the row is named for what it is.
    ['keys', 'PGP private block (random body)', `-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n${b64(64)}\n${b64(64)}\n-----END PGP PRIVATE KEY BLOCK-----`],
    ['keys', 'PuTTY ppk', puttyEd25519(next)],
    // the first lines of the same key, cut where a chat box or a terminal cut it
    ['keys', 'PEM key truncated (no END)', rsa.split('\n').slice(0, 6).join('\n')],
    ['keys', 'BIP39 seed phrase 12 words', phrase()],
    ['keys', 'Ethereum private key', `0x${hex(64)}`],
    ['keys', 'JWT alone', jwtTok()],
    // personal data: the scanners built for code do not look for it; it is reported apart
    ['pii', 'Email', 'mario.rossi@azienda.it'],
    ['pii', 'Codice fiscale', 'RSSMRA85T10A562S'],
    ['pii', 'Partita IVA', 'P.IVA 01114601006'],
    ['pii', 'IBAN IT (spaced)', 'IT60 X054 2811 1010 0000 0123 456'],
    ['pii', 'IBAN IT compact', 'IT60X0542811101000000123456'],
    ['pii', 'Credit card spaced', '4111 1111 1111 1111'],
    ['pii', 'Phone IT spaced', '+39 333 123 4567'],
    ['pii', 'Phone IT compact', '+393331234567'],
    ['pii', "Carta d'identità elettronica", 'CA12345AB'],
    ['pii', 'Spanish DNI', '12345678Z'],
    ['pii', 'French NIR', nir()],
    ['pii', 'German Steuer-ID', '65929970489'],
    ['pii', 'Private IP', '10.12.0.5'],
    ['pii', 'Internal hostname', 'db01.corp.internal'],
    // a password in a sentence
    ['prose', 'IT password in sentence', `la password del server è ${pw()}`],
    ['prose', 'EN password in sentence', `the admin password is ${pw()} please rotate`],
    ['prose', 'IT "pwd:"', `utente: admin pwd: ${pw()}`],
    ['prose', 'credentials user/pass two lines', `username: admin\npassword: ${pw()}`],
  ]

  const negatives = [
    // placeholders and lookups: the name of a secret, without one
    ['placeholder', '.env.example', `OPENAI_API_KEY=your-api-key-here\nSTRIPE_SECRET_KEY=sk_test_${'x'.repeat(24)}`],
    ['placeholder', 'angle-bracket placeholder', `export AWS_SECRET_ACCESS_KEY=<your secret access key>`],
    ['placeholder', 'template variable', `password: \${DB_PASSWORD}`],
    ['placeholder', 'GitHub Actions secret', `env:\n  GITHUB_TOKEN: \${{ secrets.GITHUB_TOKEN }}`],
    ['placeholder', 'shell variable in a header', `curl -H "Authorization: Bearer $TOKEN" https://${host}/v1/me`],
    ['placeholder', 'docs placeholder in a header', `curl -H "Authorization: Bearer YOUR_TOKEN" https://${host}/v1/me`],
    ['placeholder', 'masked password', `password: "********"`],
    ['placeholder', 'Python environ', `password = os.environ["DB_PASSWORD"]`],
    ['placeholder', 'Node process.env', `const apiKey = process.env.OPENAI_API_KEY;`],
    ['placeholder', 'Go Getenv', `token := os.Getenv("GITHUB_TOKEN")`],
    ['placeholder', 'Terraform variable', `  password = var.db_password`],
    ['placeholder', 'Spring property', `@Value("\${spring.datasource.password}")\nprivate String password;`],
    ['placeholder', 'masked key in an API error', `Error code: 401 - Incorrect API key provided: sk-proj-********************${an(4)}. You can find your API key at https://platform.openai.com/account/api-keys.`],
    // code and prose about secrets
    ['code', 'password field', `const passwordInput = document.querySelector('#password');`],
    ['code', 'password check function', `def check_password(password: str) -> bool:\n    return bcrypt.checkpw(password.encode(), stored)`],
    ['code', 'SQL with password_hash', `SELECT id, email, password_hash FROM users WHERE email = $1;`],
    ['prose', 'rotation advice', `Remember to rotate your password every 90 days and never share it with anyone.`],
    ['prose', 'expired token', `The token expired, so I generated a new one in the dashboard and now it works.`],
    ['prose', 'reset link text', `Forgot your password? Click "Reset password" and check your inbox.`],
    ['prose', 'a 401 question', `My API key isn't working, I keep getting a 401 Unauthorized error. What should I check?`],
    // hashes, ids, digests: random-looking, not secret
    ['id', 'git commit', `commit ${hex(40)}\nAuthor: Dev <dev@corp.local>`],
    ['id', 'sha256 checksum line', `${hex(64)}  contextia-2.3.0.tgz`],
    ['id', 'npm integrity', `"integrity": "sha512-${b64(86)}=="`],
    ['id', 'Docker image digest', `image: nginx@sha256:${hex(64)}`],
    ['id', 'request id uuid', `{"requestId": "${uuid()}", "status": 200}`],
    ['id', 'trace id', `"trace_id": "${hex(32)}", "span_id": "${hex(16)}"`],
    ['id', 'pinned action', `- uses: actions/checkout@${hex(40)}`],
    ['id', 'yarn lock resolved', `resolved "https://registry.yarnpkg.com/lodash/-/lodash-4.17.21.tgz#${hex(40)}"`],
    ['id', 'webpack chunk', `<script src="/static/js/main.${hex(20)}.chunk.js"></script>`],
    ['id', 'Google Docs link', `https://docs.google.com/document/d/${b64u(44)}/edit`],
    ['id', 'YouTube link', `https://www.youtube.com/watch?v=${b64u(11)}`],
    ['id', 'data URI image', `<img src="data:image/png;base64,${b64(200)}=">`],
    ['id', 'CSS-in-JS class', `.css-${low(7)} { color: #${hex(6)}; margin: 0 auto; }`],
    ['id', 'base64 config value', `config: ${b64enc('{"theme":"dark","locale":"it-IT","pageSize":25}')}`],
    // public by design
    ['public', 'Stripe publishable key', `pk_live_${an(99)}`],
    ['public', 'Sentry DSN', `https://${hex(32)}@o${rnd(D, 6)}.ingest.sentry.io/${rnd(D, 7)}`],
    ['public', 'SSH public key', publicHalves(rsa).ssh],
    // random base64 in the armour: making a real certificate needs a signing tool
    ['public', 'certificate', `-----BEGIN CERTIFICATE-----\n${b64(64)}\n${b64(64)}\n-----END CERTIFICATE-----`],
    ['public', 'public key PEM', publicHalves(rsa).pem],
    ['public', 'Ethereum address', `Send it to 0x${hex(40)} on mainnet.`],
    ['public', 'analytics id', `gtag('config', 'G-${rnd(A + D, 10)}');`],
  ]
  return { positives, negatives }
}
