import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { embedReleasePubkey, verifyEmbeddedPubkeys } from '../scripts/embed-release-pubkey.mjs';

const execFileAsync = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scriptPath = path.join(repoRoot, 'public', 'quick_start.sh');
const scriptText = fs.readFileSync(scriptPath, 'utf8');

async function runBash(code, args = [], env = {}) {
  const harness = 'set -euo pipefail; s=$1; snippet=$2; shift 2; source "$s"; eval "$snippet"';
  return execFileAsync('bash', ['-c', harness, '_', scriptPath, code, ...args], {
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, ...env },
  });
}

function runPipedBash(input, args = [], env = {}) {
  return new Promise((resolve) => {
    const child = execFile(
      'bash',
      ['-s', ...args],
      { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { ...process.env, ...env } },
      (err, stdout, stderr) => {
        const status = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        resolve({ status, stdout, stderr });
      },
    );
    child.stdin.end(input);
  });
}

function makeRsaPair(modulusLength = 3072) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength });
  return {
    privPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    pubPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    publicKey,
  };
}

function buildManifestObj(version, fileName, pkgBytes, kid, sequence = 1) {
  return {
    format: 'ipanel-release-v1',
    kid,
    version,
    commit: 'a'.repeat(40),
    sequence,
    publishedAt: '2026-12-28T00:00:00Z',
    files: {
      [fileName]: {
        sha256: crypto.createHash('sha256').update(pkgBytes).digest('hex'),
        size: pkgBytes.length,
      },
    },
  };
}

function serialize(m) {
  return Buffer.from(`${JSON.stringify(m, null, 2)}\n`, 'utf8');
}

function signRaw(raw, privPem) {
  const key = crypto.createPrivateKey(privPem);
  return crypto.sign('sha256', raw, key);
}

test('quick_start.sh passes bash syntax check and contains no GitHub API or netrc usage', async () => {
  await execFileAsync('bash', ['-n', scriptPath]);
  assert.ok(!scriptText.includes('api.github.com'), 'must not reference api.github.com');
  assert.ok(!scriptText.includes('gh-api:'), 'must not offer gh-api sources');
  assert.ok(!scriptText.includes('--netrc'), 'must not send local .netrc credentials to manifest URLs');
  assert.ok(scriptText.includes('if [[ ${BASH_SOURCE[0]:-$0} == "$0" ]]'), 'must guard main entry for both files and bash -s');
});

test('quick_start.sh piped to bash -s actually invokes main instead of silently exiting 0', async () => {
  const res = await runPipedBash(scriptText, []);
  assert.notEqual(res.status, 0, `main must run and fail on host checks rather than silently skip; stdout=${res.stdout} stderr=${res.stderr}`);
  assert.ok(res.stderr.trim().length > 0, 'expected explicit failure message on stderr');
});

test('quick_start.sh piped to bash -s forwards -- arguments to main exactly once', async () => {
  const marker = 'if [[ ${BASH_SOURCE[0]:-$0} == "$0" ]]; then';
  const idx = scriptText.lastIndexOf(marker);
  assert.ok(idx > 0, 'main guard marker found');
  const probeScript = `${scriptText.slice(0, idx)}main() { printf 'MAIN_RAN argc=%s args=%s\\n' "$#" "$*"; }\n${scriptText.slice(idx)}`;

  const one = await runPipedBash(probeScript, ['--', 'v2.6.3']);
  assert.equal(one.status, 0, one.stderr);
  assert.equal(one.stdout, 'MAIN_RAN argc=1 args=v2.6.3\n');

  const none = await runPipedBash(probeScript, []);
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout, 'MAIN_RAN argc=0 args=\n');
});

test('sourcing quick_start.sh never auto-invokes main', async () => {
  const { stdout } = await execFileAsync('bash', ['-c', 'set -euo pipefail; source "$1"; printf "SOURCE_OK\\n"', '_', scriptPath]);
  assert.equal(stdout, 'SOURCE_OK\n');
});

