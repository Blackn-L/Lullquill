# Lullquill 架构说明

本文面向希望理解或修改 Lullquill 的贡献者，描述当前实现：Rust + Tauri 2.13 原生外壳与引擎、TypeScript + TipTap 3 / ProseMirror 编辑内核、React/shadcn 组件岛与三层主题令牌如何协作，以及性能、文件可靠性、安全边界和扩展入口。

> 文档描述实现，不替代代码。若文档与代码不一致，以 `src/`、`src-tauri/src/` 与测试为准，欢迎提交文档修正。

## 1. 设计原则与边界

- **本地优先、单窗口单文档**：没有账号、云同步、遥测或远程服务；一个窗口同时只编辑一份文档。
- **原生引擎与外壳 + Web 技术编辑体验**：Rust 不实现富文本编辑器；它负责窗口、原生对话框插件、字节与编码、异步原子文件读写、外部链接白名单、启动参数、窗口事件，以及可移植的文本分析。TipTap / ProseMirror 负责文档模型、输入规则、粘贴、序列化、高亮与表格。
- **响应式与可扩展界面**：React 岛采用 shadcn/ui（Radix）原语承载浮层、表单、主题菜单与 Toast；桌面强交互壳层与文档控制器保留原生 TypeScript。全部视觉消费同一套语义令牌，组件不散落硬编码颜色。
- **正确性优先于表面流畅**：脏状态必须即时且能识别“回到基线”；派生统计允许短暂去抖但过期结果必须丢弃；保存失败必须保留原文件。
- **可移植性**：Rust 逻辑使用 std 与纯 Rust crate，平台专属错误映射隔离在 `cfg(windows)`；前端使用 Web 标准并按 `navigator.platform → Client Hints → User-Agent` 自动选择 Windows / macOS / Linux 桌面 Chrome。三种桌面系统均由对应的 GitHub runner 实际测试、编译与打包；Web 仍为预览/回退，移动端未适配。

## 2. 分层与数据流

```mermaid
flowchart TB
  subgraph Web["WebView 前端（src/）"]
    UI["React 岛 + shadcn/ui<br/>Dialog / DropdownMenu / Sonner"]
    Theme["主题令牌<br/>themes.ts → tokens.css → Tailwind 映射"]
    App["原生 TS 控制器 app.ts"]
    Rev["RevisionTracker<br/>不可变节点指纹 + 修订号"]
    Editor["TipTap 3 / ProseMirror<br/>src/editor/"]
    Lib["纯函数库<br/>markdown / text / url / revision / themes"]
    Bridge["类型化桥接 bridge.ts"]
    UI --> Theme
    App --> Rev
    App <--> Editor
    App --> UI
    App --> Lib
    App --> Bridge
  end
  subgraph Native["Tauri / Rust（src-tauri/）"]
    Cmd["commands.rs<br/>async + spawn_blocking"]
    Engine["engine.rs<br/>字数 / 可见正文 / 源码大纲 / 规范化"]
    FS["fs_ops.rs<br/>编解码 / 路径 / 原子写"]
    Events["events.rs / close_state.rs / startup.rs / url_policy.rs"]
    Cmd --> Engine
    Cmd --> FS
    Cmd --> Events
  end
  OS["本机文件系统 / 原生对话框 / 默认浏览器与邮件客户端"]
  Bridge -->|"invoke(command, args)"| Cmd
  Bridge -->|"dialog open / save"| OS
  Events -->|"emit: app-close-requested / window-maximized"| Bridge
  FS --> OS
```

| 场景 | 路径 |
| --- | --- |
| 所见即所得键入 | 键盘/命令 → ProseMirror 事务 → `onUpdate` → `handleEditorUpdate()`：修订号 +1、节点指纹判脏、更新标题/状态栏、安排 120 ms 去抖；不序列化全文 |
| 富文本派生统计 | 去抖到期 → 提取可见纯文本与标题位置 → 桌面端 `invoke('count_text_stats')`（Rust 阻塞池）或浏览器 TS 回退 → 修订号未变则应用 → 刷新大纲/状态栏 |
| 源码输入 | `input` → 更新文本、修订号、保守脏标记 → 140 ms 去抖 → 桌面端 `invoke('analyze_source')` 或 TS 回退 → 校验修订号 → 应用统计/大纲/规范化脏判定 |
| 保存 | `saveDocument()` 捕获 Markdown 与不可变快照 → `invoke('write_markdown_file')` → Rust 同目录临时文件 + `sync_all` + 原子替换 → 用提交快照更新基线 → 若写盘期间又有改动则重新判脏 |
| 打开 | 未保存确认 → 原生打开对话框 → `invoke('read_markdown_file')`（阻塞池解码归一）→ `loadDocument()` 重挂载编辑器、建立指纹与 Markdown 基线 |
| 系统关闭 | Rust `CloseRequested` 拦截并 emit → 前端确认/保存 → `invoke('force_close')` 置强制标志再关闭 |
| 外部链接 | `Ctrl/Cmd+单击` → 前端白名单 → `invoke('open_external')` → Rust 二次校验 → `open::that_detached` |

## 3. 目录职责

