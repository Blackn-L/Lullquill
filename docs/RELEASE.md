# 发布手册

本文供维护者发布 Lullquill 版本时使用。当前版本 `0.1.0`，桌面分发覆盖 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64；Web 预览与文档站点可移植，移动端未适配。

## 0. 自动化发布（推荐）

`.github/workflows/release.yml` 是正式发布入口：推送 `v*` 标签或在 Actions 手动触发 `Release` 并填写已有标签（例如 `v0.1.0`）。工作流会：

1. 在各平台构建前运行 `packaging/scripts/release-version.mjs`，要求标签去掉 `v` 后与 `package.json`、`tauri.conf.json`、`Cargo.toml` 版本完全一致。
2. 在四个 GitHub 原生 runner 上 `npm ci`、构建、运行前端单测并执行 Tauri 打包：
   - `windows-latest` x64 → NSIS 安装包 + 便携 zip（使用 `packaging/windows/使用说明.txt` 的 `__VERSION__` 模板替换版本）；
   - `ubuntu-22.04` x64 → `.deb` + AppImage；
   - `macos-15`（arm64）与 `macos-15-intel`（x64）→ ad-hoc 签名的 `app` + `.dmg`。
3. 汇总六个平台文件并生成统一 `SHA256SUMS.txt`，用 `gh release upload --clobber` 更新已有 Release，或为未来新标签创建 Release。
4. 同时 `.github/workflows/ci.yml` 在 Windows、Ubuntu 22.04、macOS arm64、macOS Intel 上执行类型检查、362 项 Vitest（18 个文件）、`cargo fmt --check`、Rust 测试（当前 Windows 215 项，Unix 随平台条件编译）与 clippy；Windows job 还会启动 Vite dev server 并运行完整浏览器 E2E。当前功能改动仍在本地未提交，新 HEAD 的远端 CI 与发布尚未执行。

本地仍有 GNU 工具链，可按下文手动构建 Windows 产物用于冒烟；正式多平台资产以 Actions 的原生工具链产物为准。自动化工作流不包含代码签名证书，产物为未签名/ad-hoc 构建。

## 1. 版本语义

采用 SemVer：MAJOR 不兼容变更；MINOR 向后兼容功能；PATCH 向后兼容修复。Git tag 使用 `v0.1.0`，`package.json`、安装包与 CHANGELOG 使用 `0.1.0`。Lullquill 不含内置自动更新器，用户通过 Releases 手动获取新版本。

发版前同步检查：

| 位置 | 当前值 |
| --- | --- |
| `package.json` / `package-lock.json` 根版本 | `0.1.0` |
| `src-tauri/Cargo.toml` / `Cargo.lock` 的 `lullquill` | `0.1.0` |
| `src-tauri/tauri.conf.json` `version`、`productName`、`identifier` | `0.1.0` / `Lullquill` / `com.lullquill.desktop` |
| `src/ui/dialogs.tsx` 关于对话框版本 | `v0.1.0` |
| `CHANGELOG.md`、README、测试/发布文档 | 对应版本事实 |

```powershell
Select-String -Path package.json,package-lock.json,src-tauri/Cargo.toml,src-tauri/Cargo.lock,src-tauri/tauri.conf.json,src/ui/dialogs.tsx -Pattern '0\.1\.0'
```

## 2. 发布前验证

```powershell
npm ci
npm run build
npm test
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
```

另开终端运行 `npm run dev`，再全量运行 `node scripts/e2e-check.mjs`（见 `TESTING.md`）。文档变更时运行 `npm ci --prefix docs && npm run build --prefix docs`。文档站构建通过。当前本地验收基线：Vitest **18 文件 362 passed**、Rust **215 passed**（Windows）、Edge headless E2E **38 组 1830 passed**、Vite 生产构建与文档站构建通过。真实 Windows Tauri debug 窗口已由 cua 验收主要原生流程与无障碍；仍须在物理 macOS/Linux 设备及运行时 OS 文件拖放/另存为路径选择等未覆盖路径补验。

## 3. Windows 构建与产物

```powershell
npm ci
npm run tauri build -- --bundles nsis
```

- `beforeBuildCommand` 会先执行 `npm run build`，再做 release 编译与 NSIS 打包。release profile 启用 `lto`、`codegen-units=1`、`opt-level="s"`、`strip`、`panic="abort"`。
- 主要输出：`src-tauri/target/release/lullquill.exe`、`src-tauri/target/release/WebView2Loader.dll`、`src-tauri/target/release/bundle/nsis/Lullquill_0.1.0_x64-setup.exe`。
- GNU 工具链可能打印 `.rsrc merge failure: multiple non-default manifests` 链接警告，属已知资源提示，不影响退出码与运行；CI 使用 MSVC 工具链。

