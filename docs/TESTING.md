# 测试指南

本文说明 Lullquill 的测试分层、运行方法、当前覆盖与发布前验收。除特别说明外，命令以仓库根目录、PowerShell 为前提。

## 1. 测试分层

| 层次 | 工具 / 位置 | 验证内容 | 环境 | CI 阻塞 |
| --- | --- | --- | --- | --- |
| 静态检查与生产构建 | `tsc --noEmit` + `tsc -p tsconfig.tools.json`（TypeScript 7.1.2）、Vite 8.4.5 | 应用严格类型与工具脚本独立类型检查、React/Tailwind/Rust 桥类型、theme-init 编译、可打包性 | Node ≥22.18 | 是 |
| 前端单元测试 | Vitest、happy-dom，`tests/*.test.ts` | 编辑器往返与输入、工作区与恢复、查找替换、图片、主题、无障碍、包体预算和打包契约 | Node.js，版本见第 2 节 | 是（四平台） |
| Rust 单元测试 | `cargo test --locked`，`src-tauri/src/*.rs` 内联模块 | 字数/可见正文/归一化/源码大纲、编码、换行、路径（按 OS 验证对应路径语义）、错误映射、原子写、URL 白名单、启动参数、关闭状态；新增恢复快照、字节指纹与 checked write、每目标锁、平台无覆盖发布、栅格魔数/资源命名/发布/改名/回滚/回收站/目录逃逸；Windows **308 项**（当前目录文件操作 `document_actions` 42 项；只读同目录列举 `folder` 20 项；`assets` 41 项），Unix 平台数量以 `cargo test -- --list` 为准（链接/Windows 大小写/非 UTF-8 用例平台条件编译） | Rust stable；Windows / Ubuntu / macOS arm64 / macOS x64 | 是（四平台） |
| Rust 静态门禁 | `cargo fmt --check`、`cargo clippy --locked --all-targets -- -D warnings` | 格式与零警告 | 同上 | 是（四平台） |
| 文档站点构建 | VitePress 1.6.4，`docs/` | 使用指南、工程手册与截图可构建 | Node ≥22.18 | `Documentation` 工作流 |
| 浏览器端到端 E2E | `scripts/e2e-check.ts` + playwright-core + 本机 Edge headless | 真实键鼠下的编辑、输入规则、粘贴、菜单、Dialog 焦点、Toast、大纲、源码、未保存流程、主题、响应式 | Windows CI `windows-latest` | 是（Windows job） |
| 平台 Chrome / 懒加载探针 | 仓库外 Playwright 脚本，模拟 MacIntel / Linux platform 与延迟 chunk | Windows/macOS/Linux 布局、平台快捷键、原生按钮可见性、懒加载失败重试、严格 CSP | Chromium（Edge/Chrome） | 本地发布前 |
| 多平台构建与发布 | `.github/workflows/release.yml` | NSIS+便携 zip、deb+AppImage、双架构 DMG、校验和、GitHub Release | GitHub 四个原生 runner | 标签/手动触发 |
| 原生实机验收 | release exe、NSIS、便携 zip；macOS/Linux 物理机 | 原生对话框、启动参数、真实写盘、相对图片、安装/启动/卸载、DLL 依赖、系统 WebView | 桌面 | 发布前/实机跟进 |

happy-dom 无真实排版与原生 IPC；浏览器预览没有 Tauri 命令。Rust 原生路径由 cargo 测试、桥接契约与 Windows 便携包实机冒烟共同覆盖；macOS/Linux 的原生编译与单元测试在对应系统 runner 上完成，物理机上的窗口交互仍建议人工验收。

## 2. 环境准备

- Windows 10/11 x64（本机开发/实机冒烟）；CI 与发布同时覆盖 `ubuntu-22.04`、`macos-15`（arm64）与 `macos-15-intel`（x64）。
- Node.js `^22.18.0` 或 `>=24.0.0` 与 npm。工具脚本通过 Node 原生类型剥离运行。`npm run build` 依次执行应用和工具的严格类型检查，再运行 Vite。`scripts/test-globals.d.ts` 声明测试页面与原生桥的接口。
- Rust stable，CI 使用各平台的原生工具链。
- Windows 需 Microsoft Edge WebView2 Runtime；Linux 构建需 WebKitGTK 4.1、GTK3、libsoup3、librsvg、patchelf 等（见 CI apt 步骤）；macOS 使用系统 WebKit/WKWebView。
- 浏览器测试需本机 Microsoft Edge；`playwright-core` 不下载浏览器。
- 先构建 `dist/` 再运行 `cargo test`/`cargo run`：Tauri `generate_context!` 在编译期需要 `frontendDist`。