test('parse_urls is HTTPS-only by default, trusts the exact livebook origin, and allows other HTTP only with explicit insecure env', async () => {
  const input = ' http://livebook:19000/innev-cloud/ipanel/ , https://aigrego.github.io/ipanel/ , https://aigrego.github.io/ipanel , http://127.0.0.1:9000/x ';
  const def = await runBash('parse_urls "$1"', [input]);
  assert.deepEqual(def.stdout.trim().split('\n'), [
    'http://livebook:19000/innev-cloud/ipanel',
    'https://aigrego.github.io/ipanel',
  ]);

  const insecure = await runBash('parse_urls "$1"', [input], { IPANEL_ALLOW_INSECURE_HTTP: '1' });
  assert.deepEqual(insecure.stdout.trim().split('\n'), [
    'http://livebook:19000/innev-cloud/ipanel',
    'https://aigrego.github.io/ipanel',
    'http://127.0.0.1:9000/x',
  ]);

  const spoofed = [
    'http://livebook:19000.evil.com/x',
    'http://livebook:19001/x',
    'http://livebook/x',
    'http://user@livebook:19000/x',
    'http://livebook:19000@evil.com/x',
    'http://livebook.evil.com/x',
    'http://other.example/x',
    'http://livebook:19000/x?y=1',
    'http://livebook:19000/x#frag',
    'https://user@evil.com/a',
    'https://a.com/a b',
    'https://a.com/../b',
    'https://a.com:99999/x',
    'ftp://a.com',
  ];
  const bad = await runBash('parse_urls "$1"', [spoofed.join(',')]);
  assert.equal(bad.stdout, '');
});

test('default package sources prefer the trusted intranet RustFS origin with Pages fallback', () => {
  const m = scriptText.match(/^DEFAULT_RUSTFS_PUBLIC_URL='([^']*)'$/m);
  assert.ok(m, 'DEFAULT_RUSTFS_PUBLIC_URL assignment found');
  assert.deepEqual(m[1].split(','), [
    'http://livebook:19000/innev-cloud/ipanel',
    'https://aigrego.github.io/ipanel',
  ]);
  assert.ok(!scriptText.includes('ipanel.resource.innev.cn'), 'retired public download domain removed');
});

test('proto_args_for_url relaxes only the initial protocol for the exact trusted livebook origin', async () => {
  const getArgs = (url, env = {}) =>
    runBash('proto_args_for_url "$1"; printf "%s\n" "${proto_args[@]}"', [url], env)
      .then((r) => r.stdout.trim().split('\n'));
  assert.deepEqual(
    await getArgs('http://livebook:19000/innev-cloud/ipanel/releases/v2.6.3/manifest.json'),
    ['--proto', '=http,https', '--proto-redir', '=https'],
    'livebook origin: initial HTTP allowed, redirects stay HTTPS-only',
  );
  assert.deepEqual(
    await getArgs('https://aigrego.github.io/ipanel/releases/v2.6.3/manifest.json'),
    ['--proto', '=https', '--proto-redir', '=https'],
  );
  for (const url of [
    'http://127.0.0.1:9000/x',
    'http://livebook:19000.evil.com/x',
    'http://livebook:19001/x',
    'http://user@livebook:19000/x',
    'http://livebook:19000@evil.com/x',
    'http://other.example/x',
  ]) {
    assert.deepEqual(await getArgs(url), ['--proto', '=https', '--proto-redir', '=https'], url);
  }
  assert.deepEqual(
    await getArgs('http://livebook:19000/x', { IPANEL_ALLOW_INSECURE_HTTP: '1' }),
    ['--proto', '=http,https', '--proto-redir', '=http,https'],
    'insecure env keeps legacy allow-all-HTTP behaviour',
  );
});

test('same_origin_dir accepts the exact livebook origin triple without insecure env', async () => {
  await runBash('same_origin_dir "$1" "$2" "$3"', [
    'http://livebook:19000/innev-cloud/ipanel/releases/v2.6.3/ipanel-v2.6.3-linux-amd64.tar.gz',
    'http://livebook:19000/innev-cloud/ipanel/releases/v2.6.3/manifest.json',
    'http://livebook:19000/innev-cloud/ipanel/releases/v2.6.3/manifest.json.sig',
  ]);
});

