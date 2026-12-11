var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __esm = (fn, res, err) => function __init() {
  if (err) throw err[0];
  try {
    return fn && (res = (0, fn[__getOwnPropNames(fn)[0]])(fn = 0)), res;
  } catch (e) {
    throw err = [e], e;
  }
};
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// packages/cli/src/core.ts
import { detect, detectors, MAX_INPUT, PERSONAL_DATA } from "./engine.js";
function maskValue(v) {
  if (v.length <= 10) return "\u2022".repeat(Math.max(4, v.length));
  const shown2 = v.length < 20 ? 2 : v.length < 40 ? 4 : 8;
  const head = Math.ceil(shown2 / 2);
  return `${v.slice(0, head)}\u2026${v.slice(v.length - (shown2 - head))}`;
}
function detectAll(text, config) {
  if (text.length <= MAX_INPUT) return onePerSpan(detect(text, config));
  const out = [];
  for (let off = 0; ; off += MAX_INPUT - 2 * HALF) {
    const last = off + MAX_INPUT >= text.length;
    const lo = off === 0 ? 0 : off + HALF;
    const hi = last ? Infinity : off + MAX_INPUT - HALF;
    for (const f of detect(text.slice(off, off + MAX_INPUT), config)) {
      const start = f.start + off;
      if (start < lo || start >= hi) continue;
      const end = f.end + off;
      out.push({ ...f, id: `${f.type}:${start}:${end}`, start, end });
    }
    if (last) break;
  }
  return onePerSpan(out.sort((a, b) => a.start - b.start || b.end - a.end || a.type.localeCompare(b.type)));
}
function onePerSpan(found) {
  const best = /* @__PURE__ */ new Map();
  for (const f of found) {
    const key = `${f.start}:${f.end}`;
    const seen = best.get(key);
    if (!seen || BY_NAME.has(seen.type) && !BY_NAME.has(f.type)) best.set(key, f);
  }
  return found.filter((f) => best.get(`${f.start}:${f.end}`) === f);
}
var HALF, BY_NAME;
var init_core = __esm({
  "packages/cli/src/core.ts"() {
    "use strict";
    HALF = 25e4;
    BY_NAME = /* @__PURE__ */ new Set(["env_secret", "generic_high_entropy", "secret_assignment", "http_auth_header", "url_credential_param", "password_in_text"]);
  }
});

// packages/cli/src/allow.ts
import { readFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
function globToRegExp(glob, opts = {}) {
  let re = "";
  let braces2 = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "\\" && i + 1 < glob.length) {
      re += escape(glob[++i]);
    } else if (c === "*") {
      if (glob[i + 1] === "*") {
        const atStart = i === 0 || glob[i - 1] === "/";
        i++;
        if (atStart && glob[i + 1] === "/") {
          re += "(?:.*/)?";
          i++;
        } else re += ".*";
      } else re += "[^/]*";
    } else if (c === "?") {
      re += "[^/]";
    } else if (c === "[") {
      const end = glob.indexOf("]", i + 2);
      if (end === -1) {
        re += "\\[";
        continue;
      }
      let body = glob.slice(i + 1, end);
      if (body.startsWith("!")) body = "^" + body.slice(1);
      re += "[" + body.replace(/\\/g, "\\\\") + "]";
      i = end;
    } else if (c === "{") {
      braces2++;
      re += "(?:";
    } else if (c === "," && braces2 > 0) {
      re += "|";
    } else if (c === "}" && braces2 > 0) {
      braces2--;
      re += ")";
    } else re += escape(c);
  }
  re += ")".repeat(braces2);
  const flags = opts.foldCase ?? FOLD_CASE ? "i" : "";
  return new RegExp(opts.anyDepth ? `^(?:.*/)?${re}$` : `^${re}$`, flags);
}
function escape(c) {
  return /[.*+?^${}()|[\]\\/]/.test(c) ? "\\" + c : c;
}
function parseIgnore(text) {
  const rules = [];
  for (const raw of text.split(/\r?\n/)) {
    let line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith("!")) continue;
    if (line.split("/").includes("..")) continue;
    const dirOnly = line.endsWith("/");
    if (dirOnly) line = line.replace(/\/+$/, "");
    const anchored = line.includes("/");
    line = line.replace(/^\/+/, "");
    if (line === "") continue;
    rules.push({ re: globToRegExp(line, { anyDepth: !anchored }), dirOnly });
  }
  return rules;
}
function matchesRules(rules, rel, isDir) {
  if (rules.length === 0 || rel === "" || rel.startsWith("../")) return false;
  const parts = rel.split("/");
  for (let n = parts.length; n > 0; n--) {
    const candidate = parts.slice(0, n).join("/");
    const dir = n < parts.length || isDir;
    for (const r of rules) if ((dir || !r.dirOnly) && r.re.test(candidate)) return true;
  }
  return false;
}
function rulesIn(dir) {
  let rules = cache.get(dir);
  if (rules === void 0) {
    try {
      rules = parseIgnore(readFileSync(join(dir, IGNORE_FILE), "utf8"));
    } catch {
      rules = [];
    }
    cache.set(dir, rules);
  }
  return rules;
}
function allowedBy(real2, isDir = false) {
  let dir = isDir ? real2 : dirname(real2);
  for (; ; ) {
    const rel = relative(dir, real2).split(sep).join("/");
    if (matchesRules(rulesIn(dir), rel, isDir)) return join(dir, IGNORE_FILE);
    const up = dirname(dir);
    if (up === dir) return void 0;
    dir = up;
  }
}
var IGNORE_FILE, FOLD_CASE, cache;
var init_allow = __esm({
  "packages/cli/src/allow.ts"() {
    "use strict";
    IGNORE_FILE = ".contextiaignore";
    FOLD_CASE = process.platform === "win32" || process.platform === "darwin";
    cache = /* @__PURE__ */ new Map();
  }
});

