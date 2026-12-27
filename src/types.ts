export interface ReleaseAssetItem {
  name: string;
  size: number;
  url: string;
}

export interface ReleaseEntry {
  tagName: string;
  name: string;
  prerelease: boolean;
  publishedAt: string;
  body: string;
  htmlUrl: string;
  assets: ReleaseAssetItem[];
}

export interface ReleasesSnapshot {
  generatedAt: string;
  latest: string;
  releases: ReleaseEntry[];
}

export interface GitHubAssetInput {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

export interface GitHubReleaseInput {
  tag_name?: string;
  name?: string | null;
  draft?: boolean;
  prerelease?: boolean;
  published_at?: string | null;
  created_at?: string | null;
  body?: string | null;
  html_url?: string;
  assets?: GitHubAssetInput[];
}
