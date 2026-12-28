# 发布手册

本文供维护者发布 Lullquill 版本时使用。当前版本 **0.1.7**，桌面分发覆盖 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64；Web 预览与文档站点可移植，移动端未适配。

## 0. 发布流程：分支 → PR → CI → 合入 main → 标签发布

**所有后续版本都必须通过 PR 合入 `main`，不得直接向 `main` 推送功能或版本提交。** 推荐顺序：

1. 从最新 `origin/main` 建分支，完成改动后更新版本号、CHANGELOG、README/使用文档及 `packaging/windows/使用说明.txt` 相关模板。
2. 推送分支并创建面向 `main` 的 PR。等待 `CI` 与 `Documentation` 的 PR 检查全部通过；任何失败都先读取真实日志定位根因，不通过放宽断言掩盖回归。
3. 经评审后把 PR 合入 `main`。`main` 的 `CI`、`Documentation` 与 Pages 部署应通过；Pages 地址为 `https://blackn-l.github.io/Lullquill/`。
4. 在已验证的 `main` 合并提交上创建并推送带注释的版本标签 `vX.Y.Z`；`.github/workflows/release.yml` 会自动构建四平台产物、核对版本、生成校验和并发布 GitHub Release。
5. 检查已发布 Release 的正文、版本、六个分发包、两个 macOS 更新包、`latest.json`、`SHA256SUMS.txt` 与 `isDraft=false`；核对下载文件 SHA-256，必要时用 `gh release edit vX.Y.Z --notes-file <file>` 补充已审核的中文说明。
6. 发布后不要静默替换同名版本或移动标签；需要修复时递增版本并再次走 PR。从 v0.1.6 起，已安装用户可在“帮助 → 检查更新…”下载并安装后续版本；v0.1.5 及更早版本需先手动安装 v0.1.6 或更高版本。

### 0.1. Release 工作流实际行为

`.github/workflows/release.yml` 在推送 `v*` 标签，或 Actions 手动触发 `Release` 并填写已有标签时运行：

1. `packaging/scripts/release-version.ts` 要求标签去掉 `v` 后与 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 完全一致。
2. 四个 GitHub 原生 runner 分别执行 `npm ci`、类型检查/构建、前端单测和 Tauri 打包：

   | Runner | 产物 |
   | --- | --- |
   | `windows-latest` x64 | NSIS 安装包、便携 zip（按 `__VERSION__` 生成 `使用说明.txt`，根目录含 exe/说明/示例，GNU 临时带 DLL 时也一并收齐） |
   | `ubuntu-22.04` x64 | `.deb` + AppImage（设置可执行位） |
   | `macos-15` arm64 | ad-hoc 签名 `.app` + `Lullquill_<版本>_macos-aarch64.dmg` |
   | `macos-15-intel` x64 | ad-hoc 签名 `.app` + `Lullquill_<版本>_macos-x64.dmg` |

3. macOS 另将已签名的 `Lullquill.app` 打为对应架构的 `.app.tar.gz`，保留单一应用根目录。`publish` 下载四份构建结果，由 `packaging/scripts/sign-updates.ts` 调用锁定版本的 Tauri CLI，为 Windows 安装包、便携 ZIP、两个 macOS 更新包和两种 Linux 包签名。签名绑定文件名和版本。用内置公钥和 Minisign 复核后，生成包含六个目标的 `latest.json`。
4. 核对八个包和更新清单，稳定排序生成 `SHA256SUMS.txt`。工作流在草稿中上传完全部文件再正式发布。可以重试失败的草稿上传。已公开的版本禁止覆盖。

### 更新签名密钥

在 GitHub Actions 仓库 secret `TAURI_SIGNING_PRIVATE_KEY` 中保存 Tauri 更新私钥，公钥位于 `src-tauri/tauri.conf.json` 的 `plugins.updater.pubkey`。仅发布任务的签名步骤使用私钥，构建及 PR 测试无需密钥。维护者应独立备份私钥。更换公钥时需要用现有私钥签发包含新公钥的过渡版本。丢失私钥后，仍持旧公钥的用户需要手动安装新版本。

