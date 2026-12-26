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

采用 SemVer；Lullquill 在 `0.1.x` 阶段用 patch 位交付向后兼容的功能与修复。Git tag 使用 `v0.1.4`，包版本使用 `0.1.4`。`0.1.1` 交付查找替换、恢复草稿、冲突保护、图片资源与多标签；`0.1.2` 修正便携说明；`0.1.3` 交付标签栏重绘、关于页 GitHub Star、同目录选择与 Windows 附加“打开方式”；`0.1.4` 修复安装版单实例自动升级与空文档幽灵滚动条，完成工具链 TypeScript 迁移，并纳入真机 QA 确认的干净文件误标脏、任务标记、同目录选择焦点、菜单栏点击、标签栏滚轮与多脏标签退出后的活动标签恢复等回归修复，包括有序列表拆分后的 Markdown 往返保真、同目录异步读取的焦点与过期选择防护、退出中止后的活动标签/源码视图/选区滚动与原始草稿恢复；并交付中键关闭标签、首次欢迎占位原地转为普通空白文档、恢复草稿内嵌图片可读预览，以及带启动文件冷启动不再闪现欢迎正文等体验润色。Lullquill 不含内置自动更新器，用户通过 Releases 手动获取新版本。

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

当前 0.1.4 开发分支验收记录（主 Agent 已在最终冻结 hardened 代码完成自动复验并重新构建 debug 与 release 优化产物；最终 hardened release 安装包在真实 Windows 机器再次完成完整静默安装/升级/重装/卸载、关联/快捷方式/用户数据恢复与物理 Microsoft Pinyin 验收，此前 debug 构建轮次也完成过同类验收；release 产物为本地未签名构建、尚未上传或发布，v0.1.4 尚未打标签）：

| 项目 | 实测结果 |
| --- | --- |
| 应用严格类型检查 | `tsc --noEmit` 通过；Vite 配置与 `src/theme-init.ts` 通过严格检查 |
| 工具链类型检查 | `tsc -p tsconfig.tools.json` 通过；工具脚本独立配置对动态 `page.evaluate` DOM 回调保留宽松边界 |
| 生产构建 | 主 Agent 在最终 hardened 代码实跑 `npm run build` exit 0：应用严格 `tsc --noEmit` + 工具脚本 `tsc -p tsconfig.tools.json` + Vite 8 全部通过。**2,669 个模块**；入口 JS **905.29 kB raw / 279.08 kB gzip**；`dist/theme-init.js` **1.07 kB** 且 `index.html` 以相对 `./theme-init.js` 引用；同目录菜单懒加载 chunk **8.72 kB raw / 3.49 kB gzip**；`dialogs` 懒加载 chunk **22.32 kB raw / 7.27 kB gzip** |
| 首屏主题引导 | 阻断应用主模块后单独验证编译产物：`github-dark`、`paper`、非法值、无存储四种输入均正确设置 `data-theme`、`.dark`、`color-scheme` 与 `theme-color` |
| 前端单元测试 | Vitest **29 个文件，505 passed / 0 failed**（原 20 文件 402 项；新增 9 个测试文件共 103 项：`editor-clean-baseline` 7、`task-marker` 8、`task-marker-roundtrip` 16、`ordered-list-markdown-regression` 8、`close-active` 8、`menubar` 6、`tab-wheel` 17、`recovery-preview` 25、`welcome-tab` 8；`tests/helpers/tiptap-input.ts` 为共享辅助不计入。`recovery-preview` 新增字符引用与畸形输入硬化回归：解码数字/十六进制/常用命名实体后判断 `data:image`、线性时间处理未闭合恶意片段与大量完整内嵌图，25 项合计约 406 ms、3 组恶意断言实测合计约 24 ms，仅为本次观察不是性能承诺） |
| Rust | 源码本轮未改，Windows **235 passed / 0 failed** 沿用既有基线（本轮未新增 Rust 运行结果）；此前 `cargo fmt --check` 与 `cargo clippy --locked --all-targets -- -D warnings` 通过记录不变 |
| 完整 Edge headless E2E | 主 Agent 用同一份完整脚本一次全量跑到尾：**53 个场景组，2548 passed / 0 failed**、`NO_CONSOLE_ERRORS`、exit 0；相对旧基线 41 组 2060 项累计新增 12 个独立自动回归节 488 项。QA 修复 8 节 314 项：`desktop-clean-trailing-blocks` 83、`desktop-task-marker-lists` 12、`folder-menu-editor-focus` 27、`folder-menu-async-focus` 16、`desktop-close-restores-active` 42、`desktop-close-restores-source-view` 55、`desktop-close-restores-raw-source-draft` 57、`tab-wheel-horizontal-scroll` 22；UX 润色 4 节 174 项：`ux-middle-click-close-native` 61、`ux-welcome-new-tab` 49、`ux-desktop-fresh-startup-welcome-native` 54、`ux-recovery-preview-embedded-image-native` 10。全部为真实 Edge headless + 注入原生桥替身的自动回归 |
| 文档站 | VitePress 构建通过 |
| 版本校验脚本 | `RELEASE_TAG=v0.1.4 node packaging/scripts/release-version.ts` 通过；不匹配标签退出 1 |
| NSIS 构建与实机安装（hardened 最终 debug + release 优化） | **最终冻结（hardened）代码重新构建**：从冷 target 首次构建约 2m29s（release 优化）/68.7 s（debug）；hardened 增量重建 **release 61.7 s、debug 59.0 s，均 exit 0**，仅有既有 GNU `.rsrc merge failure: multiple non-default manifests` 警告。最终 `target\release\lullquill.exe` **4,423,680 字节、`ProductVersion=0.1.4`**，release 安装包 **1,867,080 字节**；最终 `target\debug\lullquill.exe` **232,585,839 字节**，debug 安装包 **30,209,811 字节**。四个最终产物 SHA-256、实际装出 exe 的 bundle-patched SHA-256、安装/升级/重装/卸载耗时与逐项证据见 §2.1。**最终 hardened release 安装包再次完成完整真机复验**：官方 `v0.1.3` 静默安装 1.05 s → 旧真实窗口运行时升级最终 `0.1.4` 1.31 s → 启动验证 fresh 欢迎、物理 Win32 `Ctrl+N` 与物理 Microsoft Pinyin `ceshi` → `ce'shi` → “测试” → 运行中 `/S` 覆盖重装 1.03 s → `uninstall.exe /S` 1.14 s 清理 → 原数据恢复（哈希/原 mtime、文件数/字节数核对）与临时 profiles 删除、最终无残留。此前 debug 构建轮次也完成同类验收，属于已被 hardened 增量重建替代的早期产物。release 产物是本地未签名构建，未上传 GitHub 发布，`v0.1.4` 尚未发布 |

