# iPanel 官网与安装包入口

本仓库（GitHub `aigrego/ipanel`）承载 iPanel 的社区宣传官网、安装引导脚本和公开发布元数据。安装包二进制只托管在 **GitHub Releases**；Pages 仅托管静态网页、`quick_start.sh`、`releases.json`、`latest`、`changelog.json` 等小型公开文件，绝不存放 `.tar.gz` 安装包。

## 信任锚与公钥指纹（带外核对依据）

- 安装/在线升级包使用 **RSA-3072 PKCS#1 v1.5 + SHA-256** 对 `manifest.json` 原始字节签名（`format = "ipanel-release-v1"`）。
- `public/quick_start.sh` 内嵌正式升级验签公钥；`scripts/release-public-keys.pem` 是受信公钥表，CI 与 PR 检查（`node scripts/embed-release-pubkey.mjs --verify-embedded`）强制要求内嵌公钥有效且在受信表内。
- 正式升级公钥信息（已于 2026-12-29 嵌入 `public/quick_start.sh`；仍需同步到内网独立运维文档与密码库作带外核对）：
  - 公钥 `kid`（公钥 PKIX DER 的 SHA-256 前 16 位小写 hex）：`350337c077b39221`（对应 `iPanel` 仓库 `core/utils/releaseverify/keys/350337c077b39221.pem`，也会写入 Release notes）
  - 公钥 PEM 的 SHA-256：规范化含尾换行 PEM（`embed-release-pubkey.mjs` 输出的 `pemSha256`）为 `2343cc8eff705f63f9433abb520c6415cac5e96eb3af82b0fa6212efbd699e5f`；去首尾空白（`trim()`）口径为 `ebdc02c8bf0a16dca772bcebfe196f70a89a41b010c73514466862602d387b6f`
  - 当前 `quick_start.sh` 带外 SHA-256：发布签名产物后由内网发布侧记录到内网运维文档/内部公告，并随 Release notes 附带。

> **诚实边界**：`quick_start.sh` 是 bash 文本，若攻击者能直接改写 Pages 上的脚本本体，理论上也能替换脚本内嵌的公钥。内嵌公钥能防住“只改 `releases.json` / 只改 Release 资产 / 只泄露 Release 写权限 PAT”的攻击；防“连脚本本体一起改”必须配合**内网/线下独立渠道核对脚本 SHA-256 或公钥指纹**（见下方安装命令），以及 GitHub 账号、分支 ruleset 与 Pages 发布链加固。

## 推荐安装方式（Linux x86_64）

**推荐一行管道安装**（脚本本体不落盘临时文件；交互提问直接读取当前终端 `/dev/tty`；包内强制 RSA 验签；官网“复制命令”按钮默认生成的就是这种形式）：

```bash
curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh | sudo bash -s
```

指定版本时用 `--` 把版本号传给脚本（`--` 不能省略）：

```bash
curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh | sudo bash -s -- v2.6.3
```

管道执行安全说明：脚本结构为「全部函数与变量定义在前、唯一的 `main "$@"` 调用在最后一行」，若下载中途断流未读到末尾，`main` 不会被调用，不会执行任何安装动作；不带 `sudo` 的 `curl | bash`（非 root 管道）会被明确拒绝。若 `curl` 因 404 等原因完全没取到内容，`bash -s` 读空输入退出码为 0 但不做任何操作，可用 `ipctl status` 确认安装结果。非交互场景也可用环境变量传入版本：`curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh | sudo IPANEL_VERSION=v2.6.3 bash -s`（变量写在 `sudo` 后才会传给 root 侧的脚本）。安装包本体在验签与解压前仍会进入 `0700` 权限的 `mktemp` 工作目录，并在脚本退出时由 `trap` 自动清理。

**带外校验版（高安全环境，需先核对脚本本体指纹再执行）**：`<从内网公告核对到的 sha256>` 不要从同一个 Pages 拉取，必须从内网运维文档、内部公告等独立信任渠道获取；先将脚本落盘校验 SHA-256 通过后再执行：

```bash
curl -fsSL https://aigrego.github.io/ipanel/quick_start.sh -o /tmp/ipanel-install.sh
echo "<从内网公告核对到的 sha256>  /tmp/ipanel-install.sh" | sha256sum -c - && sudo bash /tmp/ipanel-install.sh
```

这种本地文件方式指定版本在末尾追加版本号即可，例如 `sudo bash /tmp/ipanel-install.sh v2.6.3`。

安装脚本安全策略：