test('same_origin_dir enforces exact scheme, host, port and directory', async () => {
  const a = 'https://example.com/releases/v1/a.tar.gz';
  const b = 'https://example.com/releases/v1/manifest.json';
  const c = 'https://example.com/releases/v1/manifest.json.sig';
  await runBash('same_origin_dir "$1" "$2" "$3"', [a, b, c]);

  const badPairs = [
    ['https://other.com/releases/v1/a.tar.gz', b, c],
    [`https://example.com:444/releases/v1/a.tar.gz`, b, c],
    ['https://example.com/other/v1/a.tar.gz', b, c],
    ['http://example.com/releases/v1/a.tar.gz', b, c],
  ];
  for (const pair of badPairs) {
    await assert.rejects(runBash('same_origin_dir "$1" "$2" "$3"', pair), /Command failed/);
  }
});

test('manifest field extraction matches exact version and package entry and rejects traversal', async () => {
  const version = 'v2.6.3';
  const fileName = `ipanel-${version}-linux-amd64.tar.gz`;
  const pkgBytes = crypto.randomBytes(4096);
  const m = buildManifestObj(version, fileName, pkgBytes, '0123456789abcdef', 77);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-mf-test-'));
  try {
    const mf = path.join(dir, 'manifest.json');
    fs.writeFileSync(mf, serialize(m));
    const v = await runBash('manifest_top_field "$1" version', [mf]);
    assert.equal(v.stdout.trim(), version);
    const sha = await runBash('manifest_pkg_field "$1" "$2" sha256', [mf, fileName]);
    assert.equal(sha.stdout.trim(), m.files[fileName].sha256);
    const size = await runBash('manifest_pkg_field "$1" "$2" size', [mf, fileName]);
    assert.equal(size.stdout.trim(), String(pkgBytes.length));
    await assert.rejects(runBash('manifest_pkg_field "$1" "$2" sha256', [mf, '../' + fileName]));
    await assert.rejects(runBash('manifest_pkg_field "$1" "$2" sha256', [mf, 'ipanel-v9.9.9-linux-amd64.tar.gz']));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('resolve_pages_asset_urls returns pkg/manifest/sig and rejects duplicates or missing manifest', async () => {
  const version = 'v2.6.3';
  const pkgName = `ipanel-${version}-linux-amd64.tar.gz`;
  const base = `https://github.com/aigrego/ipanel/releases/download/${version}`;
  const assets = [
    { name: pkgName, size: 10, url: `${base}/${pkgName}` },
    { name: 'manifest.json', size: 1, url: `${base}/manifest.json` },
    { name: 'manifest.json.sig', size: 1, url: `${base}/manifest.json.sig` },
  ];
  const snap = { latest: version, releases: [{ tagName: version, body: '{"assets":[{"name":"evil"}]} \\" [', assets }] };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-rpa-'));
  try {
    const f = path.join(dir, 'releases.json');
    fs.writeFileSync(f, JSON.stringify(snap, null, 2));
    const out = await runBash('resolve_pages_asset_urls "$1" "$2" "$3" manifest.json manifest.json.sig', [f, version, pkgName]);
    assert.equal(out.stdout.trim(), `${assets[0].url}\t${assets[1].url}\t${assets[2].url}`);

    const dup = { releases: [{ tagName: version, assets: [...assets, assets[1]] }] };
    fs.writeFileSync(f, JSON.stringify(dup));
    await assert.rejects(runBash('resolve_pages_asset_urls "$1" "$2" "$3" manifest.json manifest.json.sig', [f, version, pkgName]));

    fs.writeFileSync(f, JSON.stringify({ releases: [{ tagName: version, assets: [assets[0]] }] }));
    await assert.rejects(runBash('resolve_pages_asset_urls "$1" "$2" "$3" manifest.json manifest.json.sig', [f, version, pkgName]));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('embedReleasePubkey validates RSA-3072 PKIX PEM and updates script block', () => {
  const k = makeRsaPair(3072);
  const res = embedReleasePubkey(k.pubPem, scriptText);
  assert.equal(res.kid.length, 16);
  assert.equal(res.bits, 3072);
  assert.ok(res.script.includes(k.pubPem.trim()));
  assert.ok(!res.script.includes('RELEASE_SIGNING_PUBLIC_KEY_PLACEHOLDER'));
  assert.throws(() => embedReleasePubkey(makeRsaPair(2048).pubPem, scriptText), /RSA-3072/);

  const embeddedTrusted = embedReleasePubkey(k.pubPem, scriptText, '');
  assert.deepEqual(verifyEmbeddedPubkeys(embeddedTrusted.script, embeddedTrusted.trustedPem).kids, [res.kid]);
  const embedBegin = "EMBEDDED_RELEASE_PUBKEY_PEM=$(cat <<'IPANEL_RELEASE_PUBKEY_EOF'\n";
  const embedEnd = 'IPANEL_RELEASE_PUBKEY_EOF\n)';
  const beginIdx = scriptText.indexOf(embedBegin);
  const endIdx = scriptText.indexOf(embedEnd, beginIdx + embedBegin.length);
  assert.ok(beginIdx >= 0 && endIdx > beginIdx, 'embedded pubkey block markers found');
  const placeholderScript =
    scriptText.slice(0, beginIdx) +
    `${embedBegin}# RELEASE_SIGNING_PUBLIC_KEY_PLACEHOLDER\n${embedEnd}` +
    scriptText.slice(endIdx + embedEnd.length);
  assert.throws(() => verifyEmbeddedPubkeys(placeholderScript, ''), /placeholder/);
  assert.throws(() => verifyEmbeddedPubkeys(scriptText, ''), /trusted release public key/);
  const shippedTrustedPem = fs.readFileSync(path.join(repoRoot, 'scripts', 'release-public-keys.pem'), 'utf8');
  assert.ok(verifyEmbeddedPubkeys(scriptText, shippedTrustedPem).kids.length >= 1);
  const otherKey = makeRsaPair(3072);
  const otherEmbedded = embedReleasePubkey(otherKey.pubPem, scriptText, '');
  assert.throws(() => verifyEmbeddedPubkeys(otherEmbedded.script, embeddedTrusted.trustedPem), /not listed/);
});

async function startSignedHttpsFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-https-fixture-'));
  const caKey = path.join(dir, 'ca.key');
  const caPem = path.join(dir, 'ca.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', caKey, '-out', caPem,
    '-days', '1', '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
  ], { stdio: 'ignore' });

  const version = 'v2.6.3';
  const fileName = `ipanel-${version}-linux-amd64.tar.gz`;
  const pkgBytes = crypto.randomBytes(128 * 1024);
  const releaseKey = makeRsaPair(3072);
  const wrongKey = makeRsaPair(3072);
  const kidDer = crypto.createPublicKey(releaseKey.pubPem).export({ type: 'spki', format: 'der' });
  const kid = crypto.createHash('sha256').update(kidDer).digest('hex').slice(0, 16);

  const manifestObj = buildManifestObj(version, fileName, pkgBytes, kid, 50);
  const manifestRaw = serialize(manifestObj);
  const sig = signRaw(manifestRaw, releaseKey.privPem);
  const shaText = `${manifestObj.files[fileName].sha256}  ${fileName}\n`;

  const files = new Map([
    [`/releases/${version}/manifest.json`, manifestRaw],
    [`/releases/${version}/manifest.json.sig`, sig],
    [`/releases/${version}/${fileName}`, pkgBytes],
    [`/releases/${version}/${fileName}.sha256`, Buffer.from(shaText)],
  ]);

  const server = https.createServer({ key: fs.readFileSync(caKey), cert: fs.readFileSync(caPem) }, (req, res) => {
    const pathname = new URL(req.url, 'https://127.0.0.1').pathname;
    if (pathname === '/pages/releases.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(files.get('/pages/releases.json'));
      return;
    }
    const body = files.get(pathname);
    if (!body) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200);
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `https://127.0.0.1:${port}`;
  files.set('/pages/releases.json', Buffer.from(JSON.stringify({
    latest: version,
    releases: [{
      tagName: version,
      assets: [
        { name: fileName, url: `${base}/releases/${version}/${fileName}` },
        { name: 'manifest.json', url: `${base}/releases/${version}/manifest.json` },
        { name: 'manifest.json.sig', url: `${base}/releases/${version}/manifest.json.sig` },
      ],
    }],
  })));

  t.after(async () => {
    await new Promise((r) => { server.close(r); server.closeAllConnections?.(); });
    fs.rmSync(dir, { recursive: true, force: true });
  });

  return { base, caPem, version, fileName, pkgBytes, manifestRaw, sig, manifestObj, releaseKey, wrongKey, files };
}

test('try_signed_urls over local HTTPS enforces RSA signature, version, sha256/size and same origin', async (t) => {
  const fx = await startSignedHttpsFixture(t);
  const mUrl = `${fx.base}/releases/${fx.version}/manifest.json`;
  const sUrl = `${fx.base}/releases/${fx.version}/manifest.json.sig`;
  const pUrl = `${fx.base}/releases/${fx.version}/${fx.fileName}`;

  const runTry = (envOverrides = {}, extraSetup = '') => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-try-work-'));
    return runBash(
      `work="$1"; version="${fx.version}"; file="${fx.fileName}"; CURL_EXTRA_ARGS=(--cacert "${fx.caPem}" -sS); configure_curl_protocols; ${extraSetup}; try_signed_urls "${mUrl}" "${sUrl}" "${pUrl}"; test -f "$work/$file"`,
      [workDir],
      { ...envOverrides, TEST_RELEASE_PUB_PEM: fx.releaseKey.pubPem },
    ).then(
      (res) => ({ ok: true, ...res }),
      (err) => ({ ok: false, error: err, stderr: err.stderr }),
    ).finally(() => fs.rmSync(workDir, { recursive: true, force: true }));
  };

  const setPub = `EMBEDDED_RELEASE_PUBKEY_PEM="$TEST_RELEASE_PUB_PEM"`;

  const good = await runTry({}, setPub);
  assert.equal(good.ok, true, good.stderr);

  // 1. Unsigned package with valid .sha256 present is rejected in default enforce mode
  fx.files.delete(`/releases/${fx.version}/manifest.json`);
  const missingManifest = await runTry({}, setPub);
  assert.equal(missingManifest.ok, false);
  fx.files.set(`/releases/${fx.version}/manifest.json`, fx.manifestRaw);

  // 2. Tampered manifest rejected
  fx.files.set(`/releases/${fx.version}/manifest.json`, Buffer.concat([fx.manifestRaw, Buffer.from(' ')]));
  assert.equal((await runTry({}, setPub)).ok, false);
  fx.files.set(`/releases/${fx.version}/manifest.json`, fx.manifestRaw);

  // 3. Signature made by another key rejected
  fx.files.set(`/releases/${fx.version}/manifest.json.sig`, signRaw(fx.manifestRaw, fx.wrongKey.privPem));
  assert.equal((await runTry({}, setPub)).ok, false);
  fx.files.set(`/releases/${fx.version}/manifest.json.sig`, fx.sig);

  // 4. Package bytes replaced (or wrong size) rejected even with valid .sha256
  const origPkg = fx.files.get(`/releases/${fx.version}/${fx.fileName}`);
  fx.files.set(`/releases/${fx.version}/${fx.fileName}`, Buffer.from('evil bytes'));
  assert.equal((await runTry({}, setPub)).ok, false);
  fx.files.set(`/releases/${fx.version}/${fx.fileName}`, origPkg);

  // 5. Manifest version != requested version rejected even with valid signature for that manifest
  const otherVerObj = buildManifestObj('v9.9.9', fx.fileName, fx.pkgBytes, fx.manifestObj.kid, 51);
  const otherVerRaw = serialize(otherVerObj);
  fx.files.set(`/releases/${fx.version}/manifest.json`, otherVerRaw);
  fx.files.set(`/releases/${fx.version}/manifest.json.sig`, signRaw(otherVerRaw, fx.releaseKey.privPem));
  assert.equal((await runTry({}, setPub)).ok, false);
  fx.files.set(`/releases/${fx.version}/manifest.json`, fx.manifestRaw);
  fx.files.set(`/releases/${fx.version}/manifest.json.sig`, fx.sig);

  // 6. Embedded public key placeholder (no PEM) fails closed without throwing syntax error
  assert.equal((await runTry({}, '')).ok, false);

  // 7. Explicit warn escape uses .sha256 fallback and reports used_warn_mode=yes
  const warnWork = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-warn-work-'));
  const warnRes = await runBash(
    `work="$1"; version="${fx.version}"; file="${fx.fileName}"; CURL_EXTRA_ARGS=(--cacert "${fx.caPem}" -sS); configure_curl_protocols; try_signed_urls "${mUrl}" "${sUrl}" "${pUrl}"; printf 'WARN=%s\\n' "$used_warn_mode"`,
    [warnWork],
    { IPANEL_INSTALL_SIGNATURE_MODE: 'warn' },
  );
  assert.match(warnRes.stderr, /SECURITY WARN/);
  assert.match(warnRes.stdout, /WARN=yes/);
  fs.rmSync(warnWork, { recursive: true, force: true });

  // 8. Cross-origin releases.json (different port server) rejected by same_origin_dir
  const evilServer = https.createServer({ key: fs.readFileSync(fx.caPem.replace('ca.pem', 'ca.key')), cert: fs.readFileSync(fx.caPem) }, (req, res) => { res.writeHead(404); res.end(); });
  await new Promise((r) => evilServer.listen(0, '127.0.0.1', r));
  const evilPort = evilServer.address().port;
  t.after(() => new Promise((r) => { evilServer.close(r); evilServer.closeAllConnections?.(); }));

  const pagesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-pages-cross-'));
  const idxPath = path.join(pagesDir, 'releases.json');
  fs.writeFileSync(idxPath, JSON.stringify({
    releases: [{
      tagName: fx.version,
      assets: [
        { name: fx.fileName, url: `https://127.0.0.1:${evilPort}/releases/${fx.version}/${fx.fileName}` },
        { name: 'manifest.json', url: mUrl },
        { name: 'manifest.json.sig', url: sUrl },
      ],
    }],
  }));
  await assert.rejects(runBash(`
    urls=$(resolve_pages_asset_urls "$1" "${fx.version}" "${fx.fileName}" manifest.json manifest.json.sig)
    IFS=$'\\t' read -r pu mu su <<< "$urls"
    same_origin_dir "$pu" "$mu" "$su"
  `, [idxPath]));
  fs.rmSync(pagesDir, { recursive: true, force: true });

  // HTTP URL rejected by try_signed_urls without insecure flag
  await assert.rejects(runBash(`
    work=$(mktemp -d); version="${fx.version}"; file="${fx.fileName}"
    trap 'rm -rf "$work"' EXIT
    try_signed_urls "http://127.0.0.1:1/manifest.json" "http://127.0.0.1:1/manifest.json.sig" "http://127.0.0.1:1/a.tar.gz"
  `), /Command failed/);
});

test('base sources: RustFS-style dir layout installs signed package, rejects tampering, falls back to next source', async (t) => {
  const version = 'v2.6.3';
  const fileName = `ipanel-${version}-linux-amd64.tar.gz`;
  const pkgBytes = crypto.randomBytes(64 * 1024);
  const releaseKey = makeRsaPair(3072);
  const wrongKey = makeRsaPair(3072);
  const kidDer = crypto.createPublicKey(releaseKey.pubPem).export({ type: 'spki', format: 'der' });
  const kid = crypto.createHash('sha256').update(kidDer).digest('hex').slice(0, 16);
  const manifestRaw = serialize(buildManifestObj(version, fileName, pkgBytes, kid, 60));
  const sig = signRaw(manifestRaw, releaseKey.privPem);
  const prefix = `/releases/${version}`;
  const goodFiles = new Map([
    [`${prefix}/manifest.json`, manifestRaw],
    [`${prefix}/manifest.json.sig`, sig],
    [`${prefix}/${fileName}`, pkgBytes],
  ]);

  const servers = [];
  t.after(async () => {
    for (const s of servers) await new Promise((r) => { s.close(r); s.closeAllConnections?.(); });
  });
  const startServer = async (handler) => {
    const server = http.createServer(handler);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    servers.push(server);
    return `http://127.0.0.1:${server.address().port}`;
  };
  const serveMap = (map) => (req, res) => {
    const body = map.get(new URL(req.url, 'http://127.0.0.1').pathname);
    if (!body) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    res.writeHead(200);
    res.end(body);
  };

  // Intranet RustFS-style source: <base>/releases/<ver>/... dir layout, no releases.json
  const rustfsFiles = new Map(goodFiles);
  const rustfsBase = await startServer(serveMap(rustfsFiles));

  // Loopback HTTP stands in for the trusted intranet origin; insecure env is
  // required because 127.0.0.1 is not the exact livebook origin.
  const env = { IPANEL_ALLOW_INSECURE_HTTP: '1', TEST_RELEASE_PUB_PEM: releaseKey.pubPem };
  const runSource = (setup) => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-http-work-'));
    return runBash(
      `work="$1"; version="${version}"; file="${fileName}"; CURL_EXTRA_ARGS=(-sS); configure_curl_protocols; EMBEDDED_RELEASE_PUBKEY_PEM="$TEST_RELEASE_PUB_PEM"; ${setup}; test -f "$work/$file"`,
      [workDir],
      env,
    ).then(
      (res) => ({ ok: true, ...res }),
      (err) => ({ ok: false, stderr: err.stderr }),
    ).finally(() => fs.rmSync(workDir, { recursive: true, force: true }));
  };

  // 1. Positive: dir-style base serves manifest/sig/pkg directly, no releases.json needed
  const good = await runSource(`try_base_source "${rustfsBase}" 1`);
  assert.equal(good.ok, true, good.stderr);

  // 2. Tampered signature rejected and nothing installed
  rustfsFiles.set(`${prefix}/manifest.json.sig`, signRaw(manifestRaw, wrongKey.privPem));
  assert.equal((await runSource(`try_base_source "${rustfsBase}" 1`)).ok, false);
  rustfsFiles.set(`${prefix}/manifest.json.sig`, sig);

  // 3. Intranet dir source missing its manifest (and without releases.json)
  //    falls back to the next source, whose Pages-style releases.json points
  //    at the asset host serving the signed triple.
  rustfsFiles.delete(`${prefix}/manifest.json`);
  const assetBase = await startServer(serveMap(goodFiles));
  const pagesJson = Buffer.from(JSON.stringify({
    latest: version,
    releases: [{
      tagName: version,
      assets: [
        { name: fileName, url: `${assetBase}${prefix}/${fileName}` },
        { name: 'manifest.json', url: `${assetBase}${prefix}/manifest.json` },
        { name: 'manifest.json.sig', url: `${assetBase}${prefix}/manifest.json.sig` },
      ],
    }],
  }));
  const pagesBase = await startServer((req, res) => {
    if (new URL(req.url, 'http://127.0.0.1').pathname === '/releases.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(pagesJson);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  const directFail = await runSource(`try_base_source "${rustfsBase}" 1`);
  assert.equal(directFail.ok, false, 'dir source without manifest must fail');

  const fallback = await runSource(
    `try_base_source "${rustfsBase}" 1 || try_base_source "${pagesBase}" 2`,
  );
  assert.equal(fallback.ok, true, fallback.stderr);

  // 4. Fallback releases.json with a tampered manifest on the asset host is still rejected
  const tamperedFiles = new Map(goodFiles);
  tamperedFiles.set(`${prefix}/manifest.json`, Buffer.concat([manifestRaw, Buffer.from(' ')]));
  const badAssetBase = await startServer(serveMap(tamperedFiles));
  const badPagesJson = Buffer.from(JSON.stringify({
    latest: version,
    releases: [{
      tagName: version,
      assets: [
        { name: fileName, url: `${badAssetBase}${prefix}/${fileName}` },
        { name: 'manifest.json', url: `${badAssetBase}${prefix}/manifest.json` },
        { name: 'manifest.json.sig', url: `${badAssetBase}${prefix}/manifest.json.sig` },
      ],
    }],
  }));
  const badPagesBase = await startServer((req, res) => {
    if (new URL(req.url, 'http://127.0.0.1').pathname === '/releases.json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(badPagesJson);
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });
  const tampered = await runSource(
    `try_base_source "${rustfsBase}" 1 || try_base_source "${badPagesBase}" 2`,
  );
  assert.equal(tampered.ok, false, 'tampered manifest on fallback source must be rejected');
});
