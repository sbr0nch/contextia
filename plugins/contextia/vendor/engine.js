// packages/engine/src/detectors/_util.ts
function matchAll(re, text) {
  const out = [];
  for (const m of text.matchAll(re)) {
    const start = m.index;
    out.push({ start, end: start + m[0].length, match: m[0] });
  }
  return out;
}
function luhn(digits) {
  let sum = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (alt) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    alt = !alt;
  }
  return sum % 10 === 0;
}
function shannon(s) {
  const freq = /* @__PURE__ */ new Map();
  for (const ch of s) freq.set(ch, (freq.get(ch) ?? 0) + 1);
  let h = 0;
  for (const count of freq.values()) {
    const p = count / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

// packages/engine/src/detectors/aws-access-key-id.ts
var RE = /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|A3T[A-Z2-7])[A-Z2-7]{16}\b/g;
var awsAccessKeyId = {
  id: "aws_access_key_id",
  label: "AWS access key ID",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE, text),
  fixtures: {
    positives: [
      "AKIAIOSFODNN7EXAMPLE",
      "aws_access_key_id = ASIAJ4ZEXAMPLE7QABCD",
      "key: AGPAIOSFODNN7EXAMPLE"
    ],
    negatives: [
      "AKIA0123456789ABCDEF",
      // 0/1/8/9 are not valid Base32, not a real key id
      "akiaiosfodnn7example",
      // lowercase, not a key
      "no aws credentials in this sentence"
    ]
  }
};

// packages/engine/src/detectors/aws-secret-access-key.ts
var ACCESS_KEY_ID = /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|AIPA|ANPA|ANVA|A3T[A-Z2-7])[A-Z2-7]{16}\b/g;
var SECRET = /(?<![\w/+.-])[A-Za-z0-9/+]{40}(?![\w/+-]|\.\w)/g;
var NEAR = 400;
var NEAR_LINES = 3;
var SHA1 = /^(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{40}$/;
var QUERY_VALUE = /[?&][\w.~-]{1,64}=$/;
var NAMED = /([A-Za-z_][\w.-]{0,63})\\?["']?[ \t]*[:=][ \t]*\\?["']?$/;
var AWS_NAME = /aws|amazon|s3|secret.*(?:access|key)|(?:access|key).*secret|^secret$|pass|pwd|cred/i;
var SCHEME = /\b(?:[Bb]earer|Basic|Token)[ \t]+$/;
function namedOtherwise(text, start) {
  const before = text.slice(Math.max(text.lastIndexOf("\n", start - 1) + 1, start - 128), start);
  const name = NAMED.exec(before)?.[1];
  return name !== void 0 && !AWS_NAME.test(name) || SCHEME.test(before);
}
var awsSecretAccessKey = {
  id: "aws_secret_access_key",
  label: "AWS secret access key",
  severity: "critical",
  defaultEnabled: true,
  scan(text) {
    const ids = [];
    for (const m of text.matchAll(ACCESS_KEY_ID)) ids.push([m.index, m.index + m[0].length]);
    if (ids.length === 0) return [];
    const breaks = [];
    for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) breaks.push(i);
    const line = (p) => {
      let lo = 0;
      let hi = breaks.length;
      while (lo < hi) {
        const mid = lo + hi >> 1;
        if (breaks[mid] < p) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const near = (from, to) => to - from <= NEAR && line(to) - line(from) <= NEAR_LINES;
    const out = [];
    let k = 0;
    for (const m of text.matchAll(SECRET)) {
      const start = m.index;
      const end = start + 40;
      if (SHA1.test(m[0]) || QUERY_VALUE.test(text.slice(Math.max(0, start - 66), start))) continue;
      while (k < ids.length && ids[k][1] <= start) k++;
      const before = ids[k - 1];
      const after = ids[k];
      const paired = before !== void 0 && near(before[1], start) || after !== void 0 && (after[0] < end || near(end, after[0]));
      if (paired && !namedOtherwise(text, start)) out.push({ start, end, match: m[0] });
    }
    return out;
  },
  fixtures: {
    positives: [
      "AKIAIOSFODNN7EXAMPLE secret=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      "ASIAJ4ZEXAMPLE7QABCD " + "a".repeat(40),
      "AKIAIOSFODNN7EXAMPLE " + "Ab3dEf01".repeat(5),
      "AKIAIOSFODNN7EXAMPLE\n\n\n" + "Ab3dEf01".repeat(5),
      // three lines below
      "Ab3dEf01".repeat(5) + "\n\n\nAKIAIOSFODNN7EXAMPLE",
      // three lines above
      '{"AccessKeyId": "AKIAIOSFODNN7EXAMPLE", "SecretAccessKey": "' + "Ab3dEf01".repeat(5) + '"}',
      // aws iam create-access-key
      "new AWS.S3({ accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: '" + "Ab3dEf01".repeat(5) + "' })",
      "Access key ID,Secret access key\nAKIAIOSFODNN7EXAMPLE," + "Ab3dEf01".repeat(5),
      // the console's CSV
      "username: AKIAIOSFODNN7EXAMPLE\npassword: " + "Ab3dEf01".repeat(5)
    ],
    negatives: [
      "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      // lone secret, no access key id
      "AKIAIOSFODNN7EXAMPLE is only the key id here",
      // id present, no secret
      "nothing sensitive at all in this text line",
      "AKIAIOSFODNN7EXAMPLE\ncommit " + "0f3a9c1b7e".repeat(4),
      // a git commit next to a key id
      "AKIAIOSFODNN7EXAMPLE\n\n\n\n" + "Ab3dEf01".repeat(5),
      // four lines below
      "AKIAIOSFODNN7EXAMPLE " + "word ".repeat(90) + "Ab3dEf01".repeat(5),
      // 450 characters away
      "GET https://api.acme.io/v1/items?access_token=" + "Ab3dEf01".repeat(5) + "\naws_access_key_id = AKIAIOSFODNN7EXAMPLE",
      // a URL's parameter
      "LINEAR_API_KEY=lin_api_" + "Ab3dEf01".repeat(5) + "\nAWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE",
      // the tail of another token
      "AKIAIOSFODNN7EXAMPLE\nauth: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0." + "Ab3dEf01".repeat(5),
      // a JWT's signature
      "AKIAIOSFODNN7EXAMPLE " + "Ab3dEf01".repeat(5) + "-v2",
      // the start of a longer word
      "COHERE_API_KEY=" + "Ab3dEf01".repeat(5) + "\nAWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE",
      // named as another key
      '{"token": "' + "Ab3dEf01".repeat(5) + '"}\n[default]\naws_access_key_id = AKIAIOSFODNN7EXAMPLE',
      'curl -H "Authorization: Bearer ' + "Ab3dEf01".repeat(5) + '" "$API"\n[default]\naws_access_key_id = AKIAIOSFODNN7EXAMPLE'
    ]
  }
};

// packages/engine/src/detectors/gcp-key.ts
var RE2 = /\bAIza[0-9A-Za-z_-]{35}\b/g;
var gcpKey = {
  id: "gcp_key",
  label: "Google API key",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE2, text),
  fixtures: {
    positives: [
      "AIza" + "a".repeat(35),
      "key=AIza" + "SyB0".repeat(8) + "xyz",
      "GOOGLE_API_KEY: AIza" + "0123456789".repeat(3) + "abcde"
    ],
    negatives: [
      "AIza-too-short",
      "this is not a google key",
      "AIzaSy lowercase prose without a token"
    ]
  }
};

// packages/engine/src/detectors/azure-key.ts
var RE3 = /AccountKey=[A-Za-z0-9+/]{60,}/g;
var azureKey = {
  id: "azure_key",
  label: "Azure storage account key",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE3, text),
  fixtures: {
    positives: [
      "AccountKey=" + "a".repeat(88),
      "DefaultEndpointsProtocol=https;AccountName=x;AccountKey=" + "Zm9vYmFy".repeat(11),
      "conn AccountKey=" + "AbCd1234".repeat(9)
    ],
    negatives: [
      "AccountKey=tooShort==",
      "AccountName=mystorageaccount",
      "no azure connection string here"
    ]
  }
};

// packages/engine/src/detectors/github-token.ts
var RE4 = /\bgh[opusr]_[A-Za-z0-9]{36}\b|\bgithub_pat_[0-9A-Za-z]{22}_[0-9A-Za-z]{59}\b/g;
var githubToken = {
  id: "github_token",
  label: "GitHub token",
  severity: "critical",
  defaultEnabled: true,
  rationale: "A GitHub token can read or push to your repositories; revoke it if it leaks.",
  scan: (text) => matchAll(RE4, text),
  fixtures: {
    positives: [
      "ghp_" + "a".repeat(36),
      "gho_0123456789abcdefABCDEF0123456789abcd",
      "github_pat_" + "A".repeat(22) + "_" + "b".repeat(59)
    ],
    negatives: [
      "ghp_short",
      "github_pat_too_short",
      "just a normal sentence about github"
    ]
  }
};

// packages/engine/src/detectors/anthropic-key.ts
var RE5 = /\bsk-ant-[A-Za-z0-9_-]{20,}/g;
var anthropicKey = {
  id: "anthropic_key",
  label: "Anthropic API key",
  severity: "critical",
  defaultEnabled: true,
  rationale: "An Anthropic API key grants billable access to your account; never paste it into a prompt.",
  scan: (text) => matchAll(RE5, text),
  fixtures: {
    positives: [
      "sk-ant-api03-" + "a".repeat(20),
      "sk-ant-" + "AbCd12_-".repeat(4),
      "key sk-ant-" + "x".repeat(30)
    ],
    negatives: [
      "sk-ant-short",
      "sk-something-else-entirely",
      "no anthropic key in this line"
    ]
  }
};

// packages/engine/src/detectors/openai-key.ts
var RE6 = /\bsk-(?!ant-)(?:(?:proj|svcacct|admin|None)-[A-Za-z0-9_-]{20,}(?!\w)|[A-Za-z0-9]{48}\b)/g;
var openaiKey = {
  id: "openai_key",
  label: "OpenAI API key",
  severity: "critical",
  defaultEnabled: true,
  rationale: "An OpenAI API key grants billable access to your account; never paste it into a prompt.",
  scan: (text) => matchAll(RE6, text),
  fixtures: {
    positives: [
      "sk-proj-" + "a".repeat(24),
      "sk-" + "a".repeat(48),
      "OPENAI_API_KEY=sk-" + "T3BlbkFJ".repeat(6),
      "sk-svcacct-" + "b".repeat(40),
      // service account key
      "sk-admin-" + "C".repeat(40)
      // admin key
    ],
    negatives: [
      "sk-ant-api03-" + "a".repeat(20),
      // Anthropic, not OpenAI
      "sk-short",
      "just text, no key here",
      "sk-svcacct-short"
      // a service-account prefix with no body
    ]
  }
};

// packages/engine/src/detectors/slack-token.ts
var RE7 = /\b(?:xox[baprs]|xapp|xoxe)-[A-Za-z0-9-]{10,}/g;
var slackToken = {
  id: "slack_token",
  label: "Slack token",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE7, text),
  fixtures: {
    positives: [
      "xoxb-12345678901234567890",
      "xoxp-abcdefghij-klmnopqrst",
      "token: xoxs-" + "A".repeat(15),
      "xapp-1-A0123456789-" + "1".repeat(13),
      // app-level token
      "xoxe-1-" + "M".repeat(30)
      // refresh token
    ],
    negatives: [
      "xox-nope",
      "xoxz-1234567890",
      // z is not a valid token type
      "normal text without a token",
      "xapp-short"
      // an app-level prefix with no body
    ]
  }
};

// packages/engine/src/detectors/stripe-live-key.ts
var RE8 = /\b[sprk]k_live_[A-Za-z0-9]{16,}\b/g;
var stripeLiveKey = {
  id: "stripe_live_key",
  label: "Stripe live key",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE8, text),
  fixtures: {
    positives: [
      "sk_live_" + "a".repeat(24),
      "pk_live_0123456789abcdef",
      "rk_live_" + "A".repeat(20)
    ],
    negatives: [
      "sk_test_abcdefghijklmnop",
      // test, not live
      "pk_live_short",
      "no stripe key in this sentence"
    ]
  }
};

// packages/engine/src/detectors/_armor.ts
var BODY_LINE = /\r?\n(?:([A-Za-z0-9+/=]{4,})|[A-Za-z][A-Za-z-]{0,39}: [^\r\n]{0,200}|)[ \t]*(?=\r?\n|$)/y;
function bodyEnd(text, from) {
  let end = from;
  let substantive = false;
  BODY_LINE.lastIndex = from;
  for (let m = BODY_LINE.exec(text); m !== null; m = BODY_LINE.exec(text)) {
    if (m[1] !== void 0 && m[1].length >= 16) substantive = true;
    end = BODY_LINE.lastIndex;
  }
  return substantive ? end : -1;
}
function armoredBlocks(text, begin, end) {
  const out = [];
  let e;
  begin.lastIndex = 0;
  let b = begin.exec(text);
  while (b !== null) {
    const headerEnd = b.index + b[0].length;
    if (e === void 0 || e !== null && e.index < headerEnd) {
      end.lastIndex = headerEnd;
      e = end.exec(text);
    }
    begin.lastIndex = headerEnd;
    const next = begin.exec(text);
    const complete = e !== null && (next === null || e.index < next.index);
    const stop = complete ? e.index + e[0].length : bodyEnd(text, headerEnd);
    if (stop !== -1) out.push({ start: b.index, end: stop, match: text.slice(b.index, stop), complete });
    b = next;
  }
  return out;
}

// packages/engine/src/detectors/private-key.ts
var BEGIN = /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/g;
var END = /-----END (?:[A-Z0-9]+ )?PRIVATE KEY-----/g;
var privateKey = {
  id: "private_key",
  label: "Private key block",
  severity: "critical",
  defaultEnabled: true,
  rationale: "A PEM private key authenticates as you; anyone who reads it can impersonate the key holder.",
  scan: (text) => armoredBlocks(text, BEGIN, END).filter((b) => b.complete).map(({ start, end, match }) => ({ start, end, match })),
  fixtures: {
    positives: [
      "-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAKj34GkxFhD90vcNLYLInFEX\n-----END RSA PRIVATE KEY-----",
      "-----BEGIN PRIVATE KEY-----\nMIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAw\n-----END PRIVATE KEY-----",
      "-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAA\n-----END OPENSSH PRIVATE KEY-----",
      '{"private_key": "-----BEGIN PRIVATE KEY-----\\nMIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAw\\n-----END PRIVATE KEY-----\\n"}'
      // JSON
    ],
    negatives: [
      "-----BEGIN CERTIFICATE-----\nMIIDdzCCAl+gAwIBAgIEAgAAuTANBgkqhkiG\n-----END CERTIFICATE-----",
      "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE\n-----END PUBLIC KEY-----",
      "load the private key from the keystore before signing the request"
    ]
  }
};

