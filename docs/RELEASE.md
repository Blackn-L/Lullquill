# 发布手册

本文供维护者发布 Lullquill 版本时使用。当前版本 **0.1.3**，桌面分发覆盖 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64；Web 预览与文档站点可移植，移动端未适配。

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

自动化工作流不含代码签名/公证证书，产物均为未签名或 ad-hoc 构建；正式多平台资产以 Actions 的原生产物为准。Windows 安装包的附加 Markdown“打开方式”登记来自 `src-tauri/nsis/file-associations.nsh`（经 `bundle.windows.nsis.installerHooks` 接入）；它只随 NSIS 安装版生效，便携 zip 不包含该登记。

## 1. 版本语义与字段

采用 SemVer：MAJOR 不兼容变更；MINOR 向后兼容功能；PATCH 向后兼容修复或文档更正。Git tag 使用 `v0.1.3`，包版本使用 `0.1.3`。`0.1.1` 交付新增写作工作流；`0.1.2` 修正其便携包内过期的范围说明并加测试，应用功能与 0.1.1 相同；`0.1.3` 在 patch 位交付标签栏重绘、关于页 GitHub Star 入口、同文件夹 Markdown 快速选择与 Windows 安装版附加“打开方式”登记（版本号由维护者明确指定为 `0.1.3`）。Lullquill 不含内置自动更新器，用户通过 Releases 手动获取新版本。

发版前同步检查（0.1.3 实际值）：

| 位置 | 当前值 |
| --- | --- |
| `package.json` / `package-lock.json` 根版本 | `0.1.3` |
| `src-tauri/Cargo.toml` / `Cargo.lock` 的 `lullquill` 包 | `0.1.3` |
| `src-tauri/tauri.conf.json` `version`、`productName`、`identifier` | `0.1.3` / `Lullquill` / `com.lullquill.desktop` |
| `src/ui/dialogs.tsx` 关于对话框 | `v0.1.3` |
| `scripts/e2e-check.mjs` 关于对话框断言 | `v0.1.3` |
| `src-tauri/tauri.conf.json` Windows NSIS | `installMode: "currentUser"`、`installerHooks: "nsis/file-associations.nsh"`；不声明 `bundle.fileAssociations` |
| `CHANGELOG.md`、README、SECURITY、SUPPORT、使用/发布文档 | 对应版本与事实 |
| `.github/workflows/release.yml` 手动默认标签 | `v0.1.3` |

`package-lock.json` 中其他依赖自身的 `0.1.0` 等版本不应批量替换；只改根项目字段。`Cargo.lock` 只改 `name = "lullquill"` 对应包的版本。

```powershell
Select-String -Path package.json,src-tauri/Cargo.toml,src-tauri/tauri.conf.json,src/ui/dialogs.tsx,scripts/e2e-check.mjs,.github/workflows/release.yml -Pattern '0\.1\.2'
```

该命令应无输出；有输出说明仍有指向上一版的当前版本元数据或断言未同步。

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

完整浏览器 E2E：另开终端运行 `npm run dev`，执行 `node scripts/e2e-check.mjs`。

当前 0.1.3 验收基线（以实际日志为准）：

| 项目 | 结果 |
| --- | --- |
| 前端单元测试 | Vitest **20 个文件，400 passed / 0 failed** |
| Rust 单元测试 | **235 passed / 0 failed**（本机 Windows） |
| Rust 静态门禁 | `cargo fmt --check` 通过；`cargo clippy --locked --all-targets -- -D warnings` 通过 |
| 前端生产构建 | Vite 构建 **2,663 个模块**；入口 JS **889.69 kB raw / 274.61 kB gzip**；同目录快速选择为独立懒加载 chunk（**7.94 kB raw / 3.22 kB gzip**） |
| Windows debug NSIS 构建 | 使用真实 Tauri CLI 构建，退出码 **0**；hook 已编入安装器并核对真实生成模板 |
| 完整 Edge headless E2E | **39 个场景组，2027 passed / 0 failed**、`NO_CONSOLE_ERRORS`、exit 0（同一提交全量复验，不沿用旧版的 38 组 1830 项） |
| 四平台 CI / Release | 同一提交由 Windows、Ubuntu 22.04、macOS arm64 与 Intel runner 原生构建与测试，精确结论以 GitHub Actions / Releases 为准 |

