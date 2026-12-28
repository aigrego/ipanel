import type { GitHubReleaseInput, ReleaseEntry } from '../types.ts';

export const DEFAULT_PAGES_BASE = 'https://aigrego.github.io/ipanel';
export const DEFAULT_GITHUB_REPO = 'aigrego/ipanel';
export const VERSION_TAG_RE = /^v[0-9][a-zA-Z0-9._-]*$/;
const ASSET_NAME_RE = /^ipanel-v[0-9][a-zA-Z0-9._-]*-linux-(amd64|arm64)\.tar\.gz(\.sha256)?$/;

export function normalizeReleases(raw: GitHubReleaseInput[], downloadBase?: string): ReleaseEntry[] {
  const fallbackBase = (downloadBase || '').replace(/\/+$/, '');
  const result: ReleaseEntry[] = [];
  for (const item of raw || []) {
    if (!item || item.draft) continue;
    const tagName = (item.tag_name || '').trim();
    if (!VERSION_TAG_RE.test(tagName)) continue;
    const assets = (Array.isArray(item.assets) ? item.assets : [])
      .filter((a) => a && typeof a.name === 'string' && ASSET_NAME_RE.test(a.name))
      .map((a) => ({
        name: a.name as string,
        size: typeof a.size === 'number' ? a.size : 0,
        url:
          typeof a.browser_download_url === 'string' && a.browser_download_url
            ? a.browser_download_url
            : fallbackBase
              ? `${fallbackBase}/${encodeURIComponent(tagName)}/${encodeURIComponent(a.name as string)}`
              : '',
      }))
      .sort((a, b) => Number(a.name.endsWith('.sha256')) - Number(b.name.endsWith('.sha256')));
    result.push({
      tagName,
      name: item.name || `iPanel ${tagName}`,
      prerelease: Boolean(item.prerelease),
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
  return '';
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
  if (!version) {
    return `sudo bash -c "$(curl -fsSL ${base}/quick_start.sh)"`;
  }
  if (!VERSION_TAG_RE.test(version)) {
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
