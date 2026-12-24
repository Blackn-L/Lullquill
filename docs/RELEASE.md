# 发布手册

本文供维护者发布 Lullquill 版本时使用。当前版本 **0.1.2**，桌面分发覆盖 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64；Web 预览与文档站点可移植，移动端未适配。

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

1. `packaging/scripts/release-version.mjs` 要求标签去掉 `v` 后与 `package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 完全一致。
2. 四个 GitHub 原生 runner 分别执行 `npm ci`、类型检查/构建、前端单测和 Tauri 打包：

   | Runner | 产物 |
   | --- | --- |
   | `windows-latest` x64 | NSIS 安装包、便携 zip（按 `__VERSION__` 生成 `使用说明.txt`，根目录含 exe/说明/示例，GNU 临时带 DLL 时也一并收齐） |
   | `ubuntu-22.04` x64 | `.deb` + AppImage（设置可执行位） |
   | `macos-15` arm64 | ad-hoc 签名 `.app` + `Lullquill_<版本>_macos-aarch64.dmg` |
   | `macos-15-intel` x64 | ad-hoc 签名 `.app` + `Lullquill_<版本>_macos-x64.dmg` |

3. `publish` job 下载全部 artifact，核对恰好六个预期文件，按稳定排序生成 `SHA256SUMS.txt`。已有 Release 用 `gh release upload --clobber` 更新；不存在则由 `gh release create --title "Lullquill vX.Y.Z" --generate-notes --verify-tag` 创建，因此随后应核对并把正文更新为第 4 节人工审核的说明。

`.github/workflows/ci.yml` 在 Windows、Ubuntu 22.04、macOS arm64、macOS Intel 上运行前端构建/单测、`cargo fmt --check`、`cargo test --locked` 与 `cargo clippy --locked --all-targets -- -D warnings`；Windows job 还启动 Vite dev server 运行完整 Edge E2E。PR 阶段即执行这些检查。

自动化工作流不含代码签名/公证证书，产物均为未签名或 ad-hoc 构建；正式多平台资产以 Actions 的原生产物为准。

## 1. 版本语义与字段

采用 SemVer：MAJOR 不兼容变更；MINOR 向后兼容功能；PATCH 向后兼容修复或文档更正。Git tag 使用 `v0.1.2`，包版本使用 `0.1.2`。`0.1.1` 交付新增写作工作流；`0.1.2` 修正其便携包内过期的范围说明并加测试，应用功能与0.1.1相同。Lullquill 不含内置自动更新器，用户通过 Releases 手动获取新版本。

发版前同步检查（0.1.2 实际值）：

| 位置 | 当前值 |
| --- | --- |
| `package.json` / `package-lock.json` 根版本 | `0.1.2` |
| `src-tauri/Cargo.toml` / `Cargo.lock` 的 `lullquill` 包 | `0.1.2` |
| `src-tauri/tauri.conf.json` `version`、`productName`、`identifier` | `0.1.2` / `Lullquill` / `com.lullquill.desktop` |
| `src/ui/dialogs.tsx` 关于对话框 | `v0.1.2` |
| `scripts/e2e-check.mjs` 关于对话框断言 | `v0.1.2` |
| `CHANGELOG.md`、README、SECURITY、SUPPORT、使用/发布文档 | 对应版本与事实 |
| `.github/workflows/release.yml` 手动默认标签 | `v0.1.2` |

`package-lock.json` 中其他依赖自身的 `0.1.0` 等版本不应批量替换；只改根项目字段。`Cargo.lock` 只改 `name = "lullquill"` 对应包的版本。

```powershell
Select-String -Path package.json,src-tauri/Cargo.toml,src-tauri/tauri.conf.json,src/ui/dialogs.tsx,.github/workflows/release.yml -Pattern '0\.1\.1'
```

## 2. 发布前验证（本地与 PR CI）

```powershell
npm ci
npm run build
npm test
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
npm ci --prefix docs
npm run build --prefix docs
```

完整浏览器 E2E：另开终端运行 `npm run dev`，执行 `node scripts/e2e-check.mjs`。当前 0.1.2 验收基线：Vitest **18 个文件 363 passed**、Rust **215 passed（Windows）**、Edge headless E2E **38 组 1830 passed / 0 failed / NO_CONSOLE_ERRORS**、Vite 构建 **2,661 模块**、文档站构建通过。入口 JS 为 888.11 kB raw / 274.11 kB gzip；这些数字随依赖/代码变动以实际日志为准。

真实 Windows 11 Tauri/WebView2 debug 窗口已用 cua 验收：启动参数、原生查找/全部替换、保存、外部修改重载、脏冲突覆盖、源码替换撤销、标签 `+`/Ctrl+Tab/关闭确认、主题菜单键盘焦点、系统剪贴板位图去重、恢复快照强杀重启恢复。**未在真实桌面窗口覆盖**：运行时 Explorer 文件拖入、原生另存为路径选择、安装包升级；**未在物理 macOS/Linux 设备**验收新原生流程，由发布前 CI 与后续实机反馈补充。

## 3. 产物核对与手动构建边界

自动发布产物名称：

- `Lullquill_<版本>_x64-setup.exe`、`Lullquill_<版本>_windows-x64-portable.zip`
- `Lullquill_<版本>_linux-x86_64.deb`、`Lullquill_<版本>_linux-x86_64.AppImage`
- `Lullquill_<版本>_macos-aarch64.dmg`、`Lullquill_<版本>_macos-x64.dmg`
- `SHA256SUMS.txt`（对以上六件）

```powershell
gh release view v0.1.2 --repo Blackn-L/Lullquill
gh release download v0.1.2 --repo Blackn-L/Lullquill --pattern SHA256SUMS.txt --dir .\release-check
Get-Content .\release-check\SHA256SUMS.txt
```

发布后下载附件重新计算 SHA-256 与清单核对；Windows 可执行文件未 Authenticode 签名，macOS ad-hoc 未公证，Linux 包未签名，没有自动更新器或 SLSA 构建证明。校验和只用于一致性，不是签名。

本地仍可用 GNU 工具链做 Windows 冒烟：`npm run tauri build -- --bundles nsis`；GNU debug/release 可能打印 `.rsrc merge failure: multiple non-default manifests` 链接警告，属已知资源清单提示且退出码为0。官方 Release 使用 MSVC 静态链接 WebView2 加载器。`dist/`、`src-tauri/target/`、`scripts/screenshots/`、`docs/node_modules/`、`docs/.vitepress/cache|dist` 与手工 `release/` 均被忽略，不提交二进制或临时验收数据。

## 4. v0.1.2 Release 说明

发布日期：2026-12-24。以下正文已按发布门禁审核，可用于 `gh release edit v0.1.2 --notes-file <file>`。

```markdown
# Lullquill v0.1.2 · 落笔无声

