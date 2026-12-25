# 发布手册

本文供维护者发布 Lullquill 版本时使用。当前版本 **0.1.4**（版本准备中，尚未打标签发布），桌面分发覆盖 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64；Web 预览与文档站点可移植，移动端未适配。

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

采用 SemVer；Lullquill 在 `0.1.x` 阶段用 patch 位交付向后兼容的功能与修复。Git tag 使用 `v0.1.4`，包版本使用 `0.1.4`。`0.1.1` 交付查找替换、恢复草稿、冲突保护、图片资源与多标签；`0.1.2` 修正便携说明；`0.1.3` 交付标签栏重绘、关于页 GitHub Star、同目录选择与 Windows 附加“打开方式”；`0.1.4` 修复安装版单实例自动升级与空文档幽灵滚动条，并完成工具链 TypeScript 迁移。Lullquill 不含内置自动更新器，用户通过 Releases 手动获取新版本。

发版前同步检查（0.1.4 实际值）：

| 位置 | 当前值 |
| --- | --- |
| `package.json` / `package-lock.json` 根版本 | `0.1.4` |
| `src-tauri/Cargo.toml` / `Cargo.lock` 的 `lullquill` 包 | `0.1.4` |
| `src-tauri/tauri.conf.json` `version`、`productName`、`identifier` | `0.1.4` / `Lullquill` / `com.lullquill.desktop` |
| `src/ui/dialogs.tsx` 关于对话框 | `v0.1.4` |
| `scripts/e2e-check.ts` 关于对话框断言 | `v0.1.4` |
| `CHANGELOG.md`、README、SECURITY、SUPPORT、使用/发布文档 | 对应版本与事实 |
| `.github/workflows/release.yml` 手动默认标签 | `v0.1.4` |
| `package.json` `engines.node` | `^22.18.0 \|\| >=24.0.0`（原生 TypeScript 工具脚本） |

`package-lock.json` 中其他依赖自身的版本不应批量替换；只改根项目字段。`Cargo.lock` 只改 `name = "lullquill"` 对应包的版本。

```powershell
Select-String -Path package.json,src-tauri/Cargo.toml,src-tauri/tauri.conf.json,src/ui/dialogs.tsx,scripts/e2e-check.ts,.github/workflows/release.yml -Pattern '0\.1\.3'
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

当前 0.1.4 开发分支验收基线：

| 项目 | 实测结果 |
| --- | --- |
| 应用严格类型检查 | `tsc --noEmit` 通过；Vite 配置与 `src/theme-init.ts` 通过严格检查 |
| 工具链类型检查 | `tsc -p tsconfig.tools.json` 通过；工具脚本独立配置对动态 `page.evaluate` DOM 回调保留宽松边界 |
| 生产构建 | 2,663 个模块；入口 JS 889.73 kB raw / 274.61 kB gzip；同目录菜单独立懒加载；`dist/theme-init.js` 1.07 kB 且 `index.html` 以相对 `./theme-init.js` 引用，无 classic-script 打包警告 |
| 首屏主题引导 | 阻断应用主模块后单独验证编译产物：`github-dark`、`paper`、非法值、无存储四种输入均正确设置 `data-theme`、`.dark`、`color-scheme` 与 `theme-color` |
| 前端单元测试 | Vitest **20 个文件，402 passed / 0 failed** |
| Rust | Windows **235 passed / 0 failed**；`cargo fmt --check` 与 `cargo clippy --locked --all-targets -- -D warnings` 通过 |
| 完整 Edge headless E2E | **41 个场景组，2060 passed / 0 failed**、`NO_CONSOLE_ERRORS`、exit 0；全部由 `node scripts/e2e-check.ts` 直接运行 |
| 文档站 | VitePress 构建通过 |
| 版本校验脚本 | `RELEASE_TAG=v0.1.4 node packaging/scripts/release-version.ts` 通过；不匹配标签退出 1 |
| NSIS 调试构建 | 真实 `npm run tauri build -- --debug --bundles nsis --ci` 成功；生成脚本无 `Page custom PageReinstall`，`Call LullquillUpgrade` 位于 `SetOutPath $INSTDIR` 之前，注册表写入/卸载清理仍被测试覆盖 |

### 2.1 0.1.4 修复的实际验证

- **空文档幽灵滚动条**：修复前 `1180×800` 下空文档与“长文后全选删除”均为 `scrollHeight=768 / clientHeight=690`、最大滚动 78px；修复后二者均为 `690/690`、最大滚动 0，且 `600/720/800/900/1200/1440` 高度均无幽灵范围。长欢迎文档仍可滚动并保留 `35vh` 底部过滚空间；`empty-editor-scroll` 的 27 项断言覆盖初始、短文本、长文输入→滚动→全选删除、底部过滚、可点击空白编辑面。
- **重开空白会话不再闪现欢迎页**：`desktop-saved-empty-startup` 用原生桥替身验证首次启动仍显示欢迎正文；写入 saved empty workspace 并阻塞恢复后，`ready=false` 阶段只有空白编辑器和正常写作占位，放行后仍是同一干净空标签，全程不含欢迎正文。
- **Windows 安装版自动升级**：在本机先静默安装官方 `v0.1.2` 安装包（注册版本 `0.1.2`），再运行包含本修复的 debug NSIS 构建。新安装器退出码 0、约 4.2 秒完成；注册版本变为 `0.1.3`（修复进入发布分支时版本号尚未 bump 为 `0.1.4`），安装目录只保留新版文件，桌面/开始菜单快捷方式保留，附加“打开方式”登记正常；随后静默卸载，注册表与快捷方式清理，测试安装目录移除。预存的应用数据目录未被本次测试删除。

### 2.2 验收边界

- **尚未在交互式向导中人工点击**升级/修复流程、运行中旧编辑器的确认关闭弹窗、旧卸载器缺失/失败分支；也未对官方 `v0.1.3` 安装版实际升级到 `v0.1.4` 做重复实机验证。静默升级路径与生成脚本已实测，交互路径复用 Tauri `Restart Manager` 提示与旧卸载器 `/S /UPDATE _?=` 语义。
- v0.1.4 未重做真实 Windows Tauri/WebView2 窗口人工验收、三主题人工截图签收或物理 macOS/Linux 实机验收；自动测试、跨平台 CI 与发布资产构建不等同于这些人工验收。
- Windows 可执行文件仍未代码签名；macOS 产物为 ad-hoc 签名未公证；Linux 包未签名。校验和只用于一致性，不是签名。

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

发布日期：2026-12-25（发布准备稿；GitHub Release 创建并核对资产后再执行 `gh release edit v0.1.4 --notes-file <file>`）。

```markdown
# Lullquill v0.1.4 · 落笔无声

