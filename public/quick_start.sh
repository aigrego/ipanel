#!/usr/bin/env bash
set -euo pipefail

fail() { echo "iPanel: $*" >&2; exit 1; }

VERSION_TAG_RE='^v[0-9][a-zA-Z0-9._-]*$'
DEFAULT_META_BASE='https://aigrego.github.io/ipanel'

meta_raw=${IPANEL_META_URL:-$DEFAULT_META_BASE}
allow_http=${ALLOW_HTTP:-0}
[[ $allow_http == 1 ]] || allow_http=0

declare -a curl_args=(--proto '=https' --proto-redir '=https')
if (( allow_http == 1 )); then
  curl_args=(--proto '=http,https' --proto-redir '=http,https')
fi

parse_urls() {
  awk -v raw="$1" -v allow_http="$allow_http" '
    BEGIN {
      n = split(raw, a, ",")
      for (i = 1; i <= n; i++) {
        u = a[i]
        gsub(/^[ \t\r]+|[ \t\r\/]+$/, "", u)
        if (u == "" || u !~ /^https?:\/\/[a-zA-Z0-9._:\/-]+$/) continue
        if (allow_http != 1 && u ~ /^http:\/\//) continue
        if (!seen[u]++) print u
      }
    }'
}

work=$(mktemp -d /tmp/ipanel.XXXXXXXXXX)
trap 'rm -rf -- "$work"' EXIT

parse_urls "$meta_raw" > "$work/meta_urls"
[[ -s $work/meta_urls ]] || fail 'IPANEL_META_URL 中没有有效的 https 地址（如需 http 请显式设置 ALLOW_HTTP=1）。'

fetch_meta_text() {
  local rel=$1 base
  while IFS= read -r base; do
    if curl -q -fsSL "${curl_args[@]}" --connect-timeout 10 --max-time 30 --retry 1 "$base/$rel"; then
      return 0
    fi
    echo "地址 $base 读取 $rel 失败，尝试下一个地址..." >&2
  done < "$work/meta_urls"
  return 1
}

if [[ $EUID != 0 ]]; then
  [[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || fail "仅支持 Linux x86_64，当前系统：$(uname -sm)。"
  command -v sudo >/dev/null || fail '需要 root 权限，请切换到 root 用户后重试。'
  self_src=${BASH_SOURCE[0]:-}
  self_copy=$work/quick_start.sh
  if [[ -n $self_src && -f $self_src && $self_src != /dev/fd/* ]]; then
    cp -- "$self_src" "$self_copy" || fail '无法复制本地安装脚本。'
  else
    fetch_meta_text quick_start.sh > "$self_copy" || fail '无法下载安装脚本。'
  fi
  [[ -s $self_copy ]] || fail '安装脚本内容为空。'
  bash -n "$self_copy" || fail '安装脚本语法校验失败。'
  echo '当前不是 root 用户，正在通过 sudo 重新运行安装脚本...'
  declare -a env_args=("IPANEL_META_URL=$meta_raw" "ALLOW_HTTP=$allow_http")
  [[ -n ${IPANEL_RELEASE_BASE+x} ]] && env_args+=("IPANEL_RELEASE_BASE=$IPANEL_RELEASE_BASE")
  if sudo env "${env_args[@]}" bash "$self_copy" ${1+"$@"}; then
    rc=0
  else
    rc=$?
  fi
  rm -rf -- "$work"
  trap - EXIT
  exit "$rc"
fi

[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || fail "仅支持 Linux x86_64，当前系统：$(uname -sm)。"
for cmd in curl tar sha256sum mktemp awk sed; do command -v "$cmd" >/dev/null || fail "缺少命令：$cmd"; done

# Resolve GitHub Release asset download URL via GitHub API so we never depend on
# github.com web URLs being reachable.
resolve_asset_api_url() {
  local json_file=$1 asset_name=$2
  [[ -s $json_file ]] || return 1
  awk -v want="$asset_name" '
  { buf = buf $0 "\n" }
  END {
    gsub(/[ \t\r\n]+/, " ", buf)
    n = split(buf, objs, /\}, *\{/)
    for (i = 1; i <= n; i++) {
      o = objs[i]
      u = ""
      if (match(o, /"url"[ \t]*:[ \t]*"https?:\/\/[^"]*\/releases\/assets\/[0-9]+"/)) {
        u = substr(o, RSTART, RLENGTH)
        sub(/^"url"[ \t]*:[ \t]*"/, "", u)
        sub(/"$/, "", u)
      }
      if (u != "" && match(o, /"name"[ \t]*:[ \t]*"[^"]*"/)) {
        nm = substr(o, RSTART, RLENGTH)
        sub(/^"name"[ \t]*:[ \t]*"/, "", nm)
        sub(/"$/, "", nm)
        if (nm == want) { print u; exit 0 }
      }
    }
    exit 1
  }' "$json_file"
}

# Build candidate download sources. Each line is either:
#   api|<api_base_url>   (GitHub API asset download, e.g. https://api.github.com)
#   dir|<base_prefix>    (plain URL layout <base_prefix>/<version>/<file>)
if [[ -n ${IPANEL_RELEASE_BASE+x} && -n $IPANEL_RELEASE_BASE ]]; then
  printf '%s\n' "$IPANEL_RELEASE_BASE" | tr ',' '\n' | while IFS= read -r entry; do
    entry=$(echo "$entry" | awk '{$1=$1; print}')
    [[ -n $entry ]] || continue
    if [[ $entry == gh-api:* ]]; then
      api_base=${entry#gh-api:}
      if [[ -n $(parse_urls "$api_base") ]]; then
        printf 'api|%s\n' "${api_base%/}"
      fi
    elif [[ -n $(parse_urls "$entry") ]]; then
      printf 'dir|%s\n' "${entry%/}"
    fi
  done > "$work/sources"
else
  cat > "$work/sources" <<'EOF'
api|https://api.github.com
dir|https://ipanel.resource.innev.cn/releases
dir|https://s3.innev.cn/innev-cloud/ipanel/releases
dir|https://github.com/aigrego/ipanel/releases/download
EOF
  if (( allow_http == 1 )); then
    [[ -n ${IPANEL_EXTRA_DIR_SOURCE:-} ]] && printf 'dir|%s\n' "${IPANEL_EXTRA_DIR_SOURCE%/}" >> "$work/sources"
  fi
fi
[[ -s $work/sources ]] || fail '没有有效的下载源地址。'

version=${1:-${IPANEL_VERSION:-}}
if [[ -z $version ]]; then
  if latest=$(fetch_meta_text latest); then
    version=$(tr -d '[:space:]' <<< "$latest")
  fi
  [[ $version =~ $VERSION_TAG_RE ]] || version=''
  if [[ -t 0 ]]; then
    read -rp "安装版本（含 v）${version:+ [最新发布：$version]}: " choice || true
    version=${choice:-$version}
  fi
fi
[[ $version =~ $VERSION_TAG_RE ]] || fail '版本无效，请传入 v 开头的已发布版本号（例如：bash quick_start.sh v2.6.2-rc.40）。'

name=ipanel-$version-linux-amd64
file=$name.tar.gz
gh_repo=${IPANEL_GITHUB_REPO:-aigrego/ipanel}

fetch_api_asset() {
  local url=$1 dst=$2
  curl -q -fSL "${curl_args[@]}" --netrc-optional -H 'Accept: application/octet-stream' \
    --connect-timeout 10 --max-time 600 --speed-time 20 --speed-limit 1024 --retry 1 \
    -o "$dst" "$url"
}

fetch_dir_file() {
  local base=$1 rel=$2 dst=$3
  curl -q -fSL "${curl_args[@]}" --netrc-optional --connect-timeout 10 --max-time 600 \
    --speed-time 20 --speed-limit 1024 --retry 1 -o "$dst" "$base/$rel"
}

hash_ok() {
  local expected
  read -r expected _ < "$work/checksum" || return 1
  [[ $expected =~ ^[a-fA-F0-9]{64}$ ]] || return 1
  expected=$(tr '[:upper:]' '[:lower:]' <<< "$expected")
  (cd "$work" && printf '%s  %s\n' "$expected" "$file" | sha256sum -c - --status)
}

printf '准备安装 iPanel %s (Linux amd64)\n' "$version"
downloaded=no
idx=0
while IFS='|' read -r kind loc; do
  idx=$((idx + 1))
  [[ -n $kind && -n $loc ]] || continue
  rm -f -- "$work/$file" "$work/checksum" "$work/release-$idx.json"
  if [[ $kind == api ]]; then
    api_base=${loc%/}
    echo "尝试下载源（GitHub API）: $api_base"
    curl -q -fsSL "${curl_args[@]}" --connect-timeout 10 --max-time 30 --retry 1 \
      -H 'Accept: application/vnd.github+json' \
      "$api_base/repos/$gh_repo/releases/tags/$version" -o "$work/release-$idx.json" || { echo '  获取版本信息失败，尝试下一个下载源...' >&2; continue; }
    sha_url=$(resolve_asset_api_url "$work/release-$idx.json" "$file.sha256") || { echo '  未找到校验文件，尝试下一个下载源...' >&2; continue; }
    pkg_url=$(resolve_asset_api_url "$work/release-$idx.json" "$file") || { echo '  未找到安装包，尝试下一个下载源...' >&2; continue; }
    fetch_api_asset "$sha_url" "$work/checksum" || { echo '  下载校验文件失败，尝试下一个下载源...' >&2; continue; }
    fetch_api_asset "$pkg_url" "$work/$file" || { echo '  下载安装包失败，尝试下一个下载源...' >&2; continue; }
  else
    base=${loc%/}
    echo "尝试下载源（镜像）: $base"
    fetch_dir_file "$base" "$version/$file.sha256" "$work/checksum" || { echo '  下载校验文件失败，尝试下一个下载源...' >&2; continue; }
    fetch_dir_file "$base" "$version/$file" "$work/$file" || { echo '  下载安装包失败，尝试下一个下载源...' >&2; continue; }
  fi
  if hash_ok; then
    downloaded=yes
    break
  fi
  echo '  SHA-256 校验未通过，尝试下一个下载源...' >&2
done < "$work/sources"
[[ $downloaded == yes ]] || fail '安装包下载失败：所有下载源均不可用或 SHA-256 校验未通过。'

echo '安装包下载完成且 SHA-256 校验通过。'
tar --no-same-owner -xzf "$work/$file" -C "$work" -- "$name/"
[[ -f $work/$name/VERSION ]] || fail '安装包缺少 VERSION 文件。'
[[ $(<"$work/$name/VERSION") == "$version" ]] || fail '包内版本与请求不一致。'
(cd "$work" && bash "$name/install.sh")