### 2.1 0.1.4 修复的实际验证

- **空文档幽灵滚动条**：修复前 `1180×800` 下空文档与“长文后全选删除”均为 `scrollHeight=768 / clientHeight=690`、最大滚动 78px；修复后二者均为 `690/690`、最大滚动 0，且 `600/720/800/900/1200/1440` 高度均无幽灵范围。长欢迎文档仍可滚动并保留 `35vh` 底部过滚空间；`empty-editor-scroll` 的 27 项断言覆盖初始、短文本、长文输入→滚动→全选删除、底部过滚、可点击空白编辑面。
- **重开空白会话不再闪现欢迎页**：`desktop-saved-empty-startup` 用原生桥替身验证首次启动仍显示欢迎正文；写入 saved empty workspace 并阻塞恢复后，`ready=false` 阶段只有空白编辑器和正常写作占位，放行后仍是同一干净空标签，全程不含欢迎正文。
- **Windows 安装版自动升级**：在本机先静默安装官方 `v0.1.2` 安装包（注册版本 `0.1.2`），再运行包含本修复的 debug NSIS 构建。新安装器退出码 0、约 4.2 秒完成；注册版本变为 `0.1.3`（修复进入发布分支时版本号尚未 bump 为 `0.1.4`），安装目录只保留新版文件，桌面/开始菜单快捷方式保留，附加“打开方式”登记正常；随后静默卸载，注册表与快捷方式清理，测试安装目录移除。预存的应用数据目录未被本次测试删除。
- **2026-12-25 真机 QA 回归修复与 UX 润色后自动复验（已完成，最终 hardened 代码复跑确认）**：主 Agent 在最终冻结 hardened 代码实跑 `npm run build` exit 0（应用严格 `tsc --noEmit` + 工具脚本 `tsc -p tsconfig.tools.json` + Vite 8；**2,669 个模块**、入口 JS **905.29 kB raw / 279.08 kB gzip**、`dist/theme-init.js` **1.07 kB**、同目录懒加载 chunk **8.72 kB raw / 3.49 kB gzip**、`dialogs` 懒加载 chunk **22.32 kB raw / 7.27 kB gzip**）；`npm test` 为 **29 个测试文件，505 passed / 0 failed**（原 20 文件 402 项，新增 9 个文件 103 项：`editor-clean-baseline` 7、`task-marker` 8、`task-marker-roundtrip` 16、`ordered-list-markdown-regression` 8、`close-active` 8、`menubar` 6、`tab-wheel` 17、`recovery-preview` 25、`welcome-tab` 8；`tests/helpers/tiptap-input.ts` 为共享辅助）。`recovery-preview` 最终 25 项新增实体编码 `&#100;`/`&#x64;`/`&colon;`、恶意未闭合片段及大量完整内嵌图硬化回归，线性扫描后 25 项合计约 406 ms、3 组恶意断言实测合计约 24 ms（仅本次观察非承诺）；只影响预览，远程图片与普通实体不改、原快照不动。同一份完整 E2E 脚本在 hardened 代码上再次全量跑到尾（约 **441.4 s**），为 **53 个场景组、2548 passed / 0 failed、`NO_CONSOLE_ERRORS`、exit 0**。相对旧基线累计新增 12 个独立自动回归节 488 项：D1 干净尾随块 83、D2 普通列表任务标记 12、D3 选择焦点 27 与异步焦点安全 16、D6 多脏标签退出恢复活动标签 42/源码视图 55/原始源码草稿与挂起保存新键入保留 57、D5 标签栏滚轮 22（以上 QA 回归共 314 项）；UX 润色 4 节 174 项：中键关闭标签 61、首次欢迎占位原地复用 49、冷启动带文件不闪欢迎 54、恢复草稿内嵌图片可读预览 10。全部为前端单元测试与真实 Edge headless + 注入原生桥替身的自动回归，逐节覆盖见 `docs/TESTING.md` 第 6、7.3 节。
- **最终 hardened 代码的构建产物（debug + release 优化，已完成）**：从冷 `target` 首次构建约 2m29s（release 优化）/68.7 s（debug）；最终冻结（hardened）代码增量重建 **release 61.7 s、debug 59.0 s，均 exit 0**，链接器仅有仓内已记录的 GNU `.rsrc merge failure: multiple non-default manifests` 警告。最终 `src-tauri/target/release/lullquill.exe`：**4,423,680 字节、`ProductVersion=0.1.4`**，SHA-256 `5E3A1D598DFC1081AE3442CD580315C89B80DC4C06A26A33E5F31FAFF8F45FCC`；最终 release 安装包 `src-tauri/target/release/bundle/nsis/Lullquill_0.1.4_x64-setup.exe`：**1,867,080 字节**，SHA-256 `87B582AFE5EEE65E032F6FA2B0CBE1D0883C95E89EA1408DE582747868B363F7`。最终 `src-tauri/target/debug/lullquill.exe`：**232,585,839 字节**，SHA-256 `A71246A4E367F494E069AD7A37C601E60C6888EDD7C7857B31D6D79482939C9F`；最终 debug 安装包 `src-tauri/target/debug/bundle/nsis/Lullquill_0.1.4_x64-setup.exe`：**30,209,811 字节**，SHA-256 `E4C4C098190D6732E89CED52E7FDB9285BFF534A9BB8FAB7D02C52B4222B40D6`。
- **早期 debug 构建轮次（历史过程记录，产物已被 hardened 增量重建替代）**：在该早期 debug 构建上完成过静默安装官方 `v0.1.3`、旧真实窗口运行时静默就地升级最终 `v0.1.4`、对运行中已安装应用静默覆盖重装、最终静默卸载及目录/快捷方式/关联/自有注册表清理与原始用户数据恢复；还通过物理 Microsoft Pinyin 组合输入验收（`nihao` 加空格得到“你好”，继续 `shijie` 最终得到“你好世界”并保持未保存，真实 composition 事件链完整）。该轮验收对应早期 debug 产物而非上方最终 hardened debug 哈希；最终 hardened release 的复验见下。
- **最终 hardened release 产物再次真机完整复验——安装、升级、覆盖重装、卸载与关联（已完成）**：原用户数据再次移出后，静默安装官方 `0.1.3` exit 0、用时 1.05 s；启动其真实旧窗口（PID 16560）后运行最终新 release `0.1.4` NSIS `/S`：exit 0、用时 1.31 s，旧进程退出，仅 1 个卸载项（`0.1.4`），安装目录 3 个文件、2 个快捷方式，`ProgID` 与 `Registered` 正常。实际安装出的最终 release `lullquill.exe` 为 **4,423,680 字节、`ProductVersion=0.1.4`**，bundle-patched SHA-256 `E33B53B8C4DD0E843936BB62D5A892DD0E5A37CDD8C1A5EF6A3F08F67477D3AB`；快捷方式与文件关联保留。再对正在运行的 release 应用执行同一最终 release 安装包 `/S` 覆盖重装：exit 0、用时 1.03 s，旧 PID 退出，仍只有 1 个 `0.1.4` 卸载项、3 个文件，卸载器时间更新。最终 `uninstall.exe /S` exit 0、用时 1.14 s：安装目录、快捷方式、自有注册表项与 OpenWith 项清理，用户原有 `VSCode.*` 与 `.txt` 原值保留。
- **最终 hardened release 复验——fresh 启动、物理 Microsoft Pinyin 与数据复原（已完成）**：启动最终 release（PID 17060，CDP 9350），fresh 首次启动最终显示欢迎正文且 clean；物理 Win32 `Ctrl+N` → 单个普通空白标签、clean；物理 Microsoft Pinyin 键入 `ceshi` 时实时组合显示 `ce'shi`，捕获 `compositionstart:1`、`compositionupdate:6`、`beforeinput:6`（`insertCompositionText`、`isComposing=true`）、`input:6`、`compositionend:1` 且 `data=测试`；物理空格提交后实际所见即所得 `editorText=测试`，状态 dirty/未保存。验收后再次还原原始用户数据：Roaming 1 个文件 212 字节，SHA-256 `72FAA50F14189A5AF3F7362421A34F69C275C42DA60AA08F2F7E62EE48191156`，mtime 恢复为原 `2026-12-25T10:26:10.0760719`；Local 377 个文件 36,099,421 字节；删除测试用 profiles，最终无进程、安装目录、注册表键或快捷方式残留。

