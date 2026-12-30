import { useState } from 'react';
import type { ReleaseEntry } from '../types';
import { buildInstallCommand, formatBytes, formatDate, pickDisplayedReleases } from '../utils/releases';
import { resolvePagesBase } from '../utils/browser';
import ReleaseNotes from './ReleaseNotes';

interface Props {
  releases: ReleaseEntry[];
  latest: string;
  loaded: boolean;
}

export default function VersionsSection({ releases, latest, loaded }: Props) {
  const pagesBase = resolvePagesBase();
  const [copiedTag, setCopiedTag] = useState('');
  const items = pickDisplayedReleases(releases, latest);

  const copyVersion = async (tagName: string) => {
    try {
      await navigator.clipboard.writeText(buildInstallCommand(pagesBase, tagName));
      setCopiedTag(tagName);
      setTimeout(() => setCopiedTag(''), 2500);
    } catch {
      setCopiedTag('');
    }
  };

  return (
    <section id="versions">
      <div className="versions-head">
        <div>
          <div className="label">RELEASES</div>
          <h2>最新版本下载</h2>
          <p className="muted">安装包托管于 GitHub Releases；标有“含签名清单”的版本附带 manifest.json，安装/升级时由客户端用内嵌公钥验签（前端展示不作信任依据）。</p>
        </div>
        <a href="https://github.com/aigrego/ipanel/releases">在 GitHub 查看全部版本 ↗</a>
      </div>

      {items.length === 0 ? (
        <div className="empty-box">
          <p>{loaded ? '首个 GitHub Release 尚未发布，发布后会自动显示在这里。' : '正在加载版本记录...'}</p>
          <p className="muted">
            你也可以前往 <a href="https://github.com/aigrego/ipanel/releases">GitHub Releases</a> 查看发布动态。
          </p>
        </div>
      ) : (
        <div className="version-list">
          {items.map((item) => {
            const archive = item.assets.find((a) => a.name.endsWith('.tar.gz'));
            const checksum = item.assets.find((a) => a.name.endsWith('.sha256'));
            return (
              <article key={item.tagName} className="version-card">
                <div className="version-top">
                  <div className="version-title">
                    <h3>{item.tagName}</h3>
                    {item.tagName === latest && <span className="badge badge-latest">最新推荐</span>}
                    {item.prerelease && <span className="badge badge-pre">预发布</span>}
                    {item.assets.some((a) => a.name === 'manifest.json') && (
                      <span className="badge badge-latest" title="附带签名清单，客户端安装或升级时会验证 RSA 签名">含签名清单</span>
                    )}
                    {item.publishedAt && <span className="muted">{formatDate(item.publishedAt)}</span>}
                  </div>
                </div>
                <div className="version-actions">
                  {archive && (
                    <a className="cta btn-sm" href={archive.url}>
                      下载安装包{formatBytes(archive.size) ? `（${formatBytes(archive.size)}）` : ''}
                    </a>
                  )}
                  {checksum && (
                    <a className="btn-sm btn-outline" href={checksum.url}>
                      SHA-256
                    </a>
                  )}
                  <button type="button" className="btn-outline btn-sm" onClick={() => copyVersion(item.tagName)}>
                    {copiedTag === item.tagName ? '已复制安装命令' : '复制安装此版本'}
                  </button>
                  {item.htmlUrl && (
                    <a className="btn-sm" href={item.htmlUrl}>
                      Release 详情 ↗
                    </a>
                  )}
                </div>
                <details className="version-notes">
                  <summary>更新说明</summary>
                  <ReleaseNotes markdown={item.body} />
                </details>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