## 3. 常用命令

```powershell
npm ci                 # 按锁文件安装根前端依赖
npm run build          # 应用与工具类型检查，Vite 生成 dist/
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

Rust 测试使用临时目录并在 `Drop` 时清理。`LULLQUILL_URL` 和 `EDGE_PATH` 可覆盖测试地址和 Edge 路径。并行运行时可通过 `LULLQUILL_SCREENSHOTS` 指定独立输出目录。

## 4. 前端单元测试

### `tests/markdown.test.ts`

`normalizeMarkdown`：CRLF/CR、首尾 LF、空/空白、空行折叠、围栏内空白保留、波浪线/长反引号/含反引号 info string、`&nbsp;` 占位、表格周围清理、幂等。`looksLikeMarkdown` / `isInlineOnlyMarkdown`：强块/行内信号、普通文本不误判。`extractSourceHeadings`：ATX 标题层级/行/偏移、忽略围栏与非法格式。

### `tests/roundtrip.test.ts`

真实 TipTap `Editor`（happy-dom）经 `createEditorExtensions()` 与 `contentType:'markdown'` 验证标题、标记、嵌套/任务列表、引用、围栏空白、GFM 表格对齐、分隔线、安全链接/图片目标、等价往返、空文档。

### `tests/preserved-markdown.test.ts`

核对尖括号文字与成对标签、列数超出表头的表格、缩进围栏和列表中的引用定义。分别验证可编辑文稿保存重开后保留正文、转换可能丢失内容时保留源码。

### `tests/source-positions.test.ts`

真实 TipTap 文档与 Markdown 源文本的双向位置映射覆盖重复文本、围栏代码块空行、表格重复单元格、内嵌/链接图片、链接目标与嵌套标题重复词、有序列表中的行尾标记、紧邻加粗标记的转义标点与 HTML 实体、`[!NOTE]` 编码提示块后的后续段落、代码内实体/转义保持字面量，以及原始 YAML/注释/脚注/公式等受保护原子的边界与往返。行内图片在段落、列表、表格、标题中的双向映射，紧贴加粗/斜体/删除线/行内代码之后的完整图片区间，以及引用块续行（含嵌套、硬换行、前置行内原子）和列表续行（无序、有序、任务项、引用内列表）行首的前缀处理，并核对图片前后文字与后续单元格的偏移。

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
- `tests/bridge-contract.test.ts`：invoke 参数/返回值形状与 camelCase 命令名、recovery/list/delete、fileStamp、checked write、资源命令、`open_document_location` / `rename_markdown_file` 透传与错误归一。
- `tests/find-replace.test.ts`：字面量转义（含 `$&`/`$1`/`$$`、Unicode、emoji、重叠与全词边界）、富文本跨 marks/不跨 block、源码偏移、真实 TipTap decorations 不修改文档、替换单个/全部及撤销、查找栏选项、输入法/快捷键隔离、源码镜像/选区、切标签与恢复恢复后的状态。
- `tests/images.test.ts`：MIME/扩展与 base64、文件名清理/保留 Unicode/Windows 保留名、相对路径规范化与引用提取/重写（内联、引用式、HTML、代码忽略）、引用/未引用/缺失分类、真实 TipTap 改名、控制器粘贴/拖放/原生路径/≤20 MiB/身份守卫/fake gateway、资源管理 UI 列表/重命名/仅未引用清理/错误恢复。
- `tests/folder.test.ts`：`buildFolderView` 的活动/已打开/未保存（含 forceDirty）状态与标题优先级、`activeTabId` 精确匹配、未命名空路径不匹配、保持后端顺序与 openCount 去重、Windows 忽略大小写/双分隔符与 POSIX 精确路径语义、`folderLabel` 防御、`folderNameFromPath` 根目录/相对名/反斜杠字面量。
- `tests/file-name.test.ts` 覆盖 Markdown 文件名校验（扩展名、大小写、隐藏名、空白、末尾点、路径分隔符、C0/C1 控制字符、Windows 保留字符与设备名）、`replaceFileNameInPath` 的 Windows/POSIX/根目录/中文空格路径语义，以及 `suggestedMarkdownFileName` 的首个 H1 提取（跳过 YAML、围栏代码与 HTML 注释）、Setext H1、Markdown/实体清理、非法字符替换与 Windows 保留设备名回退。中文和表情符号的校验与截断按 Windows 的 255 个 UTF-16 单元或 macOS、Linux 的 255 个 UTF-8 字节测试。
- `tests/file-rename.test.ts` 覆盖 `WorkspaceController.renameFile` 更新标签、最近文件（保留阅读位置）与关闭记录，`openRenameDialog` 预填/选区/内联校验/busy/错误与取消，真实 `LullquillApp` 的脏/干净恢复快照、等待保存、同名占用、打开位置与剪贴板 fallback，以及重命名与慢读取、另存为、关闭窗口的并发场景。
- `tests/about-github.test.ts`：关于页 GitHub 仓库链接常量与 `package.json` homepage 一致、安全 `rel`/可访问名称/Star 文案、仅桌面经 `openExternal` 且无 `window.open`/新窗口回退、≥40px 语义令牌目标与 `focus-visible` 轮廓。
- `tests/theme.test.ts`、`tests/accessibility.test.ts`、`tests/bundle-budget.test.ts`、`tests/bridge-contract.test.ts` 的 v0.1.3 扩展：三主题 `--lq-shadow-tab` 令牌值；静止活动标签只带外阴影无 accent 内阴影、焦点为画布隔层 + 实色焦点环、视口 3px 出血与 38px 栏高；`folder-menu.tsx` 保持在懒加载模块清单；`list_folder_markdown_files` 参数/结果与拒绝错误透传。
- `tests/accessibility.test.ts` 的宽屏契约：编辑列 `max-width: clamp(860px, 48vw, 1120px)` 保留 860px 下限并在 2K 视口扩展至 1120px。

### 导出与写作交互

- `tests/card-*.test.ts` 覆盖图文内容转换、中英文换行、手动和自动分页、长图上限、封面与逐页编码。首屏依赖测试检查按需加载。
- `node scripts/e2e-check.ts card-output` 检查菜单开关、排版和源码选区、图片回退、翻页、保存取消后重试、返回文稿时的焦点与选区。浏览器解码后逐像素对比预览与第一张 PNG，并检查 JPEG 尺寸。
- `node scripts/e2e-check.ts writing-layout` 检查两种编辑模式中的中文排版预览、章节拖动和键盘移动、撤销、四套图文模板、窄屏分页定位、缩略图跳页、分页重置和导出范围隔离。
- `node scripts/e2e-check.ts desktop-update-` 通过桌面桥替身验证后台提醒、编辑焦点、发布页地址、跳过版本、手动重试、取消下载、验签失败、稍后重启、取消保存和安装失败后的编辑恢复。`tests/updates.test.ts` 用模拟时钟检查跨日调度、重启、偏好和并发。原生验收时在“帮助 → 检查更新…”中对照 GitHub 最新正式版。用隔离的较低版本验证检查、下载、验签、重启和版本号，替换一个字节后应拒绝安装。
- `card_export.rs` 测试格式校验、保留文件名、重复导出和失败清理。桌面验收时在同一目录连续导出两批，确认生成不同文件夹、页码顺序正确，再取消单页保存并核对源文稿。

- `tests/export-render.test.ts` 覆盖双模式内容提取、选区、代码高亮、表格、任务列表、图片及链接过滤、HTML 转义和剪贴板双格式。
- `tests/pdf-dialog.test.ts` 覆盖纸张、方向、边距、主题、内容开关、平台提示、预览翻页、旧预览失效、失败重试和取消清理。
- `tests/focus-mode.test.ts` 覆盖专注布局切换、退出按钮、选区、滚动及标签切换。
- `tests/outline-resize.test.ts`（12 项）：大纲宽度纯函数——停靠模式 `min(560px, workspace - 360px)` 上限、180px 下限与 920/919px 交界，取整（`.4`/`.49`/`.5`），NaN、±Infinity、非数字及非法工作区宽度兜底；浮层模式 `min(560px, viewport)` 上限（600px → 560px 而非停靠 240px）、视口低于 180px 时的下限兜底及取整夹紧。拖拽会话状态、rAF 布局刷新、ARIA 同步和存储隔离由下方 `outline-resize.ts` E2E 覆盖。
- `tests/folder.test.ts` 和 `tests/images.test.ts` 还覆盖文件名筛选、路径去重、混合拖放和交互阻断。

### 编辑器与工作区回归

- `tests/editor-clean-baseline.test.ts`（8 项）：真实 TipTap 与 TrailingNode 下，末尾为非段落块的文档加载时先稳定尾随空段落且不产生更新事务，聚焦与仅选区事务保持干净；以段落结尾的文档不受影响。独立图片现在以段落收尾，加载时不再追加尾随空段落，聚焦与选区事务同样保持干净。真实键入立即变脏，撤销回到加载基线且不会撤销规范化，真实 Enter 仍保持脏；保存后以已编辑内容重建基线，后续编辑再变脏并可撤销回已保存状态。解析基线与源码模式重挂载都和实际编辑器对齐，尾随段落稳定处理幂等且不掩盖对前文块的真实修改。
- `tests/task-marker.test.ts`（8 项）：经共享辅助通过 TipTap 真实 `handleTextInput` 与 Enter keymap 驱动，普通列表退出后输入 `- [ ] ` 只转换新项、旧项仍为无复选框的普通列表，Enter 继续任务列表；已有普通列表中间项转换只改当前项并保留两侧同级与嵌套子项；有序列表拆分两侧保留原编号与自定义起始编号；任务项内嵌普通列表只改当前项、普通列表内嵌任务只切换该任务而不重写外层列表。既有从空段用 `- [ ] `、`[x] `、`1. [x] ` 创建任务，以及在已完成任务项内输入 `[ ] ` 只切换当前项的行为保持。
- `tests/task-marker-roundtrip.test.ts`（16 项）：真实 TipTap 中把转换后的实时文档序列化，在全新编辑器重新解析并比对完整节点树、类型、属性、文本与 marks，确认再次序列化字节稳定，且实时保存基线与解析 Markdown 基线两套 `RevisionTracker` 都认为往返干净。覆盖：嵌套十进制有序列表（含 `start=3`、首项/中间项/末项转换）与 bullet/task/自定义起点及更深父级下的拆分往返；字母列表尾部转换后保持字母类型并续到下一个字母编号，不会把属性误写成罗马数字 100，歧义单后缀（`c./d.`、`C./D.`、`L./M.`）与双字母字母表仍正确，同时既有数字/字母/真正的罗马列表保持稳定；把普通项转为任务后与前后相邻任务列表规范合并为可往返形态，保留所有勾选组合、顺序与光标；转换后的光标停留在真正匹配标记的段落（非首段、项内引用段落、嵌套普通项、首段为空时的第二段，以及同时与相邻任务列表合并的情况）；一次转换吸收前后及两侧任意多个连续相邻任务列表（含可达的段落 + 两个后续任务列表流程，以及嵌套在任务项/普通列表项内的情况），保持顺序、完成状态与光标位置。
- `tests/ordered-list-markdown-regression.test.ts` 对照 TipTap 默认解析，验证独立罗马数字续写、任务拆分前后的字母与罗马序号、嵌套列表、空行、围栏和手写缩进。
- `tests/markdown-parser-performance.test.ts` 通过完整的 Markdown 解析入口检查段落、标题和表格是否反复切分剩余全文，并核对嵌套任务项与含管道符的表格。
- `tests/close-active.test.ts`（8 项）：`pickActiveTabAfterClose`（3 项）——原活动标签仍存在时返回它；原活动标签已消失时回退到剩余标签中的第一个；空工作区返回 `null` 而不抛错。`normalizeSourceViewRange`（3 项）——合法光标、选区方向与滚动保持不变；文本规范化或放弃后被截短时把选区两端夹取到有效范围；对反向、负数、小数、非有限偏移做安全归一化并把无效滚动归零。`clampSourceScrollTop`（2 项）——按真实排版最大滚动值夹取；布局不可用或无效时不把真实偏移清成 0，同时将负数与非有限值归零。完整的退出询问、持久化、重启及源码视图/原始草稿恢复由下方 E2E 覆盖。
- `tests/menubar.test.ts`（6 项）：菜单栏指针与键盘交互——从“文件”悬停切到“编辑”后点击“编辑”保持打开且焦点在菜单内；点击自己按钮打开的菜单可在第二次点击收起；来回悬停会提升当前菜单并在键盘聚焦时跳过禁用项；仅悬停仍会切换菜单且 Esc 可关闭；键盘激活与方向键切换正常；悬停切换后的菜单在外部 pointerdown、窗口失焦与 resize 时关闭。
- `tests/tab-wheel.test.ts`（17 项）：`normalizeTabWheelDelta` 对像素增量原样返回，行/页增量按合理行高或可见视口宽度换算，零值、非有限值、不支持或溢出输入返回正零；`installTabWheelScroll` 以非 passive 监听器接管标签上的纵向滚轮并转换为 `scrollLeft`，支持非零起点与像素/行/页模式，在两端夹取且不写入 `NaN`/无穷大，非溢出时不拦截；横向主导或斜向意图留给浏览器，纵向主导且带少量 `deltaX` 抖动的触控板滚动仍映射；不劫持 Shift+滚轮与 Ctrl/Meta/Alt 组合键，不处理已被其他处理器 `preventDefault` 的事件；销毁时精确移除监听、可幂等重复销毁并重新安装，多个并发安装不重复滚动。
- `tests/recovery-preview.test.ts`（25 项）：针对纯模块 `src/lib/recovery-preview.ts` 的 `formatRecoveryPreview`。Markdown 内嵌图片：短 PNG `data:image` 保持 alt 并变为 `![alt](内嵌图片)`；SVG、JPEG 及带参数/任意大小写的 `data:image`、尖括号目标、可选 Markdown 标题均正确折叠；空 alt 使用回退标签 `图片`；巨大 base64 不进入预览且保留上下文，先清洗再截断以免后续正文被 base64 挤出；同一草稿多个内嵌图片各自处理。原始 HTML：`<img>` 的 `data:image` 改写为可读占位，覆盖单引号、乱序/无引号/自闭合/大写属性，引号内 `>` 不提前截断；普通远程 HTML 图片保持原样；Markdown 图片语法之外的残留 data-image URI 走兜底占位。普通草稿：保留普通正文与 Markdown 格式，连续空格/Tab/换行折叠为单空格并去首尾，空/仅空白/null/undefined 返回空字符串，不修改也不存储原草稿；恰为 160 字符不加省略号，超长才追加 `…`，中文按单字符计数，按 Unicode 码点截断不拆 emoji 代理对，切点暴露的尾随空白被去除，长普通草稿截为 160 字符加省略号。硬化回归（4 项）：解码 HTML 十进制/十六进制数字字符引用与常用命名实体后再判断 `<img>` 的 `src` 是否内嵌 `data:image`（覆盖 `&#100;`、`&#x64;`、`&colon;` 等），远程图片与非图片普通文本即使含 `&` 实体也保持不变；对恶意未闭合 Markdown/HTML 片段做线性时间格式化，不抛错、不泄漏也不陷入平方级重扫；连续大量完整内嵌图片同样线性处理。实现改为线性扫描后，25 项测试合计耗时约 406 ms，其中 3 组恶意输入性能断言上限为 1500 ms、实测合计约 24 ms（旧实现最大恶意样例曾为秒级）；这些数字仅为本次回归观察，不构成性能承诺。
- `tests/welcome-tab.test.ts`（8 项）：针对纯模块 `src/lib/welcome-tab.ts` 的 `isPristineWelcomeTab`。接受仍与基线一致的填充欢迎占位、也接受等待启动文件检查的空白桌面占位；首次真实编辑即使草稿快照尚未刷新也立即拒绝，实时草稿与记录草稿不同、输入后再撤销导致占位不再 ephemeral、脏或强制脏、基线/草稿不一致均拒绝；普通非欢迎的空白未命名标签、被重命名或绑定文件的标签一律拒绝，确保只有真正未改动的首次欢迎占位可被原地复用。
- `tests/helpers/tiptap-input.ts`（辅助，不是测试文件，不计入文件数）：提供 `typeText`（逐字符经 TipTap `handleTextInput` 让输入规则按优先级真实执行）、`pressEnter`（走真实 Enter keymap）与 `placeCaretInParagraph`（按段落文本定位光标），供 `task-marker`、`task-marker-roundtrip`、`ordered-list-markdown-regression` 等回归测试驱动真实输入规则与光标位置。

