# 测试指南

本文说明 Lullquill 的测试分层、运行方法、当前覆盖与发布前验收。除特别说明外，命令以仓库根目录、PowerShell 为前提。

## 1. 测试分层

| 层次 | 工具 / 位置 | 验证内容 | 环境 | CI 阻塞 |
| --- | --- | --- | --- | --- |
| 静态检查与生产构建 | `tsc --noEmit` + `tsc -p tsconfig.tools.json`（TypeScript 7.1.2）、Vite 8.4.5 | 应用严格类型与工具脚本独立类型检查、React/Tailwind/Rust 桥类型、theme-init 编译、可打包性 | Node ≥22.18 | 是 |
| 前端单元测试 | Vitest 5.1.2 + happy-dom 21.0.4，`tests/*.test.ts` | Markdown 规范化/粘贴/源码标题、TipTap 往返、字数、URL、修订号指纹、主题契约、平台检测/快捷键、打包配置；新增标签会话、恢复存储、磁盘冲突、桥接契约、查找替换（含真实 TipTap 高亮/替换）、图片资源与资源管理（fake gateway）、同目录选择视图模型与路径语义、关于页 GitHub 入口源码契约、NSIS 注册表写入与卸载清理断言；共 **29 文件 505 项**（原 20 文件 402 项 + 新增 9 个测试文件 103 项；涵盖标签会话、自动保存周期调度、恢复存储、磁盘冲突、桥接契约、查找替换/marks/源码撤销、图片解析/引用计划/剪贴板去重/管理器、同目录选择 `folder`、关于页 `about-github`、无障碍真实对比度与焦点/ARIA/目标契约及标签外阴影、入口 React-free 预算与懒浮层预加载断言、主题 hook、懒 Modal 错误恢复、打包配置、末尾非段落块的干净编辑基线与尾随段落稳定、普通列表任务标记与拆分后的 Markdown 往返保真、普通有序列表原生解析与手写 4 空格混合列表/嵌套任务内字母尾序回归、关闭后恢复原活动标签的纯选择规则与源码视图范围归一化/滚动夹取、菜单栏悬停切换与指针/键盘交互、标签滚轮纵向增量转横向滚动、恢复草稿预览对 HTML 数字/十六进制/常用命名实体解码后再判断内嵌图片、对未闭合畸形 Markdown/HTML 与大量完整内嵌图做线性时间扫描、base64 兜底清除（空白折叠、160 Unicode 码点截断、不改原快照）、首次欢迎占位是否仍原始未改动的复用判定；`tests/helpers/tiptap-input.ts` 为共享辅助而非测试文件，不计入 29 个文件）；工具脚本与 theme-init 由独立类型检查覆盖。 | Node ≥22.18 | 是（四平台） |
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

### v0.1.4 真机 QA 回归与 UX 润色新增单元测试

新增 9 个测试文件，合计 103 项，使前端单元测试从 20 文件 402 项增至 **29 文件 505 passed / 0 failed**（另有 `tests/helpers/tiptap-input.ts` 为共享辅助，不是测试文件）：

