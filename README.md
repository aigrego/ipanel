# iPanel 官网与安装包分发

本仓库专门存放 iPanel 宣传页（`index.html`）和安装包的公开发布配置，替代原先放在 `iPanel` 主仓库 `scripts/index.html` 中的宣传页。

安装包二进制不提交进 Git 历史（保持仓库轻量），而是由 GitHub Actions 从包源拉取、校验 SHA-256 后发布到两个位置：

1. **GitHub Pages**（默认 `https://aigrego.github.io/ipanel.github.io/`）
   - `/`（`index.html`）：宣传页
   - `/quick_start.sh`：一键安装脚本（内置 GitHub Pages + RustFS 多镜像测速与回退）
   - `/latest`：最新版本号文本
   - `/releases/<版本>/ipanel-<版本>-linux-amd64.tar.gz` 与 `.sha256`：安装包与校验文件（默认保留最近 5 个可获取的版本）
   - `/geo/GeoIP.mmdb`：从安装包内提取的 GeoIP 数据
2. **RustFS 对象存储**（S3 端点 `https://s3.innev.cn/innev-cloud/ipanel`，公开镜像如 `https://ipanel.resource.innev.cn`）
   - 上传相同的 `latest`、`quick_start.sh`、`index.html`、`geo/GeoIP.mmdb` 和当前版本的 `releases/<版本>/...` 文件，并在公开访问地址回读校验通过后才更新 `latest`。

同时，workflow 会把当前版本的 `.tar.gz` 和 `.sha256` 上传到对应的 **GitHub Release** 资产中，方便直接下载历史版本。

## 发布方式

先确保对应版本的 iPanel 安装包已经由 `iPanel` 主仓库的 Gitea CI 构建并上传到 RustFS（`https://ipanel.resource.innev.cn/releases/<版本>/` 可访问）。

然后在 GitHub 上通过以下任一方式触发：

- **打标签触发**（推荐，标签名与 iPanel 版本一致）：
  ```bash
  git tag v2.6.2-rc.39
  git push origin v2.6.2-rc.39
  ```
- **手动触发**（Actions → `Publish site and installer` → `Run workflow`，填写 `version`，留空则取包源当前 `latest`）。

## GitHub 仓库配置要求

- **Settings → Pages → Build and deployment → Source**：选择 **GitHub Actions**（workflow 使用 `actions/upload-pages-artifact` + `actions/deploy-pages`）。
- **Settings → Secrets and variables → Actions → Secrets**：
  - `RUSTFS_ACCESS_KEY`：S3 访问密钥
  - `RUSTFS_SECRET_KEY`：S3 私有密钥
- **Variables**（可选，不设置时使用默认值）：
  - `RUSTFS_ENDPOINT`：默认 `https://s3.innev.cn/innev-cloud/ipanel`（S3 PUT 桶路径）
  - `RUSTFS_PUBLIC_URL`：默认 `https://ipanel.resource.innev.cn`（RustFS 公共镜像列表，逗号分隔，作为 `quick_start.sh` 的备用镜像）
  - `PAGES_BASE_URL`：默认按仓库自动推导（`https://aigrego.github.io/ipanel.github.io`）；配置自定义域名时在此覆盖
  - `PACKAGE_SOURCE_URL`：默认 `https://s3.innev.cn/innev-cloud/ipanel,https://ipanel.resource.innev.cn`（workflow 拉取安装包与 `quick_start.sh` 的源，逗号分隔依次回退）
  - `PUBLIC_PROBE_BASES`：默认 `https://s3.innev.cn/innev-cloud/ipanel,https://ipanel.resource.innev.cn`（S3 PUT 后公开回读校验地址）
  - `PAGES_KEEP_RELEASES`：Pages 上保留的版本数量，默认 `5`（注意 GitHub Pages 建议站点总大小保持在 1 GB 以内）

## 安装命令

通过 GitHub Pages 地址安装（脚本会自动在 Pages 与 RustFS 镜像中选当前网络下最快的源下载安装包）：

```bash
sudo bash -c "$(curl -fsSL https://aigrego.github.io/ipanel.github.io/quick_start.sh)"
```

指定版本：

```bash
curl -fsSL https://aigrego.github.io/ipanel.github.io/quick_start.sh -o /tmp/ipanel-install.sh
sudo bash /tmp/ipanel-install.sh v2.6.2-rc.39
```
