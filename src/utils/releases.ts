import type { GitHubReleaseInput, ReleaseEntry } from '../types.ts';

export const DEFAULT_PAGES_BASE = 'https://aigrego.github.io/ipanel';
export const DEFAULT_GITHUB_REPO = 'aigrego/ipanel';
export const VERSION_TAG_RE = /^v[0-9][a-zA-Z0-9._-]{0,63}$/;
export const ASSET_NAME_RE =
  /^(?:ipanel-v[0-9][a-zA-Z0-9._-]*-linux-(?:amd64|arm64)\.tar\.gz(?:\.sha256)?|manifest\.json(?:\.sig)?)$/;

export function isValidReleaseTag(tag: string): boolean {
  return VERSION_TAG_RE.test(tag) && !tag.includes('..');
}

export function isPrereleaseTag(tag: string): boolean {
  return /-(alpha|beta|rc)/i.test(tag);
}

function isSafeHttpsAssetUrl(url: string): boolean {
  if (!url || !url.startsWith('https://') || /[\s\x00-\x1f\x7f]/.test(url)) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && !u.username && !u.password && Boolean(u.hostname);
  } catch {
    return false;
  }
}

function assetSortRank(name: string): number {
  if (name.endsWith('.tar.gz.sha256')) return 1;
  if (name.endsWith('.tar.gz')) return 0;
  if (name === 'manifest.json') return 2;
  return 3;
}

export function normalizeReleases(raw: GitHubReleaseInput[], downloadBase?: string): ReleaseEntry[] {
  const fallbackBase = (downloadBase || '').replace(/\/+$/, '');
  const result: ReleaseEntry[] = [];
  for (const item of raw || []) {
    if (!item || item.draft) continue;
    const tagName = (item.tag_name || '').trim();
    if (!isValidReleaseTag(tagName)) continue;
    const assets = (Array.isArray(item.assets) ? item.assets : [])
      .filter((a) => a && typeof a.name === 'string' && ASSET_NAME_RE.test(a.name) && !a.name.includes('..'))
      .map((a) => ({
        name: a.name as string,
        size: typeof a.size === 'number' ? a.size : 0,
        url:
          typeof a.browser_download_url === 'string' && a.browser_download_url
            ? a.browser_download_url.trim()
            : fallbackBase
              ? `${fallbackBase}/${encodeURIComponent(tagName)}/${encodeURIComponent(a.name as string)}`
              : '',
      }))
      .filter((a) => isSafeHttpsAssetUrl(a.url))
      .sort((a, b) => assetSortRank(a.name) - assetSortRank(b.name));
    result.push({
      tagName,
      name: item.name || `iPanel ${tagName}`,
      prerelease: Boolean(item.prerelease) || isPrereleaseTag(tagName),
      publishedAt: item.published_at || item.created_at || '',
      body: item.body || '',
      htmlUrl: item.html_url || '',
      assets,
    });
  }
  return result;
}

export function pickLatestVersion(releases: ReleaseEntry[]): string {
  for (const item of releases || []) {
    if (!item.prerelease) return item.tagName;
  }
  return releases && releases.length > 0 ? releases[0].tagName : '';
}

export function pickDisplayedReleases(releases: ReleaseEntry[], latest: string): ReleaseEntry[] {
  const list = releases || [];
  if (latest) {
    const hit = list.find((item) => item.tagName === latest);
    if (hit) return [hit];
  }
  return list.length > 0 ? [list[0]] : [];
}

export function buildInstallCommand(pagesBase: string, version?: string): string {
  const base = pagesBase.replace(/\/+$/, '');
  if (!/^https:\/\/[a-zA-Z0-9._:-]+(\/[a-zA-Z0-9._/-]*)?$/.test(base)) {
    throw new Error(`Invalid pages base URL: ${pagesBase}`);
  }
  if (!version) {
    return `curl -fsSL ${base}/quick_start.sh -o /tmp/ipanel-install.sh && sudo bash /tmp/ipanel-install.sh`;
  }
  if (!isValidReleaseTag(version)) {
    throw new Error(`Invalid version tag: ${version}`);
  }
  return `curl -fsSL ${base}/quick_start.sh -o /tmp/ipanel-install.sh && sudo bash /tmp/ipanel-install.sh ${version}`;
}

export function formatBytes(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}
