// Which attached files are text, and how to read and rewrite their bytes without changing
// anything but the secrets. Pure: no DOM, no browser API beyond TextDecoder and TextEncoder.

/** How much of a file is read to tell text from binary. */
export const SNIFF_BYTES = 8192

/** What the name and the MIME type say about a file before a byte of it is read. `office`: Word, Excel, PowerPoint or OpenDocument, read by office.ts. */
export type Kind = 'text' | 'binary' | 'unknown' | 'office'

// Whole names (lowercase) of files that are text and often hold credentials or configuration.
const TEXT_NAMES = new Set([
  '.env', 'dockerfile', 'containerfile', 'makefile', 'gnumakefile', 'jenkinsfile', 'vagrantfile',
  'procfile', 'gemfile', 'rakefile', 'brewfile', 'podfile', 'caddyfile', 'justfile', 'pipfile',
  'kubeconfig', 'config', 'credentials', 'id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519',
  'id_ecdsa_sk', 'id_ed25519_sk', 'authorized_keys', 'known_hosts', '.npmrc', '.yarnrc',
  '.yarnrc.yml', '.netrc', '_netrc', '.pgpass', '.pypirc', '.gitconfig', '.git-credentials',
  '.gitignore', '.dockerignore', '.editorconfig', '.htaccess', '.htpasswd', '.bashrc',
  '.bash_profile', '.profile', '.zshrc', '.zprofile', '.zshenv', '.bash_history', '.zsh_history',
  '.python_history', '.psql_history', '.mysql_history', '.boto', '.s3cfg', '.envrc', '.dockercfg',
  'license', 'readme', 'changelog', 'codeowners',
])

// Extensions (lowercase, without the dot) of text files: keys and certificates in PEM, secrets
// and infrastructure files, data exports, logs, documents written as text, and source code.
const TEXT_EXTENSIONS = new Set([
  // keys, certificates, credentials
  'env', 'pem', 'key', 'crt', 'cer', 'csr', 'pub', 'asc', 'p8', 'ppk', 'ovpn', 'npmrc', 'netrc',
  'pgpass', 'htpasswd',
  // infrastructure and configuration
  'tfvars', 'tfstate', 'tf', 'hcl', 'nomad', 'json', 'jsonc', 'json5', 'ndjson', 'jsonl',
  'geojson', 'har', 'ipynb', 'yml', 'yaml', 'toml', 'ini', 'cfg', 'conf', 'config', 'cnf',
  'properties', 'props', 'xml', 'plist', 'service', 'socket', 'timer', 'desktop', 'nix',
  'dhall', 'rego', 'bicep', 'cue', 'jsonnet', 'libsonnet', 'http', 'rest', 'lock', 'sum', 'mod',
  // data and logs
  'csv', 'tsv', 'psv', 'log', 'out', 'err', 'trace', 'txt', 'text', 'sql', 'psql', 'diff',
  'patch', 'eml', 'mbox', 'vcf', 'ics', 'srt', 'vtt',
  // documents written as text
  'md', 'markdown', 'mdx', 'rst', 'adoc', 'asciidoc', 'org', 'tex',
  // shells and scripts
  'sh', 'bash', 'zsh', 'fish', 'ksh', 'csh', 'ps1', 'psm1', 'psd1', 'bat', 'cmd', 'vbs', 'reg',
  'ahk',
  // source code
  'js', 'mjs', 'cjs', 'jsx', 'ts', 'mts', 'cts', 'tsx', 'vue', 'svelte', 'astro', 'py', 'pyw',
  'pyi', 'rb', 'erb', 'go', 'rs', 'java', 'kt', 'kts', 'scala', 'sc', 'sbt', 'groovy', 'gradle',
  'swift', 'm', 'mm', 'c', 'h', 'cc', 'cpp', 'cxx', 'hpp', 'hh', 'hxx', 'cs', 'csx', 'fs', 'fsx',
  'vb', 'php', 'phtml', 'pl', 'pm', 'lua', 'r', 'rmd', 'jl', 'dart', 'ex', 'exs', 'erl', 'hrl',
  'hs', 'clj', 'cljs', 'cljc', 'edn', 'elm', 'ml', 'mli', 'nim', 'zig', 'sol', 'graphql', 'gql',
  'proto', 'thrift', 'avsc', 'prisma', 'cabal', 'html', 'htm', 'xhtml', 'css', 'scss', 'sass',
  'less', 'styl', 'j2', 'jinja', 'jinja2', 'tpl', 'tmpl', 'mustache', 'hbs', 'handlebars', 'ejs',
  'pug', 'liquid', 'twig', 'cshtml', 'razor',
])