这些测试在 happy-dom 或真实 TipTap（仍在 DOM 仿真）中运行；不启动真实 Tauri 窗口或原生文件对话框。

## 5. Rust 单元测试

`printing.rs` 测试覆盖非法纸张、目标文件冲突、预览替换与一次性保存，以及不完整 PDF 的写入保护。`assets.rs` 验证相对图片、目录越界、链接和格式伪装。下表是 Windows v0.1.3 的历史测试分布。平台条件编译会影响用例数量，当前列表可用下方命令查看。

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
| `document_actions.rs` | 42（Windows） | 打开文件位置：可注入 opener 的父目录解析与中文错误、缺失文档仍可打开父目录、空/NUL/目录/根路径拒绝、opener 失败映射；Markdown 重命名：正常改名与返回契约、同目录与相对路径折叠、允许的扩展名/大小写/隐藏名、255 长度边界、Windows 保留设备名与非法字符、目标冲突不覆盖、精确同名 no-op、普通无覆盖改名、大小写不敏感卷上的受保护 `.preserved` 两步改名与回滚、符号链接/目录/缺失源拒绝（无建链权限 Windows 跳过真实建链断言） |
| `path_lock.rs` | 3 | 同键串行、不同键互不阻塞、引用计数回收 |
| `noreplace.rs` | 4 | 目标缺失原子改名、目标存在拒绝且保留双方、不可覆盖已赢名字、缺失源无副作用 |

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --locked -- --list
cargo test --manifest-path src-tauri/Cargo.toml --locked engine::tests::
cargo test --manifest-path src-tauri/Cargo.toml --locked fs_ops::tests::
```

格式与 lint 均为阻塞门禁；提交前运行 `cargo fmt --manifest-path src-tauri/Cargo.toml`，不要混入无关重排。GNU 工具链链接测试/可执行文件可能出现 `.rsrc merge failure: multiple non-default manifests` 链接警告，属已知资源清单合并提示，退出码为 0。

## 6. 浏览器 E2E

运行 `node scripts/e2e-check.ts` 启动本机 Edge。入口按顺序加载 `scripts/e2e/` 下的场景，保留共享浏览器会话。传入场景名子串可单独复现问题。

```powershell
node scripts/e2e-check.ts session-race-
node scripts/e2e-check.ts desktop-close
node scripts/e2e-check.ts folder-menu
node scripts/e2e-check.ts mode-switch
node scripts/e2e-check.ts responsive-column
node scripts/e2e-check.ts desktop-save-heading-filename
node scripts/e2e-check.ts focus-mode
node scripts/e2e-check.ts document-drop
node scripts/e2e-check.ts document-output
```

| 入口或场景 | 检查重点 |
| --- | --- |
| `browser.ts`、`harness.ts` | 浏览器配置、页面辅助函数、平台快捷键、场景过滤、断言和报告 |
| `native-desktop.ts` | 模拟 Tauri 命令、文件系统、时间戳、恢复队列和窗口事件。通过挂起指定命令控制异步返回顺序 |
| `session-races.ts` | 启动与延后恢复、路径占用、正文与指纹一致性、重载期间编辑、覆盖与重建时的二次变更、连续保存与另存为、退出期间输入、源码草稿和选区、同目录慢读时的查找框焦点 |
| `desktop-startup.ts`、`desktop-save.ts`、`desktop-tabs.ts` | 启动合并、空会话、多文件启动、二次启动转交路径、草稿复用、弹窗与取消关闭期间的打开请求、另存为冲突、覆盖与重建、取消模态、标签切换和溢出。新文档保存默认取首个 H1 文件名、无可用 H1 回退“未命名.md”、已有文档另存保留当前文件名 |
| `desktop-close*.ts` | 后台脏标签、保存失败、取消与原生拒绝关闭，核对磁盘、快照、活动标签、源码选区和滚动位置 |
| `preserved-markdown.ts` | 在排版视图编辑尖括号文字、切换源码、保存重开，核对相邻表格、代码块和文末内容，验证脚注跳转及草稿恢复 |
| `desktop-editor.ts`、`welcome-recovery.ts`、`tab-mouse.ts` | 尾随段落基线、任务转换、冷启动与欢迎占位、内嵌图片预览、中键和滚轮 |
| `folder-*.ts`、`workspace.ts` | 当前目录文案/计数/单文件提示、文件名搜索、组合输入、键盘与子菜单焦点、过期读取、打开文件位置、复制文件路径、重命名对话框与重名错误、右键/`F2`、最近文件、自动恢复和连续输入的最大保存间隔 |
| `layout.ts`、`mode-switch.ts` | 1180/1920/2560 编辑列宽度与大纲居中、无横向溢出；排版与源码切换保留光标、选区和当前可见段落，包括开头含 `[!NOTE]` 实体转义提示块的文档 |
| `focus-mode.ts` | 两种模式下的切换、选区和滚动、大纲偏好、查找栏的 Esc 优先级与窄屏退出 |
| `outline-resize.ts` | 独立 `BrowserContext`（`finally` 关闭、`captureErrors` 计入报告）：停靠大纲默认 268px、拖拽/极限/双击复位/键盘与 ARIA、本地存储与 sessionStorage 完整快照不变、同一会话关闭重开保留与重载复位、停靠与浮层各自边界及窗口往返偏好、默认宽度在 240px 浮层的临时夹紧、长大纲滚动条与滚轮不被 8px 命中条遮挡（701/700 的 gutter 断点配对；粗指针用 CDP 触摸仿真进入 `pointer: coarse`，断言 24px 命中与 26px gutter（留 1px 间隙且 nav 右缘不越过命中条左缘）、视觉线仍 2px、浮层不变、关闭按钮右缘内侧 8px 命中按钮并可点击关闭、关闭按钮区右内边距 28px）、1920px 拖拽单次移动后的下一帧与松手时表格操作按钮即贴住表格左缘（`refreshLayout(true)` 取消挂起的表格 rAF 并立即更新，不额外等待后续帧）、拖拽不跨越窗口 resize（窗口变化会先按当前状态结束拖拽并释放指针捕获，再按保留的偏好或 CSS 默认宽度重新夹紧；(i)–(vii) 固定夹紧后回宽恢复偏好、窗口变化时已夹紧的拖拽停在当前夹紧宽度、未移动按下保持默认或恢复偏好、无可见变化的 1px 移动不改偏好、拖拽中键盘被忽略）、键盘在夹紧上限的空操作不改偏好、隐藏或跨入浮层时立即结束拖拽、专注模式往返与 `ResizeObserver` 重同步、`pointercancel`/`lostpointercapture`/`blur` 取消及迟到 `pointerup`、真实 Tab 顺序 |
| `document-drop.ts` | 模拟原生多文件和混合拖放，检查标签复用、未保存草稿与慢读期间的输入 |
| `document-output.ts`、`long-document-output.ts` | 双模式选区复制、HTML 内嵌图片、PDF 预览与实际页数、翻页、缩放、设置更新、取消清理、模拟 WebView2 在 `window.print()` 返回前触发 `afterprint`、校验 Edge A4 纵向和 A5 横向的图片、跨页表头及文末标记、草稿保护 |
| `find-*.ts`、`image-manager.ts` | 富文本和源码查找替换、撤销、换行定位、命中对比度、图片管理 |
| 布局、菜单、快捷键、输入规则、主题与无障碍模块 | 编辑、粘贴、菜单和对话框、窄屏重排、颜色对比、键盘焦点、滚动及大纲动画 |

默认报告为 `scripts/screenshots/e2e-report.json`。浏览器测试使用真实页面和键鼠事件，桌面命令通过测试桥返回。原生窗口、安装器及输入法另按第 7 节验收。

## 7. 主题、性能与原生验收

### 7.1 主题视觉检查

重点查看 github-light / github-dark / paper 在 1180×800：欢迎页、正文/标题/链接/任务、代码高亮、表格头与选中态、大纲、原生菜单、shadcn 对话框（焦点环、错误态）、主题 DropdownMenu、Sonner Toast、390px 窄屏。核对：浅色默认与既有基线一致；切换即时且刷新后保留；预置深色并延迟入口 JS 时首帧前 `data-theme`、`.dark`、画布背景、`color-scheme`、`theme-color` 已是深色；未知值回落默认；Toast 约 2.4 秒自动消失且始终一条，在退场窗口内到达的新通知仍完整可见并拥有完整生命周期；无未样式化默认控件、无低对比正文、无个人路径或内部信息泄露。`docs/screenshots/` 与 `docs/public/screenshots/` 保持当前截图。

### 7.2 性能微基准方法

在相同大文档（约 3.9 万字符 / 640 顶层块）上：挂载真实编辑器，记录 `getMarkdown` 调用次数；同步循环调用 `editor.commands.insertContentAt` 多次测 WYSIWYG 派发；源码模式设置大文本后连续 `setRangeText + dispatchEvent(input)` 测派发；等待去抖结束后核对最终字数、字符数、大纲数与 Markdown。实测结果见 README 与 ARCHITECTURE 第 9 节。基准不含绘制与 Tauri IPC；桌面原生 Rust 成本另以 release 实机体验评估。

长文档解析可使用 1,000、2,000、4,000、8,000 个以空行分隔的普通段落，在同一浏览器内交替调用两个版本的 `editor.markdown.parse`。每组至少三次，比较中位耗时，同时核对返回的顶层段落数。

### 7.3 发布包实机检查

#### Windows 历史验收

下列结果仅对应当时的本地构建。对新提交的验证请记录实际运行的命令、平台和产物。

- v0.1.0 便携版检查过启动参数、UTF-8 编辑、原子保存与外部修改。v0.1.1 和 v0.1.2 在真实 WebView2 窗口检查过查找替换、源码撤销、冲突提示、标签操作、主题菜单、系统剪贴板图片和崩溃恢复。
- v0.1.3 编译了调试版 NSIS 并核对生成的文件关联脚本。该轮前端 400 项、浏览器 2,027 项、Windows Rust 235 项通过。
- 2026-12-25 的 v0.1.4 候选版在 Windows 上完成构建，Vitest 505 项和 Edge 53 组共 2,548 项通过，浏览器控制台无错误。
- 2026-12-26 的 v0.1.4 本地未签名安装包完成静默安装旧版、运行中从 0.1.3 升级、同版本重装和卸载。检查过快捷方式、Markdown 打开方式、默认应用保留、首次启动、Microsoft Pinyin 输入和用户数据恢复。
- 当时的 release 安装包 SHA-256 为 `87B582AFE5EEE65E032F6FA2B0CBE1D0883C95E89EA1408DE582747868B363F7`。正式下载文件以对应版本的 `SHA256SUMS.txt` 为准。
- 2026-12-29 的 v0.1.8 候选提交 `553bc21` 在 Windows 上通过 `npm run tauri -- build --no-bundle` 构建，使用 WebView2 `159.0.4402.78` 和 Microsoft Print to PDF 复验。含中文、图片、代码块及 20 行表格的文稿从 `Ctrl+P` 预览和系统对话框打印均为 4 页，逐页渲染一致。跨页表头、表格末行和文末标记完整，页面未混入应用控件。两条路径取消后均能再次打印，随后导出 PDF 也为 4 页，原文 SHA-256 一致。本次覆盖虚拟打印机，物理打印机和其他 WebView2 版本待验。
- 尚待实机复核的场景包括交互安装向导、Restart Manager 关闭确认、缺失或损坏的卸载程序、其他输入法和物理 macOS / Linux 设备。

#### 导出与写作功能实机复核

1. 冷启动后预览含中文、图片、代码和跨页表格的文档，翻页、缩放，连续切换纸张方向与边距。确认预览更新后再保存，核对 PDF 阅读器中的页数、四边留白、正文选择与复制、表格首尾和页码。Mac 同时检查系统页眉开关。
2. 验证取消选择文件、打印面板取消、覆盖确认和只读目标。核对原文、已有导出文件及未保存状态。Windows 和 Linux 需分别检查 WebView2、WebKitGTK 实际生成的 PDF。
3. 断网打开导出的 HTML，确认相对路径图片可见，远程图片显示替代文字。向富文本和纯文本应用分别粘贴选区与全文。
4. 从文件管理器拖入多篇文档和图片。用系统中文输入法搜索文件名，确认选词时不会打开文件。切换专注布局并检查窗口控件与退出焦点。
5. 在 Windows 上执行 `npm run tauri -- build --no-bundle`，用新构建的 exe 打开含中文、图片、代码块和跨页表格的长文。先用“文件 → 打印…”进入预览，再独立用 `Ctrl+P` 打开预览。两个入口都要核对页数。分别从 WebView2 预览和“使用系统对话框打印…”选择 Microsoft Print to PDF。核对图片、代码块结尾、重复表头、表格末行和文末标记，确认页面没有应用控件、日期、窗口标题或 `tauri.localhost`。依次取消两种对话框并立即重试打印和 PDF 导出。
6. 展开大纲后拖拽右侧分隔条调整宽度并双击恢复默认；同一会话内关闭再展开大纲保留拖拽宽度，关闭并重新打开应用后恢复默认宽度。长大纲下用鼠标拖动滚动条滑块与滚轮滚动大纲，确认均不受分隔条影响。

#### 候选版本检查

macOS / Linux 包由 `.github/workflows/release.yml` 在对应 runner 原生构建；发布前仍需在物理设备补充窗口拖动、系统交通灯/原生装饰、原生文件对话框、输入法与安装体验验收。完整复验清单：

1. 干净目录解压便携 zip：官方 MSVC 包根目录直接含 `Lullquill.exe`、`使用说明.txt`、`示例文档.md`（静态链接 WebView2 加载器）；GNU 本地构建的旧式包还会含 `WebView2Loader.dll`，必须与 exe 同目录。确认无旧文案/个人路径，exe 可启动渲染欢迎页。
2. 启动参数打开 UTF-8 示例文件；切换 GitHub 深色/暖纸并重启确认偏好保留；在大纲中点击定位；源码模式往返；插入相对路径图片并确认显示；编辑后 `Ctrl+S` 写盘，关闭重开内容保留且无残留临时文件。
   - 用两个文件路径启动，编辑第一篇后最小化窗口。从另一目录再次启动并传入相对路径，核对原窗口恢复且新文件出现在新标签。用系统“打开方式”重新打开第一篇，核对原标签和未保存修改。无参数再次启动只唤起窗口。
3. 未保存时新建/打开/退出触发保存/不保存/取消；另存为取消或写盘失败保持原文档；无扩展名自动 `.md`；只读/被占用等失败提示中文且原文件未截断。
4. NSIS 安装包静默/交互安装到测试位置，检查快捷方式、启动、卸载清理；不要影响真实用户文档或未确认的本地数据。
5. 下载各平台发布附件和 `SHA256SUMS.txt`，逐项核对文件名与摘要。

详细发布步骤见 [`RELEASE.md`](RELEASE.md)。