| 路径 | 职责 |
| --- | --- |
| `src/main.ts` | 导入样式；在挂载应用前应用已保存主题 |
| `src/app.ts` | 应用控制器：按平台生成标题栏 Chrome、React 岛延迟水合、文档生命周期、修订号/去抖、大纲、源码模式、保存/关闭、快捷键、菜单动作、表格工具条、开发调试 API |
| `src/lib/platform.ts` | 桌面平台检测（Windows / macOS / Linux）、`PLATFORM`、`formatShortcut`（macOS 显示 `⌘/⌥/⇧` 与 `⇧⌘Z`，其他平台原样） |
| `src/ui/lazy-dialogs.ts` | 缓存动态 `import('./dialogs')`；加载失败清除 Promise 以允许重试 |
| `src/bridge.ts` | `desktop` 门面：Tauri 环境检测、类型化 `invoke`（含原生分析结果）、事件、原生对话框、错误文本归一 |
| `src/lib/revision.ts` | `RevisionTracker`：不可变 ProseMirror 节点指纹缓存、精确跨 schema 结构比较、基线标记 |
| `src/editor/extensions.ts` | 扩展装配、自定义链接/图片 Markdown 序列化、相对图片 asset 解析、任务输入规则 |
| `src/editor/paste.ts` | 纯文本 Markdown 分类与插入，失败回退默认粘贴 |
| `src/lib/markdown.ts` | `normalizeMarkdown`、`looksLikeMarkdown`、`isInlineOnlyMarkdown`、源码大纲 `extractSourceHeadings`（TS 回退/单测口径） |
| `src/lib/text.ts` | 字数/字符统计与状态栏格式化（TS 回退/初始同步） |
| `src/lib/themes.ts` | 主题元数据、`REQUIRED_THEME_TOKENS`、应用/持久化/订阅、`useTheme` |
| `src/lib/url.ts` / `welcome.ts` / `icons.ts` | URL 规范化与安全判断、保存文件名、默认文档、内联 SVG |
| `src/components/ui/` | shadcn/ui 源码组件：`button`、`dialog`、`dropdown-menu`、`input`、`label`、`sonner`；已改写为消费 Lullquill 令牌与自有主题 |
| `src/components/brand-mark.tsx` | 关于对话框的 React 品牌标识 |
| `src/ui/modal.tsx` / `dialogs.tsx` | `ModalHost` 命令式桥（React 根 + `flushSync`）、shadcn Dialog 承载的未保存确认/链接/图片/快捷键/关于对话框 |
| `src/ui/theme-menu.tsx` / `toaster.tsx` / `toaster-runtime.tsx` | Radix DropdownMenu 主题选择岛、无依赖的同步通知门面与计时/队列状态机、懒加载的 Sonner + React 通知视图 |
| `src/ui/menubar.ts` / `menus.ts` | 原生桌面式菜单栏：交互、焦点、快捷键与菜单数据 |
| `src/styles/tokens.css` | 三层主题：原始色板 + 每套主题完整语义令牌 |
| `src/index.css` | Tailwind 4 与 shadcn 入口、层顺序、`@theme inline` 映射 |
| `src/styles/{base,shell,editor,overlays,highlight}.css` | 基础、桌面壳层、编辑器排版、浮层与扩展高亮，仅消费语义令牌 |
| `src-tauri/src/main.rs` | 初始化 Tauri、dialog 插件、`CloseState`、注册 10 个命令、窗口事件 |
| `src-tauri/src/commands.rs` | 10 个 `#[tauri::command]` 薄包装；分析/读写经 `run_blocking` → `spawn_blocking` |
| `src-tauri/src/engine.rs` | 纯 Rust：`count_text_stats`、`normalize_markdown`、`extract_source_headings`、可见正文提取、`analyze_source` |
| `src-tauri/src/fs_ops.rs` | 解码、换行归一、路径、扩展名、错误映射、读取、原子写与单测 |
| `src-tauri/src/events.rs` / `close_state.rs` / `startup.rs` / `url_policy.rs` | 窗口事件、强制关闭标志、启动参数筛选、外部链接白名单 |
| `src-tauri/tauri.conf.json` + `tauri.{macos,linux}.conf.json` | 基础 Windows 无边框 NSIS 配置；macOS 原生装饰 + Overlay 标题栏/系统交通灯 + ad-hoc app/dmg；Linux 原生装饰 + deb/appimage |
| `tests/` | Vitest：revision / theme / markdown / roundtrip / text / url / platform / packaging-config，共 105 项 |
| `scripts/e2e-check.mjs` / `visual-check.mjs` | 本机 Edge headless 端到端与视觉检查（Windows CI 阻塞门禁） |
| `packaging/` | 便携版 `使用说明.txt` 版本模板、`release-version.mjs` 版本一致性与 tag 校验；不提交二进制 |
| `docs/` | VitePress 使用文档站点、工程手册、截图；Pages 工作流构建 `docs/.vitepress/dist` |
| `.github/workflows/ci.yml` / `release.yml` / `pages.yml` | 四平台 CI 矩阵与 Windows E2E；标签/手动发布构建并上传各平台产物与统一校验和；文档构建与 GitHub Pages 部署 |