### 3.1 暂存安装包

`release/` 与 `src-tauri/target/` 被忽略，不提交二进制。每次重建后重新复制安装包并重新生成校验和，不沿用旧摘要。

```powershell
$ErrorActionPreference='Stop'
$version='0.1.0'
$root=(Get-Location).Path
$releaseDir=Join-Path $root 'release'
$targetDir=Join-Path $root 'src-tauri\target\release'
New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null
Copy-Item -LiteralPath (Join-Path $targetDir "bundle\nsis\Lullquill_${version}_x64-setup.exe") -Destination (Join-Path $releaseDir "Lullquill_${version}_x64-setup.exe") -Force
```

### 3.2 便携版 zip

根目录直接包含四个文件，不能再套一层文件夹：

- `Lullquill.exe`：由 `lullquill.exe` 重命名复制。
- `WebView2Loader.dll`：与 exe 同目录，GNU 构建动态依赖，不可省略。
- `使用说明.txt`：说明解压、DLL 同目录、三套主题、主要功能、未签名提示、校验方式、当前边界；不含个人路径、内部信息或其他产品名称。
- `示例文档.md`：复制自 `examples/示例文档.md`。

```powershell
$stage=Join-Path $env:TEMP "lullquill-portable-${version}"
if(Test-Path -LiteralPath $stage){ Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null
Copy-Item -LiteralPath (Join-Path $targetDir 'lullquill.exe') -Destination (Join-Path $stage 'Lullquill.exe')
Copy-Item -LiteralPath (Join-Path $targetDir 'WebView2Loader.dll') -Destination (Join-Path $stage 'WebView2Loader.dll')
Copy-Item -LiteralPath (Join-Path $root 'examples\示例文档.md') -Destination (Join-Path $stage '示例文档.md')
# 将已审核的 使用说明.txt 放入 $stage 后：
Get-ChildItem -LiteralPath $stage | Select-Object Name,Length
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath (Join-Path $releaseDir "Lullquill_${version}_windows-x64-portable.zip") -Force
```

### 3.3 SHA-256

```powershell
$artifacts=@("Lullquill_${version}_x64-setup.exe","Lullquill_${version}_windows-x64-portable.zip")
$lines=foreach($name in $artifacts){ $h=(Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $releaseDir $name)).Hash.ToLowerInvariant(); "$h  $name" }
$lines | Set-Content -LiteralPath (Join-Path $releaseDir 'SHA256SUMS.txt') -Encoding ascii
Get-Content -LiteralPath (Join-Path $releaseDir 'SHA256SUMS.txt')
```

格式为 `<64 位小写 SHA-256><两个空格><文件名>`。对最终上传文件重新计算核对；`release/` 不应遗留旧版本、日志或未列入清单的文件。

## 4. 真实分发产物验收

在创建或更新 GitHub Release 前，对暂存后的最终文件执行 `TESTING.md` 7.3 节：便携 zip 完整解压启动、三主题切换与重启保留、启动参数打开样例、编辑保存写盘、无残留临时文件、原生保存/打开对话框、未保存确认、相对路径图片、失败保留原稿；NSIS 安装到临时位置并启动、卸载清理；核对 zip 根目录文件、DLL 依赖、校验和。验收使用临时路径与自建样例，不触碰真实用户文档。

## 5. Git、标签与 GitHub Release

1. 确认工作树只包含计划内变更；`release/`、`dist/`、`src-tauri/target/`、`scripts/screenshots/`、`docs/node_modules/`、`docs/.vitepress/cache|dist` 均被忽略。
2. 推送到 `main`，确认 `CI` 工作流通过；`Documentation` 工作流构建文档站点并部署 GitHub Pages（`https://blackn-l.github.io/Lullquill/`）。
3. 创建并推送带注释标签：
   ```powershell
   git tag -a v0.1.0 -m "Lullquill v0.1.0 · 落笔无声"
   git push origin v0.1.0
   ```
4. 创建或更新 GitHub Release（目标标签 `v0.1.0`，如已有同名 Draft 可删除后重建），标题 `Lullquill v0.1.0 · 落笔无声`，正文使用第 6 节模板的实际内容。
5. 只上传三件附件：`Lullquill_0.1.0_x64-setup.exe`、`Lullquill_0.1.0_windows-x64-portable.zip`、`SHA256SUMS.txt`。上传后通过 GitHub 再次核对名称、大小、SHA-256 与 `isDraft=false`，确保最新版本标记正确。
6. 发布后访问 Releases 与 Pages 页面，确认资产可下载、摘要一致、站点资源（截图、样式、搜索）可用，仓库主页 Homepage 指向文档站点。