// packages/engine/src/detectors/_secret.ts
var PLACEHOLDER = /^(?:[$<{[%*.]|your|my[_-]|nil$|null$|none$|true$|false$|undefined$)|example|dummy|placeholder|change_?me|replace|redacted|sample/i;
var X_RUN = /xxxx|XXXX/;
function isPlaceholder(value2) {
  return PLACEHOLDER.test(value2) || X_RUN.test(value2);
}
var TEMPLATE = /\$\{|\{\{|%\(|#\{|%[sd]\b/;
var PATH = /^(?:~|\.{1,2})?(?:\/[\w.@-]{1,40})+\/?$|^[A-Za-z]:\\|^[\w.@-]+(?:\/[\w.@-]+){2,}\/?$/;
var NAMES_ITSELF = /pass(?:word|wd)|p[a4@]ss?w[o0]r?d|secret|token|credential|api_?key|private_?key/i;
var CONSTANT_CASE = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/;
var NUMBERED = /^[A-Za-z]?[\d.:_-]+$/;
var ESCAPES = /\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}/;
var DOC_EXAMPLES = /s6BhdRkqt3|gX1fBat3bV|2YotnFZFEjr1zCsicMWpAA|tGzv3JOkF0XG5Qx2TlKWIA|mF_9\.B5f-4\.1JqM|SplxlOBeZQQYbYS6WxSbIA|AKIAIOSFODNN7EXAMPLE|wJalrXUtnFEMI\/K7MDENG|4eC39HqLyjWDarjtT1zdp7dc|TYooMQauvdEDq54NiTphI7jx/;
var DEFAULT_PASSWORD = /^(?:test(?:ing)?|demo|admin|root|guest|user|default|qwerty|letmein|welcome|dev|local|pass(?:word)?|secret|changeme)\d{0,8}$/i;
function isDefaultPassword(value2) {
  return DEFAULT_PASSWORD.test(value2);
}
var URL = /^[a-z][a-z0-9+.-]*:\/\//i;
var SHAPE = /[0-9]/;
var BASE64ISH = /^(?=.{16})[A-Za-z0-9+/]+={0,2}$/;
var MEMBER_CHAIN = /^[A-Za-z_$#][\w$#]*(?:\??\.#?[A-Za-z_$][\w$]*)+$/;
function isBase64Bytes(value2) {
  return BASE64ISH.test(value2) && value2.length % 4 === 0 && /[a-z]/.test(value2) && /[A-Z]/.test(value2) && SHAPE.test(value2);
}
function isPath(value2) {
  return PATH.test(value2) && !isBase64Bytes(value2);
}
function encodesSecretShape(value2) {
  const decoded3 = fromBase64(value2);
  return decoded3 !== null && /^[\x20-\x7e]+$/.test(decoded3) && SHAPE.test(decoded3);
}
function isDocExample(value2) {
  return DOC_EXAMPLES.test(value2);
}
function isSecretValue(value2, minLength = 8) {
  if (value2.length < minLength) return false;
  if (/\s/.test(value2)) return false;
  if (isPlaceholder(value2) || isDefaultPassword(value2) || TEMPLATE.test(value2)) return false;
  if (isPath(value2) || URL.test(value2)) return false;
  if (NAMES_ITSELF.test(value2) || CONSTANT_CASE.test(value2) || NUMBERED.test(value2) || ESCAPES.test(value2)) return false;
  if (isDocExample(value2)) return false;
  if (/^(.)\1+$/.test(value2)) return false;
  if (MEMBER_CHAIN.test(value2) && !value2.startsWith("eyJ")) return false;
  if (BASE64ISH.test(value2) && namesItselfEncoded(value2)) return false;
  return SHAPE.test(value2) || BASE64ISH.test(value2) && (/[+/=]/.test(value2) || encodesSecretShape(value2));
}
function namesItselfEncoded(value2) {
  const decoded3 = fromBase64(value2);
  return decoded3 !== null && /^[\x20-\x7e]+$/.test(decoded3) && (NAMES_ITSELF.test(decoded3) || isPlaceholder(decoded3));
}
function isKeyboardMash(value2) {
  if (/[A-Z]/.test(value2) || /^[0-9a-f]+$/.test(value2)) return false;
  return (value2.match(/[asdfghjkl]/g)?.length ?? 0) * 2 >= value2.length;
}
var WORDS_KEPT = 4096;
var splitNames = /* @__PURE__ */ new Map();
function words(name) {
  const kept = splitNames.get(name);
  if (kept !== void 0) return kept;
  const split = name.replace(/pass[ _-]word/gi, "password").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== "");
  if (splitNames.size >= WORDS_KEPT) splitNames.clear();
  splitNames.set(name, split);
  return split;
}
var SECRET_WORD = /* @__PURE__ */ new Set([
  "password",
  "passwd",
  "passphrase",
  "passcode",
  "pwd",
  "secret",
  "token",
  "credential",
  "credentials",
  "apikey",
  "salt"
]);
var KEY_QUALIFIER = /* @__PURE__ */ new Set([
  "api",
  "access",
  "secret",
  "private",
  "auth",
  "signing",
  "sign",
  "encryption",
  "encrypt",
  "master",
  "client",
  "license",
  "session",
  "subscription",
  "app",
  "account",
  "service",
  "storage",
  "admin",
  "sas",
  "webhook",
  "hmac",
  "jwt",
  "shared",
  "nonce",
  "logged",
  "secure"
]);
var NOT_THE_SECRET = /* @__PURE__ */ new Set([
  "max",
  "min",
  "num",
  "next",
  "page",
  "continuation",
  "pagination",
  "prompt",
  "completion",
  "cached",
  "total",
  "input",
  "output",
  "reasoning",
  "is",
  "has",
  "use",
  "show",
  "enable",
  "enabled",
  "forgot",
  "reset",
  "type",
  "hash",
  "hashed",
  "name",
  "id",
  "ref",
  "url",
  "uri",
  "endpoint",
  "path",
  "file",
  "length",
  "count",
  "limit",
  "ttl",
  "expiry",
  "expires",
  "expiration",
  "policy",
  "hint",
  "label",
  "placeholder",
  "field",
  "regex",
  "pattern",
  "format",
  "header",
  "param",
  "prefix",
  "mode",
  "required",
  "validation",
  "validator",
  "strength",
  "provider",
  "manager",
  "class",
  "kind",
  "size",
  "index",
  "location",
  "source",
  "version",
  "template",
  "store",
  "dir",
  "timeout",
  "duration",
  "lifetime",
  "usage",
  "public",
  "csrf",
  "xsrf",
  "idempotency",
  "cache",
  "partition",
  "sort",
  "primary",
  "foreign"
]);
var PHRASE_ABOUT = /* @__PURE__ */ new Set([
  "max",
  "min",
  "num",
  "next",
  "page",
  "continuation",
  "pagination",
  "prompt",
  "completion",
  "cached",
  "total",
  "input",
  "output",
  "reasoning",
  "reset",
  "public",
  "csrf",
  "xsrf",
  "idempotency",
  "cache",
  "partition",
  "sort",
  "primary",
  "foreign"
]);
function isAboutWord(word) {
  return PHRASE_ABOUT.has(word.toLowerCase());
}
var PASSWORD_WORD = /* @__PURE__ */ new Set(["password", "passwd", "pwd", "passphrase", "passcode", "pass", "pw"]);
function minLengthFor(name) {
  const w = words(name);
  return PASSWORD_WORD.has(w[w.length - 1]) ? 8 : 16;
}
function isSecretName(name) {
  const w = words(name);
  if (w.length === 0 || w.some((x) => NOT_THE_SECRET.has(x))) return false;
  const last = w[w.length - 1];
  const qualified = w.slice(0, -1);
  if (last === "token" && qualified.includes("client")) return false;
  if (SECRET_WORD.has(last)) return true;
  if (last === "key") return qualified.some((x) => KEY_QUALIFIER.has(x));
  if (last === "base") return qualified.includes("secret");
  return (last === "pass" || last === "pw") && qualified.length > 0;
}
function isCredentialPair(decoded3) {
  const colon = decoded3.indexOf(":");
  if (colon < 1 || colon === decoded3.length - 1) return false;
  if (!/^[\x20-\x7e]+$/.test(decoded3)) return false;
  return !isDocExample(decoded3) && !/^(?:user(?:name)?|admin|test|foo|aladdin):(?:pass(?:word)?|secret|test|bar|open sesame)$/i.test(decoded3);
}
var B64_CHAR = new Uint8Array(128);
for (let c = 0; c < 128; c++) B64_CHAR[c] = /[A-Za-z0-9+/_-]/.test(String.fromCharCode(c)) ? 1 : 0;
function base64Runs(text, min) {
  const out = [];
  const n = text.length;
  let start = -1;
  for (let i = 0; i <= n; i++) {
    const c = i < n ? text.charCodeAt(i) : 0;
    if (c < 128 && B64_CHAR[c] === 1) {
      if (start === -1) start = i;
      continue;
    }
    if (start !== -1 && i - start >= min) {
      let end = i;
      while (end - i < 2 && text.charCodeAt(end) === 61) end++;
      if (text.charCodeAt(end) !== 61) out.push([start, end]);
    }
    start = -1;
  }
  return out;
}
var B64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
function fromBase64(input) {
  const s = input.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (s.length % 4 === 1 || !/^[A-Za-z0-9+/]*$/.test(s)) return null;
  let out = "";
  let bits = 0;
  let acc = 0;
  for (const ch of s) {
    acc = acc << 6 | B64_ALPHABET.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out += String.fromCharCode(acc >> bits & 255);
    }
  }
  return out;
}

// packages/engine/src/detectors/env-secret.ts
var RE9 = /(?:^|\n)[ \t]*(?:export[ \t]+)?[A-Z0-9_]{0,64}(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|ENCRYPT(?:ION)?_?KEY|SIGN(?:ING)?_?KEY|MASTER_?KEY|SESSION_?KEY|AUTH|CREDENTIAL)[A-Z0-9_]{0,64}[ \t]*=[ \t]*['"]?([^\s'"#]{8,})['"]?/gi;
var INLINE = /(?<![A-Za-z0-9_])[A-Z0-9_]{0,64}(?:SECRET|TOKEN|PASSWORD|PASSWD|PWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|ENCRYPT(?:ION)?_?KEY|SIGN(?:ING)?_?KEY|MASTER_?KEY|SESSION_?KEY|AUTH|CREDENTIAL)[A-Z0-9_]{0,64}=['"]?([^\s'"#]{8,})['"]?/g;
var CODE_CHARS = /[(){}\[\],;]/;
var PLACEHOLDER2 = /^\$[{(A-Za-z_]|^<|^your_|^changeme$|^x{3,}$|^\.{3,}$/i;
var CODE_TAIL = /[;,)}\]]$/;
var SECRET_SHAPE = /[0-9+/=]/;
var REGEX_LITERAL = /^\/.+\/[a-z]*$/;
var SHELL_DIRS = /(?:^|[^A-Z0-9_])(?:OLD)?PWD[ \t]*=/;
var URL2 = /^[a-z][a-z0-9+.-]*:\/\//i;
var URL_CREDENTIAL = /@|\?|\/(?=[A-Za-z_-]*\d)(?=[\d_-]*[A-Za-z])[A-Za-z0-9_-]{20,}(?:\/|$)/;
var HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
function isLocation(value2) {
  return URL2.test(value2) && !URL_CREDENTIAL.test(value2) || isPath(value2) || HOSTNAME.test(value2);
}
var envSecret = {
  id: "env_secret",
  label: "Secret in KEY=value",
  severity: "critical",
  defaultEnabled: true,
  scan(text) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const re of [RE9, INLINE]) {
      for (const m of text.matchAll(re)) {
        const value2 = re === INLINE ? m[1].replace(/[.,;:)\]}`]+$/, "") : m[1];
        if (value2.length < 8) continue;
        if (re === INLINE && CODE_CHARS.test(value2)) continue;
        if (PLACEHOLDER2.test(value2)) continue;
        if (isDefaultPassword(value2) || isDocExample(value2)) continue;
        if (CODE_TAIL.test(value2)) continue;
        if (!SECRET_SHAPE.test(value2)) continue;
        if (REGEX_LITERAL.test(value2)) continue;
        if (SHELL_DIRS.test(m[0])) continue;
        if (isLocation(value2)) continue;
        const start = m.index + m[0].lastIndexOf(value2);
        if (seen.has(start)) continue;
        seen.add(start);
        out.push({ start, end: start + value2.length, match: value2 });
      }
    }
    return out.sort((a, b) => a.start - b.start);
  },
  fixtures: {
    positives: [
      "API_KEY=sk_abcd1234efgh",
      'export DB_PASSWORD="s3cr3tValue1"',
      "AUTH_TOKEN=abcd1234efgh5678",
      "ENCRYPTION_KEY=QEDirqDwyxx1T7jt3nDmSvDLNdLao=",
      "SIGNING_KEY=abcd1234efgh5678",
      "OPENAI_API_KEY=sk-proj1234567890abcd python app.py",
      // inline, before a command
      "REDIS_AUTH_URL=redis://:Tr5x9abQ2@cache:6379/0",
      // a URL with a password in it
      "SLACK_TOKEN_URL=https://hooks.acme.io/T0001/B0002/Zk3pQ9wLx7Rt2Vb8Nc4M",
      // a URL that is the credential
      "AUTH_SECRET=E/8TCf/D/xkWgBkQHhQZCRUWoJ8ZCAAf"
      // base64 with slashes, not a path
    ],
    negatives: [
      "DEBUG=true",
      "PORT=8080",
      "PASSWORD=${DB_PASSWORD}",
      // placeholder, not a real secret
      "ENCRYPTION_ALGORITHM=aes-256-gcm",
      // an algorithm name, not a secret
      "nextToken = punctuator;",
      // an assignment in source, not an env line
      "tokenKind = IntTemplate",
      // a word, not secret material
      "AUTH_MODE=interactive",
      // a setting whose value is a plain word
      "this.password=req.body.pass1word;",
      // lower-case key in the middle of a line: code, not an env var
      "TOKEN = /[A-Za-z0-9+/=_-]{20,}/g",
      // a regular expression literal, not a value
      "run with API_KEY=$KEY123456 set",
      // a variable reference
      "x.__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED=Ku,t.cloneElement=function(e,t,n){if(null==e)throw Error(y(2))}",
      // a minified bundle (React), found by scanning node_modules
      "see (API_KEY=a1b2c3d...) in the docs",
      // what is left once the sentence's punctuation is off is too short to be a value
      "OLDPWD=/home/dev/projects/app2",
      // the shell's previous directory, from `env`
      "HOME=/home/dev\nPWD=/home/dev/src/api2\nSHELL=/bin/bash",
      "NEXTAUTH_URL=http://localhost:3000",
      // where the auth service runs
      "OAUTH_TOKEN_URL=https://auth.acme.io/oauth2/v1/token",
      "AUTH0_DOMAIN=acme.eu.auth0.com",
      // a hostname
      "GOOGLE_APPLICATION_CREDENTIALS=/var/secrets/google/sa-2.json",
      // the path of a key file
      "export GITHUB_TOKEN_PATH=./secrets/gh-token.txt"
    ]
  }
};

// packages/engine/src/detectors/db-connection-string.ts
var TAIL = /[^\s:@/]*:[^\s:@/]+@[^\s/]+/y;
var SCHEME2 = /[A-Za-z0-9+.-]/;
var LETTER = /[A-Za-z]/;
var WORD = /[A-Za-z0-9_]/;
var isWord = (c) => c !== void 0 && WORD.test(c);
var STAND_IN = /^(?:\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*|\{\{.*\}\}|%\([^)]*\)s|%[A-Za-z_][A-Za-z0-9_]*%|<[^>]*>|\*{3,}|x{3,})$/i;
var ESCAPED = /^%[0-9A-Fa-f]{2}/;
function standsIn(password) {
  return STAND_IN.test(password) || !ESCAPED.test(password) && isPlaceholder(password);
}
var LOCAL_HOST = /^(?:[A-Za-z][\w-]*|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1?\]|host\.docker\.internal|(?:[\w-]+\.)*(?:example\.(?:com|net|org)|example|test|invalid|localhost|local))$/i;
var HOST = /^(?:\[[^\]]*\]|[^:/?#,]*)/;
function isWeak(user, password) {
  return isDefaultPassword(password) || user.toLowerCase() === password.toLowerCase() || user !== "" && !isCredentialPair(`${user}:${password}`);
}
function carriesPassword(url2) {
  const credentials = url2.slice(url2.indexOf("://") + 3);
  const colon = credentials.indexOf(":");
  const sign = credentials.indexOf("@");
  const user = credentials.slice(0, colon);
  const password = credentials.slice(colon + 1, sign);
  if (standsIn(password)) return false;
  return !isWeak(user, password) || !LOCAL_HOST.test(HOST.exec(credentials.slice(sign + 1))[0]);
}
function connectionStrings(text) {
  const out = [];
  let from = 0;
  for (let at = text.indexOf("://", from); at !== -1; at = text.indexOf("://", from)) {
    let run = at;
    while (run > 0 && SCHEME2.test(text[run - 1])) run--;
    let start = run;
    while (start < at && !(LETTER.test(text[start]) && isWord(text[start - 1]) === false)) start++;
    TAIL.lastIndex = at + 3;
    const m = start < at ? TAIL.exec(text) : null;
    if (m === null) {
      from = at + 3;
      continue;
    }
    const end = at + 3 + m[0].length;
    out.push({ start, end, match: text.slice(start, end) });
    from = end;
  }
  return out;
}
var dbConnectionString = {
  id: "db_connection_string",
  label: "Connection string with credentials",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => connectionStrings(text).filter((m) => carriesPassword(m.match)),
  fixtures: {
    positives: [
      "postgres://admin:s3cret@db.example.com:5432/app",
      "mongodb://user:pass@cluster0.mongodb.net",
      "redis://:password@10.0.0.1:6379",
      "postgres://app:Xk9#mQ2vL8pR@db",
      // a real password, at a compose service
      "postgres://app:%40Xk9mQ2vL8pR@db.internal:5432/app",
      // percent-encoded
      "postgres://postgres:postgres@prod-db.c9x.eu-west-1.rds.amazonaws.com/app"
      // a default, in use
    ],
    negatives: [
      "https://example.com/path",
      // no inline credentials
      "postgres://localhost:5432/db",
      // host:port, no user:pass@
      "just a sentence, not a url",
      "DATABASE_URL=postgres://app:${POSTGRES_PASSWORD}@db:5432/app",
      // a variable the compose file fills in
      "redis://:$REDIS_PASSWORD@cache:6379/0",
      // a shell variable
      "connecting to postgres://app:****@db.internal:5432/app",
      // masked in a log
      "mongodb://{{.Values.user}}:{{.Values.password}}@mongo:27017",
      // a Helm template
      "postgres://app:%DB_PASS%@db:5432/app",
      // a Windows variable
      "mysql://root:example@db/app",
      // what a compose example writes
      "DATABASE_URL=postgres://postgres:postgres@localhost:5432/app",
      // the image's default, on this machine
      "postgresql://user:password@host/db",
      // the documentation's
      "redis://:password@redis:6379",
      // a compose service
      "mongodb://admin:test1234@mongo.test:27017"
      // a test password at a test domain
    ]
  }
};

// packages/engine/src/detectors/jwt.ts
var RE10 = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
function payloadOf(token) {
  const raw = fromBase64(token.split(".")[1] ?? "");
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw);
    return v !== null && typeof v === "object" && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}
function liveJwt(token, now = Date.now()) {
  const p = payloadOf(token);
  if (p === null) return false;
  if (typeof p["exp"] === "number" && p["exp"] * 1e3 < now) return false;
  return p["role"] !== "anon";
}
function scanJwts(text) {
  if (!text.includes("eyJ")) return [];
  const out = [];
  for (const m of text.matchAll(RE10)) {
    if (liveJwt(m[0])) out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
  }
  return out;
}
var H = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9";
var SIG = "dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
var jwt = {
  id: "jwt",
  label: "JSON Web Token",
  severity: "warning",
  defaultEnabled: true,
  scan: scanJwts,
  fixtures: {
    positives: [
      `${H}.eyJzdWIiOiIxMjM0NTY3ODkwIn0.${SIG}`,
      "token=eyJ0eXAiOiJKV1QifZ.eyJ1c2VyIjoiam9obiJ9.sig12345signature",
      // exp in 2100
      `Authorization: Bearer ${H}.eyJzdWIiOiJ1NDIiLCJleHAiOjQxMDI0NDQ4MDB9.${SIG}`,
      // Supabase's service_role key opens the whole database
      `${H}.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFiY2RlZmdoaWprbG1ub3AiLCJyb2xlIjoic2VydmljZV9yb2xlIiwiaWF0IjoxNzAwMDAwMDAwLCJleHAiOjIwMTUwMDAwMDB9.${SIG}`
    ],
    negatives: [
      "eyJonlyonesegment",
      "not.a.jwt",
      "a normal sentence with dots. like this. one.",
      // the shape, with no JSON inside
      "eyJ" + "a".repeat(10) + ".eyJ" + "b".repeat(10) + "." + "c".repeat(20),
      // expired in 2020
      `${H}.eyJzdWIiOiJ1NDIiLCJleHAiOjE2MDAwMDAwMDB9.${SIG}`,
      // Supabase's anon key, public by design
      `${H}.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFiY2RlZmdoaWprbG1ub3AiLCJyb2xlIjoiYW5vbiIsImlhdCI6MTcwMDAwMDAwMCwiZXhwIjoyMDE1MDAwMDAwfQ.${SIG}`
    ]
  }
};

// packages/engine/src/detectors/generic-high-entropy.ts
var TOKEN = /[A-Za-z0-9+/=_-]{20,}/g;
var HEX = /^[0-9a-fA-F]+$/;
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var SEQUENTIAL = "abcdefghijklmnopqrstuvwxyz0123456789";
function isNoise(s) {
  if (/^\d+$/.test(s)) return true;
  if (/^(.)\1+$/.test(s)) return true;
  if (UUID.test(s)) return true;
  return SEQUENTIAL.includes(s.toLowerCase());
}
function threshold(s) {
  return HEX.test(s) ? 3 : 4.5;
}
var genericHighEntropy = {
  id: "generic_high_entropy",
  label: "High-entropy string",
  severity: "warning",
  defaultEnabled: false,
  scan: (text) => matchAll(TOKEN, text).filter((m) => !isNoise(m.match) && shannon(m.match) >= threshold(m.match)),
  fixtures: {
    positives: [
      "Z9x2Qw8pL3kF7mB1nV6cR4tY0sJ5hG2dW1eP8qA",
      "aB3dE6gH9jK2mN5pQ8rS1tV4wX7yZ0cF3hL6oR9u",
      "Kp7Lm2Qx9Rt4Vy8Zb3Nc6Wd1Sf5Gh0Jk4Pl8Mn2",
      "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"
      // hex secret (lower per-char threshold)
    ],
    negatives: [
      "123456789012345678901234",
      // pure digits
      "aaaaaaaaaaaaaaaaaaaaaaaa",
      // single repeated char
      "014df517-39d1-4453-b7b3-9930c563627c",
      // UUID
      "abcdefghijklmnopqrstuvwx",
      // sequential run
      "abcabcabcabcabcabcabcabc"
      // low entropy, not flagged
    ]
  }
};

// packages/engine/src/detectors/internal-hostname.ts
var RE11 = /\b(?=[a-z0-9.-]{0,253}\.(?:internal|intern|local|localdomain|corp|lan|intranet)\b)(?:(?=[a-z0-9])(?=([a-z0-9-]{1,63}))\1(?<=[a-z0-9])\.){1,127}(?:internal|intern|local|localdomain|corp|lan|intranet)\b/gi;
var internalHostname = {
  id: "internal_hostname",
  label: "Internal hostname",
  severity: "warning",
  defaultEnabled: false,
  scan: (text) => matchAll(RE11, text),
  fixtures: {
    positives: ["db01.internal", "app.server.corp", "gateway.intranet", "fs01.muster.intern", "nas.localdomain"],
    negatives: ["example.com", "www.google.com", "just some plain text", "ganz intern besprochen", "the internship.internals"]
  }
};

// packages/engine/src/detectors/private-ip.ts
var RE12 = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|127\.\d{1,3}\.\d{1,3}\.\d{1,3})\b/g;
var privateIp = {
  id: "private_ip",
  label: "Private IP address",
  severity: "warning",
  defaultEnabled: false,
  scan: (text) => matchAll(RE12, text),
  fixtures: {
    positives: ["10.0.0.5", "192.168.1.1", "172.31.255.254"],
    negatives: [
      "8.8.8.8",
      // public
      "172.32.0.1",
      // outside the private 172.16-31 range
      "no ip address in this sentence"
    ]
  }
};

// packages/engine/src/detectors/email.ts
var DOMAIN = /[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/y;
var LOCAL = /[A-Za-z0-9._%+-]/;
var WORD2 = /[A-Za-z0-9_]/;
var isLocal = (c) => c !== void 0 && LOCAL.test(c);
var isWord2 = (c) => c !== void 0 && WORD2.test(c);
var boundaryAt = (text, p) => isWord2(text[p - 1]) !== isWord2(text[p]);
function inUrlUserinfo(text, start) {
  const scheme = text.lastIndexOf("://", start);
  return scheme !== -1 && start - scheme <= 300 && !/[\s/?#]/.test(text.slice(scheme + 3, start));
}
function scanEmails(text) {
  const out = [];
  let from = 0;
  for (let at = text.indexOf("@", from); at !== -1; at = text.indexOf("@", from)) {
    let run = at;
    while (run > from && isLocal(text[run - 1])) run--;
    let start = run;
    while (start < at && !boundaryAt(text, start)) start++;
    DOMAIN.lastIndex = at + 1;
    const m = start < at ? DOMAIN.exec(text) : null;
    if (m === null) {
      from = at + 1;
      continue;
    }
    const end = at + 1 + m[0].length;
    if (!inUrlUserinfo(text, start)) out.push({ start, end, match: text.slice(start, end) });
    from = end;
  }
  return out;
}
var email = {
  id: "email",
  label: "Email address",
  severity: "warning",
  defaultEnabled: false,
  rationale: "An email address is personal data (PII); redact it if the recipient should not see it.",
  scan: scanEmails,
  fixtures: {
    positives: ["john.doe@example.com", "a_b+c@mail.co.uk", "user@sub.domain.org", "https://example.com/contact?to=anna@example.com"],
    negatives: [
      "not an email address",
      "https://0f3a9c1b7e2d4a5f0f3a9c1b7e2d4a5f@o123456.ingest.sentry.io/7654321",
      "postgres://admin:s3cret@db.example.com/app",
      "@handle-without-local-part",
      "a@b"
      // no top-level domain
    ]
  }
};

// packages/engine/src/detectors/gitlab-pat.ts
var RE13 = /\bglpat-[0-9A-Za-z_-]{20}(?!\w)/g;
var gitlabPat = {
  id: "gitlab_pat",
  label: "GitLab personal access token",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE13, text),
  fixtures: {
    positives: [
      "glpat-" + "a".repeat(20),
      "GITLAB_TOKEN=glpat-A1b2C3d4E5f6G7h8I9j0",
      "glpat-xZ_-xZ_-xZ_-xZ_-xZ12"
    ],
    negatives: ["glpat-short", "glpat_" + "a".repeat(20), "not a gitlab token here"]
  }
};

// packages/engine/src/detectors/npm-token.ts
var RE14 = /\bnpm_[0-9A-Za-z]{36}\b/g;
var npmToken = {
  id: "npm_token",
  label: "npm access token",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE14, text),
  fixtures: {
    positives: [
      "npm_" + "a".repeat(36),
      "//registry.npmjs.org/:_authToken=npm_" + "A1b2".repeat(9),
      "npm_" + "0123456789".repeat(3) + "abcdef"
    ],
    negatives: ["npm_short", "npm install left-pad", "just editing the npmrc"]
  }
};

// packages/engine/src/detectors/sendgrid-key.ts
var RE15 = /\bSG\.[0-9A-Za-z_-]{22}\.[0-9A-Za-z_-]{43}(?!\w)/g;
var sendgridKey = {
  id: "sendgrid_key",
  label: "SendGrid API key",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE15, text),
  fixtures: {
    positives: [
      "SG." + "a".repeat(22) + "." + "b".repeat(43),
      "key=SG.A1b2C3d4E5f6G7h8I9j0Kl." + "M".repeat(43),
      "SG." + "x".repeat(22) + "." + "y".repeat(43)
    ],
    negatives: ["SG.tooshort.x", "SG." + "a".repeat(22), "not a sendgrid key"]
  }
};

// packages/engine/src/detectors/twilio-key.ts
var RE16 = /\bSK[0-9a-f]{32}\b/g;
var twilioKey = {
  id: "twilio_key",
  label: "Twilio API key",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE16, text),
  fixtures: {
    positives: [
      "SK" + "0123456789abcdef".repeat(2),
      "twilio_key=SK" + "a".repeat(32),
      "SK" + "deadbeef".repeat(4)
    ],
    negatives: ["SKshort", "SK" + "g".repeat(32), "no twilio credentials here"]
  }
};

// packages/engine/src/detectors/google-oauth-secret.ts
var RE17 = /\bGOCSPX-[0-9A-Za-z_-]{28}\b/g;
var googleOauthSecret = {
  id: "google_oauth_secret",
  label: "Google OAuth client secret",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE17, text),
  fixtures: {
    positives: [
      "GOCSPX-" + "a".repeat(28),
      "client_secret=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",
      "GOCSPX-" + "x".repeat(28)
    ],
    negatives: ["GOCSPX-short", "GOCSPX_" + "a".repeat(28), "no google secret in here"]
  }
};

// packages/engine/src/detectors/shopify-token.ts
var RE18 = /\bshp(?:at|ca|pa|ss)_[0-9a-f]{32}\b/g;
var shopifyToken = {
  id: "shopify_token",
  label: "Shopify access token",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE18, text),
  fixtures: {
    positives: [
      "shpat_" + "a".repeat(32),
      "shpss_" + "0123456789abcdef".repeat(2),
      "shpca_" + "deadbeef".repeat(4)
    ],
    negatives: ["shpat_short", "shpat_" + "g".repeat(32), "a shopify store url"]
  }
};

// packages/engine/src/detectors/huggingface-token.ts
var RE19 = /\bhf_[0-9A-Za-z]{34}\b/g;
var huggingfaceToken = {
  id: "huggingface_token",
  label: "Hugging Face token",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE19, text),
  fixtures: {
    positives: ["hf_" + "a".repeat(34), "HF_TOKEN=hf_" + "A1b2".repeat(8) + "cd", "hf_" + "x".repeat(34)],
    negatives: ["hf_short", "half of the dataset", "a hugging face model card"]
  }
};

// packages/engine/src/detectors/digitalocean-token.ts
var RE20 = /\bdo[opr]_v1_[0-9a-f]{64}\b/g;
var digitaloceanToken = {
  id: "digitalocean_token",
  label: "DigitalOcean token",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE20, text),
  fixtures: {
    positives: [
      "dop_v1_" + "0123456789abcdef".repeat(4),
      "dor_v1_" + "a".repeat(64),
      "doo_v1_" + "deadbeef".repeat(8)
    ],
    negatives: ["dop_v1_short", "dop_v1_" + "g".repeat(64), "a digitalocean droplet"]
  }
};

// packages/engine/src/detectors/postman-key.ts
var RE21 = /\bPMAK-[0-9a-f]{24}-[0-9a-f]{34}\b/g;
var postmanKey = {
  id: "postman_key",
  label: "Postman API key",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE21, text),
  fixtures: {
    positives: [
      "PMAK-" + "a".repeat(24) + "-" + "b".repeat(34),
      "PMAK-0123456789abcdef01234567-" + "f".repeat(34),
      "key=PMAK-" + "1".repeat(24) + "-" + "2".repeat(34)
    ],
    negatives: ["PMAK-short", "PMAK-" + "g".repeat(24) + "-" + "b".repeat(34), "a postman collection"]
  }
};

// packages/engine/src/detectors/linear-key.ts
var RE22 = /\blin_api_[0-9A-Za-z]{40}\b/g;
var linearKey = {
  id: "linear_key",
  label: "Linear API key",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE22, text),
  fixtures: {
    positives: ["lin_api_" + "a".repeat(40), "lin_api_" + "A1b2".repeat(10), "lin_api_" + "0".repeat(40)],
    negatives: ["lin_api_short", "the linear app", "lin_api_ has a space"]
  }
};

// packages/engine/src/detectors/square-token.ts
var RE23 = /\bsq0(?:atp|csp)-[0-9A-Za-z_-]{22,}(?!\w)/g;
var squareToken = {
  id: "square_token",
  label: "Square access token",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE23, text),
  fixtures: {
    positives: [
      "sq0atp-" + "a".repeat(22),
      "sq0csp-A1b2C3d4E5f6G7h8I9j0Kl",
      "sq0atp-" + "x".repeat(40)
    ],
    negatives: ["sq0atp-short", "sq0xyz-" + "a".repeat(22), "a square payment link"]
  }
};

// packages/engine/src/detectors/stripe-webhook-secret.ts
var RE24 = /\bwhsec_[0-9A-Za-z]{32,}\b/g;
var stripeWebhookSecret = {
  id: "stripe_webhook_secret",
  label: "Stripe webhook secret",
  severity: "critical",
  defaultEnabled: true,
  scan: (text) => matchAll(RE24, text),
  fixtures: {
    positives: [
      "whsec_" + "a".repeat(32),
      "STRIPE_WEBHOOK_SECRET=whsec_" + "A1b2".repeat(9),
      "whsec_" + "x".repeat(40)
    ],
    negatives: ["whsec_short", "whsec_ with a space", "no webhook secret here"]
  }
};

// packages/engine/src/detectors/credit-card.ts
var RUN = /(?<![\w+])[2-6](?:[ -]?\d){12,}(?!\w|[ -]\d)/g;
var MAX_EXTRA = 4;
var creditCard = {
  id: "credit_card",
  label: "Credit card number",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A Luhn-valid card number. Sharing payment data with an AI assistant risks PCI exposure.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(RUN)) {
      const end = cardEnd(m[0]);
      if (end > 0) out.push({ start: m.index, end: m.index + end, match: m[0].slice(0, end) });
    }
    return out;
  },
  fixtures: {
    positives: ["4242424242424242", "4111 1111 1111 1111", "5555-5555-5555-4444", "Karte 4111 1111 1111 1111 12 27"],
    negatives: [
      "4242424242424241",
      // fails Luhn
      "4111111111111112",
      // fails Luhn
      "order 12345 placed today",
      // too short to be a card
      "Tel. 0049 160 01750184",
      // a phone number, starts with 0
      "AHV 756 5800 5200 95",
      // an AHV number, starts with 7
      "Referenz 41 11111 11111 11111 10000 00000"
      // a long reference whose first 16 digits pass Luhn
    ]
  }
};
function cardEnd(run) {
  const total = run.replace(/\D/g, "").length;
  if (total <= 19 && luhn(run.replace(/\D/g, ""))) return run.length;
  let digits = 0;
  for (let i = 0; i < run.length; i++) {
    if (/\d/.test(run[i])) digits++;
    else if (digits >= 13 && digits <= 19 && total - digits <= MAX_EXTRA && luhn(run.slice(0, i).replace(/\D/g, ""))) return i;
  }
  return 0;
}

// packages/engine/src/detectors/iban.ts
var CANDIDATE = /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g;
var GROUPED = /\b[A-Z]{2}\d{2}(?:[ \u00a0][A-Z0-9]{4}){2,7}(?:[ \u00a0][A-Z0-9]{1,3})?\b/g;
function mod97Valid(iban2) {
  const rearranged = iban2.slice(4) + iban2.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const code = ch.charCodeAt(0);
    const value2 = code >= 65 ? code - 55 : code - 48;
    remainder = (remainder * (value2 > 9 ? 100 : 10) + value2) % 97;
  }
  return remainder === 1;
}
var iban = {
  id: "iban",
  label: "IBAN",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A checksum-valid bank account number (IBAN); treat as personal financial data.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(CANDIDATE)) {
      if (mod97Valid(m[0])) {
        const start = m.index;
        out.push({ start, end: start + m[0].length, match: m[0] });
      }
    }
    for (const m of text.matchAll(GROUPED)) {
      const groups = m[0].split(/[ \u00a0]/);
      for (let n = groups.length; n >= 4; n--) {
        const compact = groups.slice(0, n).join("");
        if (compact.length < 15) break;
        if (compact.length <= 34 && mod97Valid(compact)) {
          const match = m[0].slice(0, groups.slice(0, n).join(" ").length);
          out.push({ start: m.index, end: m.index + match.length, match });
          break;
        }
      }
    }
    return out.sort((a, b) => a.start - b.start);
  },
  fixtures: {
    positives: [
      "DE89370400440532013000",
      "GB82WEST12345698765432",
      "FR1420041010050500013M02606",
      "IT60 X054 2811 1010 0000 0123 456",
      // printed in groups
      "ES91 2100 0418 4502 0005 1332",
      "NL81\xA0ZKQP\xA00482\xA05710\xA093",
      // no-break spaces, from a PDF
      "IBAN: DE89 3704 0044 0532 0130 00 2024"
      // a word after it
    ],
    negatives: [
      "DE89370400440532013001",
      // fails mod-97
      "XX00NOTAREALIBANVALUE99",
      // fails mod-97
      "no iban in this sentence",
      "DE89 3704 0044 0532 0130 01",
      // grouped, fails mod-97
      "AB12 CDEF GHIJ",
      // too short to be an IBAN
      "AB12 CDEF GHIJ K",
      // too short to be an IBAN
      "GB00 ABCD EFGH IJKL MNOP QRST UVWX YZ12 345"
      // too long, and no shorter prefix holds
    ]
  }
};

// packages/engine/src/detectors/vendor-named.ts
var NAMED_BEFORE = 120;
var NAMED_AFTER = 60;
var ASSIGNS = /^[ \t]*(?:export[ \t]+|-[ \t]+)?["']?[A-Za-z_][\w.-]{0,63}["']?[ \t]*[:=][ \t]*(?![|>][-+]?[ \t]*\r?$)\S/;
function namedNear(text, start, end, names) {
  const before = text.slice(Math.max(0, start - NAMED_BEFORE), start).split("\n");
  const after = text.slice(end, end + NAMED_AFTER).split("\n");
  const near = [before[before.length - 1], after[0]];
  const above = before.length > 1 ? before[before.length - 2] : "";
  const below = after.length > 1 ? after[1] : "";
  if (!ASSIGNS.test(above)) near.unshift(above);
  if (!ASSIGNS.test(below)) near.push(below);
  return names.test(near.join("\n"));
}
function vendor(spec) {
  return {
    id: spec.id,
    label: spec.label,
    severity: spec.severity ?? "critical",
    defaultEnabled: true,
    ...spec.rationale === void 0 ? {} : { rationale: spec.rationale },
    scan(text) {
      const out = [];
      if (spec.always !== void 0 && text.includes(spec.always.hint)) {
        for (const m of text.matchAll(spec.always.re)) {
          if (spec.always.check !== void 0 && !spec.always.check(m[0])) continue;
          out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
        }
      }
      const always = out.slice();
      if (spec.names.test(text)) {
        for (const m of text.matchAll(spec.token)) {
          const start = m.index;
          const end = start + m[0].length;
          if (always.some((a) => a.start <= start && end <= a.end)) continue;
          if (!namedNear(text, start, end, spec.names)) continue;
          if (spec.check !== void 0 && !spec.check(m[0])) continue;
          out.push({ start, end, match: m[0] });
        }
      }
      return out.sort((a, b) => a.start - b.start);
    },
    fixtures: spec.fixtures
  };
}
var rep = (s, n) => s.repeat(n);
var MIXED40 = rep("Zk3pQ9wLx7", 4);
var AZURE_AD_SECRET = /(?<![A-Za-z0-9_~.-])[A-Za-z0-9_~.]{3}\dQ~[A-Za-z0-9_~.-]{31,34}(?![A-Za-z0-9_~-])/g;
var randomTail = (v) => {
  const tail = v.slice(v.indexOf("Q~") + 2);
  return /[a-z]/.test(tail) && /[A-Z]/.test(tail) && /\d/.test(tail) && new Set(tail).size >= 12;
};
var azureAdClientSecret = vendor({
  id: "azure_ad_client_secret",
  label: "Azure AD (Entra ID) client secret",
  always: { re: AZURE_AD_SECRET, hint: "Q~", check: randomTail },
  token: AZURE_AD_SECRET,
  names: /client[ _.-]?secret|azure|entra|\baad\b|tenant|app[ _.-]?registration|\bmsal\b/i,
  fixtures: {
    positives: [
      `AZURE_CLIENT_SECRET=abc8Q~${rep("Zk3p.Q9wL_", 3)}x7R`,
      `client secret: x.Y7Q~${rep("Zk3pQ9wLx7", 3)}a`,
      `abc8Q~${rep("Zk3pQ9wLx7", 3)}x7Rt`,
      `AZURE_CLIENT_SECRET=abc8Q~${"a".repeat(34)}`
    ],
    negatives: [`AZURE_CLIENT_SECRET=abc8Q~short`, "a client secret is required", `abc8Q~${"a".repeat(34)}`, `C:\\PROGRA~1\\Microsoft`]
  }
});
var elevenlabsKey = vendor({
  id: "elevenlabs_key",
  label: "ElevenLabs API key",
  token: /\bsk_[a-f0-9]{48}(?!\w)/g,
  names: /eleven[ _-]?labs|xi-api-key/i,
  fixtures: {
    positives: [`ELEVENLABS_API_KEY=sk_${rep("0f3a9c1b7e2d4a5f", 3)}`, `curl -H "xi-api-key: sk_${rep("a1b2c3d4", 6)}"`],
    negatives: [`sk_${rep("0f3a9c1b7e2d4a5f", 3)}`, `ELEVENLABS_API_KEY=sk_${rep("0f3a9c1b", 5)}`, "elevenlabs voices"]
  }
});
var STRIPE_DOC_KEY = "4eC39HqLyjWDarjtT1zdp7dc";
var stripeTestKey = vendor({
  id: "stripe_test_key",
  label: "Stripe test-mode secret key",
  severity: "warning",
  rationale: "A Stripe test-mode key reads and changes the test account: customers, payments and webhooks made for testing.",
  token: /\b[sr]k_test_[A-Za-z0-9]{16,}(?!\w)/g,
  names: /stripe/i,
  // and the filler a `.env.example` puts there: `sk_test_` and a row of `x`
  check: (value2) => !value2.includes(STRIPE_DOC_KEY) && !/x{4}/i.test(value2) && !/^[sr]k_test_(.)\1+$/.test(value2),
  fixtures: {
    positives: [`STRIPE_SECRET_KEY=sk_test_${rep("Zk3pQ9wL", 3)}`, `stripe.api_key = "rk_test_${rep("a1B2c3D4", 3)}"`],
    negatives: [
      `sk_test_${rep("Zk3pQ9wL", 3)}`,
      `stripe.api_key = "sk_test_${STRIPE_DOC_KEY}"`,
      "STRIPE_SECRET_KEY=sk_test_short",
      `STRIPE_SECRET_KEY=sk_test_${rep("x", 24)}`,
      `STRIPE_SECRET_KEY=sk_test_${rep("0", 24)}`,
      `stripe key: sk_test_51Hxxxx${rep("XXXX", 5)}`
    ]
  }
});
var cohereKey = vendor({
  id: "cohere_key",
  label: "Cohere API key",
  token: /(?<![A-Za-z0-9_-])[A-Za-z0-9]{40}(?![A-Za-z0-9_-])/g,
  // the word itself, not inside another (`GoogleCloudAiplatformV1CoherenceInstance`)
  names: /(?<![a-z])cohere(?![a-z])|\bco\.Client(?:V2)?\b|\bCO_API_KEY\b/i,
  check: (value2) => isSecretValue(value2, 40) && /[a-z]/.test(value2) && /[A-Z]/.test(value2),
  fixtures: {
    positives: [`COHERE_API_KEY=${MIXED40}`, `co = cohere.ClientV2("${MIXED40}")`, `co.Client(api_key="${MIXED40}")`],
    negatives: [`MODEL_DIGEST=${MIXED40}`, `cohere commit ${rep("0f3a9c1b7e", 4)}`, `COHERE_API_KEY=${rep("zkpqwlxrtv", 4)}`, "class GoogleCloudAiplatformV1CoherenceInstance(_messages.Message):"]
  }
});
var azureDevopsPat = vendor({
  id: "azure_devops_pat",
  label: "Azure DevOps personal access token",
  always: { re: /\b[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4}(?!\w)/g, hint: "AZDO" },
  token: /(?<![A-Za-z0-9_-])[a-z2-7]{52}(?![A-Za-z0-9_-])/g,
  names: /azure[ _-]?devops|azdo|\bado[ _-]?pat\b|dev\.azure\.com|visualstudio\.com|SYSTEM_ACCESSTOKEN|AZURE_DEVOPS/i,
  check: (value2) => /[2-7]/.test(value2),
  fixtures: {
    positives: [`${rep("Zk3pQ9wLx7", 7)}Zk3pQ9AZDO1a2B`, `AZDO_PAT=${rep("k3pq7wlx", 6)}m2x5`, `git clone https://pat:${rep("k3pq7wlx", 6)}m2x5@dev.azure.com/acme/app`],
    negatives: [`${rep("Zk3pQ9wLx7", 7)}Zk3pQ9AZDX1a2B`, `${rep("k3pq7wlx", 6)}m2x5`, `AZDO_PAT=${rep("kpqwlxmz", 6)}abcd`]
  }
});
var oktaToken = vendor({
  id: "okta_token",
  label: "Okta API token",
  always: { re: /\bSSWS[ \t]+00[A-Za-z0-9_-]{40}(?![\w-])/g, hint: "SSWS" },
  token: /(?<![A-Za-z0-9_-])00[A-Za-z0-9_-]{40}(?![A-Za-z0-9_-])/g,
  names: /okta/i,
  check: (value2) => isSecretValue(value2, 42),
  fixtures: {
    positives: [`Authorization: SSWS 00${rep("Zk3pQ9wLx7", 4)}`, `OKTA_API_TOKEN=00${rep("Zk3pQ9wL-7", 4)}`],
    negatives: [`SSWS 00${rep("Zk3pQ9wL", 3)}`, `ID=00${rep("Zk3pQ9wLx7", 4)}`, "okta sign-in page"]
  }
});
var ethereumPrivateKey = vendor({
  id: "ethereum_private_key",
  label: "Private key in hex (Ethereum and other wallets)",
  rationale: "A wallet private key moves everything the wallet holds; it cannot be revoked, only emptied first.",
  token: /(?<![A-Za-z0-9])(?:0x)?[a-fA-F0-9]{64}(?![A-Za-z0-9])/g,
  names: /priv(?:ate)?[ _-]?key|wallet[ _-]?(?:key|secret)|signer[ _-]?key|deployer[ _-]?key|mnemonic|metamask/i,
  check: (value2) => !/^(?:0x)?(.)\1+$/.test(value2),
  fixtures: {
    positives: [
      `PRIVATE_KEY=0x${rep("4c0883a69102937d", 4)}`,
      `my metamask private key is ${rep("a1b2c3d4e5f60718", 4)}`,
      `deployer private key:
${rep("4c0883a69102937d", 4)}`,
      // the line above
      `${rep("a1b2c3d4e5f60718", 4)}
(the wallet key for staging)`,
      // the line below
      `signer:
  private_key: |
    ${rep("4c0883a69102937d", 4)}`
      // a YAML block under its name
    ],
    negatives: [
      `tx 0x${rep("4c0883a69102937d", 4)}`,
      `sha256: ${rep("a1b2c3d4e5f60718", 4)}`,
      `PRIVATE_KEY=0x${"0".repeat(64)}`,
      `image sha256:${rep("a1b2c3d4e5f60718", 4)}
# settings
DEPLOYER_PRIVATE_KEY=0x...`,
      // a name two lines below
      `PRIVATE_KEY=0x...
# build
sha256:${rep("a1b2c3d4e5f60718", 4)}`,
      // and two lines above
      `CHECKSUM_SHA256=${rep("a1b2c3d4e5f60718", 4)}
WALLET_PRIVATE_KEY=0x...`,
      // a name that has a value of its own
      `WALLET_PRIVATE_KEY: 0x...
  checksum: ${rep("a1b2c3d4e5f60718", 4)}`
    ]
  }
});
var vendorNamed = [
  azureAdClientSecret,
  elevenlabsKey,
  stripeTestKey,
  cohereKey,
  azureDevopsPat,
  oktaToken,
  ethereumPrivateKey
];

// packages/engine/src/detectors/italy.ts
var CODICE_FISCALE = /\b[A-Za-z]{6}[0-9LMNP-Vlmnp-v]{2}[ABCDEHLMPRSTabcdehlmprst][0-9LMNP-Vlmnp-v]{2}[A-Za-z][0-9LMNP-Vlmnp-v]{3}[A-Za-z]\b/g;
var OMOCODIA = "LMNPQRSTUV";
var ODD = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];
function value(ch) {
  const code = ch.charCodeAt(0);
  return code <= 57 ? code - 48 : code - 65;
}
function digit(ch) {
  return ch <= "9" ? Number(ch) : OMOCODIA.indexOf(ch);
}
function codiceFiscaleValid(cf) {
  const s = cf.toUpperCase();
  const day = digit(s[9]) * 10 + digit(s[10]);
  if (!(day >= 1 && day <= 31 || day >= 41 && day <= 71)) return false;
  let sum = 0;
  for (let i = 0; i < 15; i++) sum += i % 2 === 0 ? ODD[value(s[i])] : value(s[i]);
  return s[15] === String.fromCharCode(65 + sum % 26);
}
var italyCodiceFiscale = {
  id: "italy_codice_fiscale",
  label: "Italian codice fiscale",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A valid Italian codice fiscale encodes a name, date and place of birth; it is personal data.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(CODICE_FISCALE)) {
      const cf = m[0];
      if (cf !== cf.toUpperCase() && cf !== cf.toLowerCase()) continue;
      if (!codiceFiscaleValid(cf)) continue;
      out.push({ start: m.index, end: m.index + cf.length, match: cf });
    }
    return out;
  },
  fixtures: {
    positives: [
      "RSSMRA80A01H501U",
      "codice fiscale: BNCLRA92M45F205O",
      // a woman: day 05 + 40
      "cf vrdgpp85t10l219g",
      // lower case
      "BNCLRA92M45F2LSY",
      // omocodia: the place digits 1 and 6 written as letters
      "RSSMRA80A0MHRLMK"
      // omocodia reaching the day
    ],
    negatives: [
      "RSSMRA80A01H501A",
      // wrong check letter
      "RSSMRA80A35H501U",
      // day 35 does not exist
      "RSSMRA80Z01H501U",
      // Z is not a month
      "RssMra80A01H501U",
      // mixed case
      "ABCDEFGHIJKLMNOP"
      // no digits where the date goes
    ]
  }
};
var LABELLED = /(?:\bP\.?[ \t]?I\.?V\.?A\.?|\bpartita[ \t]+I\.?V\.?A\.?|\bVAT(?:[ \t]+(?:no|nr|number|id|code|reg(?:istration)?(?:[ \t]+(?:no|number))?)\b\.?)?)(?:[ \t]*(?:\/|e|and)[ \t]*C\.?F\.?)?[ \t]*(?:n[.°º]?|nr\.?)?[ \t]*:?[ \t]*(?:IT[ \t]?)?(\d{11})(?!\d)/gi;
var VIES = /\bIT(\d{11})(?!\d)/g;
function partitaIvaValid(piva) {
  const office = Number(piva.slice(7, 10));
  if (!(office >= 1 && office <= 100 || office === 120 || office === 121 || office === 888 || office === 999)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    let d = Number(piva[i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - sum % 10) % 10 === Number(piva[10]);
}
var italyPartitaIva = {
  id: "italy_partita_iva",
  label: "Italian partita IVA",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A valid Italian VAT number; for a sole trader it identifies the person.",
  scan(text) {
    const out = [];
    const seen = /* @__PURE__ */ new Set();
    for (const re of [LABELLED, VIES]) {
      for (const m of text.matchAll(re)) {
        const piva = m[1];
        const start = m.index + m[0].length - piva.length;
        if (seen.has(start) || !partitaIvaValid(piva)) continue;
        seen.add(start);
        out.push({ start, end: start + piva.length, match: piva });
      }
    }
    return out.sort((a, b) => a.start - b.start);
  },
  fixtures: {
    positives: [
      "P.IVA 04825710058",
      "Partita IVA: 13956200094",
      "P. IVA n. 07154290121",
      "VAT number: IT 73501870882",
      "IT04825710058",
      // the VIES form
      "C.F. e P.IVA 13956200094",
      // the label after the codice fiscale's
      "P.IVA/C.F. 07154290121",
      "P.IVA IT04825710058"
      // the label and the VIES form: one finding
    ],
    negatives: [
      "04825710058",
      // no label
      "P.IVA 04825710059",
      // wrong check digit
      "ordine 13956200094 del 3 marzo",
      // a number without its label
      "P.IVA 04825711106"
      // the check digit holds, but there is no office 110
    ]
  }
};
var ID_CARD = /(?<![\w-])(?:[A-Z]{2}\d{5}[A-Z]{2}|[A-Z]{2}\d{7})(?![\w-])/g;
var ID_CARD_NAMES = /carta\s+d['’]?\s*identit|carta\s+di\s+identit|\bC\.?I\.?E\.?\b|documento\s+d['’]?\s*identit|identity\s+card|\bID\s+card\b|n(?:umero|r?\.)\s*(?:del\s+)?documento/i;
var italyIdCard = {
  id: "italy_id_card",
  label: "Italian identity card number (carta d'identit\xE0)",
  severity: "warning",
  defaultEnabled: false,
  rationale: "An identity card number identifies one person and is asked for to open accounts; it is personal data.",
  scan(text) {
    const out = [];
    if (!ID_CARD_NAMES.test(text)) return out;
    for (const m of text.matchAll(ID_CARD)) {
      const start = m.index;
      const end = start + m[0].length;
      if (!namedNear(text, start, end, ID_CARD_NAMES)) continue;
      out.push({ start, end, match: m[0] });
    }
    return out;
  },
  fixtures: {
    positives: ["Carta d'identit\xE0 n. CA12345AB", "CIE: CA00000AA", "numero documento AY1234567", "carta d\u2019identit\xE0 elettronica CB98765XZ"],
    negatives: ["CA12345AB", "order CA12345AB shipped", "carta d'identit\xE0: ca12345ab", "CIE: CA1234AB"]
  }
};
var WITH_CODE = /(?<![\w+])(?:\+|00)39[ .-]?(?:3\d{2}[ .-]?\d{3}[ .-]?\d{3,4}|0\d{1,3}[ .-]?\d{3,4}[ .-]?\d{3,4})(?![\w-])/g;
var MOBILE = /(?<![\w+.-])3\d{2}[ .-]?\d{3}[ .-]?\d{3,4}(?![\w-])/g;
var PHONE_NAMES = /\btel\b|\btel\.|telefono|cellulare|\bcell\b|\bcell\.|phone|mobile|whats ?app|chiamami|chiamare|numero|contatto|recapito|\bsms\b/i;
var italyPhone = {
  id: "italy_phone",
  label: "Italian phone number",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A personal phone number reaches one person directly; it is personal data.",
  scan(text) {
    const out = [];
    const taken = /* @__PURE__ */ new Set();
    for (const m of text.matchAll(WITH_CODE)) {
      taken.add(m.index + m[0].length);
      out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
    }
    if (PHONE_NAMES.test(text)) {
      for (const m of text.matchAll(MOBILE)) {
        const start = m.index;
        const end = start + m[0].length;
        if (taken.has(end)) continue;
        if (!namedNear(text, start, end, PHONE_NAMES)) continue;
        out.push({ start, end, match: m[0] });
      }
    }
    return out.sort((a, b) => a.start - b.start);
  },
  fixtures: {
    positives: ["+39 333 123 4567", "+393331234567", "0039 06 1234 5678", "cell. 333 1234567", "chiamami al 347-123-4567"],
    negatives: ["333 1234567", "ordine 3331234567", "+39 333", "tel. 0612345678"]
  }
};

// packages/engine/src/detectors/europe.ts
var DNI = /(?<![\w.-])(?:([XYZxyz])[ -]?)?(\d{7,8})[ -]?([A-HJ-NP-TV-Za-hj-np-tv-z])(?![\w+-])/g;
var DNI_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";
function spainIdValid(prefix, digits, letter) {
  const nie = prefix !== "";
  if (digits.length !== (nie ? 7 : 8)) return false;
  const n = Number((nie ? String("XYZ".indexOf(prefix.toUpperCase())) : "") + digits);
  return DNI_LETTERS[n % 23] === letter.toUpperCase();
}
var spainDni = {
  id: "spain_dni",
  label: "Spanish DNI or NIE",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A valid Spanish DNI or NIE identifies one person; it is personal data.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(DNI)) {
      if (!spainIdValid(m[1] ?? "", m[2], m[3])) continue;
      out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
    }
    return out;
  },
  fixtures: {
    positives: ["12345678Z", "DNI: 00000000-T", "NIE X1234567L", "nie y0000000z"],
    negatives: ["12345678A", "X12345678Z", "1234567Z", "order 12345678Z-2", "Decimal('1.38435736E+12')", "38435736E+12"]
  }
};
var NIR = /(?<![\w-])([1-478])[ .]?(\d{2})[ .]?(0[1-9]|1[0-2]|[2-9]\d)[ .]?(\d{2}|2[ABab])[ .]?(\d{3})[ .]?(\d{3})[ .]?(\d{2})(?![\w-])/g;
function nirValid(parts) {
  const dept = parts[3].toUpperCase().replace("2A", "19").replace("2B", "18");
  const number = Number(parts[0] + parts[1] + parts[2] + dept + parts[4] + parts[5]);
  return 97 - number % 97 === Number(parts[6]);
}
var franceNir = {
  id: "france_nir",
  label: "French social security number (NIR)",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A valid French NIR encodes sex, year and place of birth; it is personal data.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(NIR)) {
      if (!nirValid(m.slice(1))) continue;
      out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
    }
    return out;
  },
  fixtures: {
    positives: ["1 85 05 78 006 084 91", "185057800608491", "NIR : 2 69 05 2A 123 456 88"],
    negatives: ["1 85 05 78 006 084 36", "1 85 13 78 006 084 91", "9 85 05 78 006 084 91"]
  }
};
var STEUER_ID = /(?<![\w-])([1-9]\d)[ ]?(\d{3})[ ]?(\d{3})[ ]?(\d{3})(?![\w-])/g;
var STEUER_NAMES = /steuer|\bidnr\b|identifikationsnummer|\btax[ _-]?id\b|\btin\b|steuernummer/i;
function steuerIdValid(digits) {
  const body2 = digits.slice(0, 10);
  const counts = /* @__PURE__ */ new Map();
  for (const d of body2) counts.set(d, (counts.get(d) ?? 0) + 1);
  const repeated = [...counts.values()].filter((c) => c > 1);
  if (repeated.length !== 1 || repeated[0] > 3) return false;
  if (/(\d)\1\1/.test(body2)) return false;
  let product = 10;
  for (const d of body2) {
    const sum = (Number(d) + product) % 10 || 10;
    product = sum * 2 % 11;
  }
  return (11 - product) % 10 === Number(digits[10]);
}
var germanySteuerId = {
  id: "germany_steuer_id",
  label: "German tax ID (Steuer-ID)",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A German Steuer-ID is assigned to one person for life; it is personal data.",
  scan(text) {
    const out = [];
    if (!STEUER_NAMES.test(text)) return out;
    for (const m of text.matchAll(STEUER_ID)) {
      const start = m.index;
      const end = start + m[0].length;
      if (!steuerIdValid(m.slice(1).join(""))) continue;
      if (!namedNear(text, start, end, STEUER_NAMES)) continue;
      out.push({ start, end, match: m[0] });
    }
    return out;
  },
  fixtures: {
    positives: ["Steuer-ID: 65929970489", "IdNr 65 929 970 489", "my German tax ID is 65929970489"],
    negatives: ["65929970489", "Steuer-ID: 65929970488", "Steuer-ID: 11111111111", "Steuer-ID: 65999970489", "Steuer-ID: 65999704822"]
  }
};
var europe = [spainDni, franceNir, germanySteuerId];