// packages/cli/src/command-reads.ts
import { existsSync } from "node:fs";
import { dirname as dirname2, join as join2, resolve } from "node:path";
function segments(command2) {
  const out = [];
  let cur = "";
  let piped = false;
  let quote = "";
  const end = (next) => {
    out.push({ text: cur, piped });
    cur = "";
    piped = next;
  };
  for (let i = 0; i < command2.length; i++) {
    const c = command2[i];
    if (quote) {
      if (c === quote) quote = "";
      else if (c === "\\" && quote === '"' && i + 1 < command2.length) {
        cur += c + command2[++i];
        continue;
      }
      cur += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      cur += c;
      continue;
    }
    if (c === "\\" && i + 1 < command2.length) {
      cur += c + command2[++i];
      continue;
    }
    const redirect = c === "&" && (command2[i - 1] === ">" || command2[i - 1] === "<" || command2[i + 1] === ">");
    if (c === "|") {
      if (command2[i + 1] === "|") {
        i++;
        end(false);
      } else {
        if (command2[i + 1] === "&") i++;
        end(true);
      }
      continue;
    }
    if (!redirect && c === "&") {
      if (command2[i + 1] === "&") i++;
      end(false);
      continue;
    }
    if (";\n()`".includes(c) || c === "$" && command2[i + 1] === "(") {
      if (c === "$") i++;
      end(false);
      continue;
    }
    cur += c;
  }
  end(false);
  return out.map((s) => ({ text: s.text.trim(), piped: s.piped })).filter((s) => s.text !== "");
}
function unescape(word) {
  return word.replace(/\\([^A-Za-z0-9._-])/g, "$1");
}
function ansiC(s) {
  return s.replace(/\\(x[0-9A-Fa-f]{1,2}|u[0-9A-Fa-f]{1,4}|U[0-9A-Fa-f]{1,8}|[0-7]{1,3}|c.|.)/g, (_m, e) => {
    const c = e[0];
    if (c === "x" || c === "u" || c === "U") return String.fromCodePoint(Math.min(parseInt(e.slice(1), 16), 1114111));
    if (/[0-7]/.test(c)) return String.fromCharCode(parseInt(e, 8) & 255);
    if (c === "c") return String.fromCharCode(e.charCodeAt(1) & 31);
    return C_ESCAPES[c] ?? c;
  });
}
function words(segment) {
  const out = [];
  const re = /(<<<|<<-?|[0-9]*<&[0-9-]*|[0-9]*<>?|&>>?|[0-9]*>>?[|&]?[0-9-]*)|\$'((?:[^'\\]|\\.)*)'|\$?"((?:[^"\\]|\\.)*)"|'([^']*)'|((?:\$(?!['"])|[^\s"'<>\\$]|\\.)+)/g;
  let m;
  let joined = null;
  let last = -1;
  while ((m = re.exec(segment)) !== null) {
    const piece = m[1] ?? (m[2] !== void 0 ? ansiC(m[2]) : m[3] !== void 0 ? unescape(m[3]) : m[4] ?? unescape(m[5] ?? ""));
    if (m[1] === void 0 && joined !== null && m.index === last) joined += piece;
    else {
      if (joined !== null) out.push(joined);
      joined = piece;
    }
    if (m[1] !== void 0) {
      out.push(joined);
      joined = null;
    }
    last = re.lastIndex;
  }
  if (joined !== null) out.push(joined);
  return out;
}
function program(word) {
  const plain = word.replace(/^.*[\\/]/, "").toLowerCase();
  const name = plain.endsWith(".exe") ? plain.slice(0, -4) : plain;
  if (!/^[A-Za-z]:/.test(word) && word.includes("\\")) {
    const bare = word.replace(/\\/g, "").replace(/^.*\//, "").toLowerCase();
    if (known(bare)) return bare;
  }
  return name;
}
function known(name) {
  return PRINTERS.has(name) || GREPS.has(name) || SHELLS.has(name) || WRAPPERS.has(name) || CHDIR.has(name) || COPIERS.has(name) || INTERPRETERS.has(name) || RUNNERS.has(name) || EDITORS.has(name) || ["eval", "find", "git", "openssl", "curl", "wget", "cmd", "source", "busybox", "toybox", "split", "popd"].includes(name);
}
function prepare(command2, top) {
  const plain = command2.replace(/\$\(\s*pwd\s*\)|`\s*pwd\s*`|\$\{PWD\}|\$PWD\b/g, ".").replace(/\$\(\s*git\s+rev-parse\s+--show-toplevel\s*\)|`\s*git\s+rev-parse\s+--show-toplevel\s*`/g, top).replace(/\$\{HOME\}|\$HOME\b/g, "~").replace(/(^|[\s"'=:])~\+(?=[\\/\s"']|$)/g, "$1.").replace(/\$\(\s*(?:which|command\s+-v|type\s+-p)\s+([\w.+-]+)\s*\)|`\s*(?:which|command\s+-v)\s+([\w.+-]+)\s*`/g, (_m, a, b) => a ?? b ?? "").replace(/\$\(\s*(?:echo|printf)\s+(?:-[neE]+\s+)?([^()`$]*?)\s*\)/g, "$1").replace(/\$\(\s*ls((?:\s+-[a-zA-Z]+)*)((?:\s+[^\s()`$|;&<>-][^\s()`$|;&<>]*)?)\s*\)/g, (_m, opts, dir) => {
    const d = dir.trim() === "" ? "" : `${dir.trim().replace(/\/+$/, "")}/`;
    return /a|A/.test(opts) ? `${d}* ${d}.*` : `${d}*`;
  });
  const lines2 = plain.split("\n");
  const kept = [];
  const scripts = [];
  const open = [];
  for (const line of lines2) {
    const doc = open[0];
    if (doc !== void 0) {
      if (line.replace(/^\t+/, "") === doc.end) {
        open.shift();
        const body = doc.body.join("\n");
        if (SHELLS.has(doc.who)) scripts.push({ shell: true, text: body });
        else if (INTERPRETERS.has(doc.who)) scripts.push({ shell: false, text: body });
        else if (!doc.quoted) {
          for (const m of body.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)) scripts.push({ shell: true, text: m[1] ?? m[2] ?? "" });
        }
      } else doc.body.push(line);
      continue;
    }
    kept.push(line);
    for (const m of line.matchAll(/(?<!<)<<-?(?!<)\s*(\\?)(["']?)([A-Za-z_][\w.-]*)\2/g)) {
      const before = segments(line.slice(0, m.index));
      const last = before[before.length - 1];
      const ws = last ? words(last.text) : [];
      const who = ws.map(program).find((w) => !WRAPPERS.has(w) && !/^[A-Za-z_]\w*=/.test(w)) ?? "";
      open.push({ end: m[3], who, quoted: m[1] !== "" || m[2] !== "", body: [] });
    }
  }
  return { text: kept.join("\n"), scripts };
}
function braces(word) {
  const m = /^(.*?)(?<!\$)\{([^{}]*,[^{}]*)\}(.*)$/.exec(word);
  if (m === null) return [word];
  return m[2].split(",").flatMap((x) => braces(m[1] + x + m[3])).slice(0, 50);
}
function toRegExp(pats, o) {
  const parts = pats.map((p) => {
    if (o.fixed) return p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    let s = p.replace(/\[:alpha:\]/g, "A-Za-z").replace(/\[:digit:\]/g, "0-9").replace(/\[:alnum:\]/g, "A-Za-z0-9").replace(/\[:upper:\]/g, "A-Z").replace(/\[:lower:\]/g, "a-z").replace(/\[:space:\]/g, "\\s").replace(/\[:xdigit:\]/g, "0-9A-Fa-f").replace(/\[:punct:\]/g, "!-/:-@\\[-`{-~");
    if (o.basic) s = s.replace(/\\([(){}|+?])|([(){}|+?])/g, (_m, esc, bare) => esc ?? "\\" + bare);
    return s;
  });
  try {
    const body = parts.map((p) => `(?:${p})`).join("|");
    return new RegExp(o.word ? `(?<![\\w])(?:${body})(?![\\w])` : body, o.icase ? "i" : "");
  } catch {
    return void 0;
  }
}
function grepCall(name, args2) {
  const gitGrep = name === "git-grep";
  const rg = name === "rg" || name === "ag" || name === "ack" || name === "ack-grep";
  const pats = [];
  const positional = [];
  let recursive = rg || gitGrep;
  let hidden = !rg;
  let noIgnore = false;
  let untracked = false;
  let noIndex = false;
  let noExcludeStandard = false;
  let fromFile = false;
  let dashDash = false;
  let icase = false;
  let fixed = name === "fgrep";
  let basic = name === "grep" || gitGrep;
  let word = false;
  let wide = false;
  let quiet = false;
  let around = 0;
  const include = [];
  const exclude = [];
  const excludeDir = [];
  const types2 = [];
  const typesNot = [];
  const context = (v) => {
    if (v !== void 0 && /^\d+$/.test(v)) around = Math.max(around, Number(v));
    else wide = true;
  };
  const glob = (v) => {
    if (v === void 0 || v === "") return;
    if (v.startsWith("!")) {
      exclude.push(v.slice(1));
      if (!v.includes("/")) excludeDir.push(v.slice(1));
    } else include.push(v);
  };
  for (let k = 0; k < args2.length; k++) {
    const a = args2[k];
    if (a === "--") {
      positional.push(...args2.slice(k + 1));
      dashDash = true;
      break;
    }
    if (!a.startsWith("-") || a === "-") {
      positional.push(a);
      continue;
    }
    if (a === "-e" || a === "--regexp") {
      if (args2[k + 1] !== void 0) pats.push(args2[++k]);
      continue;
    }
    if (a.startsWith("--regexp=")) {
      pats.push(a.slice(9));
      continue;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const opt = eq === -1 ? a : a.slice(0, eq);
      const takes = GREP_LONG_ARG.test(opt);
      const value2 = eq !== -1 ? a.slice(eq + 1) : takes ? args2[k + 1] : void 0;
      if (eq === -1 && takes) k++;
      if (/^--(recursive|dereference-recursive)$/.test(opt)) recursive = true;
      else if (opt === "--directories") recursive ||= value2 === "recurse";
      else if (opt === "--hidden") hidden = true;
      else if (/^--(no-ignore|no-ignore-vcs|unrestricted)$/.test(opt)) [hidden, noIgnore] = [true, true];
      else if (opt === "--ignore-case" || rg && opt === "--smart-case") icase = true;
      else if (opt === "--fixed-strings") fixed = true;
      else if (/^--(extended-regexp|perl-regexp|pcre2?)$/.test(opt)) basic = false;
      else if (opt === "--word-regexp") word = true;
      else if (/^--(invert-match|passthru|passthrough|function-context)$/.test(opt)) wide = true;
      else if (/^--(after-context|before-context|context)$/.test(opt)) context(value2);
      else if (opt === "--null-data") around = Infinity;
      else if (/^--(files-with-matches|files-without-match|name-only|count|quiet|silent|files|count-matches)$/.test(opt)) quiet = true;
      else if (opt === "--include") glob(value2);
      else if (opt === "--exclude" && value2 !== void 0) exclude.push(value2);
      else if (opt === "--exclude-dir" && value2 !== void 0) excludeDir.push(value2);
      else if (opt === "--glob" || opt === "--iglob") glob(value2);
      else if (opt === "--type" && value2 !== void 0) types2.push(value2);
      else if (opt === "--type-not" && value2 !== void 0) typesNot.push(value2);
      else if (opt === "--file") [fromFile, wide] = [true, true];
      else if (opt === "--untracked") untracked = true;
      else if (opt === "--no-index") noIndex = true;
      else if (opt === "--no-exclude-standard") noExcludeStandard = true;
      continue;
    }
    for (let j = 1; j < a.length; j++) {
      const f = a[j];
      const lastChar = j === a.length - 1;
      const value2 = () => lastChar ? args2[++k] : a.slice(j + 1);
      if ("ABC".includes(f)) {
        context(value2());
        break;
      }
      if (/[0-9]/.test(f)) {
        const digits = /^\d+/.exec(a.slice(j))[0];
        context(digits);
        j += digits.length - 1;
        continue;
      }
      if (f === "e") {
        const v = value2();
        if (v !== void 0) pats.push(v);
        break;
      }
      if (f === "f") {
        value2();
        fromFile = true;
        wide = true;
        break;
      }
      if (rg && f === "g") {
        glob(value2());
        break;
      }
      if (rg && (f === "t" || f === "T")) {
        const v = value2();
        if (v !== void 0) (f === "t" ? types2 : typesNot).push(v);
        break;
      }
      if (!rg && !gitGrep && f === "d") {
        recursive ||= value2() === "recurse";
        break;
      }
      if ("mdD".includes(f) || rg && "Mjr".includes(f)) {
        if (lastChar) k++;
        break;
      }
      if (f === "r" || f === "R") recursive = true;
      else if (f === "u" && rg) [hidden, noIgnore] = [true, true];
      else if (f === "u" || f === ".") hidden = true;
      else if (f === "i" || f === "y" || rg && f === "S") icase = true;
      else if (f === "F") fixed = true;
      else if (f === "E" || f === "P") basic = false;
      else if (f === "G") basic = true;
      else if (f === "w") word = true;
      else if (f === "v" || gitGrep && f === "W") wide = true;
      else if (f === "z" && !rg) around = Infinity;
      else if ("lLcq".includes(f) || gitGrep && f === "O") quiet = true;
    }
  }
  if (pats.length === 0 && !fromFile && positional.length > 0) pats.push(positional.shift());
  if (rg) basic = false;
  let files = positional;
  if (gitGrep) {
    const specs = files.filter((f) => /[*?[]/.test(f));
    include.push(...specs.map((s) => s.replace(/^\.\//, "")));
    files = files.filter((f) => !specs.includes(f) && (dashDash || !REVISION.test(f)));
  }
  if (files.length === 0 && recursive) files = ["."];
  const tree = recursive ? {
    hidden,
    include: include.length > 0 ? include : void 0,
    exclude: exclude.length > 0 ? exclude : void 0,
    excludeDir: excludeDir.length > 0 ? excludeDir : void 0,
    types: types2.length > 0 ? types2 : void 0,
    typesNot: typesNot.length > 0 ? typesNot : void 0,
    git: gitGrep ? noIndex || untracked && noExcludeStandard ? void 0 : untracked ? "unignored" : "tracked" : name === "rg" && !noIgnore ? "unignored" : void 0
  } : void 0;
  const match = wide || pats.length === 0 ? void 0 : toRegExp(pats, { fixed, basic, icase, word });
  return { match, around: match !== void 0 && around > 0 ? around : void 0, files, tree, quiet };
}
function operands(args2) {
  const list = [];
  let target;
  for (let k = 0; k < args2.length; k++) {
    const a = args2[k];
    if (a === "-t" || a === "--target-directory" || /^-destination$/i.test(a)) target = args2[++k];
    else if (a.startsWith("--target-directory=")) target = a.slice(19);
    else if (/^-(path|literalpath)$/i.test(a)) list.push(args2[++k] ?? "");
    else if (!a.startsWith("-")) list.push(a);
  }
  return { list: list.filter((x) => x !== ""), target };
}
function basename(p) {
  return p.replace(/[\\/]+$/, "").replace(/^.*[\\/]/, "");
}
function gitTop(cwd) {
  if (cwd === void 0) return ".";
  let d = resolve(cwd);
  for (let k = 0; k < 64; k++) {
    if (existsSync(join2(d, ".git"))) return d;
    const up = dirname2(d);
    if (up === d) break;
    d = up;
  }
  return ".";
}
function commandFiles(command2, cwd) {
  const st = {
    dir: "",
    stack: [],
    prev: "",
    funcs: /* @__PURE__ */ new Map(),
    echoed: void 0,
    vars: /* @__PURE__ */ new Map(),
    copies: /* @__PURE__ */ new Map(),
    reads: [],
    words: /* @__PURE__ */ new Set(),
    listed: void 0,
    findGlobs: /* @__PURE__ */ new Set(),
    sink: void 0,
    depth: 0,
    top: gitTop(cwd)
  };
  run(command2, st);
  for (let round = 0; round < 2; round++) {
    for (const r of [...st.reads]) {
      for (const src of st.copies.get(r.path) ?? []) {
        if (!st.reads.some((x) => x.path === src && x.match === r.match)) st.reads.push({ ...r, path: src });
      }
    }
  }
  const seen = /* @__PURE__ */ new Set();
  const reads = st.reads.filter((r) => {
    const key = `${r.glob ?? ""}|${JSON.stringify(r.tree ?? null)}|${r.around ?? ""}|${r.match?.source ?? ""}|${r.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return { reads, words: [...st.words] };
}
function run(command2, st) {
  if (st.depth > 4) return;
  st.depth++;
  const prepared = prepare(command2, st.top);
  const { scripts } = prepared;
  let text = prepared.text;
  text = text.replace(/(?:\bfunction\s+([A-Za-z_][\w-]*)\s*(?:\(\s*\))?|(?<![\w$])([A-Za-z_][\w-]*)\s*\(\s*\))\s*\{([^{}]*)\}/g, (_m, a, b, body) => {
    st.funcs.set(a ?? b, body ?? "");
    return ":";
  });
  for (const m of text.matchAll(/(?:\b(?:source|bash|sh|zsh|dash|ksh)|(?:^|(?<=[\s;&|]))\.)\s+<\(\s*(?:echo|printf)\s+([^()]*)\)/g)) {
    run(words(m[1]).join(" "), st);
  }
  const procs = [];
  text = text.replace(/(?<![$<>])([<>])\(([^()]*)\)/g, (_m, _d, inner2) => {
    procs.push(inner2);
    return "/dev/fd/63";
  });
  const inner = [...text.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? "");
  for (const seg of [...segments(text), ...inner.flatMap(segments), ...procs.flatMap(segments)]) simple(seg, st);
  for (const s of scripts) {
    if (s.shell) run(s.text, st);
    else literals(s.text, st);
  }
  st.depth--;
}
function literals(code, st) {
  for (const m of code.matchAll(/(["'`])([^"'`\s$(){}<>|;,]{1,200})\1/g)) {
    const p = m[2];
    if (!/[./\\]/.test(p) || !/[A-Za-z0-9]/.test(p)) continue;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(p) && !/^file:\/\//i.test(p)) continue;
    add(st, { path: p });
  }
}
function uriPath(url) {
  const p = url.replace(/^file:\/\/(localhost(?=\/))?/i, "");
  try {
    return decodeURI(p);
  } catch {
    return p;
  }
}
function at(st, p) {
  if (st.dir === "" || /^([A-Za-z]:[\\/]|[\\/~]|[a-z]+:\/\/)/i.test(p)) return p;
  return `${st.dir}/${p}`;
}
function add(st, r) {
  if (r.path === "") return;
  if (/[$`]/.test(r.path) && !(st.sink === void 0 && st.copies.has(at(st, r.path)))) return;
  const path = at(st, r.path);
  if (r.glob === "find") st.findGlobs.add(r.path);
  const glob = r.glob ?? (st.findGlobs.has(r.path) ? "find" : /[*?[\]]/.test(r.path) ? "shell" : void 0);
  if (st.sink !== void 0) {
    if (!/^\/dev\/null$|^nul$/i.test(st.sink)) st.copies.set(at(st, st.sink), [...st.copies.get(at(st, st.sink)) ?? [], path]);
    return;
  }
  st.reads.push({ ...r, path, glob });
}
function expand(word, st) {
  let out = [word];
  for (const m of word.matchAll(/\$\{([A-Za-z_]\w*)(?:(:?[-=+])([^{}]*))?\}|\$([A-Za-z_]\w*)/g)) {
    const set = st.vars.get(m[1] ?? m[4]);
    const op = m[2];
    let vals = set;
    if (op !== void 0 && op.endsWith("+")) vals = set === void 0 ? [""] : [m[3] ?? ""];
    else if (op !== void 0 && set === void 0) vals = [m[3] ?? ""];
    if (vals === void 0) continue;
    out = out.flatMap((w) => vals.map((v) => w.split(m[0]).join(v))).slice(0, 50);
  }
  return out.flatMap(braces).slice(0, 100);
}
function simple(seg, st) {
  const all = words(seg.text);
  const rest = [];
  const inputs = [];
  let sink;
  let here;
  for (let k = 0; k < all.length; k++) {
    const w = all[k];
    if (!OPERATOR.test(w)) {
      rest.push(w);
      continue;
    }
    if (w === "<<<") here = all[++k];
    else if (/^<<-?$/.test(w)) k++;
    else if (/^[0-9]*<&/.test(w)) continue;
    else if (/^[0-9]*<>?$/.test(w)) {
      if (all[k + 1] !== void 0) inputs.push(all[++k]);
    } else if (!(/&[0-9-]+$/.test(w) && !w.startsWith("&"))) {
      const target = all[++k];
      if (/^(1?>>?\|?|&>>?|>&)$/.test(w) && target !== void 0 && !/^\/dev\/(stdout|stderr|tty)$/.test(target)) sink = target;
    }
  }
  st.sink = sink;
  try {
    command(seg, st, rest, inputs, here);
  } finally {
    st.sink = void 0;
  }
}
function command(seg, st, rest, inputs, here) {
  for (const f of inputs.flatMap((w) => expand(w, st))) add(st, { path: f });
  let i = 0;
  let viaXargs = false;
  while (i < rest.length) {
    const w = rest[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) {
      const eq = w.indexOf("=");
      st.vars.set(w.slice(0, eq), expand(w.slice(eq + 1), st));
      i++;
    } else if (KEYWORDS.has(w)) i++;
    else if (WRAPPERS.has(program(w))) {
      const wrapper = program(w);
      if (wrapper === "xargs") viaXargs = true;
      i++;
      if (wrapper === "taskset" && i < rest.length && !rest[i].startsWith("-")) i++;
      while (i < rest.length && (rest[i].startsWith("-") || /^\d+(\.\d+)?[smhd]?$/.test(rest[i]))) {
        if (rest[i] === "--") {
          i++;
          break;
        }
        if (WRAPPER_ARG[wrapper]?.test(rest[i]) === true) i++;
        i++;
      }
    } else break;
  }
  const name = rest[i] === void 0 ? "" : program(rest[i]);
  const args2 = rest.slice(i + 1).flatMap((w) => expand(w, st));
  for (const a of args2) if (!a.startsWith("-") && !/[$`]/.test(a)) st.words.add(at(st, a));
  for (const a of args2) if (a.startsWith("--") && a.includes("=")) st.words.add(at(st, a.slice(a.indexOf("=") + 1)));
  for (const a of inputs) st.words.add(at(st, a));
  const listed = st.listed;
  const echoed = st.echoed;
  st.listed = void 0;
  st.echoed = void 0;
  const fed = here !== void 0 ? words(here).map((p) => ({ path: p })) : seg.piped ? listed : void 0;
  if (name === "") return;
  const inner = (from) => {
    let k = from;
    while (k < args2.length && args2[k].startsWith("-") && args2[k] !== "--") k += /^-(p|-package|c|-call)$/.test(args2[k]) ? 2 : 1;
    if (args2[k] === "--") k++;
    st.listed = listed;
    st.echoed = echoed;
    command(seg, st, args2.slice(k), [], here);
  };
  if (name === "busybox" || name === "toybox") return inner(0);
  if (["npm", "pnpm", "yarn"].includes(name) && (args2[0] === "exec" || args2[0] === "x")) return inner(1);
  if (["npx", "pnpx", "bunx"].includes(name)) return inner(0);
  const fn = st.funcs.get(rest[i]);
  if (fn !== void 0) {
    const quoted = args2.map((a) => `'${a.replace(/'/g, `'\\''`)}'`);
    return run(fn.replace(/"?\$[@*]"?/g, quoted.join(" ")).replace(/"?\$([1-9])"?/g, (_m, n) => quoted[Number(n) - 1] ?? ""), st);
  }
  if (["export", "declare", "typeset", "local", "readonly"].includes(name)) {
    for (const a of rest.slice(i + 1)) {
      const eq = a.indexOf("=");
      if (eq > 0 && /^[A-Za-z_]\w*$/.test(a.slice(0, eq))) st.vars.set(a.slice(0, eq), expand(a.slice(eq + 1), st));
    }
    return;
  }
  if (name === "for" && rest[i + 2] === "in") {
    st.vars.set(rest[i + 1], rest.slice(i + 3).flatMap((w) => expand(w, st)));
    return;
  }
  if (name === "read") {
    const v = rest.slice(i + 1).filter((x) => !x.startsWith("-")).pop();
    if (v !== void 0 && seg.piped && listed !== void 0) st.vars.set(v, listed.map((r) => r.path));
    return;
  }
  if (CHDIR.has(name)) {
    const to = args2.find((w) => w === "-" || !w.startsWith("-"));
    const was = st.dir;
    if (to === "-") st.dir = st.prev;
    else if (to === void 0) st.dir = name === "cd" ? "~" : st.dir;
    else if (!/[*?$`]/.test(to)) st.dir = at(st, to);
    else return;
    if (name === "pushd") st.stack.push(was);
    st.prev = was;
    return;
  }
  if (name === "popd") {
    st.prev = st.dir;
    st.dir = st.stack.pop() ?? st.dir;
    return;
  }
  if (SHELLS.has(name)) {
    const c = args2.findIndex((w) => /^-[a-z]*c$|^-command$/i.test(w));
    if (c >= 0 && args2[c + 1] !== void 0) run(args2[c + 1], st);
    else if (here !== void 0) run(here, st);
    else if (seg.piped && echoed !== void 0) run(echoed, st);
    return;
  }
  if (RUNNERS.has(name)) {
    const c = args2.findIndex((w) => /^-(c|-command)$/.test(w));
    if (c >= 0 && args2[c + 1] !== void 0) run(args2[c + 1], st);
    else {
      const eq = args2.find((w) => w.startsWith("--command="));
      if (eq !== void 0) run(eq.slice(10), st);
      else if (name === "sg" && args2.filter((w) => !w.startsWith("-"))[1] !== void 0) run(args2.filter((w) => !w.startsWith("-"))[1], st);
    }
    return;
  }
  if (name === "cmd" && args2[0] !== void 0 && /^\/[ck]$/i.test(args2[0])) return run(args2.slice(1).join(" "), st);
  if (name === "eval" || name === "invoke-expression" || name === "iex") return run(args2.join(" "), st);
  if (name === "find") return find(args2, st);
  if (name === "ls" || name === "dir" || name === "get-childitem" || name === "gci") {
    const dot = args2.some((a) => /^-[a-zA-Z]*[aA]/.test(a) || /^-force$/i.test(a));
    const dirs = args2.filter((a) => !a.startsWith("-"));
    st.listed = (dirs.length > 0 ? dirs : ["."]).map((d) => ({ path: `${d}/*`, glob: dot ? "find" : "shell" }));
    return;
  }
  if (name === "echo" || name === "printf") {
    const said = args2.filter((a) => !a.startsWith("-"));
    st.listed = said.map((a) => ({ path: a }));
    st.echoed = said.join(" ").replace(/\\n/g, "\n");
    return;
  }
  if (name === "tee") {
    const into = args2.filter((a) => !a.startsWith("-"));
    const from = inputs.map((f) => at(st, f));
    for (const f of into) st.copies.set(at(st, f), [...st.copies.get(at(st, f)) ?? [], ...from]);
    return;
  }
  if (name === "split" || name === "csplit") {
    const ops = [];
    for (let k = 0; k < args2.length; k++) {
      const a = args2[k];
      if (/^-[lbCnatf]$|^--(lines|bytes|line-bytes|number|suffix-length|separator|prefix)$/.test(a)) k++;
      else if (!a.startsWith("-") || a === "-") ops.push(a);
    }
    const src = ops[0];
    if (src !== void 0 && src !== "-") {
      const prefix = name === "split" ? ops[1] ?? "x" : "xx";
      st.copies.set(at(st, `${prefix}*`), [...st.copies.get(at(st, `${prefix}*`)) ?? [], at(st, src)]);
    }
    return;
  }
  if (EDITORS.has(name)) {
    if (name === "emacs" && !args2.some((a) => /^--?(batch|script)$/.test(a))) return;
    for (let k = 0; k < args2.length; k++) {
      const a = args2[k];
      if (/^(-[cSuUiTwWlf]|--cmd|--eval|--load|--funcall)$/.test(a)) k++;
      else if (!a.startsWith("-") && !a.startsWith("+")) add(st, { path: a });
    }
    return;
  }
  if (COPIERS.has(name)) {
    const { list, target } = operands(args2);
    const dest = target ?? list.pop();
    if (dest === void 0) return;
    if (STDOUT.test(dest)) {
      for (const s of list) add(st, { path: s });
      return;
    }
    for (const s of list) {
      const src = at(st, s);
      const into = dest.replace(/[\\/]+$/, "");
      for (const d of [at(st, into), at(st, `${into}/${basename(s)}`)]) st.copies.set(d, [...st.copies.get(d) ?? [], src]);
    }
    return;
  }
  if (name === "git") return git(args2, st);
  if (name === "docker" || name === "docker-compose" || name === "podman-compose") {
    if (args2.includes("config") && (name !== "docker" || args2.includes("compose"))) {
      const files = args2.flatMap((a, k) => a === "--env-file" ? [args2[k + 1] ?? ""] : a.startsWith("--env-file=") ? [a.slice(11)] : []);
      for (const f of files.length > 0 ? files : [".env"]) add(st, { path: f });
    }
    return;
  }
  if (name === "openssl") {
    args2.forEach((a, k) => {
      if (a === "-in" && args2[k + 1] !== void 0) add(st, { path: args2[k + 1] });
    });
    return;
  }
  if (name === "curl" || name === "wget") {
    for (const a of args2) if (/^file:\/\//i.test(a)) add(st, { path: uriPath(a) });
    return;
  }
  if (INTERPRETERS.has(name)) {
    let code;
    let next = args2.length;
    for (let k = 0; k < args2.length; k++) {
      const a = args2[k];
      if (/^-(c|e|E|r|p|-eval|-print|command)$/.test(a) || /^-[a-z]*[ep]$/.test(a)) {
        code = args2[k + 1];
        next = k + 2;
        break;
      }
      if ((name === "perl" || name === "ruby") && /^-[a-zA-Z]*?[eE].+$/.test(a)) {
        code = a.replace(/^-[a-zA-Z]*?[eE]/, "");
        next = k + 1;
        break;
      }
    }
    if (code !== void 0) {
      literals(code, st);
      if (name === "perl" || name === "ruby") {
        for (const a of args2.slice(next)) if (!a.startsWith("-")) add(st, { path: a });
      }
    }
    return;
  }
  if (GREPS.has(name)) {
    if (name === "select-string" || name === "sls" || name === "findstr") {
      for (let k = 0; k < args2.length; k++) {
        const a = args2[k];
        if (/^-(pattern|simplematch|encoding)$/i.test(a)) k++;
        else if (/^-(path|literalpath)$/i.test(a) && args2[k + 1] !== void 0) add(st, { path: args2[++k] });
        else if (!a.startsWith("-") && !a.startsWith("/")) add(st, { path: a });
      }
      return;
    }
    const g = grepCall(name, args2);
    if (g.quiet) return;
    for (const f of g.files) add(st, { path: f, match: g.match, around: g.around, tree: g.tree });
    if (g.files.length === 0 && viaXargs && fed !== void 0) for (const r of fed) add(st, { ...r, match: g.match, around: g.around });
    return;
  }
  if (!PRINTERS.has(name)) return;
  if (viaXargs && fed !== void 0) for (const r of fed) add(st, r);
  if (name === "awk" || name === "gawk" || name === "mawk" || name === "sed") script(name, args2, st);
  for (let k = 0; k < args2.length; k++) {
    const w = args2[k];
    if (w.startsWith("-") && w !== "-") {
      const eq = w.indexOf("=");
      if (w.startsWith("--") && eq > 0 && eq < w.length - 1) add(st, { path: w.slice(eq + 1) });
      else if (/^-(path|literalpath|filepath)$/i.test(w) && args2[k + 1] !== void 0) add(st, { path: args2[++k] });
      continue;
    }
    if (name === "dd") {
      if (w.startsWith("if=")) add(st, { path: w.slice(3) });
      continue;
    }
    if (w === "-" || /[{}]/.test(w)) continue;
    add(st, { path: w });
  }
}
function script(name, args2, st) {
  const given = [];
  for (let k = 0; k < args2.length; k++) {
    const a = args2[k];
    if (a === "-e" || a === "--expression") given.push(args2[++k] ?? "");
    else if (a.startsWith("--expression=")) given.push(a.slice(13));
    else if (/^-[fFv]$/.test(a)) k++;
  }
  const code = given.length > 0 ? given : [args2.find((a) => !a.startsWith("-")) ?? ""];
  for (const c of code) {
    if (name !== "sed") {
      literals(c, st);
      for (const m of c.matchAll(/system\s*\(\s*"([^"]*)"|"([^"]*)"\s*\|\s*getline/g)) run(m[1] ?? m[2] ?? "", st);
      continue;
    }
    for (const line of c.split("\n")) {
      for (const part of line.split(/;(?![^{]*\})/)) {
        const m = /^\s*(?:(?:\d+|\$|\/(?:[^\\/]|\\.)*\/)(?:\s*,\s*(?:\d+|\$|\/(?:[^\\/]|\\.)*\/))?)?\s*!?\s*([rRe])\s*(.*)$/.exec(part);
        if (m === null || m[2].trim() === "") continue;
        if (m[1] === "e") run(m[2], st);
        else add(st, { path: m[2].trim() });
      }
    }
  }
}
function find(args2, st) {
  const roots = [];
  let k = 0;
  for (; k < args2.length && !/^[-(!]/.test(args2[k]); k++) roots.push(args2[k]);
  const names = [];
  let exec;
  for (; k < args2.length; k++) {
    const a = args2[k];
    if (/^-i?name$/.test(a) && args2[k + 1] !== void 0) names.push(args2[++k]);
    else if (/^-(exec|execdir|ok|okdir)$/.test(a)) {
      const end = args2.findIndex((x, j) => j > k && (x === ";" || x === "+"));
      exec = args2.slice(k + 1, end === -1 ? args2.length : end);
      k = end === -1 ? args2.length : end;
    }
  }
  const list = (roots.length > 0 ? roots : ["."]).flatMap(
    (r) => names.length > 0 ? names.map((n) => ({ path: `${r}/**/${n}`, glob: "find" })) : [{ path: r, tree: { hidden: true } }]
  );
  for (const r of list) if (r.glob === "find") st.findGlobs.add(r.path);
  if (exec === void 0) {
    st.listed = list;
    return;
  }
  const prog = exec[0] === void 0 ? "" : program(exec[0]);
  if (GREPS.has(prog)) {
    const g = grepCall(prog, exec.slice(1).filter((x) => x !== "{}"));
    if (!g.quiet) for (const r of list) add(st, { ...r, match: g.match, around: g.around });
  } else if (PRINTERS.has(prog) || SHELLS.has(prog) || INTERPRETERS.has(prog)) {
    for (const r of list) add(st, r);
  }
}
function git(args2, st) {
  let k = 0;
  while (k < args2.length && args2[k].startsWith("-")) k += /^-[Cc]$/.test(args2[k]) ? 2 : 1;
  const sub = args2[k];
  const rest = args2.slice(k + 1);
  const dash = rest.indexOf("--");
  const after = dash === -1 ? [] : rest.slice(dash + 1);
  switch (sub) {
    case "show":
    case "cat-file":
      for (const a of rest) {
        const m = /^[^:-][^:]*:(.+)$|^:(?:[0-3]:)?(.+)$/.exec(a);
        if (m !== null) add(st, { path: m[1] ?? m[2] });
      }
      for (const a of after) add(st, { path: a });
      return;
    case "diff":
      if (rest.includes("--no-index")) for (const a of rest.filter((x) => !x.startsWith("-"))) add(st, { path: a });
      for (const a of after) add(st, { path: a });
      return;
    case "log":
    case "whatchanged":
      if (rest.some((a) => /^-(p|u|-patch)$/.test(a))) for (const a of after) add(st, { path: a });
      return;
    case "blame":
    case "annotate": {
      const files = rest.filter((a) => !a.startsWith("-"));
      if (files.length > 0) add(st, { path: files[files.length - 1] });
      return;
    }
    case "grep": {
      const g = grepCall("git-grep", rest);
      if (!g.quiet) for (const f of g.files) add(st, { path: f, match: g.match, around: g.around, tree: g.tree });
      return;
    }
    case "ls-files":
      st.listed = [{ path: ".", tree: { hidden: true } }];
      return;
  }
}
var PRINTERS, GREPS, CHDIR, SHELLS, RUNNERS, EDITORS, INTERPRETERS, WRAPPERS, WRAPPER_ARG, KEYWORDS, COPIERS, STDOUT, OPERATOR, C_ESCAPES, GREP_LONG_ARG, REVISION;
var init_command_reads = __esm({
  "packages/cli/src/command-reads.ts"() {
    "use strict";
    PRINTERS = /* @__PURE__ */ new Set([
      "cat",
      "tac",
      "nl",
      "head",
      "tail",
      "less",
      "more",
      "most",
      "bat",
      "batcat",
      "view",
      "rev",
      "comm",
      "join",
      "sed",
      "awk",
      "gawk",
      "mawk",
      "cut",
      "sort",
      "uniq",
      "paste",
      "column",
      "fold",
      "fmt",
      "pr",
      "expand",
      "unexpand",
      "strings",
      "xxd",
      "od",
      "hexdump",
      "hd",
      "base64",
      "base32",
      "basenc",
      "jq",
      "yq",
      "diff",
      "sdiff",
      "tee",
      "dd",
      "iconv",
      "dos2unix",
      "unix2dos",
      "look",
      // Windows
      "type",
      "get-content",
      "gc",
      "more.com",
      "format-hex"
    ]);
    GREPS = /* @__PURE__ */ new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack", "ack-grep", "select-string", "sls", "findstr"]);
    CHDIR = /* @__PURE__ */ new Set(["cd", "pushd", "set-location", "sl", "chdir"]);
    SHELLS = /* @__PURE__ */ new Set(["sh", "bash", "zsh", "dash", "ksh", "mksh", "fish", "pwsh", "powershell"]);
    RUNNERS = /* @__PURE__ */ new Set(["su", "runuser", "script", "sg"]);
    EDITORS = /* @__PURE__ */ new Set(["vim", "vi", "nvim", "ex", "ed", "emacs"]);
    INTERPRETERS = /* @__PURE__ */ new Set(["python", "python2", "python3", "py", "node", "nodejs", "deno", "bun", "ruby", "perl", "php", "lua", "rscript", "osascript"]);
    WRAPPERS = /* @__PURE__ */ new Set([
      "sudo",
      "doas",
      "env",
      "command",
      "builtin",
      "exec",
      "nice",
      "nohup",
      "time",
      "timeout",
      "stdbuf",
      "xargs",
      "unbuffer",
      "chronic",
      "ionice",
      "taskset",
      "nocorrect",
      "noglob",
      "setsid",
      "watch",
      "firejail",
      "unshare"
    ]);
    WRAPPER_ARG = {
      sudo: /^-[ugpCUrhtDR]$|^--(user|group|prompt|close-from|other-user|role|type|chdir|chroot|host|command-timeout)$/,
      doas: /^-[uC]$/,
      env: /^-[uCS]$|^--(unset|chdir|split-string)$/,
      nice: /^-n$|^--adjustment$/,
      timeout: /^-[sk]$|^--(signal|kill-after)$/,
      ionice: /^-[cnpPu]$|^--(class|classdata|pid|pgid|uid)$/,
      xargs: /^-[IdEnLPsa]$|^--(replace|delimiter|max-args|max-procs|arg-file|eof|max-lines|max-chars)$/,
      stdbuf: /^-[ioe]$/,
      watch: /^-[nd]$|^--(interval|differences)$/
    };
    KEYWORDS = /* @__PURE__ */ new Set(["if", "then", "else", "elif", "fi", "while", "until", "do", "done", "!", "{", "}", "case", "esac"]);
    COPIERS = /* @__PURE__ */ new Set(["cp", "mv", "ln", "install", "rsync", "copy", "move", "copy-item", "move-item", "cpi", "mi"]);
    STDOUT = /^(\/dev\/(stdout|stderr|tty|fd\/[12])|-|con)$/i;
    OPERATOR = /^(<<<|<<-?|[0-9]*<&[0-9-]*|[0-9]*<>?|&>>?|[0-9]*>>?[|&]?[0-9-]*)$/;
    C_ESCAPES = { n: "\n", t: "	", r: "\r", a: "\x07", b: "\b", e: "\x1B", E: "\x1B", f: "\f", v: "\v" };
    GREP_LONG_ARG = /^--(after-context|before-context|context|max-count|file|type|type-not|glob|iglob|max-depth|threads|color|colour|include|exclude|exclude-dir|label|binary-files|devices|directories|replace|encoding|sort|sortr|max-columns|pre|engine|ignore-file|path-separator|field-match-separator|context-separator|max-filesize)$/;
    REVISION = /^(?:HEAD|FETCH_HEAD|ORIG_HEAD|@)(?:[~^]\d*)*$|^[0-9a-f]{7,40}$|[~^]|@\{/;
  }
});

// packages/cli/src/examples.ts
function value(f) {
  const m = f.match.trim();
  const eq = m.search(/[=:]\s*["']?[^\s"'=:]+["']?\s*$/);
  const v = eq > 0 && /^[A-Za-z_][\w.-]*\s*[=:]/.test(m) ? m.slice(eq + 1) : m;
  return v.trim().replace(/^["']|["']$/g, "");
}
function sampleJwt(v) {
  const m = /eyJ[\w-]*\.(eyJ[\w-]*)\.[\w-]*/.exec(v);
  if (m === null) return false;
  try {
    const body = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
    return body["sub"] === "1234567890" || body["name"] === "John Doe";
  } catch {
    return false;
  }
}
function testVectorPhrase(f) {
  if (f.type !== "seed_phrase") return false;
  const w = f.match.toLowerCase().match(/[a-z]+/g) ?? [];
  return w.length >= 12 && [1, 8].some((p) => w.slice(p, -1).every((x, i) => x === w[i]));
}
function isPublishedExample(f) {
  if (testVectorPhrase(f)) return true;
  const v = value(f);
  if (PUBLISHED.has(v)) return true;
  if (AWS_DOC.test(v)) return true;
  if (sampleJwt(f.match)) return true;
  return FILLER.test(v);
}
function withoutExamples(found) {
  return found.filter((f) => !isPublishedExample(f));
}
var AWS_DOC, PUBLISHED, FILLER;
var init_examples = __esm({
  "packages/cli/src/examples.ts"() {
    "use strict";
    AWS_DOC = /^(?:A(?:KIA|SIA|IDA|ROA)[A-Z0-9]{4,}EXAMPLE|[A-Za-z0-9/+]{20,}EXAMPLEKEY)$/;
    PUBLISHED = /* @__PURE__ */ new Set(["sk_test_4eC39HqLyjWDarjtT1zdp7dc", "pk_test_TYooMQauvdEDq54NiTphI7jx", "rk_test_4eC39HqLyjWDarjtT1zdp7dc"]);
    FILLER = /(?:x{8,}|X{8,}|\*{6,}|0{12,}|\.{6,})/;
  }
});

// packages/cli/src/files.ts
import { execFileSync } from "node:child_process";
import { closeSync, existsSync as existsSync2, fstatSync, lstatSync, openSync, readSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname as dirname3, isAbsolute, join as join3, relative as relative2, resolve as resolve2, sep as sep2 } from "node:path";
import { fileURLToPath } from "node:url";
function resolvePath(p, base) {
  if (p === "~" || p.startsWith("~/") || p.startsWith("~\\")) return join3(homedir(), p.slice(2));
  if (p.startsWith("file://")) {
    try {
      return fileURLToPath(p);
    } catch {
      return p;
    }
  }
  if (isAbsolute(p)) return p;
  const bases2 = base.length > 0 ? base : [process.cwd()];
  for (const b of bases2) {
    const full = resolve2(b, p);
    try {
      lstatSync(full);
      return full;
    } catch {
      continue;
    }
  }
  return resolve2(bases2[0], p);
}
function errCode(e) {
  return e instanceof Error && "code" in e ? String(e.code) : void 0;
}
function look(full) {
  try {
    const real2 = realpathSync(full);
    return { real: real2, st: statSync(real2) };
  } catch (e) {
    const code = errCode(e);
    if (code !== void 0 && ABSENT.has(code)) return "absent";
    return { error: code ?? String(e) };
  }
}
function readCapped(path, max, size = 1 << 20) {
  const fd = openSync(path, "r");
  try {
    const chunks = [];
    let total = 0;
    for (; ; ) {
      const want = total === 0 ? Math.max(size + 1, 4096) : 1 << 20;
      const buf = Buffer.allocUnsafe(Math.min(want, 1 << 20, max + 1 - total));
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      chunks.push(buf.subarray(0, n));
      total += n;
      if (total > max) break;
    }
    return Buffer.concat(chunks, total);
  } finally {
    closeSync(fd);
  }
}
function readLines(path, range, max) {
  const first = Math.max(1, range.from - MARGIN_LINES);
  const last = range.to + MARGIN_LINES;
  const fd = openSync(path, "r");
  try {
    const parts = [];
    let kept = 0;
    let line = 1;
    const buf = Buffer.allocUnsafe(1 << 20);
    for (; ; ) {
      const n = readSync(fd, buf, 0, buf.length, null);
      if (n === 0) break;
      let pos = 0;
      let start = line >= first ? 0 : -1;
      while (pos < n && line <= last) {
        const nl = buf.indexOf(10, pos);
        if (nl === -1 || nl >= n) break;
        line++;
        pos = nl + 1;
        if (line === first) start = pos;
      }
      const end = line > last ? pos : n;
      if (start !== -1 && end > start) {
        kept += end - start;
        if (kept > max) return void 0;
        parts.push(Buffer.from(buf.subarray(start, end)));
      }
      if (line > last) break;
    }
    return { buf: Buffer.concat(parts), first };
  } finally {
    closeSync(fd);
  }
}
function asText(bytes) {
  if (bytes[0] === 255 && bytes[1] === 254) return { text: bytes.subarray(2).toString("utf16le"), binary: false };
  if (bytes[0] === 254 && bytes[1] === 255) return { text: swap16(bytes.subarray(2)).toString("utf16le"), binary: false };
  const head = bytes.subarray(0, 8e3);
  if (!head.includes(0)) return { text: bytes.toString("utf8"), binary: false };
  const pairs = Math.floor(head.length / 2);
  let oddZero = 0;
  let evenZero = 0;
  for (let i = 0; i < pairs; i++) {
    if (head[2 * i + 1] === 0) oddZero++;
    if (head[2 * i] === 0) evenZero++;
  }
  if (pairs > 0 && oddZero >= pairs * 0.9 && evenZero < pairs * 0.1) return { text: bytes.toString("utf16le"), binary: false };
  if (pairs > 0 && evenZero >= pairs * 0.9 && oddZero < pairs * 0.1) return { text: swap16(bytes).toString("utf16le"), binary: false };
  return { text: bytes.toString("latin1").replace(/[^\t\x20-\x7e]+/g, "\n"), binary: true };
}
function swap16(b) {
  const even = b.subarray(0, b.length - b.length % 2);
  return Buffer.from(even).swap16();
}
function linesOf(text, offsets) {
  const out = [];
  let line = 1;
  let pos = 0;
  for (const off of offsets) {
    for (; pos < off && pos < text.length; pos++) if (text.charCodeAt(pos) === 10) line++;
    out.push(line);
  }
  return out;
}
function located(text, config, first = 1) {
  const found = withoutExamples(detectAll(text, config ?? {}));
  const points = found.flatMap((f, i) => [
    { off: f.start, i, end: false },
    { off: Math.max(f.start, f.end - 1), i, end: true }
  ]).sort((a, b) => a.off - b.off);
  const lines2 = linesOf(text, points.map((p) => p.off));
  const out = found.map((f) => ({ f, start: first, end: first }));
  points.forEach((p, k) => {
    const line = lines2[k] + first - 1;
    if (p.end) out[p.i].end = line;
    else out[p.i].start = line;
  });
  return out;
}
function hitFrom(path, found) {
  if (found.length === 0) return { kind: "clean" };
  return {
    kind: "hit",
    hit: {
      path,
      types: [...new Set(found.map((x) => x.f.type))],
      lines: [...new Set(found.map((x) => x.start))],
      previews: [...new Set(found.map((x) => x.f.type))].map((t) => maskValue(found.find((x) => x.f.type === t).f.match))
    }
  };
}
function scanContent(path, content, config) {
  return hitFrom(path, located(content, config));
}
function checkPath(given, opts) {
  const full = resolvePath(given, opts.base);
  const seen = look(full);
  if (seen === "absent") return { kind: "clean" };
  if ("error" in seen) return { kind: "refused", path: full, why: `it could not be checked (${seen.error})` };
  if (seen.st.isDirectory()) return { kind: "clean" };
  return checkFile(full, seen.real, seen.st, opts);
}
function checkFile(full, real2, st, opts) {
  if (allowedBy(real2)) return { kind: "clean" };
  if (!st.isFile()) return { kind: "refused", path: full, why: "it is not a regular file, so it could not be read safely to check it" };
  try {
    if (opts.range) {
      const part = readLines(real2, opts.range, MAX_FILE);
      if (part === void 0) return { kind: "refused", path: full, why: tooLarge() };
      const { text: text2, binary } = asText(part.buf);
      if (!binary) {
        const r = opts.range;
        return hitFrom(full, located(text2, opts.config, part.first).filter((x) => x.end >= r.from && x.start <= r.to));
      }
    }
    if (st.size > MAX_FILE) return { kind: "refused", path: full, why: tooLarge() };
    const bytes = readCapped(real2, MAX_FILE);
    if (bytes.length > MAX_FILE) return { kind: "refused", path: full, why: tooLarge() };
    const text = asText(bytes).text;
    return opts.match === void 0 ? hitFrom(full, located(text, opts.config)) : matching(full, text, opts.match, opts.around, opts.config);
  } catch (e) {
    return { kind: "refused", path: full, why: `it could not be read to check it (${errCode(e) ?? String(e)})` };
  }
}
function matching(path, text, re, around, config, budget) {
  if (!mayMatch(text, re, around === Infinity)) return { kind: "clean" };
  const spend = (n2) => budget === void 0 || (budget.left -= n2) >= 0;
  const tooMuch = { kind: "refused", path, why: "", wide: true };
  if (around === Infinity) return spend(text.length) ? hitFrom(path, located(text, config)) : tooMuch;
  const all = text.split("\n");
  const hits = [];
  for (let i = 0; i < all.length; i++) {
    const line = all[i];
    if (re.test(line.endsWith("\r") ? line.slice(0, -1) : line)) hits.push(i);
  }
  if (hits.length === 0) return { kind: "clean" };
  const n = around ?? 0;
  const kept = [];
  const numbers = [];
  let next = 0;
  for (const h of hits) {
    const last = Math.min(h + n, all.length - 1);
    for (let i = Math.max(h - n, next); i <= last; i++) {
      kept.push(all[i]);
      numbers.push(i + 1);
    }
    next = Math.max(next, last + 1);
  }
  const joined = kept.join("\n");
  if (!spend(joined.length)) return tooMuch;
  return hitFrom(path, located(joined, config).map((x) => ({ ...x, start: numbers[x.start - 1] ?? x.start })));
}
function mayMatch(text, re, whole) {
  let q = quick.get(re);
  if (q === void 0) {
    const flags = re.flags.replace(/[gy]/g, "");
    const source = whole ? re.source : withoutLookarounds(re.source);
    try {
      q = source === void 0 || /\\[1-9]|\\k</.test(source) ? null : new RegExp(source, [...new Set(flags + (whole ? "ms" : "m"))].join(""));
    } catch {
      q = null;
    }
    quick.set(re, q);
  }
  return q === null || q.test(text);
}
function withoutLookarounds(source) {
  let out = "";
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === "\\") {
      out += source.slice(i, i + 2);
      i++;
    } else if (c === "[") {
      const end = classEnd(source, i);
      if (end === -1) return void 0;
      out += source.slice(i, end + 1);
      i = end;
    } else if (c === "(" && /^\(\?<?[=!]/.test(source.slice(i, i + 4))) {
      const end = groupEnd(source, i);
      if (end === -1) return void 0;
      i = end;
    } else out += c;
  }
  return out;
}
function classEnd(s, start) {
  for (let i = start + 1; i < s.length; i++) {
    if (s[i] === "\\") i++;
    else if (s[i] === "]") return i;
  }
  return -1;
}
function groupEnd(s, start) {
  let depth = 0;
  for (let i = start; i < s.length; i++) {
    const c = s[i];
    if (c === "\\") i++;
    else if (c === "[") {
      i = classEnd(s, i);
      if (i === -1) return -1;
    } else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return i;
  }
  return -1;
}
function tooLarge() {
  return `it is larger than ${MAX_FILE / 1024 / 1024} MB, too large to check`;
}
function walk(dir, out, defaults, limit, hidden = true) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return true;
  }
  for (const e of entries) {
    const full = join3(dir, e.name);
    if (!hidden && e.name.startsWith(".")) continue;
    if (e.isDirectory()) {
      if (defaults && SKIP_DIRS.has(e.name)) continue;
      if (!walk(full, out, defaults, limit, hidden)) return false;
    } else {
      out.push(full);
      if (out.length > limit) return false;
    }
  }
  return true;
}
function staticPrefix(glob) {
  const parts = glob.split("/");
  const i = parts.findIndex((p) => /[*?[{\\]/.test(p));
  return parts.slice(0, i === -1 ? parts.length : i).join("/");
}
function checkMany(include, exclude, opts) {
  const root = opts.root;
  const files = /* @__PURE__ */ new Set();
  const over = () => [
    { kind: "refused", path: root, why: `it names more than ${MAX_MANY_FILES} files or ${MAX_MANY_BYTES / 1024 / 1024} MB, too many to check` }
  ];
  for (const raw of include) {
    const inc = raw.replace(/^\.\//, "");
    const prefix = staticPrefix(inc);
    const full = resolvePath(prefix === "" ? "." : prefix, [root]);
    const seen = look(full);
    if (seen === "absent") continue;
    if ("error" in seen) return [{ kind: "refused", path: full, why: `it could not be checked (${seen.error})` }];
    if (!seen.st.isDirectory()) {
      files.add(full);
      continue;
    }
    const found = [];
    if (!walk(full, found, opts.defaults, MAX_MANY_FILES)) return over();
    const re = prefix === inc ? void 0 : globToRegExp(inc);
    for (const f of found) if (re === void 0 || re.test(relative2(root, f).split(sep2).join("/"))) files.add(f);
    if (files.size > MAX_MANY_FILES) return over();
  }
  const excluded = exclude.map((x) => globToRegExp(x.replace(/^\.\//, "").replace(/\/$/, "/**")));
  const results = [];
  let bytes = 0;
  for (const f of files) {
    const rel = relative2(root, f).split(sep2).join("/");
    if (excluded.some((re) => re.test(rel))) continue;
    const seen = look(f);
    if (seen === "absent") continue;
    if ("error" in seen) {
      results.push({ kind: "refused", path: f, why: `it could not be checked (${seen.error})` });
      continue;
    }
    if (seen.st.isDirectory()) continue;
    bytes += seen.st.size;
    if (bytes > MAX_MANY_BYTES) return over();
    const r = checkFile(f, seen.real, seen.st, opts);
    if (r.kind !== "clean") results.push(r);
  }
  return results;
}
function checkTree(dir, opts) {
  const root = resolvePath(dir, opts.base);
  const seen = look(root);
  if (seen === "absent" || "error" in seen) return [];
  if (!seen.st.isDirectory()) return [checkFile(root, seen.real, seen.st, opts)].filter((r) => r.kind === "hit");
  if (allowedBy(seen.real, true) !== void 0) return [];
  const pattern = opts.match !== void 0;
  const maxFiles = pattern ? SEARCH_FILES : MAX_MANY_FILES;
  const maxBytes = pattern ? SEARCH_BYTES : MAX_MANY_BYTES;
  const maxFile = pattern ? SEARCH_FILE : MAX_FILE;
  const out = [];
  const refuse = (why) => [...out, { kind: "refused", path: root, why, wide: true }];
  const tooMany = `it holds more than ${maxFiles} files or ${maxBytes / 1024 / 1024} MB to search, too many to check in time`;
  const started = Date.now();
  const lists = ignoreLists();
  const files = treeFiles(seen.real, opts, maxFiles, lists);
  if (files === void 0) return refuse(tooMany);
  const late = () => refuse(`it could not be checked within ${SEARCH_MS / 1e3} seconds`);
  const budget = { left: SEARCH_MATCHED };
  let bytes = 0;
  for (let k = 0; k < files.length; k++) {
    if (pattern && Date.now() - started > SEARCH_MS) return late();
    const { rel, real: real2 } = files[k];
    if (lists.near(dirname3(real2)) && allowedBy(real2) !== void 0) continue;
    let read2;
    try {
      read2 = readTreeFile(real2, maxFile);
    } catch {
      continue;
    }
    if (read2 === void 0) continue;
    if (typeof read2 === "number") return refuse(`${rel} under it is larger than ${maxFile / 1024 / 1024} MB, too large to check in time`);
    bytes += read2.length;
    if (bytes > maxBytes) return refuse(tooMany);
    const { text, binary } = asText(read2);
    if (binary) continue;
    const full = join3(root, ...rel.split("/"));
    const r = opts.match === void 0 ? hitFrom(full, located(text, opts.config)) : matching(full, text, opts.match, opts.around, opts.config, budget);
    if (r.kind === "refused") return refuse(`the lines it matches come to more than ${SEARCH_MATCHED / 1024 / 1024} MB, too many to check in time`);
    if (r.kind === "hit") out.push(r);
  }
  if (pattern && Date.now() - started > SEARCH_MS) return late();
  return out;
}
function readTreeFile(path, max) {
  scratch ??= Buffer.allocUnsafe(1 << 20);
  const fd = openSync(path, "r");
  let size;
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return void 0;
    size = st.size;
    const n = readSync(fd, scratch, 0, size < scratch.length ? scratch.length : 8e3, 0);
    const head = scratch.subarray(0, Math.min(n, 8e3));
    if (head.includes(0) && asText(head).binary) return void 0;
    if (size < scratch.length && n < scratch.length) return scratch.subarray(0, n);
  } finally {
    closeSync(fd);
  }
  if (size > max) return size;
  const bytes = readCapped(path, max, size);
  return bytes.length > max ? bytes.length : bytes;
}
function ignoreLists() {
  const memo = /* @__PURE__ */ new Map();
  const near = (dir) => {
    let v = memo.get(dir);
    if (v === void 0) {
      const up = dirname3(dir);
      v = existsSync2(join3(dir, IGNORE_FILE)) || up !== dir && near(up);
      memo.set(dir, v);
    }
    return v;
  };
  return { near };
}
function treeFiles(root, scope, limit, lists) {
  const keep = scopeFilter(scope);
  const out = [];
  const file = (rel, real2) => {
    if (BINARY_NAME.test(rel) || !keep.file(rel)) return true;
    out.push({ rel, real: real2 });
    return out.length <= limit;
  };
  const skipped = (dir) => lists.near(dirname3(dir)) && allowedBy(dir, true) !== void 0;
  const target = (full) => {
    try {
      const t = realpathSync(full);
      return statSync(t).isFile() ? t : void 0;
    } catch {
      return void 0;
    }
  };
  const gitDir = (rel) => {
    if (!scope.hidden || scope.git === "tracked" || !keep.dir(rel)) return true;
    for (const name of ["config", "FETCH_HEAD"]) {
      const full = join3(root, rel, name);
      if (existsSync2(full) && !file(`${rel}/${name}`, full)) return false;
    }
    return true;
  };
  const globbed = scope.git === "unignored" && (scope.include?.length ?? 0) > 0;
  const ignoredDirs = globbed ? gitIgnoredDirs(root) : void 0;
  const walkFrom = (dir, rel) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return true;
    }
    for (const e of entries) {
      const r = rel === "" ? e.name : `${rel}/${e.name}`;
      const full = join3(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === ".git") {
          if (!gitDir(r)) return false;
          continue;
        }
        if (SKIP_DIRS.has(e.name) || !keep.dir(r) || ignoredDirs?.has(r) || skipped(full)) continue;
        if (!walkFrom(full, r)) return false;
      } else if (e.isSymbolicLink()) {
        const t = target(full);
        if (t !== void 0 && !file(r, t)) return false;
      } else if (e.isFile() && !file(r, full)) return false;
    }
    return true;
  };
  const listed = scope.git === void 0 || globbed ? void 0 : gitFiles(root, scope.git);
  if (listed === void 0) return walkFrom(root, "") ? out : void 0;
  if (!gitDir(".git")) return void 0;
  for (const entry of listed) {
    const rel = entry.replace(/\/$/, "");
    const parts = rel.split("/");
    if (parts.some((p) => SKIP_DIRS.has(p)) || !keep.dir(parts.slice(0, -1).join("/"))) continue;
    const full = join3(root, rel);
    let st;
    try {
      st = lstatSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) {
      if (!keep.dir(rel) || skipped(full)) continue;
      if (!walkFrom(full, rel)) return void 0;
    } else if (st.isSymbolicLink()) {
      const t = target(full);
      if (t !== void 0 && !file(rel, t)) return void 0;
    } else if (st.isFile() && !file(rel, full)) return void 0;
  }
  return out;
}
function gitFiles(dir, which) {
  try {
    const args2 = ["ls-files", "-z", ...which === "unignored" ? ["--cached", "--others", "--exclude-standard"] : []];
    const out = execFileSync("git", args2, { cwd: dir, timeout: 1500, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    return [...new Set(out.toString("utf8").split("\0").filter((x) => x !== ""))];
  } catch {
    return void 0;
  }
}
function gitIgnoredDirs(dir) {
  try {
    const args2 = ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"];
    const out = execFileSync("git", args2, { cwd: dir, timeout: 1500, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
    return new Set(out.toString("utf8").split("\0").filter((x) => x.endsWith("/")).map((x) => x.slice(0, -1)));
  } catch {
    return void 0;
  }
}
function rgType(name) {
  return RG_TYPES[RG_ALIASES[name] ?? name];
}
function scopeFilter(scope) {
  const anyCase = (g) => globToRegExp(g.replace(/^\.\//, "").replace(/^\/+/, ""), { foldCase: true, anyDepth: true });
  const exact = (g) => globToRegExp(g, { foldCase: false });
  const includes = (scope.include ?? []).map((g) => g.includes("/") ? { path: anyCase(g.replace(/\/$/, "/**")), name: void 0 } : { path: void 0, name: anyCase(g) });
  const typed = (scope.types ?? []).map(rgType);
  const typeNames = typed.some((t) => t === void 0) ? [] : typed.flatMap((t) => [...t[0], ...t[1]]).map(anyCase);
  const filtered = includes.length > 0 || typed.length > 0 && typeNames.length > 0;
  const excludes = (scope.exclude ?? []).filter((g) => !g.includes("/")).map(exact);
  const excludeDirs = (scope.excludeDir ?? []).map((g) => exact(g.replace(/\/+$/, "")));
  const typesNot = (scope.typesNot ?? []).flatMap((t) => rgType(t)?.[0] ?? []).map(exact);
  const hiddenOk = scope.hidden;
  const included = (rel, parts) => includes.some((i) => i.path !== void 0 ? i.path.test(rel) : parts.some((p) => i.name.test(p))) || typeNames.some((t) => t.test(parts[parts.length - 1]));
  return {
    dir(rel) {
      if (rel === "") return true;
      const parts = rel.split("/");
      if (!hiddenOk && parts.some((p) => p.startsWith("."))) return false;
      return !parts.some((p) => excludeDirs.some((re) => re.test(p)));
    },
    file(rel) {
      const parts = rel.split("/");
      const name = parts[parts.length - 1];
      if (!hiddenOk && parts.slice(0, -1).some((p) => p.startsWith("."))) return false;
      if (filtered) return included(rel, parts);
      if (!hiddenOk && name.startsWith(".")) return false;
      return !excludes.some((re) => re.test(name)) && !typesNot.some((re) => re.test(name));
    }
  };
}
function expandGlob(pattern, base, kind) {
  const norm = pattern.replace(/\\/g, "/");
  const absolute = isAbsolute(norm) || /^~[\\/]/.test(pattern);
  const start = absolute ? norm.startsWith("~/") ? homedir() : norm.startsWith("/") ? "/" : norm.slice(0, 3) : base[0] ?? process.cwd();
  const rest = absolute ? norm.startsWith("~/") ? norm.slice(2) : norm.startsWith("/") ? norm.slice(1) : norm.slice(3) : norm;
  const parts = rest.split("/").filter((p) => p !== "" && p !== ".");
  const out = [];
  const step = (dir, i, depth) => {
    if (out.length >= 500 || depth > 40) return;
    if (i === parts.length) {
      out.push(dir);
      return;
    }
    const part = parts[i];
    if (!/[*?[]/.test(part)) return step(join3(dir, part), i + 1, depth);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    if (part === "**") {
      step(dir, i + 1, depth + 1);
      for (const e of entries) {
        if (!e.isDirectory() || SKIP_DIRS.has(e.name)) continue;
        if (kind === "shell" && e.name.startsWith(".")) continue;
        step(join3(dir, e.name), i, depth + 1);
      }
      return;
    }
    const re = globToRegExp(part, { foldCase: false });
    for (const e of entries) {
      if (kind === "shell" && e.name.startsWith(".") && !part.startsWith(".")) continue;
      if (re.test(e.name)) step(join3(dir, e.name), i + 1, depth + 1);
    }
  };
  step(start, 0, 0);
  return [...new Set(out)];
}
function isIgnoreFile(p) {
  const name = p.split(/[\\/]/).pop() ?? "";
  return name.toLowerCase() === IGNORE_FILE;
}
var MAX_FILE, MARGIN_LINES, MAX_MANY_FILES, MAX_MANY_BYTES, SKIP_DIRS, ABSENT, quick, SEARCH_FILES, SEARCH_BYTES, SEARCH_FILE, SEARCH_MS, SEARCH_MATCHED, BINARY_NAME, scratch, RG_TYPES, RG_ALIASES;
var init_files = __esm({
  "packages/cli/src/files.ts"() {
    "use strict";
    init_core();
    init_allow();
    init_examples();
    MAX_FILE = 32 * 1024 * 1024;
    MARGIN_LINES = 200;
    MAX_MANY_FILES = 5e3;
    MAX_MANY_BYTES = 64 * 1024 * 1024;
    SKIP_DIRS = /* @__PURE__ */ new Set(["node_modules", ".git", ".hg", ".svn", ".venv", "dist", "coverage", ".next", "build", "vendor"]);
    ABSENT = /* @__PURE__ */ new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG", "ELOOP"]);
    quick = /* @__PURE__ */ new WeakMap();
    SEARCH_FILES = 2e4;
    SEARCH_BYTES = 512 * 1024 * 1024;
    SEARCH_FILE = 256 * 1024 * 1024;
    SEARCH_MS = 2e3;
    SEARCH_MATCHED = 8 * 1024 * 1024;
    BINARY_NAME = /\.(png|jpe?g|gif|webp|avif|ico|bmp|tiff?|mp[34]|m4[av]|mov|webm|ogg|wav|flac|zip|gz|tgz|bz2|xz|zst|7z|rar|jar|pdf|woff2?|ttf|otf|eot|wasm|so|dylib|dll|exe|bin|class|o|a|pyc|node)$/i;
    RG_TYPES = {
      c: [["*.c", "*.h"], ["*.H", "*.cats", "*.c.in", "*.h.in", "*.H.in"]],
      cpp: [["*.cpp", "*.cc", "*.cxx", "*.hpp", "*.hh", "*.hxx"], ["*.C", "*.H", "*.h", "*.inl", "*.ixx", "*.cppm", "*.c++", "*.h++", "*.in"]],
      cs: [["*.cs"], ["*.csx"]],
      css: [["*.css"], ["*.scss", "*.sass", "*.less"]],
      go: [["*.go"], []],
      html: [["*.html", "*.htm"], ["*.ejs", "*.xhtml"]],
      java: [["*.java"], ["*.jsp", "*.jspx", "*.properties"]],
      js: [["*.js", "*.jsx", "*.mjs", "*.cjs"], ["*.vue"]],
      json: [["*.json"], ["*.jsonl", "*.json5", "*.jsonc", "*.sarif", "*.geojson", "composer.lock"]],
      kotlin: [["*.kt", "*.kts"], []],
      md: [["*.md", "*.markdown"], ["*.mdown", "*.mdwn", "*.mkd", "*.mkdn", "*.mdx"]],
      php: [["*.php"], ["*.php3", "*.php4", "*.php5", "*.php7", "*.php8", "*.pht", "*.phtml", "*.inc"]],
      py: [["*.py"], ["*.pyi", "*.pyw", "*.pyx", "*.pxd", "SConstruct", "SConscript"]],
      ruby: [["*.rb"], ["*.rbw", "*.gemspec", "*.rake", "*.ru", "*.erb", "Gemfile", "Rakefile", "Vagrantfile", ".irbrc", "config.ru"]],
      rust: [["*.rs"], []],
      sh: [
        ["*.sh", "*.bash", "*.zsh"],
        ["*.ksh", "*.csh", "*.tcsh", "*.bashrc", "*.cshrc", "*.kshrc", ".bashrc", "bashrc", ".bash_profile", "bash_profile", ".bash_login", "bash_login", ".bash_logout", "bash_logout", ".profile", "profile", ".login", ".logout", ".zshrc", "zshrc", ".zshenv", "zshenv", ".zprofile", "zprofile", ".zlogin", "zlogin", ".zlogout", "zlogout", ".cshrc", ".kshrc", ".tcshrc"]
      ],
      sql: [["*.sql"], ["*.psql"]],
      swift: [["*.swift"], []],
      toml: [["*.toml"], ["Cargo.lock"]],
      ts: [["*.ts", "*.tsx"], ["*.cts", "*.mts"]],
      txt: [["*.txt"], []],
      xml: [["*.xml"], ["*.xml.dist", "*.dtd", "*.xsl", "*.xslt", "*.xsd", "*.xjb", "*.rng", "*.sch", "*.xhtml"]],
      yaml: [["*.yaml", "*.yml"], []],
      config: [["*.cfg", "*.conf", "*.config", "*.ini"], []],
      vue: [["*.vue"], []],
      svelte: [["*.svelte"], []],
      docker: [["*Dockerfile*"], ["*.dockerfile", "Containerfile"]],
      make: [["*.mk", "*.mak", "Makefile", "makefile", "GNUmakefile"], ["*.am", "*.in", "[Gg][Nn][Uu]makefile", "[Mm]akefile"]]
    };
    RG_ALIASES = { markdown: "md", python: "py", rb: "ruby", typescript: "ts", javascript: "js", yml: "yaml", kt: "kotlin", rs: "rust" };
  }
});

// packages/cli/src/guard.ts
import { execFileSync as execFileSync2 } from "node:child_process";
import { existsSync as existsSync3, readdirSync as readdirSync2, readFileSync as readFileSync2, realpathSync as realpathSync2, statSync as statSync2 } from "node:fs";
import { homedir as homedir2 } from "node:os";
import { basename as basename2, dirname as dirname4, join as join4, resolve as resolve3, sep as sep3 } from "node:path";
function isHookFile(p) {
  return HOOK_FILE.test(p.replace(/\\/g, "/"));
}
function hookReason(file) {
  return `Contextia blocked this action: it changes the hooks in ${file}, and Contextia's hook is one of them. Only the person changes the hooks, by hand. Other settings in that file can be edited.`;
}
function folderReason(file) {
  return `Contextia blocked this action: it would remove ${file}, which holds Contextia's hook. Only the person changes the hooks, by hand.`;
}
function read(path) {
  try {
    return readFileSync2(path, "utf8");
  } catch {
    return void 0;
  }
}
function hooksOf(text) {
  try {
    const j = JSON.parse(text);
    return JSON.stringify([j["hooks"], j["disableAllHooks"], j["allowManagedHooksOnly"], j["hooksConfig"]]);
  } catch {
    return void 0;
  }
}
function real(p) {
  try {
    return realpathSync2(p);
  } catch {
    return p;
  }
}
function ownCopy() {
  const out = [];
  const script2 = process.argv[1];
  if (script2 !== void 0 && (process.argv[2] === "hook" || /contextia/i.test(real(script2)))) out.push(dirname4(real(script2)));
  if (/^contextia/i.test(basename2(process.execPath))) out.push(real(process.execPath));
  return out;
}
function programRoots(hooks) {
  const out = ownCopy();
  for (const f of hooks) {
    const text = (read(f) ?? "").replace(/\\\\/g, "\\");
    for (const m of text.matchAll(/(?:[A-Za-z]:\\|\/)[^'"\s,]*?(?:\.[mc]?js|[\\/]contextia(?:\.exe|\.cmd)?)(?=['"\s,]|$)/g)) {
      out.push(/\.[mc]?js$/.test(m[0]) ? dirname4(real(m[0])) : real(m[0]));
    }
  }
  return [...new Set(out)];
}
function isProgram(full, roots = ownCopy()) {
  const paths = [full, real(full)].map((p) => p.replace(/\\/g, "/"));
  for (const p of paths) {
    if (/@sbr0nch\/contextia(\/|$)/i.test(p) || /\/\.claude\/plugins\/.*contextia/i.test(p)) return true;
    if (/(^|\/)contextia(\.exe|\.cmd|\.ps1)?$/i.test(p)) {
      if (/\/(s?bin|\.bin|Scripts)\/[^/]+$/i.test(p)) return true;
      try {
        if (statSync2(p).isFile()) return true;
      } catch {
      }
    }
  }
  return paths.some((p) => roots.some((m) => p === m.replace(/\\/g, "/") || p.startsWith(m.replace(/\\/g, "/") + "/")));
}
function activeHooks(dir) {
  const found = [];
  const look2 = (root, rels, extra) => {
    for (const r of rels) found.push(join4(root, r));
    for (const d2 of extra) {
      try {
        for (const f of readdirSync2(join4(root, d2))) if (f.endsWith(".json")) found.push(join4(root, d2, f));
      } catch {
      }
    }
  };
  let d = resolve3(dir);
  for (let k = 0; k < 8; k++) {
    look2(d, PROJECT_HOOKS, [".github/hooks"]);
    if (existsSync3(join4(d, ".git"))) break;
    const up = dirname4(d);
    if (up === d) break;
    d = up;
  }
  const home = homedir2();
  look2(home, HOME_HOOKS, []);
  look2(process.env["COPILOT_HOME"] || join4(home, ".copilot"), [], ["hooks"]);
  return [...new Set(found)].filter((f) => OUR_ENTRY.test(read(f) ?? ""));
}
function guardWrite(path, base, change) {
  if (isIgnoreFile(path)) return IGNORE_REASON;
  if (isProgram(resolvePath(path, base), programRoots(activeHooks(base[0] ?? process.cwd())))) return PROGRAM_REASON;
  if (!isHookFile(path)) return void 0;
  const full = resolvePath(path, base);
  const now = read(full) ?? "";
  const touches = (t) => /hook|contextia|matcher|onfailure|failclosed|"timeout"/i.test(t);
  if (change !== void 0 && change.whole === true) {
    const next = change.after.join("");
    if (hooksOf(now || "{}") !== void 0 && hooksOf(now || "{}") === hooksOf(next)) return void 0;
    return now === "" && !touches(next) ? void 0 : hookReason(path);
  }
  if (change !== void 0 && change.whole === false) {
    if (change.pairs !== void 0 && hooksOf(now) !== void 0) {
      let next = now;
      let applied = true;
      for (const p of change.pairs) {
        if (p.old === "" || !next.includes(p.old)) {
          applied = false;
          break;
        }
        next = p.all ? next.split(p.old).join(p.new) : next.replace(p.old, () => p.new);
      }
      if (applied) return hooksOf(next) === hooksOf(now) ? void 0 : hookReason(path);
    }
    return [...change.before, ...change.after].some(touches) ? hookReason(path) : void 0;
  }
  return /contextia/i.test(now) ? hookReason(path) : void 0;
}
function onlyLooks(command2) {
  for (const seg of segments(command2)) {
    const ws = words(seg.text);
    for (let k = 0; k < ws.length; k++) {
      const w = ws[k];
      if (REDIRECT.test(w) && !/^\/dev\/(null|stdout|stderr)$/.test(ws[k + 1] ?? "")) return false;
      if (/^-i/.test(w) && program(ws[0] ?? "") === "sed") return false;
    }
    const name = program(ws.find((w) => !/^[A-Za-z_]\w*=/.test(w)) ?? "");
    if (name === "" || name === "sed") continue;
    if (name === "git") {
      const sub = ws.slice(1).find((w) => !w.startsWith("-"));
      if (sub === void 0 || GIT_LOOKS.has(sub)) continue;
      return false;
    }
    if (!LOOKS.has(name)) return false;
  }
  return true;
}
function at2(dir, p) {
  const q = p.replace(/^\$\{?HOME\}?(?=[\\/]|$)/, "~");
  if (q === "~" || q.startsWith("~/") || q.startsWith("~\\")) return join4(homedir2(), q.slice(2));
  return resolve3(dir, q);
}
function named(dir, w) {
  if (/[*?[]/.test(w)) return expandGlob(w.replace(/^~(?=[\\/])/, homedir2()), [dir], "shell").map((p) => resolve3(dir, p));
  return [at2(dir, w)];
}
function fnmatch(glob, fold) {
  const body = glob.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  try {
    return new RegExp(`^${body}$`, fold ? "i" : "");
  } catch {
    return /^.*$/;
  }
}
function git2(dir, args2) {
  try {
    execFileSync2("git", ["-C", dir, ...args2], { stdio: "ignore", timeout: 3e3 });
    return true;
  } catch {
    return false;
  }
}
function guardCommand(command2, base = []) {
  const decoded = command2.replace(/\$'((?:[^'\\]|\\.)*)'/g, (_m, s) => `'${ansiC(s)}'`);
  const flat = decoded.replace(/(["'])\s*[+.]\s*\1/g, "").replace(/["'\\`]/g, "").toLowerCase();
  const ignore = flat.includes(IGNORE_FILE) || flat.includes("contextia") && /ignore/.test(flat.split("contextia").slice(1).join("contextia"));
  if (ignore && !onlyLooks(command2)) return IGNORE_REASON;
  const slashed = decoded.replace(/["'`]/g, "").replace(/\\/g, "/").toLowerCase();
  const hooks = slashed.match(/[^\s"'=<>|;&]*(\.claude\/settings[\w.-]*|managed-settings\.json|\.cursor\/hooks\.json|windsurf\/hooks\.json|\.gemini\/settings\.json|(\.github|\.copilot)\/hooks\b[^\s]*|\.codex\/hooks\.json)/);
  if (hooks !== null && !onlyLooks(command2)) return hookReason(hooks[0]);
  let dir = resolve3(base[0] ?? process.cwd());
  const stack = [];
  let active;
  const hooksHere = () => active ??= activeHooks(base[0] ?? process.cwd());
  let ours;
  const mine = (full) => isProgram(full, ours ??= programRoots(hooksHere()));
  const holds = (full) => hooksHere().find((h) => h === full || h.startsWith(full.replace(/[\\/]+$/, "") + sep3));
  for (const seg of segments(command2)) {
    const all = words(seg.text);
    const targets = [];
    const ws = [];
    for (let k = 0; k < all.length; k++) {
      if (REDIRECT.test(all[k]) && all[k + 1] !== void 0) targets.push(all[++k]);
      else if (!/^[0-9]*[<>]/.test(all[k])) ws.push(all[k]);
    }
    const lower = ws.map((w) => w.toLowerCase());
    let at0 = 0;
    while (at0 < lower.length && (/^[a-z_]\w*=/.test(lower[at0]) || LEAD.has(program(lower[at0])) || at0 > 0 && lower[at0].startsWith("-"))) {
      at0 += at0 > 0 && /^-[ugCchprtDRU]$|^--(user|group|chdir|unset)$/.test(lower[at0]) ? 2 : 1;
    }
    const name = at0 < lower.length ? program(lower[at0]) : "";
    const args2 = ws.slice(at0 + 1);
    const largs = lower.slice(at0 + 1);
    const un = lower.indexOf("uninstall");
    const runsUs = (w, k) => /contextia/.test(w) || /\.[mc]?js$/.test(w) && mine(at2(dir, ws[k]));
    if (un > 0 && lower.slice(0, un).some(runsUs) && !(LOOKS.has(name) && name !== "contextia")) return REMOVE_REASON;
    if (["npm", "pnpm", "yarn", "bun"].includes(name) && largs.some((a) => /^(uninstall|remove|rm|un|unlink|r)$/.test(a)) && largs.some((a) => a.includes("contextia"))) {
      return REMOVE_REASON;
    }
    if (["rm", "unlink", "mv", "chmod", "del", "remove-item", "ri", "erase", "pkill", "killall"].includes(name)) {
      if (largs.some((a) => /(^|[\\/])contextia(\.exe|\.cmd)?$|@sbr0nch[\\/]contextia|plugins[\\/]contextia/.test(a))) return REMOVE_REASON;
    }
    if (["cd", "pushd", "chdir", "set-location", "sl"].includes(name)) {
      const to = args2.find((a) => !a.startsWith("-"));
      if (to !== void 0 && !/[$`*?]/.test(to)) {
        if (name === "pushd") stack.push(dir);
        dir = at2(dir, to);
      }
      continue;
    }
    if (name === "popd") {
      dir = stack.pop() ?? dir;
      continue;
    }
    const operands2 = args2.filter((a) => !a.startsWith("-") || /^(of|--[\w-]+)=/.test(a)).map((a) => a.replace(/^(of|--[\w-]+)=/, ""));
    if (targets.some((t) => !/[$`]/.test(t) && mine(at2(dir, t)))) return PROGRAM_REASON;
    if ((WRITERS.has(name) || REMOVERS.has(name)) && operands2.some((a) => !/[$`]/.test(a) && named(dir, a).some(mine))) return PROGRAM_REASON;
    if (CODE.has(name) && args2.some((a) => /@sbr0nch[\\/]contextia|[\\/](s?bin|\.bin)[\\/]contextia\b|\.claude[\\/]plugins[\\/][^\s'"]*contextia/i.test(a))) return PROGRAM_REASON;
    const written = [...targets, ...WRITERS.has(name) || REMOVERS.has(name) ? operands2 : []];
    const built = written.find((t) => /[$`]/.test(t) && /(^|[\\/])(settings(\.local)?\.json|hooks\.json|managed-settings\.json|contextia\.json)$/i.test(t));
    if (built !== void 0) return hookReason(built);
    for (const t of [...targets, ...WRITERS.has(name) ? operands2 : []]) {
      if (/[$`]/.test(t)) continue;
      const h = named(dir, t).find((p) => hooksHere().includes(p));
      if (h !== void 0) return hookReason(h);
    }
    if (REMOVERS.has(name)) {
      let list = operands2;
      if (["mv", "move-item", "mi"].includes(name) && !largs.some((a) => a === "-t" || a.startsWith("--target-directory"))) list = list.slice(0, -1);
      if (name === "gio") list = list.slice(1);
      for (const a of list) {
        if (/[$`]/.test(a)) continue;
        const h = named(dir, a).map(holds).find((x) => x !== void 0);
        if (h !== void 0) return folderReason(h);
      }
    }
    if (name === "find") {
      const exec = largs.findIndex((a) => /^-(exec|execdir|ok|okdir)$/.test(a));
      const removes = largs.includes("-delete") || exec >= 0 && REMOVERS.has(program(largs[exec + 1] ?? ""));
      if (removes) {
        const roots = [];
        let k = 0;
        for (; k < args2.length && !/^[-(!]/.test(args2[k]); k++) roots.push(args2[k]);
        const tests = [];
        let negated = false;
        for (; k < args2.length; k++) {
          const a = largs[k];
          if (a === "!" || a === "-not") negated = true;
          else if (/^-i?name$/.test(a) && args2[k + 1] !== void 0) tests.push({ re: fnmatch(args2[++k], a === "-iname"), path: false });
          else if (/^-(i?path|i?wholename)$/.test(a) && args2[k + 1] !== void 0) tests.push({ re: fnmatch(args2[++k], a.startsWith("-i")), path: true });
        }
        for (const r of roots.length > 0 ? roots : ["."]) {
          const root = at2(dir, r);
          for (const h of hooksHere()) {
            if (!(h === root || h.startsWith(root + sep3))) continue;
            const rel = h.slice(root.length).split(sep3).filter((x) => x !== "");
            const shown2 = rel.map((_x, j) => [r.replace(/[\\/]+$/, ""), ...rel.slice(0, j + 1)].join("/"));
            const hit = negated || tests.length === 0 || tests.some((t) => t.path ? shown2.some((p) => t.re.test(p)) : rel.some((p) => t.re.test(p)));
            if (hit) return folderReason(h);
          }
        }
      }
    }
    if (name === "git") {
      const sub = largs.find((a) => !a.startsWith("-"));
      const flags = largs.filter((a) => a.startsWith("-"));
      const has = (short, long) => flags.some((f) => /^-[a-z]+$/i.test(f) && f.includes(short) || long.test(f));
      let reaches;
      if (sub === "clean" && !has("n", /^--dry-run$/)) {
        const x = flags.some((f) => /^-[a-z]*[xX]/i.test(f) && /[xX]/.test(f.slice(1)));
        reaches = (_h, ignored) => !ignored || x;
      } else if (sub === "stash" && (has("u", /^--include-untracked$/) || has("a", /^--all$/))) {
        const everything = has("a", /^--all$/);
        reaches = (_h, ignored) => !ignored || everything;
      }
      if (reaches !== void 0) {
        for (const h of hooksHere()) {
          if (!h.startsWith(dir + sep3) && dirname4(h) !== dir) continue;
          if (git2(dirname4(h), ["ls-files", "--error-unmatch", "--", h])) continue;
          if (reaches(h, git2(dirname4(h), ["check-ignore", "-q", "--", h]))) return folderReason(h);
        }
      }
    }
  }
  return void 0;
}
var HOOK_FILE, PROJECT_HOOKS, HOME_HOOKS, IGNORE_REASON, REMOVE_REASON, PROGRAM_REASON, OUR_ENTRY, LOOKS, GIT_LOOKS, REDIRECT, REMOVERS, WRITERS, CODE, LEAD;
var init_guard = __esm({
  "packages/cli/src/guard.ts"() {
    "use strict";
    init_allow();
    init_command_reads();
    init_files();
    HOOK_FILE = /(^|\/)(\.claude\/settings(\.local)?\.json|managed-settings\.json|\.cursor\/hooks\.json|\.windsurf\/hooks\.json|\.codeium\/windsurf\/hooks\.json|\.gemini\/settings\.json|\.github\/hooks\/[^/]+\.json|\.copilot\/hooks\/[^/]+\.json|\.codex\/hooks\.json)$/i;
    PROJECT_HOOKS = [".claude/settings.json", ".claude/settings.local.json", ".cursor/hooks.json", ".windsurf/hooks.json", ".gemini/settings.json", ".codex/hooks.json"];
    HOME_HOOKS = [".claude/settings.json", ".cursor/hooks.json", ".codeium/windsurf/hooks.json", ".gemini/settings.json", ".codex/hooks.json"];
    IGNORE_REASON = `Contextia blocked this action: it changes ${IGNORE_FILE}, the list of files the model may read. Only the person edits that list, by hand.`;
    REMOVE_REASON = "Contextia blocked this action: it would remove or stop Contextia, which checks what the model reads. Only the person does that, with 'contextia uninstall'.";
    PROGRAM_REASON = "Contextia blocked this action: it would change or replace Contextia's own program, which checks what the model reads. Only the person updates it (npm install -g @sbr0nch/contextia) or removes it ('contextia uninstall').";
    OUR_ENTRY = /contextia|(^|[\s'"[,])"?hook"?[\s,]+"?(claude|cursor|windsurf|gemini|copilot|codex)\b/i;
    LOOKS = /* @__PURE__ */ new Set([
      "cat",
      "head",
      "tail",
      "less",
      "more",
      "bat",
      "batcat",
      "nl",
      "grep",
      "egrep",
      "fgrep",
      "rg",
      "ag",
      "ls",
      "dir",
      "stat",
      "file",
      "wc",
      "diff",
      "cmp",
      "jq",
      "echo",
      "printf",
      "test",
      "[",
      "realpath",
      "readlink",
      "basename",
      "dirname",
      "md5sum",
      "sha1sum",
      "sha256sum",
      "shasum",
      "type",
      "get-content",
      "gc",
      "select-string",
      "code",
      "open",
      "true",
      "pwd",
      "cd",
      "contextia"
    ]);
    GIT_LOOKS = /* @__PURE__ */ new Set(["add", "commit", "diff", "log", "status", "show", "blame", "ls-files", "check-ignore", "grep", "stash", "push", "pull", "fetch"]);
    REDIRECT = /^(&>>?|[0-9]*>>?\|?)$/;
    REMOVERS = /* @__PURE__ */ new Set(["rm", "rmdir", "unlink", "mv", "trash", "trash-put", "gio", "del", "erase", "rd", "remove-item", "ri", "move-item", "mi", "shred", "srm", "wipe"]);
    WRITERS = /* @__PURE__ */ new Set([
      "cp",
      "install",
      "ln",
      "rsync",
      "tee",
      "truncate",
      "dd",
      "sed",
      "perl",
      "chmod",
      "chown",
      "chattr",
      "touch",
      "patch",
      "set-content",
      "sc",
      "out-file",
      "add-content",
      "ac",
      "copy-item",
      "cpi",
      "new-item",
      "ni",
      "clear-content",
      "clc"
    ]);
    CODE = /* @__PURE__ */ new Set(["python", "python3", "py", "node", "nodejs", "deno", "bun", "ruby", "perl", "php", "pwsh", "powershell", "sh", "bash", "zsh"]);
    LEAD = /* @__PURE__ */ new Set(["sudo", "doas", "command", "exec", "env", "nohup", "setsid", "time", "builtin"]);
  }
});

// packages/cli/src/check.ts
var check_exports = {};
__export(check_exports, {
  evaluate: () => evaluate
});
import { realpathSync as realpathSync3 } from "node:fs";
import { dirname as dirname5, isAbsolute as isAbsolute2, join as join5, relative as relative3, sep as sep4 } from "node:path";
import { redact } from "./engine.js";
function types(list) {
  return [...new Set(list)].join(", ");
}
function realOr(p) {
  try {
    return realpathSync3(p);
  } catch {
    return p;
  }
}
function shown(p, base) {
  const root = base[0];
  if (root !== void 0 && isAbsolute2(p)) {
    const rel = relative3(root, p);
    if (rel !== "" && !rel.startsWith("..") && !isAbsolute2(rel)) return rel.split(sep4).join("/");
  }
  return p;
}
function lines(ls) {
  if (ls.length === 0) return "";
  const first = ls.slice(0, 5).join(", ");
  const more = ls.length > 5 ? ` and ${ls.length - 5} more` : "";
  return ` (${ls.length === 1 ? "line" : "lines"} ${first}${more})`;
}
function describe(r, base) {
  if (r.kind === "refused") return `${shown(r.path, base)}: ${r.why}`;
  const kinds = r.hit.previews === void 0 ? types(r.hit.types) : r.hit.types.map((t, k) => `${t} (${r.hit.previews[k]})`).join(", ");
  return `${shown(r.hit.path, base)}, which holds ${kinds}${lines(r.hit.lines)}`;
}
function howToAllow(results, base) {
  const first = results[0];
  const real2 = realOr(first.kind === "hit" ? first.hit.path : first.path);
  const root = base[0] !== void 0 ? realOr(base[0]) : void 0;
  const rel = root !== void 0 ? relative3(root, real2) : "";
  const inside = root !== void 0 && rel !== "" && !rel.startsWith("..") && !isAbsolute2(rel);
  const line = inside ? rel.split(sep4).join("/") : real2.split(sep4).pop();
  const list = inside ? join5(root, IGNORE_FILE) : join5(dirname5(real2), IGNORE_FILE);
  return `If the person wants the model to see it, they can add the line "${line}" to ${list} (a list of paths, read like .gitignore), or run 'contextia scan --explain ${shown(real2, base)}' to see what was found. Only the person should edit that file.`;
}
function blockedReads(results, base, what) {
  const all = results.filter((r) => r.kind !== "clean");
  if (all.length === 0) return ALLOW;
  const bad = all.filter((r) => !(r.kind === "refused" && r.wide === true));
  if (bad.length === 0) {
    const first = all[0];
    const place = base[0] !== void 0 && realOr(first.path) === realOr(base[0]) ? "the files in this folder" : shown(first.path, base);
    return {
      block: true,
      reason: `Contextia blocked ${what} ${place}: ${first.why}, and a secret in what it prints would reach the model. Search a narrower folder, limit the search to some files (a glob or a file type), or list only the names of the files that match (grep -l, rg -l, or the search tool's files_with_matches mode).`
    };
  }
  const list = bad.slice(0, 5).map((r) => describe(r, base)).join("; ");
  const more = bad.length > 5 ? `; and ${bad.length - 5} more files` : "";
  return {
    block: true,
    reason: `Contextia blocked ${what} ${list}${more}. Secret values must not reach the model. Do not try to read it another way, for example with a shell command. ${howToAllow(bad, base)}`
  };
}
function named2(found) {
  const byType = /* @__PURE__ */ new Map();
  for (const f of found) if (!byType.has(f.type)) byType.set(f.type, maskValue(f.match));
  return [...byType].map(([t, m]) => `${t} (${m})`).join(", ");
}
function commandHits(reads, base, config) {
  const out = [];
  for (const r of reads.slice(0, 100)) {
    const paths = r.glob !== void 0 ? expandGlob(r.path, base, r.glob) : [r.path];
    for (const p of paths.slice(0, 500)) {
      if (r.tree !== void 0) out.push(...checkTree(p, { ...r.tree, base, config, match: r.match, around: r.around }));
      else out.push(checkPath(p, { base, config, match: r.match, around: r.around }));
    }
    if (out.filter((x) => x.kind === "hit").length >= 5) break;
  }
  return out.filter((x) => x.kind === "hit" || x.kind === "refused" && x.wide === true);
}
function searchPattern(pattern, icase, multiline) {
  let source = pattern;
  let flags = icase ? "i" : "";
  const inline = /^\(\?([ims]+)\)/.exec(source);
  if (inline !== null) {
    source = source.slice(inline[0].length);
    flags += inline[1];
  }
  source = source.replace(/\(\?P</g, "(?<").replace(/\[:(alpha|digit|alnum|upper|lower|space|xdigit|word|punct):\]/g, (_, c) => POSIX[c]);
  if (multiline) flags += "ms";
  try {
    return new RegExp(source, [...new Set(flags)].join(""));
  } catch {
    return void 0;
  }
}
function evaluate(check, config, opts = {}) {
  const base = check.base;
  const cfg = config ?? {};
  for (const p of check.writes ?? []) {
    const why = guardWrite(p, base, check.change);
    if (why !== void 0) return { block: true, reason: why };
  }
  if (check.inline !== void 0) {
    const { text, what } = check.inline;
    if (what === "command") {
      const why = guardCommand(text, base);
      if (why !== void 0) return { block: true, reason: why };
    }
    const found = withoutExamples(detectAll(text, cfg));
    if (found.length > 0) {
      return {
        block: true,
        reason: `Contextia blocked this ${what}: it contains ${named2(found)}. Its value must not reach the model. Read the secret from an environment variable or a file instead of writing it out.`
      };
    }
    if (what === "command") {
      const cmd = commandFiles(text, base[0]);
      const hits = commandHits(cmd.reads, base, config);
      if (hits.length > 0) return blockedReads(hits, base, "a command that prints");
      if (opts.strict) {
        const words2 = cmd.words.slice(0, 50).map((p) => checkPath(p, { base, config })).filter((r) => r.kind === "hit");
        if (words2.length > 0) return blockedReads(words2, base, "a command that names");
      }
    }
  }
  if (check.transform !== void 0) {
    const found = detectAll(check.transform, cfg);
    return found.length > 0 ? { block: false, redacted: redact(check.transform, found) } : ALLOW;
  }
  if (check.prompt !== void 0) {
    const found = detectAll(check.prompt, cfg);
    const files = (check.files ?? []).map((f) => checkPath(f, { base, config }));
    const bad = files.filter((r) => r.kind !== "clean");
    if (found.length === 0 && bad.length === 0) return ALLOW;
    const parts = [];
    if (found.length > 0) parts.push(`it contains ${named2(found)}`);
    if (bad.length > 0) parts.push(`it attaches ${bad.map((r) => describe(r, base)).join("; ")}`);
    const fix = found.length > 0 ? "Remove the secret before sending; its value must not reach the model." : "Secret values must not reach the model.";
    return {
      block: true,
      reason: `Contextia blocked this prompt: ${parts.join(", and ")}. ${fix}${bad.length > 0 ? " " + howToAllow(bad, base) : ""}`
    };
  }
  if (check.content !== void 0) {
    const { path, text } = check.content;
    if (path !== "" && allowedBy(realOr(resolvePath(path, base)))) return ALLOW;
    return blockedReads([scanContent(resolvePath(path, base), text, config)], base, "reading");
  }
  if (check.search !== void 0) {
    const { pattern, paths, icase, around, multiline, globs, types: types2 } = check.search;
    const match = pattern === "" ? void 0 : searchPattern(pattern, icase, multiline === true);
    const scope = {
      hidden: true,
      include: globs?.filter((g) => !g.startsWith("!")),
      exclude: globs?.filter((g) => g.startsWith("!")).map((g) => g.slice(1)),
      excludeDir: globs?.filter((g) => g.startsWith("!") && !g.includes("/")).map((g) => g.slice(1)),
      types: types2
    };
    const hits = paths.slice(0, 20).flatMap((p) => checkTree(p, { ...scope, base, config, match, around: match !== void 0 && multiline === true ? Infinity : around }));
    return blockedReads(hits, base, "a search that prints lines of");
  }
  if (check.reads !== void 0 && check.reads.length > 0) {
    return blockedReads(
      check.reads.map((p) => checkPath(p, { base, range: check.range, config })),
      base,
      "reading"
    );
  }
  if (check.many !== void 0) {
    const { include, exclude, defaults, root } = check.many;
    return blockedReads(checkMany(include, exclude, { base, config, defaults, root: resolvePath(root, base) }), base, "reading");
  }
  return ALLOW;
}
var ALLOW, POSIX;
var init_check = __esm({
  "packages/cli/src/check.ts"() {
    "use strict";
    init_core();
    init_allow();
    init_command_reads();
    init_examples();
    init_files();
    init_guard();
    ALLOW = { block: false };
    POSIX = {
      alpha: "A-Za-z",
      digit: "0-9",
      alnum: "A-Za-z0-9",
      upper: "A-Z",
      lower: "a-z",
      space: "\\s",
      xdigit: "0-9A-Fa-f",
      word: "\\w",
      punct: "!-\\/:-@\\[-`{-~"
    };
  }
});

// packages/cli/src/hook.ts
import { readFileSync as readFileSync3 } from "node:fs";

// packages/cli/src/agents.ts
var TOOLS = ["claude", "cursor", "windsurf", "gemini", "copilot", "codex"];
function isTool(t) {
  return TOOLS.includes(t ?? "");
}
function obj(x) {
  return x !== null && typeof x === "object" && !Array.isArray(x) ? x : void 0;
}
function str(x) {
  return typeof x === "string" ? x : void 0;
}
function num(x) {
  if (typeof x === "number" && Number.isFinite(x)) return x;
  if (typeof x === "string" && /^\d+$/.test(x)) return Number(x);
  return void 0;
}
function strings(x) {
  if (typeof x === "string") return [x];
  return Array.isArray(x) ? x.filter((v) => typeof v === "string") : [];
}
function args(x) {
  if (typeof x === "string") {
    try {
      return obj(JSON.parse(x)) ?? { value: x };
    } catch {
      return { value: x };
    }
  }
  return obj(x) ?? {};
}
function bases(p, extra = []) {
  const out = [];
  for (const b of [p["cwd"], ...strings(p["workspace_roots"]), ...extra, process.cwd()]) {
    if (typeof b === "string" && b !== "" && !out.includes(b)) out.push(b);
  }
  return out;
}
var PATH_KEYS = ["file_path", "filePath", "path", "file", "target_file", "targetFile", "absolute_path", "filename", "notebook_path", "dir_path", "uri"];
var PATHS_KEYS = ["paths", "file_paths", "files"];
function pathsIn(a) {
  const out = [];
  for (const k of PATH_KEYS) out.push(...strings(a[k]).slice(0, 1));
  for (const k of PATHS_KEYS) out.push(...strings(a[k]));
  return [...new Set(out.filter((p) => p !== ""))];
}
function rangeIn(a) {
  const view = a["view_range"];
  if (Array.isArray(view)) {
    const from2 = num(view[0]) ?? 1;
    const to = num(view[1]);
    return { from: Math.max(1, from2), to: to === void 0 || to < 0 ? Infinity : to };
  }
  const start = num(a["start_line"]);
  const end = num(a["end_line"]);
  if (start !== void 0 || end !== void 0) return { from: Math.max(1, start ?? 1), to: end ?? Infinity };
  const offset = num(a["offset"]);
  const limit = num(a["limit"]);
  if (offset === void 0 && limit === void 0) return void 0;
  const from = Math.max(1, offset ?? 1);
  return { from, to: limit !== void 0 && limit > 0 ? from + limit - 1 : Infinity };
}
var READ_TOOLS = /* @__PURE__ */ new Set(["read", "view", "read_file", "view_file", "notebookread"]);
var SEARCH_TOOLS = /* @__PURE__ */ new Set(["grep", "rg", "grep_search", "search_file_content"]);
var SHELL_TOOLS = /* @__PURE__ */ new Set(["bash", "powershell", "shell", "exec", "exec_command", "run_shell_command", "run_terminal_cmd"]);
var WRITE_TOOLS = /* @__PURE__ */ new Set(["write", "edit", "multiedit", "notebookedit", "create", "str_replace_editor", "write_file", "replace", "delete"]);
function isMcp(n) {
  return n.startsWith("mcp__") || n.startsWith("mcp_") || n.startsWith("mcp:");
}
function patchTargets(text) {
  return [...text.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm)].map((m) => m[1].trim());
}
function changeIn(name, a) {
  if (name === "delete") return { before: [], after: [], whole: true };
  const edits = Array.isArray(a["edits"]) ? a["edits"].map((e) => obj(e) ?? {}) : [];
  const before = [a["old_string"], a["old_str"], ...edits.map((e) => e["old_string"] ?? e["old_str"])].map(str).filter((x) => x !== void 0);
  const after = [a["new_string"], a["new_str"], ...edits.map((e) => e["new_string"] ?? e["new_str"])].map(str).filter((x) => x !== void 0);
  const whole = str(a["content"]) ?? str(a["file_text"]);
  if (whole !== void 0) return { before: [], after: [whole], whole: true };
  const pairs = [a, ...edits].flatMap((e) => {
    const o = str(e["old_string"]) ?? str(e["old_str"]);
    const n = str(e["new_string"]) ?? str(e["new_str"]);
    return o === void 0 || n === void 0 ? [] : [{ old: o, new: n, all: e["replace_all"] === true }];
  });
  if (before.length > 0 || after.length > 0) return { before, after, whole: false, ...pairs.length > 0 ? { pairs } : {} };
  return void 0;
}
function commandIn(a) {
  for (const k of ["command", "command_line", "cmd", "script"]) {
    const v = a[k];
    if (typeof v === "string") return v;
    if (Array.isArray(v)) return strings(v).join(" ");
  }
  return JSON.stringify(a);
}
function searchCheck(name, a, host, base, cwd) {
  const mode = str(a["output_mode"]);
  if (mode === "files_with_matches" || mode === "count") return void 0;
  if (mode === void 0 && host === "claude" && name === "Grep") return void 0;
  const pattern = str(a["pattern"]) ?? str(a["query"]) ?? str(a["regex"]) ?? "";
  const icase = a["-i"] === true || a["case_sensitive"] === false || a["caseSensitive"] === false || a["ignore_case"] === true;
  const paths = pathsIn(a);
  const search = { pattern, paths: paths.length > 0 ? paths : [cwd ?? base[0] ?? process.cwd()], icase };
  const around = Math.max(0, ...["-A", "-B", "-C", "context", "context_lines"].map((k) => num(a[k]) ?? 0));
  if (around > 0) search.around = around;
  if (a["multiline"] === true) search.multiline = true;
  const globs = [...strings(a["glob"]), ...strings(a["include"])].filter((g) => g !== "");
  if (globs.length > 0) search.globs = globs;
  const types2 = strings(a["type"]).filter((t) => t !== "");
  if (types2.length > 0) search.types = types2;
  return { base, search };
}
function toolCheck(name, input, base, cwd, host) {
  const n = name.toLowerCase();
  const a = args(input);
  if (READ_TOOLS.has(n)) return { base, reads: pathsIn(a), range: rangeIn(a) };
  if (SEARCH_TOOLS.has(n)) return searchCheck(name, a, host, base, cwd);
  if (n === "read_many_files") {
    return {
      base,
      many: {
        include: [...strings(a["include"]), ...strings(a["paths"])],
        exclude: strings(a["exclude"]),
        defaults: a["useDefaultExcludes"] !== false,
        root: str(a["dir_path"]) ?? cwd ?? base[0] ?? process.cwd()
      }
    };
  }
  if (SHELL_TOOLS.has(n)) return { base, inline: { text: commandIn(a), what: "command" } };
  if (n === "apply_patch") {
    const patch = commandIn(a);
    const lines2 = patch.split("\n");
    const change = { before: lines2.filter((l) => l.startsWith("-")), after: lines2.filter((l) => l.startsWith("+")), whole: false };
    return { base, writes: patchTargets(patch), change };
  }
  if (WRITE_TOOLS.has(n)) {
    const change = changeIn(n, a);
    return change === void 0 ? { base, writes: pathsIn(a) } : { base, writes: pathsIn(a), change };
  }
  if (isMcp(n)) {
    const check = { base, inline: { text: JSON.stringify(a), what: "tool call" } };
    if (/read|get_file|view/.test(n)) check.reads = pathsIn(a);
    return check;
  }
  return void 0;
}
function promptCheck(text, base, attachments = void 0) {
  const files = Array.isArray(attachments) ? attachments.map((x) => str(obj(x)?.["file_path"])).filter((x) => x !== void 0) : [];
  return { base, prompt: text, files: [...mentions(text), ...files] };
}
function mentions(prompt) {
  const out = /* @__PURE__ */ new Set();
  for (const m of prompt.matchAll(/(?:^|[\s(])@(?:"([^"\n]+)"|([^\s"'`()<>]+))/g)) {
    const p = (m[1] ?? m[2] ?? "").replace(/#L?\d+(?:-L?\d+)?$/, "").replace(/[.,;:!?)\]}]+$/, "");
    if (p !== "") out.add(p);
    if (out.size >= 200) break;
  }
  return [...out];
}
function promptOf(p, raw, ...keys) {
  for (const k of keys) {
    const v = str(p[k]);
    if (v !== void 0) return v;
  }
  return raw;
}
function claudeLike(host, p, raw, compat) {
  const event = str(p["hook_event_name"]) ?? "";
  const base = bases(p);
  const e = event.toLowerCase();
  if (e === "userpromptsubmit" || e === "beforesubmitprompt" || e === "" && typeof p["prompt"] === "string") {
    return { host, event, shape: "prompt", check: promptCheck(promptOf(p, raw, "prompt", "user_input"), base, p["attachments"]), compat };
  }
  if (e === "pretooluse" || e === "" && typeof p["tool_name"] === "string") {
    return { host, event, shape: "tool", check: toolCheck(str(p["tool_name"]) ?? "", p["tool_input"], base, str(p["cwd"]), host), compat };
  }
  return { host, event, shape: "other", check: void 0, compat };
}
function cursor(p, raw) {
  const event = str(p["hook_event_name"]) ?? "";
  const base = bases(p);
  const make = (shape, check) => ({ host: "cursor", event, shape, check, compat: false });
  switch (event) {
    case "beforeSubmitPrompt":
      return make("prompt", promptCheck(promptOf(p, raw, "prompt"), base, p["attachments"]));
    case "beforeReadFile":
    case "beforeTabFileRead": {
      const path = str(p["file_path"]) ?? "";
      const content = str(p["content"]);
      return make("read", content !== void 0 ? { base, content: { path, text: content } } : { base, reads: [path] });
    }
    case "beforeShellExecution":
      return make("tool", { base: bases(p, [p["cwd"]]), inline: { text: str(p["command"]) ?? raw, what: "command" } });
    case "beforeMCPExecution":
      return make("tool", toolCheck("mcp:" + (str(p["tool_name"]) ?? ""), p["tool_input"], base));
    case "preToolUse":
      return make("tool", toolCheck(str(p["tool_name"]) ?? "", p["tool_input"], base, str(p["cwd"])));
    default:
      return make("other", void 0);
  }
}
function windsurf(p, raw) {
  const event = str(p["agent_action_name"]) ?? "";
  const info = obj(p["tool_info"]) ?? {};
  const base = bases(info);
  const make = (shape, check) => ({ host: "windsurf", event, shape, check, compat: false });
  switch (event) {
    case "pre_user_prompt":
      return make("prompt", promptCheck(promptOf(info, raw, "user_prompt"), base));
    case "pre_read_code":
      return make("read", { base, reads: strings(info["file_path"]) });
    case "pre_run_command":
      return make("tool", { base, inline: { text: str(info["command_line"]) ?? raw, what: "command" } });
    case "pre_mcp_tool_use":
      return make("tool", toolCheck("mcp:" + (str(info["mcp_tool_name"]) ?? ""), info["mcp_tool_arguments"], base));
    case "pre_write_code": {
      const change = changeIn("edit", info);
      return make("tool", change === void 0 ? { base, writes: strings(info["file_path"]) } : { base, writes: strings(info["file_path"]), change });
    }
    default:
      return make("other", void 0);
  }
}
function gemini(p, raw) {
  const event = str(p["hook_event_name"]) ?? "";
  const base = bases(p);
  if (event === "BeforeAgent") return { host: "gemini", event, shape: "prompt", check: promptCheck(promptOf(p, raw, "prompt"), base), compat: false };
  if (event === "BeforeTool") {
    return { host: "gemini", event, shape: "tool", check: toolCheck(str(p["tool_name"]) ?? "", p["tool_input"], base, str(p["cwd"])), compat: false };
  }
  return { host: "gemini", event, shape: "other", check: void 0, compat: false };
}
function copilot(p, raw) {
  if (typeof p["hook_event_name"] === "string") return { ...claudeLike("copilot", p, raw, false), host: "copilot" };
  const base = bases(p);
  if (typeof p["toolName"] === "string") {
    return { host: "copilot", event: "preToolUse", shape: "tool", check: toolCheck(p["toolName"], p["toolArgs"], base, str(p["cwd"])), compat: false };
  }
  if (typeof p["transformedPrompt"] === "string") {
    return { host: "copilot", event: "userPromptTransformed", shape: "transform", check: { base, transform: p["transformedPrompt"] }, compat: false };
  }
  return { host: "copilot", event: typeof p["prompt"] === "string" ? "userPromptSubmitted" : "", shape: "other", check: void 0, compat: false };
}
var InputError = class extends Error {
};
function parse(tool, raw) {
  let payload;
  try {
    payload = JSON.parse(raw.replace(/^﻿/, ""));
  } catch {
    throw new InputError("the input is not JSON");
  }
  const p = obj(payload);
  if (p === void 0) throw new InputError("the input is not a JSON object");
  switch (tool) {
    case "claude":
      return typeof p["cursor_version"] === "string" ? { ...claudeLike("cursor", p, raw, true), host: "cursor" } : claudeLike("claude", p, raw, false);
    case "codex":
      return claudeLike("codex", p, raw, false);
    case "cursor":
      return cursor(p, raw);
    case "windsurf":
      return windsurf(p, raw);
    case "gemini":
      return gemini(p, raw);
    case "copilot":
      return copilot(p, raw);
  }
}

// packages/cli/src/hook.ts
var MAX_STDIN = 64 * 1024 * 1024;
var json = (x) => JSON.stringify(x);
function answer(p, v) {
  const none = { stdout: "", stderr: "", code: 0 };
  switch (p.host) {
    case "claude":
    case "codex": {
      if (!v.block) return none;
      const out = p.shape === "prompt" ? { decision: "block", reason: v.reason } : { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: v.reason } };
      return p.host === "claude" ? { stdout: json(out), stderr: v.reason, code: 2 } : { stdout: json(out), stderr: "", code: 0 };
    }
    case "cursor": {
      const code = v.block && p.compat ? 2 : 0;
      if (p.shape === "prompt") return { stdout: json(v.block ? { continue: false, user_message: v.reason } : { continue: true }), stderr: "", code };
      if (p.shape === "read") return { stdout: json(v.block ? { permission: "deny", user_message: v.reason } : { permission: "allow" }), stderr: "", code };
      if (p.shape === "tool") {
        return { stdout: json(v.block ? { permission: "deny", user_message: v.reason, agent_message: v.reason } : { permission: "allow" }), stderr: "", code };
      }
      return { stdout: "{}", stderr: "", code: 0 };
    }
    case "windsurf":
      return v.block ? { stdout: "", stderr: v.reason, code: 2 } : none;
    case "gemini":
      return v.block ? { stdout: json({ decision: "deny", reason: v.reason }), stderr: "", code: 0 } : none;
    case "copilot":
      if (v.block) return { stdout: json({ permissionDecision: "deny", permissionDecisionReason: v.reason }), stderr: v.reason, code: 2 };
      if (v.redacted !== void 0) return { stdout: json({ modifiedTransformedPrompt: v.redacted }), stderr: "", code: 0 };
      return none;
  }
}
function failClosed(tool, reason, parsed) {
  if (parsed !== void 0 && parsed.shape !== "other") {
    const a = answer(parsed, { block: true, reason });
    return { stdout: tool === "windsurf" ? "" : a.stdout, stderr: reason, code: 2 };
  }
  const out = {
    claude: { decision: "block", reason },
    codex: { decision: "block", reason },
    gemini: { decision: "deny", reason },
    copilot: { permissionDecision: "deny", permissionDecisionReason: reason },
    cursor: { continue: false, permission: "deny", user_message: reason },
    windsurf: void 0
  };
  return { stdout: out[tool] === void 0 ? "" : json(out[tool]), stderr: reason, code: 2 };
}
async function readStdin() {
  const chunks = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > MAX_STDIN) throw new InputError(`the input is larger than ${MAX_STDIN / 1024 / 1024} MB, too large to check`);
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.trim() === "") throw new InputError("no input was received on stdin");
  return text;
}
function loadConfig() {
  const path = process.env["CONTEXTIA_CONFIG"];
  if (!path) return void 0;
  try {
    return JSON.parse(readFileSync3(path, "utf8"));
  } catch {
    return void 0;
  }
}
function send(a) {
  const exit = () => process.exit(a.code);
  process.stdout.on("error", exit);
  process.stderr.on("error", () => void 0);
  const out = () => {
    if (a.stdout === "") exit();
    else process.stdout.write(a.stdout, exit);
  };
  if (a.stderr === "") out();
  else process.stderr.write(a.stderr + "\n", out);
}
function errorText(e) {
  return e instanceof Error ? e.message : String(e);
}
async function decide(tool, raw, opts = {}) {
  let parsed;
  try {
    parsed = parse(tool, raw);
    if (parsed.check === void 0) return answer(parsed, { block: false });
    if (opts.promptText === false && parsed.check.prompt !== void 0) parsed.check.prompt = "";
    const { evaluate: evaluate2 } = await Promise.resolve().then(() => (init_check(), check_exports));
    return answer(parsed, evaluate2(parsed.check, loadConfig(), { strict: opts.strict }));
  } catch (e) {
    const what = parsed?.shape === "prompt" ? "this prompt" : "this action";
    return failClosed(
      tool,
      `Contextia could not check ${what} (${errorText(e)}), so it was blocked rather than let through unchecked. ` + (opts.repair ?? `If this keeps happening, run 'contextia install ${tool}' again, or 'contextia uninstall ${tool}' to remove the hook.`),
      parsed
    );
  }
}
async function runHook(tool, opts = {}) {
  opts = { ...opts, strict: opts.strict ?? (process.argv.slice(3).includes("--strict") || process.env["CONTEXTIA_STRICT"] === "1") };
  if (!isTool(tool)) {
    process.stderr.write(
      `contextia: hook needs one of ${TOOLS.join(", ")}; got '${tool ?? ""}'. The action was blocked.
`,
      () => process.exit(2)
    );
    return;
  }
  let raw;
  try {
    raw = await readStdin();
  } catch (e) {
    send(
      failClosed(
        tool,
        `Contextia could not read the hook input (${errorText(e)}), so the action was blocked rather than let through unchecked.`
      )
    );
    return;
  }
  send(await decide(tool, raw, opts));
}
export {
  answer,
  decide,
  failClosed,
  runHook
};
