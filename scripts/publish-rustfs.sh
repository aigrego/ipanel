#!/usr/bin/env bash
set -euo pipefail

script_dir=$(cd "$(dirname "$0")" && pwd)
repo_root=$(cd "$script_dir/.." && pwd)

version=${1:?Usage: publish-rustfs.sh <version> [dist-dir]}
dist=${2:-${SITE_DIST:-$repo_root/dist}}
[[ $version =~ ^v[0-9][a-zA-Z0-9._-]*$ ]] || { echo "Invalid release version: $version" >&2; exit 1; }

endpoint=${RUSTFS_ENDPOINT:-https://s3.innev.cn/innev-cloud/ipanel}
while [[ $endpoint == */ ]]; do endpoint=${endpoint%/}; done
[[ $endpoint =~ ^https?://[a-zA-Z0-9._:-]+(/[a-zA-Z0-9._/-]*)?$ ]] || { echo 'Invalid RUSTFS_ENDPOINT' >&2; exit 1; }

: "${RUSTFS_ACCESS_KEY:?Missing RUSTFS_ACCESS_KEY}" "${RUSTFS_SECRET_KEY:?Missing RUSTFS_SECRET_KEY}"
probe_bases_raw=${PUBLIC_PROBE_BASES:-https://s3.innev.cn/innev-cloud/ipanel,https://ipanel.resource.innev.cn}

declare -a probe_bases=()
while IFS= read -r item; do probe_bases+=("$item"); done < <(
  awk -v raw="$probe_bases_raw" '
    BEGIN {
      n = split(raw, a, ",")
      for (i = 1; i <= n; i++) {
        u = a[i]
        gsub(/^[ \t\r]+|[ \t\r\/]+$/, "", u)
        if (u == "" || u !~ /^https?:\/\/[a-zA-Z0-9._:-]+(\/[a-zA-Z0-9._\/-]*)?$/) continue
        if (!seen[u]++) print u
      }
    }'
)
((${#probe_bases[@]} > 0)) || { echo 'No valid PUBLIC_PROBE_BASES' >&2; exit 1; }

name=ipanel-$version-linux-amd64
for rel in "releases/$version/$name.tar.gz" "releases/$version/$name.tar.gz.sha256" geo/GeoIP.mmdb quick_start.sh index.html latest; do
  [[ -f $dist/$rel ]] || { echo "Missing file in site dist: $dist/$rel" >&2; exit 1; }
done
[[ $(tr -d '[:space:]' < "$dist/latest") == "$version" ]] || { echo "dist/latest does not match $version" >&2; exit 1; }

tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

credentials="$RUSTFS_ACCESS_KEY:$RUSTFS_SECRET_KEY"
unset RUSTFS_ACCESS_KEY RUSTFS_SECRET_KEY
[[ $credentials != *[[:cntrl:]]* ]] || { echo 'Invalid credentials' >&2; exit 1; }
credentials=${credentials//\\/\\\\}
credentials=${credentials//\"/\\\"}

hash_file() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi
}

public_probe() {
  local key=$1 size=$2 src=$3 type=$4 out status length base
  for base in "${probe_bases[@]}"; do
    out=$(curl -q -sS -I --connect-timeout 10 --max-time 30 --retry 1 \
      -H 'Cache-Control: no-cache' -H 'Range: bytes=0-0' -w '\n%{http_code}' "$base/$key") || continue
    status=$(tail -n 1 <<< "$out" | tr -d '\r')
    [[ $status == 200 || $status == 206 ]] || continue
    length=$(awk 'tolower($1) == "content-range:" { sub(/^.*\//, "", $3); print $3 }' <<< "$out" | tr -d '\r' | tail -n 1)
    if [[ ! $length =~ ^[0-9]+$ ]]; then
      length=''
      if [[ $status == 200 ]]; then
        length=$(awk 'tolower($1) == "content-length:" { print $2 }' <<< "$out" | tr -d '\r' | tail -n 1)
        [[ $length =~ ^[0-9]+$ ]] || length=''
      fi
    fi
    if [[ -n $length && $length != "$size" ]]; then continue; fi
    if (( size <= 1048576 )); then
      curl -q -fsS --connect-timeout 10 --max-time 30 --retry 1 -H 'Cache-Control: no-cache' \
        -o "$tmp/public-body" "$base/$key" || continue
      if [[ $type == text/html* ]]; then
        [[ -s $tmp/public-body ]] || continue
      else
        cmp -s "$src" "$tmp/public-body" || continue
      fi
    elif [[ -z $length ]]; then
      continue
    fi
    printf '%s\n' "$base"
    return 0
  done
  return 1
}

publish() {
  local rel=$1
  local type=$2
  local file=$dist/$rel
  local hash size out status verified
  hash=$(hash_file "$file") || return 1
  size=$(wc -c < "$file" | tr -d ' ')
  if [[ $type == text/* ]]; then type="$type; charset=utf-8"; fi
  status=$(curl -q -fsS --config - --aws-sigv4 'aws:amz:us-east-1:s3' \
    -H "x-amz-content-sha256: ${hash%% *}" -H "Content-Type: $type" \
    -H 'Cache-Control: no-cache' --connect-timeout 10 --max-time 900 --retry 2 \
    -T "$file" -o /dev/null -w '%{http_code}' "$endpoint/$rel" \
    <<< "user = \"$credentials\"")
  [[ $status == 2?? ]] || { echo "S3 PUT $rel: HTTP $status" >&2; exit 1; }
  if ! verified=$(public_probe "$rel" "$size" "$file" "$type"); then
    echo "Public $rel unavailable on all configured probe URLs" >&2
    exit 1
  fi
  echo "Published $rel ($size bytes), verified via $verified"
}

publish "releases/$version/$name.tar.gz" application/gzip
publish "releases/$version/$name.tar.gz.sha256" text/plain
publish geo/GeoIP.mmdb application/octet-stream
publish quick_start.sh text/plain
publish index.html text/html
publish latest text/plain
unset credentials

printf 'Published version %s to S3 endpoint %s\nLatest and installer verified publicly via %s\n' "$version" "$endpoint" "${probe_bases[0]}"
