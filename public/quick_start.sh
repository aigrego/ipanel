#!/usr/bin/env bash
set -euo pipefail

fail() { echo "iPanel: $*" >&2; exit 1; }

VERSION_TAG_RE='^v[0-9][a-zA-Z0-9._-]{0,63}$'
DEFAULT_META_BASE='https://aigrego.github.io/ipanel'
# Default package sources: exact trusted intranet RustFS origin first (plain
# HTTP allowed only for http://livebook:19000, see is_trusted_livebook_origin),
# public Pages metadata (releases.json -> GitHub Release assets, HTTPS) as
# fallback. The old public download domain is retired and intentionally absent.
DEFAULT_RUSTFS_PUBLIC_URL='http://livebook:19000/innev-cloud/ipanel,https://aigrego.github.io/ipanel'

# Embedded release signing public key(s) (concatenate multiple PEM blocks during rotation).
# Replace the placeholder block via scripts/embed-release-pubkey.mjs before release.
# If no valid public key is embedded, installation fails closed in default enforce mode.
EMBEDDED_RELEASE_PUBKEY_PEM=$(cat <<'IPANEL_RELEASE_PUBKEY_EOF'
-----BEGIN PUBLIC KEY-----
MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEAoxbPHxpKB+tNrRjOujzj
TLqklGV8KaLFKnrC4aXYphU7r4WrES5mxIKX0jwq7jFjkO4IpJ6WkhBa8UmhHLC7
X0jGCZkot33FvplwqRT3YZlrVVAIXkxDAwFA6ALJroiFal/toZhQ0eTY40KRx6B2
slHf7ZH648cX9bP+Pv57YhelAmW8DBGAXyibHms5VHIbikRzO995kHbajzTHJCPe
vqF9S3hVQJVyZlojCQk0J9yiYFlXubHWHyL7vkWbsQkKrnGFnwIIENElirHvOItJ
TTWwPXHqvPJpBPU6CH9G1g+fX2edutn+uM5BXOmnG1GU3d5jlDEu6BDxkPkTH8TO
y5XW6HHLrjwUyPD+vHDHdxJZCVMuvHE11ttivxv/IET6k41jUMT4OWb/Fc/5OxZk
C1m5vB1rdceqB80KJ0VnX1L9P4qNRZ7wzqdWt5DcahInBIXws0onBM+b4ZSgtW3V
uDOGbIpCJvDayCw/9h82dYrE/fZTIPyDJ9eDfiiWyUIHAgMBAAE=
-----END PUBLIC KEY-----
IPANEL_RELEASE_PUBKEY_EOF
)

declare -a curl_args=(--proto '=https' --proto-redir '=https')
declare -a CURL_EXTRA_ARGS=()
work=''
used_warn_mode='no'

configure_curl_protocols() {
  if [[ ${IPANEL_ALLOW_INSECURE_HTTP:-0} == 1 ]]; then
    curl_args=(--proto '=http,https' --proto-redir '=http,https')
    echo '警告（WARN）：IPANEL_ALLOW_INSECURE_HTTP=1 已允许明文 HTTP 下载，存在网络篡改风险；生产环境请立即关闭！' >&2
  else
    curl_args=(--proto '=https' --proto-redir '=https')
  fi
}

