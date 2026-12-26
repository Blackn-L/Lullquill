# 发布手册

本文供维护者发布 Lullquill 版本时使用。当前版本 **0.1.4**，桌面分发覆盖 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64；Web 预览与文档站点可移植，移动端未适配。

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

采用 SemVer；Lullquill 在 `0.1.x` 阶段用 patch 位交付向后兼容的功能与修复。Git tag 使用 `v0.1.4`，包版本使用 `0.1.4`。`0.1.1` 交付查找替换、恢复草稿、冲突保护、图片资源与多标签；`0.1.2` 修正便携说明；`0.1.3` 交付标签栏重绘、关于页 GitHub Star、同目录选择与 Windows 附加“打开方式”；`0.1.4` 修复安装版单实例自动升级与空文档幽灵滚动条，完成工具链 TypeScript 迁移，并纳入真机 QA 确认的干净文件误标脏、任务标记、同目录选择焦点、菜单栏点击、标签栏滚轮与多脏标签退出后的活动标签恢复等回归修复，包括有序列表拆分后的 Markdown 往返保真、同目录异步读取的焦点与过期选择防护、退出中止后的活动标签/源码视图/选区滚动与原始草稿恢复；并交付中键关闭标签、首次欢迎占位原地转为普通空白文档、恢复草稿内嵌图片可读预览，以及带启动文件冷启动不再闪现欢迎正文等体验润色。Lullquill 不含内置自动更新器，用户通过 Releases 手动获取新版本。

发版前同步检查（0.1.4 实际值）：

| 位置 | 当前值 |
| --- | --- |
| `package.json` / `package-lock.json` 根版本 | `0.1.4` |
| `src-tauri/Cargo.toml` / `Cargo.lock` 的 `lullquill` 包 | `0.1.4` |
| `src-tauri/tauri.conf.json` `version`、`productName`、`identifier` | `0.1.4` / `Lullquill` / `com.lullquill.desktop` |
| `src/ui/dialogs.tsx` 关于对话框 | `v0.1.4` |
| `scripts/e2e/menus-dialogs.ts` 关于对话框断言 | `v0.1.4` |
| `CHANGELOG.md`、README、SECURITY、SUPPORT、使用/发布文档 | 对应版本与事实 |
| `.github/workflows/release.yml` 手动默认标签 | `v0.1.4` |
| `package.json` `engines.node` | `^22.18.0 \|\| >=24.0.0`（原生 TypeScript 工具脚本） |

`package-lock.json` 中其他依赖自身的版本不应批量替换；只改根项目字段。`Cargo.lock` 只改 `name = "lullquill"` 对应包的版本。

```powershell
Select-String -Path package.json,src-tauri/Cargo.toml,src-tauri/tauri.conf.json,src/ui/dialogs.tsx,scripts/e2e/menus-dialogs.ts,.github/workflows/release.yml -Pattern '0\.1\.4'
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
$env:RELEASE_TAG = 'v0.1.4'
node packaging/scripts/release-version.ts
```

使用候选提交的 CI 结果和安装包做验收。Windows 上检查首次安装、运行中升级、同版本重装和卸载。分别验证缺失卸载程序和卸载失败时的提示与静默日志。记录提交、平台、产物摘要和待复核项目。历史记录和实机步骤见[测试指南](TESTING.md)。

## 3. 产物核对

0.1.4 的预期资产名：

- `Lullquill_0.1.4_x64-setup.exe`、`Lullquill_0.1.4_windows-x64-portable.zip`
- `Lullquill_0.1.4_linux-x86_64.deb`、`Lullquill_0.1.4_linux-x86_64.AppImage`
- `Lullquill_0.1.4_macos-aarch64.dmg`、`Lullquill_0.1.4_macos-x64.dmg`
- `SHA256SUMS.txt`（对以上六件）

```powershell
gh release view v0.1.4 --repo Blackn-L/Lullquill
gh release download v0.1.4 --repo Blackn-L/Lullquill --pattern SHA256SUMS.txt --dir .\release-check
Get-Content .\release-check\SHA256SUMS.txt
```

发布后下载附件重新计算 SHA-256 与清单核对；Windows 可执行文件未 Authenticode 签名，macOS ad-hoc 未公证，Linux 包未签名，没有自动更新器或 SLSA 构建证明。

