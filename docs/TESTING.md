# 测试指南

本文说明 Lullquill 的测试分层、运行方法、当前覆盖与发布前验收。除特别说明外，命令以仓库根目录、PowerShell 为前提。

## 1. 测试分层

| 层次 | 工具 / 位置 | 验证内容 | 环境 | CI 阻塞 |
| --- | --- | --- | --- | --- |
| 静态检查与生产构建 | `tsc --noEmit` + `tsc -p tsconfig.tools.json`（TypeScript 7.1.2）、Vite 8.4.5 | 应用严格类型与工具脚本独立类型检查、React/Tailwind/Rust 桥类型、theme-init 编译、可打包性 | Node ≥22.18 | 是 |
| 前端单元测试 | Vitest 5.1.2 + happy-dom 21.0.4，`tests/*.test.ts` | Markdown 规范化/粘贴/源码标题、TipTap 往返、字数、URL、修订号指纹、主题契约、平台检测/快捷键、打包配置；新增标签会话、恢复存储、磁盘冲突、桥接契约、查找替换（含真实 TipTap 高亮/替换）、图片资源与资源管理（fake gateway）、同目录选择视图模型与路径语义、关于页 GitHub 入口源码契约、NSIS 注册表写入与卸载清理断言；共 **20 文件 402 项**（标签会话、自动保存周期调度、恢复存储、磁盘冲突、桥接契约、查找替换/marks/源码撤销、图片解析/引用计划/剪贴板去重/管理器、同目录选择 `folder`、关于页 `about-github`、无障碍真实对比度与焦点/ARIA/目标契约及标签外阴影、入口 React-free 预算与懒浮层预加载断言、主题 hook、懒 Modal 错误恢复、打包配置）；工具脚本与 theme-init 由独立类型检查覆盖。 | Node ≥22.18 | 是（四平台） |
| Rust 单元测试 | `cargo test --locked`，`src-tauri/src/*.rs` 内联模块 | 字数/可见正文/归一化/源码大纲、编码、换行、路径（按 OS 验证对应路径语义）、错误映射、原子写、URL 白名单、启动参数、关闭状态；新增恢复快照、字节指纹与 checked write、每目标锁、平台无覆盖发布、栅格魔数/资源命名/发布/改名/回滚/回收站/目录逃逸；Windows **235 项**（新增只读同目录列举 `folder` 20 项；`assets` 41 项），Unix 平台数量以 `cargo test -- --list` 为准（链接/Windows 大小写/非 UTF-8 用例平台条件编译） | Rust stable；Windows / Ubuntu / macOS arm64 / macOS x64 | 是（四平台） |
| Rust 静态门禁 | `cargo fmt --check`、`cargo clippy --locked --all-targets -- -D warnings` | 格式与零警告 | 同上 | 是（四平台） |
| 文档站点构建 | VitePress 1.6.4，`docs/` | 使用指南、工程手册与截图可构建 | Node ≥22.18 | `Documentation` 工作流 |
| 浏览器端到端 E2E | `scripts/e2e-check.ts` + playwright-core + 本机 Edge headless | 真实键鼠下的编辑、输入规则、粘贴、菜单、Dialog 焦点、Toast、大纲、源码、未保存流程、主题、响应式 | Windows CI `windows-latest` | 是（Windows job） |
| 平台 Chrome / 懒加载探针 | 仓库外 Playwright 脚本，模拟 MacIntel / Linux platform 与延迟 chunk | Windows/macOS/Linux 布局、平台快捷键、原生按钮可见性、懒加载失败重试、严格 CSP | Chromium（Edge/Chrome） | 本地发布前 |
| 多平台构建与发布 | `.github/workflows/release.yml` | NSIS+便携 zip、deb+AppImage、双架构 DMG、校验和、GitHub Release | GitHub 四个原生 runner | 标签/手动触发 |
| 原生实机验收 | release exe、NSIS、便携 zip；macOS/Linux 物理机 | 原生对话框、启动参数、真实写盘、相对图片、安装/启动/卸载、DLL 依赖、系统 WebView | 桌面 | 发布前/实机跟进 |