- **默认强制验签（enforce）**：下载 `manifest.json` 与 `manifest.json.sig` 后先用内嵌公钥 `openssl dgst -sha256 -verify` 验签原始字节；验签通过才提取 `version`、`format`、包文件名对应的 `sha256` 与 `size`；包下载后严格比对大小与流式 SHA-256，绝不信任单独的 `.sha256` 文件。
- **HTTPS-only 与同源同目录**：`curl` 默认 `--proto '=https' --proto-redir '=https'`（禁止 HTTPS→HTTP 降级跳转）；唯一例外是精确内网源 `http://livebook:19000`（内网 RustFS，公网下载域名已废弃）——仅初始请求允许明文 HTTP，任何重定向仍只限 `--proto-redir '=https'`；包 URL、`manifest.json` URL、`.sig` URL 必须 scheme、host（含端口）、目录完全相同。
- **默认下载源顺序**：内网 RustFS `http://livebook:19000/innev-cloud/ipanel`（目录布局 `<base>/releases/<version>/`，无 `releases.json`）优先，公网 Pages `https://aigrego.github.io/ipanel`（先试目录布局，再回退 `releases.json` 解析 GitHub Release 资产 URL）兜底。
- **无 `api.github.com` 安装源、不读 `--netrc`**：不会把本机 `~/.netrc` 凭据发往 `releases.json` 中的地址。
- **root 管道与非 root 本地脚本边界**：`curl ... | sudo bash -s` 由 `sudo` 先提权为 root（`EUID=0`）后直接运行 `main`，交互输入通过 `< /dev/tty` 读取控制终端；**不带 `sudo` 的非 root 管道 `curl | bash`** 仍在 `reexec_as_root` 处明确拒绝（绝不二次从网上下载脚本提权），提示改用 `curl ... | sudo bash -s` 或保存本地核对 SHA-256 后执行。非 root 直接执行本地脚本文件时，复用当前本地脚本副本（0700 临时目录）经 `sudo env <白名单变量>` 重入。
- **应急逃逸开关（仅限 root 通过 systemd drop-in 或服务环境显式设置，默认全部关闭）**：
  - `IPANEL_ALLOW_INSECURE_HTTP=1`：允许任意 `http://` URL（stderr 打印醒目 WARN；包仍须通过签名验证）。精确内网源 `http://livebook:19000` 默认已可信，**不需要**此开关。
  - `IPANEL_INSTALL_SIGNATURE_MODE=warn`：验签失败时临时回退到校验同源 `.sha256`，打印醒目 `SECURITY WARN` 并在安装前再次告警。默认未设置或任何其他值均按 `enforce` 处理。

## 发布闭环（内网构建签名 → GitHub 公开分发）

1. 面板源码在私有内网 Gitea 仓库 `iPanel`，Gitea CI（`.gitea/workflows/package.yaml`）分 4 个隔离任务：
   - `build`：在非 `test-*` 版本上强制检查源码 commit 是 `origin/main` 祖先、`releaseverify` 与 `appstoreverify` 公钥已入库（RSA-3072），编译打包产出 `.tar.gz`、`.sha256`、`build-meta.json`（含真实 Gitea `commit`）与 `release-notes.md`，以 staging 范围最小权限凭据上传到 RustFS `builds/<version>/`（默认禁止覆盖已有 staging 对象）。
   - `sign`（`environment: release-sign` 受保护环境）：只 checkout 受信 `origin/main` 的签名脚本，校验包内 `VERSION`/ELF/`build-meta.json` 来源 commit，从 RustFS `builds/_meta/release-sequence` 持久计数器分配严格递增 `sequence`，通过 Vault Transit（首选）或内网离线私钥 PEM 签名生成 `manifest.json` + `manifest.json.sig` 并立即公钥自验，写入 `builds/<version>/signed/`。**签名私钥绝不进入 GitHub**。
   - `publish-rustfs` / `publish-github`：只 checkout 受信 `origin/main` 发布脚本，拉取已签名产物并离线验签（`REQUIRE_SIGNED_MANIFEST=1`）；`publish-github` 在任何 GitHub 写操作之前自验签名与包哈希，上传 4 个资产（`.tar.gz`、`.sha256`、`manifest.json`、`manifest.json.sig`）并核对远端资产 size 后发布，且默认从公开 URL 回读复验（`VERIFY_REMOTE=1`）。优先使用 GitHub App installation token（只授权 `aigrego/ipanel` `Contents`），临时回退 `IPANEL_GH_TOKEN`。覆盖已发布 Release 必须同时设置 `ALLOW_REPUBLISH=1` 与 `IPANEL_RELEASE_BREAK_GLASS=1` 且操作人在 `IPANEL_RELEASE_ADMINS` 内并记录审计日志。
2. Release 发布/编辑/删除触发 `.github/workflows/trigger-pages.yml`（第三方 Action 已 pin 到 commit SHA，仅用 `GITHUB_TOKEN` `actions: write` 在 `main` 分支 dispatch `publish.yaml`）。批量修正历史 Release `prerelease` 前，**先临时 Disable `trigger-pages.yml`**，改完后手动 dispatch 一次 `publish.yaml` 再重新启用，避免触发几十次串行 Pages 构建。
3. `scripts/generate-release-meta.mjs` 生成 `releases.json` 时只放行安装包、`.sha256`、`manifest.json`、`manifest.json.sig` 资产名，要求资产 URL 为合法 `https://`，并对 `-alpha/-beta/-rc` tag 强制 `prerelease: true`（即使 GitHub 上误标 `prerelease=false`），`latest` 只取非 prerelease 版本。