- `tests/editor-clean-baseline.test.ts`（7 项）：真实 TipTap 与 TrailingNode 下，末尾为非段落块的文档加载时先稳定尾随空段落且不产生更新事务，聚焦与仅选区事务保持干净；以段落结尾的文档不受影响。真实键入立即变脏，撤销回到加载基线且不会撤销规范化，真实 Enter 仍保持脏；保存后以已编辑内容重建基线，后续编辑再变脏并可撤销回已保存状态。解析基线与源码模式重挂载都和实际编辑器对齐，尾随段落稳定处理幂等且不掩盖对前文块的真实修改。
- `tests/task-marker.test.ts`（8 项）：经共享辅助通过 TipTap 真实 `handleTextInput` 与 Enter keymap 驱动，普通列表退出后输入 `- [ ] ` 只转换新项、旧项仍为无复选框的普通列表，Enter 继续任务列表；已有普通列表中间项转换只改当前项并保留两侧同级与嵌套子项；有序列表拆分两侧保留原编号与自定义起始编号；任务项内嵌普通列表只改当前项、普通列表内嵌任务只切换该任务而不重写外层列表。既有从空段用 `- [ ] `、`[x] `、`1. [x] ` 创建任务，以及在已完成任务项内输入 `[ ] ` 只切换当前项的行为保持。
- `tests/task-marker-roundtrip.test.ts`（16 项）：真实 TipTap 中把转换后的实时文档序列化，在全新编辑器重新解析并比对完整节点树、类型、属性、文本与 marks，确认再次序列化字节稳定，且实时保存基线与解析 Markdown 基线两套 `RevisionTracker` 都认为往返干净。覆盖：嵌套十进制有序列表（含 `start=3`、首项/中间项/末项转换）与 bullet/task/自定义起点及更深父级下的拆分往返；字母列表尾部转换后保持字母类型并续到下一个字母编号，不会把属性误写成罗马数字 100，歧义单后缀（`c./d.`、`C./D.`、`L./M.`）与双字母字母表仍正确，同时既有数字/字母/真正的罗马列表保持稳定；把普通项转为任务后与前后相邻任务列表规范合并为可往返形态，保留所有勾选组合、顺序与光标；转换后的光标停留在真正匹配标记的段落（非首段、项内引用段落、嵌套普通项、首段为空时的第二段，以及同时与相邻任务列表合并的情况）；一次转换吸收前后及两侧任意多个连续相邻任务列表（含可达的段落 + 两个后续任务列表流程，以及嵌套在任务项/普通列表项内的情况），保持顺序、完成状态与光标位置。
- `tests/ordered-list-markdown-regression.test.ts`（8 项）：以移除新增有序列表 Markdown 扩展的 TipTap stock 编辑器为对照，普通有序列表输入保持原生解析不变：4/5/8 空格嵌套有序列表、引用父级中的字母/罗马子列表；懒续行、前导空格基础列表、缩进规则、围栏与无关任务列表均与 stock 一致。派生的字母列表尾项保持自身字母类型与后续编号，同时不劫持真正的罗马数字列表（任务列表后的 `ci.` 等仍按罗马列表解析）；覆盖首项转换、歧义单后缀及双字母字母表转换。N6/N7 另覆盖：手写 4 空格缩进的任务/有序混合列表保持稳定层级——任务在前的混合写法与 stock 完全一致；有序在前的混合写法把后续任务或有序项规范为真实同级兄弟（如 `paragraph + orderedList + taskList`、`paragraph + taskList + orderedList + taskList`），不把它们折叠进前一个有序项，实时树经多次保存与重新解析保持干净稳定。嵌套在父任务项内的孤立字母尾序（`h./i.`、`b./c.`、`H./I.`）转换后保持字母类型与起始序号，续写下一项得到下一个字母（`j.`/`d.`/`J.`），重新打开仍保持同一树与 Markdown。
- `tests/close-active.test.ts`（8 项）：`pickActiveTabAfterClose`（3 项）——原活动标签仍存在时返回它；原活动标签已消失时回退到剩余标签中的第一个；空工作区返回 `null` 而不抛错。`normalizeSourceViewRange`（3 项）——合法光标、选区方向与滚动保持不变；文本规范化或放弃后被截短时把选区两端夹取到有效范围；对反向、负数、小数、非有限偏移做安全归一化并把无效滚动归零。`clampSourceScrollTop`（2 项）——按真实排版最大滚动值夹取；布局不可用或无效时不把真实偏移清成 0，同时将负数与非有限值归零。完整的退出询问、持久化、重启及源码视图/原始草稿恢复由下方 E2E 覆盖。
- `tests/menubar.test.ts`（6 项）：菜单栏指针与键盘交互——从“文件”悬停切到“编辑”后点击“编辑”保持打开且焦点在菜单内；点击自己按钮打开的菜单可在第二次点击收起；来回悬停会提升当前菜单并在键盘聚焦时跳过禁用项；仅悬停仍会切换菜单且 Esc 可关闭；键盘激活与方向键切换正常；悬停切换后的菜单在外部 pointerdown、窗口失焦与 resize 时关闭。
- `tests/tab-wheel.test.ts`（17 项）：`normalizeTabWheelDelta` 对像素增量原样返回，行/页增量按合理行高或可见视口宽度换算，零值、非有限值、不支持或溢出输入返回正零；`installTabWheelScroll` 以非 passive 监听器接管标签上的纵向滚轮并转换为 `scrollLeft`，支持非零起点与像素/行/页模式，在两端夹取且不写入 `NaN`/无穷大，非溢出时不拦截；横向主导或斜向意图留给浏览器，纵向主导且带少量 `deltaX` 抖动的触控板滚动仍映射；不劫持 Shift+滚轮与 Ctrl/Meta/Alt 组合键，不处理已被其他处理器 `preventDefault` 的事件；销毁时精确移除监听、可幂等重复销毁并重新安装，多个并发安装不重复滚动。
- `tests/recovery-preview.test.ts`（25 项）：针对纯模块 `src/lib/recovery-preview.ts` 的 `formatRecoveryPreview`。Markdown 内嵌图片：短 PNG `data:image` 保持 alt 并变为 `![alt](内嵌图片)`；SVG、JPEG 及带参数/任意大小写的 `data:image`、尖括号目标、可选 Markdown 标题均正确折叠；空 alt 使用回退标签 `图片`；巨大 base64 不进入预览且保留上下文，先清洗再截断以免后续正文被 base64 挤出；同一草稿多个内嵌图片各自处理。原始 HTML：`<img>` 的 `data:image` 改写为可读占位，覆盖单引号、乱序/无引号/自闭合/大写属性，引号内 `>` 不提前截断；普通远程 HTML 图片保持原样；Markdown 图片语法之外的残留 data-image URI 走兜底占位。普通草稿：保留普通正文与 Markdown 格式，连续空格/Tab/换行折叠为单空格并去首尾，空/仅空白/null/undefined 返回空字符串，不修改也不存储原草稿；恰为 160 字符不加省略号，超长才追加 `…`，中文按单字符计数，按 Unicode 码点截断不拆 emoji 代理对，切点暴露的尾随空白被去除，长普通草稿截为 160 字符加省略号。硬化回归（4 项）：解码 HTML 十进制/十六进制数字字符引用与常用命名实体后再判断 `<img>` 的 `src` 是否内嵌 `data:image`（覆盖 `&#100;`、`&#x64;`、`&colon;` 等），远程图片与非图片普通文本即使含 `&` 实体也保持不变；对恶意未闭合 Markdown/HTML 片段做线性时间格式化，不抛错、不泄漏也不陷入平方级重扫；连续大量完整内嵌图片同样线性处理。实现改为线性扫描后，25 项测试合计耗时约 406 ms，其中 3 组恶意输入性能断言上限为 1500 ms、实测合计约 24 ms（旧实现最大恶意样例曾为秒级）；这些数字仅为本次回归观察，不构成性能承诺。
- `tests/welcome-tab.test.ts`（8 项）：针对纯模块 `src/lib/welcome-tab.ts` 的 `isPristineWelcomeTab`。接受仍与基线一致的填充欢迎占位、也接受等待启动文件检查的空白桌面占位；首次真实编辑即使草稿快照尚未刷新也立即拒绝，实时草稿与记录草稿不同、输入后再撤销导致占位不再 ephemeral、脏或强制脏、基线/草稿不一致均拒绝；普通非欢迎的空白未命名标签、被重命名或绑定文件的标签一律拒绝，确保只有真正未改动的首次欢迎占位可被原地复用。
- `tests/helpers/tiptap-input.ts`（辅助，不是测试文件，不计入文件数）：提供 `typeText`（逐字符经 TipTap `handleTextInput` 让输入规则按优先级真实执行）、`pressEnter`（走真实 Enter keymap）与 `placeCaretInParagraph`（按段落文本定位光标），供 `task-marker`、`task-marker-roundtrip`、`ordered-list-markdown-regression` 等回归测试驱动真实输入规则与光标位置。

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

