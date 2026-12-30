import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { parseReleaseCounts, formatUtcDateTime } from '../scripts/generate-release-meta.mjs';

const execFileAsync = promisify(execFile);
const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/generate-release-meta.mjs');

test('parseReleaseCounts counts list items by section', () => {
  const md = [
    '## 新功能',
    '- feat(core): a',
    '- feat(agent): b',
    '',
    '## 优化改进',
    '- perf(ui): c',
    '',
    '## 问题修复',
    '- fix(website): d',
    '备注：以上修复均已完成回归验证。',
  ].join('\n');
  const counts = parseReleaseCounts(md);
  assert.equal(counts.newCount, 2);
  assert.equal(counts.optimizationCount, 1);
  assert.equal(counts.fixCount, 1);
  assert.deepEqual(parseReleaseCounts(''), { newCount: 0, optimizationCount: 0, fixCount: 0 });
  assert.equal(formatUtcDateTime('2026-12-27T02:03:04Z'), '2026-12-27 02:03:04');
});

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function runScript(env, cwd) {
  return execFileAsync(process.execPath, [scriptPath], {
    cwd,
    env: { ...process.env, GITHUB_TOKEN: '', ...env },
  });
}

test('generate-release-meta writes snapshot, latest and changelog', async () => {
  const releases = [
    {
      tag_name: 'geoip',
      draft: false,
      prerelease: false,
      published_at: '2026-12-01T00:00:00Z',
      body: '',
      assets: [{ name: 'GeoIP.mmdb', size: 10, browser_download_url: 'https://example.com/GeoIP.mmdb' }],
    },
    {
      tag_name: 'v2.6.2-rc.40',
      name: 'iPanel v2.6.2-rc.40',
      draft: false,
      prerelease: false,
      published_at: '2026-12-27T02:03:04Z',
      html_url: 'https://github.com/aigrego/ipanel/releases/tag/v2.6.2-rc.40',
      body: '## 新功能\n- feat: rc should be filtered out\n',
      assets: [
        { name: 'ipanel-v2.6.2-rc.40-linux-amd64.tar.gz', size: 2048, browser_download_url: 'https://example.com/pkg-rc.tar.gz' },
      ],
    },
    {
      tag_name: 'v2.6.1',
      name: 'iPanel v2.6.1',
      draft: false,
      prerelease: false,
      published_at: '2026-12-20T02:03:04Z',
      html_url: 'https://github.com/aigrego/ipanel/releases/tag/v2.6.1',
      body: '## 新功能\n- feat: one\n\n## 问题修复\n- fix: two\n- fix: three\n',
      assets: [
        { name: 'ipanel-v2.6.1-linux-amd64.tar.gz', size: 2048, browser_download_url: 'https://example.com/pkg.tar.gz' },
        { name: 'manifest.json', size: 500, browser_download_url: 'https://example.com/manifest.json' },
        { name: 'manifest.json.sig', size: 512, browser_download_url: 'https://example.com/manifest.json.sig' },
      ],
    },
    {
      tag_name: 'v2.6.2-rc.39',
      draft: true,
      prerelease: false,
      published_at: null,
      body: '',
      assets: [],
    },
  ];

  await withServer(
    (req, res) => {
      if (req.url.startsWith('/repos/aigrego/ipanel/releases')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(releases));
        return;
      }
      res.writeHead(404);
      res.end();
    },
    async (base) => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-meta-test-'));
      try {
        await runScript({ GITHUB_API_URL: base, SITE_DIST: tmp }, tmp);
        assert.equal(fs.readFileSync(path.join(tmp, 'latest'), 'utf8'), 'v2.6.1\n');
        const snapshot = JSON.parse(fs.readFileSync(path.join(tmp, 'releases.json'), 'utf8'));
        assert.equal(snapshot.latest, 'v2.6.1');
        assert.equal(snapshot.releases.length, 2);
        assert.equal(snapshot.releases[0].prerelease, true);
        assert.equal(snapshot.releases[1].assets.length, 3);

        const changelog = JSON.parse(fs.readFileSync(path.join(tmp, 'changelog.json'), 'utf8'));
        assert.equal(changelog.length, 1);
        assert.deepEqual(changelog[0], {
          version: 'v2.6.1',
          createdAt: '2026-12-20 02:03:04',
          content: '## 新功能\n- feat: one\n\n## 问题修复\n- fix: two\n- fix: three\n',
          newCount: 1,
          optimizationCount: 0,
          fixCount: 2,
        });
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    },
  );
});

test('generate-release-meta handles empty releases and fails on API errors', async () => {
  await withServer(
    (req, res) => {
      if (req.url.includes('/error')) {
        res.writeHead(500);
        res.end('boom');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('[]');
    },
    async (base) => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ipanel-meta-empty-'));
      try {
        await runScript({ GITHUB_API_URL: base, SITE_DIST: tmp }, tmp);
        assert.equal(fs.readFileSync(path.join(tmp, 'latest'), 'utf8'), '');
        const snapshot = JSON.parse(fs.readFileSync(path.join(tmp, 'releases.json'), 'utf8'));
        assert.deepEqual(snapshot.releases, []);
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, 'changelog.json'), 'utf8')), []);

        await assert.rejects(
          runScript({ GITHUB_API_URL: `${base}/error`, SITE_DIST: tmp }, tmp),
          /Command failed/,
        );
      } finally {
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    },
  );
});
