# 测试指南

本文说明 Lullquill 的测试分层、运行方法、当前覆盖与发布前验收。除特别说明外，命令以仓库根目录、PowerShell 为前提。

## 1. 测试分层

| 层次 | 工具 / 位置 | 验证内容 | 环境 | CI 阻塞 |
| --- | --- | --- | --- | --- |
| 静态检查与生产构建 | `tsc --noEmit`（TypeScript 7.1.2）、Vite 8.4.5 | 严格类型、未使用变量/参数、React/Tailwind/Rust 桥类型、可打包性 | Node ≥22.12 | 是 |
| 前端单元测试 | Vitest 5.1.2 + happy-dom 21.0.4，`tests/*.test.ts` | Markdown 规范化/粘贴/源码标题、TipTap 往返、字数、URL、修订号指纹、主题契约、平台检测/快捷键、打包配置；共 8 文件 105 项 | Node ≥22.12 | 是（四平台） |
| Rust 单元测试 | `cargo test --locked`，`src-tauri/src/*.rs` 内联模块 | 字数/可见正文/归一化/源码大纲、编码、换行、路径（按 OS 验证对应路径语义）、错误映射、原子写、URL 白名单、启动参数、关闭状态；Windows 129 项，Unix 平台 127 项（2 项 Windows 专属） | Rust stable；Windows / Ubuntu / macOS arm64 / macOS x64 | 是（四平台） |
| Rust 静态门禁 | `cargo fmt --check`、`cargo clippy --locked --all-targets -- -D warnings` | 格式与零警告 | 同上 | 是（四平台） |
| 文档站点构建 | VitePress 1.6.4，`docs/` | 使用指南、工程手册与截图可构建 | Node ≥22.12 | `Documentation` 工作流 |
| 浏览器端到端 E2E | `scripts/e2e-check.mjs` + playwright-core + 本机 Edge headless | 真实键鼠下的编辑、输入规则、粘贴、菜单、Dialog 焦点、Toast、大纲、源码、未保存流程、主题、响应式 | Windows CI `windows-latest` | 是（Windows job） |
| 平台 Chrome / 懒加载探针 | 仓库外 Playwright 脚本，模拟 MacIntel / Linux platform 与延迟 chunk | Windows/macOS/Linux 布局、平台快捷键、原生按钮可见性、懒加载失败重试、严格 CSP | Chromium（Edge/Chrome） | 本地发布前 |
| 多平台构建与发布 | `.github/workflows/release.yml` | NSIS+便携 zip、deb+AppImage、双架构 DMG、校验和、GitHub Release | GitHub 四个原生 runner | 标签/手动触发 |
| 原生实机验收 | release exe、NSIS、便携 zip；macOS/Linux 物理机 | 原生对话框、启动参数、真实写盘、相对图片、安装/启动/卸载、DLL 依赖、系统 WebView | 桌面 | 发布前/实机跟进 |

happy-dom 无真实排版与原生 IPC；浏览器预览没有 Tauri 命令。Rust 原生路径由 cargo 测试、桥接契约与 Windows 便携包实机冒烟共同覆盖；macOS/Linux 的原生编译与单元测试在对应系统 runner 上完成，物理机上的窗口交互仍建议人工验收。

## 2. 环境准备

- Windows 10/11 x64（本机开发/实机冒烟）；CI 与发布同时覆盖 `ubuntu-22.04`、`macos-15`（arm64）与 `macos-15-intel`（x64）。
- Node.js `^22.12.0` 或 `>=24.0.0` 与 npm（本机验证 Node 24，CI Node 22）。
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
node scripts/e2e-check.mjs   # 终端 2：全量 E2E

