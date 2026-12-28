import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(repoRoot, 'public', 'quick_start.sh');
const scriptText = fs.readFileSync(scriptPath, 'utf8');

const DEFAULT_RUSTFS = 'http://livebook:19000/innev-cloud/ipanel,https://aigrego.github.io/ipanel,https://ipanel.resource.innev.cn';
const version = 'v2.6.2-rc.46';
const pkgName = `ipanel-${version}-linux-amd64.tar.gz`;
const shaName = `${pkgName}.sha256`;
const ghPkgUrl = `https://github.com/aigrego/ipanel/releases/download/${version}/${pkgName}`;
const ghShaUrl = `https://github.com/aigrego/ipanel/releases/download/${version}/${shaName}`;

function extractBlock(startMarker, endMarker, includeEnd = true) {
  const start = scriptText.indexOf(startMarker);
  assert.notEqual(start, -1, `start marker not found: ${startMarker}`);
  const end = scriptText.indexOf(endMarker, start);
  assert.notEqual(end, -1, `end marker not found: ${endMarker}`);
  return scriptText.slice(start, includeEnd ? end + endMarker.length : end);
}

const parseUrlsFn = extractBlock('parse_urls() {', '\n}');
const resolvePagesFn = extractBlock('resolve_pages_asset_urls() {', '\n}');
const helpersAndLoop = extractBlock(
  'fetch_small_file() {',
  "[[ $downloaded == yes ]] || fail '安装包下载失败：所有下载源均不可用或 SHA-256 校验未通过。'",
);

function pagesSnapshot(overrides = {}) {
  const assets = [
    { name: pkgName, size: 66425662, url: ghPkgUrl },
    { name: shaName, size: 100, url: ghShaUrl },
  ];
  const target = {
    tagName: version,
    name: `iPanel ${version}`,
    prerelease: false,
    publishedAt: '2026-12-27T11:59:00Z',
    body: 'notes with {"tagName":"fake","assets":[{"name":"evil","url":"https://evil.example"}]} and \\"escaped\\" quotes [ ]',
    htmlUrl: `https://github.com/aigrego/ipanel/releases/tag/${version}`,
    assets,
    ...overrides,
  };
  return {
    generatedAt: '2026-12-27T12:00:00Z',
    latest: version,
    releases: [
      {
        tagName: 'v2.6.2-rc.45',
        name: 'iPanel v2.6.2-rc.45',
        body: 'older release listing same file names to test tag filtering',
        assets: [
          { name: pkgName, size: 1, url: 'https://github.com/aigrego/ipanel/releases/download/v2.6.2-rc.45/wrong.tar.gz' },
          { name: shaName, size: 1, url: 'https://github.com/aigrego/ipanel/releases/download/v2.6.2-rc.45/wrong.sha256' },
        ],
      },
      target,
    ],
  };
}