`.github/workflows/ci.yml` 在 Windows、Ubuntu 22.04、macOS arm64、macOS Intel 上运行前端构建/单测、`cargo fmt --check`、`cargo test --locked` 与 `cargo clippy --locked --all-targets -- -D warnings`；Windows job 还启动 Vite dev server 运行完整 Edge E2E（直接执行 `scripts/e2e-check.ts`）。PR 阶段即执行这些检查。

Tauri 更新签名用于校验更新包。系统级代码签名与公证由各平台单独管理。

## 1. 版本语义与字段

版本标签使用 `v0.1.7`，包版本使用 `0.1.7`。本版从 `0.1.6` 升级，带来当前目录文件操作、新文档按一级标题命名、宽屏正文自适应与源码切换阅读位置修复。历次发布见[更新日志](../CHANGELOG.md)。

发版前同步检查（0.1.7 实际值）：

| 位置 | 当前值 |
| --- | --- |
| `package.json` / `package-lock.json` 根版本 | `0.1.7` |
| `src-tauri/Cargo.toml` / `Cargo.lock` 的 `lullquill` 包 | `0.1.7` |
| `src-tauri/tauri.conf.json` `version`、`productName`、`identifier` | `0.1.7` / `Lullquill` / `com.lullquill.desktop` |
| `src/ui/dialogs.tsx` 关于对话框（读取 `package.json`） | `v0.1.7` |
| `scripts/e2e/menus-dialogs.ts` 关于对话框断言 | `v0.1.7` |
| `CHANGELOG.md`、README、SECURITY、SUPPORT、使用/发布文档 | 对应版本与事实 |
| `.github/workflows/release.yml` 手动默认标签 | `v0.1.7` |
| `package.json` `engines.node` | `^22.18.0 \|\| >=24.0.0`（原生 TypeScript 工具脚本） |

`package-lock.json` 中其他依赖自身的版本不应批量替换；只改根项目字段。`Cargo.lock` 只改 `name = "lullquill"` 对应包的版本。

```powershell
Select-String -Path package.json,package-lock.json,src-tauri/Cargo.toml,src-tauri/Cargo.lock,src-tauri/tauri.conf.json,scripts/e2e/menus-dialogs.ts,.github/workflows/release.yml -Pattern '0\.1\.7'
```

## 2. 发布前验证（本地与 PR CI）

```powershell
npm ci
npm run build           # tsc --noEmit + tsc -p tsconfig.tools.json + vite build
npm test
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
npm ci --prefix docs
npm run build --prefix docs
```

完整浏览器 E2E：另开终端运行 `npm run dev`，执行 `node scripts/e2e-check.ts`（Node 原生类型剥离直接执行 TypeScript）。

发布前在 PowerShell 中校验期望的标签与源码版本。

```powershell
$env:RELEASE_TAG = 'v0.1.7'
node packaging/scripts/release-version.ts
```

使用候选提交的 CI 结果和安装包做验收。Windows 上检查首次安装、运行中升级、同版本重装和卸载。分别验证缺失卸载程序和卸载失败时的提示与静默日志。记录提交、平台、产物摘要和待复核项目。历史记录和实机步骤见[测试指南](TESTING.md)。

## 3. 产物核对

0.1.7 的预期资产名：

- `Lullquill_0.1.7_x64-setup.exe`、`Lullquill_0.1.7_windows-x64-portable.zip`
- `Lullquill_0.1.7_linux-x86_64.deb`、`Lullquill_0.1.7_linux-x86_64.AppImage`
- `Lullquill_0.1.7_macos-aarch64.dmg`、`Lullquill_0.1.7_macos-x64.dmg`
- `Lullquill_0.1.7_macos-aarch64.app.tar.gz`、`Lullquill_0.1.7_macos-x64.app.tar.gz`
- `latest.json`、`SHA256SUMS.txt`（对以上八个包和更新清单）

```powershell
gh release view v0.1.7 --repo Blackn-L/Lullquill
gh release download v0.1.7 --repo Blackn-L/Lullquill --pattern SHA256SUMS.txt --dir .\release-check
Get-Content .\release-check\SHA256SUMS.txt
```

发布后下载附件重新计算 SHA-256 与清单核对；Windows 可执行文件未 Authenticode 签名，macOS ad-hoc 未公证，Linux 包未使用发行版签名。另核对 `latest.json` 每一项的 URL、签名、版本和下载内容。

