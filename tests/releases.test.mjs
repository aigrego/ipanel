import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeReleases,
  pickLatestVersion,
  pickDisplayedReleases,
  buildInstallCommand,
  formatBytes,
  formatDate,
} from '../src/utils/releases.ts';

test('normalizeReleases filters drafts, non-version tags and non-installer assets', () => {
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
      tag_name: 'v2.6.2-rc.40',
      name: 'iPanel v2.6.2-rc.40',
      draft: false,
      prerelease: false,
      published_at: '2026-12-27T02:03:04Z',
      body: '## 新功能\n- feat: demo',
      html_url: 'https://github.com/aigrego/ipanel/releases/tag/v2.6.2-rc.40',
      assets: [
        { name: 'ipanel-v2.6.2-rc.40-linux-amd64.tar.gz.sha256', size: 90, browser_download_url: 'https://example.com/a.sha256' },
        { name: 'ipanel-v2.6.2-rc.40-linux-amd64.tar.gz', size: 1024, browser_download_url: 'https://example.com/a.tar.gz' },
        { name: 'lang.tar.gz', size: 500, browser_download_url: 'https://example.com/lang.tar.gz' },
        { name: 'random.txt', size: 10, browser_download_url: 'https://example.com/random.txt' },
      ],
    },
  ];
  const list = normalizeReleases(raw);
  assert.equal(list.length, 1);
  assert.equal(list[0].tagName, 'v2.6.2-rc.40');
  assert.deepEqual(
    list[0].assets.map((a) => a.name),
    ['ipanel-v2.6.2-rc.40-linux-amd64.tar.gz', 'ipanel-v2.6.2-rc.40-linux-amd64.tar.gz.sha256'],
  );
  assert.equal(pickLatestVersion(list), 'v2.6.2-rc.40');
});

test('pickLatestVersion skips prerelease entries', () => {
  const list = normalizeReleases([
    { tag_name: 'v2.7.0-beta.1', prerelease: true },
    { tag_name: 'v2.6.2-rc.40', prerelease: false },
  ]);
  assert.equal(list.length, 2);
  assert.equal(pickLatestVersion(list), 'v2.6.2-rc.40');
  assert.equal(pickLatestVersion([]), '');
});

test('pickDisplayedReleases returns only the latest release card', () => {
  const list = normalizeReleases([
    { tag_name: 'v2.6.2-rc.46', prerelease: false, published_at: '2026-12-27T02:00:00Z' },
    { tag_name: 'v2.6.2-rc.47', prerelease: false, published_at: '2026-12-28T02:00:00Z' },
    { tag_name: 'v2.6.2-rc.44', prerelease: false, published_at: '2026-12-26T02:00:00Z' },
  ]);
  const shown = pickDisplayedReleases(list, 'v2.6.2-rc.47');
  assert.equal(shown.length, 1);
  assert.equal(shown[0].tagName, 'v2.6.2-rc.47');
  assert.deepEqual(pickDisplayedReleases(list, 'v9.9.9-missing'), [list[0]]);
  assert.deepEqual(pickDisplayedReleases([], 'v2.6.2-rc.47'), []);
});

test('buildInstallCommand produces safe interactive commands', () => {
  assert.equal(
    buildInstallCommand('https://aigrego.github.io/ipanel/'),
    'sudo bash -c "$(curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh)"',
  );
  assert.equal(
    buildInstallCommand('https://aigrego.github.io/ipanel', 'v2.6.2-rc.40'),
    'curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh -o /tmp/ipanel-install.sh && sudo bash /tmp/ipanel-install.sh v2.6.2-rc.40',
  );
  assert.throws(() => buildInstallCommand('https://example.com', 'v1.0.0; rm -rf /'), /Invalid version tag/);
});

test('format helpers', () => {
  assert.equal(formatBytes(1024 * 1024 * 80), '80.0 MB');
  assert.equal(formatDate('2026-12-27T02:03:04Z'), '2026-12-27');
});