## 4. Rust 外壳与异步命令

### 4.1 应用初始化

`main.rs` 注册 `tauri_plugin_dialog::init()`、`CloseState::new()`、10 个命令与 `events::handle_window_event`。release 使用 `windows_subsystem = "windows"` 隐藏控制台；debug 保留控制台便于日志。`tauri.conf.json` 定义唯一主窗口 `main`：1180×800、最小 760×520、居中、无系统装饰、可缩放。未配置 `devUrl`，调试运行也内嵌 `dist/`，因此 `cargo test` / `cargo run` 前需 `npm run build` 让 Tauri 的 `generate_context!` 读取 `frontendDist`。

### 4.2 命令契约

所有重活命令声明为 `async fn`，经 `run_blocking` 调用 `tauri::async_runtime::spawn_blocking`，只 `await` JoinHandle，不跨 `.await` 持锁、不在窗口消息循环做 CPU/磁盘工作。JoinError 映射为中文错误。

| 命令 | 参数 → 返回 | 行为与错误 |
| --- | --- | --- |
| `count_text_stats` | `{ text } → { words, chars }` | 纯 Rust 统计；与 JS `countTextStats` 同口径 |
| `analyze_source` | `{ source } → { stats:{words,chars}, headings:[{level,text,line,pos}], normalized }` | 一次拉取解析 + 围栏标题扫描 + 规范化，不构建 ProseMirror；`pos` 为规范化换行后的 UTF-16 行首偏移 |
| `read_markdown_file` | `{ path } → { path, name, content }` | 校验路径 → 词法绝对化 → 编码识别/严格解码 → NUL 拒绝 → 换行归一；中文错误区分缺失、目录、权限/占用、非法编码 |
| `write_markdown_file` | `{ path, content } → 最终绝对路径` | 补扩展名/绝对化/目录检查/原子写，详见 4.4 |
| `open_external` | `{ url } → null` | `url_policy::validate_external_url` 后 `open::that_detached`；Windows 启用 `shellexecute-on-windows` 直接 `ShellExecuteExW`，不拼 shell |
| `get_startup_file` | `() → string \| null` | 取 `argv[1..]` 第一个非选项候选，不在 Rust 校验存在性 |
| `start_drag` / `minimize_window` / `toggle_maximize_window` | 窗口操作 | 自绘标题栏拖动、最小化、最大化/还原并返回切换结果 |
| `force_close` | 窗口 + AppHandle + CloseState | 置强制标志后关闭；`close()` 失败退回 `destroy()` 再退回 `app.exit(0)`，避免关闭死循环 |

### 4.3 窗口事件与关闭状态机

- Rust `CloseState { force_close_requested: AtomicBool }` 初始为 false，`CloseRequested` 时 `should_intercept_close()` 为真则 `api.prevent_close()` 并 emit `app-close-requested`。
- 前端 `requestClose()` 以防重入标志进入：关闭已打开模态/菜单；若脏，询问 **保存 / 不保存 / 取消**；取消或保存失败返回；保存成功或不保存调用 `desktop.forceClose()`。
- `force_close` 将标志置 true 并再次关闭窗口，新 `CloseRequested` 放行直接退出。标志无需复位，因为置位意味着本次应用生命周期结束。
- `WindowEvent::Resized` 后读取 `is_maximized()` 并 emit `window-maximized`，前端更新按钮图标、标签与 `data-state`。emit 失败只记录 stderr。
- 标题栏/菜单退出走同一前端确认流程；浏览器预览下 `isTauri` 为假，不监听原生事件，只提示预览限制。

### 4.4 编码、路径与原子写

**读取解码顺序**：UTF-8 BOM → 去 BOM 严格 UTF-8；UTF-32 BOM → 明确不支持；UTF-16 LE/BE BOM → 严格解码并拒绝奇数长度/孤立代理；无 BOM → 严格 UTF-8；解码后含 NUL → 拒绝为二进制/缺少 BOM。随后 CRLF 与单独 CR 归一为 LF，空文件合法为空串。不自动创建父目录。