## 6. Release 说明模板

> 以下为已发布 v0.1.0 的历史说明，不代表当前 HEAD 已验证的发行包；下次版本必须更新版本号、亮点、验证计数与已知限制。

```markdown
# Lullquill v0.1.0 · 落笔无声

发布日期：2026-12-23

Lullquill 是一款本地优先、轻量、所见即所得的 Markdown 编辑器。本版本提供 Windows x64 安装包与便携版、macOS（Apple Silicon / Intel）DMG 与 Linux x86_64 deb/AppImage。

## 亮点
- 所见即所得 Markdown 编辑、GFM 表格工具条、任务列表、Markdown 粘贴、大纲与源码模式
- 三套令牌化主题：GitHub 浅色（默认）、GitHub 深色、暖纸；可随时切换并在下次启动恢复
- 修订号 + 不可变节点指纹即时判脏，去抖派生统计，Rust 原生字数/源码分析与异步原子保存
- UTF-8 / UTF-16 严格读取、相对路径图片、链接白名单与严格 CSP

## 验证
- 前端 Vitest：105 passed / 0 failed；TypeScript 7 + Vite 8 生产构建通过
- Rust：129 passed / 0 failed；cargo fmt --check 与 clippy -D warnings 通过
- Edge headless E2E：16 组 304 passed / 0 failed，无控制台错误
- 三套主题视觉检查与发布包实机验收结果按当次记录填写

## 下载

- Windows x64：`Lullquill_0.1.0_x64-setup.exe`、`Lullquill_0.1.0_windows-x64-portable.zip`
- macOS：`Lullquill_0.1.0_macos-aarch64.dmg`、`Lullquill_0.1.0_macos-x64.dmg`
- Linux x86_64：`Lullquill_0.1.0_linux-x86_64.deb`、`Lullquill_0.1.0_linux-x86_64.AppImage`
- `SHA256SUMS.txt`：以上全部分发文件的 SHA-256 校验值

## 运行要求
Windows 10/11 x64 与 Microsoft Edge WebView2 Runtime。

## 说明
- 完整使用文档：https://blackn-l.github.io/Lullquill/
- 当前正式分发包覆盖 Windows、macOS、Linux 桌面；完整 Web 版、iOS 与 Android 尚未发布
- Windows 未签名；macOS 为 ad-hoc 签名且未公证，首次打开可能被 Gatekeeper 拦截；Linux 包未签名
- 内置三套主题，不含自定义主题导入；不含导出、查找替换、自动保存/崩溃恢复、拖放打开、图片上传、公式/Mermaid、协同编辑或插件
- 可执行文件未签名，首次运行可能有 SmartScreen 提示，请核对 SHA-256；无内置自动更新
- 界面暂为简体中文；许可证 MIT
```

## 7. 文档站点（GitHub Pages）

- 源码位于 `docs/`：VitePress 配置 `docs/.vitepress/config.mts`（`base: '/Lullquill/'`），首页 `docs/index.md`，使用指南 `docs/guide/*.md`，工程手册 `ARCHITECTURE.md` / `TESTING.md` / `RELEASE.md`，静态资源 `docs/public/`。根 `README.md` / `README.en.md` 是仓库门面，站点是面向使用者的完整手册。
- `.github/workflows/pages.yml`：Pull Request 仅构建校验；`main` push 或手动触发时构建 `docs/` 并部署 Pages artifact。权限最小化：构建默认 `contents: read`，仅 deploy job 拥有 `pages: write` 与 `id-token: write`。
- 文档只描述当前项目事实：不写内部路径、个人用户名、凭据、其他项目名称或不存在的功能。新增截图保存在 `docs/screenshots/`（README 使用），并同步到 `docs/public/screenshots/`（站点使用）。

## 8. 安全与发布卫生

- 仓库不提交 secrets、`.env`、个人本机绝对路径、内部工具或内部项目信息；发布说明、截图、安装包元数据与 zip 内说明均需审核。
- 依赖通过 `npm outdated`、`cargo update --dry-run` 与 Dependabot 持续检查；Dependabot 的 major 版本由维护者评估后单独升级。
- 当前 Windows 可执行文件未使用 Authenticode 签名，无 SLSA/不可变构建证明；后续采购证书或引入 CI 签名时，私钥仅存受保护 secrets/签名服务，不能进入仓库或附件。
- 发布后可继续修复缺陷并递增 PATCH/MINOR 版本；不要静默替换已发布版本资产。