// packages/engine/src/detectors/europe-ids.ts
function idDetector(s) {
  return {
    id: s.id,
    label: s.label,
    severity: "warning",
    defaultEnabled: false,
    rationale: s.rationale,
    scan(text) {
      const out = [];
      const named = s.names.test(text);
      if (!named && !s.anywhere) return out;
      for (const m of text.matchAll(s.re)) {
        const start = m.index;
        const end = start + m[0].length;
        if (!s.valid(m)) continue;
        if (!s.anywhere?.(m) && !(named && namedNear(text, start, end, s.names))) continue;
        out.push({ start, end, match: m[0] });
      }
      return out;
    },
    fixtures: s.fixtures
  };
}
var digitsOf = (s) => [...s].map(Number);
var weighted = (digits, weights) => weights.reduce((sum, w, i) => sum + w * digits[i], 0);
function dateExists(year, month, day) {
  if (month < 1 || month > 12 || day < 1) return false;
  const days = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= days[month - 1];
}
function austriaSvnrValid(n) {
  if (!/^[1-9]\d{9}$/.test(n)) return false;
  const d = digitsOf(n);
  if (weighted(d, [3, 7, 9, 0, 5, 8, 4, 2, 1, 6]) % 11 !== d[3]) return false;
  const day = Number(n.slice(4, 6));
  const month = Number(n.slice(6, 8));
  return day >= 1 && day <= 31 && month >= 1 && month <= 12;
}
var austriaSvnr = idDetector({
  id: "austria_svnr",
  label: "Austrian social insurance number (SVNR)",
  rationale: "An Austrian SVNR carries the date of birth and identifies one person; it is personal data.",
  re: /(?<![\w.-])(\d{4}) ?(\d{2})[ .]?(\d{2})[ .]?(\d{2})(?![\w-]|\.\d)/g,
  valid: (m) => austriaSvnrValid(m.slice(1).join("")),
  names: /sozialversicherung|\bsv-?nr\b|\bsvnr\b|\bsv-?nummer\b|versicherungsnummer|\be-?card\b|social (?:security|insurance) (?:number|no)/i,
  fixtures: {
    positives: ["SVNR: 1237 010180", "Sozialversicherungsnummer 1237010180", "e-card 1237 01 01 80"],
    negatives: ["1237 010180", "SVNR: 1238 010180", "SVNR: 0237 010180", "SVNR: 1237 013280"]
  }
});
function netherlandsBsnValid(n) {
  if (!/^\d{9}$/.test(n) || /^0+$/.test(n)) return false;
  const d = digitsOf(n);
  return (weighted(d, [9, 8, 7, 6, 5, 4, 3, 2]) - d[8]) % 11 === 0;
}
var netherlandsBsn = idDetector({
  id: "netherlands_bsn",
  label: "Dutch citizen service number (BSN)",
  rationale: "A Dutch BSN identifies one person for life; it is personal data, and its use is restricted by law.",
  re: /(?<![\w.-])(?:(\d{4})\.(\d{2})\.(\d{3})|(\d{3}) (\d{3}) (\d{3})|(\d{9}))(?![\w-]|\.\d)/g,
  valid: (m) => netherlandsBsnValid(m.slice(1).filter(Boolean).join("")),
  names: /\bbsn\b|burgerservicenummer|sofi-?nummer|citizen service number/i,
  fixtures: {
    positives: ["BSN: 123456782", "burgerservicenummer 1112.22.333", "BSN 111 222 333"],
    negatives: ["123456782", "BSN: 123456781", "BSN: 000000000", "BSN: 1234567820"]
  }
});
function belgiumRrnValid(n) {
  if (!/^\d{11}$/.test(n)) return false;
  const month = Number(n.slice(2, 4)) % 20;
  const day = Number(n.slice(4, 6));
  if (Number(n.slice(2, 4)) > 52 || month > 12 || day > 31) return false;
  const check = Number(n.slice(9));
  const body2 = Number(n.slice(0, 9));
  return 97 - body2 % 97 === check || 97 - (2e9 + body2) % 97 === check;
}
var belgiumRrn = idDetector({
  id: "belgium_rrn",
  label: "Belgian national register number",
  rationale: "A Belgian national register number carries the date of birth and identifies one person; it is personal data.",
  re: /(?<![\w.-])(\d{2})(\.?)(\d{2})\.?(\d{2})([- ]?)(\d{3})\.?(\d{2})(?![\w-]|\.\d)/g,
  valid: (m) => belgiumRrnValid(m[1] + m[3] + m[4] + m[6] + m[7]),
  names: /rijksregister|registre national|\bniss\b|\binsz\b|\brrn\b|national(?:e)? (?:register )?(?:number|nummer)|num[ée]ro national|identificatienummer/i,
  // 85.07.30-033.28: the way the card prints it
  anywhere: (m) => m[2] === "." && m[5] === "-" && /^\d{2}\.\d{2}\.\d{2}-\d{3}\.\d{2}$/.test(m[0]),
  fixtures: {
    positives: ["85.07.30-033.28", "Rijksregisternummer: 85073003328", "NISS 17.07.30-033.84"],
    negatives: ["85073003328", "85.07.30-033.29", "INSZ: 85.13.30-033.28"]
  }
});
function peselValid(n) {
  if (!/^\d{11}$/.test(n)) return false;
  const d = digitsOf(n);
  if ((10 - weighted(d, [1, 3, 7, 9, 1, 3, 7, 9, 1, 3]) % 10) % 10 !== d[10]) return false;
  const mm = Number(n.slice(2, 4));
  const century = [1900, 2e3, 2100, 2200, 1800][Math.floor(mm / 20)];
  return century !== void 0 && dateExists(century + Number(n.slice(0, 2)), mm % 20, Number(n.slice(4, 6)));
}
var polandPesel = idDetector({
  id: "poland_pesel",
  label: "Polish PESEL number",
  rationale: "A PESEL carries the date of birth and sex and identifies one person; it is personal data.",
  re: /(?<![\w.-])(\d{11})(?![\w-]|\.\d)/g,
  valid: (m) => peselValid(m[1]),
  names: /\bpesel\b/i,
  fixtures: {
    positives: ["PESEL: 44051401359", "nr PESEL 02070803628"],
    negatives: ["44051401359", "PESEL: 44051401358", "PESEL: 44053401351"]
  }
});
function swedenPersonnummerValid(date, rest) {
  const ten = date.slice(-6) + rest;
  if (!/^\d{10}$/.test(ten) || !luhn(ten)) return false;
  const month = Number(ten.slice(2, 4));
  let day = Number(ten.slice(4, 6));
  if (day > 60) day -= 60;
  const year = date.length === 8 ? Number(date.slice(0, 4)) : 2e3 + Number(date.slice(0, 2));
  return dateExists(year, month, day) || month === 2 && day === 29;
}
var swedenPersonnummer = idDetector({
  id: "sweden_personnummer",
  label: "Swedish personal identity number",
  rationale: "A Swedish personnummer carries the date of birth and sex and identifies one person; it is personal data.",
  re: /(?<![\w.+-])((?:19|20)?\d{6})([-+]?)(\d{4})(?![\w-]|\.\d)/g,
  valid: (m) => swedenPersonnummerValid(m[1], m[3]),
  names: /personnummer|personnr|samordningsnummer|personal identity number/i,
  fixtures: {
    positives: ["Personnummer: 811228-9874", "personnummer 19811228-9874", "samordningsnummer 701063-2391"],
    negatives: ["811228-9874", "personnummer 811228-9875", "personnummer 811328-9874"]
  }
});
var HETU_CHECK = "0123456789ABCDEFHJKLMNPRSTUVWXY";
var HETU_CENTURY = { "+": 1800, "-": 1900, Y: 1900, X: 1900, W: 1900, V: 1900, U: 1900, A: 2e3, B: 2e3, C: 2e3, D: 2e3, E: 2e3, F: 2e3 };
function hetuValid(hetu) {
  const m = /^(\d{2})(\d{2})(\d{2})([-+A-FU-Y])(\d{3})([0-9A-FHJ-NPR-Y])$/.exec(hetu);
  if (!m) return false;
  if (!dateExists(HETU_CENTURY[m[4]] + Number(m[3]), Number(m[2]), Number(m[1]))) return false;
  if (Number(m[5]) < 2) return false;
  return HETU_CHECK[Number(m[1] + m[2] + m[3] + m[5]) % 31] === m[6];
}
var finlandHetu = idDetector({
  id: "finland_hetu",
  label: "Finnish personal identity code (HETU)",
  rationale: "A Finnish HETU carries the date of birth and sex and identifies one person; it is personal data.",
  re: /(?<![\w.+-])(\d{6}[-+A-FU-Y]\d{3}[0-9A-FHJ-NPR-Y])(?![\w-])/g,
  valid: (m) => hetuValid(m[1]),
  names: /henkil[öo]tunnus|\bhetu\b|personbeteckning|personal identity code/i,
  anywhere: () => true,
  fixtures: {
    positives: ["131052-308T", "HETU: 010100A123D", "henkil\xF6tunnus 311299-999E"],
    negatives: ["131052-308U", "311352-308T", "131052-001T", "131052-308t"]
  }
});
function norwayFnrValid(n) {
  if (!/^\d{11}$/.test(n)) return false;
  const d = digitsOf(n);
  const k1 = (11 - weighted(d, [3, 7, 6, 1, 8, 9, 4, 5, 2]) % 11) % 11;
  const k2 = (11 - weighted([...d.slice(0, 9), k1], [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) % 11) % 11;
  if (k1 !== d[9] || k2 !== d[10]) return false;
  let day = Number(n.slice(0, 2));
  let month = Number(n.slice(2, 4));
  if (day > 40) day -= 40;
  if (month > 40) month -= 40;
  return day >= 1 && day <= 31 && month >= 1 && month <= 12;
}
var norwayFnr = idDetector({
  id: "norway_fnr",
  label: "Norwegian national identity number (f\xF8dselsnummer)",
  rationale: "A Norwegian f\xF8dselsnummer carries the date of birth and sex and identifies one person; it is personal data.",
  re: /(?<![\w.-])(\d{6}) ?(\d{5})(?![\w-]|\.\d)/g,
  valid: (m) => norwayFnrValid(m[1] + m[2]),
  names: /f[øo]dselsnummer|f\.?nr\b|\bd-nummer|personnummer|national identity number/i,
  fixtures: {
    positives: ["F\xF8dselsnummer: 15108695088", "fnr 151086 95088", "D-nummer 55108695071"],
    negatives: ["15108695088", "f\xF8dselsnummer 15108695089", "f\xF8dselsnummer 15138695088"]
  }
});
var PPS_LETTERS = "WABCDEFGHIJKLMNOPQRSTUV";
function ppsnValid(digits, check, second) {
  const s = second.toUpperCase();
  const extra = "ABH".includes(s) && s !== "" ? 9 * PPS_LETTERS.indexOf(s) : 0;
  return PPS_LETTERS[(weighted(digitsOf(digits), [8, 7, 6, 5, 4, 3, 2]) + extra) % 23] === check.toUpperCase();
}
var irelandPpsn = idDetector({
  id: "ireland_ppsn",
  label: "Irish PPS number",
  rationale: "An Irish PPS number identifies one person for tax, welfare and health; it is personal data.",
  re: /(?<![\w.-])(\d{7})([A-Wa-w])([ABHWTXabhwtx]?)(?![\w-])/g,
  valid: (m) => ppsnValid(m[1], m[2], m[3]),
  names: /\bppsn?\b|\bpps (?:no|number)|personal public service/i,
  fixtures: {
    positives: ["PPSN: 1234567T", "PPS number 1234567TW", "PPS no. 1234567FA"],
    negatives: ["1234567T", "PPSN: 1234567U", "PPSN: 1234567TA"]
  }
});
function nhsValid(n) {
  if (!/^\d{10}$/.test(n)) return false;
  const d = digitsOf(n);
  return (weighted(d, [10, 9, 8, 7, 6, 5, 4, 3, 2]) + d[9]) % 11 === 0;
}
var ukNhs = idDetector({
  id: "uk_nhs",
  label: "NHS number",
  rationale: "An NHS number identifies one patient; it is personal data about health.",
  re: /(?<![\w.-])(\d{3})([ -]?)(\d{3})\2(\d{4})(?![\w-]|\.\d)/g,
  valid: (m) => nhsValid(m[1] + m[3] + m[4]),
  names: /\bnhs\b|health (?:and care )?number|\bchi (?:number|no)/i,
  fixtures: {
    positives: ["NHS number: 943 476 5919", "NHS no. 9434765919", "NHS 943-476-5919"],
    negatives: ["943 476 5919", "NHS number: 943 476 5918", "NHS 943 476-5919"]
  }
});
var DOC = /^[CFGHJKLMNPRTVWXYZ][CFGHJKLMNPRTVWXYZ0-9]{8}$/;
var docValue = (c) => c <= "9" ? Number(c) : c.charCodeAt(0) - 55;
function germanDocumentValid(number, check) {
  if (!DOC.test(number) || !/\d/.test(number.slice(1))) return false;
  if (check === "") return true;
  const sum = [...number].reduce((s, c, i) => s + docValue(c) * [7, 3, 1][i % 3], 0);
  return sum % 10 === Number(check);
}
var germanyIdCard = idDetector({
  id: "germany_id_card",
  label: "German identity card or passport number",
  rationale: "The number of a German identity card or passport belongs to one person; it is personal data.",
  re: /(?<![\w.-])([CFGHJKLMNPRTVWXYZ][CFGHJKLMNPRTVWXYZ0-9]{8})(\d?)(?![\w-])/g,
  valid: (m) => germanDocumentValid(m[1], m[2]),
  names: /personalausweis|ausweis-?(?:nr|nummer)|ausweis(?:es)?\b|reisepass|pass-?(?:nr|nummer)|dokumentennummer|document number|passport|identity card|id card/i,
  fixtures: {
    positives: ["Personalausweis: T22000129", "Ausweisnummer L01X00T47", "Reisepass C01X00T478", "passport no. T220001293"],
    negatives: ["T22000129", "Personalausweis: T220001294", "Ausweisnummer TABCDEFGH", "Personalausweis: A22000129"]
  }
});
function portugalNifValid(n) {
  if (!/^[1-9]\d{8}$/.test(n)) return false;
  const d = digitsOf(n);
  return (11 - weighted(d, [9, 8, 7, 6, 5, 4, 3, 2]) % 11) % 11 % 10 === d[8];
}
var portugalNif = idDetector({
  id: "portugal_nif",
  label: "Portuguese tax number (NIF)",
  rationale: "A Portuguese NIF identifies one taxpayer, most often a person; it is personal data.",
  re: /(?<![\w.-])(?:PT ?)?(\d{3}) ?(\d{3}) ?(\d{3})(?![\w-]|\.\d)/g,
  valid: (m) => portugalNifValid(m[1] + m[2] + m[3]),
  names: /\bnif\b|contribuinte|n[úu]mero (?:de identifica[çc][ãa]o )?fiscal|\bnipc\b/i,
  fixtures: {
    positives: ["NIF: 123456789", "contribuinte n.\xBA 123 456 789", "NIF PT123456789"],
    negatives: ["123456789", "NIF: 123456788", "NIF: 012345678"]
  }
});
var europeIds = [
  austriaSvnr,
  netherlandsBsn,
  belgiumRrn,
  polandPesel,
  swedenPersonnummer,
  finlandHetu,
  norwayFnr,
  irelandPpsn,
  ukNhs,
  germanyIdCard,
  portugalNif
];

// packages/engine/src/detectors/_bip39.ts
var WORDS = "abandon ability able about above absent absorb abstract absurd abuse access accident account accuse achieve acid acoustic acquire across act action actor actress actual adapt add addict address adjust admit adult advance advice aerobic affair afford afraid again age agent agree ahead aim air airport aisle alarm album alcohol alert alien all alley allow almost alone alpha already also alter always amateur amazing among amount amused analyst anchor ancient anger angle angry animal ankle announce annual another answer antenna antique anxiety any apart apology appear apple approve april arch arctic area arena argue arm armed armor army around arrange arrest arrive arrow art artefact artist artwork ask aspect assault asset assist assume asthma athlete atom attack attend attitude attract auction audit august aunt author auto autumn average avocado avoid awake aware away awesome awful awkward axis baby bachelor bacon badge bag balance balcony ball bamboo banana banner bar barely bargain barrel base basic basket battle beach bean beauty because become beef before begin behave behind believe below belt bench benefit best betray better between beyond bicycle bid bike bind biology bird birth bitter black blade blame blanket blast bleak bless blind blood blossom blouse blue blur blush board boat body boil bomb bone bonus book boost border boring borrow boss bottom bounce box boy bracket brain brand brass brave bread breeze brick bridge brief bright bring brisk broccoli broken bronze broom brother brown brush bubble buddy budget buffalo build bulb bulk bullet bundle bunker burden burger burst bus business busy butter buyer buzz cabbage cabin cable cactus cage cake call calm camera camp can canal cancel candy cannon canoe canvas canyon capable capital captain car carbon card cargo carpet carry cart case cash casino castle casual cat catalog catch category cattle caught cause caution cave ceiling celery cement census century cereal certain chair chalk champion change chaos chapter charge chase chat cheap check cheese chef cherry chest chicken chief child chimney choice choose chronic chuckle chunk churn cigar cinnamon circle citizen city civil claim clap clarify claw clay clean clerk clever click client cliff climb clinic clip clock clog close cloth cloud clown club clump cluster clutch coach coast coconut code coffee coil coin collect color column combine come comfort comic common company concert conduct confirm congress connect consider control convince cook cool copper copy coral core corn correct cost cotton couch country couple course cousin cover coyote crack cradle craft cram crane crash crater crawl crazy cream credit creek crew cricket crime crisp critic crop cross crouch crowd crucial cruel cruise crumble crunch crush cry crystal cube culture cup cupboard curious current curtain curve cushion custom cute cycle dad damage damp dance danger daring dash daughter dawn day deal debate debris decade december decide decline decorate decrease deer defense define defy degree delay deliver demand demise denial dentist deny depart depend deposit depth deputy derive describe desert design desk despair destroy detail detect develop device devote diagram dial diamond diary dice diesel diet differ digital dignity dilemma dinner dinosaur direct dirt disagree discover disease dish dismiss disorder display distance divert divide divorce dizzy doctor document dog doll dolphin domain donate donkey donor door dose double dove draft dragon drama drastic draw dream dress drift drill drink drip drive drop drum dry duck dumb dune during dust dutch duty dwarf dynamic eager eagle early earn earth easily east easy echo ecology economy edge edit educate effort egg eight either elbow elder electric elegant element elephant elevator elite else embark embody embrace emerge emotion employ empower empty enable enact end endless endorse enemy energy enforce engage engine enhance enjoy enlist enough enrich enroll ensure enter entire entry envelope episode equal equip era erase erode erosion error erupt escape essay essence estate eternal ethics evidence evil evoke evolve exact example excess exchange excite exclude excuse execute exercise exhaust exhibit exile exist exit exotic expand expect expire explain expose express extend extra eye eyebrow fabric face faculty fade faint faith fall false fame family famous fan fancy fantasy farm fashion fat fatal father fatigue fault favorite feature february federal fee feed feel female fence festival fetch fever few fiber fiction field figure file film filter final find fine finger finish fire firm first fiscal fish fit fitness fix flag flame flash flat flavor flee flight flip float flock floor flower fluid flush fly foam focus fog foil fold follow food foot force forest forget fork fortune forum forward fossil foster found fox fragile frame frequent fresh friend fringe frog front frost frown frozen fruit fuel fun funny furnace fury future gadget gain galaxy gallery game gap garage garbage garden garlic garment gas gasp gate gather gauge gaze general genius genre gentle genuine gesture ghost giant gift giggle ginger giraffe girl give glad glance glare glass glide glimpse globe gloom glory glove glow glue goat goddess gold good goose gorilla gospel gossip govern gown grab grace grain grant grape grass gravity great green grid grief grit grocery group grow grunt guard guess guide guilt guitar gun gym habit hair half hammer hamster hand happy harbor hard harsh harvest hat have hawk hazard head health heart heavy hedgehog height hello helmet help hen hero hidden high hill hint hip hire history hobby hockey hold hole holiday hollow home honey hood hope horn horror horse hospital host hotel hour hover hub huge human humble humor hundred hungry hunt hurdle hurry hurt husband hybrid ice icon idea identify idle ignore ill illegal illness image imitate immense immune impact impose improve impulse inch include income increase index indicate indoor industry infant inflict inform inhale inherit initial inject injury inmate inner innocent input inquiry insane insect inside inspire install intact interest into invest invite involve iron island isolate issue item ivory jacket jaguar jar jazz jealous jeans jelly jewel job join joke journey joy judge juice jump jungle junior junk just kangaroo keen keep ketchup key kick kid kidney kind kingdom kiss kit kitchen kite kitten kiwi knee knife knock know lab label labor ladder lady lake lamp language laptop large later latin laugh laundry lava law lawn lawsuit layer lazy leader leaf learn leave lecture left leg legal legend leisure lemon lend length lens leopard lesson letter level liar liberty library license life lift light like limb limit link lion liquid list little live lizard load loan lobster local lock logic lonely long loop lottery loud lounge love loyal lucky luggage lumber lunar lunch luxury lyrics machine mad magic magnet maid mail main major make mammal man manage mandate mango mansion manual maple marble march margin marine market marriage mask mass master match material math matrix matter maximum maze meadow mean measure meat mechanic medal media melody melt member memory mention menu mercy merge merit merry mesh message metal method middle midnight milk million mimic mind minimum minor minute miracle mirror misery miss mistake mix mixed mixture mobile model modify mom moment monitor monkey monster month moon moral more morning mosquito mother motion motor mountain mouse move movie much muffin mule multiply muscle museum mushroom music must mutual myself mystery myth naive name napkin narrow nasty nation nature near neck need negative neglect neither nephew nerve nest net network neutral never news next nice night noble noise nominee noodle normal north nose notable note nothing notice novel now nuclear number nurse nut oak obey object oblige obscure observe obtain obvious occur ocean october odor off offer office often oil okay old olive olympic omit once one onion online only open opera opinion oppose option orange orbit orchard order ordinary organ orient original orphan ostrich other outdoor outer output outside oval oven over own owner oxygen oyster ozone pact paddle page pair palace palm panda panel panic panther paper parade parent park parrot party pass patch path patient patrol pattern pause pave payment peace peanut pear peasant pelican pen penalty pencil people pepper perfect permit person pet phone photo phrase physical piano picnic picture piece pig pigeon pill pilot pink pioneer pipe pistol pitch pizza place planet plastic plate play please pledge pluck plug plunge poem poet point polar pole police pond pony pool popular portion position possible post potato pottery poverty powder power practice praise predict prefer prepare present pretty prevent price pride primary print priority prison private prize problem process produce profit program project promote proof property prosper protect proud provide public pudding pull pulp pulse pumpkin punch pupil puppy purchase purity purpose purse push put puzzle pyramid quality quantum quarter question quick quit quiz quote rabbit raccoon race rack radar radio rail rain raise rally ramp ranch random range rapid rare rate rather raven raw razor ready real reason rebel rebuild recall receive recipe record recycle reduce reflect reform refuse region regret regular reject relax release relief rely remain remember remind remove render renew rent reopen repair repeat replace report require rescue resemble resist resource response result retire retreat return reunion reveal review reward rhythm rib ribbon rice rich ride ridge rifle right rigid ring riot ripple risk ritual rival river road roast robot robust rocket romance roof rookie room rose rotate rough round route royal rubber rude rug rule run runway rural sad saddle sadness safe sail salad salmon salon salt salute same sample sand satisfy satoshi sauce sausage save say scale scan scare scatter scene scheme school science scissors scorpion scout scrap screen script scrub sea search season seat second secret section security seed seek segment select sell seminar senior sense sentence series service session settle setup seven shadow shaft shallow share shed shell sheriff shield shift shine ship shiver shock shoe shoot shop short shoulder shove shrimp shrug shuffle shy sibling sick side siege sight sign silent silk silly silver similar simple since sing siren sister situate six size skate sketch ski skill skin skirt skull slab slam sleep slender slice slide slight slim slogan slot slow slush small smart smile smoke smooth snack snake snap sniff snow soap soccer social sock soda soft solar soldier solid solution solve someone song soon sorry sort soul sound soup source south space spare spatial spawn speak special speed spell spend sphere spice spider spike spin spirit split spoil sponsor spoon sport spot spray spread spring spy square squeeze squirrel stable stadium staff stage stairs stamp stand start state stay steak steel stem step stereo stick still sting stock stomach stone stool story stove strategy street strike strong struggle student stuff stumble style subject submit subway success such sudden suffer sugar suggest suit summer sun sunny sunset super supply supreme sure surface surge surprise surround survey suspect sustain swallow swamp swap swarm swear sweet swift swim swing switch sword symbol symptom syrup system table tackle tag tail talent talk tank tape target task taste tattoo taxi teach team tell ten tenant tennis tent term test text thank that theme then theory there they thing this thought three thrive throw thumb thunder ticket tide tiger tilt timber time tiny tip tired tissue title toast tobacco today toddler toe together toilet token tomato tomorrow tone tongue tonight tool tooth top topic topple torch tornado tortoise toss total tourist toward tower town toy track trade traffic tragic train transfer trap trash travel tray treat tree trend trial tribe trick trigger trim trip trophy trouble truck true truly trumpet trust truth try tube tuition tumble tuna tunnel turkey turn turtle twelve twenty twice twin twist two type typical ugly umbrella unable unaware uncle uncover under undo unfair unfold unhappy uniform unique unit universe unknown unlock until unusual unveil update upgrade uphold upon upper upset urban urge usage use used useful useless usual utility vacant vacuum vague valid valley valve van vanish vapor various vast vault vehicle velvet vendor venture venue verb verify version very vessel veteran viable vibrant vicious victory video view village vintage violin virtual virus visa visit visual vital vivid vocal voice void volcano volume vote voyage wage wagon wait walk wall walnut want warfare warm warrior wash wasp waste water wave way wealth weapon wear weasel weather web wedding weekend weird welcome west wet whale what wheat wheel when where whip whisper wide width wife wild will win window wine wing wink winner winter wire wisdom wise wish witness wolf woman wonder wood wool word work world worry worth wrap wreck wrestle wrist write wrong yard year yellow you young youth zebra zero zone zoo";
var BIP39 = new Map(WORDS.split(" ").map((w, i) => [w, i]));

// packages/engine/src/detectors/_sha256.ts
var K = new Uint32Array([
  1116352408,
  1899447441,
  3049323471,
  3921009573,
  961987163,
  1508970993,
  2453635748,
  2870763221,
  3624381080,
  310598401,
  607225278,
  1426881987,
  1925078388,
  2162078206,
  2614888103,
  3248222580,
  3835390401,
  4022224774,
  264347078,
  604807628,
  770255983,
  1249150122,
  1555081692,
  1996064986,
  2554220882,
  2821834349,
  2952996808,
  3210313671,
  3336571891,
  3584528711,
  113926993,
  338241895,
  666307205,
  773529912,
  1294757372,
  1396182291,
  1695183700,
  1986661051,
  2177026350,
  2456956037,
  2730485921,
  2820302411,
  3259730800,
  3345764771,
  3516065817,
  3600352804,
  4094571909,
  275423344,
  430227734,
  506948616,
  659060556,
  883997877,
  958139571,
  1322822218,
  1537002063,
  1747873779,
  1955562222,
  2024104815,
  2227730452,
  2361852424,
  2428436474,
  2756734187,
  3204031479,
  3329325298
]);
var rotr = (x, n) => x >>> n | x << 32 - n;
function sha256(bytes) {
  const blocks = Math.ceil((bytes.length + 9) / 64);
  const data = new Uint8Array(blocks * 64);
  data.set(bytes);
  data[bytes.length] = 128;
  const view = new DataView(data.buffer);
  view.setUint32(data.length - 8, Math.floor(bytes.length / 536870912));
  view.setUint32(data.length - 4, bytes.length * 8 >>> 0);
  const h = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]);
  const w = new Uint32Array(64);
  for (let b = 0; b < blocks; b++) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(b * 64 + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ w[i - 15] >>> 3;
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ w[i - 2] >>> 10;
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    let a = h[0];
    let b2 = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];
    for (let i = 0; i < 64; i++) {
      const t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + (e & f ^ ~e & g) + K[i] + w[i];
      const t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + (a & b2 ^ a & c ^ b2 & c);
      hh = g;
      g = f;
      f = e;
      e = d + t1 >>> 0;
      d = c;
      c = b2;
      b2 = a;
      a = t1 + t2 >>> 0;
    }
    h[0] = h[0] + a;
    h[1] = h[1] + b2;
    h[2] = h[2] + c;
    h[3] = h[3] + d;
    h[4] = h[4] + e;
    h[5] = h[5] + f;
    h[6] = h[6] + g;
    h[7] = h[7] + hh;
  }
  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i]);
  return out;
}