### 2.2 验收边界

- **尚未人工逐步验证的交互与平台分支**：最终冻结（hardened）代码已重新构建 debug 与 release 优化两种 NSIS；最终 hardened release 安装包已在真实 Windows 机器再次完成完整复验——静默安装官方 `v0.1.3` → 旧真实窗口运行时静默就地升级最终 `0.1.4` → 对运行中的最终 release 应用静默覆盖重装 → 最终静默卸载，关联/快捷方式/自有注册表清理、原始用户数据哈希与 mtime 恢复及物理 Microsoft Pinyin `ceshi` → `ce'shi` → “测试”均通过（见 §2.1）。此前 debug 构建轮次也完成过同类验收，其记录属于已被 hardened 增量重建替代的早期产物。残余仅限：尚未逐屏人工点选交互式向导，尚未人工触发 Restart Manager 确认关闭弹窗或旧卸载器损坏/失败分支；release 产物是本地未签名构建，尚未上传 GitHub、未打 tag、未对外发布；尚未覆盖其他第三方输入法/键盘或物理 macOS/Linux 平台。对外正式发布仍需按本手册流程提交、打标签并由 Release 工作流产出与核对各平台资产。
- v0.1.4 的自动回归与真实安装验收均已完成：六项 QA 回归与 UX 润色四项由前端单元测试与真实 Edge headless + 注入原生桥替身的自动 E2E 覆盖，并在最终 hardened 代码上再次全量通过（约 441.4 s）；最终 hardened release 安装包完成上述完整真机复验，最终 hardened debug 与 release 产物大小/SHA-256、增量构建耗时及复验证据见 §2.1。自动测试、跨平台 CI 与发布资产构建不等同于人工验收；本机 Windows 结果也不等同其他第三方输入法/键盘或物理 macOS/Linux 实机认证。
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