`scripts/e2e-check.ts` 驱动本机 Edge 真实键鼠。QA 修复前的基线为 **41 个场景组、2060 项通过、0 失败、无控制台错误（`NO_CONSOLE_ERRORS`）、exit 0**（当时在 v0.1.3 的 39 组 2027 项之上新增 `empty-editor-scroll` 27 项与 `desktop-saved-empty-startup` 6 项）。QA 修复后的完整脚本由主 Agent 一次跑到尾，并经 UX 润色后再次全量运行，当前为 **53 个场景组、2548 passed / 0 failed、`NO_CONSOLE_ERRORS`、exit 0**；相对旧基线共新增 12 个独立回归节 488 项，其中 QA 修复 8 节 314 项、UX 润色 4 节 174 项：

- 原 16 组：`initial-layout`、`outline`、`source-mode`、`menus-and-dialogs`、`dirty-and-confirm`、`input-rules`、`paste-markdown`、`task-marker-in-existing-task`、`task-checkbox`、`links-and-images`、`formatting-and-table-toolbar`、`nested-list-styles`、`shortcuts-commands-and-source-outline`、`shortcuts-misc`、`responsive-screens`、`themes-and-narrow`。
- 工作区/可靠性：`tabs-and-session`、`recent-files-dialog`、`recovery-drafts`、`autosave-max-interval`、`desktop-startup-race`、`desktop-saveas-conflict-bind`、`desktop-overwrite-recreate-race`、`desktop-modal-cancel-settle`。
- 查找/图片：`find-replace-rich`、`find-replace-source`、`find-replace-tabs-recovery`、`find-replace-rich-marks`、`find-replace-source-undo`、`find-replace-source-soft-wrap-scroll`、`find-replace-shortcuts`、`image-manager-smoke`。
- 无障碍/响应式/性能回归：`find-link-hit-contrast`（链接内普通命中显式 ink，light/dark/paper 12.13/11.65/10.51:1；active 8.37/8.23/7.31:1，链接外正文保持链接色）、`accessibility-regressions`（三主题真实 Ctrl+K/Tab 按钮实心 focus 轮廓、主题 Radix menu 仅聚焦行有轮廓且 ArrowDown 焦点移动、active/inactive tab、原生菜单/任务 checkbox、查找普通/active/muted 对比度、未激活关闭图标与 dirty 点、源码按下态、语法注释）、`narrow-reflow-and-targets`（三主题 × 390/383/382/381/360/320，多主题/源码/查找各控件与正文 rect 均在屏内、目标 ≥24、无重叠；含 381/382 紧凑边界与 320 折叠查找）、`outline-composited-animation`（滑入/滑出、inert、点击定位、无宽度布局动画）、`tab-new-button-native`（真实鼠标/键盘 `+` 对脏/已打开/空标签行为）、`tab-overflow-reveal-native`（7 标签溢出右端首次变脏、close 命中与 resize 自动 reveal）。v0.1.3 在 `accessibility-regressions` 中扩展三主题静止活动标签外阴影（非 inset）、两层实色键盘焦点环、脏点对比度断言；新增单元文件 `tests/accessibility.test.ts`（对比度/焦点规则/ARIA/响应式契约）、`bundle-budget.test.ts`（静态入口无 React，主题菜单/同目录菜单等懒模块清单）、`theme-hook.test.ts`、`modal-runtime-lazy.test.ts`、`folder.test.ts`、`about-github.test.ts`。
- 同目录快速选择（`folder-menu`，v0.1.3 新增）：通过 `createNativeDesktop` 替身验证未保存欢迎页只显示保存后启用指引且不调用 `list_folder_markdown_files`；保存后入口按当前文件夹命名并带 `aria-label`；头部显示文件夹名/完整路径/“N 篇”（含 `0 篇` 空目录说明）；只列活动文档同文件夹的 `md/MD/markdown/txt` 普通文件并过滤其他目录与非 Markdown；当前活动/干净未激活/已打开未保存（含非活动脏标签）的中性高亮、✓ 与琥珀色圆点及其对比度；鼠标点击已打开条目只聚焦原标签不重复、点击关闭条目新建干净标签、点击当前行无副作用；键盘 Enter/Space/方向键打开、方向键移动实色焦点环、Esc 归还焦点；390/320px 图标触发为 28×28、无横向溢出、菜单在视口内；加载状态、重开重新取数、陈旧响应不覆盖新请求、原生错误内联 `role="alert"` 且保留标题、错误后重开恢复、空目录状态。

