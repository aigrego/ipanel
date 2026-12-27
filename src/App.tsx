import { useEffect, useState } from 'react';
import type { GitHubReleaseInput, ReleaseEntry, ReleasesSnapshot } from './types';
import { DEFAULT_GITHUB_REPO, normalizeReleases, pickLatestVersion } from './utils/releases';
import InstallSection from './components/InstallSection';
import VersionsSection from './components/VersionsSection';
import { FaqSection, FeaturesSection, Footer, GuideSection, Hero } from './components/StaticSections';

const CACHE_KEY = 'ipanel:releases-cache:v1';

interface CachedState {
  latest: string;
  releases: ReleaseEntry[];
}

function readCache(): CachedState | null {
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedState;
    if (!parsed || !Array.isArray(parsed.releases)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export default function App() {
  const [releases, setReleases] = useState<ReleaseEntry[]>([]);
  const [latest, setLatest] = useState('');
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      try {
        const res = await fetch(`${import.meta.env.BASE_URL}releases.json`, { cache: 'no-cache' });
        if (res.ok) {
          const snap = (await res.json()) as ReleasesSnapshot;
          if (!cancelled && Array.isArray(snap.releases)) {
            setReleases(snap.releases);
            setLatest(snap.latest || pickLatestVersion(snap.releases));
            setLoaded(true);
          }
        }
      } catch {
        // 快照不可用时继续尝试缓存与 API
      }

      if (!cancelled) {
        const cached = readCache();
        if (cached && cached.releases.length > 0) {
          setReleases((prev) => (prev.length > 0 ? prev : cached.releases));
          setLatest((prev) => prev || cached.latest);
          setLoaded(true);
        }
      }

      try {
        const res = await fetch(`https://api.github.com/repos/${DEFAULT_GITHUB_REPO}/releases?per_page=30`, {
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!res.ok) return;
        const raw = (await res.json()) as GitHubReleaseInput[];
        if (!Array.isArray(raw)) return;
        const list = normalizeReleases(raw);
        const nextLatest = pickLatestVersion(list);
        if (!cancelled) {
          setReleases(list);
          setLatest(nextLatest);
          setLoaded(true);
          try {
            window.localStorage.setItem(CACHE_KEY, JSON.stringify({ latest: nextLatest, releases: list } satisfies CachedState));
          } catch {
            // 存储空间不可用时忽略缓存写入失败
          }
        }
      } catch {
        // GitHub API 限流或网络不可达时保留快照/缓存数据
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <>
      <header>
        <div className="logo">
          <svg width="34" height="34" viewBox="0 0 33 33" aria-hidden="true">
            <path fill="#2856e5" fillRule="evenodd" d="M16 1 30 9v15l-14 8L2 24V9zm0 3L5 11v11l11 6.5L27 22V11zm-2 10h4v10h-4zm0-6h4v4h-4z" />
          </svg>
          iPanel
        </div>
        <nav>
          <a href="#features">核心功能</a>
          <a href="#install">安装</a>
          <a href="#versions">版本下载</a>
          <a href="#guide">使用指南</a>
          <a href="#faq">常见问题</a>
        </nav>
      </header>
      <main>
        <Hero />
        <InstallSection latest={latest} />
        <VersionsSection releases={releases} latest={latest} loaded={loaded} />
        <FeaturesSection />
        <GuideSection />
        <FaqSection />
      </main>
      <Footer />
    </>
  );
}
