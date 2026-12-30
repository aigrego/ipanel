import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeReleases,
  pickLatestVersion,
  pickDisplayedReleases,
  buildInstallCommand,
  isPrereleaseTag,
  formatBytes,
  formatDate,
} from '../src/utils/releases.ts';

test('normalizeReleases filters drafts, non-version tags and non-installer assets, allows manifest', () => {
  const raw = [
    {
      tag_name: 'geoip',
      draft: false,
      prerelease: false,
      assets: [{ name: 'GeoIP.mmdb', size: 123, browser_download_url: 'https://example.com/geoip' }],
    },
    {
      tag_name: 'v2.6.2-rc.41',
      draft: true,
      prerelease: false,
      assets: [],
    },
    {
      tag_name: 'v2.6.3',
      name: 'iPanel v2.6.3',
      draft: false,
      prerelease: false,
      published_at: '2026-12-27T02:03:04Z',
      body: '## 新功能\n- feat: demo',
      html_url: 'https://github.com/aigrego/ipanel/releases/tag/v2.6.3',
      assets: [
        { name: 'manifest.json.sig', size: 512, browser_download_url: 'https://example.com/manifest.json.sig' },
        { name: 'manifest.json', size: 600, browser_download_url: 'https://example.com/manifest.json' },
        { name: 'ipanel-v2.6.3-linux-amd64.tar.gz.sha256', size: 90, browser_download_url: 'https://example.com/a.sha256' },
        { name: 'ipanel-v2.6.3-linux-amd64.tar.gz', size: 1024, browser_download_url: 'https://example.com/a.tar.gz' },
        { name: 'ipanel-v2.6.3-linux-arm64.tar.gz', size: 1024, browser_download_url: 'http://example.com/arm.tar.gz' },
        { name: 'ipanel-v2.6.3-linux-amd64.tar.gz', size: 1, browser_download_url: 'https://evil.example/a b.tar.gz' },
        { name: 'lang.tar.gz', size: 500, browser_download_url: 'https://example.com/lang.tar.gz' },
        { name: 'random.txt', size: 10, browser_download_url: 'https://example.com/random.txt' },
      ],
    },
  ];
  const list = normalizeReleases(raw);
  assert.equal(list.length, 1);
  assert.equal(list[0].tagName, 'v2.6.3');
  assert.deepEqual(
    list[0].assets.map((a) => a.name),
    ['ipanel-v2.6.3-linux-amd64.tar.gz', 'ipanel-v2.6.3-linux-amd64.tar.gz.sha256', 'manifest.json', 'manifest.json.sig'],
  );
  assert.ok(list[0].assets.every((a) => a.url.startsWith('https://')));
  assert.equal(pickLatestVersion(list), 'v2.6.3');
});

test('prerelease tag is forced true even when GitHub API has prerelease=false', () => {
  const list = normalizeReleases([
    { tag_name: 'v2.7.0-beta.1', prerelease: true },
    { tag_name: 'v2.6.2-rc.51', prerelease: false },
    { tag_name: 'v2.6.2-rc.40', prerelease: false },
    { tag_name: 'v2.6.1', prerelease: false },
  ]);
  assert.equal(list.length, 4);
  assert.equal(list[1].prerelease, true);
  assert.equal(list[2].prerelease, true);
  assert.equal(pickLatestVersion(list), 'v2.6.1');
  assert.equal(isPrereleaseTag('v2.6.2-RC.1'), true);
  assert.equal(isPrereleaseTag('v2.6.3'), false);
  assert.equal(pickLatestVersion([]), '');
  assert.equal(
    pickLatestVersion(normalizeReleases([{ tag_name: 'v2.6.2-rc.51', prerelease: false }, { tag_name: 'v2.6.2-rc.50', prerelease: true }])),
    'v2.6.2-rc.51',
  );
  assert.equal(normalizeReleases([{ tag_name: 'v1..2', prerelease: false }]).length, 0);
});

test('non-https and credential-bearing asset URLs are filtered out', () => {
  const list = normalizeReleases([
    {
      tag_name: 'v2.6.3',
      prerelease: false,
      assets: [
        { name: 'manifest.json', size: 1, browser_download_url: 'http://github.com/manifest.json' },
        { name: 'manifest.json.sig', size: 1, browser_download_url: 'https://user:pass@github.com/manifest.json.sig' },
        { name: 'ipanel-v2.6.3-linux-amd64.tar.gz', size: 1, browser_download_url: 'https://github.com/ok.tar.gz' },
      ],
    },
  ]);
  assert.deepEqual(list[0].assets.map((a) => a.name), ['ipanel-v2.6.3-linux-amd64.tar.gz']);
});

test('pickDisplayedReleases returns only the latest release card', () => {
  const list = normalizeReleases([
    { tag_name: 'v2.6.3', prerelease: false, published_at: '2026-12-27T02:00:00Z' },
    { tag_name: 'v2.6.4', prerelease: false, published_at: '2026-12-28T02:00:00Z' },
    { tag_name: 'v2.6.1', prerelease: false, published_at: '2026-12-26T02:00:00Z' },
  ]);
  const shown = pickDisplayedReleases(list, 'v2.6.4');
  assert.equal(shown.length, 1);
  assert.equal(shown[0].tagName, 'v2.6.4');
  assert.deepEqual(pickDisplayedReleases(list, 'v9.9.9-missing'), [list[0]]);
  assert.deepEqual(pickDisplayedReleases([], 'v2.6.4'), []);
});

test('buildInstallCommand produces safe two-step interactive commands', () => {
  assert.equal(
    buildInstallCommand('https://aigrego.github.io/ipanel/'),
    'curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh -o /tmp/ipanel-install.sh && sudo bash /tmp/ipanel-install.sh',
  );
  assert.equal(
    buildInstallCommand('https://aigrego.github.io/ipanel', 'v2.6.3'),
    'curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh -o /tmp/ipanel-install.sh && sudo bash /tmp/ipanel-install.sh v2.6.3',
  );
  assert.throws(() => buildInstallCommand('https://example.com', 'v1.0.0; rm -rf /'), /Invalid version tag/);
  assert.throws(() => buildInstallCommand('https://example.com', 'v1.0..0'), /Invalid version tag/);
  assert.throws(() => buildInstallCommand('http://example.com', 'v1.0.0'), /Invalid pages base URL/);
});

test('format helpers', () => {
  assert.equal(formatBytes(1024 * 1024 * 80), '80.0 MB');
  assert.equal(formatDate('2026-12-27T02:03:04Z'), '2026-12-27');
});