- 重开已保存空会话不闪现欢迎正文（`desktop-saved-empty-startup`，v0.1.4 新增 6 项）：原生桥替身下真正首次启动仍显示“欢迎使用 Lullquill”；写入一条未保存空白的 clean 活动标签并阻塞 `list_recovery_snapshots` 后重新加载，在 `ready=false` 期间编辑器 `textContent`/Markdown 均为空、只保留常规写作占位提示，不含欢迎正文；放行恢复后仍为同一个 `saved-empty-tab`、保持 clean/空，不存在先展示欢迎内容再清空的过程。
- 空文档幽灵滚动条（`empty-editor-scroll`，v0.1.4 新增 27 项）：干净空标签与占位符在 600/720/800/900/1200/1440px 高度下 `scrollHeight === clientHeight`，编辑器表面恰好填满顶部留白与 `35vh` 底部过滚空间之间；占位符下方弹性空白仍是可点击编辑面；短文本同样无幽灵滚动范围；真实键入 36 段并滚到底后可再次全选删除，列/编辑面高度回到视口值、滚动范围与 `scrollTop` 归零；欢迎长文档仍能滚动并在底部保留 `35vh` 余量。
- 末尾非段落块的干净加载（`desktop-clean-trailing-blocks`，v0.1.4 QA 回归新增，83 项）：原生桌面桥替身下打开以标题、无序/有序/任务列表、图片、代码块、分隔线或表格结尾的 Markdown 文件。每类文件从未编辑时应保持 clean 且 `revision=0`、DOM 保留尾随空段落；真实点击、方向键/End 选区并等待超过 1.2 秒自动保存去抖后仍干净、无脏点、状态栏显示“已保存”、恢复存储无快照。标题结尾场景继续验证真实键入立即变脏并生成恢复草稿、撤销回加载基线后恢复干净且保留尾随段落、继续撤销不为脏、保存后真实写盘并保持干净、等待不再生成快照；其余七类非段落结尾也验证可在尾随段落继续写入真实内容。另覆盖：干净文件被外部修改后重载为列表结尾/标题结尾仍保持干净基线，重载后真实输入仍变脏且可撤销回重载基线；源码模式打开并保存列表结尾的原始 Markdown 后返回所见即所得仍对齐同一规范基线；从标题结尾磁盘基线恢复的草稿保持未保存直到保存，保存后干净重建基线并清理草稿快照；重新打开应用后已保存的尾随段落内容完整恢复且无恢复询问。
- 普通列表任务标记（`desktop-task-marker-lists`，v0.1.4 QA 回归新增，12 项）：在新建文档真实键入普通无序列表后退出列表再输入 `- [ ] `，断言旧项仍是无复选框的同一普通列表，只有当前新项成为未完成任务且 GFM 输出为两个独立列表；继续输入并按 Enter 只延续任务列表，旧项保持不变。打开三项目普通列表并在中间项键入 `[x] `，断言仅中间项变成已勾选任务，前后同级项留在两个普通列表中且无旧项复选框，随后按 Enter 延续任务列表。拆分后的 Markdown 往返保真、相邻任务列表规范合并、非首段光标及普通有序列表原生解析由上方新增单元回归覆盖。
- 同目录选择后焦点回编辑器（`folder-menu-editor-focus`，v0.1.4 QA 回归新增，27 项）：用真实鼠标点击与键盘 Enter/Space 分别选择已打开的同目录项、未打开的新项及当前活动行，断言菜单关闭、焦点落到目标编辑器（新项只创建一个标签并激活），随后立即逐键输入含前导空格的文本确实进入目标文档并使其变脏，且空格不会重新展开菜单；选择当前行不改变标签列表与活动文档。按 Esc 或点击菜单外部关闭时焦点仍回触发按钮。
- 同目录异步读取的焦点安全（`folder-menu-async-focus`，v0.1.4 QA 回归新增，16 项）：关闭的同目录项需要真实磁盘读取并用门控阻塞。慢速成功读取期间，焦点留在同目录触发按钮而非旧编辑器，目标标签尚未挂载，键入的 `LEAK` 不会进入旧文档或新标签，旧文档保持干净；放行后目标项以恰好一个新标签干净打开、不含泄漏文本且菜单保持关闭。读取失败时显示“打开失败”提示、焦点回到触发按钮，期间输入仍不泄漏，旧文档保持活动干净且不创建失败目标标签。另验证：较早选择的慢读被切到其他标签取代后，迟到响应不覆盖当前活动标签也不打开过期目标；离开原标签再切回（ABA）时，旧读取完成后不会重新激活过期目标，当前标签保持活动与编辑器焦点。
- 多脏标签退出恢复并持久化原活动标签（`desktop-close-restores-active`，v0.1.4 QA 回归新增，42 项）：以真实键入让三个后台标签 `b/d/e` 真正变脏，活动标签停在中部干净的 `c.md`。依次保存 `b.md`、放弃 `d.md`、保存 `e.md` 并提交关闭后，断言 UI、工作区与持久化 manifest 的活动标签仍是 `c.md`，不是最后被询问的 `e.md`；已保存内容落盘且标签变干净、已放弃标签恢复干净基线且不写盘、恢复草稿按语义清理、标签顺序不变，从持久化会话重载后仍恢复 `c.md` 活动标签与已保存的后台内容。另验证中途取消或模拟保存失败时中止关闭并恢复及持久化原活动标签，已放弃/已保存/失败的标签分别保持干净、已写盘或仍脏且保留草稿，保存任务正确清理并提示失败。
- 中止退出恢复源码视图（`desktop-close-restores-source-view`，v0.1.4 QA 回归新增，55 项）：原活动干净文档 `c.md` 处于源码模式并拥有真实反向选区与非零滚动。退出询问后台脏标签 `b.md` 时临时把 `b.md` 挂载为所见即所得；此后取消、保存失败或放弃 `b.md` 后 `force_close` 被拒，都恢复原 `c.md` 的源码模式、源码编辑器可见与聚焦、文本、选区起点/终点/方向与滚动位置，内存工作区和持久化 manifest 也恢复活动标签及对应源码选区/滚动；`b.md` 按取消、保存失败或放弃各自保持或清理脏草稿/快照/磁盘。另验证原 `c.md` 自身在源码模式变脏并被放弃后，后续对后台 `d.md` 的询问取消时，`c.md` 回到干净基线的源码视图，选区安全夹取在基线文本内、不复活已放弃的草稿或恢复快照，`d.md` 仍保留脏草稿/快照且关闭未提交。
- 脏源码草稿逐字节恢复与挂起保存期间新键入保留（`desktop-close-restores-raw-source-draft`，v0.1.4 QA 回归新增，57 项）：覆盖含 Setext 标题、原始 HTML、实体、注释与 front matter 的源码模式脏草稿。先询问后台脏标签 `b.md` 并取消时，原 `c.md` 的 textarea 文本、`draftMarkdown` 与恢复快照均与原始草稿 R 逐字节一致，未经 TipTap 解析或富文本规范化；恢复后保持源码模式、源码编辑器聚焦、原选区（仍选中原单词 `More`）与方向及持久化 manifest，仍相对原磁盘基线为脏，大纲从原始草稿重建。后续退出流程中：先前明确放弃的后台标签保持干净基线、不写盘且不复活快照；原 `c.md` 保存失败时仍保持脏状态与逐字节原始草稿、原快照，磁盘不变且关闭中止；退出中保存 `c.md` 时把原始草稿逐字节写入磁盘，之后后台询问取消返回时 `c.md` 保持干净的源码视图，textarea、草稿与基线均为同一原始 R，再按 `Ctrl+S` 也不会用富文本规范化结果重写磁盘；放弃的后台标签与已保存原始草稿均不复活旧草稿或快照。另覆盖保存挂起期间继续键入：询问框关闭且 `write_markdown_file_checked` 仍在等待时，源码编辑器保持可编辑并接受真实键入（在 R 末尾追加 ` NEW-EDIT`），文档保持脏；放行写入后，磁盘只含本次保存开始时捕获的较早原始草稿 R，但关闭因存在更新键入而中止、不调用强制关闭，界面留在源码模式与源码编辑器焦点，textarea 与草稿逐字节保留包含新键入的新草稿、光标仍在末尾不被重置为旧快照，恢复快照也捕获更新后的草稿；随后再按 `Ctrl+S` 会把保留的新原始草稿写盘、重建干净基线并清理恢复草稿。
- 标签栏溢出时纵向滚轮横向滚动（`tab-wheel-horizontal-scroll`，v0.1.4 QA 回归新增，22 项）：真实 Edge 鼠标滚轮停在溢出的标签标题上（欢迎标签 + 22 个文件共 23 个标签），向下滚使 `scrollLeft` 向右、向上滚使其向左，大增量在最右 `scrollWidth - clientWidth` 或最左 0 处夹取且不出现负值或非有限值，并检查滚轮事件被标签条消费。只有一个不溢出标签时纵向滚轮不被消费且 `scrollLeft` 保持 0；原生横向滚轮（`deltaX`）与 Shift+滚轮不被桥接捕获，仍走 Edge 原生路径移动标签条。
- 中键关闭标签（`ux-middle-click-close-native`，v0.1.4 UX 润色新增，61 项）：真实 Playwright 鼠标中键点击在原生桌面桥替身下验证。守卫先确认普通左键点击后台标签仍激活它、键盘 Enter 仍激活聚焦标签且都不关闭标签。干净非活动标签中键关闭后活动标签不变；干净活动标签中键关闭后回退到剩余标签；在关闭按钮覆盖层上中键同样关闭干净后台标签；并检查中键默认被阻止，不会触发自动滚动或粘贴。脏非活动标签中键只弹出既有保存/不保存/取消确认：取消保留脏草稿与标签；放弃关闭并只清理该标签草稿；保存把草稿写入磁盘后关闭。左键与键盘行为保持不变。
- 首次欢迎占位原地转为普通新文档（`ux-welcome-new-tab`，v0.1.4 UX 润色新增，49 项）：在浏览器预览的新鲜欢迎页真实按 `Ctrl+N`，或真实鼠标点击标签栏 `+`，均保持恰好一个标签、复用原欢迎标签 id、标题为“未命名”、无路径、干净、以空字符串为基线且编辑器 Markdown 为空，DOM 不再含欢迎正文，只显示常规空文档占位与“已保存”，不再出现两个同名标签。转换后的标签重新打开仍是普通空白未命名标签而非欢迎占位；真实键入后变脏并按同一 id 写入恢复快照与工作区 manifest，带脏草稿重开时恢复提示展示并还原用户输入而不是欢迎正文；点击 `+` 转换后再按 `Ctrl+N` 只复用聚焦该普通空标签，继续输入与恢复同样正常。
- 冷启动异步确认启动文件不闪欢迎（`ux-desktop-fresh-startup-welcome-native`，v0.1.4 UX 润色新增，54 项）：桌面桥替身下阻塞 `get_startup_file` 并监测欢迎文案是否曾渲染。等待期间始终是同一个空白可编辑占位，编辑器与 Markdown 为空且不含任何欢迎正文；若随后返回启动文件，文件复用该占位直接打开为唯一、干净、活动、已保存的标签并只显示文件内容，欢迎正文在返回前后都从未出现。对照场景中真正新鲜且无已保存工作区、最终返回 `null` 时，欢迎文档才原地填入同一占位并保持干净已保存，返回前从未显示欢迎。抢先输入、启动文件与输入竞态、等待期间按 `Ctrl+N` 都验证不会被延迟欢迎覆盖：实时输入保留为普通脏未命名草稿并按同一 id 自动保存恢复；启动文件到达时实时草稿独立保留并先刷入恢复，启动文件作为另一个干净标签活动打开且欢迎从未渲染；等待中 `Ctrl+N` 原地把占位转为普通空白未命名文档，之后 `null` 到达也不补欢迎。实现上 `get_startup_file` 失败或启动文件读取失败同样不会补填欢迎正文。
- 恢复草稿预览内嵌图片可读（`ux-recovery-preview-embedded-image-native`，v0.1.4 UX 润色新增，10 项）：写入包含巨大 PNG Markdown `data:` 图片与 SVG 原始 HTML `<img>` 的恢复快照并打开恢复弹窗，断言预览元素存在、普通标题“设计稿”和前后正文保留、Markdown 图片预览为 `![像素点](内嵌图片)`、HTML SVG 预览为 `![矢量图](内嵌图片)`；预览不含 `base64`、`data:image` 或 `<img>`，巨大载荷前缀不出现，预览长度有界（≤161）；同时恢复存储中的原始快照内容与完整内嵌数据逐字节保持不变。最后通过弹窗放弃草稿仍按原语义删除该快照并关闭对话框。