// Extensions of files that are not text: images, audio and video, office documents and PDF,
// archives and packages, executables and compiled code, fonts, databases and model weights.
// These are let through untouched and without delay, except the Office formats isOfficeFile
// knows, which are read first.
const BINARY_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'jpe', 'jfif', 'gif', 'webp', 'bmp', 'ico', 'icns', 'tif', 'tiff', 'heic',
  'heif', 'avif', 'jxl', 'psd', 'ai', 'eps', 'raw', 'cr2', 'nef', 'dng', 'svg', 'svgz',
  'pdf', 'doc', 'docx', 'docm', 'dot', 'dotx', 'xls', 'xlsx', 'xlsm', 'xlsb', 'xlt', 'xltx', 'ppt',
  'pptx', 'pptm', 'pps', 'ppsx', 'pot', 'potx', 'odt', 'ods', 'odp', 'odg', 'odf', 'rtf', 'pages',
  'numbers', 'epub', 'mobi', 'azw', 'azw3',
  'zip', 'gz', 'tgz', 'bz2', 'tbz', 'xz', 'txz', 'zst', 'lz', 'lz4', 'lzma', '7z', 'rar', 'tar',
  'cab', 'jar', 'war', 'ear', 'aar', 'apk', 'aab', 'ipa', 'xpi', 'crx', 'deb', 'rpm', 'dmg',
  'pkg', 'msi', 'msix', 'appx', 'iso', 'img', 'vhd', 'vhdx', 'vmdk', 'qcow2',
  'exe', 'dll', 'so', 'dylib', 'a', 'lib', 'o', 'ko', 'bin', 'class', 'pyc', 'pyo', 'pyd', 'wasm',
  'node', 'beam',
  'mp3', 'mp4', 'm4a', 'm4v', 'aac', 'wav', 'flac', 'ogg', 'oga', 'ogv', 'opus', 'mov', 'avi',
  'mkv', 'webm', 'wmv', 'wma', 'flv', '3gp', 'mid', 'midi',
  'ttf', 'otf', 'woff', 'woff2', 'eot',
  'sqlite', 'sqlite3', 'db', 'mdb', 'accdb', 'dbf', 'parquet', 'avro', 'orc', 'arrow', 'feather',
  'npy', 'npz', 'pkl', 'pickle', 'h5', 'hdf5', 'pt', 'pth', 'ckpt', 'onnx', 'safetensors',
  'tflite', 'glb', 'jks', 'keystore', 'p12', 'pfx', 'der', 'gpg', 'kdbx', 'blend', 'fbx', 'stl',
  'sketch', 'fig', 'xd', 'indd', 'swf', 'torrent',
])

const TEXT_MIME = new Set([
  'application/json', 'application/xml', 'application/x-yaml', 'application/yaml',
  'application/toml', 'application/x-toml', 'application/javascript', 'application/x-javascript',
  'application/ecmascript', 'application/typescript', 'application/x-typescript',
  'application/x-sh', 'application/x-shellscript', 'application/x-csh', 'application/x-perl',
  'application/x-python', 'application/x-ruby', 'application/x-php', 'application/x-httpd-php',
  'application/sql', 'application/x-sql', 'application/x-pem-file',
  'application/pem-certificate-chain', 'application/x-x509-ca-cert', 'application/csv',
  'application/x-csv', 'application/x-ndjson', 'application/graphql', 'application/x-tex',
  'application/x-latex', 'application/x-subrip', 'application/x-www-form-urlencoded',
  'application/mbox', 'application/x-desktop', 'application/x-powershell', 'message/rfc822',
])