// packages/engine/src/detectors/seed-phrase.ts
var WORD3 = /\b[A-Za-z]{3,8}\b/g;
var GAP = /^[\s,]*(?:\d{1,2}[.):]?\s+)?$/;
var SEPARATED = /[\s,]/;
var LENGTHS = [24, 21, 18, 15, 12];
var CANDIDATE2 = /(?<![A-Za-z0-9_])[A-Za-z]{3,8}(?:[\s,]+(?:\d{1,2}[.):]?\s+)?[A-Za-z]{3,8}(?![A-Za-z0-9_])){11,}/g;
function validPhrase(indices) {
  const bits = indices.length * 11;
  const checksumBits = bits / 33;
  const entropy = new Uint8Array((bits - checksumBits) / 8 | 0);
  let acc = 0;
  let accBits = 0;
  let byte = 0;
  for (const index of indices) {
    acc = acc << 11 | index;
    accBits += 11;
    while (accBits >= 8 && byte < entropy.length) {
      accBits -= 8;
      entropy[byte++] = acc >>> accBits & 255;
      acc &= (1 << accBits) - 1;
    }
  }
  const expected = sha256(entropy)[0] >>> 8 - checksumBits;
  return acc === expected;
}
function ascending(run, from, n) {
  for (let i = from + 1; i < from + n; i++) if (run[i].index <= run[i - 1].index) return false;
  return true;
}
function phrases(run, out, text) {
  let from = 0;
  while (run.length - from >= 12) {
    let found = 0;
    for (const n of LENGTHS) {
      if (run.length - from < n) continue;
      if (validPhrase(run.slice(from, from + n).map((w) => w.index))) {
        found = n;
        break;
      }
    }
    if (found > 0 && ascending(run, from, found)) found = 0;
    if (found === 0) {
      from++;
      continue;
    }
    const start = run[from].start;
    const end = run[from + found - 1].end;
    out.push({ start, end, match: text.slice(start, end) });
    from += found;
  }
}
var seedPhrase = {
  id: "seed_phrase",
  label: "Wallet recovery phrase (BIP39)",
  severity: "critical",
  defaultEnabled: true,
  rationale: "A recovery phrase restores the whole wallet anywhere; it cannot be changed, only the funds moved first.",
  scan(text) {
    const out = [];
    for (const c of text.matchAll(CANDIDATE2)) {
      const from = c.index;
      let run = [];
      let last = -1;
      for (const m of c[0].matchAll(WORD3)) {
        const index = BIP39.get(m[0].toLowerCase());
        const start = from + m.index;
        const gap = text.slice(last, start);
        const joined = last >= 0 && SEPARATED.test(gap) && GAP.test(gap);
        if (index === void 0 || !joined) {
          phrases(run, out, text);
          run = [];
        }
        if (index !== void 0) run.push({ start, end: start + m[0].length, index });
        last = start + m[0].length;
      }
      phrases(run, out, text);
    }
    return out;
  },
  fixtures: {
    // the BIP39 test vectors (entropy 00..., 7f..., 80..., ff...), plus a phrase pasted numbered
    positives: [
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
      "legal winner thank year wave sausage worth useful legal winner thank yellow",
      "letter advice cage absurd amount doctor acoustic avoid letter advice cage above",
      "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong",
      "my seed: 1. legal 2. winner 3. thank 4. year 5. wave 6. sausage 7. worth 8. useful 9. legal 10. winner 11. thank 12. yellow",
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art"
    ],
    negatives: [
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon",
      // checksum fails
      "legal winner thank year wave sausage worth useful legal winner thank",
      // 11 words
      "You can add a new account to the wallet from the settings page at any time.",
      "legal winner thank year wave sausage worth useful the legal winner thank yellow",
      // a word not in the list
      "legal-winner-thank-year-wave-sausage-worth-useful-legal-winner-thank-yellow",
      // joined like an identifier
      "legal.winner.thank.year.wave.sausage.worth.useful.legal.winner.thank.yellow",
      // consecutive words of the list itself (a source file or a printed list); the checksum passes
      "swap swarm swear sweet swift swim swing switch sword symbol symptom syrup"
    ]
  }
};