**路径**：`absolutize` 以当前工作目录补全相对路径，只做词法 `.`/`..` 规范化、不解析符号链接，不引入 Windows `\\?\` 展示前缀。`ensure_markdown_extension`：已有非空扩展名保留（含 `.txt`、`archive.tar.gz`），没有扩展名补 `.md`；结尾点不算扩展名（`notes.` → `notes.md`），点文件 `.gitignore` → `.gitignore.md`；无文件名校验拒绝。

**错误映射**：Windows 原始错误码 32/33（占用）、112/39（磁盘满）、123（路径格式）、206（过长）映射位于 `cfg(windows)`；其他平台回退系统错误文本，避免把 Unix errno 32 `EPIPE` 误判为占用。Windows 只读目标提前返回中文错误，保持原文件不变。

**原子写 `fs_ops::write_markdown`**：

1. 校验路径、补扩展名、词法绝对化；拒绝目录目标；读取已有目标权限（Windows 只读提前拒绝）。若目标是符号链接，先 `canonicalize` 解析到真实目标：临时文件建在真实目标目录、原子替换真实文件，链接本身保留并继续指向更新后的内容；悬空链接返回中文错误，不静默销毁。
2. 在目标同目录以 `OpenOptions::create_new` 独占创建 `.lullquill-{pid}-{sequence}-{nanos}.tmp`；命名冲突最多重试 64 次，错误不泄露内部临时路径。
3. `write_all` 全部 UTF-8 字节（无 BOM、不改换行），尽力沿用已有基本权限，`sync_all` 落盘。
4. 关闭句柄后 `fs::rename` 原子替换（Unix `rename`；Windows `MoveFileExW(MOVEFILE_REPLACE_EXISTING)`）。Unix 再尽力 `fsync` 父目录。
5. 任一步失败关闭并删除临时文件，按用户目标路径返回中文错误；**永不回退到直接截断目标**。

边界：不复制 ACL/所有主/xattr；符号链接保留且更新真实目标，硬链接会被新文件替换而解除链接关系；进程强杀可能残留 `.lullquill-*.tmp`，正式文件仍是完整旧版本。`read_markdown` / `write_markdown` 同步签名保留供单测与阻塞池调用。

## 5. Markdown 编辑、序列化与规范化

### 5.1 TipTap 扩展装配

`createEditorExtensions({ baseDir })` 每次挂载创建：`StarterKit`（关闭内置 codeBlock/underline/link，标题级别 1–6）、自定义 `MarkdownLink`（`openOnClick:false`、`autolink`、`linkOnPaste`、安全 `isAllowedUri`、自定义 `renderMarkdown`）、`CodeBlockLowlight`（lowlight `common` 语言集、Tab 缩进 2 空格、三连 Enter/向下箭头退出）、`TableKit`（可对齐、不可拖拽列宽、wrapper）、`TaskList` + 自定义 `TaskItemWithoutBuiltInRule`、`ResolvedImage`（相对路径显示用 asset URL、写回保留原始相对路径）、`Placeholder`、`Markdown`（2 空格缩进）与优先级 1000 的 `TaskInputRule`。

### 5.2 规范化与往返边界

`normalizeMarkdown`（TS 与 Rust `engine::normalize_markdown` 双实现并有差分/单测）是保存、源码模式与兼容比较的统一出口：

1. 非字符串/空串返回 `''`；CRLF、单独 CR 归 LF；仅空白（按 ECMAScript `\s`）归空串。
2. 围栏感知：最多 3 个前导空格，反引号或波浪线 ≥3；反引号 info string 不能含反引号；闭合须同字符、长度 ≥ 开启且后仅空白。
3. 围栏外删除首尾空行、连续空行折叠为一个；TipTap `&nbsp;`/U+00A0 占位行按空行处理。
4. 围栏内保留空行、缩进、尾随空格；未闭合围栏保留内部行但清理文件末尾多余空行。
5. 非空输出恰好一个 LF 结尾；幂等。表格序列化会按列宽对齐填充；链接/图片目标把空格编码为 `%20`、制表符 `%09`，不平衡括号与尖括号编码，标题引号/反斜杠转义。不支持 HTML 被忽略或降级，不保证字节级保留原排版。

### 5.3 任务输入规则与粘贴

- `TaskInputRule` 匹配 `^\s*\[([ xX]?)\]\s$`：普通列表项内命中时把该列表各项重建为任务列表并删除标记；已在任务项内只切换当前项 `checked`；普通段落替换为任务列表 → 任务项 → 空段落。删除标记后的位置均基于新文档解析，覆盖 `- [ ] `、`1. [x] `、已有任务项切换与嵌套。
- `handlePaste`：有富文本 HTML 交默认管线；纯文本用 `looksLikeMarkdown` 强信号分类，解析为空或异常回退；单行行内 Markdown 插入当前段落的行内节点，其余块级插入。

### 5.4 统计口径与源码分析

- `countTextStats`（TS）与 `engine::count_text_stats`（Rust）口径：Han/Hiragana/Katakana/Hangul 每个码点一词；连续 Latin 脚本字母或 Unicode 数字（`\p{N}` / `char::is_numeric`）一词；其余字符切断连续段且不成词；`chars` 统计非空白码点。Rust 差异单测覆盖 JS `\s`（含 FEFF 不含 NEL）、`〇` 等 Han 数字分支优先级。
- Rust `visible_markdown_text` 用 `pulldown-cmark` 启用 tables/strikethrough/tasklists：收集 Text/Code（含代码块内容），跳过图片整个子树但像编辑器叶子节点一样在图片位置注入空白，避免相邻词粘连；HTML、任务标记与脚注引用不作为原生文本；换行/分隔线为空白，块与单元格边界注入空白。随后统计可见正文。含原始 HTML/注释、`<br>`、自动链接或仅含任务标记的空列表项等富文本特有写法时，TipTap 解析出的可见文本与简化事件流不同；`app.ts` 的 `needsRichSourceStats` 对这类源码用 TipTap `parse → doc.textBetween` 取可见文本再统计，outline/规范化仍用 Rust，保证两种模式字数一致。Unicode 数据表版本与浏览器 ICU 也可能存在极少数新码点差异。
- Rust `extract_source_headings` 是 TS 版本的围栏感知移植：识别最多 3 空格缩进的 ATX 标题，裁剪可选关闭 `#` 与首尾空白，记录 0 起始行号与行首 UTF-16 码元偏移。
- WYSIWYG 大纲始终来自 ProseMirror `doc.descendants` 的 `heading` 节点（`pos` 为该节点前的文档位置），因为点击定位需要编辑器坐标。