Lullquill 是一个本地优先、轻量、所见即所得的 Markdown 编辑器。v0.1.4 是稳定性与工程基础设施更新：修正 Windows 安装版的单实例自动升级和所见即所得空文档的幽灵滚动条，并把项目中的全部 JavaScript 工具代码迁移为 TypeScript。本次更新还纳入真机 QA 后发现的干净文件误标为未保存、普通列表任务标记、同目录选择焦点、菜单栏点击、标签栏滚轮与多脏标签退出后的活动标签恢复等回归修复，覆盖有序列表拆分后的 Markdown 往返保真、同目录异步读取的焦点与过期选择防护，以及退出中止时源码视图、选区和原始草稿的恢复。本次更新还完成中键关闭标签、首次欢迎占位原地转为普通空白文档、恢复草稿内嵌图片可读预览等体验润色，并让带启动文件的冷启动不再闪现欢迎正文。查找替换、恢复草稿、冲突保护、图片资源、多标签、同目录快速选择与“打开方式”等既有能力保持兼容。

## 新增

- **中键关闭标签**：在干净的活动、后台标签及关闭按钮覆盖层上单击鼠标中键直接关闭；脏标签走既有保存 / 不保存 / 取消确认，不静默丢内容；阻止中键自动滚动与粘贴默认，左键与键盘不变。
- **首次欢迎占位原地转为普通新文档**：在真正未改动的首次欢迎页按 `Ctrl+N` 或点击 `+`，原地把同一标签转为正常、干净、可持久化的空白“未命名”文档，不再出现两个同名标签；之后输入、保存、重开与脏草稿恢复均为普通文档，普通空标签再按 `Ctrl+N` 只聚焦。
- **恢复草稿预览内嵌图片可读且解析稳健**：预览把 Markdown `data:image` 图片显示为 `![alt](内嵌图片)`，把原始 HTML `<img>` 内嵌图清理为可读占位并兜底清除残留 base64。对原始 HTML 图片会先解码十进制/十六进制数字字符引用与常用命名实体（如 `&#100;`、`&#x64;`、`&colon;`）再判断是否内嵌 `data:image`，远程图片和正文普通 `&` 实体不变；扫描改为线性时间处理未闭合畸形 Markdown/HTML 片段与大量完整内嵌图，避免恶意输入引发平方级重扫（回归中为低毫秒级，仅作观察不是性能承诺）。连续空白折叠为单空格，按 Unicode 码点最多显示 160 字符并仅在超长时加省略号；只影响预览文本，不修改原快照、存储草稿或恢复后的内容。

