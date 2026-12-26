# 发布手册

本文供维护者发布 Lullquill 版本时使用。当前版本 **0.15.0**，桌面分发覆盖 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64；Web 预览与文档站点可移植，移动端未适配。

## 0. 发布流程：分支 → PR → CI → 合入 main → 标签发布

**所有后续版本都必须通过 PR 合入 `main`，不得直接向 `main` 推送功能或版本提交。** 推荐顺序：

1. 从最新 `origin/main` 建分支，完成改动后更新版本号、CHANGELOG、README/使用文档及 `packaging/windows/使用说明.txt` 相关模板。
2. 推送分支并创建面向 `main` 的 PR。等待 `CI` 与 `Documentation` 的 PR 检查全部通过；任何失败都先读取真实日志定位根因，不通过放宽断言掩盖回归。
3. 经评审后把 PR 合入 `main`。`main` 的 `CI`、`Documentation` 与 Pages 部署应通过；Pages 地址为 `https://blackn-l.github.io/Lullquill/`。
4. 在已验证的 `main` 合并提交上创建并推送带注释的版本标签 `vX.Y.Z`；`.github/workflows/release.yml` 会自动构建四平台产物、核对版本、生成校验和并发布 GitHub Release。
5. 检查已发布 Release 的正文、版本、六件资产、`SHA256SUMS.txt` 与 `isDraft=false`；核对下载文件 SHA-256，必要时用 `gh release edit vX.Y.Z --notes-file <file>` 补充已审核的中文说明。
6. 发布后不要静默替换同名版本或移动标签；需要修复时递增版本并再次走 PR。当前没有内置自动更新器，用户通过 Releases 手动升级。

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

3. `publish` job 下载全部 artifact，核对恰好六个预期文件，按稳定排序生成 `SHA256SUMS.txt`。已有 Release 用 `gh release upload --clobber` 更新；不存在则由 `gh release create --title "Lullquill vX.Y.Z" --generate-notes --verify-tag` 创建，因此随后应核对并把正文更新为第 4 节人工审核的说明。

`.github/workflows/ci.yml` 在 Windows、Ubuntu 22.04、macOS arm64、macOS Intel 上运行前端构建/单测、`cargo fmt --check`、`cargo test --locked` 与 `cargo clippy --locked --all-targets -- -D warnings`；Windows job 还启动 Vite dev server 运行完整 Edge E2E（直接执行 `scripts/e2e-check.ts`）。PR 阶段即执行这些检查。

自动化工作流不含代码签名/公证证书，产物均为未签名或 ad-hoc 构建；正式多平台资产以 Actions 的原生产物为准。

## 1. 版本语义与字段

版本标签使用 `v0.15.0`，包版本使用 `0.15.0`。本版从 `0.1.4` 升级，新增图文、PDF 与 HTML 导出、专注写作、快速打开和本地版本历史。历次发布见[更新日志](../CHANGELOG.md)。用户通过 Releases 手动获取新版本。

发版前同步检查（0.15.0 实际值）：

| 位置 | 当前值 |
| --- | --- |
| `package.json` / `package-lock.json` 根版本 | `0.15.0` |
| `src-tauri/Cargo.toml` / `Cargo.lock` 的 `lullquill` 包 | `0.15.0` |
| `src-tauri/tauri.conf.json` `version`、`productName`、`identifier` | `0.15.0` / `Lullquill` / `com.lullquill.desktop` |
| `src/ui/dialogs.tsx` 关于对话框 | `v0.15.0` |
| `scripts/e2e/menus-dialogs.ts` 关于对话框断言 | `v0.15.0` |
| `CHANGELOG.md`、README、SECURITY、SUPPORT、使用/发布文档 | 对应版本与事实 |
| `.github/workflows/release.yml` 手动默认标签 | `v0.15.0` |
| `package.json` `engines.node` | `^22.18.0 \|\| >=24.0.0`（原生 TypeScript 工具脚本） |

`package-lock.json` 中其他依赖自身的版本不应批量替换；只改根项目字段。`Cargo.lock` 只改 `name = "lullquill"` 对应包的版本。

```powershell
Select-String -Path package.json,src-tauri/Cargo.toml,src-tauri/tauri.conf.json,src/ui/dialogs.tsx,scripts/e2e/menus-dialogs.ts,.github/workflows/release.yml -Pattern '0\.15\.0'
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
$env:RELEASE_TAG = 'v0.15.0'
node packaging/scripts/release-version.ts
```

使用候选提交的 CI 结果和安装包做验收。Windows 上检查首次安装、运行中升级、同版本重装和卸载。分别验证缺失卸载程序和卸载失败时的提示与静默日志。记录提交、平台、产物摘要和待复核项目。历史记录和实机步骤见[测试指南](TESTING.md)。

## 3. 产物核对

0.15.0 的预期资产名：

- `Lullquill_0.15.0_x64-setup.exe`、`Lullquill_0.15.0_windows-x64-portable.zip`
- `Lullquill_0.15.0_linux-x86_64.deb`、`Lullquill_0.15.0_linux-x86_64.AppImage`
- `Lullquill_0.15.0_macos-aarch64.dmg`、`Lullquill_0.15.0_macos-x64.dmg`
- `SHA256SUMS.txt`（对以上六件）

