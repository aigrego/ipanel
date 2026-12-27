#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)
dist=${SITE_DIST:-$repo_root/dist}

package_sources=${PACKAGE_SOURCE_BASES:-https://s3.innev.cn/innev-cloud/ipanel,https://ipanel.resource.innev.cn}
rustfs_public=${RUSTFS_PUBLIC_URL:-https://ipanel.resource.innev.cn}
pages_base=${PAGES_BASE_URL:-https://aigrego.github.io/ipanel.github.io}
keep=${KEEP_RELEASES:-5}
include_history=${INCLUDE_HISTORY:-1}
version=${RELEASE_VERSION:-${1:-}}

while [[ $pages_base == */ ]]; do pages_base=${pages_base%/}; done
[[ $pages_base =~ ^https?://[a-zA-Z0-9._:-]+(/[a-zA-Z0-9._/-]*)?$ ]] || { echo "Invalid PAGES_BASE_URL: $pages_base" >&2; exit 1; }
if [[ ! $keep =~ ^[0-9]+$ ]] || (( keep < 1 )); then keep=5; fi

parse_bases() {
  awk -v raw="$1" '
    BEGIN {
      n = split(raw, a, ",")
      for (i = 1; i <= n; i++) {
        u = a[i]
        gsub(/^[ \t\r]+|[ \t\r\/]+$/, "", u)
        if (u == "" || u !~ /^https?:\/\/[a-zA-Z0-9._:-]+(\/[a-zA-Z0-9._\/-]*)?$/) continue
        if (!seen[u]++) print u
      }
    }'
}

declare -a bases=()
while IFS= read -r item; do bases+=("$item"); done < <(parse_bases "$package_sources")
((${#bases[@]} > 0)) || { echo 'No valid PACKAGE_SOURCE_BASES' >&2; exit 1; }

declare -a public_candidates=()
while IFS= read -r item; do public_candidates+=("$item"); done < <(parse_bases "$rustfs_public")
((${#public_candidates[@]} > 0)) || { echo 'No valid RUSTFS_PUBLIC_URL' >&2; exit 1; }

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  else
    shasum -a 256 "$1" | awk '{print $1}'
  fi
}

fetch_rel() {
  local rel=$1
  local out=$2
  local max_time=${3:-300}
  local base
  for base in "${bases[@]}"; do
    if curl -q -fsSL --connect-timeout 10 --max-time "$max_time" --retry 2 -o "$out" "$base/$rel"; then
      return 0
    fi
    echo "Download $rel failed from $base, trying next source..." >&2
  done
  return 1
}

fetch_package() {
  local v=$1
  local dir=$2
  local max_time=${3:-900}
  [[ $v =~ ^v[0-9][a-zA-Z0-9._-]*$ ]] || return 1
  local name=ipanel-$v-linux-amd64
  local archive=$dir/$name.tar.gz
  local checksum=$archive.sha256
  local hash actual
  mkdir -p "$dir" || return 1
  rm -f "$archive" "$checksum"
  fetch_rel "releases/$v/$name.tar.gz.sha256" "$checksum" 60 || return 1
  read -r hash _ < "$checksum" || return 1
  [[ $hash =~ ^[a-fA-F0-9]{64}$ ]] || return 1
  hash=$(tr '[:upper:]' '[:lower:]' <<< "$hash") || return 1
  fetch_rel "releases/$v/$name.tar.gz" "$archive" "$max_time" || return 1
  actual=$(sha256_of "$archive") || return 1
  [[ $actual == "$hash" ]] || { echo "SHA-256 mismatch for $archive" >&2; return 1; }
  return 0
}

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

if [[ -z $version ]]; then
  fetch_rel latest "$tmp/latest" 30 || { echo 'Unable to fetch latest version from package sources' >&2; exit 1; }
  version=$(tr -d '[:space:]' < "$tmp/latest")
fi
[[ $version =~ ^v[0-9][a-zA-Z0-9._-]*$ ]] || { echo "Invalid release version: $version" >&2; exit 1; }

rm -rf -- "$dist"
mkdir -p "$dist/releases/$version" "$dist/geo"
: > "$dist/.nojekyll"
printf '%s\n' "$version" > "$dist/latest"
[[ -f $repo_root/index.html ]] || { echo "Missing index.html in $repo_root" >&2; exit 1; }
cp "$repo_root/index.html" "$dist/index.html"

qs_source="$tmp/quick_start.sh"
fetch_rel quick_start.sh "$qs_source" 60 || { echo 'Unable to fetch quick_start.sh from package sources' >&2; exit 1; }
marker='RUSTFS_PUBLIC_URL="${RUSTFS_PUBLIC_URL:-'
grep -Fq "$marker" "$qs_source" || { echo 'quick_start.sh mirror marker not found' >&2; exit 1; }

mirror_list=$( { printf '%s\n' "$pages_base"; printf '%s\n' "${public_candidates[@]}"; } | awk 'NF && !seen[$0]++' | paste -sd, -)
[[ -n $mirror_list ]] || { echo 'Empty mirror list' >&2; exit 1; }
awk -v repl="RUSTFS_PUBLIC_URL=\"\${RUSTFS_PUBLIC_URL:-$mirror_list}\"" '
  index($0, "RUSTFS_PUBLIC_URL=\"${RUSTFS_PUBLIC_URL:-") == 1 { print repl; next }
  { print }
' "$qs_source" > "$dist/quick_start.sh"
bash -n "$dist/quick_start.sh"
grep -Fq "$pages_base" "$dist/quick_start.sh" || { echo 'Pages mirror not injected into quick_start.sh' >&2; exit 1; }

echo "Downloading current release package $version ..."
fetch_package "$version" "$dist/releases/$version" 900 || { echo "Failed to fetch/verify current package for $version" >&2; exit 1; }

name=ipanel-$version-linux-amd64
tar -xOf "$dist/releases/$version/$name.tar.gz" "$name/GeoIP.mmdb" > "$dist/geo/GeoIP.mmdb" || { echo "GeoIP.mmdb missing in $name.tar.gz" >&2; exit 1; }
[[ -s $dist/geo/GeoIP.mmdb ]] || { echo 'Empty GeoIP.mmdb' >&2; exit 1; }

if [[ $include_history == 1 ]]; then
  {
    printf '%s\n' "$version"
    git -C "$repo_root" tag --list 'v*' --sort=-creatordate 2>/dev/null || true
  } | awk '/^v[0-9][a-zA-Z0-9._-]*$/ && !seen[$0]++' | head -n "$keep" > "$tmp/versions"
  while IFS= read -r hv; do
    [[ -z $hv || $hv == "$version" ]] && continue
    if fetch_package "$hv" "$dist/releases/$hv" 600; then
      echo "Included historical release $hv in site artifact"
    else
      echo "Skipping historical release $hv (package unavailable or checksum mismatch)" >&2
      rm -rf -- "$dist/releases/$hv"
    fi
  done < "$tmp/versions"
fi

echo "Prepared site in $dist for $version (mirrors: $mirror_list)"
