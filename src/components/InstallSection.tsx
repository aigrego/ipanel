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
        安装脚本通过管道执行、不落地临时脚本文件，交互提问直接读取当前终端；包内强制验证发布 RSA 签名清单（manifest.json）及包内 sha256/size，不会退化为仅信任同源的 SHA-256 文件。指定版本示例：<code>curl -fsSL {scriptUrl} | sudo bash -s -- v2.6.3</code>。高安全环境如需执行前核对脚本 SHA-256，可选 README 中的带外校验方式。
      </p>
    </section>
  );
}