// packages/engine/src/detectors/session-cookie.ts
var HEADER = /(?<![\w-])(?:set-)?cookie["']?[ \t]{0,3}:[ \t]{0,3}["']?([^\r\n"'`]{1,8192})/gi;
var CURL = /(?:^|\s)(?:-b|--cookie)[ \t]+(["'])([^"'\r\n]{1,8192})\1/g;
var SESSION = /sess|(?:^|[._-])sid$|^sid[._-]|token|auth|jwt|remember|login|^_?identity|^__(?:secure|host)-|^access|^refresh/i;
var NOT_SESSION = /csrf|xsrf|consent|locale|^lang|theme|^_ga(?:_|$)|^_gid$|^_gat(?:_|$)|^ajs_|analytics|tracking|optimizely|preference/i;
var KNOWN = /^(?:PHPSESSID|JSESSIONID|ASP\.NET_SessionId|connect\.sid|_session_id|laravel_session|__session|sid)$/i;
function pairs(header, offset, firstOnly) {
  const out = [];
  let at = 0;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq > 0) {
      const lead = part.length - part.trimStart().length;
      const name = part.slice(lead, eq).trim();
      const raw = part.slice(eq + 1);
      const value2 = /^[^\s,"\\]*/.exec(raw.trimStart())[0].replace(/[.:)\]}]+$/, "");
      const start = offset + at + eq + 1 + (raw.length - raw.trimStart().length);
      out.push({ name, value: value2, start });
    }
    if (firstOnly) break;
    at += part.length + 1;
  }
  return out;
}
function isSessionName(name) {
  return KNOWN.test(name) || SESSION.test(name) && !NOT_SESSION.test(name);
}
function decoded(value2) {
  try {
    return decodeURIComponent(value2);
  } catch {
    return value2;
  }
}
var sessionCookie = {
  id: "session_cookie",
  label: "Session cookie",
  severity: "critical",
  defaultEnabled: true,
  rationale: "A session cookie logs in as you until it expires; anyone who pastes it into a browser is you on that site.",
  scan(text) {
    if (!/cookie|(?:^|\s)-b[ \t]/i.test(text)) return [];
    const out = [];
    const take = (header, offset, firstOnly) => {
      for (const { name, value: value2, start } of pairs(header, offset, firstOnly)) {
        if (!isSessionName(name)) continue;
        if (!isSecretValue(decoded(value2), 16)) continue;
        out.push({ start, end: start + value2.length, match: value2 });
      }
    };
    for (const m of text.matchAll(HEADER)) {
      const header = m[1];
      take(header, m.index + m[0].length - header.length, /^set-/i.test(m[0]));
    }
    for (const m of text.matchAll(CURL)) {
      const header = m[2];
      take(header, m.index + m[0].length - 1 - header.length, false);
    }
    return out.sort((a, b) => a.start - b.start);
  },
  fixtures: {
    positives: [
      "Cookie: sessionid=k3pq7wlx9m2x5zrt4b8n; csrftoken=Zk3pQ9wLx7Rt2Vb8Nc4M",
      "curl 'https://app.acme.io/api' -H 'cookie: _gh_sess=Zk3pQ9wLx7Rt2Vb8Nc4MaB%3D%3D; logged_in=yes'",
      "curl -b 'PHPSESSID=9m2x5zrt4b8nk3pq7wlx' https://shop.acme.io/cart",
      "Set-Cookie: __Secure-next-auth.session-token=eyJhbGciOiJkaXIiLCJlbmMiOiJBMjU2R0NNIn0..Zk3pQ9wLx7Rt2Vb8; Path=/; HttpOnly",
      "cookie: connect.sid=s%3AZk3pQ9wLx7Rt2Vb8Nc4M.k3pq7wlx9m2x5zrt",
      'headers = {"Cookie": "user_session=Zk3pQ9wLx7Rt2Vb8Nc4M"}'
    ],
    negatives: [
      "Cookie: csrftoken=Zk3pQ9wLx7Rt2Vb8Nc4M; lang=it; theme=dark",
      "Cookie: _ga=GA1.2.1234567890.1700000000; _gid=GA1.2.987654321.1700000000",
      "Cookie: sessionid=abc123",
      // too short to be a session
      "Set-Cookie: sessionid=; Max-Age=0; Path=/",
      // clearing it
      'document.cookie = "session=" + token',
      // code
      "Set-Cookie: theme=dark; session_token=Zk3pQ9wLx7Rt2Vb8Nc4M"
      // an attribute position, not a cookie
    ]
  }
};

// packages/engine/src/detectors/us-ssn.ts
var CANDIDATE3 = /\b(\d{3})[- ](\d{2})[- ](\d{4})\b/g;
function isValidSsn(area, group, serial) {
  const a = Number(area);
  if (a === 0 || a === 666 || a >= 900) return false;
  if (Number(group) === 0 || Number(serial) === 0) return false;
  return true;
}
var usSsn = {
  id: "us_ssn",
  label: "US Social Security Number",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A structurally valid US SSN. Sharing it with an AI assistant risks exposing personal identity data.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(CANDIDATE3)) {
      if (!isValidSsn(m[1], m[2], m[3])) continue;
      const start = m.index;
      out.push({ start, end: start + m[0].length, match: m[0] });
    }
    return out;
  },
  fixtures: {
    positives: ["123-45-6789", "078-05-1120", "536 90 4399"],
    negatives: [
      "000-12-3456",
      // area 000 is never issued
      "666-12-3456",
      // area 666 is never issued
      "900-12-3456",
      // area 900+ is never issued (ITIN space)
      "123-00-6789",
      // group 00
      "123-45-0000",
      // serial 0000
      "call 123-456-7890"
      // phone shape, not 3-2-4
    ]
  }
};

// packages/engine/src/detectors/india-aadhaar.ts
var D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]
];
var P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]
];
function verhoeffValid(num) {
  let c = 0;
  const digits = num.split("").reverse();
  for (let i = 0; i < digits.length; i++) {
    c = D[c][P[i % 8][Number(digits[i])]];
  }
  return c === 0;
}
var CANDIDATE4 = /\b[2-9]\d{3}\s?\d{4}\s?\d{4}\b/g;
var indiaAadhaar = {
  id: "india_aadhaar",
  label: "India Aadhaar number",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A Verhoeff-valid Aadhaar number. Sharing national ID data with an AI assistant risks personal-data exposure.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(CANDIDATE4)) {
      const digits = m[0].replace(/\s/g, "");
      if (digits.length === 12 && verhoeffValid(digits)) {
        out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
      }
    }
    return out;
  },
  fixtures: {
    positives: ["2341 2345 6783", "234123456796"],
    negatives: [
      "234123456784",
      // fails the Verhoeff checksum
      "1234 5678 9012",
      // starts with 1 (never issued)
      "order 1234 5678 placed"
      // too short
    ]
  }
};

// packages/engine/src/detectors/http-auth-header.ts
var AUTHORIZATION = /(?<![\w-])(["']?)(?:Proxy-)?Authorization\1[ \t]{0,3}([:=])[ \t]{0,3}(["'`]?)(?:(Bearer|Basic|Token|Bot|SSWS|ApiKey|Api-Key|Key|OAuth|JWT|Splunk|GenieKey)[ \t]+)?([^\s"'`,;()[\]{}<>]{1,4096})/gi;
var NAMED2 = /(?<![\w-])(["']?)((?:[A-Za-z0-9]{1,24}-){1,4}(?:Key|Token|Secret|Password))\1[ \t]{0,3}:[ \t]{0,3}(["'`]?)([^\s"'`,;()[\]{}<>]{1,4096})/gi;
var CURL_USER = /-(?<![\w-]-)(?:u[ \t]*|-user[ \t]+)(["']?)([^\s:"']{0,128}):([^\s"']{0,256})\1(?![^\s"'])/g;
var CURL2 = /\bcurl\b/i;
function commandBefore(text, at) {
  let start = text.lastIndexOf("\n", at - 1) + 1;
  while (start > 0 && at - start < 4096) {
    let last = start - 2;
    if (text[last] === "\r") last--;
    if (!/[\\^`]/.test(text.charAt(last))) break;
    start = text.lastIndexOf("\n", last) + 1;
  }
  return text.slice(start, at);
}
var SCHEME_WORD = /^(?:Digest|Negotiate|NTLM|Signature|AWS4-HMAC-SHA256|HMAC-SHA256|Hawk)$/i;
var NOT_SECRET_HEADER = /* @__PURE__ */ new Set(["websocket", "sec", "request", "correlation", "trace", "span", "nonce", "continuation", "csrf", "xsrf", "idempotency", "cache", "partition"]);
function isBasicPair(value2) {
  const decoded3 = value2.length % 4 === 0 ? fromBase64(value2) : null;
  return decoded3 !== null && isCredentialPair(decoded3);
}
function isCredential(value2) {
  return isSecretValue(value2, 16) || value2.length >= 24 && /[a-z]/.test(value2) && /[A-Z]/.test(value2) && isSecretValue(value2 + "0", 16);
}
var httpAuthHeader = {
  id: "http_auth_header",
  label: "Credential in an HTTP header",
  severity: "critical",
  defaultEnabled: true,
  rationale: "An Authorization or API-key header authenticates as you; anyone who reads it can send the same requests.",
  scan(text) {
    const out = [];
    const authorization = /authorization/i.test(text) ? text.matchAll(AUTHORIZATION) : [];
    const named = /-(?:key|token|secret|password)/i.test(text) ? text.matchAll(NAMED2) : [];
    for (const m of authorization) {
      if ((m[1] !== "" || m[2] === "=") && m[3] === "") continue;
      const scheme = m[4];
      const value2 = m[5];
      const ok = scheme === void 0 ? !SCHEME_WORD.test(value2) && isCredential(value2) : /^basic$/i.test(scheme) ? isBasicPair(value2) : isCredential(value2);
      if (!ok) continue;
      const start = m.index + m[0].length - value2.length;
      out.push({ start, end: start + value2.length, match: value2 });
    }
    const curl = CURL2.test(text) && /-u|--user/.test(text) ? text.matchAll(CURL_USER) : [];
    for (const m of curl) {
      if (!CURL2.test(commandBefore(text, m.index))) continue;
      const user = m[2];
      const password = m[1] === "" ? m[3].replace(/[.,;)\]}`]+$/, "") : m[3];
      const userStart = m.index + m[0].length - m[1].length - m[3].length - 1 - user.length;
      if (password === "") {
        if (isCredential(user)) out.push({ start: userStart, end: userStart + user.length, match: user });
        continue;
      }
      if (!isSecretValue(password) || !isCredentialPair(`${user}:${password}`)) continue;
      const start = userStart + user.length + 1;
      out.push({ start, end: start + password.length, match: password });
    }
    for (const m of named) {
      if (m[1] !== "" && m[3] === "") continue;
      const name = m[2];
      const value2 = m[4];
      const w = words(name);
      if (w.some((x) => NOT_SECRET_HEADER.has(x))) continue;
      if (!isSecretName(name) && w[0] !== "x") continue;
      if (!isCredential(value2)) continue;
      const start = m.index + m[0].length - value2.length;
      out.push({ start, end: start + value2.length, match: value2 });
    }
    return out.sort((a, b) => a.start - b.start);
  },
  fixtures: {
    positives: [
      "Authorization: Bearer Zk3pQ9wLx7Rt2Vb8Nc4M",
      'curl -H "Authorization: Basic ZGVwbG95OlRyNXg5IWFiUQ==" https://registry.example.com',
      'curl -H "X-API-Key: Zk3pQ9wLx7Rt2Vb8Nc4M" https://api.example.com',
      'headers = {"X-Auth-Token": "Zk3pQ9wLx7Rt2Vb8Nc4M"}',
      "Ocp-Apim-Subscription-Key: 0f3a9c1b7e2d4a5f8b6c9d0e1f2a3b4c",
      "PRIVATE-TOKEN: Zk3pQ9wLx7Rt2Vb8Nc4M",
      "X-Riot-Token: RGAPI-Zk3pQ9wLx7Rt2Vb8Nc4M",
      "Authorization: SSWS 00Zk3pQ9wLx7Rt2Vb8Nc4MaBcDeFgHiJkL",
      "authorization: ZkpQwLxRtVbNcMaBcDeFgHiJ",
      // no scheme, letters only but long and mixed case
      "X-Riot-Key: Zk3pQ9wLx7Rt2Vb8Nc4M",
      // a custom header with a plain `key`
      'curl -u "deploy:Tr5x9!abQ" "$API/upload"',
      // curl sends it as Basic
      "curl -fsS --user admin:Tr5x9abQ2 https://registry.acme.io/v2/_catalog",
      "curl -X POST https://api.acme.io/v1/send \\\n  -u 'api:Zk3pQ9wLx7Rt2Vb8Nc4M' \\\n  -d to=ops@acme.io",
      // continued lines
      "curl https://api.acme.io/v1/charges -u Zk3pQ9wLx7Rt2Vb8Nc4M:"
      // the key as the user, no password
    ],
    negatives: [
      "Authorization: Bearer YOUR_API_KEY",
      "Authorization: Bearer $OPENAI_API_KEY",
      "Authorization: Bearer <token>",
      "headers: { Authorization: `Bearer ${token}` }",
      '"Authorization": "Bearer " + token',
      "Authorization: Basic dXNlcm5hbWU6cGFzc3dvcmQ=",
      // username:password, the documentation example
      "Authorization: Basic notbase64!!",
      // not base64
      "Authorization: AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request",
      "Idempotency-Key: 5f1c2b3a-9d8e-4f7a-b6c5-d4e3f2a1b0c9",
      "sec-websocket-key: dGhlIHNhbXBsZSBub25jZQ==",
      // the handshake nonce, as HTTP/2 writes header names
      "X-CSRF-Token: Zk3pQ9wLx7Rt2Vb8Nc4M",
      "Cache-Key: Zk3pQ9wLx7Rt2Vb8Nc4M",
      "X-Api-Key: short1",
      "'authorization': self._Authorization(args2),",
      // a call in code
      "authorization = authorization[1].encode(x)",
      // an assignment in code
      'headers = {"X-aws-ec2-metadata-token": imdsv2_session_token}',
      // a variable
      "Authorization: Bearer mF_9.B5f-4.1JqM",
      // the RFC 6750 example
      "Authorization: Basic czZCaGRSa3F0MzpnWDFmQmF0M2JW",
      // the RFC 6749 example client
      "'Authorization': 'OAuth oauth_token=234lsdkf8'",
      // OAuth 1 parameters, named
      "Foo-Bar-Key: Zk3pQ9wLx7Rt2Vb8Nc4M",
      // a key with no qualifier that says it is secret
      "Authorization: Basic dXNlcjo=",
      // "user:", no password
      "Authorization: Basic OnBhc3N3b3Jk",
      // ":password", no user
      "Authorization: Basic AWE6YgI=",
      // bytes, not text
      'curl -u "$DEPLOY_USER:$DEPLOY_PASSWORD" "$API/upload"',
      // variables
      "curl -u user:password https://api.acme.io",
      // the documentation pair
      "curl -u deploy https://api.acme.io",
      // no password: curl asks for it
      "docker run -u app:Tr5x9abQ2 alpine id",
      // a user and a group, not curl
      "curl https://api.acme.io/a\ndocker run -u app:Tr5x9abQ2 alpine id",
      // curl on another command
      "curl -u Zk3pQ9wLx7:"
      // a short user with no password
    ]
  }
};

// packages/engine/src/detectors/secret-assignment.ts
var KEYWORD = "pass(?:[ _-]?word|wd|phrase|code)?|pwd|secret|token|api[ _.-]?key|access[ _.-]?key|private[ _.-]?key|auth[ _.-]?key|signing[ _.-]?key|encryption[ _.-]?key|master[ _.-]?key|client[ _.-]?secret|credentials?|salt";
var NAME = `[A-Za-z0-9_.-]{0,40}(?:${KEYWORD})[A-Za-z0-9_.-]{0,40}`;
var ASSIGN = new RegExp(
  `(?<![A-Za-z0-9_.$@-])(["']?)(${NAME})\\1([ \\t]{0,3}(?::=|=>|[:=](?!=))[ \\t]{0,3})(?:"([^"\\r\\n]{1,256})"|'([^'\\r\\n]{1,256})'|\`([^\`\\r\\n]{1,256})\`|((?:[^\\s"'\`,;(){}\\[\\]<>|&]|&(?![A-Za-z_][\\w.-]{0,40}=)){1,256}))`,
  "gi"
);
var DEFINE = /\bdefine[ \t]{0,3}\([ \t]{0,3}(["'])([A-Za-z0-9_]{1,64})\1[ \t]{0,3},[ \t]{0,3}(["'])([^"'\r\n]{1,256})\3/g;
var WP_SALT_NAME = /^(?:(?:SECURE_)?AUTH|LOGGED_IN|NONCE)_(?:KEY|SALT)$/;
function isWordPressSalt(name, value2) {
  return WP_SALT_NAME.test(name) && value2.length === 64 && /[a-z]/.test(value2) && /[A-Z]/.test(value2) && /\d/.test(value2) && /[^\w\s]/.test(value2);
}
var XML = /<([A-Za-z][\w.:-]{0,63})>([^<\s]{1,256})<\/\1>/g;
var ADD = /<add[ \t]+key[ \t]*=[ \t]*"([^"\r\n]{1,80})"[ \t]+value[ \t]*=[ \t]*"([^"\r\n]{1,256})"/gi;
function isCodeAssignment(text, nameStart, separator2, valueStart, value2) {
  if (/[([]/.test(text[valueStart + value2.length] ?? "")) return true;
  if (!/^[A-Za-z_$][\w$]*$/.test(value2) || !/[ \t]=|=[ \t]/.test(separator2)) return false;
  return nameStart > 0 && text[nameStart - 1] !== "\n";
}
var BARE_PASS = /^(?:pass|pw)$/i;
var USER_BEFORE = /(?:^|[^\w-])["']?(?:user(?:name)?|login)["']?[ \t]{0,3}[:=]/i;
function isPasswordAfterUser(text, nameStart, name) {
  return BARE_PASS.test(name) && USER_BEFORE.test(text.slice(Math.max(0, nameStart - 120), nameStart));
}
var NETRC = /\b(?:machine[ \t]+[^\s]{1,253}|default)\s{1,40}login[ \t]+[^\s]{1,256}\s{1,40}password[ \t]+([^\s]{1,256})/g;
function isAboutTheSecret(text, nameStart) {
  const before = /([A-Za-z]+) $/.exec(text.slice(Math.max(0, nameStart - 30), nameStart));
  return before !== null && isAboutWord(before[1]);
}
function holdsSecret(name, value2) {
  const min = minLengthFor(name);
  return isSecretValue(value2, min) && !(min > 8 && isKeyboardMash(value2));
}
var KEYWORD_HIT = /pass|pwd|secret|token|key|credential|salt/gi;
var BEFORE = 64;
var AFTER = 400;
function* keywordSpans(text) {
  KEYWORD_HIT.lastIndex = 0;
  let start = 0;
  let end = -1;
  for (let k = KEYWORD_HIT.exec(text); k !== null; k = KEYWORD_HIT.exec(text)) {
    if (!/[:=]/.test(text.slice(k.index, k.index + 80))) continue;
    const from = Math.max(0, k.index - BEFORE);
    if (from > end) {
      if (end !== -1) yield [start, end];
      start = from;
    }
    end = Math.min(text.length, k.index + AFTER);
  }
  if (end !== -1) yield [start, end];
}
function push(out, start, value2) {
  out.push({ start, end: start + value2.length, match: value2 });
}
var secretAssignment = {
  id: "secret_assignment",
  label: "Secret assigned in code or config",
  severity: "critical",
  defaultEnabled: true,
  rationale: "A value assigned to a password, token or key in code or config is usually the real credential.",
  scan(text) {
    const out = [];
    let taken;
    for (const [spanStart, spanEnd] of keywordSpans(text)) {
      for (const m of text.slice(spanStart, spanEnd).matchAll(ASSIGN)) {
        const at = spanStart + m.index;
        const before = text[at - 1];
        if (before === "?" || before === "&") continue;
        if (!(isSecretName(m[2]) || isPasswordAfterUser(text, at + m[1].length, m[2])) || isAboutTheSecret(text, at)) continue;
        const bare = m[7];
        if (m[1] !== "" && bare !== void 0 && /^[A-Za-z_$][\w$]*$/.test(bare)) continue;
        const value2 = m[4] ?? m[5] ?? m[6] ?? bare;
        const start = at + m[0].length - value2.length - (bare === void 0 ? 1 : 0);
        taken ??= new Set([...envSecret.scan(text), ...httpAuthHeader.scan(text)].map((x) => x.start));
        if (taken.has(start)) continue;
        if (bare !== void 0 && isCodeAssignment(text, at + m[1].length, m[3], start, bare)) continue;
        const trimmed = bare === void 0 ? value2 : value2.replace(/\.+$/, "");
        if (trimmed !== value2 && holdsSecret(m[2], trimmed)) push(out, start, trimmed);
        else if (holdsSecret(m[2], value2)) push(out, start, value2);
      }
    }
    for (const m of text.matchAll(DEFINE)) {
      const value2 = m[4];
      if (!isSecretName(m[2]) || !(isWordPressSalt(m[2], value2) || holdsSecret(m[2], value2.replace(/ /g, "_")))) continue;
      push(out, m.index + m[0].length - value2.length - 1, value2);
    }
    for (const m of text.matchAll(NETRC)) {
      const value2 = m[1];
      if (holdsSecret("password", value2)) push(out, m.index + m[0].length - value2.length, value2);
    }
    for (const m of text.matchAll(XML)) {
      if (!isSecretName(m[1]) || !holdsSecret(m[1], m[2])) continue;
      push(out, m.index + m[1].length + 2, m[2]);
    }
    for (const m of text.matchAll(ADD)) {
      if (!isSecretName(m[1]) || !holdsSecret(m[1], m[2])) continue;
      push(out, m.index + m[0].length - m[2].length - 1, m[2]);
    }
    return out.sort((a, b) => a.start - b.start);
  },
  fixtures: {
    positives: [
      '{"user": "admin", "password": "Tr5x9!abQ"}',
      // JSON
      "database:\n  password: Tr5x9abQ2",
      // YAML
      "kind: Secret\ndata:\n  password: VHJhQjNkRTUheDk=",
      // a Kubernetes secret: base64, no digit
      "password: Tr5x9ab.",
      // a password that ends in a full stop
      'const apiKey = "Zk3pQ9wLx7Rt2Vb8";',
      // JavaScript
      'openai.api_key = "Zk3pQ9wLx7Rt2Vb8Nc4M"',
      // Python attribute
      'client = Mistral(api_key="Zk3pQ9wLx7Rt2Vb8")',
      // keyword argument
      "spring.datasource.password=Tr5x9abQ2",
      // Java properties
      "Server=db;Database=app;User Id=sa;Password=Tr5x9abQ2;",
      // ADO.NET connection string
      "define( 'DB_PASSWORD', 'Tr5x9abQ2' );",
      // wp-config.php
      "<datasource><password>Tr5x9abQ2</password></datasource>",
      // XML
      '<add key="ApiKey" value="Zk3pQ9wLx7Rt2Vb8" />',
      // .NET appSettings
      "api key: Zk3pQ9wLx7Rt2Vb8",
      // a space inside the name
      "pass word : Tr5x9abQ2",
      // spaces around the separator
      'client_secret => "Zk3pQ9wLx7Rt2Vb8"',
      // PHP/Ruby hash
      'token := "Zk3pQ9wLx7Rt2Vb8"',
      // Go
      "password: Tr5x9ab&Q2vault",
      // an ampersand inside an unquoted password
      `define( 'AUTH_KEY', '[${"#zh8>fB^".repeat(7)}.|j2.0<' );`,
      // a WordPress salt that starts like a placeholder
      `define('NONCE_SALT', 'u@g#~4DJ${"%(z@^y=&".repeat(7)}');`,
      // and one that holds `%(`
      "stripe.api.key=Zk3pQ9wLx7Rt2Vb8Nc4M",
      // Java properties, the words joined by dots
      "auth: { user: 'ops@acme.io', pass: 'Tr5x9abQ2' }",
      // nodemailer
      '{"user": "app", "pass": "Tr5x9!abQ"}',
      "machine db.acme.io login deploy password Tr5x9abQ2",
      // .netrc
      "machine api.acme.io\n  login deploy\n  password Tr5x9abQ2"
    ],
    negatives: [
      '"max_tokens": 4096',
      // a count
      '"prompt_tokens": 12345678',
      // a count, and the name is about tokens
      "token_type: Bearer",
      // a type, not the token
      "password: ${DB_PASSWORD}",
      // a placeholder
      '"password": "{{ vault_db_password }}"',
      // a template
      "apiKey: process.env.API_KEY",
      // a reference, not a value
      "secretName: my-app-secret-2",
      // the name of a secret
      "password = getPassword(user1)",
      // a call
      'password_hash: "$2b$12$abcdefghijklmnopqrstuv"',
      // a hash, and a placeholder-shaped value
      "PWD: /home/user1/project",
      // a path
      '"password": "your_password_here"',
      // documentation
      "nextPageToken: CiAKGjBpNDd2Nmp2Zml2cXRwYjBpOXA3",
      // pagination
      "DB_PASSWORD=Tr5x9abQ2",
      // env_secret reports this line
      "https://api.example.com/v1?api_key=Zk3pQ9wLx7Rt2Vb8",
      // url_credential_param reports this one
      "define( 'WP_DEBUG', 'true1234' );",
      // a setting, not a secret
      '<add key="Theme" value="dark-2024-blue" />',
      // a setting
      "<token_type>Bearer123</token_type>",
      // a type
      "password: required",
      // a word
      "token = tokens[i3]",
      // an index: code
      '"password"===e.type',
      // a comparison
      "credentials: options?.credentials,",
      // a reference
      "    token = _step18.value",
      // a reference inside code
      "  let secret = key2;",
      // a variable inside code
      "--secret=projects/my-project/secrets/my-secret/versions/2",
      // a resource name
      "--root-password=password123",
      // a documentation example that names itself
      "'secret': 'V1SecretVolumeSource',",
      // a type name
      "ADDITIONAL_CLOUD_CREDENTIALS: T1098.001",
      // an identifier
      "Next page token: eav1OzQB0OM8rLdGXOEsyQWSG",
      // the words before the name say what it is
      '"token": TEST_DATA_BASE64,',
      // a dict entry holding a variable
      "generateConsistencyToken:\\x01*\\x12\\xc1\\x01",
      // escaped bytes in generated code
      "encryption_key=TEST_ENCRYPTION_KEY1)",
      // a constant passed by name
      "private_key: PKCS7PrivateKeyTypes,",
      // a type annotation
      "<clientToken>XqJIt1342112125076</clientToken>",
      // an idempotency token
      "'access_token': 'sdlfkj452',",
      // too short for a token: documentation's keyboard mash
      'conn.proxy_pass="p4ssw0rd"',
      // the leet spelling tests use
      "'oauth_token': 'sdf0o9823sjdfsdf',",
      // typed on the home row: documentation's
      "password: 'bm90IG15IHJlYWwgcGFzc3dvcmQ='",
      // base64 of "not my real password"
      '"refresh-token": "Zk3pQ9wLx7Rt2Vb8Nc4M"',
      // http_auth_header reports this one
      "define( 'AUTH_KEY',         'put your unique phrase here' );",
      // wp-config-sample.php
      `define( 'AUTH_KEY', '[${"x".repeat(62)}]' );`,
      // filler of the right length
      `define( 'WP_CACHE_KEY_SALT', '[${"#zh8>fB^".repeat(7)}.|j2.0<' );`,
      // not one of the eight names
      '{"user": "app", "pass": true}',
      "machine api.acme.io login deploy password $NETRC_PASSWORD"
      // a variable
    ]
  }
};

// packages/engine/src/detectors/base64-credentials.ts
var NAMED3 = /(?:auth|basic|pass|cred|login|token|secret)[\w.-]{0,24}["']?[ \t]{0,3}[:=][ \t]{0,3}["']?([A-Za-z0-9+/]{12,1024}={0,2})(?![A-Za-z0-9+/=_-])/gi;
var USER = /^[A-Za-z0-9._@+-]{1,64}$/;
var base64Credentials = {
  id: "base64_credentials",
  label: "Username and password in base64",
  severity: "critical",
  defaultEnabled: true,
  rationale: "Base64 is an encoding, not encryption: anyone can decode this username and password.",
  scan(text) {
    const out = [];
    let taken;
    for (const m of text.matchAll(NAMED3)) {
      const run = m[1];
      if (run.length % 4 !== 0) continue;
      const decoded3 = fromBase64(run);
      if (!isCredentialPair(decoded3)) continue;
      const colon = decoded3.indexOf(":");
      if (!USER.test(decoded3.slice(0, colon)) || !isSecretValue(decoded3.slice(colon + 1), 8)) continue;
      const start = m.index + m[0].length - run.length;
      taken ??= new Set([...httpAuthHeader.scan(text), ...secretAssignment.scan(text)].map((x) => x.start));
      if (taken.has(start)) continue;
      out.push({ start, end: start + run.length, match: run });
    }
    return out;
  },
  fixtures: {
    positives: [
      '{"auths": {"registry.acme.io": {"auth": "ZGVwbG95OlRyNXg5IWFiUTI="}}}',
      // Docker config.json
      "//registry.acme.io/:_auth=Y2k6WmszcFE5d0x4N1J0MlZiOA==",
      // .npmrc
      "REGISTRY_LOGIN: Y2k6WmszcFE5d0x4N1J0MlZiOA=="
      // a CI variable
    ],
    negatives: [
      '"auth": "dXNlcm5hbWU6cGFzc3dvcmQ="',
      // username:password, the documentation example
      '"auth": "ZGVwbG95OnNob3J0"',
      // deploy:short, no password shape
      "Authorization: Basic ZGVwbG95OlRyNXg5IWFiUTI=",
      // http_auth_header reports this one
      "password: ZGVwbG95OlRyNXg5IWFiUTI=",
      // secret_assignment reports this one
      '"auth": "aGVsbG8gd29ybGQgMTIzNA=="',
      // "hello world 1234", no pair
      '"auth": "Zk3pQ9wLx7Rt2Vb8Nc4MaBcD"',
      // bytes, not text
      '"auth": "ZGVwbG95IHVzZXI6VHI1eDkhYWJRMg=="',
      // "deploy user:Tr5x9!abQ2", a space in the user
      '"auth": "ZGVwbG95OlRyNXg5IWFiUT"',
      // not a multiple of four
      "ZGVwbG95OlRyNXg5IWFiUTI="
      // no name says what it is
    ]
  }
};

// packages/engine/src/detectors/url-credential-param.ts
var PARAM = /[?&#;]((?:api[_-]?key|apikey|access[_-]?token|auth[_-]?token|token|client[_-]?secret|password|passwd|pwd|secret|sig|signature|key|x-amz-signature|x-amz-security-token|x-goog-signature|private[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?token|hapikey|access[_-]?key|secret[_-]?key))=([^&#\s"'<>]{1,2048})/gi;
var SHORT_VALUE_NAMES = /^(?:password|passwd|pwd)$/i;
var EXAMPLE_URL = /:\/\/(?:[\w-]+\.)*example\.(?:com|org|net)\b[^\s"'<>]*$/i;
var UUID2 = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i;
function decoded2(value2) {
  try {
    return decodeURIComponent(value2);
  } catch {
    return value2;
  }
}
var EXPIRED_BEFORE = Date.UTC(2026, 10, 1) / 1e3;
var SIGNATURE = /^(?:sig|signature|x-amz-signature|x-goog-signature)$/i;
var P2 = "(?:^|[?&;])";
var EXPIRES = new RegExp(`${P2}Expires=(\\d{9,11})(?!\\d)`, "i");
var SIGNED_AT = new RegExp(`${P2}X-(?:Amz|Goog)-Date=(\\d{4})(\\d{2})(\\d{2})T(\\d{2})(\\d{2})(\\d{2})Z`, "i");
var VALID_FOR = new RegExp(`${P2}X-(?:Amz|Goog)-Expires=(\\d{1,7})(?!\\d)`, "i");
var SAS_END = new RegExp(`${P2}se=(\\d{4})-(\\d{2})-(\\d{2})`, "i");
var MONTH_YEAR = new RegExp(`${P2}expiry=(\\d{2})(?:%2F|/)(\\d{4})`, "i");
function expiresAt(url2) {
  const s = EXPIRES.exec(url2);
  if (s !== null) return Number(s[1]);
  const at = SIGNED_AT.exec(url2);
  const valid = VALID_FOR.exec(url2);
  if (at !== null && valid !== null) {
    const [, y, mo, d, h, mi, se] = at.map(Number);
    return Date.UTC(y, mo - 1, d, h, mi, se) / 1e3 + Number(valid[1]);
  }
  const sas = SAS_END.exec(url2);
  if (sas !== null) return Date.UTC(Number(sas[1]), Number(sas[2]) - 1, Number(sas[3]) + 1) / 1e3;
  const my = MONTH_YEAR.exec(url2);
  if (my !== null) return Date.UTC(Number(my[2]), Number(my[1]), 1) / 1e3;
  return null;
}
var URL_END = /[\s"'<>]/;
function urlAround(text, index) {
  let start = index;
  while (start > 0 && index - start < 4096 && !URL_END.test(text[start - 1])) start--;
  const after = text.slice(index, index + 4096);
  const end = after.search(URL_END);
  return text.slice(start, index) + (end === -1 ? after : after.slice(0, end));
}
var urlCredentialParam = {
  id: "url_credential_param",
  label: "Credential in a URL parameter",
  severity: "critical",
  defaultEnabled: true,
  rationale: "A key, token or signature in a URL works for anyone who has the URL, until it expires.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(PARAM)) {
      const name = m[1];
      const value2 = m[2].replace(/[.,;:)\]}]+$/, "");
      if (!isSecretValue(decoded2(value2).replace(/\s/g, "+"), SHORT_VALUE_NAMES.test(name) ? 8 : 16)) continue;
      if (/^key$/i.test(name) && UUID2.test(value2)) continue;
      if (EXAMPLE_URL.test(text.slice(Math.max(0, m.index - 300), m.index))) continue;
      if (SIGNATURE.test(name)) {
        const ends = expiresAt(urlAround(text, m.index));
        if (ends !== null && ends < EXPIRED_BEFORE) continue;
      }
      const start = m.index + 1 + m[1].length + 1;
      out.push({ start, end: start + value2.length, match: value2 });
    }
    return out;
  },
  fixtures: {
    positives: [
      "https://api.openweathermap.org/data/2.5/weather?q=Rome&appid=1&api_key=Zk3pQ9wLx7Rt2Vb8&units=metric",
      "https://graph.facebook.com/me?fields=id&access_token=EAAZk3pQ9wLx7Rt2Vb8Nc4M",
      "jdbc:mysql://db:3306/app?user=root&password=Tr5x9abQ2",
      "https://acct.blob.core.windows.net/c/f?sv=2022-11-02&sp=r&sig=Zk3pQ9wLx7Rt2Vb8Nc4MaB%2BcD%3D",
      "https://b.s3.amazonaws.com/k?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=0f3a9c1b7e2d4a5f8b6c9d0e1f2a3b4c",
      "grant_type=client_credentials&client_id=app&client_secret=Zk3pQ9wLx7Rt2Vb8",
      "https://app.acme.io/callback#access_token=Zk3pQ9wLx7Rt2Vb8Nc4M&token_type=bearer",
      "https://b.s3.amazonaws.com/k?X-Amz-Date=20270102T030405Z&X-Amz-Expires=3600&X-Amz-Signature=0f3a9c1b7e2d4a5f8b6c9d0e1f2a3b4c"
      // not expired
    ],
    negatives: [
      "https://api.example.com/v1/data?api_key=YOUR_API_KEY",
      "https://api.example.com/v1/data?api_key={apiKey}",
      "https://example.com/search?key=holiday-photos",
      // a search key, not a credential
      "https://example.com/list?page_token=Zk3pQ9wLx7Rt2Vb8",
      // pagination: not a listed name
      "https://example.com/?token=abc12",
      // too short
      "https://example.com/?sig=Zk3pQ9wL",
      // a signature needs more than 8 characters
      "https://example.com/?password=%E0%A4%A",
      // broken encoding and no secret shape
      "http://www.example.com/path?access_token=Zk3pQ9wLx7Rt2Vb8Nc4M",
      // RFC 2606 documentation host
      "https://calc.example.net/calc5.html?key=cf-2e351785-e821-450c-9d58-625e1e1ebfb6",
      // an identifier
      "https://api.test/?access_token=h480djs93hd8",
      // too short for a token
      "https://d111111abcdef8.cloudfront.net/image.jpg?Expires=1258237200&Signature=Zk3pQ9wLx7Rt2Vb8Nc4MaB~cD&Key-Pair-Id=K1",
      // expired in 2009
      "https://b.s3.amazonaws.com/k?X-Amz-Date=20230102T030405Z&X-Amz-Expires=3600&X-Amz-Signature=0f3a9c1b7e2d4a5f8b6c9d0e1f2a3b4c",
      // expired in 2023
      "<code>sp=r&amp;st=2023-12-20T14:54:52Z&amp;se=2023-12-20T22:54:52Z&amp;spr=https&amp;sv=2021-06-08&amp;sr=c&amp;sig=Zk3pQ9wLx7Rt2Vb8Nc4MaB%2BcD%3D</code>",
      // an Azure SAS that ended in 2023
      "params = 'expiry=08%2F2015&signature=Zk3pQ9wLx7Rt2Vb8Nc4MaB%2BcD'"
      // ended in 2015
    ]
  }
};

// packages/engine/src/detectors/password-in-text.ts
var KEYWORD2 = "pass(?:word|wd|phrase|code)|pwd|psw|contrase(?:\xF1|n)a|clave|mot de passe|passwort|kennwort|senha|wachtwoord|has(?:\u0142|l)o";
var VERB = "is|was|\xE8|e'|\xE9|es|est|ist|lautet|era|jest|\xE4r|[:=]";
var RE25 = new RegExp(
  `(?<![\\p{L}\\p{N}_])(${KEYWORD2})(?![\\p{L}\\p{N}_])((?:[ \\t]{1,3}[\\p{L}\\p{N}_'.@-]{1,24}(?![\\p{L}\\p{N}_'.@-])){0,4}?)[ \\t]{0,3}(${VERB})(?![\\p{L}\\p{N}_])[ \\t]{0,3}:?[ \\t]{0,3}["'\u201C\u2018\xAB]?([^\\s"'\`\u201D\u2019\xBB]{1,128})`,
  "giu"
);
var KEYWORD_ANY = new RegExp(KEYWORD2, "iu");
var ASSIGNMENT_KEYWORD = /^(?:pass(?:word|wd|phrase|code)|pwd)$/i;
var ABOUT = /^(?:field|hash|length|policy|reset|link|requirements?|rules?|manager|input|prompt|hint|strength|expiry|must|should|cannot|can't|needs?)$/i;
var passwordInText = {
  id: "password_in_text",
  label: "Password written in a message",
  severity: "critical",
  defaultEnabled: true,
  rationale: "A password written into a message can be read by anyone who sees the conversation, and by the AI provider.",
  scan(text) {
    const out = [];
    if (!KEYWORD_ANY.test(text)) return out;
    for (const m of text.matchAll(RE25)) {
      const between = m[2].trim().split(/[ \t]+/).filter((w) => w !== "");
      const verb = m[3];
      if (between.length === 0 && (verb === ":" || verb === "=") && ASSIGNMENT_KEYWORD.test(m[1])) continue;
      if (between.some((w) => ABOUT.test(w))) continue;
      const value2 = m[4].replace(/[.,;:)\]}]+$/, "");
      if (!isSecretValue(/^\d+$/.test(value2) ? value2 + "#" : value2, 6)) continue;
      const start = m.index + m[0].length - m[4].length;
      out.push({ start, end: start + value2.length, match: value2 });
    }
    return out;
  },
  fixtures: {
    positives: [
      "la password del server \xE8 Tr5x9!ab",
      "the admin password is Tr5x9!ab please rotate it",
      "utente: admin psw: Tr5x9!ab",
      "contrase\xF1a: Tr5x9!ab",
      "mot de passe : Tr5x9!ab",
      "Passwort: Tr5x9!ab",
      "a senha \xE9 Tr5x9!ab",
      "la password dell'utente admin \xE8: 84629173"
    ],
    negatives: [
      "the password is required",
      "password is incorrect, try again",
      "the password policy is 12 characters",
      "password reset link is https://example.com/reset/a1b2c3",
      "pwd is /home/user1/project",
      "password: Tr5x9!ab",
      // secret_assignment reports this one
      "passwords are stored hashed: 12 rounds",
      "the password field is #pwd-input1",
      "your password is <your-password>",
      "the password or passphrase associated with this #authcid."
      // "is" inside "this"
    ]
  }
};

// packages/engine/src/detectors/key-blocks.ts
var PGP_BEGIN = /-----BEGIN PGP PRIVATE KEY BLOCK-----/g;
var PGP_END = /-----END PGP PRIVATE KEY BLOCK-----/g;
var PEM_BEGIN = /-----BEGIN (?:[A-Z0-9]+ )?PRIVATE KEY-----/g;
var PEM_END = /-----END (?:[A-Z0-9]+ )?PRIVATE KEY-----/g;
var PUTTY_BEGIN = /PuTTY-User-Key-File-[1-3]: [^\r\n]{1,100}/g;
var PUTTY_END = /Private-MAC: [0-9a-fA-F]{40,64}/g;
var body = (lines, c) => Array.from({ length: lines }, () => c.repeat(64)).join("\n");
var pgpPrivateKey = {
  id: "pgp_private_key",
  label: "PGP private key block",
  severity: "critical",
  defaultEnabled: true,
  rationale: "A PGP private key signs and decrypts as you; anyone who reads it can impersonate you.",
  scan: (text) => armoredBlocks(text, PGP_BEGIN, PGP_END).map(({ start, end, match }) => ({ start, end, match })),
  fixtures: {
    positives: [
      `-----BEGIN PGP PRIVATE KEY BLOCK-----

${body(2, "l")}
=AbCd
-----END PGP PRIVATE KEY BLOCK-----`,
      `-----BEGIN PGP PRIVATE KEY BLOCK-----
Version: GnuPG v2

${body(2, "Q")}`
      // cut off before END
    ],
    negatives: [
      "-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nmQENBF\n-----END PGP PUBLIC KEY BLOCK-----",
      // public
      "paste your -----BEGIN PGP PRIVATE KEY BLOCK----- here",
      // a mention, no key material
      `-----BEGIN PGP PRIVATE KEY BLOCK-----
short
lines`
      // no line of key material
    ]
  }
};
var privateKeyPartial = {
  id: "private_key_partial",
  label: "Private key (cut off, no END line)",
  severity: "critical",
  defaultEnabled: true,
  rationale: "Part of a private key is still secret: the lines that were pasted can be enough to rebuild or recognise it.",
  // complete blocks are private_key's
  scan: (text) => armoredBlocks(text, PEM_BEGIN, PEM_END).filter((b) => !b.complete).map(({ start, end, match }) => ({ start, end, match })),
  fixtures: {
    positives: [
      `-----BEGIN RSA PRIVATE KEY-----
${body(2, "M")}`,
      `-----BEGIN OPENSSH PRIVATE KEY-----
${body(3, "b")}
b3BlbnNzaC1rZXk`,
      // cut off, and a whole key pasted after it: the whole one's END does not end the cut one
      `-----BEGIN RSA PRIVATE KEY-----
${body(2, "M")}
$ cat b.pem
-----BEGIN EC PRIVATE KEY-----
${body(1, "N")}
-----END EC PRIVATE KEY-----`
    ],
    negatives: [
      `-----BEGIN RSA PRIVATE KEY-----
${body(2, "M")}
-----END RSA PRIVATE KEY-----`,
      // whole: private_key's
      "the file starts with -----BEGIN RSA PRIVATE KEY----- and ends with the END line",
      // a mention
      `-----BEGIN PRIVATE KEY-----
not base64 at all`
    ]
  }
};
var puttyPrivateKey = {
  id: "putty_private_key",
  label: "PuTTY private key file",
  severity: "critical",
  defaultEnabled: true,
  rationale: "A PuTTY key file holds an SSH private key; anyone who reads it can log in as you.",
  scan: (text) => armoredBlocks(text, PUTTY_BEGIN, PUTTY_END).filter((b) => b.complete).map(({ start, end, match }) => ({ start, end, match })),
  fixtures: {
    positives: [
      `PuTTY-User-Key-File-3: ssh-ed25519
Encryption: none
Comment: me
Public-Lines: 1
${body(1, "A")}
Private-Lines: 1
${body(1, "B")}
Private-MAC: ${"f".repeat(64)}`,
      `PuTTY-User-Key-File-2: ssh-rsa
Encryption: none
Private-Lines: 1
${body(1, "C")}
Private-MAC: ${"0".repeat(40)}`
    ],
    negatives: [
      "PuTTY-User-Key-File-3: ssh-ed25519",
      // a header alone
      `PuTTY-User-Key-File-3: ssh-rsa
Private-MAC: short`,
      "save it as a PuTTY key file (.ppk)"
    ]
  }
};

// packages/engine/src/detectors/generated.ts
var RE_0 = new RegExp("\\b[0-9a-f]{32}-us\\d{1,2}(?!\\w)", "g");
var RE_1 = new RegExp("\\bkey-[0-9a-zA-Z]{32}(?!\\w)", "g");
var RE_2 = new RegExp("\\bNRAK-[A-Z0-9]{27}(?!\\w)", "g");
var RE_3 = new RegExp("\\bpypi-AgEI[A-Za-z0-9_-]{50,}(?!\\w)", "g");
var RE_4 = new RegExp("\\bdp\\.pt\\.[A-Za-z0-9]{43}(?!\\w)", "g");
var RE_5 = new RegExp("\\bglsa_[A-Za-z0-9]{32}_[a-f0-9]{8}(?!\\w)", "g");
var RE_6 = new RegExp("\\bdapi[0-9a-f]{32}(?!\\w)", "g");
var RE_7 = new RegExp("\\b\\d{8,10}:[A-Za-z0-9_-]{35}(?!\\w)", "g");
var RE_8 = new RegExp("\\bxkeysib-[a-f0-9]{64}-[A-Za-z0-9]{16}(?!\\w)", "g");
var RE_9 = new RegExp("\\bpscale_tkn_[A-Za-z0-9_-]{32,}(?!\\w)", "g");
var RE_10 = new RegExp("\\bsk-or-v1-[0-9a-f]{40,}(?!\\w)", "g");
var RE_11 = new RegExp("\\bgsk_[A-Za-z0-9]{52}(?!\\w)", "g");
var RE_12 = new RegExp("\\bpplx-[A-Za-z0-9]{40,}(?!\\w)", "g");
var RE_13 = new RegExp("\\br8_[A-Za-z0-9]{37}(?!\\w)", "g");
var RE_14 = new RegExp("\\bntn_[0-9A-Za-z]{40,}(?!\\w)", "g");
var RE_15 = new RegExp("\\b[MNO][A-Za-z0-9_-]{23,25}\\.[A-Za-z0-9_-]{6}\\.[A-Za-z0-9_-]{27,38}(?!\\w)", "g");
var RE_16 = new RegExp("\\bfigd_[0-9A-Za-z_.-]{40,}(?!\\w)", "g");
var RE_17 = new RegExp("\\bpat[0-9A-Za-z]{14}\\.[0-9A-Za-z_-]{40,}(?!\\w)", "g");
var RE_18 = new RegExp("\\b[A-Za-z0-9]{14}\\.atlasv1\\.[A-Za-z0-9_-]{60,}(?!\\w)", "g");
var RE_19 = new RegExp("\\bsl\\.[A-Za-z0-9_-]{130,}(?!\\w)", "g");
var RE_20 = new RegExp("\\bxai-[A-Za-z0-9]{80}(?!\\w)", "g");
var RE_21 = new RegExp("\\bFLWSECK[_-][0-9A-Za-z-]{20,}(?!\\w)", "g");
var RE_22 = new RegExp("\\brzp_(?:live|test)_[0-9A-Za-z]{14,}(?!\\w)", "g");
var RE_23 = new RegExp("\\bfw_[0-9A-Za-z]{24,}(?!\\w)", "g");
var RE_24 = new RegExp("\\bATATT3x[A-Za-z0-9_=+/.-]{150,}(?!\\w)", "g");
var RE_25 = new RegExp("\\btskey-(?:auth|api|client)-[A-Za-z0-9]{10,}-[A-Za-z0-9]{20,}(?!\\w)", "g");
var RE_26 = new RegExp("\\bre_(?=[A-Za-z0-9_]*\\d)[A-Za-z0-9_]{22,}(?!\\w)", "g");
var RE_27 = new RegExp("\\bhvs\\.[A-Za-z0-9._-]{90,120}(?!\\w)", "g");
var RE_28 = new RegExp("\\bdt0c01\\.[A-Za-z0-9_]{24}\\.[A-Za-z0-9_]{64}(?!\\w)", "g");
var RE_29 = new RegExp("\\btfp_[A-Za-z0-9._=-]{59}", "g");
var RE_30 = new RegExp("\\bpnu_[A-Za-z0-9_]{36}(?!\\w)", "g");
var RE_31 = new RegExp("\\brubygems_[a-f0-9_]{48}(?!\\w)", "g");
var RE_32 = new RegExp("\\bCLOJARS_[A-Za-z0-9_]{60}(?!\\w)", "g");
var RE_33 = new RegExp("\\bduffel_(?:test|live)_[A-Za-z0-9._=-]{43}", "g");
var RE_34 = new RegExp("\\bfio-u-[A-Za-z0-9._=-]{64}", "g");
var RE_35 = new RegExp("\\bshippo_(?:live|test)_[a-fA-F0-9_]{40}(?!\\w)", "g");
var RE_36 = new RegExp("\\bEZAK[A-Za-z0-9_]{54}(?!\\w)", "g");
var RE_37 = new RegExp("\\bLTAI[A-Za-z0-9_]{20}(?!\\w)", "g");
var RE_38 = new RegExp("\\bAGE-SECRET-KEY-1[QPZRY9X8GF2TVDW0S3JN54KHCE6MUA7L_]{58}(?!\\w)", "g");
var RE_39 = new RegExp("\\brdme_[a-z0-9_]{70}(?!\\w)", "g");
var RE_40 = new RegExp("\\bs-s4t2(?:ud|af)-[a-f0-9_]{64}(?!\\w)", "g");
var RE_41 = new RegExp("\\bEAA[MC][A-Za-z0-9_]{100,}(?!\\w)", "g");
var RE_42 = new RegExp("\\bsntryu_[a-f0-9_]{64}(?!\\w)", "g");
var RE_43 = new RegExp("\\b[5KL](?<![+/].)[1-9A-HJ-NP-Za-km-z]{50,51}(?![\\w+/])", "g");
var RE_44 = new RegExp("\\b9\\d{2}-[5-9]\\d-\\d{4}(?!\\w)", "g");
var RE_45 = new RegExp("\\b0x[a-fA-F0-9]{40}(?!\\w)", "g");
var RE_46 = new RegExp("\\bbc1[a-z0-9]{25,39}(?!\\w)", "g");
var RE_47 = new RegExp("\\+[1-9]\\d{7,14}(?!\\w)", "g");
var RE_48 = new RegExp("\\b[A-Z]{3}[ABCFGHLJPT][A-Z]\\d{4}[A-Z](?!\\w)", "g");
var RE_49 = new RegExp("\\b[A-CEGHJ-PR-TW-Z][A-CEGHJ-NPR-TW-Z]\\d{6}[A-D](?!\\w)", "g");
var RE_50 = new RegExp("\\bgl(?:dt|rt|rtr|cbt|ptt|ft|imt|agent|oas|soat|ffct)-[0-9A-Za-z_-]{20,}(?!\\w)", "g");
var RE_51 = new RegExp("\\bhttps://(?:(?:ptb|canary)\\.)?discord(?:app)?\\.com/api/(?:v\\d{1,2}/)?webhooks/\\d{17,20}/[A-Za-z0-9_-]{60,68}(?!\\w)", "g");
var RE_52 = new RegExp("\\bhttps://(?:[a-z0-9-]{1,63}\\.webhook\\.office\\.com/webhookb2|outlook\\.office(?:365)?\\.com/webhook)/[0-9a-f-]{36}@[0-9a-f-]{36}/IncomingWebhook/[0-9a-f]{32}/[0-9a-f-]{36}", "g");
var RE_53 = new RegExp("\\bpc(?:sk|key)_[A-Za-z0-9]{4,12}_[A-Za-z0-9]{32,}(?!\\w)", "g");
var RE_54 = new RegExp("\\bnf[pco]_[A-Za-z0-9]{30,}(?!\\w)", "g");
var RE_55 = new RegExp("\\b(?:ATBB[A-Za-z0-9_=.-]{28,}|ATCTT3x[A-Za-z0-9_=+/.-]{100,})(?!\\w)", "g");
var RE_56 = new RegExp("\\bHRKU-[A-Za-z0-9_-]{36,}(?!\\w)", "g");
var RE_57 = new RegExp("\\bglc_[A-Za-z0-9+/]{32,400}={0,2}", "g");
var RE_58 = new RegExp("\\bsntrys_eyJ[A-Za-z0-9+/=_-]{60,}", "g");
var RE_59 = new RegExp("\\b(?:ya29\\.[0-9A-Za-z_-]{30,}|1//0[0-9A-Za-z_-]{40,})(?!\\w)", "g");
var RE_60 = new RegExp("\\bAAAA[A-Za-z0-9_-]{7}:APA91b[A-Za-z0-9_-]{130,140}(?!\\w)", "g");
var RE_61 = new RegExp("\\bsk\\.eyJ[A-Za-z0-9_-]{50,}\\.[A-Za-z0-9_-]{20,}(?!\\w)", "g");
var RE_62 = new RegExp("\\baccess_token\\$production\\$[0-9a-z]{16}\\$[0-9a-f]{32}(?!\\w)", "g");
var RE_63 = new RegExp("\\bSharedAccessKey=[A-Za-z0-9+/]{43}=", "g");
var RE_64 = new RegExp("\\bsecret_[A-Za-z0-9]{43}(?!\\w)", "g");
var RE_65 = new RegExp("\\bsk-[a-f0-9]{32}(?!\\w)", "g");
var RE_66 = new RegExp("\\bhttps://hooks\\.slack\\.com/(?:services|workflows|triggers)/T[A-Z0-9]{6,12}/[A-Z0-9]{6,14}/[A-Za-z0-9]{20,}", "g");
var RE_67 = new RegExp("\\blsv2_(?:pt|sk)_[a-f0-9]{32}_[a-f0-9]{10}(?!\\w)", "g");
var RE_68 = new RegExp("\\b(?:sbp_(?:v0_)?[a-f0-9]{40}|sb_secret_[A-Za-z0-9_-]{20,})(?!\\w)", "g");
var RE_69 = new RegExp("\\bdckr_(?:pat|oat)_[A-Za-z0-9_-]{27,}(?!\\w)", "g");
var RE_70 = new RegExp("\\bdp\\.(?:st(?:\\.[a-z0-9_-]{2,35})?|sa|ct|scim|audit)\\.[A-Za-z0-9]{40,44}(?!\\w)", "g");
var RE_71 = new RegExp("\\bops_eyJ[A-Za-z0-9+/=_-]{100,}", "g");
var RE_72 = new RegExp("\\bvc[pi]_[A-Za-z0-9]{24,}(?!\\w)", "g");
var generated = [
  {
    id: "mailchimp_key",
    label: "Mailchimp API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_0, text),
    fixtures: { positives: ["a".repeat(32) + "-us1", "f".repeat(32) + "-us20"], negatives: ["abcd-us1", "a".repeat(32) + "-usX", "not a mailchimp key"] }
  },
  {
    id: "mailgun_key",
    label: "Mailgun API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_1, text),
    fixtures: { positives: ["key-" + "a".repeat(32), "key-" + "A".repeat(32)], negatives: ["key-tooshort", "a keyword here", "key-" + "a".repeat(31)] }
  },
  {
    id: "newrelic_key",
    label: "New Relic user key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_2, text),
    fixtures: { positives: ["NRAK-" + "A".repeat(27), "NRAK-" + "0".repeat(27)], negatives: ["NRAK-short", "nrak-" + "A".repeat(27), "just some text"] }
  },
  {
    id: "pypi_token",
    label: "PyPI upload token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_3, text),
    fixtures: { positives: ["pypi-AgEI" + "a".repeat(50), "pypi-AgEI" + "A".repeat(60)], negatives: ["pypi-short", "pypi-XXXX" + "a".repeat(50), "a pypi package"] }
  },
  {
    id: "doppler_token",
    label: "Doppler personal token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_4, text),
    fixtures: { positives: ["dp.pt." + "a".repeat(43), "dp.pt." + "A".repeat(43)], negatives: ["dp.pt.short", "dp.sa." + "a".repeat(43), "doppler config"] }
  },
  {
    id: "grafana_token",
    label: "Grafana service account token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_5, text),
    fixtures: { positives: ["glsa_" + "a".repeat(32) + "_" + "0".repeat(8), "glsa_" + "A".repeat(32) + "_" + "f".repeat(8)], negatives: ["glsa_short", "glsa_" + "a".repeat(32) + "_xyz", "grafana dashboard"] }
  },
  {
    id: "databricks_token",
    label: "Databricks token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_6, text),
    fixtures: { positives: ["dapi" + "a".repeat(32), "dapi" + "0".repeat(32)], negatives: ["dapishort", "dapi" + "g".repeat(32), "a databricks notebook"] }
  },
  {
    id: "telegram_bot_token",
    label: "Telegram bot token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_7, text),
    fixtures: { positives: ["1".repeat(9) + ":" + "a".repeat(35), "0".repeat(10) + ":" + "A".repeat(35)], negatives: ["123:abc", "1".repeat(9) + ":" + "a".repeat(34), "a telegram message"] }
  },
  {
    id: "brevo_key",
    label: "Brevo (Sendinblue) API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_8, text),
    fixtures: { positives: ["xkeysib-" + "a".repeat(64) + "-" + "A".repeat(16), "xkeysib-" + "0".repeat(64) + "-" + "b".repeat(16)], negatives: ["xkeysib-short", "xkeysib-" + "a".repeat(64) + "-short", "a brevo email"] }
  },
  {
    id: "planetscale_token",
    label: "PlanetScale password token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_9, text),
    fixtures: { positives: ["pscale_tkn_" + "a".repeat(32), "pscale_tkn_" + "A".repeat(40)], negatives: ["pscale_tkn_short", "pscale_pw_" + "a".repeat(32), "a planetscale db"] }
  },
  {
    id: "openrouter_key",
    label: "OpenRouter API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_10, text),
    fixtures: { positives: ["sk-or-v1-" + "a".repeat(40), "sk-or-v1-" + "0".repeat(50)], negatives: ["sk-or-v1-short", "sk-or-v2-" + "a".repeat(40), "an openrouter model"] }
  },
  {
    id: "groq_key",
    label: "Groq API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_11, text),
    fixtures: { positives: ["gsk_" + "a".repeat(52), "gsk_" + "A".repeat(52)], negatives: ["gsk_short", "gsk_" + "a".repeat(51), "a groq request"] }
  },
  {
    id: "perplexity_key",
    label: "Perplexity API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_12, text),
    fixtures: { positives: ["pplx-" + "a".repeat(48), "pplx-" + "A".repeat(40)], negatives: ["pplx-short", "pplx-" + "a".repeat(39), "a perplexity search"] }
  },
  {
    id: "replicate_token",
    label: "Replicate API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_13, text),
    fixtures: { positives: ["r8_" + "a".repeat(37), "r8_" + "A".repeat(37)], negatives: ["r8_short", "r8_" + "a".repeat(36), "a replicate model"] }
  },
  {
    id: "notion_token",
    label: "Notion integration token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_14, text),
    fixtures: { positives: ["ntn_" + "a".repeat(46), "ntn_" + "A".repeat(40)], negatives: ["ntn_short", "ntn_" + "a".repeat(39), "a notion page"] }
  },
  {
    id: "discord_bot_token",
    label: "Discord bot token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_15, text),
    fixtures: { positives: ["M" + "a".repeat(23) + "." + "a".repeat(6) + "." + "a".repeat(27), "N" + "A".repeat(25) + "." + "A".repeat(6) + "." + "A".repeat(38)], negatives: ["M" + "a".repeat(10) + "." + "a".repeat(6) + "." + "a".repeat(27), "X" + "a".repeat(23) + "." + "a".repeat(6) + "." + "a".repeat(27), "a discord server"] }
  },
  {
    id: "figma_token",
    label: "Figma personal access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_16, text),
    fixtures: { positives: ["figd_" + "a".repeat(20) + "." + "b".repeat(20), "figd_" + "A".repeat(24) + "." + "B".repeat(24)], negatives: ["figd_short", "figx_" + "a".repeat(40), "a figma file"] }
  },
  {
    id: "airtable_pat",
    label: "Airtable personal access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_17, text),
    fixtures: { positives: ["pat" + "a".repeat(14) + "." + "b".repeat(20) + "-" + "c".repeat(20), "pat" + "A".repeat(14) + "." + "0".repeat(20) + "_" + "1".repeat(20)], negatives: ["pat" + "a".repeat(14) + ".short", "patshort", "a patch file"] }
  },
  {
    id: "terraform_cloud_token",
    label: "Terraform Cloud API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_18, text),
    fixtures: { positives: ["a".repeat(14) + ".atlasv1." + "b".repeat(60), "A".repeat(14) + ".atlasv1." + "0".repeat(70)], negatives: ["a".repeat(14) + ".atlasv2." + "b".repeat(60), "short.atlasv1.short", "a terraform plan"] }
  },
  {
    id: "dropbox_token",
    label: "Dropbox access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_19, text),
    fixtures: { positives: ["sl." + "a".repeat(130), "sl." + "A".repeat(140)], negatives: ["sl.short", "sl_" + "a".repeat(130), "a slack message"] }
  },
  {
    id: "xai_key",
    label: "xAI (Grok) API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_20, text),
    fixtures: { positives: ["xai-" + "a".repeat(80), "xai-" + "A".repeat(80)], negatives: ["xai-short", "xai-" + "a".repeat(79), "an xai model"] }
  },
  {
    id: "flutterwave_secret",
    label: "Flutterwave secret key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_21, text),
    fixtures: { positives: ["FLWSECK-" + "a".repeat(32), "FLWSECK_TEST-" + "A".repeat(24)], negatives: ["FLWSECK-short", "FLWPUBK-" + "a".repeat(32), "a flutterwave payment"] }
  },
  {
    id: "razorpay_key",
    label: "Razorpay API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_22, text),
    fixtures: { positives: ["rzp_live_" + "a".repeat(14), "rzp_test_" + "A".repeat(18)], negatives: ["rzp_live_short", "rzp_prod_" + "a".repeat(14), "a razorpay order"] }
  },
  {
    id: "fireworks_key",
    label: "Fireworks AI API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_23, text),
    fixtures: { positives: ["fw_" + "a".repeat(24), "fw_" + "A".repeat(30)], negatives: ["fw_short", "fwd_" + "a".repeat(24), "a firmware update"] }
  },
  {
    id: "atlassian_token",
    label: "Atlassian API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_24, text),
    fixtures: { positives: ["ATATT3xFfGF0" + "a".repeat(150), "ATATT3x" + "A".repeat(180)], negatives: ["ATATT3x_short", "ATATTshort", "an atlassian ticket"] }
  },
  {
    id: "tailscale_key",
    label: "Tailscale auth key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_25, text),
    fixtures: { positives: ["tskey-auth-" + "a".repeat(12) + "-" + "b".repeat(40), "tskey-api-" + "A".repeat(16) + "-" + "0".repeat(30)], negatives: ["tskey-auth-short", "tskey-xxxx-" + "a".repeat(12) + "-" + "b".repeat(40), "a tailscale node"] }
  },
  {
    id: "resend_key",
    label: "Resend API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_26, text),
    fixtures: { positives: ["re_" + "a".repeat(10) + "1" + "a".repeat(12), "re_" + "b".repeat(12) + "2" + "b".repeat(12)], negatives: ["re_render_component_wrapper_factory", "re_short", "a resend email"] }
  },
  {
    id: "hashicorp_vault_token",
    label: "HashiCorp Vault service token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_27, text),
    fixtures: { positives: ["hvs." + "a".repeat(44) + "." + "a".repeat(45), "hvs." + "b".repeat(54) + "." + "b".repeat(55)], negatives: ["hvs.short", "hvx." + "a".repeat(90), "a vault token"] }
  },
  {
    id: "dynatrace_token",
    label: "Dynatrace API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_28, text),
    fixtures: { positives: ["dt0c01." + "a".repeat(11) + "_" + "a".repeat(12) + "." + "b".repeat(31) + "_" + "b".repeat(32), "dt0c01." + "c".repeat(11) + "_" + "c".repeat(12) + "." + "d".repeat(31) + "_" + "d".repeat(32)], negatives: ["dt0c01." + "a".repeat(24) + ".short", "dt0c02." + "a".repeat(11) + "_" + "a".repeat(12) + "." + "b".repeat(31) + "_" + "b".repeat(32), "a dynatrace token"] }
  },
  {
    id: "typeform_token",
    label: "Typeform API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_29, text),
    fixtures: { positives: ["tfp_" + "A".repeat(59), "tfp_" + "B".repeat(59)], negatives: ["tfp_short", "tfx_" + "A".repeat(59), "a typeform survey"] }
  },
  {
    id: "prefect_token",
    label: "Prefect API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_30, text),
    fixtures: { positives: ["pnu_" + "a".repeat(17) + "_" + "a".repeat(18), "pnu_" + "b".repeat(17) + "_" + "b".repeat(18)], negatives: ["pnu_short", "pnx_" + "a".repeat(36), "a prefect flow"] }
  },
  {
    id: "rubygems_token",
    label: "RubyGems API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_31, text),
    fixtures: { positives: ["rubygems_" + "a".repeat(23) + "_" + "a".repeat(24), "rubygems_" + "b".repeat(23) + "_" + "b".repeat(24)], negatives: ["rubygems_short", "rubygemx_" + "a".repeat(48), "a ruby gem"] }
  },
  {
    id: "clojars_token",
    label: "Clojars API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_32, text),
    fixtures: { positives: ["CLOJARS_" + "a".repeat(29) + "_" + "a".repeat(30), "CLOJARS_" + "b".repeat(29) + "_" + "b".repeat(30)], negatives: ["CLOJARS_short", "CLOJARX_" + "a".repeat(60), "a clojure lib"] }
  },
  {
    id: "duffel_token",
    label: "Duffel API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_33, text),
    fixtures: { positives: ["duffel_test_" + "a".repeat(21) + "." + "a".repeat(21), "duffel_live_" + "b".repeat(21) + "." + "b".repeat(21)], negatives: ["duffel_test_short", "duffel_prod_" + "a".repeat(43), "a duffel booking"] }
  },
  {
    id: "frameio_token",
    label: "Frame.io API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_34, text),
    fixtures: { positives: ["fio-u-" + "a".repeat(31) + "." + "a".repeat(32), "fio-u-" + "b".repeat(31) + "." + "b".repeat(32)], negatives: ["fio-u-short", "fio-x-" + "a".repeat(64), "a frame io asset"] }
  },
  {
    id: "shippo_token",
    label: "Shippo API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_35, text),
    fixtures: { positives: ["shippo_live_" + "a".repeat(19) + "_" + "a".repeat(20), "shippo_test_" + "b".repeat(19) + "_" + "b".repeat(20)], negatives: ["shippo_live_short", "shippo_prod_" + "a".repeat(40), "a shippo label"] }
  },
  {
    id: "easypost_token",
    label: "EasyPost API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_36, text),
    fixtures: { positives: ["EZAK" + "a".repeat(26) + "_" + "a".repeat(27), "EZAK" + "b".repeat(26) + "_" + "b".repeat(27)], negatives: ["EZAKshort", "EZAX" + "a".repeat(54), "an easypost shipment"] }
  },
  {
    id: "alibaba_access_key",
    label: "Alibaba Cloud AccessKey ID",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_37, text),
    fixtures: { positives: ["LTAI" + "a".repeat(9) + "_" + "a".repeat(10), "LTAI" + "b".repeat(9) + "_" + "b".repeat(10)], negatives: ["LTAIshort", "LTAX" + "a".repeat(20), "an alibaba account"] }
  },
  {
    id: "age_secret_key",
    label: "age secret key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_38, text),
    fixtures: { positives: ["AGE-SECRET-KEY-1" + "Q".repeat(28) + "_" + "Q".repeat(29), "AGE-SECRET-KEY-1" + "A".repeat(28) + "_" + "A".repeat(29)], negatives: ["AGE-SECRET-KEY-1" + "Q".repeat(57), "AGE-PUBLIC-KEY-1" + "Q".repeat(58), "an age identity"] }
  },
  {
    id: "readme_token",
    label: "ReadMe API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_39, text),
    fixtures: { positives: ["rdme_" + "a".repeat(34) + "_" + "a".repeat(35), "rdme_" + "b".repeat(34) + "_" + "b".repeat(35)], negatives: ["rdme_short", "rdmx_" + "a".repeat(70), "a readme file"] }
  },
  {
    id: "intra42_secret",
    label: "Intra42 client secret",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_40, text),
    fixtures: { positives: ["s-s4t2ud-" + "a".repeat(31) + "_" + "a".repeat(32), "s-s4t2af-" + "b".repeat(31) + "_" + "b".repeat(32)], negatives: ["s-s4t2ud-short", "s-s4t2xx-" + "a".repeat(64), "an intra42 app"] }
  },
  {
    id: "facebook_token",
    label: "Facebook access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_41, text),
    fixtures: { positives: ["EAAM" + "a".repeat(50) + "_" + "a".repeat(50), "EAAC" + "b".repeat(55) + "_" + "b".repeat(55)], negatives: ["EAAM" + "a".repeat(99), "EAAX" + "a".repeat(100), "a facebook post"] }
  },
  {
    id: "sentry_user_token",
    label: "Sentry user token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_42, text),
    fixtures: { positives: ["sntryu_" + "a".repeat(31) + "_" + "a".repeat(32), "sntryu_" + "b".repeat(31) + "_" + "b".repeat(32)], negatives: ["sntryu_short", "sntryx_" + "a".repeat(64), "a sentry issue"] }
  },
  {
    id: "bitcoin_wif_key",
    label: "Bitcoin private key (WIF)",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_43, text),
    fixtures: { positives: ["5" + "a".repeat(50), "K" + "b".repeat(51)], negatives: ["5" + "a".repeat(49), "0" + "a".repeat(50), "a bitcoin wallet", "MIIBIjAN+K" + "b".repeat(51) + "/AgMBAAE", "K" + "b".repeat(51) + "+AgMB/x"] }
  },
  {
    id: "us_itin",
    label: "US Individual Taxpayer Identification Number",
    severity: "warning",
    defaultEnabled: false,
    scan: (text) => matchAll(RE_44, text),
    fixtures: { positives: ["912-70-1234", "999-95-6789"], negatives: ["912-40-1234", "123-70-1234", "an itin value"] }
  },
  {
    id: "ethereum_address",
    label: "Ethereum address",
    severity: "warning",
    defaultEnabled: false,
    scan: (text) => matchAll(RE_45, text),
    fixtures: { positives: ["0x" + "a".repeat(40), "0x" + "A".repeat(40)], negatives: ["0x" + "a".repeat(39), "0x" + "g".repeat(40), "a wallet address"] }
  },
  {
    id: "bitcoin_address",
    label: "Bitcoin address (bech32)",
    severity: "warning",
    defaultEnabled: false,
    scan: (text) => matchAll(RE_46, text),
    fixtures: { positives: ["bc1" + "a".repeat(30), "bc1" + "q".repeat(25)], negatives: ["bc1short", "bc2" + "a".repeat(30), "a bitcoin address"] }
  },
  {
    id: "phone_e164",
    label: "Phone number (E.164)",
    severity: "warning",
    defaultEnabled: false,
    scan: (text) => matchAll(RE_47, text),
    fixtures: { positives: ["+14155552671", "+919876543210"], negatives: ["+0123456789", "4155552671", "call us anytime"] }
  },
  {
    id: "india_pan",
    label: "India PAN",
    severity: "warning",
    defaultEnabled: false,
    scan: (text) => matchAll(RE_48, text),
    fixtures: { positives: ["ABCPE1234F", "AAAPA0000A"], negatives: ["ABCDE1234F", "ABCPE12345", "a pan card"] }
  },
  {
    id: "uk_nino",
    label: "UK National Insurance number",
    severity: "warning",
    defaultEnabled: false,
    scan: (text) => matchAll(RE_49, text),
    fixtures: { positives: ["AB123456C", "JG567890A"], negatives: ["DA123456C", "AB123456E", "a nino value"] }
  },
  {
    id: "gitlab_token",
    label: "GitLab token (deploy, runner, CI job, trigger, feed, OAuth, agent)",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_50, text),
    fixtures: { positives: ["gldt-" + "a".repeat(20), "glrt-" + "A".repeat(24), "glcbt-64_" + "a".repeat(20), "glagent-" + "b".repeat(40)], negatives: ["gldt-short", "glxx-" + "a".repeat(20), "a gitlab runner"] }
  },
  {
    id: "discord_webhook",
    label: "Discord webhook URL",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_51, text),
    fixtures: { positives: ["https://discord.com/api/webhooks/" + "1".repeat(18) + "/" + "a".repeat(68), "https://discordapp.com/api/webhooks/" + "9".repeat(19) + "/" + "B".repeat(64)], negatives: ["https://discord.com/api/webhooks/" + "1".repeat(18) + "/short", "https://discord.com/channels/" + "1".repeat(18), "a discord webhook"] }
  },
  {
    id: "teams_webhook",
    label: "Microsoft Teams incoming webhook URL",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_52, text),
    fixtures: { positives: ["https://corp.webhook.office.com/webhookb2/" + "a".repeat(8) + "-" + "a".repeat(4) + "-" + "a".repeat(4) + "-" + "a".repeat(4) + "-" + "a".repeat(12) + "@" + "b".repeat(8) + "-" + "b".repeat(4) + "-" + "b".repeat(4) + "-" + "b".repeat(4) + "-" + "b".repeat(12) + "/IncomingWebhook/" + "c".repeat(32) + "/" + "d".repeat(8) + "-" + "d".repeat(4) + "-" + "d".repeat(4) + "-" + "d".repeat(4) + "-" + "d".repeat(12), "https://outlook.office.com/webhook/" + "a".repeat(8) + "-" + "a".repeat(4) + "-" + "a".repeat(4) + "-" + "a".repeat(4) + "-" + "a".repeat(12) + "@" + "b".repeat(8) + "-" + "b".repeat(4) + "-" + "b".repeat(4) + "-" + "b".repeat(4) + "-" + "b".repeat(12) + "/IncomingWebhook/" + "0".repeat(32) + "/" + "d".repeat(8) + "-" + "d".repeat(4) + "-" + "d".repeat(4) + "-" + "d".repeat(4) + "-" + "d".repeat(12)], negatives: ["https://corp.webhook.office.com/webhookb2/short", "https://outlook.office.com/mail", "a teams webhook"] }
  },
  {
    id: "pinecone_key",
    label: "Pinecone API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_53, text),
    fixtures: { positives: ["pcsk_" + "a".repeat(6) + "_" + "B".repeat(64), "pckey_" + "a".repeat(8) + "_" + "c".repeat(40)], negatives: ["pcsk_short", "pcsk_" + "a".repeat(6) + "_" + "b".repeat(20), "a pinecone index"] }
  },
  {
    id: "netlify_token",
    label: "Netlify access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_54, text),
    fixtures: { positives: ["nfp_" + "a".repeat(36), "nfc_" + "B".repeat(40)], negatives: ["nfp_short", "nfx_" + "a".repeat(36), "a netlify site"] }
  },
  {
    id: "bitbucket_token",
    label: "Bitbucket app password or access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_55, text),
    fixtures: { positives: ["ATBB" + "a".repeat(32), "ATCTT3x" + "B".repeat(180)], negatives: ["ATBBshort", "ATCTT3x" + "a".repeat(50), "a bitbucket repo"] }
  },
  {
    id: "heroku_token",
    label: "Heroku OAuth access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_56, text),
    fixtures: { positives: ["HRKU-" + "a".repeat(8) + "-" + "a".repeat(4) + "-" + "a".repeat(4) + "-" + "a".repeat(4) + "-" + "a".repeat(12), "HRKU-" + "A".repeat(60)], negatives: ["HRKU-short", "HRKX-" + "a".repeat(36), "a heroku app"] }
  },
  {
    id: "grafana_cloud_token",
    label: "Grafana Cloud API token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_57, text),
    fixtures: { positives: ["glc_" + "a".repeat(80), "glc_" + "B".repeat(40) + "=="], negatives: ["glc_short", "glx_" + "a".repeat(80), "a grafana panel"] }
  },
  {
    id: "sentry_org_token",
    label: "Sentry organization auth token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_58, text),
    fixtures: { positives: ["sntrys_eyJ" + "a".repeat(80), "sntrys_eyJ" + "B".repeat(150) + "_" + "c".repeat(43)], negatives: ["sntrys_short", "sntrys_abc" + "a".repeat(80), "a sentry event"] }
  },
  {
    id: "google_oauth_token",
    label: "Google OAuth access or refresh token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_59, text),
    fixtures: { positives: ["ya29." + "a".repeat(40), "ya29.a0" + "A".repeat(120), "1//0" + "g".repeat(60)], negatives: ["ya29.short", "ya30." + "a".repeat(40), "x = 1//0"] }
  },
  {
    id: "firebase_fcm_key",
    label: "Firebase Cloud Messaging server key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_60, text),
    fixtures: { positives: ["AAAA" + "a".repeat(7) + ":APA91b" + "B".repeat(134), "AAAA" + "c".repeat(7) + ":APA91b" + "d".repeat(140)], negatives: ["AAAA" + "a".repeat(7) + ":APA91bshort", "AAAA" + "a".repeat(7) + ":XYZ91b" + "B".repeat(134), "a firebase app"] }
  },
  {
    id: "mapbox_secret_token",
    label: "Mapbox secret token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_61, text),
    fixtures: { positives: ["sk.eyJ" + "a".repeat(60) + "." + "b".repeat(22), "sk.eyJ" + "A".repeat(80) + "." + "B".repeat(30)], negatives: ["pk.eyJ" + "a".repeat(60) + "." + "b".repeat(22), "sk.eyJ" + "a".repeat(60), "a mapbox style"] }
  },
  {
    id: "braintree_token",
    label: "Braintree / PayPal production access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_62, text),
    fixtures: { positives: ["access_token$production$" + "a".repeat(16) + "$" + "b".repeat(32), "access_token$production$" + "0".repeat(16) + "$" + "f".repeat(32)], negatives: ["access_token$sandbox$" + "a".repeat(16) + "$" + "b".repeat(32), "access_token$production$short", "a paypal token"] }
  },
  {
    id: "azure_sas_key",
    label: "Azure shared access key (Service Bus, Event Hubs, IoT Hub)",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_63, text),
    fixtures: { positives: ["SharedAccessKey=" + "a".repeat(43) + "=", "Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=" + "B".repeat(43) + "="], negatives: ["SharedAccessKey=short", "SharedAccessKeyName=RootManageSharedAccessKey", "an azure key"] }
  },
  {
    id: "notion_legacy_token",
    label: "Notion integration token (legacy)",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_64, text),
    fixtures: { positives: ["secret_" + "a".repeat(43), "secret_" + "Z".repeat(43)], negatives: ["secret_" + "a".repeat(42), "secret_short", "top secret"] }
  },
  {
    id: "deepseek_key",
    label: "DeepSeek API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_65, text),
    fixtures: { positives: ["sk-" + "a".repeat(32), "sk-" + "0".repeat(32)], negatives: ["sk-" + "a".repeat(31), "sk-" + "a".repeat(33), "sk-" + "g".repeat(32)] }
  },
  {
    id: "slack_webhook",
    label: "Slack incoming webhook URL",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_66, text),
    fixtures: { positives: ["https://hooks.slack.com/services/T" + "A".repeat(8) + "/B" + "A".repeat(10) + "/" + "a".repeat(24), "https://hooks.slack.com/workflows/T" + "0".repeat(9) + "/A" + "0".repeat(10) + "/" + "a".repeat(30)], negatives: ["https://hooks.slack.com/services/T" + "A".repeat(8) + "/B" + "A".repeat(10) + "/short", "https://api.slack.com/apps", "a slack webhook"] }
  },
  {
    id: "langsmith_key",
    label: "LangSmith API key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_67, text),
    fixtures: { positives: ["lsv2_pt_" + "a".repeat(32) + "_" + "b".repeat(10), "lsv2_sk_" + "0".repeat(32) + "_" + "f".repeat(10)], negatives: ["lsv2_pt_short", "lsv2_xx_" + "a".repeat(32) + "_" + "b".repeat(10), "a langsmith trace"] }
  },
  {
    id: "supabase_key",
    label: "Supabase access token or secret key",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_68, text),
    fixtures: { positives: ["sbp_" + "a".repeat(40), "sbp_v0_" + "0".repeat(40), "sb_secret_" + "A".repeat(22) + "_" + "b".repeat(8)], negatives: ["sbp_" + "a".repeat(39), "sb_publishable_" + "a".repeat(30), "a supabase project"] }
  },
  {
    id: "dockerhub_token",
    label: "Docker Hub access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_69, text),
    fixtures: { positives: ["dckr_pat_" + "a".repeat(27), "dckr_oat_" + "B".repeat(32)], negatives: ["dckr_pat_short", "dckr_xxx_" + "a".repeat(27), "a docker image"] }
  },
  {
    id: "doppler_service_token",
    label: "Doppler service, CLI or SCIM token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_70, text),
    fixtures: { positives: ["dp.st.prd." + "a".repeat(43), "dp.sa." + "A".repeat(43), "dp.ct." + "b".repeat(40)], negatives: ["dp.st.short", "dp.xx." + "a".repeat(43), "doppler cli"] }
  },
  {
    id: "onepassword_service_token",
    label: "1Password service account token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_71, text),
    fixtures: { positives: ["ops_eyJ" + "a".repeat(120), "ops_eyJ" + "B".repeat(300)], negatives: ["ops_eyJshort", "ops_abc" + "a".repeat(120), "devops team"] }
  },
  {
    id: "vercel_token",
    label: "Vercel access token",
    severity: "critical",
    defaultEnabled: true,
    scan: (text) => matchAll(RE_72, text),
    fixtures: { positives: ["vcp_" + "a".repeat(24) + "0".repeat(8), "vci_" + "A".repeat(56)], negatives: ["vcp_short", "vcx_" + "a".repeat(30), "a vercel project"] }
  }
];