## 6. 前端状态、修订号与保存

### 6.1 文档状态与字段

`DocumentState`：`path`、`title`、`baselineMarkdown`（最近打开/保存的规范化 Markdown）、`isDirty`、`mode`（`wysiwyg`/`source`）、`outlineOpen`、`isMaximized`、`stats`、`revision`（每次内容变更递增的修订号，亦用于作废陈旧异步结果）、`savedRevision`（最近一次保存所捕获的修订，供调试）。控制器另有 `sourceText`、`sourceBaselineRaw`、`revisions: RevisionTracker`、去抖定时器/代数、`headings`、`sourceHeadings`、大纲签名/活动项/滚动锁、`savePromise`、关闭标志、rAF、事件清理器等。

### 6.2 修订号与不可变节点指纹

`RevisionTracker`：

- `fingerprint(node)` 使用 `WeakMap<Node, number>` 缓存。指纹混合节点类型名、按键排序稳定的 attrs（递归处理数组/对象）、marks、文本（文本节点）或子节点指纹；采用 32 位 FNV-1a 风格混合与最终雪崩。ProseMirror 不可变且结构共享，编辑只创建变更块及祖先的新节点，未变更子树直接命中缓存。
- `markSaved(doc)` 记住基线不可变快照与指纹。`isDirty(doc)` 先比较指纹：不同则一定脏；相同则用 `structurallyEqual` 精确确认（比较类型名、文本、attrs、marks、子节点；不依赖对象身份，因此源码模式重挂载的新 Editor schema 也能正确比较）。哈希碰撞最多触发一次精确比较，不会假干净。
- 典型节点只增少量重新计算；普通按键不调用 `editor.getMarkdown()`、`normalizeMarkdown` 或全篇大纲/纯文本遍历。`tests/revision.test.ts` 验证编辑脏、撤销回干净、保存快照不可变、属性/marks 变化与跨 Editor 等价。

### 6.3 加载、保存与并发编辑

- `loadDocument({path,title,markdown})`：取消待处理分析、关闭菜单、切回 WYSIWYG、规范化后挂载编辑器；`baselineMarkdown = normalize(editor.getMarkdown())`；`revisions.markSaved(editor.state.doc)`；`revision = savedRevision = 0`；清空源码框、滚动归零；`syncFromEditor()` 立即计算初始统计/大纲/干净状态并聚焦。
- `saveDocument(forceDialog)`：`savePromise` 去重。非 Tauri 提示并返回 false。捕获文档会话代数 `documentGeneration`、`savingInSource`、`capturedRevision`、`sourceSnapshot` 或 `richSnapshot`（不可变 ProseMirror 文档）与提交的 `markdown`；必要时原生保存对话框。`desktop.writeMarkdownFile` 成功后，若会话代数已变化（写盘期间新建/打开了另一份文档，旧文档被确认放弃或替换），旧保存只在后台完成并提示，不触碰新文档的 `path/title/baselineMarkdown`/源码基线；代数相同才更新这些字段与 `savedRevision`。基线文档为 `richSnapshot` 或由已保存 Markdown 解析出的节点，标记保存；`sourceBaselineRaw` 更新为保存时的原始源码或规范 Markdown。若写盘期间仅继续编辑或切换模式（同一会话），重新按当前模式判脏；源码发生并发变更则保守标脏并安排一次立即规范化比较。失败时只 toast，不修改基线/路径。
- 保存进行中再次触发保存复用同一 Promise；期间的新编辑在写盘完成后保持未保存。

### 6.4 源码模式与派生分析时序

- 进入源码：取消待处理分析；`sourceText = normalize(editor.getMarkdown())`；`sourceBaselineRaw = baselineMarkdown`；两边均规范化可直接比较得到脏状态；同步初始统计（TS）与源码标题并聚焦。切出：取消分析、`normalize(sourceText)`、切回并重建编辑器、清空源码状态、`syncFromEditor()`。
- WYSIWYG `handleEditorUpdate` 仅修订号 +1、`revisions.isDirty`、渲染标题/状态栏、安排 120 ms 去抖。到期 `runRichAnalysis` 取捕获文档的可见纯文本与标题位置：Tauri 下 `await desktop.countTextStats(plain)`，失败或非 Tauri 回退 TS `countTextStats`；若代数、模式、编辑器身份或修订号已变化则丢弃；否则应用统计/大纲并刷新活动项。
- 源码 `handleSourceInput` 仅更新 `sourceText`、修订号 +1、`isDirty = sourceBaselineRaw===null || sourceText!==sourceBaselineRaw`、渲染标题/状态栏、安排 140 ms 去抖。到期 `analyzeSourceText(raw)`：Tauri 调 `desktop.analyzeSource(raw)` 映射为 `{stats,headings,normalized}`，失败/非 Tauri 回退 TS `sourcePlainText`（TipTap 解析取可见文本）+ `extractSourceHeadings` + `normalizeMarkdown`。返回后校验代数/模式/修订号/原文，再应用 `isDirty = normalized !== baselineMarkdown` 并刷新。
- 大纲 DOM 仅签名变化时重建；活动标题优先跟随光标所在标题，若滚出可视区则按阅读线或 textarea 滚动/光标行更新，`outlineLockUntil` 抑制点击平滑滚动期间抢焦。切换模式不保留 TipTap 撤销历史。

