export function Hero() {
  return (
    <section className="hero">
      <div>
        <div className="label">LINUX / AMD64 · 社区版</div>
        <h1>
          一块面板，
          <br />
          <span>管好你的服务器</span>
        </h1>
        <p>从上线第一个网站到定期备份数据库，用 iPanel 在浏览器里管理应用、容器和主机资源。</p>
        <div className="actions">
          <a className="cta" href="#install">
            开始安装 ↓
          </a>
          <a href="#guide">查看使用指南 →</a>
        </div>
      </div>
      <div className="demo">
        <div className="screen">
          <div className="row">
            <b>
              主机概览 <small> / 示例数据</small>
            </b>
            <span className="ok">● 运行正常</span>
          </div>
          <svg viewBox="0 0 400 126" role="img" aria-label="主机负载变化示意图">
            <defs>
              <linearGradient id="a" x2="0" y2="1">
                <stop stopColor="#3966f4" stopOpacity=".25" />
                <stop offset="1" stopColor="#3966f4" stopOpacity="0" />
              </linearGradient>
            </defs>
            <path d="M0 20H400M0 60H400M0 100H400" stroke="#e6ebfa" strokeDasharray="5 5" />
            <path
              fill="url(#a)"
              d="M0 94 30 80 48 86 78 51 109 73 141 58 164 65 191 20 211 33 231 62 260 48 277 57 308 16 330 45 358 38 378 53 400 28V126H0Z"
            />
            <path
              fill="none"
              stroke="#325cec"
              strokeWidth="3"
              d="M0 94 30 80 48 86 78 51 109 73 141 58 164 65 191 20 211 33 231 62 260 48 277 57 308 16 330 45 358 38 378 53 400 28"
            />
            <path
              fill="none"
              stroke="#14ae98"
              strokeWidth="2.5"
              d="M0 107 35 99 73 105 109 86 145 96 188 75 229 99 278 85 307 94 342 71 371 79 400 67"
            />
          </svg>
          <div className="row">
            <div>
              <small>CPU 使用率</small>
              <strong>26.4%</strong>
            </div>
            <div>
              <small>内存使用率</small>
              <strong>42.8%</strong>
            </div>
            <div>
              <small>运行中容器</small>
              <strong>12</strong>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function FeaturesSection() {
  return (
    <section id="features">
      <div className="label">01 / FEATURES</div>
      <h2>从部署到维护</h2>
      <div className="cards">
        <article>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2" y="4" width="20" height="16" rx="3" />
            <path d="M2 9H22M6 6.5h.1M9 6.5h.1M10 13l-2 2 2 2m4-4 2 2-2 2" />
          </svg>
          <h3>网站与证书</h3>
          <p>部署网站，配置反向代理，管理 SSL 证书和运行环境。</p>
        </article>
        <article>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2 22 7v10l-10 5-10-5V7zM2 7l10 5 10-5M12 12v10M7 4.5l10 5" />
          </svg>
          <h3>应用与容器</h3>
          <p>从应用商店安装服务，管理 Docker 镜像、容器和 Compose 编排。</p>
        </article>
        <article>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <ellipse cx="12" cy="5" rx="9" ry="3" />
            <path d="M3 5v14c0 4 18 4 18 0V5M3 12c0 4 18 4 18 0" />
          </svg>
          <h3>数据与备份</h3>
          <p>管理 MySQL、PostgreSQL 和 Redis，设置定时备份并查看任务日志。</p>
        </article>
      </div>
    </section>
  );
}

export function GuideSection() {
  return (
    <section id="guide" className="guide">
      <div>
        <div className="label">02 / QUICK START</div>
        <h2>首次登录</h2>
        <ol>
          <li>复制上方安装命令或选择指定版本命令，按提示设置安装目录、端口、安全入口和管理员账号。按回车可使用默认值。</li>
          <li>核对配置，输入 <code>y</code> 开始安装。若选择随机密码，请立即保存，终端只显示一次。</li>
          <li>
            打开安装完成后输出的地址。远程访问建议使用 SSH 隧道：默认端口下执行 <code>ssh -L 9999:127.0.0.1:9999 用户名@服务器地址</code>，再在本机浏览器打开带安全入口的完整地址。
          </li>
          <li>登录后，先在首页检查主机负载，再到「应用商店」部署服务，或在「计划任务」设置备份。</li>
        </ol>
      </div>
      <div className="commands">
        <div className="label">03 / CLI</div>
        <h2>服务管理</h2>
        <div className="row">
          查看状态<code>ipctl status</code>
        </div>
        <div className="row">
          启动服务<code>sudo ipctl start</code>
        </div>
        <div className="row">
          重启服务<code>sudo ipctl restart</code>
        </div>
        <div className="row">
          停止服务<code>sudo ipctl stop</code>
        </div>
        <div className="row">
          查看日志<code>journalctl -u ipanel-core -u ipanel-agent -n 100</code>
        </div>
      </div>
    </section>
  );
}

export function FaqSection() {
  return (
    <section id="faq">
      <div className="label">04 / FAQ</div>
      <h2>常见问题</h2>
      <details>
        <summary>安装包从哪里下载？</summary>
        <p>
          安装包和校验文件（SHA-256）统一发布在 GitHub 仓库的{' '}
          <a href="https://github.com/aigrego/ipanel/releases">GitHub Releases</a> 中，由安装脚本自动下载并校验完整性，无需登录 GitHub 账号。
        </p>
      </details>
      <details>
        <summary>能和 1Panel 安装在同一台服务器吗？</summary>
        <p>
          iPanel 使用独立的目录（如 <code>/opt/ipanel</code>、<code>/etc/ipanel</code>）、命令（<code>ipctl</code>）和 systemd 服务名（<code>ipanel-core.service</code>、<code>ipanel-agent.service</code>）。但两者默认端口相近且会共用 Docker 与主机资源，生产环境仍建议使用独立主机或虚拟机。
        </p>
      </details>
      <details>
        <summary>如何安装指定的历史版本？</summary>
        <p>在上方「版本记录与下载」中找到目标版本，点击「复制安装此版本」，在服务器交互终端粘贴执行即可。也可以先下载安装脚本到本地文件，再带上版本号参数用 sudo 运行。</p>
      </details>
      <details>
        <summary>面板打不开怎么办？</summary>
        <p>先运行 ipctl status 检查两个服务，再核对端口及安全入口。127.0.0.1 指向当前设备，远程连接时请按上方指南建立隧道。若自定义了端口，请相应替换命令中的 9999。</p>
      </details>
    </section>
  );
}

export function Footer() {
  return (
    <footer>
      <b>iPanel · Community Edition</b>
      <span>
        基于 <a href="https://code.innev.cn/innev-lab/iPanel">iPanel</a> 社区版开发 · GPL-3.0 · 源码镜像与发布见 <a href="https://github.com/aigrego/ipanel">GitHub</a>
      </span>
      <a href="#install">返回安装 ↑</a>
    </footer>
  );
}
