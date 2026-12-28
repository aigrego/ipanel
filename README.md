# iPanel 官网与安装包入口

本仓库（GitHub `aigrego/ipanel`）承载 iPanel 的社区宣传官网、安装引导脚本和公开发布入口。

- **React 官网**：使用 Vite + React + TypeScript 构建，部署到 **GitHub Pages**（默认 `https://aigrego.github.io/ipanel/`）。
  - `/`：宣传页、一键安装命令、最新版本下载卡片（仅展示当前最新版的安装包、SHA-256 与 Release Notes；历史版本跳转 GitHub Releases 查看）。
  - `/quick_start.sh`：一键安装引导脚本，从 GitHub Releases 下载安装包并校验 SHA-256。
  - `/legal/licenses.html`：社区软件许可协议静态页。
  - `/latest`：最新正式版本号（纯文本），由 CI 根据 GitHub Releases 自动生成。
  - `/releases.json`：版本列表构建时快照，供页面首屏秒开与 GitHub API 限流时降级展示。
  - `/changelog.json`：面板在线升级模块读取的版本日志（由 CI 从 Release Notes 生成）。
- **安装包唯一分发源**：**GitHub Releases**（`https://github.com/aigrego/ipanel/releases`）。仓库的 Pages 和 Actions **不会**把安装包上传到其他对象存储，Pages 站点本身也不存放安装包二进制。

## 发布闭环（读写分离）

1. 面板源码仓库 `iPanel` 的 Gitea CI 负责编译源码、打安装包，并用 GitHub PAT 在本仓库以 `draft → upload assets → publish` 方式创建正式 Release（`prerelease=false`）。
2. Release 发布（或 Release 说明编辑/删除）会触发本仓库的桥接 workflow `.github/workflows/trigger-pages.yml`：它通过 GitHub 自带 `GITHUB_TOKEN`（`actions: write`）调用 `workflow_dispatch` 并指定 **`ref: main`** 触发 `.github/workflows/publish.yaml`（这样 `publish.yaml` 的 `ref` 始终是 `main` 分支，不会触发 `github-pages` 环境只放行 `main` 分支的保护规则拦截 tag ref）。`publish.yaml` 随后执行：
   - 运行测试与构建 React 应用；
   - 从 GitHub Releases API 拉取最新版本数据生成 `releases.json`、`latest`、`changelog.json`；
   - 部署到 GitHub Pages。
3. 用户在浏览器访问 Pages 时：首屏读取同域 `releases.json` 快照，随后后台直接请求 GitHub Releases API 刷新最新列表；若遇到 GitHub API 未认证限流（60 次/小时/IP）或网络问题，会自动保留快照或本地缓存数据，不影响页面正常浏览与安装。

## 本地开发、测试与构建

要求 Node.js 24+：

```bash
npm install
npm run type-check   # TypeScript 类型检查
npm test             # node --test 纯逻辑与元数据脚本测试
npm run build        # 类型检查 + Vite 构建到 dist/
npm run dev          # 本地开发服务器（默认 http://localhost:5173/ipanel/）
```

本地单独生成元数据（可选）：

```bash
# 需要先在本地 build 出 dist/；GITHUB_TOKEN 可选（不传走匿名 API，60 次/小时限额）
node scripts/generate-release-meta.mjs
```

## GitHub 仓库配置

- **Settings → Pages → Build and deployment → Source**：选择 **GitHub Actions**。
- **Variables（可选）**：
  - `VITE_BASE_PATH`：Vite 资源基础路径，默认 `/ipanel/`。如果以后给本仓库绑定自定义域名并使用根路径访问，设置为 `/`。
- 本仓库 Pages 部署使用 workflow 自带的 `GITHUB_TOKEN`（`contents: read` / `pages: write` / `id-token: write` 按 job 最小授权），**不需要配置任何 S3 / RustFS 密钥**。

### 上游 CI 需要的凭证（配置在 Gitea 的 `iPanel` 主仓）

Gitea CI 需要把构建产物上传到本仓库 Releases，请在 Gitea `iPanel` 仓库配置：

- Secret `IPANEL_GH_TOKEN`：GitHub Fine-grained Personal Access Token，仅授权 `aigrego/ipanel` 仓库的 **Contents: Read and write** 权限。
- Secret `INNEV_CI_TOKEN`：用于 Gitea CI checkout 源码（沿用原有配置）。

因为使用的是外部 PAT 调用 GitHub API 发布 Release，发布动作会正常触发本仓库的 `release` (`published`) 事件，从而自动更新 Pages，无需额外跨仓触发配置。

### GeoIP 数据库自动更新

`package.sh` 打包安装包时需要内置 `GeoIP.mmdb`，运行期缺失兜底也从本仓库下载。为避免循环依赖和 GeoIP 版本停滞：

- 仓库内置 `.github/workflows/update-geoip.yml`（每月自动运行 + 支持手动触发）。
- 它从 DB-IP 免费数据源下载最新月度 `dbip-city-lite` 库，解压并校验后上传到固定 tag 为 `geoip` 的常青 Release：
  - `https://github.com/aigrego/ipanel/releases/download/geoip/GeoIP.mmdb`
  - `https://github.com/aigrego/ipanel/releases/download/geoip/GeoIP.mmdb.sha256`
- 首次部署或全新初始化仓库时，请在 GitHub Actions 页面手动运行一次 **Update GeoIP database** 初始化 `geoip` Release，确保后续主仓打包脚本能拉到 GeoIP。

## 安装命令

最新版本：

```bash
sudo bash -c "$(curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh)"
```

指定版本（下载脚本到本地后用 sudo 执行，保证交互式安装终端可用）：

```bash
curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh -o /tmp/ipanel-install.sh
sudo bash /tmp/ipanel-install.sh v2.6.2-rc.40
```

可选环境变量覆盖（默认无需设置）：

- `IPANEL_META_URL`：元数据基址（默认 `https://aigrego.github.io/ipanel`，逗号分隔多个 http/https 地址），用于读取 `latest` 版本号。
- `RUSTFS_PUBLIC_URL`：安装包下载基址列表（逗号分隔，默认 `http://livebook:19000/innev-cloud/ipanel,https://aigrego.github.io/ipanel,https://ipanel.resource.innev.cn`，同时兼容 `http://` 内网地址与 `https://` 公网地址）。按顺序依次尝试：先直连 `<基址>/releases/<版本>/<文件>`（及 `.sha256`），若不存在再读 `<基址>/releases.json` 解析出该版本的 GitHub Releases 资产直链下载；每个候选包均做 SHA-256 校验。内网优先命中 `livebook` RustFS，外网连不上 `livebook` 会自动跳过到 Pages（经 `releases.json` 转到 GitHub Releases 下载），`ipanel.resource.innev.cn` 仅作最后兜底。安装下载列表不包含 GitHub API（`api.github.com`）源。
- `IPANEL_RELEASE_BASE`：可选的安装包目录前缀覆盖（逗号分隔多个 http/https 地址，按 `<前缀>/<版本>/<文件>` 布局下载；设置后完全替换上面的 `RUSTFS_PUBLIC_URL` 默认列表）。