### 6.5 表格工具条、菜单与快捷键

- 表格工具条仅在 WYSIWYG 选区祖先含 `table` 时显示，经 rAF 合并选区/更新/滚动/resize；`nodeDOM` 找表格/`.tableWrapper` 定位，先隐藏测量再在下方/上方翻转、夹在编辑区与窗口边界；`mousedown` 阻止默认以保留选区；行/列仅一个时禁用删除。
- 菜单数据声明在 `menus.ts`，`menubar.ts` 管打开/悬停切换/方向键/Home/End/Esc/外部点击/失焦/缩放关闭与焦点恢复。对话框用 shadcn Dialog，`ModalHost` 通过 `flushSync` 让 `isOpen/close` 对控制器同步；记录打开前焦点及菜单项被卸载时的最近稳定焦点，关闭时恢复，输入校验仍同步走 `normalizeLinkHref` / `normalizeImageSrc`。
- 全局快捷键在 window 捕获阶段、`event.code` 布局无关；跳过输入法组合（`isComposing`/`keyCode 229`）、模态或菜单打开状态；`Ctrl/Cmd` 均可用；`Ctrl+P` 被阻止打开打印；源码 textarea 保留原生剪贴板/撤销；`Alt+Shift+5` 删除线仅富文本。React 菜单与 Toast 的键盘交互由 Radix/Sonner 提供并接入同一控制器。

## 7. 主题令牌与组件系统

### 7.1 三层契约

- **Layer 1** `--lq-raw-<theme>-*`：原始色板/字体等值，仅主题块内部使用。
- **Layer 2** `--lq-*`：`src/styles/tokens.css` 中每个 `[data-theme]` 块必须定义 112 项语义令牌，覆盖画布/表面、文字层级、反色、边框、强调/链接/选区/焦点、危险/成功/注意/窗口关闭/Toast 图标、表单与按钮、编辑器/代码/表格/滚动条、语法高亮、阴影/遮罩、编辑器与源码字体度量。布局半径与时长在 `:root` 共享。
- **Layer 3** `src/index.css` 的 `@theme inline`：把语义令牌映射为 Tailwind/shadcn 槽位（`--color-background`、`foreground`、`popover`、`primary`、`muted`、`accent`、`border`、`input`、`ring` 等）与 `bg-lq-*` 工具类。`inline` 保留 `var()` 引用，切换主题无需重建 CSS；旧 `--accent` 与 shadcn `--accent` 的语义冲突通过 `--lq-` 前缀消解（shadcn accent 为安静悬停面，品牌动作色映射 primary）。

### 7.2 主题运行时与组件

- `themes.ts`：`THEMES` 三套元数据（`github-light`、`github-dark`、`paper`）、`REQUIRED_THEME_TOKENS`、`normalizeThemeId/readStoredTheme/writeStoredTheme`、`applyTheme/initTheme/setTheme`、`useTheme`（`useSyncExternalStore`）。为防止已保存深色/暖纸时首屏闪现默认浅色，`index.html` 在样式与入口模块之前加载同源阻塞式小脚本 `public/theme-init.js`：它只含三个合法主题的校验与映射，在首次绘制前设置 `data-theme`、`.dark`、`color-scheme` 与 `theme-color`，不内联脚本、不使用 eval，符合 `script-src 'self'`。随后 `main.ts` 的 `initTheme()` 读取同一存储并建立运行时订阅；存储不可用/损坏同样安全回落默认。`tests/theme.test.ts`（30 项）校验令牌完整且各主题一致、`var()` 可解析、文字/背景对比度（含深色/暖纸 faint 在 surface/hover/active 及 on-danger）、元数据、存储回退/异常、DOM 应用、订阅。
- React 岛由 `createRoot` 挂载到 `#modal-root`、`#theme-menu-root`、`#toaster-root`。`dialog.tsx`/`dropdown-menu.tsx`/`input.tsx`/`label.tsx`/`button.tsx`/`sonner.tsx` 基于 Radix 原语并改写为消费令牌；`sonner.tsx` 用 `useTheme` 而非 next-themes，并定制底部居中定位与短淡入。`toaster.tsx` 维护单个 Sonner 槽与 `idle/active/closing` 状态机：可见期间复用同一 id 原位更新并重置自有定时器（success/info 2400 ms、error 4000 ms）；到期调用 `toast.dismiss` 后等待旧节点真正离开 DOM（MutationObserver，约 200 ms），退场窗口内到达的新通知只保留最新一条，待旧节点移除后重新呈现并获得完整生命周期，避免对已标记移除的 id 更新导致新通知不可见。窄屏（≤700px）保留紧凑的图标主题触发按钮与完整 aria-label，不再隐藏唯一切换入口。
- 旧式浮层 CSS 置于 Tailwind `legacy` 层（晚于 preflight、早于 utilities），使原生壳层样式稳定且 React 组件可用 utilities 覆盖；`src/styles/overlays.css` 仍为令牌化对话框/按钮/表单视觉提供基础。字体使用跨平台系统栈，不打包远程字体或 Geist。

