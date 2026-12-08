#!/usr/bin/env bash
# The GitHub Action's step (action.yml): pick the files, scan them, annotate each finding.
# Reads PATHS, VERSION, ALL, EVENT, BASE_SHA and BEFORE from the environment.
set -euo pipefail

list="$(mktemp)"
report="$(mktemp)"
trap 'rm -f "$list" "$report"' EXIT

changed() {
  # $1: the commit to compare HEAD with. A shallow checkout may not have it: fetch it alone.
  git cat-file -e "$1^{commit}" 2>/dev/null || git fetch --quiet --no-tags --depth=1 origin "$1" 2>/dev/null || return 1
  git diff --name-only --diff-filter=ACMR -z "$1" HEAD > "$list"
}

if [ -n "${PATHS:-}" ]; then
  # shellcheck disable=SC2086 # paths are separated by spaces on purpose
  printf '%s\0' $PATHS > "$list"
elif [ "${EVENT:-}" = pull_request ] || [ "${EVENT:-}" = pull_request_target ]; then
  changed "$BASE_SHA" || git ls-files -z > "$list"
elif [ -n "${BEFORE:-}" ] && [ "${BEFORE}" != 0000000000000000000000000000000000000000 ]; then
  changed "$BEFORE" || git ls-files -z > "$list"
else
  git ls-files -z > "$list"
fi

if [ ! -s "$list" ]; then
  echo "contextia: no files to scan"
  echo "findings=0" >> "$GITHUB_OUTPUT"
  exit 0
fi

flags=(--json)
[ "${ALL:-false}" = true ] && flags+=(--all)

set +e
xargs -0 npx --yes "@sbr0nch/contextia@${VERSION}" scan "${flags[@]}" < "$list" > "$report"
status=$?
set -e
# scan exits 1 when it finds something; xargs reports that as 123. Anything else is an error.
if [ "$status" -ne 0 ] && [ "$status" -ne 123 ] && [ "$status" -ne 1 ]; then
  cat "$report"
  echo "::error::contextia scan failed (exit $status)"
  exit "$status"
fi

# One JSON array per xargs batch: annotate every finding (on stdout, where the runner reads
# workflow commands), never with the value itself, and count them into the step's outputs.
node -e '
const fs = require("fs")
const esc = (s) => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A").replace(/:/g, "%3A").replace(/,/g, "%2C")
// xargs may run the scan more than once: the report is one JSON array after another
const text = fs.readFileSync(process.argv[1], "utf8")
const arrays = []
let depth = 0, from = 0, quoted = false, escaped = false
for (let i = 0; i < text.length; i++) {
  const c = text[i]
  if (quoted) { if (escaped) escaped = false; else if (c === "\\") escaped = true; else if (c === "\"") quoted = false; continue }
  if (c === "\"") quoted = true
  else if (c === "[" || c === "{") { if (depth++ === 0) from = i }
  else if ((c === "]" || c === "}") && --depth === 0) arrays.push(JSON.parse(text.slice(from, i + 1)))
}
let n = 0
for (const rows of arrays) {
  for (const f of rows) {
    n++
    const kind = f.severity === "critical" ? "error" : "warning"
    console.log(`::${kind} file=${esc(f.file)},line=${f.line},col=${f.col},title=${esc("contextia: " + f.type)}::${f.rationale}`)
  }
}
fs.appendFileSync(process.env.GITHUB_OUTPUT, `findings=${n}\n`)
if (n > 0) {
  console.log(`contextia: ${n} secret(s) found. Remove them, rotate any that were pushed, and run again.`)
  process.exit(1)
}
console.log("contextia: no secrets found")
' "$report"