真实本机验收与残余边界：

- `v0.1.3` 的 NSIS hook（`src-tauri/nsis/file-associations.nsh`）已在本地 debug 安装包中编译通过，并核对了真实生成的 NSIS 模板中的登记写入与卸载清理逻辑。**尚未在干净 Windows 机器上实际执行本版安装包的安装、升级、卸载，也没有在资源管理器右键“打开方式”或系统默认应用设置中实际选择 Lullquill 做人工验收。** 跨平台发布资产由 CI 构建，不在本机产出。
- 本版没有重复 v0.1.1/v0.1.2 的真实 Windows Tauri/WebView2 debug 窗口人工验收；当时的结论属于历史基线（见 `docs/TESTING.md` 7.3），不覆盖 v0.1.3 的标签外观、关于页 GitHub 入口、同目录菜单或安装器关联登记。
- **未在物理 macOS/Linux 设备**验收原生流程，由发布前 CI 与后续实机反馈补充。浏览器 E2E 仍在非 Tauri 环境通过注入桌面桥替身运行，不等同真实安装版验收。

## 3. 产物核对与手动构建边界

自动发布产物名称：

- `Lullquill_<版本>_x64-setup.exe`、`Lullquill_<版本>_windows-x64-portable.zip`
- `Lullquill_<版本>_linux-x86_64.deb`、`Lullquill_<版本>_linux-x86_64.AppImage`
- `Lullquill_<版本>_macos-aarch64.dmg`、`Lullquill_<版本>_macos-x64.dmg`
- `SHA256SUMS.txt`（对以上六件）

v0.1.3 对应的确切资产名为：

- `Lullquill_0.1.3_x64-setup.exe`、`Lullquill_0.1.3_windows-x64-portable.zip`
- `Lullquill_0.1.3_linux-x86_64.deb`、`Lullquill_0.1.3_linux-x86_64.AppImage`
- `Lullquill_0.1.3_macos-aarch64.dmg`、`Lullquill_0.1.3_macos-x64.dmg`
- `SHA256SUMS.txt`

```powershell
gh release view v0.1.3 --repo Blackn-L/Lullquill
gh release download v0.1.3 --repo Blackn-L/Lullquill --pattern SHA256SUMS.txt --dir .\release-check
Get-Content .\release-check\SHA256SUMS.txt
```

发布后下载附件重新计算 SHA-256 与清单核对；Windows 可执行文件未 Authenticode 签名，macOS ad-hoc 未公证，Linux 包未签名，没有自动更新器或 SLSA 构建证明。校验和只用于一致性，不是签名。

本地仍可用 GNU 工具链做 Windows 冒烟：`npm run tauri build -- --bundles nsis`；GNU debug/release 可能打印 `.rsrc merge failure: multiple non-default manifests` 链接警告，属已知资源清单提示且退出码为 0。官方 Release 使用 MSVC 静态链接 WebView2 加载器。v0.1.3 已用真实 Tauri CLI 完成一次 debug NSIS 构建以验证 `installerHooks` 能编译进安装器并检查生成的模板；debug 产物只作本地构建证据，不是已执行实机安装的验收，也不作为发布资产。`dist/`、`src-tauri/target/`、`scripts/screenshots/`、`docs/node_modules/`、`docs/.vitepress/cache|dist` 与手工 `release/` 均被忽略，不提交二进制或临时验收数据。

## 4. v0.1.3 Release 说明

发布日期：2026-12-25。以下正文已按发布门禁审核并回填完整 Edge E2E 实测数字，可用于 `gh release edit v0.1.3 --notes-file <file>`。