happy-dom 无真实排版与原生 IPC；浏览器预览没有 Tauri 命令。Rust 原生路径由 cargo 测试、桥接契约与 Windows 便携包实机冒烟共同覆盖；macOS/Linux 的原生编译与单元测试在对应系统 runner 上完成，物理机上的窗口交互仍建议人工验收。

## 2. 环境准备

- Windows 10/11 x64（本机开发/实机冒烟）；CI 与发布同时覆盖 `ubuntu-22.04`、`macos-15`（arm64）与 `macos-15-intel`（x64）。
- Node.js `^22.18.0` 或 `>=24.0.0` 与 npm（本机验证 Node 26，CI Node 22）。`scripts/*.ts`、`packaging/scripts/release-version.ts` 由 Node 原生类型剥离直接运行，不引入 tsx/ts-node；`tsconfig.tools.json` 对工具脚本做独立检查，`npm run build` 会先串行执行两套 `tsc`。浏览器 `page.evaluate` 回调在真实 DOM 上执行，其 DOM 形状由 `scripts/test-globals.d.ts` 放宽；Node 侧测试驱动代码仍在 TypeScript 下检查。
- Rust stable（本机 `rustc 1.100.1`、`x86_64-pc-windows-gnu`；CI 对应 runner 使用原生稳定工具链）。
- Windows 需 Microsoft Edge WebView2 Runtime；Linux 构建需 WebKitGTK 4.1、GTK3、libsoup3、librsvg、patchelf 等（见 CI apt 步骤）；macOS 使用系统 WebKit/WKWebView。
- 浏览器测试需本机 Microsoft Edge；`playwright-core` 不下载浏览器。
- 先构建 `dist/` 再运行 `cargo test`/`cargo run`：Tauri `generate_context!` 在编译期需要 `frontendDist`。

## 3. 常用命令

```powershell
npm ci                 # 按锁文件安装根前端依赖
npm run build          # tsc --noEmit + vite build → dist/
npm test               # Vitest 单次
npm run test:watch     # Vitest 监听

cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings

npm run dev            # 终端 1：http://127.0.0.1:1420/
node scripts/e2e-check.ts   # 终端 2：全量 E2E

npm ci --prefix docs && npm run build --prefix docs   # 文档站点
npm run preview --prefix docs -- --port 4174          # 本地检查构建结果
npm run tauri build -- --bundles nsis                 # Windows release + NSIS
```

Rust 测试使用系统临时目录唯一子目录并在 Drop 时清理，不依赖固定盘符或网络。`node scripts/e2e-check.ts` 可用 `LULLQUILL_URL`、`EDGE_PATH` 覆盖默认值。

## 4. 前端单元测试

### `tests/markdown.test.ts`

`normalizeMarkdown`：CRLF/CR、首尾 LF、空/空白、空行折叠、围栏内空白保留、波浪线/长反引号/含反引号 info string、`&nbsp;` 占位、表格周围清理、幂等。`looksLikeMarkdown` / `isInlineOnlyMarkdown`：强块/行内信号、普通文本不误判。`extractSourceHeadings`：ATX 标题层级/行/偏移、忽略围栏与非法格式。

### `tests/roundtrip.test.ts`

真实 TipTap `Editor`（happy-dom）经 `createEditorExtensions()` 与 `contentType:'markdown'` 验证标题、标记、嵌套/任务列表、引用、围栏空白、GFM 表格对齐、分隔线、安全链接/图片目标、等价往返、空文档。

### `tests/text.test.ts`

CJK 逐字、Latin/数字连续串、标点与空白、日文/韩文、补充平面、混合脚本、`formatStats` 输出。

### `tests/url.test.ts`

裸域名补全、协议白名单、空白编码、危险协议拒绝；Markdown 目标括号/尖括号/空白转义；外部链接/编辑器链接/相对图片判断；默认保存文件名与路径辅助。

### `tests/revision.test.ts`

真实 TipTap 文档：初始干净、编辑后脏且只重新指纹少量新节点、重复查询命中缓存、撤销恢复干净；保存为新基线后快照不可变；链接 href 等 mark/属性变化可检测；独立解析的同内容文档/跨 Editor schema 判定干净；未标记基线时保守为脏。

### `tests/theme.test.ts`