# Exact trusted intranet origin: the internal RustFS host replaces the retired
# public download domain and is reachable over plain HTTP on the LAN. Matches
# only "http://livebook:19000" itself or paths below it (hostname compared
# case-insensitively); userinfo/query/fragment/control characters and lookalike
# hosts or ports are rejected by the character whitelist and exact prefix match.
is_trusted_livebook_origin() {
  local u=$1 lc
  [[ -n $u && $u != *[!a-zA-Z0-9._:/-]* && $u != *..* ]] || return 1
  lc=$(printf '%s' "$u" | tr 'A-Z' 'a-z')
  [[ $lc == http://livebook:19000 || $lc == http://livebook:19000/* ]]
}

# Sets the proto_args array for one target URL. Every curl call site must use
# this instead of the global curl_args default:
# - exact trusted livebook origin: the initial request may be plain HTTP, but
#   any redirect is still limited to https (no HTTP->HTTP redirect, no redirect
#   to other HTTP hosts);
# - all other targets: HTTPS-only, no downgrade;
# - IPANEL_ALLOW_INSECURE_HTTP=1: legacy behaviour, HTTP allowed everywhere
#   with the WARN printed by configure_curl_protocols.
proto_args_for_url() {
  local url=$1
  if [[ ${IPANEL_ALLOW_INSECURE_HTTP:-0} == 1 ]]; then
    proto_args=(--proto '=http,https' --proto-redir '=http,https')
  elif is_trusted_livebook_origin "$url"; then
    proto_args=(--proto '=http,https' --proto-redir '=https')
  else
    proto_args=(--proto '=https' --proto-redir '=https')
  fi
}

parse_urls() {
  local raw=$1 item u hostport pathpart port seen='' IFS=','
  for item in $raw; do
    item="${item#"${item%%[![:space:]]*}"}"
    item="${item%"${item##*[![:space:]]}"}"
    while [[ $item == */ ]]; do item=${item%/}; done
    [[ -n $item ]] || continue
    [[ $item != *[!a-zA-Z0-9._:/-]* ]] || continue
    if [[ $item == https://* ]]; then
      :
    elif is_trusted_livebook_origin "$item"; then
      :
    elif [[ $item == http://* && ${IPANEL_ALLOW_INSECURE_HTTP:-0} == 1 ]]; then
      :
    else
      continue
    fi
    u=${item#*://}
    [[ $u != *..* ]] || continue
    if [[ $u == */* ]]; then pathpart=/${u#*/}; else pathpart=''; fi
    hostport=${u%%/*}
    [[ -n $hostport ]] || continue
    if [[ $hostport =~ ^([a-zA-Z0-9._-]+)(:([0-9]{1,5}))?$ ]]; then
      if [[ -n ${BASH_REMATCH[3]:-} ]]; then
        port=$((10#${BASH_REMATCH[3]}))
        [[ $port -ge 1 && $port -le 65535 ]] || continue
      fi
    else
      continue
    fi
    case $'\n'"$seen"$'\n' in
      *$'\n'"$item"$'\n'*) continue ;;
    esac
    printf '%s\n' "$item"
    seen="${seen:+$seen$'\n'}$item"
  done
}

# Verify three file URLs share exact scheme, host (case-insensitive) and directory path.
same_origin_dir() {
  local pkg_url=$1 manifest_url=$2 sig_url=$3
  [[ $(parse_urls "$pkg_url") == "$pkg_url" && -n $pkg_url ]] || return 1
  [[ $(parse_urls "$manifest_url") == "$manifest_url" && -n $manifest_url ]] || return 1
  [[ $(parse_urls "$sig_url") == "$sig_url" && -n $sig_url ]] || return 1
  awk -v a="$pkg_url" -v b="$manifest_url" -v c="$sig_url" '
  function origin_of(u,   i, rest, p, authority) {
    i = index(u, "://")
    rest = substr(u, i + 3)
    p = index(rest, "/")
    authority = (p == 0) ? rest : substr(rest, 1, p - 1)
    return tolower(substr(u, 1, i - 1)) "://" tolower(authority)
  }
  function dir_of(u,   i, rest, p, full, j) {
    i = index(u, "://")
    rest = substr(u, i + 3)
    p = index(rest, "/")
    if (p == 0) return "/"
    full = substr(rest, p)
    for (j = length(full); j >= 1; j--) if (substr(full, j, 1) == "/") break
    return substr(full, 1, j)
  }
  BEGIN {
    oa = origin_of(a); ob = origin_of(b); oc = origin_of(c)
    da = dir_of(a); db = dir_of(b); dc = dir_of(c)
    if (oa == ob && oa == oc && da == db && da == dc) exit 0
    exit 1
  }'
}

write_embedded_pubkeys() {
  local out_dir=$1
  mkdir -p "$out_dir" || return 1
  printf '%s\n' "$EMBEDDED_RELEASE_PUBKEY_PEM" | awk -v dir="$out_dir" '
    /-----BEGIN [A-Z0-9 ]*PUBLIC KEY-----/ {
      n++
      file = dir "/pub-" n ".pem"
    }
    n > 0 { print $0 > file }
    END { if (n == 0) exit 1 }
  ' || return 1
  local count=0 pub
  for pub in "$out_dir"/pub-*.pem; do
    [[ -f $pub ]] || continue
    openssl pkey -pubin -in "$pub" -noout >/dev/null 2>&1 || return 1
    count=$((count + 1))
  done
  [[ $count -gt 0 ]]
}

verify_manifest_signature() {
  local manifest_file=$1 sig_file=$2 pub_dir=$3 pub
  for pub in "$pub_dir"/pub-*.pem; do
    [[ -f $pub ]] || continue
    if openssl dgst -sha256 -verify "$pub" -signature "$sig_file" "$manifest_file" >/dev/null 2>&1; then
      return 0
    fi
  done
  return 1
}

# Extract top-level string/integer field from deterministic 2-space-indented manifest.
manifest_top_field() {
  local manifest_file=$1 field=$2
  case $field in format|kid|version|sequence) ;; *) return 1 ;; esac
  awk -v key="$field" '
    BEGIN { prefix = "  \"" key "\": "; count = 0 }
    index($0, prefix) == 1 {
      count++
      val = substr($0, length(prefix) + 1)
      sub(/,?\r?$/, "", val)
      if (key == "sequence") {
        if (val !~ /^[0-9]+$/) bad = 1
      } else {
        if (substr(val, 1, 1) != "\"" || substr(val, length(val), 1) != "\"") { bad = 1 }
        else {
          val = substr(val, 2, length(val) - 2)
          if (val ~ /["\\]/) bad = 1
        }
      }
      last = val
    }
    END { if (count == 1 && !bad && last != "") { print last; exit 0 } exit 1 }
  ' "$manifest_file"
}

# Extract sha256 or size for exact package filename from manifest files map.
manifest_pkg_field() {
  local manifest_file=$1 fname=$2 field=$3
  [[ -n $fname && $fname != *[!a-zA-Z0-9._-]* && $fname != *..* ]] || return 1
  [[ $field == sha256 || $field == size ]] || return 1
  awk -v fname="$fname" -v field="$field" '
    BEGIN {
      fprefix = "      \"" field "\": "
      keyLine = "    \"" fname "\": {"
      inblock = 0; blocks = 0; count = 0; bad = 0
    }
    {
      sub(/\r$/, "")
      if ($0 == keyLine) {
        if (inblock) bad = 1
        inblock = 1; blocks++
        next
      }
      if (inblock && substr($0, 1, 5) == "    }") { inblock = 0; next }
      if (inblock && index($0, fprefix) == 1) {
        count++
        val = substr($0, length(fprefix) + 1)
        sub(/,?$/, "", val)
        if (field == "sha256") {
          if (substr(val, 1, 1) != "\"" || substr(val, length(val), 1) != "\"") { bad = 1 }
          else {
            val = substr(val, 2, length(val) - 2)
            if (length(val) != 64 || val ~ /[^0-9a-f]/) bad = 1
          }
        } else {
          if (val !~ /^[0-9]+$/ || (val + 0) <= 0 || (val + 0) > 4294967296) bad = 1
        }
        last = val
      }
    }
    END { if (blocks == 1 && count == 1 && !inblock && !bad) { print last; exit 0 } exit 1 }
  ' "$manifest_file"
}

# Resolve exact asset URLs from Pages releases.json without jq.
# Prints "<pkg_url>\t<manifest_url>\t<sig_url>".
resolve_pages_asset_urls() {
  local json_file=$1 ver=$2 pkg_name=$3 manifest_name=$4 sig_name=$5
  [[ -s $json_file ]] || return 1
  awk -v want_ver="$ver" -v want_pkg="$pkg_name" -v want_manifest="$manifest_name" -v want_sig="$sig_name" '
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
        tag = ""; pu = ""; mu = ""; su = ""; bad_dup = 0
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
              if (aname == want_pkg) { if (pu != "") bad_dup = 1; pu = aurl }
              else if (aname == want_manifest) { if (mu != "") bad_dup = 1; mu = aurl }
              else if (aname == want_sig) { if (su != "") bad_dup = 1; su = aurl }
            }
          } else {
            skip_value()
          }
        }
        if (tag == want_ver) {
          if (!bad_dup && pu != "" && mu != "" && su != "") { printf "%s\t%s\t%s\n", pu, mu, su; exit 0 }
          exit 1
        }
      }
      exit 1
    }
    exit 1
  }' "$json_file"
}

fetch_small_file() {
  local url=$1 dst=$2 max_bytes=$3
  local -a proto_args
  proto_args_for_url "$url"
  curl -q -fSLsS "${proto_args[@]}" "${CURL_EXTRA_ARGS[@]}" --connect-timeout 5 --max-time 30 \
    --max-filesize "$max_bytes" -o "$dst" "$url" || return 1
  local sz
  sz=$(wc -c < "$dst" | tr -d ' ') || return 1
  [[ $sz =~ ^[0-9]+$ && $sz -gt 0 && $sz -le $max_bytes ]]
}

fetch_pkg_file() {
  local url=$1 dst=$2 max_bytes=$3 expected_exact=${4:-0}
  local -a proto_args
  proto_args_for_url "$url"
  curl -q -fSL "${proto_args[@]}" "${CURL_EXTRA_ARGS[@]}" --connect-timeout 10 --max-time 900 \
    --max-filesize "$max_bytes" --speed-time 20 --speed-limit 1024 --retry 1 \
    -o "$dst" "$url" || return 1
  local actual_size
  actual_size=$(wc -c < "$dst" | tr -d ' ') || return 1
  [[ $actual_size =~ ^[0-9]+$ && $actual_size -gt 0 && $actual_size -le $max_bytes ]] || return 1
  if [[ $expected_exact != 0 ]]; then
    [[ $actual_size == "$expected_exact" ]] || return 1
  fi
}

file_sha256() {
  sha256sum "$1" 2>/dev/null | awk '{print $1}' || shasum -a 256 "$1" | awk '{print $1}'
}

# Explicit emergency fallback only (IPANEL_INSTALL_SIGNATURE_MODE=warn, root env).
try_warn_checksum_urls() {
  local pkg_url=$1 attempt=$2 sha_url expected actual
  sha_url="${pkg_url}.sha256"
  [[ -n $(parse_urls "$sha_url") ]] || return 1
  echo '警告（SECURITY WARN）：正在使用 IPANEL_INSTALL_SIGNATURE_MODE=warn 未验签应急回退，仅校验同源 SHA-256！' >&2
  fetch_small_file "$sha_url" "$attempt/checksum" 65536 || return 1
  expected=$(awk 'NR==1 {print tolower($1)}' "$attempt/checksum")
  [[ $expected =~ ^[0-9a-f]{64}$ ]] || return 1
  fetch_pkg_file "$pkg_url" "$attempt/$file.part" 4294967296 || return 1
  actual=$(file_sha256 "$attempt/$file.part")
  [[ $actual == "$expected" ]] || return 1
  mv -f -- "$attempt/$file.part" "$work/$file" || return 1
  used_warn_mode=yes
  return 0
}

# Arguments: manifest_url, sig_url, pkg_url. Verifies RSA signature over raw manifest
# bytes before extracting any hash/size from it. Never falls back to bare .sha256
# unless IPANEL_INSTALL_SIGNATURE_MODE=warn is explicitly set by root.
try_signed_urls() {
  local manifest_url=$1 sig_url=$2 pkg_url=$3 attempt
  [[ -d $work ]] || return 1
  same_origin_dir "$pkg_url" "$manifest_url" "$sig_url" || return 1
  attempt=$(mktemp -d "$work/attempt.XXXXXX") || return 1

  if ! fetch_small_file "$manifest_url" "$attempt/manifest.json" 1048576 || \
     ! fetch_small_file "$sig_url" "$attempt/manifest.json.sig" 65536; then
    rm -rf -- "$attempt"
    return 1
  fi
  local sig_size
  sig_size=$(wc -c < "$attempt/manifest.json.sig" | tr -d ' ')
  if [[ ! $sig_size =~ ^[0-9]+$ || $sig_size -lt 128 || $sig_size -gt 65536 ]]; then
    rm -rf -- "$attempt"
    return 1
  fi

  local sig_ok=no
  if write_embedded_pubkeys "$attempt/pubs" && \
     verify_manifest_signature "$attempt/manifest.json" "$attempt/manifest.json.sig" "$attempt/pubs"; then
    sig_ok=yes
  fi

  if [[ $sig_ok != yes ]]; then
    if [[ ${IPANEL_INSTALL_SIGNATURE_MODE:-enforce} == warn ]]; then
      if try_warn_checksum_urls "$pkg_url" "$attempt"; then
        rm -rf -- "$attempt"
        return 0
      fi
    else
      echo '  签名清单验签失败或缺少可信内嵌公钥，已按强制验签策略拒绝该源。' >&2
    fi
    rm -rf -- "$attempt"
    return 1
  fi

  local m_format m_version m_kid expected expected_size actual
  m_format=$(manifest_top_field "$attempt/manifest.json" format) || { rm -rf -- "$attempt"; return 1; }
  m_version=$(manifest_top_field "$attempt/manifest.json" version) || { rm -rf -- "$attempt"; return 1; }
  m_kid=$(manifest_top_field "$attempt/manifest.json" kid) || { rm -rf -- "$attempt"; return 1; }
  [[ $m_format == ipanel-release-v1 && $m_version == "$version" ]] || { rm -rf -- "$attempt"; return 1; }
  [[ ${#m_kid} == 16 && $m_kid != *[!0-9a-f]* ]] || { rm -rf -- "$attempt"; return 1; }

  expected=$(manifest_pkg_field "$attempt/manifest.json" "$file" sha256) || { rm -rf -- "$attempt"; return 1; }
  expected_size=$(manifest_pkg_field "$attempt/manifest.json" "$file" size) || { rm -rf -- "$attempt"; return 1; }
  [[ $expected =~ ^[0-9a-f]{64}$ && $expected_size =~ ^[0-9]+$ ]] || { rm -rf -- "$attempt"; return 1; }
  [[ $expected_size -ge 1 && $expected_size -le 4294967296 ]] || { rm -rf -- "$attempt"; return 1; }

  if ! fetch_pkg_file "$pkg_url" "$attempt/$file.part" "$expected_size" "$expected_size"; then
    rm -rf -- "$attempt"
    return 1
  fi
  actual=$(file_sha256 "$attempt/$file.part")
  if [[ $actual != "$expected" ]]; then
    rm -rf -- "$attempt"
    return 1
  fi
  if ! mv -f -- "$attempt/$file.part" "$work/$file"; then
    rm -rf -- "$attempt"
    return 1
  fi
  rm -rf -- "$attempt"
  return 0
}

fetch_meta_text() {
  local rel=$1 base
  local -a proto_args
  while IFS= read -r base; do
    [[ -n $base ]] || continue
    proto_args_for_url "$base/$rel"
    if curl -q -fsSL "${proto_args[@]}" "${CURL_EXTRA_ARGS[@]}" --connect-timeout 5 --max-time 15 "$base/$rel"; then
      return 0
    fi
    echo "地址 $base 读取 $rel 失败，尝试下一个地址..." >&2
  done < "$work/meta_urls"
  return 1
}

fetch_latest_text() {
  local latest kind loc
  local -a proto_args
  if latest=$(fetch_meta_text latest); then
    printf '%s' "$latest"
    return 0
  fi
  while IFS='|' read -r kind loc; do
    [[ $kind == base ]] || continue
    proto_args_for_url "${loc%/}/latest"
    if latest=$(curl -q -fsSL "${proto_args[@]}" "${CURL_EXTRA_ARGS[@]}" --connect-timeout 5 --max-time 15 "${loc%/}/latest"); then
      printf '%s' "$latest"
      return 0
    fi
  done < "$work/sources"
  return 1
}

# Try one IPANEL_RELEASE_BASE (dir) source: files live directly under
# <base>/<version>/. Uses globals: version, file, work.
try_dir_source() {
  local base=$1 m s p
  m="$base/$version/manifest.json"; s="$m.sig"; p="$base/$version/$file"
  try_signed_urls "$m" "$s" "$p"
}

# Try one RustFS/Pages (base) source: direct <base>/releases/<version>/ layout
# first (RustFS dir layout, fast 404; there is no releases.json on RustFS),
# then the Pages releases.json asset fallback. Uses globals: version, file, work.
try_base_source() {
  local base=$1 idx=$2 m s p urls pkg_url manifest_url sig_url
  m="$base/releases/$version/manifest.json"; s="$m.sig"; p="$base/releases/$version/$file"
  if try_signed_urls "$m" "$s" "$p"; then
    return 0
  fi
  if fetch_small_file "$base/releases.json" "$work/index-$idx.json" 16777216; then
    urls=$(resolve_pages_asset_urls "$work/index-$idx.json" "$version" "$file" manifest.json manifest.json.sig) || urls=''
    if [[ -n $urls ]]; then
      IFS=$'\t' read -r pkg_url manifest_url sig_url <<< "$urls"
      if [[ -n ${pkg_url:-} && -n ${manifest_url:-} && -n ${sig_url:-} ]] && \
         same_origin_dir "$pkg_url" "$manifest_url" "$sig_url" && \
         try_signed_urls "$manifest_url" "$sig_url" "$pkg_url"; then
        return 0
      fi
    fi
  fi
  return 1
}

reexec_as_root() {
  local meta_raw=$1
  shift
  [[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || fail "仅支持 Linux x86_64，当前系统：$(uname -sm)。"
  command -v sudo >/dev/null || fail '需要 root 权限，请切换到 root 用户后重试。'
  local self_src=${BASH_SOURCE[0]:-} self_copy
  if [[ -z $self_src || $self_src == /dev/fd/* || $self_src == bash || $self_src == -bash || ! -f $self_src ]]; then
    fail '拒绝非 root 身份从管道/stdin 二次下载提权。请改用 curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh | sudo bash -s（由 sudo 提权后已是 root），或先将脚本保存到本地核对带外 SHA-256 后执行：sudo bash /path/to/quick_start.sh'
  fi
  grep -q 'EMBEDDED_RELEASE_PUBKEY_PEM' "$self_src" 2>/dev/null || fail '本地脚本文件不是有效的 quick_start.sh。'
  self_copy="$work/quick_start.sh"
  cp -- "$self_src" "$self_copy" || fail '无法复制本地安装脚本。'
  chmod 0700 "$self_copy"
  [[ -s $self_copy ]] || fail '安装脚本内容为空。'
  bash -n "$self_copy" || fail '安装脚本语法校验失败。'
  echo '当前不是 root 用户，正在通过 sudo 重新运行本地脚本副本...'
  local -a env_args=("IPANEL_META_URL=$meta_raw")
  if [[ -n ${RUSTFS_PUBLIC_URL:-} ]]; then env_args+=("RUSTFS_PUBLIC_URL=$RUSTFS_PUBLIC_URL"); fi
  if [[ -n ${IPANEL_RELEASE_BASE:-} ]]; then env_args+=("IPANEL_RELEASE_BASE=$IPANEL_RELEASE_BASE"); fi
  if [[ ${IPANEL_ALLOW_INSECURE_HTTP:-0} == 1 ]]; then env_args+=("IPANEL_ALLOW_INSECURE_HTTP=1"); fi
  if [[ ${IPANEL_INSTALL_SIGNATURE_MODE:-} == warn ]]; then env_args+=("IPANEL_INSTALL_SIGNATURE_MODE=warn"); fi

  local rc=0
  sudo env "${env_args[@]}" bash "$self_copy" "$@" || rc=$?
  rm -rf -- "$work"
  trap - EXIT
  exit "$rc"
}

main() {
  work=$(mktemp -d /tmp/ipanel.XXXXXXXXXX) || fail '无法创建临时目录。'
  trap 'rm -rf -- "$work"' EXIT

  local meta_raw=${IPANEL_META_URL:-$DEFAULT_META_BASE}
  parse_urls "$meta_raw" > "$work/meta_urls" || true
  if [[ ! -s $work/meta_urls ]]; then
    if [[ ${IPANEL_ALLOW_INSECURE_HTTP:-0} != 1 ]]; then
      fail 'IPANEL_META_URL 中没有有效的地址（默认仅接受 https:// 或精确内网源 http://livebook:19000；确需其它明文 HTTP 须显式设置 IPANEL_ALLOW_INSECURE_HTTP=1）。'
    fi
    fail 'IPANEL_META_URL 中没有有效的 http(s) 地址。'
  fi

  if [[ $EUID != 0 ]]; then
    reexec_as_root "$meta_raw" "$@"
  fi

  [[ $(uname -s) == Linux && $(uname -m) == x86_64 ]] || fail "仅支持 Linux x86_64，当前系统：$(uname -sm)。"
  local cmd
  for cmd in curl openssl tar sha256sum mktemp awk sed wc; do command -v "$cmd" >/dev/null || fail "缺少命令：$cmd"; done

  configure_curl_protocols

  if [[ -n ${IPANEL_RELEASE_BASE:-} ]]; then
    parse_urls "$IPANEL_RELEASE_BASE" | sed 's/^/dir|/' > "$work/sources" || true
  else
    parse_urls "${RUSTFS_PUBLIC_URL:-$DEFAULT_RUSTFS_PUBLIC_URL}" | sed 's/^/base|/' > "$work/sources" || true
  fi
  [[ -s $work/sources ]] || fail '没有有效的下载源地址（默认仅接受 https:// 或精确内网源 http://livebook:19000）。'

  local version=${1:-${IPANEL_VERSION:-}} latest choice=''
  if [[ -z $version ]]; then
    if latest=$(fetch_latest_text); then
      version=$(tr -d '[:space:]' <<< "$latest")
    fi
    [[ $version =~ $VERSION_TAG_RE && $version != *..* ]] || version=''
    if [[ -t 0 ]]; then
      read -rp "安装版本（含 v）${version:+ [最新发布：$version]}: " choice || true
      version=${choice:-$version}
    elif (exec 3</dev/tty) 2>/dev/null; then
      read -rp "安装版本（含 v）${version:+ [最新发布：$version]}: " choice < /dev/tty || true
      version=${choice:-$version}
    fi
  fi
  [[ $version =~ $VERSION_TAG_RE && $version != *..* ]] || fail '版本无效，请传入 v 开头的已发布版本号（例如：v2.6.3）。'

  local name="ipanel-$version-linux-amd64"
  local file="$name.tar.gz"
  printf '准备安装 iPanel %s (Linux amd64)\n' "$version"

  local downloaded=no idx=0 kind loc base ok
  while IFS='|' read -r kind loc; do
    idx=$((idx + 1))
    [[ -n $kind && -n $loc ]] || continue
    base=${loc%/}
    echo "尝试下载源: $base"
    ok=no
    if [[ $kind == dir ]]; then
      if try_dir_source "$base"; then ok=yes; fi
    else
      if try_base_source "$base" "$idx"; then ok=yes; fi
    fi
    if [[ $ok == yes ]]; then
      downloaded=yes
      break
    fi
    echo '  当前源下载失败或签名/哈希校验未通过，尝试下一个下载源...' >&2
  done < "$work/sources"
  [[ $downloaded == yes ]] || fail '安装包下载失败：所有下载源均不可用、缺少签名清单或签名/SHA-256 校验未通过。'

  if [[ $used_warn_mode == yes ]]; then
    echo '========================================================' >&2
    echo ' 安全警告：本次安装处于 warn 未验签模式，未验证发布签名！' >&2
    echo '========================================================' >&2
  else
    echo '安装包 RSA 签名清单及包内 SHA-256/size 校验全部通过。'
  fi

  if [[ $(uname -s) == Linux ]]; then
    tar --no-same-owner -xzf "$work/$file" -C "$work" -- "$name/" || fail '安装包解压失败。'
  else
    tar -xzf "$work/$file" -C "$work" -- "$name/" || fail '安装包解压失败。'
  fi
  [[ -d $work/$name && ! -L $work/$name ]] || fail '安装包顶层目录异常。'
  [[ -f $work/$name/VERSION && ! -L $work/$name/VERSION ]] || fail '安装包缺少 VERSION 普通文件。'
  [[ $(tr -d '\r\n' < "$work/$name/VERSION") == "$version" ]] || fail '包内版本与请求不一致。'
  [[ -f $work/$name/install.sh && ! -L $work/$name/install.sh ]] || fail '安装包内 install.sh 缺失或为符号链接，已拒绝执行。'
  if [[ -t 0 ]]; then
    (cd "$work" && bash "$name/install.sh")
  elif (exec 3</dev/tty) 2>/dev/null; then
    # Script arrived via stdin pipe; attach install.sh to the real terminal so
    # interactive prompts and tty checks use keyboard input, never pipe bytes.
    (cd "$work" && bash "$name/install.sh" < /dev/tty)
  else
    (cd "$work" && bash "$name/install.sh" < /dev/null)
  fi
}

if [[ ${BASH_SOURCE[0]:-$0} == "$0" ]]; then
  main "$@"
fi