async function resolvePagesWith(jsonText, tag = version) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-pages-'));
  try {
    const jsonFile = path.join(tmp, 'releases.json');
    fs.writeFileSync(jsonFile, jsonText);
    const { stdout } = await execFileAsync(
      'bash',
      ['-c', `${resolvePagesFn}\nresolve_pages_asset_urls "$1" "$2" "$3" "$4"`, '_', jsonFile, tag, pkgName, shaName],
      { maxBuffer: 10 * 1024 * 1024 },
    );
    return stdout.trimEnd();
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('quick_start.sh passes bash syntax check and contains no GitHub API source', async () => {
  await execFileAsync('bash', ['-n', scriptPath]);
  assert.ok(!scriptText.includes('api.github.com'), 'quick_start.sh must not reference api.github.com');
  assert.ok(!scriptText.includes('gh-api:'), 'quick_start.sh must not offer gh-api sources');
});

test('parse_urls accepts intranet http and https URLs and dedupes in order', async () => {
  const { stdout } = await execFileAsync(
    'bash',
    ['-c', `${parseUrlsFn}\nparse_urls "$1"`, '_', ` ${DEFAULT_RUSTFS}/ , http://livebook:19000/innev-cloud/ipanel `],
  );
  assert.deepEqual(stdout.trim().split('\n'), [
    'http://livebook:19000/innev-cloud/ipanel',
    'https://aigrego.github.io/ipanel',
    'https://ipanel.resource.innev.cn',
  ]);
});

test('resolve_pages_asset_urls resolves tag assets despite tricky release bodies and ordering', async () => {
  const expected = `${ghPkgUrl}\t${ghShaUrl}`;
  const reversed = pagesSnapshot({ assets: pagesSnapshot().releases[1].assets.slice().reverse() });
  for (const snap of [pagesSnapshot(), reversed]) {
    assert.equal(await resolvePagesWith(JSON.stringify(snap, null, 2)), expected);
    assert.equal(await resolvePagesWith(JSON.stringify(snap)), expected);
  }
  await assert.rejects(resolvePagesWith(JSON.stringify(pagesSnapshot()), 'v9.9.9-missing'));
  await assert.rejects(
    resolvePagesWith(
      JSON.stringify(
        pagesSnapshot({ assets: [{ name: pkgName, size: 1, url: ghPkgUrl }] }),
      ),
    ),
  );
});

const fakeCurl = `#!/usr/bin/env bash
set -euo pipefail
url=""
dst=""
while [[ $# -gt 0 ]]; do
  case $1 in
    -o|--output) dst=$2; shift 2 ;;
    -H|--header|--connect-timeout|--max-time|--retry|--speed-time|--speed-limit|--proto|--proto-redir) shift 2 ;;
    -*) shift ;;
    *) url=$1; shift ;;
  esac
done
printf '%s\\n' "$url" >> "$CURL_LOG"
case "$url" in
  *api.github.com*) exit 99 ;;
esac

src=""
case "$url" in
  http://livebook:19000/innev-cloud/ipanel/*)
    [[ -z \${FAIL_LIVEBOOK:-} ]] || exit 7
    src="$FIXTURE_DIR/rustfs/\${url#http://livebook:19000/innev-cloud/ipanel/}" ;;
  https://aigrego.github.io/ipanel/releases.json)
    [[ -z \${FAIL_PAGES:-} ]] || exit 7
    src="$FIXTURE_DIR/releases.json" ;;
  https://aigrego.github.io/ipanel/*)
    [[ -z \${FAIL_PAGES:-} ]] || exit 7
    exit 22 ;;
  https://github.com/aigrego/ipanel/releases/download/*/*)
    src="$FIXTURE_DIR/github/\${url##*/}" ;;
  https://ipanel.resource.innev.cn/releases/*/*)
    [[ -z \${FAIL_MIRROR:-} ]] || exit 7
    src="$FIXTURE_DIR/rustfs/\${url#https://ipanel.resource.innev.cn/}" ;;
  http://mirror.local/prefix/*/*)
    src="$FIXTURE_DIR/github/\${url##*/}" ;;
esac
[[ -n "$src" && -f "$src" ]] || exit 22
if [[ -n "$dst" ]]; then cp -- "$src" "$dst"; else cat -- "$src"; fi
`;

async function runDownloadLoop({ rustfsRaw = DEFAULT_RUSTFS, releaseBase = '', failLivebook = false, failPages = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-loop-'));
  try {
    const binDir = path.join(tmp, 'bin');
    const work = path.join(tmp, 'work');
    fs.mkdirSync(binDir);
    fs.mkdirSync(work);
    for (const sub of [`rustfs/releases/${version}`, 'github']) {
      fs.mkdirSync(path.join(tmp, sub), { recursive: true });
    }

    const pkgBytes = crypto.randomBytes(64 * 1024);
    const digest = crypto.createHash('sha256').update(pkgBytes).digest('hex');
    const shaText = `${digest}  ${pkgName}\n`;
    for (const dir of [path.join(tmp, `rustfs/releases/${version}`), path.join(tmp, 'github')]) {
      fs.writeFileSync(path.join(dir, pkgName), pkgBytes);
      fs.writeFileSync(path.join(dir, shaName), shaText);
    }
    fs.writeFileSync(path.join(tmp, 'releases.json'), JSON.stringify(pagesSnapshot(), null, 2));

    fs.writeFileSync(path.join(binDir, 'curl'), fakeCurl, { mode: 0o755 });
    const curlLog = path.join(tmp, 'curl.log');
    fs.writeFileSync(curlLog, '');

    const script = [
      'set -euo pipefail',
      'fail() { echo "iPanel: $*" >&2; exit 1; }',
      "declare -a curl_args=(--proto '=http,https' --proto-redir '=http,https')",
      parseUrlsFn,
      resolvePagesFn,
      'if [[ -n ${IPANEL_RELEASE_BASE+x} && -n $IPANEL_RELEASE_BASE ]]; then',
      '  parse_urls "$IPANEL_RELEASE_BASE" | sed \'s/^/dir|/\' > "$work/sources"',
      'else',
      '  parse_urls "${RUSTFS_PUBLIC_URL:-}" | sed \'s/^/base|/\' > "$work/sources"',
      'fi',
      helpersAndLoop,
      'printf "RESULT_DOWNLOADED=%s\\n" "$downloaded"',
    ].join('\n');

    const env = {
      ...process.env,
      PATH: `${binDir}:${process.env.PATH}`,
      CURL_LOG: curlLog,
      FIXTURE_DIR: tmp,
      work,
      version,
      file: pkgName,
      RUSTFS_PUBLIC_URL: rustfsRaw,
      FAIL_LIVEBOOK: failLivebook ? '1' : '',
      FAIL_PAGES: failPages ? '1' : '',
    };
    if (releaseBase) env.IPANEL_RELEASE_BASE = releaseBase;
    else delete env.IPANEL_RELEASE_BASE;

    const { stdout, stderr } = await execFileAsync('bash', ['-c', script], { env }).catch((err) => {
      throw new Error(`download loop failed: ${err.message}\n${err.stdout || ''}\n${err.stderr || ''}`);
    });

    const urls = fs
      .readFileSync(curlLog, 'utf8')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    return { stdout, stderr, urls };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('intranet install downloads directly from http livebook without touching Pages or mirror', async () => {
  const { stdout, urls } = await runDownloadLoop();
  assert.match(stdout, /尝试下载源: http:\/\/livebook:19000\/innev-cloud\/ipanel/);
  assert.match(stdout, /RESULT_DOWNLOADED=yes/);
  assert.deepEqual(urls, [
    `http://livebook:19000/innev-cloud/ipanel/releases/${version}/${shaName}`,
    `http://livebook:19000/innev-cloud/ipanel/releases/${version}/${pkgName}`,
  ]);
});

test('external install skips unreachable livebook, resolves Pages releases.json to GitHub Releases, and skips fallback mirror', async () => {
  const { stdout, urls } = await runDownloadLoop({ failLivebook: true });
  assert.match(stdout, /尝试下载源: https:\/\/aigrego\.github\.io\/ipanel/);
  assert.match(stdout, /RESULT_DOWNLOADED=yes/);
  assert.deepEqual(urls, [
    `http://livebook:19000/innev-cloud/ipanel/releases/${version}/${shaName}`,
    `http://livebook:19000/innev-cloud/ipanel/releases.json`,
    `https://aigrego.github.io/ipanel/releases/${version}/${shaName}`,
    'https://aigrego.github.io/ipanel/releases.json',
    ghShaUrl,
    ghPkgUrl,
  ]);
});

test('public ipanel.resource.innev.cn is only used as last-resort fallback', async () => {
  const { urls, stdout } = await runDownloadLoop({ failLivebook: true, failPages: true });
  assert.match(stdout, /RESULT_DOWNLOADED=yes/);
  assert.deepEqual(urls, [
    `http://livebook:19000/innev-cloud/ipanel/releases/${version}/${shaName}`,
    `http://livebook:19000/innev-cloud/ipanel/releases.json`,
    `https://aigrego.github.io/ipanel/releases/${version}/${shaName}`,
    'https://aigrego.github.io/ipanel/releases.json',
    `https://ipanel.resource.innev.cn/releases/${version}/${shaName}`,
    `https://ipanel.resource.innev.cn/releases/${version}/${pkgName}`,
  ]);
});

test('explicit IPANEL_RELEASE_BASE uses dir prefix layout', async () => {
  const { urls } = await runDownloadLoop({ releaseBase: 'http://mirror.local/prefix/' });
  assert.deepEqual(urls, [
    `http://mirror.local/prefix/${version}/${shaName}`,
    `http://mirror.local/prefix/${version}/${pkgName}`,
  ]);
});