## 修复

- **重开已保存的空文档不再闪现欢迎正文**：欢迎文档只用于真正的首次启动。已有工作区记录时，桌面端先挂载空白的可编辑占位，异步恢复完成后再切换到保存的标签；空标签重开只显示正常的“开始写作，或直接粘贴 Markdown…”提示，不会短暂出现“欢迎使用 Lullquill”再被清空。恢复期间抢先输入的内容仍作为未保存标签保留。
- **Windows 安装版自动升级，不再询问“请勿卸载”**：安装或升级到新版时自动、静默、就地移除已注册的旧版本，再安装当前版本，系统中始终只保留一个已安装版本。旧版的快捷方式、AppUserModelId、自动启动登记、你的文档、恢复草稿与应用设置都会保留；交互式安装若发现旧版正在运行会先请求确认关闭。旧卸载器缺失、返回失败或旧主程序仍然存在时，安装会中止并给出中英文错误，不会在旧版旁边再安装一份可用程序。便携 zip 仍然不会注册文件关联或“打开方式”。
- **所见即所得空文档不再残留竖向滚动条**：编辑区域改为弹性填充顶部留白与 `35vh` 底部滚动余量之间的可用高度，不再被固定 `55vh` 最小高度撑出多余的 78px（默认 800px 窗口）滚动范围。空白文档、只写一两行的短文档，以及“先填入长文、滚到底、再全选删除”的场景都会立即回到 `scrollHeight = clientHeight`、无残留滚动位置；长文档仍正常滚动，最后一段仍可上移到舒适的底部留白位置。
- **末尾为标题等非段落块的干净文件不再被误标为未保存**：打开或重载以标题、无序/有序/任务列表、图片、代码块、表格或分隔线结尾的文件时，编辑器补全尾随空段落后会先稳定结构并使解析基线与之对齐，不再在从未编辑的情况下显示未保存、生成恢复草稿，或在退出时误询问保存、误写回磁盘。真实输入仍会立即标记未保存，撤销可回到干净基线，保存后的新基线、草稿恢复与源码模式往返均保持正确。
- **在普通列表中输入任务标记只转换当前项，并保持 Markdown 往返保真**：退出普通列表后输入 `- [ ] ` 只把当前新项变成任务，旧项与嵌套子项保持普通列表；在已有普通列表中间把某项转换为任务时，会在该项处拆分，前后列表的顺序、嵌套关系与编号保持不变，光标留在实际输入的那一段（包括非首段、引用内或嵌套项中的段落）。拆分后的嵌套与有序列表（含字母、罗马风格编号）经 Markdown 往返仍保持类型、属性与后续编号；紧邻已有任务列表时会规范合并为可稳定往返的任务列表并保留完成状态。未转换的普通有序列表继续沿用 TipTap 原生解析，各种合法缩进（4/5/8 空格及前导空格）、懒续行、缩进规则、围栏与真正的罗马数字编号不受影响；手写 4 空格缩进的任务/有序混合列表保持稳定层级，不会把后续任务或有序项折叠进前一项，嵌套在父任务项内的孤立字母尾序也保持字母类型并按后续字母衔接。已有任务列表的 `- [ ] `、`[x] `、`1. [x] ` 创建、回车续写与完成状态切换行为不变。
- **从同目录快速选择打开文档后可直接输入，慢速读取与失败也不丢焦点**：用鼠标点击或键盘 `Enter` / `Space` 从同目录菜单打开、切换到已有标签，或重新选中当前文档后，焦点都会回到编辑器，可以立即逐键输入，包括以空格开头的内容，不再被菜单触发按钮截获或重新展开菜单。读取较慢时焦点停留在触发按钮，期间的键入不会写入旧文档；读取失败会给出提示并把焦点留在触发按钮；加载途中切到别的标签再切回，也不会让过期读取抢回焦点或复活旧选择。`Esc` 或点击菜单外部关闭时，焦点仍回到触发按钮。
- **悬停切换后的菜单可以稳定点击打开**：菜单栏中先悬停到另一菜单使其展开，再点击该菜单按钮时会保持打开并持有焦点，第二次点击才收起，不再出现点击后立刻关闭的情况。键盘打开与方向键切换、`Esc`、点击外部、窗口失焦或尺寸变化时的原有行为保持不变。
- **标签栏溢出时普通纵向滚轮可横向滚动**：当标签总宽超出标签栏时，把鼠标停在标签上滚动普通纵向滚轮即可左右浏览标签：向下向右、向上向左，像素、行与页模式都会换算为滚动距离，并在最左/最右边界处停住而不越界。标签未溢出时的滚轮、横向主导的手势以及 `Shift` / `Ctrl` / `Meta` / `Alt` 组合键保持浏览器原生行为。
- **退出时处理多个未保存标签后回到原活动标签与原编辑视图**：同时有多个未保存标签时，在退出询问中逐个选择保存或放弃，或中途取消、遇到保存失败（以及关闭请求被系统拒绝）后，应用都会恢复并持久化退出前的活动标签，不再把最后被询问的标签误存为下次启动的活动标签。若退出前处于源码模式，中止退出还会恢复原来的源码视图、选区方向与滚动位置；保留的脏源码草稿按原始字节保存，不会被富文本解析再规范化。即使保存仍在挂起或正等待原生关闭，期间在源码编辑器继续键入的新内容也会保留，不会被旧快照回滚覆盖。已保存的源码文档保持干净，已放弃的脏标签与草稿、恢复快照按原有语义清理且不会复活；后续显式保存会把包含新键入的完整原始草稿写盘并重建干净基线。已保存的标签仍会写入磁盘、转为干净并清理恢复草稿；已放弃的标签仍恢复为干净基线并清理草稿，取消或失败时未处理的脏标签及其草稿保持不变。

