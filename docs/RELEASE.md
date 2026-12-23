# 发布手册

本文供 Lullquill 维护者使用，说明版本号、验证、Windows 打包、校验和、GitHub Release 以及从私有仓库转为公开前的检查。日常贡献者无需执行这些步骤。

> 当前版本线为 **v0.1.0**，仅发布 Windows x64。仓库源码不提交任何二进制；`release/` 已被 `.gitignore` 忽略，正式分发包只通过 GitHub Releases 提供。

## 1. 版本语义与更新检查

### SemVer

Lullquill 遵循 [语义化版本](https://semver.org/lang/zh-CN/) `MAJOR.MINOR.PATCH`：

- **MAJOR**：不兼容的重大变更（在 1.0.0 之前按预发布阶段审慎处理，但仍应避免无说明地破坏文件格式或用户工作流）。
- **MINOR**：向后兼容的新功能或行为增强，例如新增编辑能力；在 `0.x` 阶段可能包含需要说明的行为调整，必须在 CHANGELOG 写清。
- **PATCH**：向后兼容的缺陷与安全修复，不引入新功能或改变既有行为预期。

预发布版本（如 `0.2.0-beta.1`）仅用于明确标注的测试分发，不作为稳定版推荐；不要用构建号替代版本语义。v0.1.0 的 Git tag 形式为 `v0.1.0`，文件与 CHANGELOG 中使用不带 `v` 的 `0.1.0`。

### 更新检查

v0.1.0 **没有内置自动更新检查或自动更新器**。发布新版本时，用户通过 GitHub Releases 页面、仓库通知或 CHANGELOG 得知更新并手动下载安装。发布说明必须明确这一点，不要让用户误以为存在静默更新。

如果未来评估内置更新检查，需要单独设计：只向官方 GitHub Releases 查询、隐私与网络失败降级、下载完整性校验（优先签名而非仅校验和）、更新失败回滚、离线使用不受影响，并同步更新 `SECURITY.md`、README 与测试。不要把未经签名的自动下载执行草率加入补丁版本。

## 2. 版本号需要同步的位置

每次发版前逐一核对，避免界面、安装包与标签版本不一致：

| 位置 | 当前值 / 形式 | 说明 |
| --- | --- | --- |
| `package.json` | `"version": "0.1.0"` | 前端包版本 |
| `package-lock.json` | 根包与 `packages[""].version` 为 `0.1.0` | 与 `package.json` 同步；更新依赖或执行 `npm install --package-lock-only` 后核对 |
| `src-tauri/Cargo.toml` | `[package] version = "0.1.0"` | Rust crate 版本，同时影响 Cargo 二进制版本资源 |
| `src-tauri/Cargo.lock` | `[[package]] name = "lullquill"` 的 `version` | Cargo 构建/测试后自动更新，必须提交并与 Cargo.toml 一致 |
| `src-tauri/tauri.conf.json` | `"version": "0.1.0"` | Tauri 打包版本，决定 NSIS 文件名中的版本段 |
| `src/ui/dialogs.ts` | `about-version` 中 `v0.1.0` | 应用内“关于”对话框的显示版本 |
| `CHANGELOG.md` | 新版本小节与日期，例如 `## [0.1.0] - 2026-12-23` | 将 `[Unreleased]` 的内容整理到新版本；发布后保留空的 `[Unreleased]` 或写“暂无已记录的变更” |
| `README.md` / `README.en.md` | 验证基线、产物名、已知限制 | 仅当事实变化时更新；测试数、限制、下载说明须与本次发布一致 |
| `docs/RELEASE.md`、`docs/TESTING.md` 等 | 版本相关示例与基线 | 保持发布流程和验证数字准确 |

快速检查版本字符串：

```powershell
Select-String -Path package.json, package-lock.json, src-tauri\Cargo.toml, src-tauri\Cargo.lock, src-tauri\tauri.conf.json, src\ui\dialogs.ts, CHANGELOG.md -Pattern '0\.1\.0|v0\.1\.0'
```

同时检查应用内其他可能出现版本号或品牌名的地方：欢迎文档、关于对话框、窗口标题、安装包 publisher/description、`examples/示例文档.md`、便携版 `使用说明.txt`、README 与所有截图。升级 Tauri/npm 依赖不是版本号的替代品；依赖更新单独说明。

## 3. 发布前本地验证

在干净的 `main`（或待发布 commit）上执行；不要带着未提交的构建产物或无关改动发布。

```powershell
# 1. 按锁文件安装依赖
npm ci

# 2. 前端类型检查 + 生产构建（生成 dist/，Rust 测试与 Tauri 编译都需要）
npm run build

# 3. 前端单元测试
npm test

# 4. Rust 单元测试（--locked 确认 Cargo.lock 与 Cargo.toml 一致）
cargo test --manifest-path src-tauri/Cargo.toml --locked

# 5. Rust 格式与静态检查（与 CI 相同，均为阻塞门禁）
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
```

浏览器 E2E（完整运行，不使用过滤子集代替全量基线）：

```powershell
# 终端 1
npm run dev

# 终端 2（默认 http://127.0.0.1:1420/，可用 LULLQUILL_URL 覆盖；EDGE_PATH 可指定本机 Edge）
node scripts/e2e-check.mjs
```

记录实际结果：Vitest 文件数与通过数、Rust 通过数、E2E 场景组与通过数、是否出现控制台错误。v0.1.0 文档基线为 Vitest 44 passed、Rust 68 passed、E2E 约 283 passed（以本次重跑为准）。如果结果变化，更新 README/TESTING/Release notes；如果失败，先定位根因，不要修改断言来“变绿”。

其他检查：

- `git status` / `git diff --check`：无空白错误、无未预期改动。
- 确认 `package.json`、`Cargo.toml`、`tauri.conf.json`、关于对话框与 CHANGELOG 版本一致。
- 确认 `README.md`、`README.en.md` 的下载产物名、系统要求、限制与校验和说明仍准确。
- 运行 `node scripts/e2e-check.mjs` 与打包构建不要并行共用同一 `dist/`，避免产物竞争。

## 4. 构建 Windows release 与 NSIS 安装包

```powershell
npm ci
npm run tauri build -- --bundles nsis
```

- `npm run tauri build` 会触发 `beforeBuildCommand: npm run build`，先做 `tsc --noEmit` 与 Vite 生产构建，再编译 Rust release 并生成 NSIS 安装包。Tauri 配置只指定 `nsis` bundle。
- Rust release profile（`Cargo.toml`）启用 `lto = true`、`codegen-units = 1`、`opt-level = "s"`、`strip = true`、`panic = "abort"`，构建时间较长属正常。
- 原始输出通常为：
  - 可执行文件：`src-tauri/target/release/lullquill.exe`（Cargo 包名小写；分发时重命名为 `Lullquill.exe`）。
  - 运行时 DLL：`src-tauri/target/release/WebView2Loader.dll`（GNU 工具链构建的 exe 动态依赖它；便携包必须带上）。
  - NSIS 安装包：`src-tauri/target/release/bundle/nsis/Lullquill_0.1.0_x64-setup.exe`。
- 如实际工具链输出二进制名或路径略有差异，以构建日志为准，不要盲目复制旧产物。
- GNU 工具链在链接阶段可能打印 `.rsrc merge failure: multiple non-default manifests`；这是多份资源清单合并的已知无害警告，不是跳过真实运行验证的理由。CI 使用 `windows-latest` 默认 MSVC 工具链；发布构建可用任一能通过测试与验收的工具链，但必须在 Release notes 或内部记录中注明。
- 如果构建失败，保留完整日志与首个错误；不要通过关闭安全策略、删除锁文件或忽略失败步骤绕过。

## 5. 暂存分发产物、便携 zip 与 SHA-256

以下 PowerShell 示例在仓库根目录、release 构建成功后执行，版本按实际发布修改。它们只操作被忽略的 `release/` 与系统临时目录；执行前请先查看目标目录，确认不会覆盖仍需保留的本地文件。

### 5.1 暂存安装包

```powershell
$ErrorActionPreference = 'Stop'
$version = '0.1.0'
$root = (Get-Location).Path
$releaseDir = Join-Path $root 'release'
$targetDir = Join-Path $root 'src-tauri\target\release'

New-Item -ItemType Directory -Force -Path $releaseDir | Out-Null

# 人工检查 release/ 后，清理不属于本次版本的旧产物；不要提交该目录。
Copy-Item -LiteralPath (Join-Path $targetDir "bundle\nsis\Lullquill_${version}_x64-setup.exe") `
  -Destination (Join-Path $releaseDir "Lullquill_${version}_x64-setup.exe") -Force
```

### 5.2 组装并压缩便携版

便携包根目录必须直接包含以下四个文件，不能再套一层多余文件夹：

- `Lullquill.exe`（由 Cargo 输出的小写 `lullquill.exe` 重命名复制，保持应用品牌名）。
- `WebView2Loader.dll`（与 exe 同目录；不可省略）。
- `使用说明.txt`（面向最终用户：解压、DLL 同目录、未签名提示、校验和核对、已知限制；使用 Lullquill 品牌，不含内部信息、个人路径或旧名称）。
- `示例文档.md`（从 `examples/示例文档.md` 复制，确认内容已是 Lullquill 品牌）。

```powershell
$stage = Join-Path $env:TEMP "lullquill-portable-${version}"
if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
New-Item -ItemType Directory -Force -Path $stage | Out-Null

Copy-Item -LiteralPath (Join-Path $targetDir 'lullquill.exe') -Destination (Join-Path $stage 'Lullquill.exe')
Copy-Item -LiteralPath (Join-Path $targetDir 'WebView2Loader.dll') -Destination (Join-Path $stage 'WebView2Loader.dll')
Copy-Item -LiteralPath (Join-Path $root 'examples\示例文档.md') -Destination (Join-Path $stage '示例文档.md')

# 先将已审核的 使用说明.txt 放入 $stage，再继续：
if (-not (Test-Path -LiteralPath (Join-Path $stage '使用说明.txt'))) {
  throw "请先将已审核的 使用说明.txt 放入 $stage"
}

# 检查四个文件齐全，再从暂存目录“内容”压缩，避免 zip 根出现多余目录
Get-ChildItem -LiteralPath $stage | Select-Object Name, Length
$zipPath = Join-Path $releaseDir "Lullquill_${version}_windows-x64-portable.zip"
Compress-Archive -Path (Join-Path $stage '*') -DestinationPath $zipPath -Force
```

解压 `release/Lullquill_0.1.0_windows-x64-portable.zip` 到新的空目录，确认根目录四个文件齐全，再按 [`TESTING.md`](TESTING.md) 第 7.3 节运行验证。暂存目录完成后可删除。

### 5.3 生成 `SHA256SUMS.txt`

校验和只针对最终放进 `release/`、将被上传的两个分发文件。任何重新打包或重新构建后都必须重新生成，不能沿用旧摘要。

```powershell
$artifacts = @(
  "Lullquill_${version}_x64-setup.exe",
  "Lullquill_${version}_windows-x64-portable.zip"
)
$lines = foreach ($name in $artifacts) {
  $file = Join-Path $releaseDir $name
  $hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant()
  "$hash  $name"
}
$lines | Set-Content -LiteralPath (Join-Path $releaseDir 'SHA256SUMS.txt') -Encoding ascii
Get-Content -LiteralPath (Join-Path $releaseDir 'SHA256SUMS.txt')
```

`SHA256SUMS.txt` 每行格式为 `<64 位小写十六进制 SHA-256><两个空格><文件名>`。重新核对：

```powershell
Get-ChildItem -LiteralPath $releaseDir -File | Select-Object Name, Length
Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $releaseDir "Lullquill_${version}_x64-setup.exe")
Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $releaseDir "Lullquill_${version}_windows-x64-portable.zip")
```

摘要必须与 `SHA256SUMS.txt` 逐字一致。不要把 `SHA256SUMS.txt` 的摘要写死到 README 或本文档；README 只指向发布附件或本地 `release/SHA256SUMS.txt`。`release/` 不应出现旧名称、旧版本、日志、`*.pdb`、临时目录或未列入清单的文件。

## 6. 真实发布包验收

在创建 GitHub Release 之前，对暂存后的最终文件执行 [`TESTING.md`](TESTING.md) 第 7 节清单，至少包括：

- 最终 release exe：任务输入规则、嵌套列表、菜单 Esc、启动参数打开 UTF-8 文件、相对路径本地图片、编辑后 `Ctrl+S` 写盘、关闭拦截与取消/不保存/保存分支、原生另存为（无扩展名补 `.md`）与原生打开（中文文件名示例）。
- `Lullquill_0.1.0_x64-setup.exe`：安装到临时位置、开始菜单/桌面快捷方式与卸载项、启动渲染、卸载清理；发布前记录实际结果。
- `Lullquill_0.1.0_windows-x64-portable.zip`：全新空目录完整解压直接运行；确认 `Lullquill.exe` 仅依赖系统 DLL 与同目录 `WebView2Loader.dll`，不依赖 MinGW 运行库；确认 zip 内没有旧品牌文件。
- 校验和：对最终文件重新计算并与 `SHA256SUMS.txt` 比对。
- 清理验收产生的临时安装、快捷方式、文档与日志；不要动用户真实文档或未确认的本地数据。

若发现缺陷需要重新构建，修复后重跑测试、重新生成 zip/安装包与校验和，再重新验收；不要只替换 Release 附件而保留过期说明。

## 7. 提交、标签与 GitHub Release

1. 确认工作树只包含计划内的版本号、CHANGELOG、文档与代码变更；`release/`、`dist/`、`src-tauri/target/`、`scripts/screenshots/` 不应被跟踪。按项目惯例提交并推送到 `main`（默认分支）。
2. 确认该 commit 的 CI 在 `main` 上通过（见第 9 节 Actions）。
3. 创建带注释的 tag 并推送，或通过 GitHub Releases 界面在目标 commit 上创建 tag：
   ```powershell
   git tag -a v0.1.0 -m "Lullquill v0.1.0"
   git push origin v0.1.0
   ```
4. 在 GitHub 仓库的 Releases 页面选择 **Draft a new release**：
   - Tag：`v0.1.0`，Target：发布 commit（通常在 `main`）。
   - Title：`Lullquill v0.1.0`（或“Lullquill v0.1.0 · 落笔无声”）。
   - 正文：以 `CHANGELOG.md` 的对应小节为基础，用用户能理解的语言列出亮点、实际验证基线、已知限制（仅 GitHub 浅色主题、无自动保存/导出/查找替换等）、Windows x64 与 WebView2 要求、便携版 DLL 提示、未签名 SmartScreen 说明、校验和查看方式。不要包含内部流程、个人路径、内部工具或旧品牌信息。
   - 附件：只上传 `Lullquill_0.1.0_x64-setup.exe`、`Lullquill_0.1.0_windows-x64-portable.zip`、`SHA256SUMS.txt`。不要把原始 `target/` 目录、调试符号、源码压缩包（GitHub 自动提供）或未审核的中间产物放上去。
5. 先保存为 Draft，下载/核对附件名称、大小与 SHA-256，确认没有漏传或旧文件，再 **Publish release**。
6. 发布后从公开页面重新下载两个附件核对校验和，在干净的 Windows 环境或虚拟机抽查安装/便携启动；确认 README 徽章、链接、下载说明与 Releases 实际内容一致。
7. 发布后在 `CHANGELOG.md` 保留新版本小节，并把 `[Unreleased]` 留作下一轮变更；更新 `README` 的验证基线（如实际结果变化）。不要改写已发布 tag 指向的 commit；需要修复时发布新 PATCH 版本。

## 8. 私有仓库转为公开前的检查清单

仓库当前为私有；只有在以下检查全部通过、且维护者决定公开时才切换可见性。公开后 Issue、PR、Release、Actions 日志与 Git 历史都会对所有人可见，不能只检查最新工作树。

### 8.1 内容与历史脱敏

- [ ] 全仓搜索并清除：真实 token、密钥、证书、`.env`、个人邮箱、本机绝对路径（如用户目录路径）、机器名、内部工具名、内部项目名、旧工作名与旧品牌产物名。检查范围包括源码、测试、脚本、文档、Issue 模板、workflow、示例、`使用说明.txt`、截图、Git commit 信息与历史提交；若曾提交真实凭据，先轮换/吊销，而不是只删当前文件。
- [ ] `release/`、`dist/`、`src-tauri/target/`、`scripts/screenshots/`、日志与本地 IDE 状态未被跟踪；`.gitignore` 生效。用 `git status --ignored` 与 `git ls-files` 抽查。
- [ ] `docs/screenshots/overview.png`、`editing.png`、`outline.png` 已用最终 Lullquill 品牌重新截取并覆盖，界面、窗口标题、示例文案没有旧名称；截图不含个人路径、真实文档、通知或其他隐私。
- [ ] 应用界面、欢迎文档、关于对话框、示例文档、使用说明、安装包 publisher/description、文件属性均为 Lullquill；搜索旧工作名应无残留（包括二进制元数据与 zip 内文件）。
- [ ] `README.md`、`README.en.md` 与治理文档中的链接有效：仓库 URL 为 `https://github.com/Blackn-L/Lullquill`，无内部工具/项目名、无私人邮箱、无编造的 Release 或 CI 状态；当前私有阶段徽章对外不可见属正常，公开且 Actions 跑过 `main` 后应正常显示。
- [ ] `LICENSE` 为标准 MIT 全文，版权行 `Copyright (c) 2026 Lullquill Contributors`；第三方依赖与资产许可无冲突，截图与图标有权发布。
- [ ] 依赖漏洞与 Dependabot 告警已审查；没有带已知高危漏洞的运行时依赖；`package-lock.json`、`Cargo.lock` 与清单一致。