覆盖重点：在原有主题/菜单/焦点/任务/表格/源码/响应式验证上，新增真实键入后源码替换逐次 Ctrl+Z/Ctrl+Y 与更早键入历史、replace-all 一步撤销、富文本粗体/链接/行内代码 marks 保留、长无换行段落的视觉滚动、查找栏快捷键隔离；标签切换/关闭/重启与恢复草稿合并、持续输入最大间隔快照；另存为竞态中只覆盖/重载目标 B、强制覆盖遇外部删除重新询问；系统关闭取消挂起模态后 Promise/保存任务清理、再次保存和恢复继续；原生图片管理未保存提示等。

桌面竞态组、v0.1.4 QA 回归组与 UX 润色组都采用 `page.addInitScript` 注入 Tauri internals 替身的方式，在真实 Edge headless 中用真实键鼠、滚轮与桥替身运行（中键关闭与恢复预览等章节使用原生桌面桥替身），全部为已通过的自动回归；自动化不替代安装后的真实 debug / release 优化应用与物理输入验收，后者另见 7.3。原生 Rust 命令另有临时目录单测。图片保存/改名/回收的慢网关回滚由 `tests/images.test.ts` fake gateway 验证。截图与报告写入忽略的 `scripts/screenshots/`。

## 7. 主题、性能与原生验收