本地仍可用 GNU 工具链做 Windows 冒烟：`npm run tauri build -- --debug --bundles nsis`；GNU debug/release 可能打印 `.rsrc merge failure: multiple non-default manifests` 链接警告，属已知资源清单提示且退出码为 0。官方 Release 使用 MSVC 静态链接 WebView2 加载器。`dist/`、`src-tauri/target/`、`scripts/screenshots/`、`docs/node_modules/`、`docs/.vitepress/cache|dist` 与手工 `release/` 均被忽略，不提交二进制或临时验收数据。

## 4. v0.1.4 Release 说明

核对版本和附件后，用 `gh release edit v0.1.4 --notes-file <file>` 更新发布说明。

```markdown
# Lullquill v0.1.4 · 落笔无声

Lullquill 是一个本地优先的所见即所得 Markdown 编辑器。v0.1.4 改进了 Windows 升级、草稿恢复、长文档解析和多标签编辑。

## 新增

- 鼠标中键可关闭标签，未保存的文档会先询问如何处理。
- 在欢迎页按 `Ctrl+N` 或点击 `+`，即可原地开始写作。
- 恢复草稿预览用简短的图片说明替代大段内嵌图片数据。
- 在源码模式中先按 `Esc`，再按 `Tab` 或 `Shift+Tab` 就能移出编辑区。在正文的外部链接上按 `Ctrl+K`（macOS 用 `⌘K`）后可选择“打开链接”。

## 修复

- 重开文档时直接进入保存的工作区，启动期间的新建标签和输入会保留。
- 选择“稍后处理”后，旧草稿和后续新编辑分别保留。退出时可逐个处理未保存标签，取消时恢复源码正文、选区和滚动位置。退出期间继续编辑会保留窗口。
- 保存与切换文件、处理外部修改同时发生时，保护新输入和恢复草稿。重新载入 Markdown 时保留嵌套罗马数字列表和任务编号。
- 修正源码自动换行后的查找与大纲定位。查找栏为正文留出空间，窄窗口中控件自动换行。
- 修复空文档多余滚动条、非段落结尾文件误报未保存、窄屏字数截断等问题。
- 列表转换为任务时保留相邻项、嵌套层级和原编号规则。改进长文档的解析速度。
- 同目录文件加载期间可继续在查找框中输入。修复菜单悬停后点击即关闭的问题，标签栏溢出时支持纵向滚轮。
- Windows 安装器自动替换已注册的旧版本。缺少卸载程序时会显示对应的处理提示。

## 改进

- 减少滚动时的大纲计算和输入时的标签栏更新，按需加载文档图片。
- 提高三套主题的文字与焦点对比度，适配系统强制颜色模式，修正 macOS 快捷键标注。
- 拆分编辑器会话、工作区和退出流程，按功能组织浏览器回归测试。
- 工具脚本和首屏主题引导迁移到 TypeScript。开发需要 Node.js `^22.18.0` 或 `>=24.0.0`。

## 下载

- Windows x64：`Lullquill_0.1.4_x64-setup.exe`、`Lullquill_0.1.4_windows-x64-portable.zip`
- macOS：`Lullquill_0.1.4_macos-aarch64.dmg`、`Lullquill_0.1.4_macos-x64.dmg`
- Linux x86_64：`Lullquill_0.1.4_linux-x86_64.deb`、`Lullquill_0.1.4_linux-x86_64.AppImage`
- `SHA256SUMS.txt`：以上六件资产的 SHA-256 校验值

## 说明

- 完整使用文档：https://blackn-l.github.io/Lullquill/ · 问题反馈：https://github.com/Blackn-L/Lullquill/issues
- 支持 Windows 10/11 x64（WebView2）、macOS 10.15+ 与兼容的现代 Linux 桌面；完整 Web 版、iOS、Android 尚未发布。
- **已知限制**：同目录选择器只读、非递归、不读取文件内容；关于页 GitHub 入口只在桌面端调用系统默认浏览器，浏览器预览不会打开新标签页或弹窗；查找为字面量、不跨块，恢复是有界快照，标签共享一个编辑器，图片仅本地栅格（单张 ≤20 MiB），回收站与受保护中转文件需手动还原。界面目前为简体中文。
- Windows 可执行文件未代码签名，可能触发 SmartScreen；macOS 为 ad-hoc 签名且未公证，首次打开可能需在系统设置允许；Linux 包未签名。请只从本 Release 下载并核对 SHA-256，无内置自动更新器。许可证 MIT。
```