发布日期：2026-12-25

Lullquill 是一个本地优先、轻量、所见即所得的 Markdown 编辑器。v0.1.4 是稳定性与工程基础设施更新：修正 Windows 安装版的单实例自动升级和所见即所得空文档的幽灵滚动条，并把项目中的全部 JavaScript 工具代码迁移为 TypeScript。查找替换、恢复草稿、冲突保护、图片资源、多标签、同目录快速选择与“打开方式”等既有能力保持兼容。

## 修复

- **重开已保存的空文档不再闪现欢迎正文**：欢迎文档只用于真正的首次启动。已有工作区记录时，桌面端先挂载空白的可编辑占位，异步恢复完成后再切换到保存的标签；空标签重开只显示正常的“开始写作，或直接粘贴 Markdown…”提示，不会短暂出现“欢迎使用 Lullquill”再被清空。恢复期间抢先输入的内容仍作为未保存标签保留。
- **Windows 安装版自动升级，不再询问“请勿卸载”**：安装或升级到新版时自动、静默、就地移除已注册的旧版本，再安装当前版本，系统中始终只保留一个已安装版本。旧版的快捷方式、AppUserModelId、自动启动登记、你的文档、恢复草稿与应用设置都会保留；交互式安装若发现旧版正在运行会先请求确认关闭。旧卸载器缺失、返回失败或旧主程序仍然存在时，安装会中止并给出中英文错误，不会在旧版旁边再安装一份可用程序。便携 zip 仍然不会注册文件关联或“打开方式”。
- **所见即所得空文档不再残留竖向滚动条**：编辑区域改为弹性填充顶部留白与 `35vh` 底部滚动余量之间的可用高度，不再被固定 `55vh` 最小高度撑出多余的 78px（默认 800px 窗口）滚动范围。空白文档、只写一两行的短文档，以及“先填入长文、滚到底、再全选删除”的场景都会立即回到 `scrollHeight = clientHeight`、无残留滚动位置；长文档仍正常滚动，最后一段仍可上移到舒适的底部留白位置。

## 改进