## 改进

- **冷启动带启动文件不再闪现欢迎正文**：桌面端先挂载空白可编辑占位，异步确认没有已保存工作区、没有启动文件且占位仍未被输入/切走后才填入欢迎；有启动文件时直接打开并全程无欢迎正文。抢先输入、切到源码或打开其他标签、按 `Ctrl+N` 都不会被延迟欢迎覆盖；真正首次启动且无启动文件仍显示欢迎，`get_startup_file` 失败或启动文件读取失败不补欢迎。
- **工具链全面 TypeScript 化**：`scripts/e2e-check.ts`、`scripts/visual-check.ts`、`packaging/scripts/release-version.ts` 直接由 Node 原生 TypeScript 类型剥离执行，仓库不再保留 `.js/.mjs` 源文件；Node 版本下限为 `^22.18.0 || >=24.0.0`。`npm run build` 在原有严格类型检查之后追加 `tsc -p tsconfig.tools.json`，CI/Release 工作流与文档同步更新。
- **首屏主题引导源码 TypeScript 化**：`public/theme-init.js` 改为 `src/theme-init.ts`，由 Vite 插件在开发时按需提供、构建时输出未哈希的 `dist/theme-init.js`，仍由 `index.html` 在样式与入口模块之前同步加载；保持 `script-src 'self'` CSP、深色/暖纸首屏不闪白的行为不变。
- **版本与发布元数据**：应用包、Tauri 配置、关于对话框、测试断言、发布说明与工作流默认标签同步为 `0.1.4`。

## 验证