发布日期：2026-12-24

Lullquill 是一个本地优先、轻量、所见即所得的 Markdown 编辑器。v0.1.2 是文档修正版本，应用功能与 v0.1.1 相同：修正 Windows 便携包内使用说明的过期功能范围，并增加打包文案回归测试；推荐下载本版本。提供 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64 安装包。

## 此版本修正

- Windows 便携包内 `使用说明.txt` 不再错误声称缺少查找替换、自动恢复、多标签或图片资源；同步说明关键边界。
- 关于对话框、安装包/应用元数据、Release 默认标签与当前使用文档同步为 `0.1.2`。
- 新增打包配置测试，防止随包说明与已交付功能再次脱节。

## 亮点

- **查找与替换**：`Ctrl+F` / `Ctrl+H`，所见即所得与源码双模式高亮、大小写/全词、逐项/全部替换；富文本保留粗体、链接、行内代码等 marks，源码替换支持逐次原生撤销并保留更早键入历史。
- **自动恢复草稿**：尾随去抖约 1.2 秒、最长约 5 秒周期快照写入独立本地恢复区，不写回原文件；崩溃重启逐份恢复/丢弃/稍后，启动期间输入的新标签不会被覆盖。
- **冲突安全保存**：外部修改指纹轮询与聚焦检查；干净文件自动重载，脏文件可选择重新载入、显式覆盖、另存为或取消；缺失文件可明确重建，另存为冲突绑定实际目标。
- **本地图片资源**：粘贴或拖入栅格图片保存到文档同级 `assets/` 并插入相对 Markdown；资源管理支持引用/未引用/缺失提示、引用感知重命名与可逆移至 `.lullquill-trash/`。Windows 剪贴板一次位图粘贴只插入一张，连续两次粘贴各保留一张。
- **多标签与最近文件**：`+`、`Ctrl+N/W/Tab`、最近 10 份本地文件、会话恢复与逐脏标签退出确认；单编辑器切换不保留每标签独立撤销历史。
- **无障碍与响应式**：三主题实色键盘焦点、AA 对比度、可访问标签/菜单结构、宽松命中区、320–390px 窄预览无裁切；大纲使用合成滑动而非逐帧宽度布局动画。
- **更轻的首屏入口**：React/ReactDOM 与懒加载模态移出入口，入口 JS 约缩小 19%；这是一项关键入口包优化，不承诺总加载量或低端设备启动时间同步下降。

