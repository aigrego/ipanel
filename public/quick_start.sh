#!/usr/bin/env bash
set -euo pipefail

fail() { echo "iPanel: $*" >&2; exit 1; }

VERSION_TAG_RE='^v[0-9][a-zA-Z0-9._-]*$'
DEFAULT_META_BASE='https://aigrego.github.io/ipanel'
DEFAULT_RUSTFS_PUBLIC_URL='http://livebook:19000/innev-cloud/ipanel,https://aigrego.github.io/ipanel,https://ipanel.resource.innev.cn'

meta_raw=${IPANEL_META_URL:-$DEFAULT_META_BASE}
declare -a curl_args=(--proto '=http,https' --proto-redir '=http,https')

parse_urls() {
  awk -v raw="$1" '
    BEGIN {
      n = split(raw, a, ",")
      for (i = 1; i <= n; i++) {
        u = a[i]
        gsub(/^[ \t\r]+|[ \t\r\/]+$/, "", u)
        if (u == "" || u !~ /^https?:\/\/[a-zA-Z0-9._:\/-]+$/) continue
        if (!seen[u]++) print u
      }
    }'
}

work=$(mktemp -d /tmp/ipanel.XXXXXXXXXX)
trap 'rm -rf -- "$work"' EXIT

parse_urls "$meta_raw" > "$work/meta_urls"
[[ -s $work/meta_urls ]] || fail 'IPANEL_META_URL 中没有有效的 http(s) 地址。'

