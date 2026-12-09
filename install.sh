#!/bin/sh
# Installs the standalone `contextia` binary (no Node.js needed) on macOS or Linux.
#
#   curl -fsSL https://github.com/sbr0nch/contextia/releases/latest/download/install.sh | sh
#
# It picks the binary for this system from a GitHub release of sbr0nch/contextia, checks it
# against the release's SHA256SUMS, checks that it runs, and puts it in ~/.local/bin. It never
# asks for sudo: choose a directory you can write to instead.
#
#   CONTEXTIA_INSTALL_DIR   where to put `contextia` (default: $HOME/.local/bin)
#   CONTEXTIA_VERSION       a release such as 2.4.0 (default: the latest release)
#   CONTEXTIA_DOWNLOAD_URL  where releases are downloaded from
#                           (default: https://github.com/sbr0nch/contextia/releases)
#
# Windows: download contextia-windows-x64.exe from the release page instead (docs/DEPLOYMENT.md).

set -eu

say() { printf '%s\n' "$*"; }
fail() {
  printf 'contextia install: %s\n' "$*" >&2
  exit 1
}

# --- which binary --------------------------------------------------------------------------
os=$(uname -s)
arch=$(uname -m)
case "$os" in
  Linux) os=linux ;;
  Darwin) os=macos ;;
  *) fail "no binary for $os. On Windows download contextia-windows-x64.exe; elsewhere use npm: npm install -g @sbr0nch/contextia" ;;
esac
case "$arch" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) fail "no binary for $os on $arch. Use npm instead: npm install -g @sbr0nch/contextia" ;;
esac
# A shell running under Rosetta on Apple silicon reports x86_64; the arm64 binary runs natively.
if [ "$os" = macos ] && [ "$arch" = x64 ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || true)" = 1 ]; then
  arch=arm64
fi
asset="contextia-$os-$arch"

base=${CONTEXTIA_DOWNLOAD_URL:-https://github.com/sbr0nch/contextia/releases}
base=${base%/}
version=${CONTEXTIA_VERSION:-}
if [ -n "$version" ]; then
  url="$base/download/v${version#v}"
else
  url="$base/latest/download"
fi
dir=${CONTEXTIA_INSTALL_DIR:-${HOME:?HOME is not set; set CONTEXTIA_INSTALL_DIR}/.local/bin}

# --- download ------------------------------------------------------------------------------
# HTTPS stays HTTPS: curl refuses a redirect to plain HTTP. A plain http:// base is only used
# when CONTEXTIA_DOWNLOAD_URL says so (a local mirror or a test).
if command -v curl >/dev/null 2>&1; then
  case "$base" in
    https://*) fetch() { curl -fsSL --proto '=https' --proto-redir '=https' -o "$2" "$1"; } ;;
    *) fetch() { curl -fsSL -o "$2" "$1"; } ;;
  esac
elif command -v wget >/dev/null 2>&1; then
  fetch() { wget -q -O "$2" "$1"; }
else
  fail "needs curl or wget to download"
fi

if command -v sha256sum >/dev/null 2>&1; then
  sha256() { sha256sum "$1" | cut -d ' ' -f 1; }
elif command -v shasum >/dev/null 2>&1; then
  sha256() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
elif command -v openssl >/dev/null 2>&1; then
  sha256() { openssl dgst -sha256 -r "$1" | cut -d ' ' -f 1; }
else
  fail "needs sha256sum, shasum or openssl to check the download; nothing was installed"
fi

tmp=$(mktemp -d 2>/dev/null || mktemp -d -t contextia)
trap 'rm -rf "$tmp"' EXIT
trap 'exit 1' INT TERM

say "Downloading $asset from $url"
fetch "$url/$asset" "$tmp/$asset" || fail "could not download $url/$asset"
fetch "$url/SHA256SUMS" "$tmp/SHA256SUMS" || fail "could not download $url/SHA256SUMS"

# --- check ---------------------------------------------------------------------------------
# A line of SHA256SUMS is "<hash>  <file>" (or "<hash> *<file>" when written in binary mode).
want=$(awk -v f="$asset" '$2 == f || $2 == "*" f { print $1; exit }' "$tmp/SHA256SUMS")
[ -n "$want" ] || fail "SHA256SUMS has no line for $asset; nothing was installed"
got=$(sha256 "$tmp/$asset")
[ "$got" = "$want" ] || fail "checksum mismatch for $asset (expected $want, got $got); nothing was installed"

chmod 755 "$tmp/$asset"
said=$("$tmp/$asset" --version </dev/null 2>&1) || fail "the downloaded binary does not run here: $said
(the Linux binaries need glibc; on Alpine and other musl systems use npm: npm install -g @sbr0nch/contextia)"

# --- install -------------------------------------------------------------------------------
mkdir -p "$dir" 2>/dev/null || fail "cannot create $dir; set CONTEXTIA_INSTALL_DIR to a directory you can write to"
[ -w "$dir" ] || fail "cannot write to $dir; set CONTEXTIA_INSTALL_DIR to a directory you can write to"
# Copied next to the target and renamed over it, so a running contextia is never half-written.
cp "$tmp/$asset" "$dir/.contextia.$$" || fail "cannot write to $dir"
mv -f "$dir/.contextia.$$" "$dir/contextia" || fail "cannot replace $dir/contextia"

say "Installed $said to $dir/contextia"
case ":${PATH:-}:" in
  *":$dir:"*) say "Run: contextia help" ;;
  *)
    say ""
    say "$dir is not on your PATH. Add it, then open a new terminal:"
    say "  echo 'export PATH=\"$dir:\$PATH\"' >> ~/.profile    # or ~/.zshrc, ~/.bashrc"
    ;;
esac
