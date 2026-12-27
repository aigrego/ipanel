#!/usr/bin/env bash
set -euo pipefail

fail() { echo "iPanel: $*" >&2; exit 1; }

VERSION_TAG_RE='^v[0-9][a-zA-Z0-9._-]*$'
DEFAULT_META_BASE='https://aigrego.github.io/ipanel'
DEFAULT_RELEASE_BASE='https://github.com/aigrego/ipanel/releases/download'

meta_raw=${IPANEL_META_URL:-$DEFAULT_META_BASE}
release_raw=${IPANEL_RELEASE_BASE:-$DEFAULT_RELEASE_BASE}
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
parse_urls "$release_raw" > "$work/release_urls"
[[ -s $work/meta_urls ]] || fail 'IPANEL_META_URL 中没有有效的 https 下载地址（如需 http 请显式设置 ALLOW_HTTP=1）。'
[[ -s $work/release_urls ]] || fail 'IPANEL_RELEASE_BASE 中没有有效的 https 下载地址（如需 http 请显式设置 ALLOW_HTTP=1）。'

fetch_text_from() {
  local list_file=$1 rel=$2 base
  while IFS= read -r base; do
    if curl -q -fsSL "${curl_args[@]}" --connect-timeout 10 --max-time 30 --retry 1 "$base/$rel"; then
      return 0
    fi
    echo "地址 $base 读取 $rel 失败，尝试下一个地址..." >&2
  done < "$list_file"
  return 1
}

download_file() {
  local rel=$1 dst=$2 base
  while IFS= read -r base; do
    if curl -q -fSL "${curl_args[@]}" --netrc-optional --connect-timeout 10 --max-time 600 \
      --speed-time 20 --speed-limit 1024 --retry 1 -o "$dst" "$base/$rel"; then
      return 0
    fi
    echo "地址 $base 下载 $rel 失败，尝试下一个地址..." >&2
  done < "$work/release_urls"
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
    fetch_text_from "$work/meta_urls" quick_start.sh > "$self_copy" || fail '无法下载安装脚本。'
  fi
  [[ -s $self_copy ]] || fail '安装脚本内容为空。'
  bash -n "$self_copy" || fail '安装脚本语法校验失败。'
  echo '当前不是 root 用户，正在通过 sudo 重新运行安装脚本...'
  if sudo env \
    "IPANEL_META_URL=$meta_raw" \
    "IPANEL_RELEASE_BASE=$release_raw" \
    "ALLOW_HTTP=$allow_http" \
    bash "$self_copy" ${1+"$@"}; then
    rc=0
  else
    rc=$?
  fi
  rm -rf -- "$work"
  trap - EXIT
  exit "$rc"
fi

[[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || fail "仅支持 Linux x86_64，当前系统：$(uname -sm)。"
for cmd in curl tar sha256sum mktemp awk; do command -v "$cmd" >/dev/null || fail "缺少命令：$cmd"; done

version=${1:-${IPANEL_VERSION:-}}
if [[ -z $version ]]; then
  if latest=$(fetch_text_from "$work/meta_urls" latest); then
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
printf '准备安装 iPanel %s (Linux amd64)\n' "$version"
download_file "$version/$file.sha256" "$work/checksum" || fail '无法下载校验文件，请确认版本已发布且网络可用。'
read -r hash _ < "$work/checksum" || fail '校验文件不完整。'
[[ $hash =~ ^[a-fA-F0-9]{64}$ ]] || fail '无效的 SHA-256 校验文件。'
hash=$(tr '[:upper:]' '[:lower:]' <<< "$hash")
verify() { (cd "$work" && printf '%s  %s\n' "$hash" "$file" | sha256sum -c - --status); }

if [[ -f $file ]] && cp -- "$file" "$work/$file" && verify; then
  echo '已复用校验通过的本地安装包。'
else
  echo "正在下载 $file ..."
  download_file "$version/$file" "$work/$file" || fail '下载失败，请检查网络且确认版本安装包已发布。'
fi
verify || fail 'SHA-256 不匹配，已停止安装。'
tar --no-same-owner -xzf "$work/$file" -C "$work" -- "$name/"
[[ -f $work/$name/VERSION ]] || fail '安装包缺少 VERSION 文件。'
[[ $(<"$work/$name/VERSION") == "$version" ]] || fail '包内版本与请求不一致。'
(cd "$work" && bash "$name/install.sh")