> 7.1–7.2 主要为 v0.1.0 基线的主题视觉与微基准方法；7.3 记录 v0.1.1/v0.1.2 的真实 Windows Tauri 窗口历史验收、v0.1.3 的验收边界、v0.1.4 QA 修复与 UX 润色后的自动复验完成记录（真实 Edge + 桥替身），以及最终冻结（hardened）代码重新构建的 debug 与 release 优化产物、最终 hardened release 在真实 Windows 机器上再次完成的静默安装/运行中升级/覆盖重装/卸载、关联与快捷方式、用户数据恢复和安装版物理 Microsoft Pinyin 验收记录，并保留此前 debug 构建轮次的同类历史实机验收过程。release 产物是本地未签名构建，未上传 GitHub、未发布；其他第三方输入法/键盘及物理 macOS/Linux 等残余见 7.3。当前计数见第 1、4–6 节。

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

**2026-12-25 v0.1.4 QA 修复与 UX 润色后的自动复验（已完成；真实 Edge + 原生桥替身）**：

- 构建：主 Agent 在最终稳定代码实跑 `npm run build` exit 0；应用严格 `tsc --noEmit`、工具脚本 `tsc -p tsconfig.tools.json` 与 Vite 8 全部通过。输出 **2,669 个模块**，入口 JS **905.29 kB raw / 279.08 kB gzip**，`dist/theme-init.js` **1.07 kB**，同目录快速选择懒加载 chunk **8.72 kB raw / 3.49 kB gzip**，`dialogs` 懒加载 chunk **22.32 kB raw / 7.27 kB gzip**。Rust 源码未改，仍沿用 Windows **235 项**既有基线（本轮未新增 Rust 运行结果）。
- 前端单测：主 Agent 在最终 hardened 代码实跑 `npm test` = **29 个测试文件，505 passed / 0 failed**（原 20 文件 402 项；新增 9 个文件共 103 项）。新文件及精确项数：`editor-clean-baseline.test.ts` 7、`task-marker.test.ts` 8、`task-marker-roundtrip.test.ts` 16、`ordered-list-markdown-regression.test.ts` 8、`close-active.test.ts` 8、`menubar.test.ts` 6、`tab-wheel.test.ts` 17、`recovery-preview.test.ts` 25、`welcome-tab.test.ts` 8；`tests/helpers/tiptap-input.ts` 为共享辅助，不计入测试文件。前 7 个文件覆盖任务标记转换/拆分/规范合并、Markdown 往返保真、手写 4 空格混合列表与嵌套任务内字母尾序稳定、普通有序列表原生解析、源码视图范围/滚动夹取等回归；`recovery-preview` 覆盖纯模块 `src/lib/recovery-preview.ts` 的可读预览清洗/折叠/截断、HTML 字符引用解码后判定内嵌图片、畸形未闭合片段与大量内嵌图的线性扫描硬化且不改原快照，`welcome-tab` 覆盖纯模块 `src/lib/welcome-tab.ts` 的原始欢迎占位判定。
- 浏览器 E2E：主 Agent 用同一份完整脚本在最终 hardened 代码上再次全量跑到尾（约 **441.4 s**），**53 个场景组、2548 passed / 0 failed、`NO_CONSOLE_ERRORS`、exit 0**。QA 修复前基线 41 组 2060 项，累计新增 12 个独立自动回归节共 488 项：原 QA 修复 8 节 314 项——`desktop-clean-trailing-blocks` 83、`desktop-task-marker-lists` 12、`folder-menu-editor-focus` 27、`folder-menu-async-focus` 16、`desktop-close-restores-active` 42、`desktop-close-restores-source-view` 55、`desktop-close-restores-raw-source-draft` 57、`tab-wheel-horizontal-scroll` 22；UX 润色 4 节 174 项——`ux-middle-click-close-native` 61、`ux-welcome-new-tab` 49、`ux-desktop-fresh-startup-welcome-native` 54、`ux-recovery-preview-embedded-image-native` 10。全部为本机真实 Edge headless + 注入原生桥替身的自动回归，逐节覆盖见第 6 节。
- 自动覆盖范围：真机 QA 确认的六项回归（末尾非段落块误脏、任务标记误改邻项、同目录选择焦点、标签溢出滚轮、菜单栏悬停后点击、多脏标签退出后的活动标签与源码视图/原始草稿恢复）以及 UX 润色四项（中键关闭标签、首次欢迎占位原地复用、冷启动带启动文件不闪欢迎、恢复草稿内嵌图片可读预览）均有对应单元/自动 E2E 覆盖并全部通过。以上自动回归是浏览器/仿真验证，不等于下方真实机器验收；最终 hardened release 安装包已在真实机器上再次完成完整验收，此前 debug 构建轮次也完成过同类安装与物理 Pinyin 验收（该早期产物已被 hardened 增量重建替代），最终 hardened debug 与 release 的产物大小及哈希见下。release 产物为本地未签名构建、尚未上传 GitHub 发布，`v0.1.4` 尚未发布/未打 tag。