主题元数据与 ID 唯一、每套 `[data-theme]` 块完整定义 113 项语义令牌且集合一致、三主题的 `--lq-shadow-tab` 哑光标签抬升阴影值、所有 `var()` 引用可解析、深浅主题关键前景/背景 WCAG 对比度、损坏/未知存储回落默认、存储抛异常不崩溃、DOM 应用 `data-theme`/`.dark`/`color-scheme`/`theme-color`、订阅与持久化往返。

### `tests/platform.test.ts`

平台识别（MacIntel/MacArm64/Apple UA、Linux/X11、Win32/未知回退）；Windows/Linux 快捷键原样；macOS `⌘/⇧/⌥`、`⇧⌘Z` 重做、单字符紧贴与多字符加号格式；非组合键标签不变。

### `tests/packaging-config.test.ts`

Windows 基础配置仍为无边框 NSIS；v0.1.3 断言 `installMode=currentUser`、`installerHooks=nsis/file-associations.nsh`、未声明 `bundle.fileAssociations`，逐条核对钩子对 `Lullquill.Markdown`、`md/markdown/mdown/mkd` 的 `OpenWithProgids`、Applications `SupportedTypes`/打开命令、Capabilities/RegisteredApplications 的写入，确认不含 `.txt`、不写扩展名默认值或 `UserChoice`，并核对卸载仅删自有值/键且共享容器 `/ifempty`；macOS 原生装饰 + Overlay + 隐藏标题 + 交通灯位置 + ad-hoc app/dmg；Linux 原生装饰 + deb/appimage 且不带 macOS 专属字段。

### 新增工作区、可靠性与编辑模块测试

- `tests/workspace.test.ts`：标签创建/路径身份/恢复选择与滚动元数据、会话清单校验与损坏回退、最近文件更新/去重/上限/清空、未命名空文档判定、标签列表边界。
- `tests/recovery.test.ts`：浏览器与内存恢复存储、串行队列保证 save→delete 顺序与 stale 不复活、损坏条目隔离、UI 恢复/丢弃/稍后流程、保存成功清理与恢复后保持脏状态。
- `tests/file-conflict.test.ts`：指纹相等/不等/缺失/未知分类、冲突键去重、新目标预期、overwrite/reload 结果契约及类型守卫。
- `tests/bridge-contract.test.ts`：invoke 参数/返回值形状与 camelCase 命令名、recovery/list/delete、fileStamp、checked write、资源命令透传与错误归一。
- `tests/find-replace.test.ts`：字面量转义（含 `$&`/`$1`/`$$`、Unicode、emoji、重叠与全词边界）、富文本跨 marks/不跨 block、源码偏移、真实 TipTap decorations 不修改文档、替换单个/全部及撤销、查找栏选项、输入法/快捷键隔离、源码镜像/选区、切标签与恢复恢复后的状态。
- `tests/images.test.ts`：MIME/扩展与 base64、文件名清理/保留 Unicode/Windows 保留名、相对路径规范化与引用提取/重写（内联、引用式、HTML、代码忽略）、引用/未引用/缺失分类、真实 TipTap 改名、控制器粘贴/拖放/原生路径/≤20 MiB/身份守卫/fake gateway、资源管理 UI 列表/重命名/仅未引用清理/错误恢复。
- `tests/folder.test.ts`：`buildFolderView` 的活动/已打开/未保存（含 forceDirty）状态与标题优先级、`activeTabId` 精确匹配、未命名空路径不匹配、保持后端顺序与 openCount 去重、Windows 忽略大小写/双分隔符与 POSIX 精确路径语义、`folderLabel` 防御、`folderNameFromPath` 根目录/相对名/反斜杠字面量。
- `tests/about-github.test.ts`：关于页 GitHub 仓库链接常量与 `package.json` homepage 一致、安全 `rel`/可访问名称/Star 文案、仅桌面经 `openExternal` 且无 `window.open`/新窗口回退、≥40px 语义令牌目标与 `focus-visible` 轮廓。
- `tests/theme.test.ts`、`tests/accessibility.test.ts`、`tests/bundle-budget.test.ts`、`tests/bridge-contract.test.ts` 的 v0.1.3 扩展：三主题 `--lq-shadow-tab` 令牌值；静止活动标签只带外阴影无 accent 内阴影、焦点为画布隔层 + 实色焦点环、视口 3px 出血与 38px 栏高；`folder-menu.tsx` 保持在懒加载模块清单；`list_folder_markdown_files` 参数/结果与拒绝错误透传。