### 7.3 扩展主题与控件

新增主题：在 `tokens.css` 加完整 `[data-theme='id']` 块（原始色板 + 全部语义令牌 + 正确 `color-scheme`）→ 在 `themes.ts` 注册元数据 → `npm test` 的契约/对比度测试 → 在浅/深/窄屏视觉检查。新增通用控件：`npx shadcn@latest add …` 生成到 `src/components/ui/`，只用语义工具类或令牌，不读取主题名做条件分支，保持键盘可达、焦点可见、尊重减少动效；文档内容永远以 React 文本节点渲染，不向 `innerHTML` 注入 Markdown。

## 8. 安全模型

| 层次 | 实现与贡献者注意 |
| --- | --- |
| 内容安全策略 | `default-src 'self'`、`script-src 'self'`、`style-src 'self' 'unsafe-inline'`（内联样式用于主题色板与表格列宽等）、`font-src 'self' data:`、`connect-src 'self' ipc: http://ipc.localhost http://asset.localhost`、`object-src 'none'`、`base-uri 'self'`、`frame-src 'none'`；`img-src` 允许 self/data/blob/asset/https/http。不要加入 `unsafe-eval`、远程脚本或任意 connect-src；不引入远程字体/内联启动脚本 |
| Tauri capabilities | 仅主窗口 `core:default` 与 `dialog:default`；不添加 shell、通配 fs、HTTP 等插件权限。新命令须评估输入信任边界 |
| 外部链接 | 前端 `isExternalOpenableUrl` 仅放行无空白 `http(s)://` / `mailto:`；Rust `validate_external_url` 再次校验，拒绝控制字符/其他协议后交给系统默认程序，不拼 shell |
| 编辑器链接与图片 | `isSafeEditorHref` 允许安全协议与相对目标；`normalizeImageSrc` 拒绝非图片 data URI 与危险 scheme；相对图片 asset URL 只在 Tauri 且存在 baseDir 时显示，写回保留原始相对路径 |
| Markdown 与 React | Markdown 视为不可信，仅进入受限 schema；React 默认转义文本，不再用 `bodyHtml/footerHtml` 注入模态内容；不启用原始 HTML 节点或 `dangerouslySetInnerHTML` |
| 文件 I/O | 命令以当前用户权限操作调用方给出的路径，无目录白名单/OS 沙箱；不自动执行文档内容；保持错误文本不泄露无关信息；原子写临时文件独占创建、失败清理 |
| 其他 | 原生对话框仅便利过滤不是边界；二进制未签名、SHA-256 校验；依赖锁文件、Dependabot、只读 CI；仓库、Issue、日志、截图不暴露 secrets、个人路径或真实文档 |

安全报告渠道与支持范围见 [`SECURITY.md`](../SECURITY.md)。

## 9. 性能设计与实测

### 9.1 成本模型

- **键入 WYSIWYG**：O(变更块大小 + 祖先分支 + 顶层子节点数) 的指纹混合，无 Markdown 序列化、无整篇正则规范化。32 位指纹缓存于 WeakMap，旧节点可被 GC。
- **富文本派生**：每段停顿一次 O(n) 提取可见纯文本/标题 + 桌面端 Rust O(n) 统计；异步过期丢弃，不阻塞键入。
- **源码键入**：同步路径仅字符串赋值/复制与修订号/脏标记；桌面端每段停顿 Rust O(n) 拉取可见正文 + 行扫描 + 规范化一次；浏览器回退 TipTap 解析一次（比逐键重解析显著轻）。
- **保存**：写入时有序列化与编码一次 O(n)；Rust 阻塞线程池写临时文件、fsync、rename，窗口可继续响应。
- **UI 壳层**：表格工具条 rAF 合并；大纲 DOM 按签名重建；主题切换纯 CSS 变量；菜单/大纲滚动仅在必要时测量。
- **前端包体与按需拆包**：入口仍含 React、编辑器与首屏壳层，但重型浮层已拆为独立异步 chunk：`dialogs` 首次打开时才请求（加载失败 toast 并中止新建/关闭，不丢脏文档；过期文档快照不应用）；`theme-menu`（Radix DropdownMenu + 共享 Radix 运行时）在首屏后微任务异步水合；`toaster-runtime`（Sonner）通过 `requestIdleCallback`/`setTimeout` 空闲加载，若通知先到则立即请求并在挂载后显示最新一条完整时长。入口 JS Vite 报告 1,173.55 → 993.09 kB raw（gzip 369.56 → 309.91 kB，-16.14%），CSS 77.39 → 77.66 kB；异步 chunk raw 合计约 186 kB、gzip 约 64 kB，全部 JS 因独立 gzip 流总计约 +4 kB。TipTap/ProseMirror 未拆包；全量 React 重写自绘桌面壳层没有必要，保持原生 TS + 令牌化 CSS。

