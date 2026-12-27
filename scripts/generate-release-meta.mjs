#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { normalizeReleases, pickLatestVersion } from '../src/utils/releases.ts';

export function parseReleaseCounts(markdown) {
  const counts = { newCount: 0, optimizationCount: 0, fixCount: 0 };
  let section = null;
  for (const line of String(markdown || '').split(/\r?\n/)) {
    const h2 = line.match(/^##\s+(.+?)\s*#*\s*$/);
    if (h2) {
      const title = h2[1];
      if (/新功能|features?/i.test(title)) section = 'new';
      else if (/优化改进|优化|improvements?|optimizations?/i.test(title)) section = 'optimization';
      else if (/问题修复|修复|fixes?/i.test(title)) section = 'fix';
      else section = null;
      continue;
    }
    if (section && /^\s*[-*]\s+\S/.test(line)) {
      if (section === 'new') counts.newCount += 1;
      else if (section === 'optimization') counts.optimizationCount += 1;
      else counts.fixCount += 1;
    }
  }
  return counts;
}

export function formatUtcDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

async function fetchAllReleases(apiUrl, repo, token) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'ipanel-site-release-meta',
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const all = [];
  for (let page = 1; page <= 5; page += 1) {
    const url = `${apiUrl}/repos/${repo}/releases?per_page=100&page=${page}`;
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 300);
      throw new Error(`GitHub API GET releases failed: HTTP ${res.status} ${detail}`);
    }
    const items = await res.json();
    if (!Array.isArray(items)) {
      throw new Error('GitHub API GET releases returned non-array payload');
    }
    all.push(...items);
    if (items.length < 100) break;
  }
  return all;
}

export async function main() {
  const apiUrl = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
  const repo = process.env.GITHUB_REPO || 'aigrego/ipanel';
  const token = process.env.GITHUB_TOKEN || '';
  const defaultDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
  const dist = process.env.SITE_DIST || defaultDist;

  const raw = await fetchAllReleases(apiUrl, repo, token);
  const releases = normalizeReleases(raw);
  const latest = pickLatestVersion(releases);

  const snapshot = {
    generatedAt: new Date().toISOString(),
    latest,
    releases,
  };
  const changelog = releases
    .filter((item) => !item.prerelease)
    .map((item) => ({
      version: item.tagName,
      createdAt: formatUtcDateTime(item.publishedAt),
      content: item.body,
      ...parseReleaseCounts(item.body),
    }));

  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'releases.json'), `${JSON.stringify(snapshot, null, 2)}\n`);
  fs.writeFileSync(path.join(dist, 'changelog.json'), `${JSON.stringify(changelog, null, 2)}\n`);
  fs.writeFileSync(path.join(dist, 'latest'), latest ? `${latest}\n` : '');
  console.log(`Generated release metadata in ${dist}: ${releases.length} releases, latest=${latest || '(none)'}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