**真实机器验收记录（Windows 实机，2026-12-26；最终 hardened release 复验与早期 debug 构建轮次）**：

- **最终 hardened 代码的构建与产物**：主 Agent 在最终冻结（hardened）代码上重新构建 release 优化与 debug 桌面 exe / NSIS 均成功。从冷 `target` 首次构建耗时约 2m29s（release）/68.7 s（debug）；本次 hardened 增量重建 **release 61.7 s、debug 59.0 s，均 exit 0**，链接器仅有既有 GNU `.rsrc merge failure: multiple non-default manifests` 警告。最终 `src-tauri/target/release/lullquill.exe`：**4,423,680 字节、`ProductVersion=0.1.4`**，SHA-256 `5E3A1D598DFC1081AE3442CD580315C89B80DC4C06A26A33E5F31FAFF8F45FCC`；最终 release 安装包 `src-tauri/target/release/bundle/nsis/Lullquill_0.1.4_x64-setup.exe`：**1,867,080 字节**，SHA-256 `87B582AFE5EEE65E032F6FA2B0CBE1D0883C95E89EA1408DE582747868B363F7`。最终 `src-tauri/target/debug/lullquill.exe`：**232,585,839 字节**，SHA-256 `A71246A4E367F494E069AD7A37C601E60C6888EDD7C7857B31D6D79482939C9F`；最终 debug 安装包 `src-tauri/target/debug/bundle/nsis/Lullquill_0.1.4_x64-setup.exe`：**30,209,811 字节**，SHA-256 `E4C4C098190D6732E89CED52E7FDB9285BFF534A9BB8FAB7D02C52B4222B40D6`。
- **早期 debug 构建轮次（历史过程记录；该轮产物已被本次 hardened 增量重建替代，下列安装事实不对应上方最终 debug 哈希）——安装基线与旧版运行时静默升级**：验收前机器无 Lullquill 已安装痕迹。先真实静默安装官方 `v0.1.3` NSIS 安装包，exit 0、用时 2.65 s，`HKCU\...\Uninstall\Lullquill` 显示 `0.1.3`，安装至 `%LOCALAPPDATA%\Lullquill`。随后启动旧 `v0.1.3` 真实窗口，再运行最终 `v0.1.4` NSIS 安装包 `/S`：exit 0、用时 5.16 s，旧进程被自动关闭，旧版文件被替换；系统中只剩 1 个卸载项 `Lullquill`，`DisplayVersion` 为 `0.1.4`；安装目录只含新版 `lullquill.exe`、`uninstall.exe`、`WebView2Loader.dll`；桌面与开始菜单快捷方式保留并指向新版；`Lullquill.Markdown`、`Applications\lullquill.exe`、`Capabilities` 重新登记，`.md`/`.markdown`/`.mdown`/`.mkd` 的 `OpenWithProgids` 含 Lullquill，用户原有的 `VSCode.md` 等候选仍在，`.txt` 未被登记；实际安装的 `lullquill.exe` `ProductVersion` 为 `0.1.4`。
- 已安装 `0.1.4` 静默覆盖重装：启动已安装的最终 `0.1.4` 真实窗口，再运行同一最终安装包 `/S`：exit 0、用时 5.06 s，旧进程被自动关闭，仍只保留 1 个 `0.1.4` 卸载项，快捷方式与文件关联完好，`lullquill.exe` 存在且版本为 `0.1.4`。
- 最终静默卸载与清理：运行 `uninstall.exe /S`，exit 0、用时约 1.16 s；安装目录、快捷方式、`HKCU\...\Uninstall\Lullquill`、`Classes\Lullquill.Markdown`、`Classes\Applications\lullquill.exe`、`Software\Lullquill` 均被移除，`RegisteredApplications` 下的 `Lullquill` 值清空；`OpenWithProgids` 只剩用户原有的 `VSCode.*`，`.txt` 保持用户原值；应用数据目录未被卸载器删除。
- 用户数据保护与收尾：验收前将原用户数据备份移出，全部验收完成后原样恢复并逐文件 SHA-256 验证——Roaming 1 个文件 212 字节、Local 377 个文件 36,099,421 字节，`hashMismatch=0`。临时备份与测试用 profile 已清理；最终无 Lullquill 进程、无安装目录或上述注册表残留。
- **早期 debug 构建轮次（历史过程记录）——物理中文输入法验收**：在安装后的该轮 debug exe 上使用隔离的临时 WebView profile（原用户数据已移出）、Microsoft Pinyin 布局 `0x0804` 与 Win32 硬件键盘事件硬注入。真 fresh 欢迎页物理按 `Ctrl+N` 得到单个普通空白标签，无欢迎正文且状态干净；物理键入拼音 `nihao` 加空格后，实际安装应用的编辑器 DOM 得到“你好”并变脏；继续物理键入 `shijie`，实时捕获 `compositionstart:1`、`compositionupdate:7`、`beforeinput:7`（`insertCompositionText`、`isComposing=true`）、`input:7`、`compositionend:1`，最终编辑器文本为“你好世界”，状态为未保存。这验证了真实 TSF/IME 组合输入在安装版的所见即所得编辑器中可用，而不只是 CDP `insertText`。普通切换标签与显式切换所见即所得仍遵循既有 canonicalize 架构等已知边界。
- **最终 hardened release 产物再次真机完整复验——安装、升级与关联**：原用户数据再次移出后，静默安装官方 `0.1.3` exit 0、用时 1.05 s；启动其真实旧窗口（PID 16560）后运行最终新 release `0.1.4` NSIS `/S`：exit 0、用时 1.31 s，旧进程退出，仅 1 个卸载项（`0.1.4`），安装目录 3 个文件、2 个快捷方式，`ProgID` 与 `Registered` 正常。实际安装出的 release `lullquill.exe` 为 **4,423,680 字节、`ProductVersion=0.1.4`**，bundle-patched SHA-256 `E33B53B8C4DD0E843936BB62D5A892DD0E5A37CDD8C1A5EF6A3F08F67477D3AB`；快捷方式与文件关联保留。
- **最终 hardened release 复验——启动、物理 Microsoft Pinyin、运行中覆盖重装、卸载与数据复原**：启动最终 release（PID 17060，CDP 9350），fresh 最终显示欢迎正文且 clean；物理 Win32 `Ctrl+N` → 单个普通空白标签、clean；物理 Microsoft Pinyin 键入 `ceshi` 时实时组合显示 `ce'shi`，实时捕获 `compositionstart:1`、`compositionupdate:6`、`beforeinput:6`（`insertCompositionText`、`isComposing=true`）、`input:6`、`compositionend:1` 且 `data=测试`；物理空格提交后实际所见即所得 `editorText=测试`，状态 dirty/未保存。再对正在运行的 release 应用执行同一最终 release 安装包 `/S` 覆盖重装：exit 0、用时 1.03 s，旧 PID 退出，仍只有 1 个 `0.1.4` 卸载项、3 个文件，卸载器时间更新。最终 `uninstall.exe /S` exit 0、用时 1.14 s：安装目录、快捷方式、自有注册表项与 OpenWith 项清理干净，用户原有 `VSCode.*` 与 `.txt` 原值保留。随后再次还原原始用户数据：Roaming 1 个文件 212 字节，SHA-256 `72FAA50F14189A5AF3F7362421A34F69C275C42DA60AA08F2F7E62EE48191156`，mtime 恢复为原 `2026-12-25T10:26:10.0760719`；Local 377 个文件 36,099,421 字节；删除测试用 profiles，最终无进程、安装目录、注册表键或快捷方式残留。至此最终 hardened release 安装包完成静默升级官方 `0.1.3` → 最终 `0.1.4`、运行中覆盖重装、静默卸载、快捷方式/关联/用户数据恢复与安装版物理 Microsoft Pinyin 复验。
- 残余边界：仅限尚未逐屏人工点选交互式向导；尚未人工触发 Restart Manager 确认关闭弹窗或旧卸载器损坏/失败分支；release 产物是本地未签名构建，尚未上传 GitHub、未打 tag、未对外发布，`v0.1.4` 仍处于准备中；尚未覆盖其他第三方输入法/键盘或物理 macOS/Linux 平台。对外正式发布仍需按 `docs/RELEASE.md` 流程提交、打标签并由 Release 工作流产出与核对各平台资产。