npm ci --prefix docs && npm run build --prefix docs   # 文档站点
npm run preview --prefix docs -- --port 4174          # 本地检查构建结果
npm run tauri build -- --bundles nsis                 # Windows release + NSIS
```

Rust 测试使用系统临时目录唯一子目录并在 Drop 时清理，不依赖固定盘符或网络。`node scripts/e2e-check.mjs` 可用 `LULLQUILL_URL`、`EDGE_PATH` 覆盖默认值。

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

主题元数据与 ID 唯一、每套 `[data-theme]` 块完整定义 112 项语义令牌且集合一致、所有 `var()` 引用可解析、深浅主题关键前景/背景 WCAG 对比度、损坏/未知存储回落默认、存储抛异常不崩溃、DOM 应用 `data-theme`/`.dark`/`color-scheme`/`theme-color`、订阅与持久化往返。

### `tests/platform.test.ts`

平台识别（MacIntel/MacArm64/Apple UA、Linux/X11、Win32/未知回退）；Windows/Linux 快捷键原样；macOS `⌘/⇧/⌥`、`⇧⌘Z` 重做、单字符紧贴与多字符加号格式；非组合键标签不变。

### `tests/packaging-config.test.ts`

Windows 基础配置仍为无边框 NSIS；macOS 原生装饰 + Overlay + 隐藏标题 + 交通灯位置 + ad-hoc app/dmg；Linux 原生装饰 + deb/appimage 且不带 macOS 专属字段。

## 5. Rust 单元测试

当前 **129 passed**：

| 模块 | 数量 | 覆盖点 |
| --- | --- | --- |
| `engine.rs` | 48 | 字数口径（CJK/假名/谚文/Latin/Unicode 数字/组合记号/JS 空白/`〇` 分支）；围栏感知规范化语料与幂等；ATX 标题、关闭 `#`、CRLF 偏移、中文/emoji 前后 UTF-16 位置；可见正文统计（强调、链接/图片、行内/代码块、列表/任务、表格、引用、分隔线、HTML、空文档）；`analyze_source` 字段契约；奇异输入不 panic |
| `fs_ops.rs` | 57 | UTF-8/BOM/UTF-16 LE/BE 解码、非法编码/UTF-32/代理项/NUL 拒绝；CRLF/CR 归一；词法路径/扩展名；读取真实文件；原子新建/覆盖/截断/空内容/更大内容、权限保留、只读 Windows 目标、目录目标、缺失父目录错误不泄露临时名、临时文件独占唯一且失败后无残留（含 Windows rename 失败模拟）；符号链接保存保留链接并更新真实目标、悬空链接拒绝且不改动链接（无建链权限的 Windows 环境自动跳过该用例）；Windows 原始错误码只在 `cfg(windows)` 生效 |
| `url_policy.rs` | 10 | http/https/mailto 允许；大小写、端口、查询、锚点、Unicode、IPv4 环回；危险/不支持协议、控制字符、仿冒、本地路径、畸形 URL 拒绝 |
| `startup.rs` | 11 | 无/仅选项返回 None、跳过 flag/特殊选项、多文件取第一个、空参数忽略、Unicode/空格/相对路径保留 |
| `close_state.rs` | 3 | 初始拦截、强制后放行、幂等 |

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --locked -- --list
cargo test --manifest-path src-tauri/Cargo.toml --locked engine::tests::
cargo test --manifest-path src-tauri/Cargo.toml --locked fs_ops::tests::
```

格式与 lint 均为阻塞门禁；提交前运行 `cargo fmt --manifest-path src-tauri/Cargo.toml`，不要混入无关重排。GNU 工具链链接测试/可执行文件可能出现 `.rsrc merge failure: multiple non-default manifests` 链接警告，属已知资源清单合并提示，退出码为 0。

## 6. 浏览器 E2E

`scripts/e2e-check.mjs` 驱动本机 Edge 真实键鼠，当前 **16 个场景组、304 项通过、0 失败、无控制台错误**：

`initial-layout`、`outline`、`source-mode`、`menus-and-dialogs`、`dirty-and-confirm`、`input-rules`、`paste-markdown`、`task-marker-in-existing-task`、`task-checkbox`、`links-and-images`、`formatting-and-table-toolbar`、`nested-list-styles`、`shortcuts-commands-and-source-outline`、`shortcuts-misc`、`responsive-screens`、`themes-and-narrow`。

覆盖重点：默认浅色占位色/键盘背景保持、无横向溢出、大纲跟随光标与滚动及偏好持久化、源码统计口径一致/Tab/退出重建、菜单鼠标悬停与方向键/Enter/Esc/点击外关闭、shadcn Dialog 初始焦点/Tab 陷阱/Esc/遮罩取消/保存失败保持、链接与图片校验错误/清除/提交/编辑/移除、Toast 单条与自动消失、任务输入规则与复选框往返干净、表格工具条与嵌套列表、快捷键、640×600 下模态适应、三套主题的选择/即时令牌切换/持久化/非法值回落，以及 390px 窄屏保留主题图标触发并可成功切换。E2E 可只跑某组：`node scripts/e2e-check.mjs source-mode`。

截图与报告写入被忽略的 `scripts/screenshots/`。E2E 由本机 Edge headless 驱动，不启动真实 Tauri 窗口；浏览器预览自动使用 TS 统计/规范化回退。

## 7. 主题、性能与原生验收

### 7.1 主题视觉检查

重点查看 github-light / github-dark / paper 在 1180×800：欢迎页、正文/标题/链接/任务、代码高亮、表格头与选中态、大纲、原生菜单、shadcn 对话框（焦点环、错误态）、主题 DropdownMenu、Sonner Toast、390px 窄屏。核对：浅色默认与既有基线一致；切换即时且刷新后保留；预置深色并延迟入口 JS 时首帧前 `data-theme`、`.dark`、画布背景、`color-scheme`、`theme-color` 已是深色；未知值回落默认；Toast 约 2.4 秒自动消失且始终一条，在退场窗口内到达的新通知仍完整可见并拥有完整生命周期；无未样式化默认控件、无低对比正文、无个人路径或内部信息泄露。`docs/screenshots/` 与 `docs/public/screenshots/` 保持当前截图。

### 7.2 性能微基准方法

在相同大文档（约 3.9 万字符 / 640 顶层块）上：挂载真实编辑器，记录 `getMarkdown` 调用次数；同步循环调用 `editor.commands.insertContentAt` 多次测 WYSIWYG 派发；源码模式设置大文本后连续 `setRangeText + dispatchEvent(input)` 测派发；等待去抖结束后核对最终字数、字符数、大纲数与 Markdown。实测结果见 README 与 ARCHITECTURE 第 9 节。基准不含绘制与 Tauri IPC；桌面原生 Rust 成本另以 release 实机体验评估。

### 7.3 发布包实机检查

本次 v0.1.0 Windows 便携包已实机冒烟通过：启动参数加载 UTF-8 样例（初始 5 词/27 字符）→ 键盘键入后脏标记即时出现、去抖后原生 Rust 统计变为 7 词/37 字符 → `Ctrl+S` 经异步原子写盘为 47 字节 UTF-8 无 BOM、目录无临时残留 → 源码模式键入 Markdown 标题后 Rust 源码分析更新为 10 词/43 字符。NSIS 安装包静默安装到临时目录、启动已安装程序、静默卸载并清理快捷方式/注册表通过；卸载不会删除安装目录中用户自行放入的文件。

macOS / Linux 包由 `.github/workflows/release.yml` 在对应 runner 原生构建；发布前仍需在物理设备补充窗口拖动、系统交通灯/原生装饰、原生文件对话框、输入法与安装体验验收。完整复验清单：

1. 干净目录解压便携 zip：官方 MSVC 包根目录直接含 `Lullquill.exe`、`使用说明.txt`、`示例文档.md`（静态链接 WebView2 加载器）；GNU 本地构建的旧式包还会含 `WebView2Loader.dll`，必须与 exe 同目录。确认无旧文案/个人路径，exe 可启动渲染欢迎页。
2. 启动参数打开 UTF-8 示例文件；切换 GitHub 深色/暖纸并重启确认偏好保留；在大纲中点击定位；源码模式往返；插入相对路径图片并确认显示；编辑后 `Ctrl+S` 写盘，关闭重开内容保留且无残留临时文件。
3. 未保存时新建/打开/退出触发保存/不保存/取消；另存为取消或写盘失败保持原文档；无扩展名自动 `.md`；只读/被占用等失败提示中文且原文件未截断。
4. NSIS 安装包静默/交互安装到测试位置，检查快捷方式、启动、卸载清理；不要影响真实用户文档或未确认的本地数据。
5. 核对两个分发文件与 `SHA256SUMS.txt`；上传后从 GitHub Release 重新下载验证摘要与产物名。

详细发布步骤见 [`RELEASE.md`](RELEASE.md)。