const BINARY_MIME_PREFIXES = [
  'image/', 'audio/', 'video/', 'font/', 'application/vnd.ms-', 'application/vnd.openxmlformats',
  'application/vnd.oasis.opendocument', 'application/vnd.apple.',
]
const BINARY_MIME = new Set([
  'text/rtf', 'application/rtf', 'application/pdf', 'application/zip',
  'application/x-zip-compressed', 'application/gzip', 'application/x-gzip', 'application/x-tar',
  'application/x-bzip2', 'application/x-xz', 'application/zstd', 'application/x-7z-compressed',
  'application/vnd.rar', 'application/x-rar-compressed', 'application/java-archive',
  'application/x-msdownload', 'application/x-executable', 'application/x-mach-binary',
  'application/x-sharedlib', 'application/wasm', 'application/msword', 'application/epub+zip',
  'application/x-apple-diskimage', 'application/x-iso9660-image',
  'application/vnd.android.package-archive', 'application/x-sqlite3', 'application/vnd.sqlite3',
  'application/x-pkcs12', 'application/pkcs12',
])

/** Extensions of the formats read here: Office Open XML and OpenDocument, documents, workbooks, presentations and their templates. */
const OFFICE_EXTENSIONS = new Set([
  'docx', 'docm', 'dotx', 'dotm', 'xlsx', 'xlsm', 'xltx', 'xltm', 'pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm',
  'odt', 'ott', 'ods', 'ots', 'odp', 'otp',
])
const OFFICE_MIME_PREFIXES = ['application/vnd.openxmlformats-officedocument.', 'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.presentation']
const OFFICE_MIME = new Set([
  'application/vnd.ms-word.document.macroenabled.12', 'application/vnd.ms-word.template.macroenabled.12',
  'application/vnd.ms-excel.sheet.macroenabled.12', 'application/vnd.ms-excel.template.macroenabled.12',
  'application/vnd.ms-powerpoint.presentation.macroenabled.12', 'application/vnd.ms-powerpoint.slideshow.macroenabled.12',
  'application/vnd.ms-powerpoint.template.macroenabled.12',
])

/** Whether a file is one of the formats read here, by its name or, without an extension, its MIME type. */
export function isOfficeFile(name: string, type: string): boolean {
  const base = (name.split(/[\\/]/).pop() ?? '').toLowerCase()
  const dot = base.lastIndexOf('.')
  if (dot > 0) return OFFICE_EXTENSIONS.has(base.slice(dot + 1))
  const t = type.toLowerCase().split(';')[0]!.trim()
  return OFFICE_MIME.has(t) || OFFICE_MIME_PREFIXES.some((p) => t.startsWith(p))
}

/** The last part of a path, lowercased. */
function baseName(name: string): string {
  return (name.split(/[\\/]/).pop() ?? '').toLowerCase()
}

/** The extension without its dot; none for a name whose only dot leads it (`.env`). */
function extensionOf(base: string): string {
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1) : ''
}

function kindByName(name: string): Kind {
  const base = baseName(name)
  if (TEXT_NAMES.has(base) || base.startsWith('.env.')) return 'text'
  const ext = extensionOf(base)
  if (TEXT_EXTENSIONS.has(ext)) return 'text'
  if (BINARY_EXTENSIONS.has(ext)) return 'binary'
  return 'unknown'
}

function kindByType(type: string): Kind {
  const t = type.toLowerCase().split(';')[0]!.trim()
  if (BINARY_MIME.has(t) || BINARY_MIME_PREFIXES.some((p) => t.startsWith(p))) return 'binary'
  if (t.startsWith('text/') || TEXT_MIME.has(t)) return 'text'
  if (/^application\/[\w.+-]+\+(json|xml)$/.test(t)) return 'text'
  return 'unknown'
}

/**
 * What a file is, from its name and MIME type. The name is asked first: browsers report a
 * TypeScript file as video/mp2t and, on Windows with Excel installed, a CSV export as
 * application/vnd.ms-excel, and an `.env` file has no type at all.
 */
export function classifyFile(name: string, type: string): Kind {
  if (isOfficeFile(name, type)) return 'office'
  const byName = kindByName(name)
  return byName !== 'unknown' ? byName : kindByType(type)
}

/** How the first bytes of a file read. */
export type Sniffed = 'utf-8' | 'utf-16le' | 'utf-16be' | 'legacy' | 'binary'

/** Whether UTF-16 after its byte order mark holds a NUL character: a code unit of two zero bytes, in either byte order. */
function utf16HasNul(head: Uint8Array): boolean {
  for (let i = 2; i + 1 < head.length; i += 2) if (head[i] === 0 && head[i + 1] === 0) return true
  return false
}

/**
 * Read the start of a file. UTF-16 is known by its byte order mark (what Windows PowerShell
 * writes); otherwise a NUL byte means binary, valid UTF-8 means UTF-8, and anything else is a
 * single-byte encoding such as Windows-1252 (a CSV saved by Excel). A multibyte character cut
 * at the end of the sample is not counted against it.
 */