```markdown
# Lullquill v0.1.3 · 落笔无声

发布日期：2026-12-25

Lullquill 是一个本地优先、轻量、所见即所得的 Markdown 编辑器。v0.1.3 在 v0.1.1 / v0.1.2 的写作工作流之上，重绘标签栏、加入同文件夹 Markdown 快速选择与 GitHub Star 入口，并让 Windows 安装版以不抢占默认应用的方式登记 Markdown“打开方式”。提供 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64 安装包，以及 Windows 便携 zip。

## 新增

- **同文件夹 Markdown 快速选择**：标签栏右侧新增以当前文件夹命名的入口（窄屏仅显示文件夹图标，保留无障碍名称）。展开后只读列出当前文档所在文件夹这一层的普通文件，不递归、不读取文件内容，跳过符号链接与 junction 等非普通项；支持 `md`、`markdown`、`mdown`、`mkd`、`txt`（扩展名仅 ASCII 忽略大小写），按文件名不区分大小写排序。菜单显示文件夹名、完整路径与篇数，当前文档以中性高亮与 ✓ 标出，已打开但未保存的标签带琥珀色圆点；点击条目会打开新标签，或聚焦同一文件的已有标签。未保存的欢迎文档会提示保存后启用，加载中、空文件夹与读取失败都有就地反馈。
- **关于页 GitHub Star 入口**：“帮助 → 关于 Lullquill”新增仓库链接 https://github.com/Blackn-L/Lullquill 与“在 GitHub 上为 Lullquill 点个 Star”入口。桌面端经白名单校验的 `open_external` 交给系统默认浏览器；浏览器预览不会回退到新标签页、窗口或弹窗。
- **Windows 安装版附加 Markdown“打开方式”**：NSIS 安装钩子为当前用户注册自有的 `Lullquill.Markdown` ProgID，在 `md`、`markdown`、`mdown`、`mkd` 的 `OpenWithProgids` 下附加候选，并登记每用户应用条目与系统默认应用能力声明，让资源管理器“打开方式”和 Windows 默认应用设置能够发现 Lullquill。不登记 `.txt`；不写入扩展名默认值或受保护的 `UserChoice`，不会替换你现有的默认 Markdown 程序。卸载仅移除 Lullquill 自己写入的键值。安装器刻意不使用 Tauri `bundle.fileAssociations`，因为其宏会覆盖扩展名的默认处理程序，重装时的备份也可能在卸载后留下悬空 ProgID。**该登记只随 NSIS 安装版（安装或升级后）生效，便携 zip 不注册文件关联或“打开方式”。**

## 改进

- **标签栏重绘**：移除活动标签顶部的高饱和蓝色强调线，改为哑光中性画布胶囊（圆角 8px，标签栏仍高 38px），活动标签由三套主题各自新增的 `--lq-shadow-tab` 外阴影轻微抬升；语义令牌契约由 112 项增至 113 项。键盘聚焦时仍显示实心语义焦点色的内嵌焦点环。标签切换、关闭、ARIA、溢出滚动与窄屏布局保持不变。
- **更清晰的随包与在线说明**：Windows 便携版 `使用说明.txt` 与在线使用指南同步补充同目录快速选择、标签栏外观、关于页 GitHub 入口，并明确区分便携版与 NSIS 安装版在文件关联上的差异。关于对话框、安装包/应用元数据、Release 默认标签与版本断言同步为 `0.1.3`。

## 修复

- 修正活动标签外阴影被横向滚动视口裁切的问题：为标签滚动容器扩出 3px 阴影绘制区，布局尺寸与滚动行为不变。

## 验证

- 前端：TypeScript 7 + Vite 8 构建通过（2,663 个模块）；入口 JS 889.69 kB raw / 274.61 kB gzip，同目录快速选择为独立懒加载 chunk（7.94 kB raw / 3.22 kB gzip）；Vitest **20 个文件 400 passed / 0 failed**，新增 `folder` 视图模型/路径语义与 `about-github` 契约测试，并扩展主题、标签无障碍与打包配置断言。
- Rust：**235 passed / 0 failed**（本机 Windows），含只读同目录列举的扩展名过滤、非递归、排序、只读与错误路径；符号链接用例在具备权限的 Unix CI 实际建链执行，无建链权限的 Windows 普通账户按测试条件跳过建链断言（实现仍以文件类型严格过滤符号链接与 junction）；`cargo fmt --check` 与 `cargo clippy --locked --all-targets -- -D warnings` 通过。
- 安装器：使用真实 Tauri CLI 的 debug NSIS 构建退出码 0；`src-tauri/nsis/file-associations.nsh` 经 `bundle.windows.nsis.installerHooks` 编入本地 debug 安装包，并核对了真实生成的 NSIS 模板。
- 浏览器：同一提交的完整 Edge headless E2E **39 个场景组，2027 passed / 0 failed**、无控制台错误（`NO_CONSOLE_ERRORS`）、exit 0；新增 `folder-menu` 场景组覆盖未保存指引、仅当前文件夹与扩展名过滤、活动/未保存标记、鼠标/键盘打开与聚焦已有标签、390/320px 图标触发、加载/空/错误与陈旧响应；三主题无障碍回归覆盖静止活动标签外阴影与键盘焦点环。
- 跨平台：同一提交的四平台 CI/Release 工作流在 Windows、Ubuntu 22.04、macOS arm64 与 Intel runner 原生构建与测试；跨平台发布资产由 CI 构建，精确结果以 Release 资产及随附 `SHA256SUMS.txt` 为准。

## 下载

- Windows x64：`Lullquill_0.1.3_x64-setup.exe`、`Lullquill_0.1.3_windows-x64-portable.zip`
- macOS：`Lullquill_0.1.3_macos-aarch64.dmg`、`Lullquill_0.1.3_macos-x64.dmg`
- Linux x86_64：`Lullquill_0.1.3_linux-x86_64.deb`、`Lullquill_0.1.3_linux-x86_64.AppImage`
- `SHA256SUMS.txt`：以上六件资产的 SHA-256 校验值

## 说明

- 完整使用文档：https://blackn-l.github.io/Lullquill/ · 问题反馈：https://github.com/Blackn-L/Lullquill/issues
- 支持 Windows 10/11 x64（WebView2）、macOS 10.15+ 与兼容的现代 Linux 桌面；完整 Web 版、iOS、Android 尚未发布。
- **Windows“打开方式”**：只有 NSIS 安装版（当前用户安装或升级到本版后）附加登记 `md`、`markdown`、`mdown`、`mkd` 的“打开方式”候选；便携 zip 不注册任何文件关联或“打开方式”。登记不写扩展名默认值或 `UserChoice`，默认程序保持不变，卸载只清理 Lullquill 自有键值。`.txt` 可被同目录选择器列出，但不在“打开方式”登记内。
- **验收边界**：v0.1.3 的 NSIS 钩子已编入本地 debug 安装包并核对真实生成的模板，但**尚未在干净 Windows 机器上实际执行安装、卸载或资源管理器右键“打开方式”菜单验收**；本版也未重复真实原生窗口人工验收，v0.1.1/v0.1.2 的原生窗口结论属于历史基线，不覆盖本版新增界面与系统集成。
- **已知限制**：同目录选择器只读、不递归、不读取文件内容、不建立索引，仅列出已保存活动文档所在文件夹这一层的普通 `md/markdown/mdown/mkd/txt` 文件；未保存文档仅显示保存后启用的指引，读取失败在菜单内提示。关于页 GitHub 入口只在桌面端调用系统默认浏览器，浏览器预览不会打开新标签页、窗口或弹窗。查找为字面量、不跨块，不支持正则；恢复是有界快照而非完整版本历史；标签共享一个编辑器，不保留每标签独立撤销历史；图片仅本地栅格（单张 ≤20 MiB），回收站及崩溃遗留的受保护中转文件需手动还原，不会上传或云同步。
- Windows 可执行文件未代码签名，可能触发 SmartScreen；macOS 为 ad-hoc 签名且未公证，首次打开可能需在系统设置允许；Linux 包未签名。请只从本 Release 下载并核对 SHA-256，无内置自动更新器。界面目前为简体中文；许可证 MIT。
```