// packages/engine/src/detectors/switzerland.ts
var AHV = /(?<!\d)756(?:[ .\u00a0]?\d){10}(?!\d)/g;
function ean13Valid(d) {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += (d.charCodeAt(i) - 48) * (i % 2 === 0 ? 1 : 3);
  return (10 - sum % 10) % 10 === d.charCodeAt(12) - 48;
}
var swissAhv = {
  id: "swiss_ahv",
  label: "Swiss social security number (AHV/AVS)",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A checksum-valid AHV/AVS number identifies one insured person for life; it is personal data.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(AHV)) {
      if (ean13Valid(m[0].replace(/[ .\u00a0]/g, ""))) out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
    }
    return out;
  },
  fixtures: {
    positives: ["AHV-Nr.: 756.1234.5678.97", "7561234567897", "numero AVS 756 1234 5678 97", "AHV 756.1234.5678 97"],
    negatives: ["756.1234.5678.98", "Bestellung 7561234 vom 12.03.", "17561234567897", "756.1234.5678.9"]
  }
};
var UID = /\bCHE[- \u00a0]?(\d{3})([. \u00a0]?)(\d{3})\2(\d{3})(?!\d)/g;
var UID_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4];
function uidValid(nine) {
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += (nine.charCodeAt(i) - 48) * UID_WEIGHTS[i];
  const check = 11 - sum % 11;
  return check !== 10 && (check === 11 ? 0 : check) === nine.charCodeAt(8) - 48;
}
var swissUid = {
  id: "swiss_uid",
  label: "Swiss business identification number (UID)",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A checksum-valid UID names one company; for a sole proprietorship it names a person.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(UID)) {
      if (uidValid(m[1] + m[3] + m[4])) out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
    }
    return out;
  },
  fixtures: {
    positives: ["CHE-116.281.710", "UID CHE116281710", "CHE 116 281 710 MWST", "IDE CHE-116.281.710 TVA"],
    negatives: ["CHE-123.456.789", "CHE-116.281.711", "CHE-116.281.7101", "CHE-116 281.710"]
  }
};
var DE_WORD = "(?:[Ss]tra(?:ss|\xDF)e|[Ss]tr\\.|[Gg]asse|[Ww]eg|[Pp]latz|[Aa]llee|[Qq]uai|[Rr]ing|[Rr]ain|[Gg]raben|[Hh]alde|[Ss]teig)";
var DE_STREET = `(?:\\p{Lu}[\\p{Ll}-]+[ \\u00a0])?\\p{Lu}[\\p{L}-]*${DE_WORD}`;
var PARTICLE = "(?:della|delle|dello|dei|degli|del|di|da|dal|al|alla|san|santa|de|du|des|la|le|les|d'|l')";
var NAME_WORDS = `(?:(?:\\p{Lu}[\\p{L}'.-]*|${PARTICLE})[ \\u00a0]+){1,5}`;
var IT_FR_STREET = `(?:Via|Viale|Vicolo|Piazza|Piazzale|Piazzetta|Corso|Largo|Contrada|Salita|Riva|Lungolago|Rue|Avenue|Av\\.|Chemin|Ch\\.|Route|Rte|Place|Boulevard|Quai|Impasse|All\xE9e|Ruelle)[ \\u00a0]+${NAME_WORDS}`;
var BOX = "(?:Postfach|Case postale|Casella postale|P\\.?O\\.? Box)[ \\u00a0]+";
var NUMBER = "\\d{1,4}[a-z]?(?:[ \\u00a0]?[-/][ \\u00a0]?\\d{1,4}[a-z]?)?";
var TOWN_WORD = "\\p{Lu}[\\p{L}'-]*";
var TOWN_START = "(?:(?:St|Ste|Sta)\\.[ \\u00a0]?|(?:Sankt|Bad|La|Le|Les|Val|San|Santa|Monte)[ \\u00a0])";
var TOWN = `${TOWN_START}?${TOWN_WORD}(?:[ \\u00a0](?:am|an der|bei|im|ob|sur|sous|sul)[ \\u00a0]${TOWN_WORD})?`;
var POSTCODE = `(?:,[ \\u00a0]*|[ \\u00a0]*\\r?\\n[ \\u00a0]*)(?:(?:CH|LI|FL|D|A)-)?\\d{4,5}[ \\u00a0]+${TOWN}`;
var STREET_ADDRESS = new RegExp(
  `(?<![\\p{L}\\d])(?:${DE_STREET}[ \\u00a0]|${IT_FR_STREET}|${BOX})${NUMBER}(?![\\p{L}\\d])(?:${POSTCODE})?`,
  "gu"
);
var streetAddress = {
  id: "street_address",
  label: "Street address",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A street and house number locate a home or an office; with a name next to them they are personal data.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(STREET_ADDRESS)) out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
    return out;
  },
  fixtures: {
    positives: [
      "Lieferadresse: Bahnhofstrasse 12, 8001 Z\xFCrich",
      "Seefeldstrasse 5\n8008 Z\xFCrich",
      "Via Nassa 5, 6900 Lugano",
      "Rue du March\xE9 10, CH-1204 Gen\xE8ve",
      "Postfach 1234, 8021 Z\xFCrich",
      "Hauptstra\xDFe 5",
      "Bahnhofstrasse 105, 9000 St. Gallen",
      "Seestrasse 3, 8260 Stein am Rhein."
    ],
    negatives: ["an der Bahnhofstrasse gibt es viele L\xE4den", "Treffen in 8001 Z\xFCrich", "Die Hauptstrasse ist 3 Wochen gesperrt", "Via email ti mando 3 file"]
  }
};

// packages/engine/src/detectors/dach-phone.ts
var S = "[ ./\\u00a0-]?";
var NOT_BEFORE = "(?<![\\w+./-])";
var NOT_AFTER = "(?![\\w-]|[./]\\d)";
var CC = (code) => `(?:\\+|00)${code}[ \\u00a0]?(?:\\(0\\)[ \\u00a0]?)?`;
var INTERNATIONAL = new RegExp(
  NOT_BEFORE + `(?:${CC("41")}[1-9]\\d(?:${S}\\d){7}|${CC("423")}[2-9](?:${S}\\d){6}|${CC("49")}[1-9](?:${S}\\d){5,12}|${CC("43")}[1-9](?:${S}\\d){3,12})` + NOT_AFTER,
  "g"
);
var SWISS_GROUPED = new RegExp(`${NOT_BEFORE}0[2-9]\\d[ /\\u00a0.]\\d{3}[ .\\u00a0]\\d{2}[ .\\u00a0]\\d{2}${NOT_AFTER}`, "g");
var MOBILE2 = new RegExp(`${NOT_BEFORE}0(?:1[5-7]\\d{1,2}|6[5-9]\\d)[ ./\\u00a0-]?\\d{3,4}(?:[ \\u00a0-]?\\d{3,5})?${NOT_AFTER}`, "g");
var NATIONAL = new RegExp(`${NOT_BEFORE}0[1-9]\\d{0,4}(?:${S}\\d){4,10}${NOT_AFTER}`, "g");
var PHONE_WORDS = /\b(?:tel|tél|telefon|telefono|téléphone|telephone|phone|fon|fax|mobil|mobile|handy|natel|cell|cellulare|cellphone|rufnummer|durchwahl|erreichbar|anrufen|zurückrufen|rückruf|whats ?app|sms|recapito|chiamare|chiamami|call)\b/i;
var digitCount = (s) => s.replace(/\D/g, "").length;
var isService = (m) => /^0(?:800|84\d|90\d)/.test(m.replace(/\D/g, ""));
var dachPhone = {
  id: "dach_phone",
  label: "Phone number (CH, LI, DE, AT)",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A phone number reaches one person or one desk directly; it is personal data.",
  scan(text) {
    const out = [];
    const add = (start, match) => {
      if (out.some((o) => o.start < start + match.length && start < o.end)) return;
      out.push({ start, end: start + match.length, match });
    };
    for (const m of text.matchAll(INTERNATIONAL)) add(m.index, m[0]);
    for (const m of text.matchAll(SWISS_GROUPED)) if (!isService(m[0])) add(m.index, m[0]);
    for (const m of text.matchAll(MOBILE2)) if (digitCount(m[0]) >= 10) add(m.index, m[0]);
    if (PHONE_WORDS.test(text)) {
      for (const m of text.matchAll(NATIONAL)) {
        const n = digitCount(m[0]);
        if (n < 8 || n > 12 || isService(m[0])) continue;
        if (namedNear(text, m.index, m.index + m[0].length, PHONE_WORDS)) add(m.index, m[0]);
      }
    }
    return out.sort((a, b) => a.start - b.start);
  },
  fixtures: {
    positives: [
      "Natel +41 79 412 33 18",
      "+41 (0)44 268 11 90",
      "0041 79 412 33 18",
      "erreichbar unter 079 412 33 18",
      "Telefon 044/268 11 90",
      "Tel. +423 232 18 40",
      "Handy 0151 23456789",
      "Tel. 030 12345678",
      "mobil 0664 1234567",
      "+43 1 5134567"
    ],
    negatives: [
      "Rechnung Nr. 0441234567 bezahlt",
      "am 01.02.2024 um 12:30",
      "Betrag CHF 1 234 567.00",
      "Gratisnummer 0800 123 456",
      "Version 0.79.412.33",
      "+41 79 412 33"
    ]
  }
};

// packages/engine/src/detectors/network.ts
var URL3 = /\b(?:(?:https?|ftp):\/\/|www\.(?=[a-z0-9-]+\.[a-z]))[^\s<>"'`]+/gi;
var TRAILING = /[.,;:!?'"»]$/;
function trimUrl(u) {
  for (; ; ) {
    if (TRAILING.test(u)) u = u.slice(0, -1);
    else if (/[)\]}]$/.test(u)) {
      const close = u.at(-1);
      const open = close === ")" ? "(" : close === "]" ? "[" : "{";
      if (u.split(open).length >= u.split(close).length) return u;
      u = u.slice(0, -1);
    } else return u;
  }
}
var url = {
  id: "url",
  label: "Web address (URL)",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A web address can name a customer, an internal system or a record (a ticket, an invoice id).",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(URL3)) {
      const u = trimUrl(m[0]);
      if (!/[a-z0-9]\.[a-z]|\/\/[a-z0-9-]+(?::\d+)?(?:\/|$)/i.test(u)) continue;
      out.push({ start: m.index, end: m.index + u.length, match: u });
    }
    return out;
  },
  fixtures: {
    positives: ["siehe https://kunden.example.com/ticket?id=4711", "Details unter https://www.example.org/agb.", "(Link: https://example.net/x/y)", "vedi www.example.net/supporto", "https://en.wikipedia.org/wiki/Bern_(Stadt)"],
    negatives: ["just https:// and nothing", "www dot example", "the file www.txt"]
  }
};
var OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
var IPV4 = new RegExp(`(?<![\\w.]|(?<!::[fF]{4}):)${OCTET}(?:\\.${OCTET}){3}(?![\\w]|\\.\\d)`, "g");
var VERSION_BEFORE = /\b(?:version|versione|ver\.?|build|release|v)[ :]*$/i;
var PRIVATE = /^(?:10\.|127\.|0\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|255\.255\.255\.255$)/;
var IPV6 = /(?<![\w:.])(?:[0-9a-f]{0,4}:){2,7}(?:[0-9a-f]{1,4}|:)(?!\w|\.\w|:(?!\d{1,5}(?!\w|:|\.\w)))/gi;
function ipv6Valid(s) {
  const halves = s.split("::");
  if (halves.length > 2) return false;
  const groups = halves.flatMap((h) => h === "" ? [] : h.split(":"));
  if (groups.some((g) => g.length === 0 || g.length > 4)) return false;
  if (groups.length < 3) return false;
  return halves.length === 2 ? groups.length < 8 : groups.length === 8;
}
var ipAddress = {
  id: "ip_address",
  label: "IP address (public)",
  severity: "warning",
  defaultEnabled: false,
  rationale: "A public IP address can identify a person or their connection; it is personal data under the GDPR and the Swiss FADP.",
  scan(text) {
    const out = [];
    for (const m of text.matchAll(IPV4)) {
      if (PRIVATE.test(m[0])) continue;
      if (VERSION_BEFORE.test(text.slice(Math.max(0, m.index - 12), m.index))) continue;
      out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
    }
    for (const m of text.matchAll(IPV6)) {
      if (ipv6Valid(m[0])) out.push({ start: m.index, end: m.index + m[0].length, match: m[0] });
    }
    return out.sort((a, b) => a.start - b.start);
  },
  fixtures: {
    positives: ["Login von 203.0.113.42 fehlgeschlagen", "client 2001:db8::8a2e:370:7334 connected", "2001:0db8:85a3:0000:0000:8a2e:0370:7334", "from 198.51.100.7:443", "refused (2001:0db8:3f29:fe7c:709a:e7fd:f401:b5b4:5432)"],
    negatives: ["Update auf Version 1.2.3.4", "OID 1.3.6.1.4.1.311", "MAC 00:1A:2B:3C:4D:5E", "Start 12:30:45", "DB auf 10.20.30.40", "loopback ::1", "std::vector", "999.1.1.1"]
  }
};

// packages/engine/src/detectors/index.ts
var detectors = [
  awsAccessKeyId,
  awsSecretAccessKey,
  gcpKey,
  azureKey,
  githubToken,
  anthropicKey,
  openaiKey,
  slackToken,
  stripeLiveKey,
  privateKey,
  envSecret,
  dbConnectionString,
  secretAssignment,
  httpAuthHeader,
  sessionCookie,
  base64Credentials,
  urlCredentialParam,
  passwordInText,
  pgpPrivateKey,
  privateKeyPartial,
  puttyPrivateKey,
  gitlabPat,
  npmToken,
  sendgridKey,
  twilioKey,
  googleOauthSecret,
  shopifyToken,
  huggingfaceToken,
  digitaloceanToken,
  postmanKey,
  linearKey,
  squareToken,
  stripeWebhookSecret,
  ...vendorNamed,
  seedPhrase,
  jwt,
  genericHighEntropy,
  internalHostname,
  privateIp,
  email,
  creditCard,
  iban,
  usSsn,
  indiaAadhaar,
  italyCodiceFiscale,
  italyPartitaIva,
  italyIdCard,
  italyPhone,
  swissAhv,
  swissUid,
  dachPhone,
  streetAddress,
  ipAddress,
  url,
  ...europe,
  ...europeIds,
  ...generated
];
var detectorsById = new Map(
  detectors.map((d) => [d.id, d])
);
var PERSONAL_DATA = [
  "email",
  "phone_e164",
  "italy_phone",
  "dach_phone",
  "street_address",
  "ip_address",
  "swiss_ahv",
  "swiss_uid",
  "credit_card",
  "iban",
  "italy_codice_fiscale",
  "italy_partita_iva",
  "italy_id_card",
  "spain_dni",
  "france_nir",
  "germany_steuer_id",
  "germany_id_card",
  "austria_svnr",
  "netherlands_bsn",
  "belgium_rrn",
  "poland_pesel",
  "sweden_personnummer",
  "finland_hetu",
  "norway_fnr",
  "ireland_ppsn",
  "uk_nhs",
  "portugal_nif",
  "uk_nino",
  "us_ssn",
  "us_itin",
  "india_aadhaar",
  "india_pan"
];