- 前端：主 Agent 在最终冻结 hardened 代码实跑 `npm run build` exit 0（应用严格 `tsc --noEmit` + 工具脚本 `tsc -p tsconfig.tools.json` + Vite 8.4.5 通过），**2,669 个模块**；入口 JS **905.29 kB raw / 279.08 kB gzip**；`dist/theme-init.js` **1.07 kB** 且相对路径引用；同目录菜单懒加载 chunk **8.72 kB raw / 3.49 kB gzip**；`dialogs` 懒加载 chunk **22.32 kB raw / 7.27 kB gzip**。Vitest **29 个文件 505 passed / 0 failed**（原 20 文件 402 项；新增 9 个文件 103 项：`editor-clean-baseline` 7、`task-marker` 8、`task-marker-roundtrip` 16、`ordered-list-markdown-regression` 8、`close-active` 8、`menubar` 6、`tab-wheel` 17、`recovery-preview` 25、`welcome-tab` 8）。`recovery-preview` 最终 25 项覆盖 HTML 数字/十六进制/常用命名实体解码后判断内嵌图、恶意未闭合片段与大量完整内嵌图的线性时间硬化；25 项合计约 406 ms、3 组恶意断言实测约 24 ms，仅本次观察非性能承诺。
- Rust：**235 passed / 0 failed**（Windows，既有基线；本轮 Rust 源码未改，未新增 Rust 运行结果）；此前 `cargo fmt --check`、`cargo clippy --locked --all-targets -- -D warnings` 通过记录不变。
- 浏览器：主 Agent 用同一份完整脚本由 `node scripts/e2e-check.ts` 在最终 hardened 代码上再次全量跑到尾（约 441.4 s），完整 Edge headless E2E 为 **53 个场景组、2548 passed / 0 failed、`NO_CONSOLE_ERRORS`、exit 0**（相对旧基线 41 组 2060 项累计新增 12 个独立自动回归节 488 项：QA 修复 8 节 314 项——`desktop-clean-trailing-blocks` 83、`desktop-task-marker-lists` 12、`folder-menu-editor-focus` 27、`folder-menu-async-focus` 16、`desktop-close-restores-active` 42、`desktop-close-restores-source-view` 55、`desktop-close-restores-raw-source-draft` 57、`tab-wheel-horizontal-scroll` 22；UX 润色 4 节 174 项——`ux-middle-click-close-native` 61、`ux-welcome-new-tab` 49、`ux-desktop-fresh-startup-welcome-native` 54、`ux-recovery-preview-embedded-image-native` 10）。全部为本机真实 Edge headless + 注入原生桥替身的自动回归，逐节覆盖见 `docs/TESTING.md` 第 6、7.3 节。
- 安装器（真实机器验收完成）：最终冻结 hardened 代码重新构建了 debug 与 release 优化两套产物（冷 target 首次约 2m29s/68.7 s；hardened 增量重建 release 61.7 s、debug 59.0 s，均 exit 0）。**最终 hardened release 安装包再次完成完整真机复验**：官方 `v0.1.3` 静默安装 1.05 s → 旧真实窗口运行时静默升级最终 `0.1.4` 1.31 s → 启动验证 fresh 欢迎、物理 Win32 `Ctrl+N` 与物理 Microsoft Pinyin `ceshi` → `ce'shi` → “测试”进入所见即所得并变脏 → 对运行中 release 再 `/S` 覆盖重装 1.03 s → `uninstall.exe /S` 1.14 s 清理目录/快捷方式/自有注册表/OpenWith 而保留 `VSCode.*` 与 `.txt` 原值 → 用户数据恢复（Roaming 1 文件 212 字节含哈希/原 mtime，Local 377 文件 36,099,421 字节），临时 profiles 删除，最终无残留。此前 debug 构建轮次也完成同类验收，属于已被 hardened 增量重建替代的早期产物。四件最终产物大小/SHA-256、安装后 bundle-patched exe 哈希、耗时与事件证据详见 §2.1；release 产物为本地未签名构建、未上传 GitHub 发布，对外正式发布仍需按本手册流程产出并核对各平台资产。
- 文档站构建通过；发布校验脚本 `packaging/scripts/release-version.ts` 对 `v0.1.4` 通过。跨平台发布资产由同一提交的 Release 工作流在 Windows、Ubuntu 22.04、macOS arm64 与 Intel runner 原生构建，精确结果以 Release 资产及 `SHA256SUMS.txt` 为准。

## 下载

- Windows x64：`Lullquill_0.1.4_x64-setup.exe`、`Lullquill_0.1.4_windows-x64-portable.zip`
- macOS：`Lullquill_0.1.4_macos-aarch64.dmg`、`Lullquill_0.1.4_macos-x64.dmg`
- Linux x86_64：`Lullquill_0.1.4_linux-x86_64.deb`、`Lullquill_0.1.4_linux-x86_64.AppImage`
- `SHA256SUMS.txt`：以上六件资产的 SHA-256 校验值

## 说明