- **工具链全面 TypeScript 化**：`scripts/e2e-check.ts`、`scripts/visual-check.ts`、`packaging/scripts/release-version.ts` 直接由 Node 原生 TypeScript 类型剥离执行，仓库不再保留 `.js/.mjs` 源文件；Node 版本下限为 `^22.18.0 || >=24.0.0`。`npm run build` 在原有严格类型检查之后追加 `tsc -p tsconfig.tools.json`，CI/Release 工作流与文档同步更新。
- **首屏主题引导源码 TypeScript 化**：`public/theme-init.js` 改为 `src/theme-init.ts`，由 Vite 插件在开发时按需提供、构建时输出未哈希的 `dist/theme-init.js`，仍由 `index.html` 在样式与入口模块之前同步加载；保持 `script-src 'self'` CSP、深色/暖纸首屏不闪白的行为不变。
- **版本与发布元数据**：应用包、Tauri 配置、关于对话框、测试断言、发布说明与工作流默认标签同步为 `0.1.4`。

## 验证

- 前端：`npm run build` 通过（应用严格 `tsc` + 工具脚本 `tsc` + Vite 8，2,663 个模块）；入口 JS 889.73 kB raw / 274.61 kB gzip；`dist/theme-init.js` 1.07 kB 且相对路径引用无警告；Vitest **20 个文件 402 passed / 0 failed**。
- Rust：**235 passed / 0 failed**（Windows）；`cargo fmt --check`、`cargo clippy --locked --all-targets -- -D warnings` 通过。
- 浏览器：同一代码由 `node scripts/e2e-check.ts` 直接运行完整 Edge headless E2E，**41 个场景组、2060 passed / 0 failed、NO_CONSOLE_ERRORS、exit 0**；新增 `empty-editor-scroll` 27 项覆盖 600–1440px 空白/短文档、长文输入→滚动→全选删除复位、底部过滚与可点击空白编辑面；`desktop-saved-empty-startup` 6 项证明首次启动仍显示欢迎文档，而已保存空会话重开全程不闪现欢迎正文。
- 安装器：真实 Tauri CLI debug NSIS 构建通过，生成脚本确认使用 `nsis/installer.nsi` + `nsis/auto-upgrade.nsh` 且不再注册 `PageReinstall`；本机先静默安装官方 `v0.1.2`，再运行修复版安装器，约 4.2 秒完成自动替换，只保留 `0.1.3`（修复验证构建的版本号）文件与登记，快捷方式保留，随后卸载清理通过。
- 文档站构建通过；发布校验脚本 `packaging/scripts/release-version.ts` 对 `v0.1.4` 通过。跨平台发布资产由同一提交的 Release 工作流在 Windows、Ubuntu 22.04、macOS arm64 与 Intel runner 原生构建，精确结果以 Release 资产及 `SHA256SUMS.txt` 为准。

## 下载

- Windows x64：`Lullquill_0.1.4_x64-setup.exe`、`Lullquill_0.1.4_windows-x64-portable.zip`
- macOS：`Lullquill_0.1.4_macos-aarch64.dmg`、`Lullquill_0.1.4_macos-x64.dmg`
- Linux x86_64：`Lullquill_0.1.4_linux-x86_64.deb`、`Lullquill_0.1.4_linux-x86_64.AppImage`
- `SHA256SUMS.txt`：以上六件资产的 SHA-256 校验值

## 说明

- 完整使用文档：https://blackn-l.github.io/Lullquill/ · 问题反馈：https://github.com/Blackn-L/Lullquill/issues
- 支持 Windows 10/11 x64（WebView2）、macOS 10.15+ 与兼容的现代 Linux 桌面；完整 Web 版、iOS、Android 尚未发布。
- **升级与验收边界**：Windows 静默自动替换路径已用官方 `v0.1.2` → 修复版 debug 安装包实机验证；交互式向导中的点击、运行中确认关闭、旧卸载器异常分支尚未人工穷举，也未对官方 `v0.1.3` 安装版实际升级到 `0.1.4` 重复验收。便携 zip 不运行安装钩子，不注册文件关联或“打开方式”；只有 NSIS 安装版会附加登记 `md`/`markdown`/`mdown`/`mkd` 候选且不写默认值或 `UserChoice`。
- **已知限制**：同目录选择器只读、非递归、不读取文件内容；关于页 GitHub 入口只在桌面端调用系统默认浏览器，浏览器预览不会打开新标签页或弹窗；查找为字面量、不跨块，恢复是有界快照，标签共享一个编辑器，图片仅本地栅格（单张 ≤20 MiB），回收站与受保护中转文件需手动还原。界面目前为简体中文。
- Windows 可执行文件未代码签名，可能触发 SmartScreen；macOS 为 ad-hoc 签名且未公证，首次打开可能需在系统设置允许；Linux 包未签名。请只从本 Release 下载并核对 SHA-256，无内置自动更新器。许可证 MIT。
```