这些测试在 happy-dom 或真实 TipTap（仍在 DOM 仿真）中运行；不启动真实 Tauri 窗口或原生文件对话框。

## 5. Rust 单元测试

当前 Windows **235 passed**（`cargo test --locked --offline`；v0.1.3 在本机复验）：

| 模块 | 数量 | 覆盖点 |
| --- | --- | --- |
| `engine.rs` | 48 | 字数口径（CJK/假名/谚文/Latin/Unicode 数字/组合记号/JS 空白/`〇` 分支）；围栏感知规范化语料与幂等；ATX 标题、关闭 `#`、CRLF 偏移、中文/emoji 前后 UTF-16 位置；可见正文统计（强调、链接/图片、行内/代码块、列表/任务、表格、引用、分隔线、HTML、空文档）；`analyze_source` 字段契约；奇异输入不 panic |
| `fs_ops.rs` | 57 | UTF-8/BOM/UTF-16 LE/BE 解码、非法编码/UTF-32/代理项/NUL 拒绝；CRLF/CR 归一；词法路径/扩展名；读取真实文件；原子新建/覆盖/截断/空内容/更大内容、权限保留、只读 Windows 目标、目录目标、缺失父目录错误不泄露临时名、临时文件独占唯一且失败后无残留（含 Windows rename 失败模拟）；符号链接保存保留链接并更新真实目标、悬空链接拒绝且不改动链接（无建链权限的 Windows 环境自动跳过该用例）；Windows 原始错误码只在 `cfg(windows)` 生效 |
| `url_policy.rs` | 10 | http/https/mailto 允许；大小写、端口、查询、锚点、Unicode、IPv4 环回；危险/不支持协议、控制字符、仿冒、本地路径、畸形 URL 拒绝 |
| `startup.rs` | 11 | 无/仅选项返回 None、跳过 flag/特殊选项、多文件取第一个、空参数忽略、Unicode/空格/相对路径保留 |
| `close_state.rs` | 3 | 初始拦截、强制后放行、幂等 |
| `recovery.rs` | 14 | 仅小写安全 ID、标题截断/内容与序列化上限；原子覆盖同 ID 无残留；列表降序与稳定排序、缺目录不创建、损坏/超大/错误命名跳过；删除幂等；过期临时清理与安全拒绝不产生文件 |
| `file_stamp.rs` | 24 | FNV-1a64 标准向量与任意字节敏感、原始字节不随 mtime 变；缺文件/目录/空路径；新建与覆盖写、预期冲突、缺失与意外存在冲突、显式强制、只读失败保留原文件；并发 checked write 仅一个成功；camelCase tagged 结果形状 |
| `assets.rs` | 41 | 五种魔数与大小/空/伪装拒绝、base64/Data URL、安全命名与不覆盖重发、列表过滤/排序/MIME、导入/重命名/扩展兼容、仅大小写改名的受保护 `.preserved`、严格写临时清理候选与受保护数据不删、并发改名仅一个赢、批量回收站原子校验与回滚、符号链接/目录逃逸拒绝（无建链权限 Windows 自动跳过真实建链断言）、已存在大小写变体目录真实路径复用、并发 source 重现不覆盖 |
| `folder.rs` | 20（Windows） | 只读同目录 Markdown 列举：`md/markdown/mdown/mkd/txt` ASCII 忽略大小写过滤并排除其他扩展名/无扩展名；允许带合法扩展名的隐藏文件但排除 `.md`/`.gitignore`；仅当前层普通文件、名为 `*.md` 的文件夹与子目录不递归；跳过文件/目录/悬空符号链接与其他非普通项（真实建链需权限：Unix CI 实际执行，无权限的 Windows 普通账户跳过建链断言）；Unicode 小写升序、原名打破并列；Unicode/空格/相对路径/`.`/`..` 词法折叠；根目录显示名；空目录与非 Markdown 目录返回空；列目录前后目录快照不变且不解码非法 UTF-8/NUL 正文；缺失父目录/父路径为文件/输入是目录/空白或 NUL/根路径无父级/Windows 盘符相对路径的中文错误；camelCase 序列化契约。Linux 另有 1 项非 UTF-8 名称有损替换用例（macOS APFS 在系统调用层以 EILSEQ 拒绝非法 UTF-8 文件名，故该夹具仅在 Linux runner 执行） |
| `path_lock.rs` | 3 | 同键串行、不同键互不阻塞、引用计数回收 |
| `noreplace.rs` | 4 | 目标缺失原子改名、目标存在拒绝且保留双方、不可覆盖已赢名字、缺失源无副作用 |

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --locked -- --list
cargo test --manifest-path src-tauri/Cargo.toml --locked engine::tests::
cargo test --manifest-path src-tauri/Cargo.toml --locked fs_ops::tests::
```

格式与 lint 均为阻塞门禁；提交前运行 `cargo fmt --manifest-path src-tauri/Cargo.toml`，不要混入无关重排。GNU 工具链链接测试/可执行文件可能出现 `.rsrc merge failure: multiple non-default manifests` 链接警告，属已知资源清单合并提示，退出码为 0。

## 6. 浏览器 E2E

`scripts/e2e-check.ts` 驱动本机 Edge 真实键鼠，当前 **41 个场景组、2060 项通过、0 失败、无控制台错误（`NO_CONSOLE_ERRORS`）、exit 0**（v0.1.4 开发分支全量复验；在 v0.1.3 的 39 组 2027 项之上新增 `empty-editor-scroll` 27 项与 `desktop-saved-empty-startup` 6 项）：

- 原 16 组：`initial-layout`、`outline`、`source-mode`、`menus-and-dialogs`、`dirty-and-confirm`、`input-rules`、`paste-markdown`、`task-marker-in-existing-task`、`task-checkbox`、`links-and-images`、`formatting-and-table-toolbar`、`nested-list-styles`、`shortcuts-commands-and-source-outline`、`shortcuts-misc`、`responsive-screens`、`themes-and-narrow`。
- 工作区/可靠性：`tabs-and-session`、`recent-files-dialog`、`recovery-drafts`、`autosave-max-interval`、`desktop-startup-race`、`desktop-saveas-conflict-bind`、`desktop-overwrite-recreate-race`、`desktop-modal-cancel-settle`。
- 查找/图片：`find-replace-rich`、`find-replace-source`、`find-replace-tabs-recovery`、`find-replace-rich-marks`、`find-replace-source-undo`、`find-replace-source-soft-wrap-scroll`、`find-replace-shortcuts`、`image-manager-smoke`。
- 无障碍/响应式/性能回归：`find-link-hit-contrast`（链接内普通命中显式 ink，light/dark/paper 12.13/11.65/10.51:1；active 8.37/8.23/7.31:1，链接外正文保持链接色）、`accessibility-regressions`（三主题真实 Ctrl+K/Tab 按钮实心 focus 轮廓、主题 Radix menu 仅聚焦行有轮廓且 ArrowDown 焦点移动、active/inactive tab、原生菜单/任务 checkbox、查找普通/active/muted 对比度、未激活关闭图标与 dirty 点、源码按下态、语法注释）、`narrow-reflow-and-targets`（三主题 × 390/383/382/381/360/320，多主题/源码/查找各控件与正文 rect 均在屏内、目标 ≥24、无重叠；含 381/382 紧凑边界与 320 折叠查找）、`outline-composited-animation`（滑入/滑出、inert、点击定位、无宽度布局动画）、`tab-new-button-native`（真实鼠标/键盘 `+` 对脏/已打开/空标签行为）、`tab-overflow-reveal-native`（7 标签溢出右端首次变脏、close 命中与 resize 自动 reveal）。v0.1.3 在 `accessibility-regressions` 中扩展三主题静止活动标签外阴影（非 inset）、两层实色键盘焦点环、脏点对比度断言；新增单元文件 `tests/accessibility.test.ts`（对比度/焦点规则/ARIA/响应式契约）、`bundle-budget.test.ts`（静态入口无 React，主题菜单/同目录菜单等懒模块清单）、`theme-hook.test.ts`、`modal-runtime-lazy.test.ts`、`folder.test.ts`、`about-github.test.ts`。
- 同目录快速选择（`folder-menu`，v0.1.3 新增）：通过 `createNativeDesktop` 替身验证未保存欢迎页只显示保存后启用指引且不调用 `list_folder_markdown_files`；保存后入口按当前文件夹命名并带 `aria-label`；头部显示文件夹名/完整路径/“N 篇”（含 `0 篇` 空目录说明）；只列活动文档同文件夹的 `md/MD/markdown/txt` 普通文件并过滤其他目录与非 Markdown；当前活动/干净未激活/已打开未保存（含非活动脏标签）的中性高亮、✓ 与琥珀色圆点及其对比度；鼠标点击已打开条目只聚焦原标签不重复、点击关闭条目新建干净标签、点击当前行无副作用；键盘 Enter/Space/方向键打开、方向键移动实色焦点环、Esc 归还焦点；390/320px 图标触发为 28×28、无横向溢出、菜单在视口内；加载状态、重开重新取数、陈旧响应不覆盖新请求、原生错误内联 `role="alert"` 且保留标题、错误后重开恢复、空目录状态。

- 重开已保存空会话不闪现欢迎正文（`desktop-saved-empty-startup`，v0.1.4 新增 6 项）：原生桥替身下真正首次启动仍显示“欢迎使用 Lullquill”；写入一条未保存空白的 clean 活动标签并阻塞 `list_recovery_snapshots` 后重新加载，在 `ready=false` 期间编辑器 `textContent`/Markdown 均为空、只保留常规写作占位提示，不含欢迎正文；放行恢复后仍为同一个 `saved-empty-tab`、保持 clean/空，不存在先展示欢迎内容再清空的过程。
- 空文档幽灵滚动条（`empty-editor-scroll`，v0.1.4 新增 27 项）：干净空标签与占位符在 600/720/800/900/1200/1440px 高度下 `scrollHeight === clientHeight`，编辑器表面恰好填满顶部留白与 `35vh` 底部过滚空间之间；占位符下方弹性空白仍是可点击编辑面；短文本同样无幽灵滚动范围；真实键入 36 段并滚到底后可再次全选删除，列/编辑面高度回到视口值、滚动范围与 `scrollTop` 归零；欢迎长文档仍能滚动并在底部保留 `35vh` 余量。
覆盖重点：在原有主题/菜单/焦点/任务/表格/源码/响应式验证上，新增真实键入后源码替换逐次 Ctrl+Z/Ctrl+Y 与更早键入历史、replace-all 一步撤销、富文本粗体/链接/行内代码 marks 保留、长无换行段落的视觉滚动、查找栏快捷键隔离；标签切换/关闭/重启与恢复草稿合并、持续输入最大间隔快照；另存为竞态中只覆盖/重载目标 B、强制覆盖遇外部删除重新询问；系统关闭取消挂起模态后 Promise/保存任务清理、再次保存和恢复继续；原生图片管理未保存提示等。

桌面竞态组通过 `page.addInitScript` 注入 Tauri internals 替身，浏览器自动化不替代真实桌面进程；原生 Rust 命令另有临时目录单测。图片保存/改名/回收的慢网关回滚由 `tests/images.test.ts` fake gateway 验证。截图与报告写入忽略的 `scripts/screenshots/`。原生窗口验收见 7.3。

## 7. 主题、性能与原生验收

> 7.1–7.2 主要为 v0.1.0 基线的主题视觉与微基准方法；7.3 记录 v0.1.1/v0.1.2 的真实 Windows Tauri 窗口历史验收与 v0.1.3 的验收边界。未在物理 macOS/Linux 设备或真实触屏上验收；当前最终计数见第 1、4–6 节。

### 7.1 主题视觉检查

重点查看 github-light / github-dark / paper 在 1180×800：欢迎页、正文/标题/链接/任务、代码高亮、表格头与选中态、大纲、原生菜单、shadcn 对话框（焦点环、错误态）、主题 DropdownMenu、Sonner Toast、390px 窄屏。核对：浅色默认与既有基线一致；切换即时且刷新后保留；预置深色并延迟入口 JS 时首帧前 `data-theme`、`.dark`、画布背景、`color-scheme`、`theme-color` 已是深色；未知值回落默认；Toast 约 2.4 秒自动消失且始终一条，在退场窗口内到达的新通知仍完整可见并拥有完整生命周期；无未样式化默认控件、无低对比正文、无个人路径或内部信息泄露。`docs/screenshots/` 与 `docs/public/screenshots/` 保持当前截图。

### 7.2 性能微基准方法

在相同大文档（约 3.9 万字符 / 640 顶层块）上：挂载真实编辑器，记录 `getMarkdown` 调用次数；同步循环调用 `editor.commands.insertContentAt` 多次测 WYSIWYG 派发；源码模式设置大文本后连续 `setRangeText + dispatchEvent(input)` 测派发；等待去抖结束后核对最终字数、字符数、大纲数与 Markdown。实测结果见 README 与 ARCHITECTURE 第 9 节。基准不含绘制与 Tauri IPC；桌面原生 Rust 成本另以 release 实机体验评估。

### 7.3 发布包实机检查

**历史真实 Tauri/WebView2 debug 窗口验收（v0.1.1/v0.1.2 基线，最终源码，cua 驱动）**：

- `npm run build` + `cargo build --manifest-path src-tauri/Cargo.toml --locked --offline` 启动 `src-tauri/target/debug/lullquill.exe <临时样例.md>`；原生窗口真实加载样例并显示格式、代码高亮、任务与字数。
- 原生 `Ctrl+F` 高亮 7 处，Enter 切到已完成任务中的 active 命中可读；`Ctrl+H` 全部替换 7 处为 omega，粗体 `bold omega` 与超链接 `link omega` 保留，Toast“已替换 7 处”、标题脏点与状态“未保存”。`Ctrl+S` 真实落盘并出现“已保存”，检查磁盘内容/相对资产链接正确。
- 外部 PowerShell 修改临时文件后，干净标签自动重载外部新段落；本地输入后外部再次改写，真实弹出冲突对话框。实际 Tab 从“取消”到“另存为…”再到“覆盖磁盘文件”，每次键盘焦点都有清晰实色轮廓；Enter 覆盖后 Toast“已覆盖磁盘文件”，磁盘仅保留本地内容、外部冲突段未覆盖写入。
- 源码模式 `Ctrl+H` 替换当前一处后 `Esc` + `Ctrl+Z` 恢复旧文本且因回到基线显示“已保存”，验证 WebView2 原生撤销与控制器清理输入历史。
- Ctrl+N/Ctrl+Tab/Ctrl+W 与鼠标 `+` 新建验证：脏的已打开文件上点击 `+` 创建并激活干净空标签，原脏标签仍保留。UIA 树显示 tablist 只拥有 tab、关闭按钮独立、tabpanel 有可访问名称。退出时取消/不保存确认及键盘焦点正常。
- 主题菜单：点击打开时所有静止行无边框，仅选中 ✓；Esc 回焦状态主题胶囊有蓝环，重新 Enter 打开后仅当前键盘焦点行有实心蓝轮廓。
- 真实系统剪贴板 `System.Windows.Forms.Clipboard.SetImage` 设置的 96×64 蓝色“LQ”位图：旧版一次 Ctrl+V 落盘 2 个相同 PNG、插入 2 张。修复后最终 exe 单次粘贴只保存/插入 1 张；紧接着第二次有意粘贴保留 2 张、2 个资产。Ctrl+S 后 Markdown 为 `![image](assets/image-….png)` 相对路径，无绝对路径、无临时残留。
- 恢复：新建未命名标签输入文字，等待 >1.2s，检查 `%APPDATA%\com.lullquill.desktop\recovery\<tabId>.json` 真实出现且 UTF-8 JSON 含草稿；`Stop-Process -Force` 后重启，欢迎标签先重读磁盘，弹出“发现未保存的草稿”，Enter“恢复草稿”后内容忠实还原为未保存；Ctrl+W 选择“不保存”后恢复目录为空。

本轮验收发现并修复的回归：Radix 菜单误在静止时给所有行画边框；ARIA 重构后静态 `+` 按钮漏绑定；系统剪贴板位图被 `items`/`.files` 以不同 `lastModified` 暴露两次。最终重新构建并重测通过。**未执行**：运行时拖入真实 Explorer 文件、原生另存为路径选择、Windows 安装包升级、物理 macOS/Linux 原生验收。验收截图保存在本机临时目录 `%TEMP%\lq-native-accept-20261224\evidence`，不入库。

历史 v0.1.0 Windows 便携包已实机冒烟通过：启动参数加载 UTF-8 样例（初始 5 词/27 字符）→ 键盘键入后脏标记即时出现、去抖后原生 Rust 统计变为 7 词/37 字符 → `Ctrl+S` 经异步原子写盘为 47 字节 UTF-8 无 BOM、目录无临时残留 → 源码模式键入 Markdown 标题后 Rust 源码分析更新为 10 词/43 字符。NSIS 安装包静默安装到临时目录、启动已安装程序、静默卸载并清理快捷方式/注册表通过；卸载不会删除安装目录中用户自行放入的文件。

**v0.1.3 验收结果与边界（2026-12-25）**：

- 前端：Vitest **20 个文件 400 passed / 0 failed**（原 8 套 + 12 套模块，新增 `folder.test.ts`、`about-github.test.ts`，扩展 `theme`、`accessibility`、`bundle-budget`、`bridge-contract`、`packaging-config`）。Rust：Windows **235 passed / 0 failed**（新增 `folder.rs` 20 项）；`cargo fmt --check` 与 `cargo clippy --locked --all-targets -- -D warnings` 通过。Vite 构建通过（2,663 个模块；入口 JS 889.69 kB raw / 274.61 kB gzip；`folder-menu` 懒加载 chunk 7.94 kB raw / 3.22 kB gzip）。
- 浏览器：完整 Edge headless E2E **39 个场景组、2027 passed / 0 failed、`NO_CONSOLE_ERRORS`、exit 0**。桌面能力（目录列举、外部打开等）由注入的桌面桥替身验证契约，不等同真实 Tauri 进程或系统壳层实测。
- Windows 安装器：使用真实 Tauri CLI 的 debug NSIS 构建退出码 **0**；`src-tauri/nsis/file-associations.nsh` 经 `bundle.windows.nsis.installerHooks` 编译进本地 debug 安装包，并核对了真实生成的安装器模板中的注册写入与卸载清理。**未执行**：在干净 Windows 机器上实际安装/升级/卸载 v0.1.3，在资源管理器右键“打开方式”或系统默认应用设置中实际选择 Lullquill，桌面端关于页实际拉起默认浏览器，以及在真实 Tauri 窗口人工验收同目录菜单与哑光标签。v0.1.1/v0.1.2 的原生窗口记录不覆盖上述新内容；v0.1.3 也未更新 `docs/screenshots/` 或重做人工三主题截图签收。
- 跨平台：Windows、Ubuntu 22.04、macOS arm64 与 Intel 的 CI/Release 由 GitHub 原生 runner 构建与测试，发布资产由 CI 产出；物理 macOS/Linux 上 WKWebView/WebKitGTK 的新原生流程仍待实机反馈。

macOS / Linux 包由 `.github/workflows/release.yml` 在对应 runner 原生构建；发布前仍需在物理设备补充窗口拖动、系统交通灯/原生装饰、原生文件对话框、输入法与安装体验验收。完整复验清单：

1. 干净目录解压便携 zip：官方 MSVC 包根目录直接含 `Lullquill.exe`、`使用说明.txt`、`示例文档.md`（静态链接 WebView2 加载器）；GNU 本地构建的旧式包还会含 `WebView2Loader.dll`，必须与 exe 同目录。确认无旧文案/个人路径，exe 可启动渲染欢迎页。
2. 启动参数打开 UTF-8 示例文件；切换 GitHub 深色/暖纸并重启确认偏好保留；在大纲中点击定位；源码模式往返；插入相对路径图片并确认显示；编辑后 `Ctrl+S` 写盘，关闭重开内容保留且无残留临时文件。
3. 未保存时新建/打开/退出触发保存/不保存/取消；另存为取消或写盘失败保持原文档；无扩展名自动 `.md`；只读/被占用等失败提示中文且原文件未截断。
4. NSIS 安装包静默/交互安装到测试位置，检查快捷方式、启动、卸载清理；不要影响真实用户文档或未确认的本地数据。
5. 核对两个分发文件与 `SHA256SUMS.txt`；上传后从 GitHub Release 重新下载验证摘要与产物名。

详细发布步骤见 [`RELEASE.md`](RELEASE.md)。