macOS / Linux 包由 `.github/workflows/release.yml` 在对应 runner 原生构建；发布前仍需在物理设备补充窗口拖动、系统交通灯/原生装饰、原生文件对话框、输入法与安装体验验收。完整复验清单：

1. 干净目录解压便携 zip：官方 MSVC 包根目录直接含 `Lullquill.exe`、`使用说明.txt`、`示例文档.md`（静态链接 WebView2 加载器）；GNU 本地构建的旧式包还会含 `WebView2Loader.dll`，必须与 exe 同目录。确认无旧文案/个人路径，exe 可启动渲染欢迎页。
2. 启动参数打开 UTF-8 示例文件；切换 GitHub 深色/暖纸并重启确认偏好保留；在大纲中点击定位；源码模式往返；插入相对路径图片并确认显示；编辑后 `Ctrl+S` 写盘，关闭重开内容保留且无残留临时文件。
3. 未保存时新建/打开/退出触发保存/不保存/取消；另存为取消或写盘失败保持原文档；无扩展名自动 `.md`；只读/被占用等失败提示中文且原文件未截断。
4. NSIS 安装包静默/交互安装到测试位置，检查快捷方式、启动、卸载清理；不要影响真实用户文档或未确认的本地数据。
5. 核对两个分发文件与 `SHA256SUMS.txt`；上传后从 GitHub Release 重新下载验证摘要与产物名。

详细发布步骤见 [`RELEASE.md`](RELEASE.md)。