export function sniff(head: Uint8Array): Sniffed {
  if (head[0] === 0xff && head[1] === 0xfe) return utf16HasNul(head) ? 'binary' : 'utf-16le'
  if (head[0] === 0xfe && head[1] === 0xff) return utf16HasNul(head) ? 'binary' : 'utf-16be'
  if (head.includes(0)) return 'binary'
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head, { stream: true })
    return 'utf-8'
  } catch {
    return 'legacy'
  }
}

/**
 * Whether a file is checked, from how it was classified and how its first bytes read. A file
 * named as text is read in any encoding, but not when its first bytes hold a NUL (a Keynote
 * `.key`, a certificate in DER): that is binary whatever the name says. A file of unknown kind
 * is text only when it reads as UTF-8 or as UTF-16 with a byte order mark.
 */
export function isTextFile(kind: Kind, sniffed: Sniffed): boolean {
  if (kind === 'binary' || sniffed === 'binary') return false
  return kind === 'text' || sniffed !== 'legacy'
}

/** The encoding a file was read in, so its redacted copy is written back in the same one. */
export type Encoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252'

/**
 * Decode a file's bytes so that encodeText gives the same bytes back: a byte order mark stays in
 * the text (as U+FEFF), and bytes that are not valid in the encoding the start suggested are read
 * as Windows-1252, where every byte is one character.
 */
export function decodeText(bytes: Uint8Array): { text: string; encoding: Encoding } {
  const tryDecode = (encoding: 'utf-8' | 'utf-16le' | 'utf-16be') => {
    try {
      return { text: new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes), encoding }
    } catch {
      return null
    }
  }
  const bom = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : null
  const wide = bom ? tryDecode(bom) : null
  return wide ?? tryDecode('utf-8') ?? { text: decode1252(bytes), encoding: 'windows-1252' }
}

// Bytes 0x80 to 0x9F of Windows-1252 as the WHATWG Encoding Standard maps them; every other byte
// is the code point of the same number. The five bytes with no character of their own map to
// the C1 control of their number, so each of the 256 bytes is a different character and the
// table read back is exact. Written out because Node's TextDecoder reads 'windows-1252' as
// ISO-8859-1 in some versions (20.20 does), where 0x80 is not the euro sign.
const CP1252_80_9F = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152, 0x8d, 0x17d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122, 0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
]

function decode1252(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 8192) {
    const units = Array.from(bytes.subarray(i, i + 8192), (b) => (b >= 0x80 && b < 0xa0 ? CP1252_80_9F[b - 0x80]! : b))
    text += String.fromCharCode(...units)
  }
  return text
}

let cp1252: Map<number, number> | undefined
function cp1252Bytes(): Map<number, number> {
  if (!cp1252) {
    const all = decode1252(Uint8Array.from({ length: 256 }, (_, i) => i))
    cp1252 = new Map([...all].map((ch, i) => [ch.charCodeAt(0), i]))
  }
  return cp1252
}

/**
 * Encode text in the encoding it was read in. A character Windows-1252 has no byte for (only a
 * placeholder's brackets) is written as UTF-8, which is how a chat site reading the file will
 * most likely decode it.
 */
export function encodeText(text: string, encoding: Encoding): Uint8Array {
  if (encoding === 'utf-8') return new TextEncoder().encode(text)
  if (encoding === 'windows-1252') {
    const table = cp1252Bytes()
    const parts: Uint8Array[] = []
    let run = new Uint8Array(text.length)
    let n = 0
    for (const ch of text) {
      const b = ch.length === 1 ? table.get(ch.charCodeAt(0)) : undefined
      if (b !== undefined) {
        run[n++] = b
        continue
      }
      parts.push(run.subarray(0, n), new TextEncoder().encode(ch))
      run = run.subarray(n)
      n = 0
    }
    parts.push(run.subarray(0, n))
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
    let at = 0
    for (const p of parts) {
      out.set(p, at)
      at += p.length
    }
    return out
  }
  const out = new Uint8Array(text.length * 2)
  const little = encoding === 'utf-16le'
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i)
    out[2 * i + (little ? 0 : 1)] = unit & 0xff
    out[2 * i + (little ? 1 : 0)] = unit >> 8
  }
  return out
}