## 本地开发、测试与构建

要求 Node.js 24+、系统 `openssl`：

```bash
npm ci --ignore-scripts --no-audit --no-fund   # 本仓库构建不依赖任何 npm 生命周期脚本
npm run type-check
npm test
npm run build
bash -n dist/quick_start.sh
```

嵌入正式升级公钥（在离线/内网机器上拿到正式公钥 PEM 后执行一次即可，同时更新 `public/quick_start.sh` 与 `scripts/release-public-keys.pem`）：

```bash
node scripts/embed-release-pubkey.mjs /path/to/release-public-key.pem
```

## GitHub 仓库配置要点（需仓库管理员后台完成）

- **Pages**：Settings → Pages → Source 选 **GitHub Actions**；`github-pages` 环境 Deployment branches 仅允许 `main`，关闭 **Allow administrators to bypass configured rules**（`can_admins_bypass: false`），不加人工审批（避免 `trigger-pages.yml` 自动发布被卡住）。可选 Variable `VITE_BASE_PATH` 默认 `/ipanel/`。
- **Actions**：Settings → Actions → General → Workflow permissions 设为 **Read repository contents and packages permissions**，取消 “Allow GitHub Actions to create and approve pull requests”；开启 Secret Scanning 与 Push Protection。
- **分支与 Tag ruleset**：
  - `main` ruleset（id `30692202`）：保留禁删除、禁强推、`pull_request` 规则；待 `.github/workflows/pr-check.yml` 至少一次 PR 跑绿后添加 required status check context `build`。开启 `require_code_owner_review` 前先确认你的 PR 工作流是跨账号互审（作者本人无法在 GitHub approve 自己的 PR，单账号维护者不要同时把 `required_approving_review_count` 卡在无法 approve 的配置上）；Bypass list 最小化。`.github/CODEOWNERS` 已覆盖 `package.json`、锁文件、`public/`、`.github/`、`scripts/`、`src/utils/releases.ts` 和公钥表（`/scripts/` 下）。
  - 新建 **tag ruleset**：target `tag`，pattern `v*`，启用 **Restrict deletions** 与 **Block force pushes**；**不要勾选 Restrict creations**（避免 GitHub Release 自动创建 tag 被拦截）。
- **Gitea `iPanel` CI 所需密钥与变量**（密钥规范见根仓 [docs/release-signing-keys.md](https://code.innev.cn/innev-lab/console/src/branch/main/docs/release-signing-keys.md)，配置清单见 [docs/supply-chain-operator-checklist.md](https://code.innev.cn/innev-lab/console/src/branch/main/docs/supply-chain-operator-checklist.md)，均在外层 `console` 仓）：
  - 专用 runner label：`ipanel-release`（与 `[self-hosted, ipanel-release]` 匹配），runner 使用非 root 或受限专用账号并定期清理残留工作目录。
  - Gitea Secret `INNEV_CI_TOKEN`（只读代码）、`RUSTFS_STAGING_*`（仅 `builds/*` 读写）与 `RUSTFS_RELEASE_*`（`builds/*` 读、`releases/*`/`latest`/`geo/*` 写）分离；`vars.RUSTFS_ENDPOINT`（S3 端点）、`vars.RUSTFS_PUBLIC_URL`（安装包公共基址，内网 `http://livebook:19000/innev-cloud/ipanel`，公网下载域名已废弃）。
  - 签名信任域（`environment: release-sign` 保护）：`vars.IPANEL_RELEASE_SIGN_KID`、`vars.VAULT_ADDR`/`vars.VAULT_TRANSIT_KEY` + `secrets.VAULT_TOKEN`（推荐），或临时 `secrets.RELEASE_SIGNING_KEY_PEM`（0600 私钥内容，绝不放 GitHub）。`vars.IPANEL_RELEASE_ADMINS` 配置允许 break-glass 覆盖发布版的账号。
  - GitHub 上传身份：推荐 `vars.IPANEL_GITHUB_APP_ID`、`vars.IPANEL_GITHUB_APP_INSTALLATION_ID`、`secrets.IPANEL_GITHUB_APP_PRIVATE_KEY`（GitHub App 仅对 `aigrego/ipanel` 授予 `Contents: Read and write`，且绝不加入任何 ruleset bypass list）；临时回退 `secrets.IPANEL_GH_TOKEN`（fine-grained PAT 仅 `aigrego/ipanel` `Contents: Read and write`、30–90 天过期、无 Administration/Workflows 权限）。

### GeoIP 数据库自动更新

`.github/workflows/update-geoip.yml` 每月从内网/DB-IP 官方 HTTPS 下载 `dbip-city-lite`，执行 `gzip -t`、大小 ≥10 MiB 与 MMDB 元数据标记（文件末尾 64 KiB 内 `\xab\xcd\xefMaxMind.com`）预检后，上传到固定 tag `geoip` 的 Release（`--latest=false`，不影响 `latest`），并回读公开 `.sha256` 核对。首次部署需在 Actions 页面手动运行一次 **Update GeoIP database** 初始化该 Release。
