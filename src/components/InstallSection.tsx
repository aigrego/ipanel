import { useState } from 'react';
import { buildInstallCommand } from '../utils/releases';
import { resolvePagesBase } from '../utils/browser';

export default function InstallSection({ latest }: { latest: string }) {
  const pagesBase = resolvePagesBase();
  const cmd = buildInstallCommand(pagesBase);
  const scriptUrl = `${pagesBase}/quick_start.sh`;
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
    } catch {
      const range = document.createRange();
      const node = document.getElementById('install-cmd');
      if (node) {
        range.selectNodeContents(node);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setCopied(false);
    }
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <section id="install" className="install">
      <div className="row">
        <h2>一键安装{latest ? ` · 最新 ${latest}` : ''}</h2>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          <a href={scriptUrl}>查看安装脚本 ↗</a>
          <a href="https://github.com/aigrego/ipanel/releases">GitHub Releases ↗</a>
        </div>
      </div>
      <p>适用于全新 Linux x86_64 主机。请先启动 Docker，确认系统使用 systemd，再在交互终端执行；命令会通过 sudo 请求管理员权限。</p>
      <div className="row terminal">
        <code id="install-cmd">{cmd}</code>
        <button type="button" aria-live="polite" onClick={copy}>
          {copied ? '已复制' : '复制命令'}
        </button>
      </div>
      <p>
        安装脚本会从 GitHub Releases 下载安装包并自动校验 SHA-256。需要指定历史版本时，可在下方版本列表点击「复制安装此版本」，或直接给脚本传入版本号参数（如 <code>sudo bash /tmp/ipanel-install.sh v2.6.2-rc.40</code>）。
      </p>
    </section>
  );
}