fetch_meta_text() {
  local rel=$1 base
  while IFS= read -r base; do
    if curl -q -fsSL "${curl_args[@]}" --connect-timeout 5 --max-time 15 "$base/$rel"; then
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
  declare -a env_args=("IPANEL_META_URL=$meta_raw")
  [[ -n ${RUSTFS_PUBLIC_URL+x} ]] && env_args+=("RUSTFS_PUBLIC_URL=$RUSTFS_PUBLIC_URL")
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

# Resolve asset download URLs from a Pages releases.json snapshot without jq or the
# GitHub API. Tokenizes JSON strings separately so braces/quotes inside release notes
# cannot confuse key or object matching. Prints "<pkg_url>\t<sha_url>".
resolve_pages_asset_urls() {
  local json_file=$1 ver=$2 pkg_name=$3 sha_name=$4
  [[ -s $json_file ]] || return 1
  awk -v want_ver="$ver" -v want_pkg="$pkg_name" -v want_sha="$sha_name" '
  function is_ws(c) { return c == " " || c == "\t" || c == "\r" || c == "\n" }
  function is_punct(c) { return c == "{" || c == "}" || c == "[" || c == "]" || c == ":" || c == "," }
  function next_tok(   c, out) {
    while (pos <= n && is_ws(substr(buf, pos, 1))) pos++
    if (pos > n) return ""
    c = substr(buf, pos, 1)
    if (c == "\"") {
      pos++
      out = "\""
      while (pos <= n) {
        c = substr(buf, pos, 1)
        if (c == "\\") {
          out = out "\\" substr(buf, pos + 1, 1)
          pos += 2
          continue
        }
        if (c == "\"") { pos++; return out "\"" }
        out = out c
        pos++
      }
      return out "\""
    }
    if (is_punct(c)) { pos++; return c }
    out = ""
    while (pos <= n && !is_ws(substr(buf, pos, 1)) && !is_punct(substr(buf, pos, 1))) {
      out = out substr(buf, pos, 1)
      pos++
    }
    return out
  }
  function peek_tok(   save, t) {
    save = pos
    t = next_tok()
    pos = save
    return t
  }
  function skip_value(   t, d) {
    t = next_tok()
    if (t != "{" && t != "[") return
    d = 1
    while (d > 0 && (t = next_tok()) != "") {
      if (t == "{" || t == "[") d++
      else if (t == "}" || t == "]") d--
    }
  }
  function read_str(   t) {
    t = peek_tok()
    if (substr(t, 1, 1) != "\"") { skip_value(); return "" }
    next_tok()
    return substr(t, 2, length(t) - 2)
  }
  { buf = buf $0 "\n" }
  END {
    n = length(buf)
    pos = 1
    while ((t = next_tok()) != "") {
      if (t != "\"releases\"") continue
      if (next_tok() != ":") continue
      if (next_tok() != "[") continue
      while ((t = next_tok()) != "" && t != "]") {
        if (t != "{") continue
        tag = ""; pu = ""; su = ""
        while ((k = next_tok()) != "" && k != "}") {
          if (k == ",") continue
          if (next_tok() != ":") continue
          if (k == "\"tagName\"") {
            tag = read_str()
          } else if (k == "\"assets\"" && peek_tok() == "[") {
            next_tok()
            while ((e = next_tok()) != "" && e != "]") {
              if (e != "{") continue
              aname = ""; aurl = ""
              while ((ak = next_tok()) != "" && ak != "}") {
                if (ak == ",") continue
                if (next_tok() != ":") continue
                if (ak == "\"name\"") aname = read_str()
                else if (ak == "\"url\"") aurl = read_str()
                else skip_value()
              }
              if (aname == want_pkg) pu = aurl
              else if (aname == want_sha) su = aurl
            }
          } else {
            skip_value()
          }
        }
        if (tag == want_ver) {
          if (pu != "" && su != "") { printf "%s\t%s\n", pu, su; exit 0 }
          exit 1
        }
      }
      exit 1
    }
    exit 1
  }' "$json_file"
}

# Build candidate download sources. Each line is either:
#   base|<base_url>   root base (RUSTFS_PUBLIC_URL): <base>/releases/<version>/<file>
#                     or <base>/releases.json asset URLs
#   dir|<dir_prefix>  explicit IPANEL_RELEASE_BASE prefix: <prefix>/<version>/<file>
if [[ -n ${IPANEL_RELEASE_BASE+x} && -n $IPANEL_RELEASE_BASE ]]; then
  parse_urls "$IPANEL_RELEASE_BASE" | sed 's/^/dir|/' > "$work/sources"
else
  parse_urls "${RUSTFS_PUBLIC_URL:-$DEFAULT_RUSTFS_PUBLIC_URL}" | sed 's/^/base|/' > "$work/sources"
fi
[[ -s $work/sources ]] || fail '没有有效的下载源地址。'

fetch_latest_text() {
  if latest=$(fetch_meta_text latest); then
    printf '%s' "$latest"
    return 0
  fi
  local kind loc
  while IFS='|' read -r kind loc; do
    [[ $kind == base ]] || continue
    if latest=$(curl -q -fsSL "${curl_args[@]}" --connect-timeout 5 --max-time 15 "${loc%/}/latest"); then
      printf '%s' "$latest"
      return 0
    fi
  done < "$work/sources"
  return 1
}

version=${1:-${IPANEL_VERSION:-}}
if [[ -z $version ]]; then
  if latest=$(fetch_latest_text); then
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

fetch_small_file() {
  local url=$1 dst=$2
  curl -q -fsSL "${curl_args[@]}" --netrc-optional --connect-timeout 5 --max-time 20 -o "$dst" "$url"
}

fetch_pkg_file() {
  local url=$1 dst=$2
  curl -q -fSL "${curl_args[@]}" --netrc-optional --connect-timeout 10 --max-time 600 \
    --speed-time 20 --speed-limit 1024 --retry 1 -o "$dst" "$url"
}

hash_ok() {
  local expected
  read -r expected _ < "$work/checksum" || return 1
  [[ $expected =~ ^[a-fA-F0-9]{64}$ ]] || return 1
  expected=$(tr '[:upper:]' '[:lower:]' <<< "$expected")
  (cd "$work" && printf '%s  %s\n' "$expected" "$file" | sha256sum -c - --status)
}

try_urls() {
  local sha_url=$1 pkg_url=$2
  rm -f -- "$work/$file" "$work/checksum"
  fetch_small_file "$sha_url" "$work/checksum" || return 1
  fetch_pkg_file "$pkg_url" "$work/$file" || return 1
  hash_ok
}

printf '准备安装 iPanel %s (Linux amd64)\n' "$version"
downloaded=no
idx=0
while IFS='|' read -r kind loc; do
  idx=$((idx + 1))
  [[ -n $kind && -n $loc ]] || continue
  base=${loc%/}
  echo "尝试下载源: $base"
  ok=no
  if [[ $kind == dir ]]; then
    if try_urls "$base/$version/$file.sha256" "$base/$version/$file"; then ok=yes; fi
  else
    if try_urls "$base/releases/$version/$file.sha256" "$base/releases/$version/$file"; then
      ok=yes
    elif fetch_small_file "$base/releases.json" "$work/index-$idx.json"; then
      urls=$(resolve_pages_asset_urls "$work/index-$idx.json" "$version" "$file" "$file.sha256") || urls=''
      pkg_url=${urls%%$'\t'*}
      sha_url=${urls#*$'\t'}
      if [[ -n $pkg_url && -n $sha_url && $pkg_url != "$urls" ]] \
        && [[ -n $(parse_urls "$pkg_url") && -n $(parse_urls "$sha_url") ]] \
        && try_urls "$sha_url" "$pkg_url"; then
        ok=yes
      fi
    fi
  fi
  if [[ $ok == yes ]]; then
    downloaded=yes
    break
  fi
  echo '  当前源下载失败或 SHA-256 校验未通过，尝试下一个下载源...' >&2
done < "$work/sources"
[[ $downloaded == yes ]] || fail '安装包下载失败：所有下载源均不可用或 SHA-256 校验未通过。'

echo '安装包下载完成且 SHA-256 校验通过。'
tar --no-same-owner -xzf "$work/$file" -C "$work" -- "$name/"
[[ -f $work/$name/VERSION ]] || fail '安装包缺少 VERSION 文件。'
[[ $(<"$work/$name/VERSION") == "$version" ]] || fail '包内版本与请求不一致。'
(cd "$work" && bash "$name/install.sh")