### 8.2 GitHub 仓库设置

- [ ] 默认分支为 `main`，发布 commit 已推送；Actions 已启用（Settings → Actions → General），`CI` workflow 在 `main` 上实际运行并通过。私有仓运行 Actions 会消耗账户额度，确认账单/额度允许；workflow 只需要 `contents: read`，不使用 secrets 或发布上传步骤。
- [ ] Issues 已启用，Bug Report / Feature Request / config 模板在新建 Issue 页面可见；`bug`、`enhancement` 标签存在（或按实际标签名调整模板 `labels`）。
- [ ] Security：开启 Private vulnerability reporting / Security Advisories 的私密报告入口（Settings → Security 或 Security 页面），确认 `SECURITY.md` 中的 [Security 页面](https://github.com/Blackn-L/Lullquill/security) 与“Report a vulnerability”路径可用；若暂时不可用，文档中的 GitHub 维护者主页替代渠道仍有效。开启 Dependabot alerts 与 security updates。
- [ ] Discussions：当前未开启。仅在维护者愿意持续管理时考虑开启；若开启，应更新 `SUPPORT.md`、Issue 模板 `config.yml` 与 README，把使用问答引导到 Discussions，并明确行为准则同样适用；不开启则保持 Issues 为主要公开渠道，不要写不存在的 Discussions 链接。
- [ ] 分支保护/规则集（推荐）：保护 `main`，要求 CI 通过后再合并，禁止强推与误删；至少一名维护者审查。确认合并策略与贡献指南一致。
- [ ] Release 权限与可见性：先以私有仓库 Draft 准备好附件与说明，但只有在公开检查全部通过后才正式 Publish；或公开后立即发布。确认 Release 资产下载权限为公开。
- [ ] README 顶部、仓库 About/描述、Topics 与社交预览文案均为 Lullquill，不含内部信息。

### 8.3 签名、公证与后续加固（后续事项）

- **Windows Authenticode 代码签名**：v0.1.0 未签名，SmartScreen 可能提示。后续应采购受信任的代码签名证书（或合规的云签名服务），在 CI 或受控发布环境对 exe 与 NSIS 安装包签名并加时间戳，验证文件属性与 SmartScreen 表现；签名凭据只能存放在受保护的 CI secrets/签名服务中，不能进入仓库或 Release 资产。签名不替代 SHA-256，二者并存。
- **公证 / 平台审核**：notarization 是 Apple 平台要求，仅在将来发布 macOS 版本时适用，需 Developer ID 签名与 Apple 公证；Windows 对应的是代码签名与 SmartScreen 声誉积累，没有同名“公证”。当前不提供 macOS/Linux 包，也不在 Windows 版本中声称已公证。
- **可复现与来源证明**：后续可评估在 CI 中构建并生成 artifact attestation / SLSA provenance、签名校验和文件、固定 Action 版本到 SHA 等；在此之前，文档应如实说明当前只有 SHA-256 与锁文件，不夸大为“可验证构建”。
- **依赖与更新器**：持续处理 Dependabot 与安全公告；若未来加入自动更新，按第 1 节要求先设计签名校验与回滚。

## 9. CI 设计与排障

`.github/workflows/ci.yml` 设计为单个 `windows-latest` job，无需任何 secrets，可在私有仓直接运行：

- 触发：`push` 到 `main`、面向 `main` 的 `pull_request`、手动 `workflow_dispatch`；`permissions: contents: read`；concurrency 按 workflow + ref 分组并取消同组旧运行。
- Node 22（`actions/setup-node@v4`，启用 npm 缓存）与 Rust stable（`dtolnay/rust-toolchain@stable`，含 rustfmt/clippy 组件）；`Swatinem/rust-cache@v2` 缓存 `src-tauri` 的 Cargo 产物。
- 阻塞步骤：`npm ci` → `npm run build` → `npm test` → `cargo fmt -- --check` → `cargo test --manifest-path src-tauri/Cargo.toml --locked` → `cargo clippy ... -D warnings`。先构建 `dist/`，Rust 的 Tauri 上下文宏才可通过。v0.1.0 已将 Rust 代码全量 rustfmt 并清零 clippy 告警，因此格式与 lint 均为阻塞门禁；后续贡献必须保持同样标准。
- CI 不运行浏览器 E2E、不构建安装包、不上传 Release 资产、不访问外部服务或 secrets。E2E 与发布包验收在本地/发布流程执行。
- 如果 CI 失败，必须拉取真实 Actions 日志定位根因，不要猜测式修改引号或跳过步骤；修复后确认同一失败步骤实际通过。

## 10. 发布说明模板

```markdown
# Lullquill vX.Y.Z · 落笔无声

发布日期：YYYY-MM-DD

## 本次更新
- 用用户语言概括主要变更（与 CHANGELOG 对应）。

## 验证
- Vitest：X passed
- Rust cargo test：X passed
- Edge headless E2E：X passed（如实际运行）
- release 手工验收：列出实际检查项

## 下载
- `Lullquill_X.Y.Z_x64-setup.exe`：NSIS 安装版（currentUser，无需管理员权限）
- `Lullquill_X.Y.Z_windows-x64-portable.zip`：便携版，完整解压后运行；必须保持 `WebView2Loader.dll` 与 `Lullquill.exe` 同目录
- `SHA256SUMS.txt`：SHA-256 校验和

## 系统要求
Windows 10/11 x64，Microsoft Edge WebView2 Runtime。

## 已知说明
- 仅 GitHub 浅色主题；不包含导出、查找替换、自动保存、拖放打开、图片上传、公式/Mermaid、插件或 macOS/Linux 包（按实际版本调整）。
- 可执行文件尚未代码签名，SmartScreen 可能提示；请核对来源与 SHA-256。
- 无内置自动更新，请手动下载新版本。
```