```powershell
gh release view v0.15.0 --repo Blackn-L/Lullquill
gh release download v0.15.0 --repo Blackn-L/Lullquill --pattern SHA256SUMS.txt --dir .\release-check
Get-Content .\release-check\SHA256SUMS.txt
```

发布后下载附件重新计算 SHA-256 与清单核对；Windows 可执行文件未 Authenticode 签名，macOS ad-hoc 未公证，Linux 包未签名，没有自动更新器或 SLSA 构建证明。

本地仍可用 GNU 工具链做 Windows 冒烟：`npm run tauri build -- --debug --bundles nsis`；GNU debug/release 可能打印 `.rsrc merge failure: multiple non-default manifests` 链接警告，属已知资源清单提示且退出码为 0。官方 Release 使用 MSVC 静态链接 WebView2 加载器。`dist/`、`src-tauri/target/`、`scripts/screenshots/`、`docs/node_modules/`、`docs/.vitepress/cache|dist` 与手工 `release/` 均被忽略，不提交二进制或临时验收数据。

## 4. v0.15.0 Release 说明

核对版本和附件后，用 `gh release edit v0.15.0 --notes-file <file>` 更新发布说明。

```markdown
# Lullquill v0.15.0 · 一篇 Markdown，多张图文

写完一篇 Markdown，现在可以直接预览和导出适合手机阅读的图文。所有排版和图片处理都在本机完成。

## 把文稿变成一组图

1. 打开文稿，选择 **文件 → 导出图文…**。如果只想分享几段，先选中它们。
2. 选择 3:4、1:1、9:16 或长图。可以按一、二级标题分页，也可以在源码中单独一行写 `<!-- page -->` 指定分页位置。
3. 用左右方向键翻页，检查断句和配图。在“更多设置”里调整字号、行距、边距、封面和署名。
4. 选择 PNG 或 JPEG，保存当前页或导出全部。批量导出会在选定位置新建文件夹，图片按页码排列。按 Esc 回到原来的编辑位置。

只在需要时加载图文功能，可在“视图”菜单关闭入口。文稿也能导出 PDF、独立 HTML，或复制为富文本。

## 写作和阅读

- 用快速打开搜索最近文件、标签、同目录文稿和章节，重开已关闭的文件时恢复阅读位置。
- 专注写作收起周围的控件。双击图片看原图，点击字数查看章节统计和预计阅读时间。
- 用 `[TOC]` 生成目录，跟随篇内或跨文档链接，按 `Ctrl+[`（macOS 用 `⌘[`）返回原处。
- 支持离线公式与 Mermaid 预览、脚注、正则查找替换预览、表格粘贴和代码块折行。
- 可将本地图片连同文稿另存，重新定位缺失图片，或从图片回收站还原。保存冲突时可以先对比差异，再决定保留哪个版本。

## 下载

- Windows 10/11 x64 可选 [安装版](https://github.com/Blackn-L/Lullquill/releases/download/v0.15.0/Lullquill_0.15.0_x64-setup.exe) 或 [便携版](https://github.com/Blackn-L/Lullquill/releases/download/v0.15.0/Lullquill_0.15.0_windows-x64-portable.zip)。
- macOS 10.15+ 请按处理器选择 [Apple Silicon](https://github.com/Blackn-L/Lullquill/releases/download/v0.15.0/Lullquill_0.15.0_macos-aarch64.dmg) 或 [Intel](https://github.com/Blackn-L/Lullquill/releases/download/v0.15.0/Lullquill_0.15.0_macos-x64.dmg)。
- Linux x86_64 可选 [Debian 包](https://github.com/Blackn-L/Lullquill/releases/download/v0.15.0/Lullquill_0.15.0_linux-x86_64.deb) 或 [AppImage](https://github.com/Blackn-L/Lullquill/releases/download/v0.15.0/Lullquill_0.15.0_linux-x86_64.AppImage)。

手动下载升级，建议核对 [SHA-256 校验值](https://github.com/Blackn-L/Lullquill/releases/download/v0.15.0/SHA256SUMS.txt)。Windows 和 Linux 包未签名。macOS 使用 ad-hoc 签名，未经公证，首次打开时可能需要在“隐私与安全性”中允许。

## 使用说明

- 图文导出使用文档目录内的相对路径图片或内嵌栅格图片。远程或无法读取的图片用文字代替。表格按行排版，公式保留 LaTeX 文本。
- 本地版本历史保存覆盖前的纯文本，最长保留 30 天，每篇最多 20 版。可以比较内容、恢复为独立草稿或在版本历史窗口清除记录。
- macOS 上的 PDF 和打印功能需要 macOS 11 或更高版本。Windows、Linux 的页码显示取决于系统 WebView。

[使用指南](https://blackn-l.github.io/Lullquill/) · [完整变更记录](https://github.com/Blackn-L/Lullquill/blob/v0.15.0/CHANGELOG.md) · [反馈问题](https://github.com/Blackn-L/Lullquill/issues)
```