### 9.2 本地微基准

Windows Edge headless、Vite 开发服务、约 3.9 万字符 Markdown / 640 个顶层块 / 16,735 初始词：

| 指标 | 全量同步路径 | 当前架构 | 改善 |
| --- | --- | --- | --- |
| WYSIWYG 连续插入 30 次（同步处理） | 7.04 ms/次，`getMarkdown` 30 次 | 0.76 ms/次，`getMarkdown` 0 次 | 约 9.3× |
| 源码 textarea 连续派发 15 次 input | 26.68 ms/次 | 0.72 ms/次（去抖后统一分析） | 约 37× |
| 稳定后统计 | 16,768 词 / 24,166 字符；大纲 200 | 16,768 词 / 24,166 字符；大纲 200 | 结果一致 |

基准只统计同步事件处理耗时，不含绘制、浏览器合成与桌面 IPC；绝对值随机器与文档形状变化，可用 `scripts/e2e-check.mjs` 与 cargo 测试复验正确性。浏览器 E2E 走 TS 回退，原生 Rust 路径由 `cargo test` 覆盖。

## 10. 扩展指南

| 想改什么 | 主要位置 | 还必须检查 |
| --- | --- | --- |
| 新增 Markdown 节点/标记或扩展 | `src/editor/extensions.ts`；必要时 `src/styles/editor.css` 令牌排版 | `@tiptap/markdown` 解析/序列化；未知标记需自定义规则并保持 URL 安全编码；`tests/roundtrip.test.ts` 加往返；更新 TS 规范化与 Rust `engine.rs` 双实现及差分测试；更新使用文档/CHANGELOG（若影响格式） |
| 新增输入规则 | `extensions.ts` 的 `InputRule`/`Extension` 或 `markdown.ts` 纯函数 | 输入法组合、嵌套优先级、撤销单事务、选区落点；`scripts/e2e-check.mjs` 真实键入；Vitest 纯规则 |
| 新增/调整 Rust 命令 | `engine.rs` 或新纯模块 + `commands.rs` 薄包装 + `main.rs` 注册 + `bridge.ts` 类型 | 输入校验、中文错误、`spawn_blocking`、无跨 await 锁；契约序列化测试；安全边界与 capability；更新本节与 `docs/TESTING.md` |
| 新增主题 | `src/styles/tokens.css` + `src/lib/themes.ts` | 全部 112 语义令牌、`color-scheme`、对比度、`tests/theme.test.ts`、三主题截图与 640px 窄屏 |
| 新增/调整 shadcn 控件 | `npx shadcn@latest add …` → `src/components/ui/`，React 岛在 `src/ui/` | 只用语义令牌；Radix/Sonner 焦点与键盘；CSP 不引入内联脚本；E2E 保留旧 `data-action`/id/类契约或同步更新测试；更新本文 7 节 |
| 新增菜单项/对话框 | `ui/menus.ts`、`app.ts` 菜单分发、`ui/dialogs.tsx` | 源码模式禁用、`aria-checked`、焦点恢复、快捷键表、E2E |
| 新增/调整快捷键 | `app.ts onGlobalKeyDown`、`menus.ts` | 避开原生 textarea 组合、输入法、菜单/模态打开状态；`event.code`；更新快捷键表与 E2E |
| 调整编码/路径/错误/原子写 | `src-tauri/src/fs_ops.rs` 与单测；`lib/url.ts` 默认名辅助 | 更新架构 4.4、README 限制、CHANGELOG；真实临时目录读写、Windows 只读/占用与 Unix errno cfg、无残留临时文件；不要用直接截断替代原子路径 |
| 调整链接/图片/安全 | `url_policy.rs`、`lib/url.ts`、`app.ts`、`tauri.conf.json`、`capabilities/default.json` | 先写威胁模型；前后端规则一致；放宽 CSP/协议需安全评估与反例测试；更新 SECURITY/README |
| 更新使用文档/站点 | `README*.md`、`docs/index.md`、`docs/guide/*`、`docs/public/*`、`docs/.vitepress/*` | `npm run build --prefix docs`；本地 `npm run preview --prefix docs`；Pages 工作流用 `/Lullquill/` base；文章只描述当前项目事实，截图不含个人路径或内部信息 |
| 发布新版本 | `package.json`/lock、Cargo.toml/lock、tauri.conf.json、关于版本、CHANGELOG、README/TESTING/RELEASE | 推送 `vX.Y.Z` 标签或手动触发 `.github/workflows/release.yml`：版本一致性校验、四平台原生构建、统一 SHA-256、Release 上传；Pages 自动部署；仍需在各目标物理机做体验验收 |

每次提交前至少运行：

```powershell
npm run build
npm test
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
```

涉及真实交互时启动 `npm run dev` 后运行 `node scripts/e2e-check.mjs`；涉及文档站点时运行 `npm run build --prefix docs`。发布构建与验收步骤见 [`RELEASE.md`](RELEASE.md)，测试分层与排查见 [`TESTING.md`](TESTING.md)。