## 验证

- 前端：TypeScript 7 + Vite 8 构建通过（2,661 模块）；Vitest 18 个文件 363 passed / 0 failed；随包 Windows 说明由真实 Release 产物校验版本与内容。
- Rust：Windows 215 passed / 0 failed；`cargo fmt --check` 与 `cargo clippy --locked --all-targets -- -D warnings` 通过；同一提交由四平台 CI 矩阵验证。
- 浏览器：Edge headless E2E 38 个场景组、1830 passed / 0 failed、无控制台错误；覆盖原生 mock 契约、保存/恢复竞态、查找替换撤销与格式、剪贴板去重、键盘焦点/对比度/ARIA/窄屏回归。
- 真实原生窗口：Windows 11 Tauri/WebView2 debug 构建经 cua 验收启动参数、查找替换、落盘与冲突覆盖、恢复草稿强杀重启、标签、主题菜单焦点与真实剪贴板位图粘贴。
- 同提交的 Release 工作流在 Windows、Ubuntu 22.04、macOS arm64 与 Intel runner 原生构建；精确构建结果以 Release 资产及随附 `SHA256SUMS.txt` 为准。

## 下载

- Windows x64：`Lullquill_0.1.2_x64-setup.exe`、`Lullquill_0.1.2_windows-x64-portable.zip`
- macOS：`Lullquill_0.1.2_macos-aarch64.dmg`、`Lullquill_0.1.2_macos-x64.dmg`
- Linux x86_64：`Lullquill_0.1.2_linux-x86_64.deb`、`Lullquill_0.1.2_linux-x86_64.AppImage`
- `SHA256SUMS.txt`：以上六件资产的 SHA-256 校验值

## 说明

- 完整使用文档：https://blackn-l.github.io/Lullquill/
- 支持 Windows 10/11 x64（WebView2）、macOS 10.15+ 与兼容的现代 Linux 桌面；完整 Web 版、iOS、Android 尚未发布。
- Windows 可执行文件未代码签名，可能触发 SmartScreen；macOS 为 ad-hoc 签名且未公证，首次打开可能需在系统设置允许；Linux 包未签名。请只从本 Release 下载并核对 SHA-256，无内置自动更新器。
- 查找为字面量、不跨块，不支持正则；恢复是有界快照而非完整版本历史；标签共享一个编辑器；图片仅本地栅格（单张 ≤20 MiB），回收站及崩溃受保护中转文件需手动还原，不会上传或云同步。
- **下载提示**：`v0.1.1` 应用本体可用，但其便携包内附旧范围说明；v0.1.2 已更正说明并按同一门禁重新构建，推荐使用 v0.1.2。物理 macOS/Linux 上的原生撤销、系统拖放与路径细节仍欢迎实机反馈。界面目前为简体中文；许可证 MIT。
```