- 完整使用文档：https://blackn-l.github.io/Lullquill/ · 问题反馈：https://github.com/Blackn-L/Lullquill/issues
- 支持 Windows 10/11 x64（WebView2）、macOS 10.15+ 与兼容的现代 Linux 桌面；完整 Web 版、iOS、Android 尚未发布。
- **升级与验收边界**：最终冻结（hardened）代码重新构建了 debug 与 release 优化两种产物。最终 hardened release 安装包已在真实 Windows 机器再次完成完整复验：静默安装官方 `v0.1.3` → 旧真实窗口运行时静默就地升级最终 `0.1.4` → 对运行中的最终 release 静默覆盖重装 → 最终静默卸载清理，并验证目录 3 文件、2 快捷方式、ProgID/Registered 关联、自有注册表清理、原始用户数据哈希与原 mtime 恢复；实际安装出的 release exe（4,423,680 字节、`ProductVersion=0.1.4`、bundle-patched SHA-256 `E33B53B8C4DD0E843936BB62D5A892DD0E5A37CDD8C1A5EF6A3F08F67477D3AB`）完成物理 Microsoft Pinyin `ceshi` → `ce'shi` → “测试”验收，composition 事件链完整；最终 debug 与 release 四件产物大小/哈希与增量耗时见 §2.1。此前 debug 构建轮次的同类验收属于已被 hardened 增量重建替代的早期产物。尚未逐屏人工点选交互式向导、人工触发 Restart Manager 确认关闭弹窗或旧卸载器损坏/失败分支，未覆盖其他第三方输入法/键盘与物理 macOS/Linux 平台；本次未 commit/tag/publish，`v0.1.4` 尚未对外发布，正式发布仍需按本手册流程提交、打标签并由 Release 工作流产出和核对各平台资产。便携 zip 不运行安装钩子，不注册文件关联或“打开方式”；只有 NSIS 安装版会附加登记 `md`/`markdown`/`mdown`/`mkd` 候选且不写默认值或 `UserChoice`。
- **自动回归覆盖与残余验收边界**：v0.1.4 真机 QA 确认的六项回归（末尾非段落块误标脏、任务标记误改邻项、同目录选择焦点与异步读取安全、菜单栏悬停后点击、标签溢出滚轮、多脏标签退出后的活动标签/源码视图/选区滚动与原始草稿恢复）以及 UX 润色四项（中键关闭标签、首次欢迎占位原地复用、冷启动带启动文件不闪欢迎、恢复草稿内嵌图片可读预览）已补入本说明，并由前端单元测试与真实 Edge headless + 注入原生桥替身的自动 E2E 覆盖，最终 hardened 代码上全部再次通过。任务标记最终补齐了嵌套有序列表/字母与罗马风格编号/相邻任务列表规范合并/非首段光标与 Markdown 往返保真，手写 4 空格任务/有序混合列表保持稳定层级、嵌套父任务项内孤立字母尾序按下一字母继续，并保留普通有序列表的 TipTap 原生解析；D6 也已验证保留的脏源码草稿逐字节不经富文本规范化、已保存原始源码保持干净、已放弃草稿与快照不复活，以及保存挂起或等待原生关闭期间继续键入的新源码不被旧快照覆盖、后续显式保存再写盘并重建干净基线；恢复预览最终通过字符引用解码与线性扫描硬化回归（25 项、合计约 406 ms，3 组恶意断言实测约 24 ms，仅为观察非承诺）。自动测试不替代真实机器结论；最终 hardened release 安装包的安装、静默升级、运行中覆盖重装、卸载清理、用户数据恢复与物理 Microsoft Pinyin 验收已通过（§2.1）。残余仅限：尚未逐屏人工点选交互式向导，尚未人工触发 Restart Manager 确认关闭弹窗或旧卸载器损坏/失败分支；release 产物是本地未签名构建，尚未上传 GitHub、未打 tag、未发布；尚未覆盖其他第三方输入法/键盘或物理 macOS/Linux。正式发布仍需按 RELEASE 流程执行。
- **已知限制**：同目录选择器只读、非递归、不读取文件内容；关于页 GitHub 入口只在桌面端调用系统默认浏览器，浏览器预览不会打开新标签页或弹窗；查找为字面量、不跨块，恢复是有界快照，标签共享一个编辑器，图片仅本地栅格（单张 ≤20 MiB），回收站与受保护中转文件需手动还原。界面目前为简体中文。
- Windows 可执行文件未代码签名，可能触发 SmartScreen；macOS 为 ad-hoc 签名且未公证，首次打开可能需在系统设置允许；Linux 包未签名。请只从本 Release 下载并核对 SHA-256，无内置自动更新器。许可证 MIT。
```