// packages/engine/src/views.ts
var Sparse = class {
  constructor(text, at, shift, changes, local = []) {
    this.text = text;
    this.at = at;
    this.shift = shift;
    this.changes = changes;
    this.local = local;
  }
  text;
  at;
  shift;
  changes;
  local;
  source(v) {
    let lo = 0;
    let hi = this.at.length - 1;
    let k = -1;
    while (lo <= hi) {
      const mid = lo + hi >> 1;
      if (this.at[mid] <= v) {
        k = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return v + (k === -1 ? 0 : this.shift[k]);
  }
  span(start, end) {
    return [this.source(start), this.source(end - 1) + 1];
  }
  /** The view position of source position p; a removed character maps to where it was removed. */
  fromSource(p) {
    let lo = 0;
    let hi = this.at.length - 1;
    let k = -1;
    while (lo <= hi) {
      const mid = lo + hi >> 1;
      if (this.at[mid] + (mid === 0 ? 0 : this.shift[mid - 1]) <= p) {
        k = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    if (k === -1) return p;
    return p < this.at[k] + this.shift[k] ? this.at[k] : p - this.shift[k];
  }
};
function compose(outer, inner) {
  const changes = [...outer.changes, ...inner.changes.map((p) => outer.fromSource(p))].sort((a, b) => a - b);
  return {
    text: outer.text,
    span: (start, end) => inner.span(...outer.span(start, end)),
    changes,
    local: inner.local.map((p) => outer.fromSource(p))
  };
}
var NORMALIZABLE = /[ ­ -‍‘’“”  ⁠　﻿！-～]/g;
function normal(ch) {
  const c = ch.charCodeAt(0);
  if (c === 173 || c >= 8203 && c <= 8205 || c === 8288 || c === 65279) return "";
  if (c === 8216 || c === 8217) return "'";
  if (c === 8220 || c === 8221) return '"';
  if (c >= 65281 && c <= 65374) return String.fromCharCode(c - 65248);
  return " ";
}
var SECRET_WORD2 = /pass|pwd|secret|token|key|credential|salt|auth|bearer|basic|contrase|clave|passwort|kennwort|senha|wachtwoord|has[\u0142l]o/gi;
var NEAR_WORD = 256;
function nearWords(text, soft) {
  const words2 = [];
  SECRET_WORD2.lastIndex = 0;
  for (let m = SECRET_WORD2.exec(text); m !== null; m = SECRET_WORD2.exec(text)) words2.push(m.index);
  let w = 0;
  return soft.filter((c) => {
    while (w < words2.length && words2[w] < c - NEAR_WORD) w++;
    return w < words2.length && words2[w] <= c + NEAR_WORD;
  });
}
function normalized(text) {
  NORMALIZABLE.lastIndex = 0;
  if (!NORMALIZABLE.test(text)) return null;
  const at = [];
  const shift = [];
  const hard = [];
  const soft = [];
  let dropped = 0;
  const out = text.replace(NORMALIZABLE, (ch, offset) => {
    const r = normal(ch);
    const v = offset - dropped;
    (r === " " || r === "'" || r === '"' ? soft : hard).push(v);
    if (r === "") {
      dropped++;
      at.push(v);
      shift.push(dropped);
    }
    return r;
  });
  const local = soft.length === 0 ? [] : nearWords(out, soft);
  if (hard.length === 0 && local.length === 0) return null;
  return new Sparse(out, at, shift, [...hard, ...local].sort((a, b) => a - b), local);
}
var PREFIX = /sk-|gh[pousr]_|github_pat_|gl[a-z]{2,6}-|xox[abeprs]-|xapp-|AKIA|ASIA|AIza|hf_|npm_|SG\.|[prs]k_(?:live|test)_|whsec_|shp(?:at|ss|ca|pa)_|dop_v1_|pypi-|eyJ/g;
var PREFIX_AT = new RegExp(PREFIX.source, "y");
function isTokenChar(c) {
  return c >= 48 && c <= 57 || c >= 65 && c <= 90 || c >= 97 && c <= 122 || c === 45 || c === 95 || c === 46 || c === 43 || c === 47 || c === 61;
}
function newlineAt(text, i) {
  if (text[i] === "\n") return 1;
  return text[i] === "\r" && text[i + 1] === "\n" ? 2 : 0;
}
function continuation(text, i) {
  PREFIX_AT.lastIndex = i;
  if (PREFIX_AT.test(text)) return false;
  let j = i;
  while (j < text.length && isTokenChar(text.charCodeAt(j))) j++;
  if (j - i < 4) return false;
  if (j < text.length && !/[\s"'`,;)\]}\\]/.test(text[j])) return false;
  let k = j;
  while (text[k] === " " || text[k] === "	") k++;
  if (j - i < 8 && k > j && k < text.length && newlineAt(text, k) === 0) return false;
  const piece = text.slice(i, j);
  if (/=[^=]/.test(piece)) return false;
  return /\d/.test(piece) || /[a-z]/.test(piece) && /.[A-Z]/.test(piece);
}
var WRAP_WIDTH = 60;
function splitAt(text, tokenStart, i) {
  const sofar = i - tokenStart;
  if (sofar <= 16 && /[-_]$/.test(text.slice(tokenStart, i))) {
    const sep2 = text[i] === " " ? 1 : newlineAt(text, i);
    return sep2 > 0 && isTokenChar(text.charCodeAt(i + sep2)) ? sep2 : 0;
  }
  if (sofar < 12) return 0;
  let sep = newlineAt(text, i);
  if (sep > 0 && (i < WRAP_WIDTH || text.slice(i - WRAP_WIDTH, i).includes("\n"))) return 0;
  if (sep === 0 && text[i] === "\\") {
    const nl = newlineAt(text, i + 1);
    if (nl === 0) return 0;
    sep = 1 + nl;
    while (text[i + sep] === " " || text[i + sep] === "	") sep++;
  }
  return sep > 0 && continuation(text, i + sep) ? sep : 0;
}
function rejoined(text) {
  const cuts = [];
  PREFIX.lastIndex = 0;
  for (let p = PREFIX.exec(text); p !== null; p = PREFIX.exec(text)) {
    if (p.index > 0 && /[A-Za-z0-9_-]/.test(text[p.index - 1])) continue;
    let i = p.index + p[0].length;
    for (let joins = 0; joins < 16; joins++) {
      while (i < text.length && isTokenChar(text.charCodeAt(i))) i++;
      const sep = splitAt(text, p.index, i);
      if (sep === 0) break;
      cuts.push([i, i + sep]);
      i += sep;
    }
    PREFIX.lastIndex = Math.max(PREFIX.lastIndex, i);
  }
  if (cuts.length === 0) return null;
  const parts = [];
  const at = [];
  const shift = [];
  let removed = 0;
  let from = 0;
  for (const [a, b] of cuts) {
    parts.push(text.slice(from, a));
    removed += b - a;
    at.push(a - (removed - (b - a)));
    shift.push(removed);
    from = b;
  }
  parts.push(text.slice(from));
  return new Sparse(parts.join(""), at, shift, at.slice());
}
var DECODE_BUDGET = 256 * 1024;
var BASE64_MAX = 8192;
var PRINTABLE = /^[\x20-\x7e\t\r\n]+$/;
var PERCENT = /%[0-7][0-9A-Fa-f]/g;
function isUrlChar(c) {
  return c >= 48 && c <= 57 || c >= 65 && c <= 90 || c >= 97 && c <= 122 || "-._~!*'()+%".includes(String.fromCharCode(c));
}
function base64Run(text, start, end) {
  return { text, span: () => [start, end], changes: [], local: [], encoding: "base64" };
}
function urlRun(text, from, to) {
  return { text, span: (s, e) => [from[s], to[e - 1]], changes: [], local: [], encoding: "URL" };
}
function decodeText(run) {
  if (run.length > BASE64_MAX || !/[a-z]/.test(run) || !/[A-Z]/.test(run)) return null;
  const decoded3 = fromBase64(run);
  return decoded3 === null || decoded3.length < 8 || !PRINTABLE.test(decoded3) ? null : decoded3;
}
var WRAP_MIN = 60;
var NEXT_LINE = /\r?\n[ \t]*([A-Za-z0-9+/_-]+={0,2})(?=\r?\n|$)/y;
function wrappedEnds(text, start, end) {
  const width = end - start;
  if (width < WRAP_MIN || width % 4 !== 0) return [];
  let e = end;
  while (text.charCodeAt(e - 1) !== 61) {
    NEXT_LINE.lastIndex = e;
    const line = NEXT_LINE.exec(text)?.[1];
    if (line === void 0 || line.length > width || line.length % 4 !== 0) break;
    if (line.length < width) return e > end ? [NEXT_LINE.lastIndex, e] : [NEXT_LINE.lastIndex];
    e = NEXT_LINE.lastIndex;
  }
  return e > end ? [e] : [];
}
function decodedRuns(text) {
  const out = [];
  let budget = DECODE_BUDGET;
  const runs = base64Runs(text, 16);
  let looked = 0;
  for (let i = 0; i < runs.length; i++) {
    const start = runs[i][0];
    let end = runs[i][1];
    let decoded3 = null;
    if (start >= looked) {
      const ends = wrappedEnds(text, start, end);
      looked = ends[0] ?? end;
      for (const e of ends) {
        decoded3 = decodeText(text.slice(start, e).replace(/\s/g, ""));
        if (decoded3 === null) continue;
        end = e;
        while (i + 1 < runs.length && runs[i + 1][0] < end) i++;
        break;
      }
    }
    decoded3 ??= decodeText(text.slice(start, end));
    if (decoded3 === null) continue;
    if (decoded3.length > budget) break;
    budget -= decoded3.length;
    out.push(base64Run(decoded3, start, end));
  }
  PERCENT.lastIndex = 0;
  for (let p = PERCENT.exec(text); p !== null; p = PERCENT.exec(text)) {
    let start = p.index;
    while (start > 0 && isUrlChar(text.charCodeAt(start - 1))) start--;
    let end = p.index;
    while (end < text.length && isUrlChar(text.charCodeAt(end))) end++;
    PERCENT.lastIndex = end;
    if (end - start > budget) break;
    let decoded3 = "";
    const from = [];
    const to = [];
    for (let i = start; i < end; ) {
      const escaped = text[i] === "%" && /^[0-7][0-9A-Fa-f]$/.test(text.slice(i + 1, i + 3));
      decoded3 += escaped ? String.fromCharCode(parseInt(text.slice(i + 1, i + 3), 16)) : text[i];
      from.push(i);
      i += escaped ? 3 : 1;
      to.push(i);
    }
    if (decoded3.length < 8) continue;
    budget -= decoded3.length;
    out.push(urlRun(decoded3, from, to));
  }
  return out;
}

// packages/engine/src/detect.ts
function resolveEnabled(config) {
  if (config.enabledDetectors) return new Set(config.enabledDetectors);
  return new Set(detectors.filter((d) => d.defaultEnabled).map((d) => d.id));
}
function compileAllowlist(config) {
  const allow = config.allowlist;
  const values = new Set(allow?.values ?? []);
  const patterns = [];
  for (const p of allow?.patterns ?? []) {
    try {
      patterns.push(new RegExp(p));
    } catch {
      continue;
    }
  }
  return (match) => values.has(match) || patterns.some((re) => re.test(match));
}
function sortFindings(findings) {
  return findings.sort(
    (a, b) => a.start - b.start || b.end - a.end || a.type.localeCompare(b.type)
  );
}
var MAX_INPUT = 1e6;
function defaultRationale(severity, label) {
  return severity === "critical" ? `${label} looks like a live credential; sharing it with an AI assistant could leak access.` : `${label} may be sensitive; review before sending.`;
}
function detectDetailed(text, config = {}) {
  const truncated = text.length > MAX_INPUT;
  return {
    findings: detect(text, config),
    truncated,
    scannedLength: truncated ? MAX_INPUT : text.length
  };
}
function detect(text, config = {}) {
  const scanned = text.length > MAX_INPUT ? text.slice(0, MAX_INPUT) : text;
  const enabled = resolveEnabled(config);
  const isAllowed = compileAllowlist(config);
  const active = detectors.filter((d) => enabled.has(d.id));
  const finding = (d, start, end, label = d.label) => {
    const severity = config.severityOverrides?.[d.id] ?? d.severity;
    return {
      id: `${d.id}:${start}:${end}`,
      type: d.id,
      label,
      severity,
      start,
      end,
      match: scanned.slice(start, end),
      rationale: d.rationale ?? defaultRationale(severity, d.label)
    };
  };
  const out = [];
  for (const d of active) {
    for (const m of d.scan(scanned)) {
      if (isAllowed(m.match)) continue;
      out.push(finding(d, m.start, m.end));
    }
  }
  return sortFindings(mergeReadings(out, readings(scanned, active, isAllowed, finding)));
}
var AROUND = 4096;
var AROUND_LOCAL = 768;
function around(view) {
  const local = new Set(view.local);
  const spans = view.changes.map((c) => {
    const r = local.has(c) ? AROUND_LOCAL : AROUND;
    return [Math.max(0, c - r), Math.min(view.text.length, c + r)];
  });
  spans.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const [start, end] of spans) {
    const last = out[out.length - 1];
    if (last !== void 0 && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}
var NEAR2 = 256;
function touches(changes, start, end) {
  let lo = 0;
  let hi = changes.length;
  while (lo < hi) {
    const mid = lo + hi >> 1;
    if (changes[mid] < start) lo = mid + 1;
    else hi = mid;
  }
  return lo < changes.length && changes[lo] <= end;
}
function lastAtOrBefore(values, x) {
  let lo = 0;
  let hi = values.length - 1;
  while (lo < hi) {
    const mid = lo + hi + 1 >> 1;
    if (values[mid] <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
var BETWEEN = "\n\0\n";
function readings(scanned, active, isAllowed, finding) {
  const out = [];
  const norm = normalized(scanned);
  const joined = rejoined(norm?.text ?? scanned);
  const view = joined !== null && norm !== null ? compose(joined, norm) : joined ?? norm;
  const original = (start, end) => view === null ? [start, end] : view.span(start, end);
  const report = (d, inner, start, end, label) => {
    if (isAllowed(inner) || isAllowed(scanned.slice(start, end))) return;
    out.push(finding(d, start, end, label));
  };
  if (view !== null) {
    for (const [from, to] of around(view)) {
      const part = view.text.slice(from, to);
      for (const d of active) {
        for (const m of d.scan(part)) {
          const start = from + m.start;
          const end = from + m.end;
          if (start === from && from > 0 || end === to && to < view.text.length) continue;
          if (!touches(view.changes, start - NEAR2, end + NEAR2)) continue;
          report(d, m.match, ...view.span(start, end));
        }
      }
    }
  }
  const runs = decodedRuns(view?.text ?? scanned);
  const starts = [];
  let batch = "";
  for (const run of runs) {
    starts.push(batch.length);
    batch += run.text + BETWEEN;
  }
  for (const d of active) {
    if (d.severity !== "critical") continue;
    for (const m of d.scan(batch)) {
      const k = lastAtOrBefore(starts, m.start);
      const run = runs[k];
      const s = m.start - starts[k];
      const e = m.end - starts[k];
      if (e > run.text.length) continue;
      const [start, end] = original(...run.span(s, e));
      report(d, m.match, start, end, `${d.label} (${run.encoding}-encoded)`);
    }
  }
  return out;
}
var BUCKET = 1024;
function mergeReadings(plain, read) {
  if (read.length === 0) return plain;
  const kept = new Set(plain);
  const buckets = /* @__PURE__ */ new Map();
  const stretch = (f) => [Math.floor(f.start / BUCKET), Math.floor(Math.max(f.start, f.end - 1) / BUCKET)];
  const index = (f) => {
    const [first, last] = stretch(f);
    for (let b = first; b <= last; b++) buckets.set(b, [...buckets.get(b) ?? [], f]);
  };
  plain.forEach(index);
  for (const f of read) {
    const near = /* @__PURE__ */ new Set();
    const [first, last] = stretch(f);
    for (let b = first; b <= last; b++) for (const o of buckets.get(b) ?? []) near.add(o);
    const overlapping = [...near].filter((o) => kept.has(o) && o.start < f.end && f.start < o.end);
    const covered = overlapping.some((o) => o.start <= f.start && f.end <= o.end);
    const clash = overlapping.some((o) => o.type === f.type && !(f.start <= o.start && o.end <= f.end));
    if (covered || clash) continue;
    for (const o of overlapping) if (o.type === f.type) kept.delete(o);
    kept.add(f);
    index(f);
  }
  return [...kept];
}

// packages/engine/src/redact.ts
var severityRank = { critical: 0, warning: 1 };
var BY_NAME = /* @__PURE__ */ new Set([
  "env_secret",
  "generic_high_entropy",
  "secret_assignment",
  "http_auth_header",
  "url_credential_param",
  "password_in_text",
  "base64_credentials",
  "session_cookie"
]);
function representative(a, b) {
  if (severityRank[a.severity] !== severityRank[b.severity]) {
    return severityRank[a.severity] < severityRank[b.severity] ? a : b;
  }
  if (BY_NAME.has(a.type) !== BY_NAME.has(b.type)) return BY_NAME.has(a.type) ? b : a;
  return b.end - b.start > a.end - a.start ? b : a;
}
function clusterOverlaps(findings) {
  const ordered = [...findings].sort(
    (a, b) => a.start - b.start || severityRank[a.severity] - severityRank[b.severity] || b.end - a.end
  );
  const out = [];
  for (const f of ordered) {
    const last = out[out.length - 1];
    if (last && f.start < last.end) {
      last.end = Math.max(last.end, f.end);
      last.pick = representative(last.pick, f);
      continue;
    }
    out.push({ start: f.start, end: f.end, pick: f });
  }
  return out;
}
function redact(text, findings, opts = {}) {
  const tokenFor = opts.token ?? ((f) => `\u27E8redacted:${f.type}\u27E9`);
  let result = "";
  let cursor = 0;
  for (const c of clusterOverlaps(findings)) {
    result += text.slice(cursor, c.start) + tokenFor(c.pick);
    cursor = c.end;
  }
  return result + text.slice(cursor);
}

// packages/engine/src/custom.ts
function customFindings(text, rules) {
  const out = [];
  const add = (start, end, match) => {
    out.push({
      id: `custom:${start}:${end}`,
      type: "custom",
      label: "Custom redaction",
      severity: "critical",
      start,
      end,
      match,
      rationale: "Matched a value you marked for redaction."
    });
  };
  for (const v of rules.values) {
    if (!v) continue;
    for (let i = text.indexOf(v); i !== -1; i = text.indexOf(v, i + v.length)) add(i, i + v.length, v);
  }
  for (const p of rules.patterns) {
    if (!p) continue;
    let re;
    try {
      re = new RegExp(p, "g");
    } catch {
      continue;
    }
    for (const m of text.matchAll(re)) if (m[0]) add(m.index, m.index + m[0].length, m[0]);
  }
  return out;
}

// packages/engine/src/dictionary.ts
function fold(word) {
  return word.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").normalize("NFKD").replace(/[̀-ͯ]/g, "");
}
var WORD4 = /[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu;
var GAP2 = /^[ \t \-–.&/]{1,3}$/;
function tokenize(text) {
  const out = [];
  for (const m of text.matchAll(WORD4)) {
    const first = m[0][0];
    out.push({ start: m.index, end: m.index + m[0].length, folded: fold(m[0]), capital: first !== first.toLowerCase() });
  }
  return out;
}
var termKey = (term) => tokenize(term).map((t) => t.folded).join(" ");
function budgetFor(length) {
  return length >= 11 ? 2 : length >= 6 ? 1 : 0;
}
function compileDictionary(entries, opts = {}) {
  const exact = /* @__PURE__ */ new Map();
  const fuzzy = /* @__PURE__ */ new Map();
  let size = 0;
  for (const entry of entries) {
    const words2 = tokenize(entry.term).map((t) => t.folded);
    if (words2.length === 0) continue;
    const entity = entry.entity === void 0 ? [] : tokenize(entry.entity).map((t) => t.folded);
    const key = (entity.length > 0 ? entity : words2).join(" ");
    const first = entry.term.trim()[0];
    const c = {
      entry,
      words: words2,
      capital: !opts.anyCase && first !== first.toLowerCase(),
      budget: entry.fuzzy ? budgetFor(words2.join("").length) : 0,
      key
    };
    const add = (map, k) => {
      const list = map.get(k);
      if (list) list.push(c);
      else map.set(k, [c]);
    };
    add(exact, words2[0]);
    if (c.budget > 0) add(fuzzy, words2[0][0]);
    size++;
  }
  return { exact, fuzzy, size };
}
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}
var FUZZY_LIMIT = 3e5;
function matchAt(text, tokens, i, c, allowFuzzy) {
  if (i + c.words.length > tokens.length) return -1;
  if (c.capital && !tokens[i].capital) return -1;
  let edits = 0;
  for (let k = 0; k < c.words.length; k++) {
    const t = tokens[i + k];
    if (k > 0 && !GAP2.test(text.slice(tokens[i + k - 1].end, t.start))) return -1;
    const w = c.words[k];
    if (t.folded === w) continue;
    if (!allowFuzzy || c.budget === 0 || w.length < 5 || t.folded[0] !== w[0]) return -1;
    const cap = Math.min(c.budget - edits, budgetFor(w.length + 1));
    const d = editDistance(t.folded, w, cap);
    if (d > cap) return -1;
    edits += d;
  }
  return edits;
}
function dictionaryMatches(text, dict) {
  const out = [];
  if (dict.size === 0) return out;
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; ) {
    const t = tokens[i];
    const allowFuzzy = t.start < FUZZY_LIMIT;
    const candidates = [...dict.exact.get(t.folded) ?? [], ...allowFuzzy && t.folded.length >= 5 ? dict.fuzzy.get(t.folded[0]) ?? [] : []];
    let best = null;
    for (const c of candidates) {
      const edits = matchAt(text, tokens, i, c, allowFuzzy);
      if (edits < 0) continue;
      if (!best || c.words.length > best.c.words.length || c.words.length === best.c.words.length && edits < best.edits) best = { c, edits };
    }
    if (!best) {
      i++;
      continue;
    }
    const last = tokens[i + best.c.words.length - 1];
    out.push({ start: t.start, end: last.end, entry: best.c.entry, key: best.c.key, edits: best.edits });
    i += best.c.words.length;
  }
  return out;
}
function dictionaryFindings(text, dict) {
  return dictionaryMatches(text, dict).map((m) => ({
    id: `dictionary:${m.start}:${m.end}`,
    type: "dictionary",
    label: m.entry.label ?? `Your list: ${m.entry.category}`,
    severity: "warning",
    start: m.start,
    end: m.end,
    match: text.slice(m.start, m.end),
    rationale: m.edits === 0 ? "Matched a name in your list." : "Matched a name in your list, spelled slightly differently.",
    category: m.entry.category,
    entity: m.key
  }));
}
var MAX_ENTRIES = 2e4;
var HEADER2 = /* @__PURE__ */ new Set(["term", "terms", "begriff", "begriffe", "termine", "termini", "terme", "name", "nome", "nom", "value", "wert", "valore", "valeur", "eintrag"]);
var FUZZY_WORDS = /* @__PURE__ */ new Set(["fuzzy", "aehnlich", "ahnlich", "simile", "approx", "approximate", "yes", "ja", "si", "oui", "1", "true", "x"]);
var EXACT_WORDS = /* @__PURE__ */ new Set(["", "exact", "exakt", "genau", "esatto", "exact match", "no", "nein", "non", "0", "false"]);
function records(csv, sep) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    const ch = csv[i];
    if (quoted) {
      if (ch === '"' && csv[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (ch === sep) {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") field += ch;
  }
  row.push(field);
  rows.push(row);
  return rows;
}
function separator(csv) {
  const line = csv.split("\n", 1)[0].replace(/"[^"]*"/g, "");
  const counts = [",", ";", "	"].map((s) => [s, line.split(s).length - 1]);
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}
function cleanCategory(raw) {
  const c = fold(raw.trim()).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 24);
  return /^[A-Z]/.test(c) ? c : "TERM";
}
function parseDictionaryCsv(csv) {
  const text = csv.replace(/^﻿/, "");
  const rows = records(text, separator(text));
  const entries = [];
  const errors = [];
  const seen = /* @__PURE__ */ new Set();
  rows.forEach((cells, n) => {
    const line = n + 1;
    const term = cells[0].trim();
    if (term === "" && cells.every((c) => c.trim() === "")) return;
    if (n === 0 && HEADER2.has(fold(term))) return;
    if (term.replace(/[^\p{L}\p{N}]/gu, "").length < 2) return void errors.push(`line ${line}: "${term}" is too short to match safely`);
    if (term.length > 200) return void errors.push(`line ${line}: longer than 200 characters`);
    const match = fold((cells[2] ?? "").trim());
    if (!FUZZY_WORDS.has(match) && !EXACT_WORDS.has(match)) errors.push(`line ${line}: "${cells[2].trim()}" is not exact or fuzzy; read as exact`);
    const key = tokenize(term).map((t) => t.folded).join(" ");
    if (seen.has(key)) return;
    if (entries.length >= MAX_ENTRIES) return void errors.push(`line ${line}: more than ${MAX_ENTRIES} entries; the rest were left out`);
    seen.add(key);
    entries.push({ term, category: cleanCategory(cells[1] ?? ""), fuzzy: FUZZY_WORDS.has(match) });
  });
  return { entries, errors };
}

// packages/engine/src/pseudonymize.ts
var CATEGORY = {
  email: "EMAIL",
  phone_e164: "PHONE",
  italy_phone: "PHONE",
  dach_phone: "PHONE",
  iban: "IBAN",
  credit_card: "CARD",
  swiss_ahv: "AHV",
  swiss_uid: "UID",
  street_address: "ADDRESS",
  ip_address: "IP",
  private_ip: "IP",
  url: "URL",
  internal_hostname: "HOST",
  italy_codice_fiscale: "TAX_ID",
  germany_steuer_id: "TAX_ID",
  portugal_nif: "TAX_ID",
  italy_partita_iva: "VAT_ID",
  italy_id_card: "ID_NUMBER",
  spain_dni: "ID_NUMBER",
  france_nir: "ID_NUMBER",
  germany_id_card: "ID_NUMBER",
  austria_svnr: "ID_NUMBER",
  netherlands_bsn: "ID_NUMBER",
  belgium_rrn: "ID_NUMBER",
  poland_pesel: "ID_NUMBER",
  sweden_personnummer: "ID_NUMBER",
  finland_hetu: "ID_NUMBER",
  norway_fnr: "ID_NUMBER",
  ireland_ppsn: "ID_NUMBER",
  uk_nhs: "ID_NUMBER",
  uk_nino: "ID_NUMBER",
  us_ssn: "ID_NUMBER",
  us_itin: "ID_NUMBER",
  india_aadhaar: "ID_NUMBER",
  india_pan: "ID_NUMBER",
  custom: "TERM"
};
var PERSONAL = new Set(Object.values(CATEGORY).filter((c) => c !== "TERM"));
function categoryOf(f) {
  return f.category ?? CATEGORY[f.type] ?? (f.type.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "SECRET");
}
var isPersonalCategory = (category) => PERSONAL.has(category);
function identityOf(category, value2) {
  switch (category) {
    case "EMAIL":
    case "HOST":
    case "IP":
      return value2.toLowerCase();
    case "URL":
      return value2.toLowerCase().replace(/\/+$/, "");
    case "PHONE":
      return value2.replace(/\D/g, "").slice(-9);
    case "IBAN":
    case "CARD":
    case "AHV":
    case "UID":
    case "TAX_ID":
    case "VAT_ID":
    case "ID_NUMBER":
      return value2.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
    case "ADDRESS":
    case "TERM":
      return fold(value2).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ");
    default:
      return value2;
  }
}
function pseudonymSpans(findings) {
  return clusterOverlaps(findings).map((c) => ({ start: c.start, end: c.end, category: categoryOf(c.pick), finding: c.pick }));
}
var PLACEHOLDER3 = /\[([A-Z][A-Z0-9_]*)_(\d+)\]/g;
var Pseudonymizer = class _Pseudonymizer {
  /** category + identity → placeholder */
  byIdentity = /* @__PURE__ */ new Map();
  /** placeholder → the value as it was first written */
  originals = /* @__PURE__ */ new Map();
  /** how many placeholders each category has handed out */
  counts = /* @__PURE__ */ new Map();
  /** How many different values have a placeholder. */
  get size() {
    return this.originals.size;
  }
  /** The placeholder for a value, the same one every time the same value comes back. */
  placeholderFor(category, value2, entity) {
    const id = `${category}\0${entity ?? identityOf(category, value2)}`;
    const known = this.byIdentity.get(id);
    if (known) return known;
    const n = (this.counts.get(category) ?? 0) + 1;
    this.counts.set(category, n);
    const placeholder = `[${category}_${n}]`;
    this.byIdentity.set(id, placeholder);
    this.originals.set(placeholder, value2);
    return placeholder;
  }
  /** Replace every finding in `text` by its placeholder. Overlapping findings become one placeholder. */
  pseudonymize(text, findings) {
    let out = "";
    let cursor = 0;
    const replacements = [];
    for (const s of pseudonymSpans(findings)) {
      const value2 = text.slice(s.start, s.end);
      const whole = s.finding.start === s.start && s.finding.end === s.end;
      const placeholder = this.placeholderFor(s.category, value2, whole ? s.finding.entity : void 0);
      out += text.slice(cursor, s.start);
      replacements.push({ start: out.length, end: out.length + placeholder.length, category: s.category, placeholder });
      out += placeholder;
      cursor = s.end;
    }
    return { text: out + text.slice(cursor), replacements };
  }
  /**
   * Put the values back: every placeholder this pseudonymizer handed out is replaced by the value
   * it stands for. Placeholders it did not hand out ([EMAIL_9] typed by someone) are left as they are.
   */
  rehydrate(text) {
    return text.replace(PLACEHOLDER3, (p) => this.originals.get(p) ?? p);
  }
  /** The value a placeholder stands for, as it was first written. Undefined for one it did not hand out. */
  valueOf(placeholder) {
    return this.originals.get(placeholder);
  }
  /** Where `text` holds placeholders this pseudonymizer handed out. Others are not listed. */
  find(text) {
    const found = [];
    for (const m of text.matchAll(PLACEHOLDER3)) {
      if (this.originals.has(m[0])) found.push({ placeholder: m[0], start: m.index, end: m.index + m[0].length });
    }
    return found;
  }
  /**
   * A copy with the same placeholders, to change without changing this one: pseudonymizing a text
   * on the copy shows which placeholders it would get, and the next value here still gets the
   * number it would have had.
   */
  copy() {
    const c = new _Pseudonymizer();
    for (const [k, v] of this.byIdentity) c.byIdentity.set(k, v);
    for (const [k, v] of this.originals) c.originals.set(k, v);
    for (const [k, v] of this.counts) c.counts.set(k, v);
    return c;
  }
  /** The placeholders handed out, in order, with their category. Values are not included. */
  placeholders() {
    return [...this.originals.keys()].map((placeholder) => ({ placeholder, category: placeholder.slice(1, placeholder.lastIndexOf("_")) }));
  }
  /** Forget every value: the next one starts again at _1. */
  clear() {
    this.byIdentity.clear();
    this.originals.clear();
    this.counts.clear();
  }
};

// packages/engine/src/classify.ts
var PHRASE = 55;
var WORD5 = 35;
var HINT = 15;
var CONFIDENTIAL_TERMS = [
  ...[
    "streng vertraulich",
    "strikt vertraulich",
    "h\xF6chst vertraulich",
    "nur f\xFCr den internen gebrauch",
    "nur zum internen gebrauch",
    "nur f\xFCr internen gebrauch",
    "gesch\xE4ftsgeheimnis",
    "geheimhaltungsvereinbarung",
    "streng geheim",
    "strettamente riservato",
    "strettamente confidenziale",
    "ad uso interno",
    "solo per uso interno",
    "uso interno esclusivo",
    "segreto aziendale",
    "segreto industriale",
    "accordo di riservatezza",
    "strictly confidential",
    "highly confidential",
    "for internal use only",
    "internal use only",
    "internal only",
    "trade secret",
    "non-disclosure agreement",
    "under nda",
    "top secret",
    "strictement confidentiel",
    "usage interne",
    "\xE0 usage interne",
    "secret des affaires",
    "accord de confidentialit\xE9"
  ].map((term) => ({ term, weight: PHRASE })),
  ...[
    "vertraulich",
    "vertrauliche",
    "vertraulicher",
    "geheim",
    "nur intern",
    "nda",
    "riservato",
    "riservata",
    "riservati",
    "confidenziale",
    "confidenziali",
    "confidential",
    "confidentiel",
    "confidentielle",
    "betriebshandbuch",
    "personaldossier",
    "personalakte",
    "lohnliste",
    "lohnabrechnung",
    "lohnausweis",
    "busta paga",
    "cedolino",
    "payslip",
    "payroll",
    "bulletin de salaire"
  ].map((term) => ({ term, weight: WORD5 })),
  ...["intern", "interne", "internal", "interno", "interna"].map((term) => ({ term, weight: HINT }))
];
var CONFIDENTIAL_THRESHOLD = 50;
var builtIn = compileDictionary(CONFIDENTIAL_TERMS.map((t) => ({ term: t.term, category: "CONFIDENTIAL", fuzzy: false })), { anyCase: true });
var weightOf = new Map(CONFIDENTIAL_TERMS.map((t) => [t.term, t.weight]));
function lineAround(text, start, end) {
  const from = text.lastIndexOf("\n", start - 1) + 1;
  const to = text.indexOf("\n", end);
  return text.slice(from, to === -1 ? text.length : to);
}
function isStamp(text, start, end) {
  const word = text.slice(start, end);
  if (new RegExp("\\p{L}{5}", "u").test(word) && word === word.toUpperCase()) return true;
  const line = lineAround(text, start, end);
  if (line.replace(word, "").replace(/[\s\p{P}]/gu, "") === "") return true;
  return /^[ \t]*[:–—-]/.test(text.slice(end, end + 4));
}
function classify(text, own = [], opts = {}) {
  const lists = [];
  if (opts.builtIn !== false) lists.push([builtIn, (t) => weightOf.get(t)]);
  if (own.length > 0) {
    const ownWeight = new Map(own.map((t) => [t.term, t.weight]));
    lists.push([compileDictionary(own.map((t) => ({ term: t.term, category: "CONFIDENTIAL", fuzzy: false })), { anyCase: true }), (t) => ownWeight.get(t)]);
  }
  const best = /* @__PURE__ */ new Map();
  for (const [dict, weight] of lists) {
    for (const m of dictionaryMatches(text, dict)) {
      if (/\?\s*$/.test(lineAround(text, m.start, m.end))) continue;
      const base = weight(m.entry.term);
      const stamp = isStamp(text, m.start, m.end);
      const points = base < PHRASE && stamp ? Math.round(base * 1.5) : base;
      const prev = best.get(m.entry.term);
      if (!prev || points > prev.points) best.set(m.entry.term, { points, stamp, start: m.start, end: m.end });
    }
  }
  const terms = [...best].map(([term, v]) => ({ term, ...v })).sort((a, b) => b.points - a.points);
  const score = Math.min(100, terms.reduce((sum, t) => sum + t.points, 0));
  return { score, terms };
}

// packages/engine/src/names.ts
var HINT_LIMIT = 2e5;
var WORD6 = /[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu;
var FIRST_NAMES = new Set(
  `
  aaron adam adrian adriana agnes alain alba albert alberto alessandra alessandro alessia alex alexander alexandra alexandre alfred alice alina
  amanda amelie amy ana andre andrea andreas andri andrew angela angelo anja ann anna anne annina antoine anton antonio armin arno aurelie aurora
  barbara beat beatrice ben benjamin bernadette bernard bernhard bettina bianca brian brigitte bruno camille carla carlo carmen carol caroline
  carolina catherine cecile celine chantal charlotte chiara chloe chris christa christian christina christine christoph christophe claudia claudio
  colin conradin corina corinne cornelia cristina damian dan daniel daniela daniele dario dave david davide debora deborah delphine denise dennis
  diana didier diego dominik dominique doris edith eduard edward elena elias elisa elisabeth elizabeth ella emanuel emanuele emil emilie emily
  emma enrico eric erich erika erwin esther eva fabian fabienne fabio fabrizio federica federico felix filippo flavia flavio florian flurin franca
  francesca francesco franco francois francoise frank franziska fred frederic fritz gabriel gabriela gabriele gabriella georg george gerard gerhard
  gian giacomo gianluca gianni gilles giorgio giovanna giovanni giulia giulio giuseppe gregor guido guillaume hanna hannah hans hanspeter harry
  heidi heinz helen helena helene henri henry hugo ilaria irene iris isabel isabella isabelle ivan ivo jacqueline jacques jakob james jan jana
  janine jasmin jason jean jean-claude jean-francois jean-luc jean-marc jean-paul jean-pierre jennifer jeremy jerome jessica joachim joel johann
  johanna johannes john jonas jonathan jose josef joseph josephine judith julia julian julie julien jurg juerg karin karl kaspar katharina kathrin
  katja kevin kim klaus kurt ladina lara larissa laura laurence laurent lea leandro lena leo leon leonardo lia lidia lina linda lionel lisa livia
  livio lorenz lorenzo louis luana luc luca lucas lucia lucie luigi luis luisa lukas manon manuel manuela marc marcel marcello marco margrit
  margrith maria marianne marie marie-claire marina mario marion marisa markus marlies marta martha martin martina mary massimo mathias mathieu
  matteo matthew matthias mattia maurice mauro max maxime melanie mia michael michel michela michele michelle mike mirco mirjam monica monika
  monique moritz nadia nadine natalie nathalie nicola nicolas nicole niklaus nils nina noah noemi nora olga oliver olivia olivier otto pamela
  paola paolo pascal pascale patricia patrick paul paula peter petra philipp philippe pia pierre pietro priska rachel rafael raffaele rahel
  ramona raphael regina regula reto riccardo richard rita robert roberta roberto rocco roger roland rolf roman romano ronald rosa rosmarie ruedi
  ruth sabina sabine sabrina samuel sandra sandro sara sarah sebastian sebastien selina seraina sergio severin silvan silvia silvio simon simona
  simone sofia sonja sophie stefan stefania stefanie stefano steffi stephan stephane stephanie steven susanne sven sylvia sylvie tamara tanja
  theo theresa thierry thomas tim timo tobias tom tommaso ueli urs ursina ursula valentin valentina valeria valerie vanessa vera verena victor
  vincent vincenzo viola walter werner william yann yannick yves yvonne zoe
  `.split(/\s+/).filter(Boolean)
);
var SURNAMES = new Set(
  `
  ackermann aebi aeschlimann amrein amstutz arnold bachmann bader baer b\xE4r baumann baumgartner beck berger bernasconi betschart bianchi bieri
  bischof blaser blum bolliger bonvin borer bosshard brand brunner bucher buehler b\xFChler burkhalter burri buser caduff camenzind cattaneo
  christen clerc colombo conti crettenand dubois egger egli eichenberger fankhauser favre fehr felber ferrari fischer fontana forster frei
  frey fuchs furrer gasser gerber giger gisler graf gross gut haas hafner haller hartmann hauser hess hofer hofmann hofstetter huber hug
  imhof isler jaeggi j\xE4ggi jenni jost kaelin k\xE4lin kaufmann keller kessler kern kohler koller kuhn kunz kuster lang lehmann leu lienhard locher
  l\xFCthi luethi maurer meier meyer moser mueller m\xFCller marti martin mathys merz monnier morel moretti niederberger notter nussbaumer oberholzer
  peter pfister pl\xFCss pluess portmann rey ricci riva rochat rossi roth r\xFCegg ruegg rutishauser sager sauter schaer sch\xE4r schaller scherrer
  schmid schmidt schneider schnyder schwarz schweizer sigrist sommer spycher stalder stauffer steiner stocker strebel studer stucki suter
  tanner thalmann thommen tobler trachsel urech vogel vogt wagner walser weber wenger widmer wirth wirz wolf wyss zahnd ziegler zimmermann zollinger
  zuber z\xFCrcher zurcher
  bernard blanc bonnet chevalier david dupont durand fournier garnier girard guerin lambert laurent leroy martin mercier michel moreau perrin
  petit robert roux simon thomas vincent baud berthoud bovet chappuis cuche gay jaquet matthey pittet ruchet
  barbieri bruno colombo costa de-luca esposito fumagalli galli gallo greco lombardi mancini marino pellegrini rinaldi romano russo santoro
  sartori villa caroni crivelli guidotti lepori pedrazzini quadri soldati
  `.split(/\s+/).filter(Boolean).map(fold)
);
var NOT_NAMES = new Set(
  `
  im ins vom beim zum zur ich du er sie es wir ihr man mein meine dein deine sein seine unser unsere euer ihre ihr ihnen ihm uns mich dich sich
  der die das dem den des ein eine einer eines einem einen dies diese dieser dieses jener jene und oder aber auch noch nur bei mit von vom zu zum zur
  f\xFCr fuer an am auf aus nach vor \xFCber ueber unter ohne um wie was wer wo wann warum ja nein bitte danke hallo hoi sali gruezi gr\xFCezi liebe lieber
  liebes sehr geehrte geehrter geehrtes werte werter geschaetzte gesch\xE4tzte
  je tu il elle nous vous ils elles on mon ma mes ton ta tes son sa ses notre nos votre vos leur leurs le la les un une des du au aux ce cet cette ces
  et ou mais donc car ni que qui quoi dont avec pour par sur sous dans chez sans bonjour bonsoir salut merci cher chere chers cheres madame monsieur
  mademoiselle messieurs mesdames
  io tu lui lei noi voi loro mio mia miei mie tuo tua suo sua nostro nostra vostro vostra il lo gli una uno dei degli delle della dello del al alla
  ai agli alle e o ma che chi cui con per tra fra su da di in buongiorno buonasera ciao salve grazie caro cara cari care gentile gentili egregio
  egregia spettabile signor signora signore signori signorina
  i you he she it we they me my your his her its our their the a an and or but if so to of in on at by for from with as is this that these those
  dear hello hi hey thanks thank regards best sir madam miss mister
  herr herrn frau fr\xE4ulein fraeulein dr doktor prof professor docteur dottor dottore dottoressa hr fr mme mlle sig sigg dott avv ing arch mr mrs ms mx geb n\xE9e nata attn
  team teams alle allerseits zusammen kollegen kolleginnen kollege kollegin damen herren leute
  tous toutes collegues coll\xE8gues equipe \xE9quipe tutti tutte colleghi colleghe ragazzi squadra
  all everyone everybody folks guys there colleagues
  kunde kundin kunden client cliente clienti clients customer customers firma ditta societa societ\xE0 societe soci\xE9t\xE9 entreprise company
  montag dienstag mittwoch donnerstag freitag samstag sonntag lundi mardi mercredi jeudi vendredi samedi dimanche
  lunedi luned\xEC martedi marted\xEC mercoledi mercoled\xEC giovedi gioved\xEC venerdi venerd\xEC sabato domenica
  monday tuesday wednesday thursday friday saturday sunday
  januar februar maerz m\xE4rz april mai juni juli august september oktober november dezember
  janvier fevrier f\xE9vrier mars avril juin juillet aout ao\xFBt septembre octobre novembre decembre d\xE9cembre
  gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre dicembre
  january february march may june july october december
  pr\xE4sident praesident pr\xE4sidentin direktor direktorin leiter leiterin gesch\xE4ftsf\xFChrer gesch\xE4ftsf\xFChrerin inhaber inhaberin mitarbeiter
  mitarbeiterin sachbearbeiter sachbearbeiterin berater beraterin assistent assistentin pfarrer bundesrat bundesr\xE4tin gemeinderat stadtpr\xE4sident
  pr\xE9sident pr\xE9sidente directeur directrice responsable g\xE9rant g\xE9rante presidente direttore direttrice responsabile titolare sindaco
  president director manager head chairman minister hiring valued members member friends friend kunden eltern mitglieder
  gruesse gr\xFCsse gr\xFC\xDFe gruss gru\xDF saluti salutations sc
  bescheid unterlagen dokumente vertrag rechnung brief mail e-mail email termin dank info informationen antwort auskunft offerte angebot
  gemeinde stadt kanton bund amt beh\xF6rde behoerde
  ag sa gmbh
  `.split(/\s+/).filter(Boolean).map(fold)
);
var PLACES = new Set(
  "welt world monde mondo z\xFCrich zurich bern basel genf geneve gen\xE8ve lausanne luzern lugano schweiz suisse svizzera switzerland".split(" ").map(fold)
);
var NOUN_ENDING = /^.{3,}(?:ung|ungen|heit|heiten|keit|keiten|schaft|schaften|tion|tionen|taet|taeten|ismus|lagen|chen)$|^.{4,}(?:nis|nisse)$/;
var PARTICLE2 = /* @__PURE__ */ new Set(["von", "van", "vom", "zu", "zur", "de", "du", "des", "di", "da", "dal", "dalla", "del", "della", "ten", "ter", "af", "le", "la", "der", "den", "dem", "los", "las"]);
var PARTICLE_START = /* @__PURE__ */ new Set(["von", "van", "vom", "zu", "zur", "de", "du", "des", "di", "da", "dal", "dalla", "del", "della", "ten", "ter", "af"]);
var TITLE = new RegExp(
  "(?<![\\p{L}\\p{N}.])(?:" + [
    "Herrn?",
    "Frau",
    "Hr\\.",
    "Fr\\.",
    "Dr\\.?",
    "Prof\\.?",
    "[Mm]onsieur",
    "[Mm]adame",
    "[Mm]ademoiselle",
    "M\\.",
    "Mme\\.?",
    "Mlle\\.?",
    "[Dd]octeur",
    "[Ss]ignor(?:a|ina|e)?",
    "Sig\\.(?:ra|na)?",
    "Sigg\\.",
    "[Dd]ott(?:\\.|or|ore|oressa)(?:ssa)?",
    "Avv\\.(?:to)?",
    "Ing\\.",
    "Arch\\.",
    "Mr\\.?",
    "Mrs\\.?",
    "Ms\\.?",
    "Miss",
    "Mx\\.?",
    // born as: "Anna Keller, geb. Huber", "née Dubois", "nata Rossi"
    "geb\\.",
    "[Nn]\xE9e",
    "[Nn]ata"
  ].join("|") + ")(?=[ \\u00A0]+)",
  "gu"
);
var GERMAN_TITLE = /^(?:Herrn?|Frau|Hr\.|Fr\.|Dr\.?|Prof\.?|geb\.)$/;
var GREETING = new RegExp(
  "(?:^|\\n)[ \\t]*(" + [
    "Gr[\xFCu]ezi(?: mitenand)?",
    "Gr[\xFCu]essech",
    "Gr[\xFCu]ss Gott",
    "Hoi",
    "Sal[i\xFC]",
    "Hallo",
    "Liebe[rs]?",
    "Sehr geehrte[rs]?",
    "Gesch\xE4tzte[rs]?",
    "Werte[rs]?",
    "Guten (?:Tag|Morgen|Abend)",
    "Bonjour",
    "Bonsoir",
    "Salut",
    "Coucou",
    "Ch[\xE8e]re?s?",
    "Ciao",
    "Salve",
    "Buongiorno",
    "Buonasera",
    "Car[oaie]",
    "Gentil(?:e|issim[oa])",
    "Egregi[oa]",
    "Dear(?:est)?",
    "Hello",
    "Hi",
    "Hey",
    "Good (?:morning|afternoon|evening)"
  ].join("|") + ")[ \\t]*,?[ \\t]+",
  "giu"
);
var GERMAN_GREETING = /^(?:gr|hoi|sal|hallo|liebe|sehr|gesch|werte|guten)/i;
var CLOSING = new RegExp(
  "(?:^|\\n)[ \\t]*(?:" + [
    "(?:mit )?(?:freundliche[n]?|beste[n]?|liebe[n]?|herzliche[n]?|viele[n]?|sonnige[n]?|sch\xF6ne[n]?) (?:gr[\xFCu](?:ss|\xDF)e[n]?|gru(?:ss|\xDF))",
    "gr[\xFCu](?:ss|\xDF)e",
    "gru(?:ss|\xDF)",
    "lg",
    "mfg",
    "(?:vielen |besten |herzlichen )?dank",
    "danke(?: sch\xF6n| vielmals)?",
    "(?:bien )?cordialement",
    "(?:meilleures|sinc\xE8res|cordiales|mes meilleures) salutations",
    "salutations(?: distingu\xE9es)?",
    "bien \xE0 (?:vous|toi)",
    "avec mes (?:meilleures|sinc\xE8res) salutations",
    "merci(?: beaucoup| d\u2019avance| d'avance)?",
    "(?:cordiali|distinti|cari|tanti|cordialissimi) saluti",
    "un (?:caro |cordiale )?saluto",
    "saluti",
    "grazie(?: mille)?",
    "(?:best|kind|warm|warmest) regards",
    "regards",
    "best wishes",
    "best",
    "cheers",
    "(?:yours )?sincerely",
    "yours faithfully",
    "yours",
    "many thanks",
    "thanks(?: again)?",
    "thank you"
  ].join("|") + ")[ \\t]*[,.!]?[ \\t]*",
  "giu"
);
var LABEL = new RegExp(
  "(?:^|\\n)[ \\t]*(?:" + [
    "Name",
    "Vorname",
    "Nachname",
    "Familienname",
    "Von",
    "An",
    "Kopie",
    "Absender",
    "Empf\xE4nger(?:in)?",
    "Kontakt(?:person)?",
    "Ansprechperson",
    "Ansprechpartner(?:in)?",
    "Mandant(?:in)?",
    "Patient(?:in)?",
    "Kunde",
    "Kundin",
    "Mitarbeiter(?:in)?",
    "Nom",
    "Pr\xE9nom",
    "De",
    "\xC0",
    "Exp\xE9diteur",
    "Destinataire",
    "Nome",
    "Cognome",
    "Da",
    "A",
    "Mittente",
    "Destinatario",
    "Dipendente",
    "From",
    "To",
    "Cc",
    "Sender",
    "Contact",
    "Contatto",
    "Client",
    "Cliente",
    "Customer",
    "Employee",
    "Attn",
    "z\\. ?H\\.?",
    "c/o"
  ].join("|") + ")[ \\t]*:?[ \\t]+",
  "gu"
);
var BEFORE_ADDRESS = /[ \u00A0]<[^\s<>@]{1,64}@[^\s<>]{1,255}>/gu;
var LEGAL = new RegExp(
  "(?<![\\p{L}\\p{N}])(?:AG|SA|S\\.A\\.|GmbH|S\xE0rl|Sarl|SARL|S\\.\xE0 r\\.l\\.|Sagl|SAGL|KlG|KG|OHG|GbR|Ltd\\.?|LLC|LLP|Inc\\.?|Corp\\.?|plc|PLC|SpA|S\\.p\\.A\\.|Srl|SRL|S\\.r\\.l\\.|SE|BV|B\\.V\\.|NV|N\\.V\\.|SAS)(?![\\p{L}\\p{N}])",
  "gu"
);
var ENDS_WITH_LEGAL = new RegExp(`[ \\u00A0]${LEGAL.source.replace("(?<![\\p{L}\\p{N}])", "")}$`, "u");
var NAME_EMAIL = /(?<![\p{L}\p{N}._%+-])([\p{L}]{1,30})[._-]([\p{L}]{2,30})@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu;
var ROLE_ADDRESS = /* @__PURE__ */ new Set(["info", "office", "kontakt", "contact", "contatto", "support", "help", "hilfe", "admin", "service", "sales", "verkauf", "vendite", "hr", "jobs", "team", "mail", "no", "noreply", "reply", "billing", "buchhaltung", "contabilita", "compta", "hello", "hallo", "news", "newsletter", "webmaster", "postmaster", "privacy", "datenschutz", "security", "it"]);
function nameCategory(term) {
  return ENDS_WITH_LEGAL.test(term.trim()) ? "COMPANY" : "PERSON";
}
var isCapital = (w) => new RegExp("^\\p{Lu}", "u").test(w);
function nameWord(t) {
  return t.word.length >= 2 && isCapital(t.word) && new RegExp("\\p{Ll}", "u").test(t.word) && !new RegExp("\\p{N}", "u").test(t.word) && !NOT_NAMES.has(t.folded) && !PLACES.has(t.folded);
}
function companyWord(t) {
  if (NOT_NAMES.has(t.folded) || !new RegExp("\\p{L}", "u").test(t.word)) return false;
  return isCapital(t.word) || new RegExp("^\\p{N}", "u").test(t.word);
}
var Text = class {
  constructor(s) {
    this.s = s;
    for (const m of s.matchAll(WORD6)) this.toks.push({ start: m.index, end: m.index + m[0].length, word: m[0], folded: fold(m[0]) });
  }
  s;
  toks = [];
  /** The first word that starts at or after `pos`, with only spaces (no line break) before it. */
  wordAt(pos) {
    let lo = 0;
    let hi = this.toks.length;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (this.toks[mid].start < pos) lo = mid + 1;
      else hi = mid;
    }
    if (lo >= this.toks.length) return -1;
    return /^[ \t ]*$/.test(this.s.slice(pos, this.toks[lo].start)) ? lo : -1;
  }
  /** A one-letter initial with its dot: "A." in "A. Keller". */
  initial(i) {
    const t = this.toks[i];
    return new RegExp("^\\p{Lu}$", "u").test(t.word) && this.s[t.end] === ".";
  }
  /** Whether word `i + 1` follows word `i` in the same name: one space between them, or ". " after an initial. */
  joined(i) {
    const b = this.toks[i + 1];
    if (!b) return false;
    const gap = this.s.slice(this.toks[i].end, b.start);
    return gap === " " || gap === "\xA0" || this.initial(i) && (gap === ". " || gap === ".");
  }
  /** Whether the name clearly ends after word `i`: punctuation, a bracket, a line break or the end. */
  endsAfter(i) {
    const rest = this.s.slice(this.toks[i].end, this.toks[i].end + 3);
    return rest === "" || /^[ \t ]*(?:$|[\n\r,;:!?()[\]"“”«»–—/]|\.(?:\s|$))/.test(rest);
  }
  /**
   * Read a name from word `i`: particles that start a surname, then up to three words written like
   * a name. `german`: a word after the first is taken only when the words before it are first names
   * or initials, or when the name clearly ends after it and it does not end like a German noun.
   */
  readName(i, german) {
    let k = i;
    while (k < this.toks.length && PARTICLE2.has(this.toks[k].word) && this.joined(k) && k - i < 2) {
      if (k === i && !PARTICLE_START.has(this.toks[k].word)) return null;
      k++;
    }
    const head = this.toks[k];
    if (!head || !(nameWord(head) || this.initial(k))) return null;
    let last = k;
    let words2 = 1;
    while (words2 < 3 && this.joined(last)) {
      const next = this.toks[last + 1];
      const nameLike = nameWord(next) || this.initial(last + 1) && this.joined(last + 1);
      if (!nameLike) break;
      if (german) {
        let allFirst = true;
        for (let j = k; j <= last; j++) if (!FIRST_NAMES.has(this.toks[j].folded) && !this.initial(j)) allFirst = false;
        if (!allFirst && !(this.endsAfter(last + 1) && !NOUN_ENDING.test(next.folded))) break;
      }
      last++;
      words2++;
    }
    if (this.initial(last)) return null;
    return { first: i, last };
  }
};
function titles(t, out) {
  for (const m of t.s.matchAll(TITLE)) {
    let pos = m.index + m[0].length;
    let german = GERMAN_TITLE.test(m[0]);
    for (let n = 0; n < 2; n++) {
      const rest = /^[ \u00A0]+/.exec(t.s.slice(pos));
      const sticky = new RegExp(TITLE.source, "uy");
      sticky.lastIndex = pos + rest[0].length;
      const again = sticky.exec(t.s);
      if (!again) break;
      if (GERMAN_TITLE.test(again[0])) german = true;
      pos = again.index + again[0].length;
    }
    let i = t.wordAt(pos);
    if (i < 0) continue;
    const role = t.toks[i];
    if (isCapital(role.word) && !t.initial(i) && NOT_NAMES.has(role.folded) && t.joined(i) && nameWord(t.toks[i + 1])) i++;
    const name = t.readName(i, german);
    if (name) out.push({ start: t.toks[name.first].start, end: t.toks[name.last].end, category: "PERSON", reason: "title" });
  }
}
function greetings(t, out) {
  for (const m of t.s.matchAll(GREETING)) {
    const pos = m.index + m[0].length;
    if (TITLE_START.test(t.s.slice(pos))) continue;
    const i = t.wordAt(pos);
    if (i < 0) continue;
    const name = t.readName(i, GERMAN_GREETING.test(m[1]));
    if (name && t.endsAfter(name.last)) out.push({ start: t.toks[name.first].start, end: t.toks[name.last].end, category: "PERSON", reason: "greeting" });
  }
}
var TITLE_START = new RegExp(`^(?:${TITLE.source.replace("(?<![\\p{L}\\p{N}.])", "")})`, "u");
function signatures(t, out) {
  for (const m of t.s.matchAll(CLOSING)) {
    let pos = m.index + m[0].length;
    const lineEnd = t.s.indexOf("\n", pos);
    const rest = t.s.slice(pos, lineEnd < 0 ? void 0 : lineEnd).trim();
    if (rest === "") {
      if (lineEnd < 0) continue;
      pos = lineEnd + 1;
      const blank = t.s.slice(pos).match(/^[ \t]*\r?\n/);
      if (blank) pos += blank[0].length;
    }
    const end = t.s.indexOf("\n", pos);
    const line = t.s.slice(pos, end < 0 ? void 0 : end);
    const lead = line.match(/^[ \t ]*/)[0].length;
    let i = t.wordAt(pos + lead);
    if (i < 0) continue;
    const titled = new RegExp(TITLE.source, "uy");
    titled.lastIndex = pos + lead;
    if (titled.exec(t.s)) i = t.wordAt(titled.lastIndex);
    if (i < 0) continue;
    const name = t.readName(i, false);
    if (!name) continue;
    let nouns = false;
    for (let k = name.first; k <= name.last; k++) if (NOUN_ENDING.test(t.toks[k].folded)) nouns = true;
    if (nouns) continue;
    const after = t.s.slice(t.toks[name.last].end, end < 0 ? void 0 : end);
    if (!/^[ \t ]*[,.]?[ \t \r]*$/.test(after)) continue;
    out.push({ start: t.toks[name.first].start, end: t.toks[name.last].end, category: "PERSON", reason: "signature" });
  }
}
function firstNames(t, out) {
  const n = t.toks.length;
  for (let i = 0; i < n - 1; i++) {
    if (!FIRST_NAMES.has(t.toks[i].folded) || !isCapital(t.toks[i].word)) continue;
    let k = i;
    while (k + 1 < n && t.joined(k) && FIRST_NAMES.has(t.toks[k + 1].folded) && isCapital(t.toks[k + 1].word) && k - i < 2) k++;
    if (k + 2 < n && t.joined(k) && t.initial(k + 1) && t.joined(k + 1)) k++;
    if (!t.joined(k)) {
      if (k > i) out.push({ start: t.toks[i].start, end: t.toks[k].end, category: "PERSON", reason: "first-name" });
      i = k;
      continue;
    }
    let s = k + 1;
    if (PARTICLE_START.has(t.toks[s].word) && t.joined(s)) s++;
    const surname = t.toks[s];
    if (!surname || !nameWord(surname) || NOUN_ENDING.test(surname.folded)) {
      if (k > i) out.push({ start: t.toks[i].start, end: t.toks[k].end, category: "PERSON", reason: "first-name" });
      i = k;
      continue;
    }
    out.push({ start: t.toks[i].start, end: surname.end, category: "PERSON", reason: "first-name" });
    i = s;
  }
}
function surnames(t, out) {
  for (let i = 1; i < t.toks.length; i++) {
    const last = t.toks[i];
    if (!SURNAMES.has(last.folded) || !nameWord(last) || !t.joined(i - 1)) continue;
    const first = t.toks[i - 1];
    if (!nameWord(first) || NOUN_ENDING.test(first.folded) || SURNAMES.has(first.folded)) continue;
    out.push({ start: first.start, end: last.end, category: "PERSON", reason: "surname" });
  }
}
function companies(t, out) {
  for (const m of t.s.matchAll(LEGAL)) {
    let lo = 0;
    let hi = t.toks.length;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (t.toks[mid].end <= m.index) lo = mid + 1;
      else hi = mid;
    }
    const i = lo - 1;
    if (i < 0 || !/^[  ]$/.test(t.s.slice(t.toks[i].end, m.index))) continue;
    let first = i;
    let words2 = 0;
    for (let k = i; k >= 0 && words2 < 4; k--) {
      const tok = t.toks[k];
      if (!companyWord(tok)) break;
      first = k;
      words2++;
      if (k === 0) break;
      const gap = t.s.slice(t.toks[k - 1].end, tok.start);
      if (/^[  ]$/.test(gap)) continue;
      if (/^[  ]*[&+][  ]*$/.test(gap)) continue;
      break;
    }
    while (first < i && (NOT_NAMES.has(t.toks[first].folded) || NOUN_ENDING.test(t.toks[first].folded))) first++;
    if (words2 === 0 || !companyWord(t.toks[first])) continue;
    if (first > 0 && /^\d{4}$/.test(t.toks[first - 1].word) && /^[ \u00A0]$/.test(t.s.slice(t.toks[first - 1].end, t.toks[first].start))) continue;
    out.push({ start: t.toks[first].start, end: m.index + m[0].length, category: "COMPANY", reason: "legal-form" });
  }
}
function emails(t, out) {
  for (const m of t.s.matchAll(NAME_EMAIL)) {
    const a = fold(m[1]);
    const b = fold(m[2]);
    if (ROLE_ADDRESS.has(a) || ROLE_ADDRESS.has(b) || NOT_NAMES.has(b)) continue;
    for (let i = 0; i < t.toks.length; i++) {
      const tok = t.toks[i];
      if (tok.folded !== b || !nameWord(tok) || b.length < 3) continue;
      const prev = i > 0 && t.joined(i - 1) ? t.toks[i - 1] : null;
      const full = prev && nameWord(prev) && (prev.folded === a || a.length === 1 && prev.folded[0] === a);
      out.push({ start: full ? prev.start : tok.start, end: tok.end, category: "PERSON", reason: "email" });
    }
  }
}
var keyOf = termKey;
function labels(t, out) {
  for (const m of t.s.matchAll(LABEL)) {
    const pos = m.index + m[0].length;
    if (TITLE_START.test(t.s.slice(pos))) continue;
    const colon = m[0].includes(":");
    if (!colon && !/^\s*(?:c\/o|Attn|z\.)/.test(m[0])) continue;
    const i = t.wordAt(pos);
    if (i < 0) continue;
    const name = t.readName(i, false);
    if (!name || !t.endsAfter(name.last)) continue;
    if (!colon && !/^\s*(?:$|\n|<)/.test(t.s.slice(t.toks[name.last].end))) continue;
    let nouns = false;
    for (let k = name.first; k <= name.last; k++) if (NOUN_ENDING.test(t.toks[k].folded)) nouns = true;
    if (nouns) continue;
    out.push({ start: t.toks[name.first].start, end: t.toks[name.last].end, category: "PERSON", reason: "label" });
  }
  for (const m of t.s.matchAll(BEFORE_ADDRESS)) {
    let lo = 0;
    let hi = t.toks.length;
    while (lo < hi) {
      const mid = lo + hi >> 1;
      if (t.toks[mid].end <= m.index) lo = mid + 1;
      else hi = mid;
    }
    const last = lo - 1;
    if (last < 0 || !/^["”]?$/.test(t.s.slice(t.toks[last].end, m.index)) || !nameWord(t.toks[last])) continue;
    let first = last;
    while (first > 0 && last - first < 2 && nameWord(t.toks[first - 1]) && /^[ \u00A0]$/.test(t.s.slice(t.toks[first - 1].end, t.toks[first].start))) first--;
    out.push({ start: t.toks[first].start, end: t.toks[last].end, category: "PERSON", reason: "label" });
  }
}
var overlaps = (a, b) => a.start < b.end && b.start < a.end;
var ORDER = { "legal-form": 0, title: 1, label: 2, signature: 3, greeting: 4, "first-name": 5, surname: 6, email: 7 };
function nameHints(text, opts = {}) {
  const s = text.length > HINT_LIMIT ? text.slice(0, HINT_LIMIT) : text;
  const t = new Text(s);
  const raw = [];
  companies(t, raw);
  titles(t, raw);
  signatures(t, raw);
  greetings(t, raw);
  firstNames(t, raw);
  surnames(t, raw);
  emails(t, raw);
  labels(t, raw);
  raw.sort((a, b) => b.end - b.start - (a.end - a.start) || ORDER[a.reason] - ORDER[b.reason]);
  const kept = [];
  for (const r of raw) if (!kept.some((k) => overlaps(k, r))) kept.push(r);
  kept.sort((a, b) => a.start - b.start);
  const byKey = /* @__PURE__ */ new Map();
  for (const r of kept) {
    const term = s.slice(r.start, r.end);
    const key = keyOf(term);
    if (!key || byKey.has(key)) continue;
    byKey.set(key, { term, category: r.category, reason: r.reason, at: r.start });
  }
  const people = [...byKey.entries()].filter(([k, v]) => v.category === "PERSON" && k.includes(" "));
  const variants = /* @__PURE__ */ new Map();
  for (const [key, v] of [...byKey.entries()]) {
    if (v.category !== "PERSON" || key.includes(" ")) continue;
    const owners = people.filter(([k]) => {
      const w = k.split(" ");
      return w[0] === key || w[w.length - 1] === key;
    });
    if (owners.length !== 1) continue;
    const owner = owners[0][0];
    variants.set(owner, [...variants.get(owner) ?? [], v.term]);
    byKey.delete(key);
  }
  for (const [key, v] of byKey) {
    if (v.category !== "COMPANY") continue;
    const bare = v.term.replace(ENDS_WITH_LEGAL, "").trim();
    const bareKey = keyOf(bare);
    if (!bareKey || bareKey === key || !bareKey.includes(" ") && bareKey.length < 4 || NOT_NAMES.has(bareKey)) continue;
    const seen = dictionaryMatches(s, compileDictionary([{ term: bare, category: "COMPANY", fuzzy: false }]));
    if (seen.some((x) => !kept.some((k) => k.start <= x.start && x.end <= k.end))) variants.set(key, [...variants.get(key) ?? [], bare]);
  }
  const hints = [];
  for (const [key, v] of byKey) {
    if (opts.ignore?.has(key)) continue;
    const hint = { term: v.term, category: v.category, variants: variants.get(key) ?? [], spans: [], reason: v.reason, key };
    const dict = compileDictionary(hintEntries(hint));
    hint.spans = dictionaryMatches(s, dict).map((x) => ({ start: x.start, end: x.end })).filter((sp) => !opts.covered?.some((c) => overlaps(c, sp)));
    if (hint.spans.length > 0) hints.push(hint);
  }
  return hints.sort((a, b) => a.spans[0].start - b.spans[0].start);
}
function hintEntries(hint, label) {
  const entry = (term) => ({
    term,
    category: hint.category,
    // a typo or a missing umlaut in a long name; a short one exactly, so "Keller" never finds "Kellner"
    fuzzy: termKey(term).replace(/ /g, "").length >= 8,
    ...term === hint.term ? {} : { entity: hint.term },
    ...label === void 0 ? {} : { label }
  });
  return [entry(hint.term), ...hint.variants.map(entry)];
}
function linkNames(entries) {
  const long = entries.filter((e) => e.entity === void 0 && keyOf(e.term).includes(" "));
  return entries.map((e) => {
    if (e.entity !== void 0) return e;
    const key = keyOf(e.term);
    if (!key || key.includes(" ")) return e;
    const owners = long.filter((o) => {
      if (o.category !== e.category) return false;
      const w = keyOf(o.term).split(" ");
      return w[0] === key || w[w.length - 1] === key;
    });
    const distinct = new Set(owners.map((o) => keyOf(o.term)));
    return distinct.size === 1 ? { ...e, entity: owners[0].term } : e;
  });
}
export {
  CONFIDENTIAL_TERMS,
  CONFIDENTIAL_THRESHOLD,
  FUZZY_LIMIT,
  HINT_LIMIT,
  MAX_ENTRIES,
  MAX_INPUT,
  PERSONAL_DATA,
  PLACEHOLDER3 as PLACEHOLDER,
  Pseudonymizer,
  budgetFor,
  categoryOf,
  classify,
  cleanCategory,
  clusterOverlaps,
  compileDictionary,
  customFindings,
  detect,
  detectDetailed,
  detectors,
  detectorsById,
  dictionaryFindings,
  dictionaryMatches,
  editDistance,
  fold,
  hintEntries,
  identityOf,
  isPersonalCategory,
  linkNames,
  nameCategory,
  nameHints,
  parseDictionaryCsv,
  pseudonymSpans,
  redact,
  termKey
};