本地仍可用 GNU 工具链做 Windows 冒烟：`npm run tauri build -- --debug --bundles nsis`；GNU debug/release 可能打印 `.rsrc merge failure: multiple non-default manifests` 链接警告，属已知资源清单提示且退出码为 0。官方 Release 使用 MSVC 静态链接 WebView2 加载器。`dist/`、`src-tauri/target/`、`scripts/screenshots/`、`docs/node_modules/`、`docs/.vitepress/cache|dist` 与手工 `release/` 均被忽略，不提交二进制或临时验收数据。

## 4. v0.1.7 Release 说明

核对版本和附件后，用 `gh release edit v0.1.7 --notes-file <file>` 更新发布说明。

```markdown
# Lullquill v0.1.7 · 更顺手的目录与书写体验

## 当前目录文件操作

- 标签栏文件夹菜单改为“当前目录”，显示“共 N 篇”；仅一篇时提示“当前目录没有其他 Markdown 文档”，并说明只列出本层的 Markdown 文件。
- 点击菜单头部的目录名，可直接在系统文件管理器中打开当前目录。
- 每个文件行的 `…` 菜单或右键菜单支持 **重命名…**（`F2`）、**复制文件路径** 与 **打开文件位置**。重命名在同一文件夹内原子完成，不覆盖同名文件，并同步更新已打开的标签、最近文件、关闭记录和恢复草稿。

## 写作与保存

- **新文档默认按一级标题命名**：保存尚未落盘的新文档时，保存对话框默认使用文档中首个一级标题（`# …`）作为文件名建议，自动清理 Markdown 标记与非法字符；没有可用一级标题时仍为“未命名.md”。另存为已有文档仍默认使用当前文件名。
- **宽屏正文自适应**：编辑列在笔记本宽度下保持 860px，在 1920px 以上随窗口加宽，2K 全屏最高 1120px，并保持大纲展开后的居中布局。
- **修复源码模式阅读位置**：从已滚动的排版视图切换到源码时，即使文档开头包含 `[!NOTE]` 提示块、HTML 实体或其他会被序列化转义的内容，也不再跳到靠后位置或文末；双向切换继续保留光标、选区和当前可见段落。

## 升级

从 **v0.1.6** 起可在 **帮助 → 检查更新…** 中下载并安装本版。使用 v0.1.5 及更早版本的用户请先手动安装 v0.1.6 或更高版本。

## 下载

- Windows 10/11 x64 可选 [安装版](https://github.com/Blackn-L/Lullquill/releases/download/v0.1.7/Lullquill_0.1.7_x64-setup.exe) 或 [便携版](https://github.com/Blackn-L/Lullquill/releases/download/v0.1.7/Lullquill_0.1.7_windows-x64-portable.zip)。
- macOS 10.15+ 请按处理器选择 [Apple Silicon](https://github.com/Blackn-L/Lullquill/releases/download/v0.1.7/Lullquill_0.1.7_macos-aarch64.dmg) 或 [Intel](https://github.com/Blackn-L/Lullquill/releases/download/v0.1.7/Lullquill_0.1.7_macos-x64.dmg)。
- Linux x86_64 可选 [Debian 包](https://github.com/Blackn-L/Lullquill/releases/download/v0.1.7/Lullquill_0.1.7_linux-x86_64.deb) 或 [AppImage](https://github.com/Blackn-L/Lullquill/releases/download/v0.1.7/Lullquill_0.1.7_linux-x86_64.AppImage)。

手动下载时建议核对 [SHA-256 校验值](https://github.com/Blackn-L/Lullquill/releases/download/v0.1.7/SHA256SUMS.txt)。Windows 和 Linux 包未签名。macOS 使用 ad-hoc 签名，未经公证，首次打开时可能需要在“隐私与安全性”中允许。

Windows 便携版在应用内更新时只替换程序。macOS 请先将应用从 DMG 拖至“应用程序”。Linux AppImage 所在目录需可写，Debian 包可能要求系统授权。`latest.json` 和 `.app.tar.gz` 供更新器使用。

[使用指南](https://blackn-l.github.io/Lullquill/) · [完整变更记录](https://github.com/Blackn-L/Lullquill/blob/v0.1.7/CHANGELOG.md) · [反馈问题](https://github.com/Blackn-L/Lullquill/issues)
```