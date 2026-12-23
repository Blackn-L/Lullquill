# Lullquill 架构说明

本文面向希望理解或修改 Lullquill 的贡献者，描述 v0.1.0 的实际实现：Rust + Tauri 2.13 的桌面外壳如何与 TypeScript + TipTap 3 的编辑前端协作，以及关闭流程、文件读写、Markdown 规范化、相对图片、安全边界与扩展时需要注意的事项。

> 文档描述实现，不替代代码。若文档与代码不一致，以 `src/`、`src-tauri/src/` 与测试为准，并欢迎提交文档修正。

## 1. 设计原则与边界

- **本地优先、单窗口单文档**：没有账号、云同步、遥测或远程服务；一个窗口同时只编辑一份文档。
- **Rust 负责外壳，TypeScript 负责写作体验**：Rust 不实现 Markdown 富文本编辑器；它负责窗口、原生对话框插件、字节与编码、文件读写、外部链接白名单、启动参数与窗口事件。TipTap / ProseMirror 负责文档模型、输入规则、粘贴、序列化、高亮与表格。**这不是纯 Rust GUI，也不是 React / Vue 应用。**
- **边界处使用规范化 Markdown**：所见即所得模式下 ProseMirror 文档是工作态；进入源码模式、判断未保存、保存和加载时，都通过 `@tiptap/markdown` 与 `normalizeMarkdown` 转成规范化文本。
- **最小权限与纵深防御**：CSP 限制可加载资源，Tauri capabilities 只授予主窗口核心默认能力与 dialog 插件；外部链接在前端预检后，Rust 再独立校验一次，且不经过 shell。
- **克制范围**：只有 GitHub 浅色主题；不含导出、查找替换、自动保存、拖放打开、图片上传、公式/Mermaid、插件或 macOS/Linux 包。扩展前先确认仍符合范围。

## 2. 分层与数据流

逻辑上分为 WebView2 前端层与 Tauri/Rust 宿主层。实际进程由 Tauri 与 WebView2 Runtime 管理，二者通过 Tauri IPC（`invoke` 命令与 Rust `emit` 事件）通信；下图是职责分层而非严格的 OS 进程图。

```mermaid
flowchart TB
  subgraph Web["WebView2 前端层：src/，TypeScript"]
    UI["原生 TypeScript UI<br/>标题栏 / 菜单 / 大纲 / 状态栏 / 模态框 / toast"]
    App["应用控制器<br/>src/app.ts"]
    Editor["编辑内核<br/>TipTap 3 / ProseMirror<br/>src/editor/"]
    Lib["纯函数库<br/>src/lib/"]
    Bridge["桌面桥接<br/>src/bridge.ts"]
    UI --> App
    App <--> Editor
    App --> Lib
    Editor --> Lib
    App --> Bridge
  end

  subgraph Native["Tauri / Rust 宿主层：src-tauri/，Rust"]
    Cmd["自定义 Tauri 命令<br/>commands.rs"]
    Events["窗口事件与关闭状态<br/>events.rs / close_state.rs"]
    FS["文件编解码与读写<br/>fs_ops.rs"]
    URL["外部链接白名单<br/>url_policy.rs"]
    Startup["启动参数筛选<br/>startup.rs"]
    Win["窗口 API<br/>拖动 / 最小化 / 最大化 / 关闭"]
    Dialog["dialog 插件"]
  end

  OS["Windows<br/>文件系统 / 原生对话框 / 默认浏览器与邮件客户端"]

  Bridge -->|"invoke(command, args)"| Cmd
  Bridge -->|"open / save"| Dialog
  Events -->|"emit：app-close-requested / window-maximized"| Bridge
  Cmd --> FS
  Cmd --> URL
  Cmd --> Startup
  Cmd --> Win
  Events --> Win
  Dialog --> OS
  FS --> OS
  URL --> OS
```

典型数据流：

| 场景 | 路径 |
| --- | --- |
| 键入 Markdown | 键盘事件 → TipTap 输入规则 / ProseMirror 事务 → `onUpdate` → 序列化为 Markdown → 规范化 → 重新计算未保存状态、字数、大纲 → 更新标题栏、状态栏、表格工具条 |
| 保存 | `Ctrl+S` / 菜单 → `saveDocument()` → 如有需要调用原生保存对话框 → `invoke('write_markdown_file')` → `fs_ops::write_markdown` 写盘并返回最终路径 → 更新 `path`、`title`、`baselineMarkdown`，重新判断 dirty |
| 打开 | `Ctrl+O` → 未保存确认 → `dialog.open` 取路径 → `invoke('read_markdown_file')` → Rust 解码并归一换行 → `loadDocument()` 重新挂载编辑器并建立基线 |
| 系统关闭 | `CloseRequested` → Rust `prevent_close()` 并 `emit('app-close-requested')` → 前端 `requestClose()` → 必要时确认/保存 → `invoke('force_close')` → Rust 置强制标志并再次关闭窗口 → 本次请求放行 |
| 打开外部链接 | `Ctrl+单击` → 前端 `isExternalOpenableUrl` → `invoke('open_external')` → Rust `validate_external_url` → `ShellExecuteExW`（分离调用） |

## 3. 目录职责

| 路径 | 职责 |
| --- | --- |
| `src/main.ts` | 导入样式，挂载应用控制器到 `#app` |
| `src/app.ts` | 应用状态机与总控：界面骨架、事件绑定、文档生命周期、保存/打开/新建/退出、关闭流程、源码模式、大纲、字数、链接/图片命令、表格工具条、菜单动作分发、全局快捷键、toast、仅开发环境的调试 API |
| `src/bridge.ts` | `desktop` 门面：检测 Tauri 运行环境，封装 `invoke`、事件监听与原生打开/保存对话框，统一错误文本 |
| `src/editor/extensions.ts` | TipTap 扩展装配、自定义链接/图片 Markdown 序列化、相对图片 asset 解析、任务输入规则 |
| `src/editor/paste.ts` | 剪贴板纯文本 Markdown 的分类与插入；失败时回退默认粘贴 |
| `src/lib/markdown.ts` | `normalizeMarkdown`、`looksLikeMarkdown`、`isInlineOnlyMarkdown`、源码大纲 `extractSourceHeadings` 等纯函数 |
| `src/lib/text.ts` | 字数/字符统计与状态栏文本 |
| `src/lib/url.ts` | 链接/图片地址规范化、Markdown 目标格式化、编辑器与外部打开安全判断、保存默认文件名与路径辅助 |
| `src/lib/welcome.ts` | 首次启动的可编辑欢迎文档 |
| `src/lib/icons.ts` | 内联 SVG 图标与品牌标识 |
| `src/ui/menus.ts` | 六个菜单的声明式定义与快捷键速查数据 |
| `src/ui/menubar.ts` | 桌面风格菜单栏：点击/悬停切换、方向键/Home/End、Esc、点击外部/失焦/缩放关闭、焦点管理 |
| `src/ui/modal.ts` | 单活动模态框宿主：焦点陷阱、初始焦点、Esc/遮罩关闭、焦点恢复 |
| `src/ui/dialogs.ts` | 未保存确认、链接编辑、插入图片、快捷键速查、关于对话框 |
| `src/styles/` | `base.css`（设计变量与基础）、`shell.css`（标题栏/菜单/状态栏/大纲/工具条/响应式）、`editor.css`（GitHub 排版与代码配色）、`highlight.css`（预留高亮作用域）、`overlays.css`（模态框/按钮/toast） |
| `src-tauri/src/main.rs` | 初始化 Tauri 应用、dialog 插件、`CloseState`、命令注册与窗口事件处理器 |
| `src-tauri/src/commands.rs` | 8 个 `#[tauri::command]` 包装，委托给纯逻辑模块 |
| `src-tauri/src/fs_ops.rs` | 解码、换行归一、词法路径规范化、扩展名补全、错误映射、读写实现与单元测试 |
| `src-tauri/src/url_policy.rs` | 外部链接白名单校验与单元测试 |
| `src-tauri/src/startup.rs` | 启动参数筛选与单元测试 |
| `src-tauri/src/events.rs` | `CloseRequested` / `Resized` 到前端事件的桥接 |
| `src-tauri/src/close_state.rs` | 原子布尔强制关闭标志与单元测试 |
| `src-tauri/capabilities/default.json` | 主窗口权限：`core:default`、`dialog:default` |
| `src-tauri/tauri.conf.json` | 窗口属性、CSP、asset protocol、打包配置；**没有 `devUrl`** |
| `tests/` | Vitest：规范化/粘贴识别/源码标题、编辑器往返、字数、URL 工具 |
| `scripts/e2e-check.mjs`、`scripts/visual-check.mjs` | 本机 Edge headless 端到端与视觉检查，不属于发布二进制 |
| `examples/示例文档.md`、`docs/screenshots/` | 示例内容与随仓库维护的正式截图 |
| `release/` | 本地分发产物暂存目录，被忽略，不进入 Git |

## 4. Rust 桌面外壳

### 4.1 应用初始化与窗口

`src-tauri/src/main.rs` 使用 `tauri::Builder`：

- 注册 `tauri_plugin_dialog::init()`，原生打开/保存由前端 `@tauri-apps/plugin-dialog` 调用。
- `.manage(CloseState::new())` 注入关闭状态。
- `.invoke_handler(generate_handler![...])` 只注册下文 8 个命令。
- `.on_window_event(events::handle_window_event)` 监听窗口事件。
- release 构建使用 `windows_subsystem = "windows"` 隐藏控制台；debug 构建保留控制台便于日志。

`tauri.conf.json` 定义唯一主窗口 `main`：1180×800、最小 760×520、居中、无系统装饰（`decorations: false`）、可缩放、白色背景。`frontendDist` 指向 `../dist`，`beforeBuildCommand` 为 `npm run build`。因为未配置 `devUrl`，`cargo run` 的 debug 构建也内嵌 `dist/`；修改前端后需要先重新 `npm run build`。`tauri::generate_context!` 在编译期读取 `dist/`，所以全新检出后直接 `cargo test` 可能失败，必须先构建前端。

### 4.2 Tauri 命令契约

| 命令 | Rust 签名要点 | 行为与返回值 | 主要错误 |
| --- | --- | --- | --- |
| `read_markdown_file` | `(path: String) -> Result<MarkdownFile, String>` | 校验路径 → 词法绝对化 → 解码 → 归一换行；返回 `{ path, name, content }`，`path` 为规范化绝对路径，`name` 为文件名（含扩展名） | 空路径/NUL、当前目录不可得、不存在、目录、无权限/被占用、非法编码、二进制内容；均为中文说明 |
| `write_markdown_file` | `(path: String, content: String) -> Result<String, String>` | 校验路径 → 无扩展名补 `.md` → 词法绝对化 → 直接以 UTF-8 无 BOM 写入；返回最终绝对路径 | 空路径/NUL、缺少文件名、目标是目录、父目录不存在、无权限/被占用、磁盘满、名称非法/过长 |
| `open_external` | `async (url: String) -> Result<(), String>` | 先经 `url_policy::validate_external_url`，再 `open::that_detached(target)`；Windows 启用 `shellexecute-on-windows`，直接 `ShellExecuteExW`，不拼命令行、不等待进程退出 | 空、控制字符、不支持的协议、格式错误、缺主机、空邮件目标、系统调用失败 |
| `get_startup_file` | `() -> Option<String>` | 读取 `std::env::args_os().skip(1)`，转字符串后交给 `startup::pick_startup_file`；无候选返回 `null` | 不在此处校验存在性；读取失败由前端 toast 展示 |
| `start_drag` | `(window: WebviewWindow) -> Result<(), String>` | 调用 `window.start_dragging()`；前端在自绘标题栏左键 `mousedown` 时触发，失败被静默忽略（best-effort） | Tauri 拖动失败信息 |
| `minimize_window` | `(window: WebviewWindow) -> Result<(), String>` | `window.minimize()` | 最小化失败 |
| `toggle_maximize_window` | `(window: WebviewWindow) -> Result<bool, String>` | 读取 `is_maximized()`，在 `unmaximize()` / `maximize()` 间切换，返回切换后的布尔状态 | 读取、还原或最大化失败 |
| `force_close` | `(window, app, State<CloseState>) -> Result<(), String>` | `request_force_close()` 置位后调用 `window.close()`；投递失败时退回 `window.destroy()`，再失败则 `app.exit(0)`；正常路径返回 `Ok(())` | 正常不向前端返回关闭失败；内部记录到 stderr |

`MarkdownFile` 使用 serde 序列化为前端 `bridge.ts` 的 `MarkdownFile` 接口。`bridge.ts` 对 `getStartupFile` 额外过滤空字符串，对 `writeMarkdownFile` 在异常空返回值时回退到传入路径。

### 4.3 窗口事件

| 事件名 | 方向 | 触发条件 | payload | 前端处理 |
| --- | --- | --- | --- | --- |
| `app-close-requested` | Rust → 前端 | `WindowEvent::CloseRequested` 且 `CloseState::should_intercept_close()` 为真；先 `api.prevent_close()` 再 `emit` | 无 | `requestClose()` 走未保存确认；仅 Tauri 环境监听 |
| `window-maximized` | Rust → 前端 | 每次 `WindowEvent::Resized` 后读取 `window.is_maximized()` | `bool` | `setMaximized()` 更新最大化/还原图标、`aria-label`、`title` 与 `data-state` |

`emit` 失败只在 stderr 记录，不会导致 panic。`Resized` 在最大化、还原和用户缩放时都会触发，前端以实际最大化状态为准。

### 4.4 关闭状态机

关闭流程跨 Rust 与前端，必须避免“拦截 → 确认 → 再拦截”的死循环。

```text
Rust: CloseState { force_close_requested: AtomicBool = false }
   │
   │  CloseRequested（Alt+F4、任务栏关闭、Window::close 等）
   │  should_intercept_close() == true
   ▼
prevent_close() + emit("app-close-requested")
   │
   ▼
前端 requestClose()（closeRequestActive 防重入）
   ├─ 关闭已打开的模态框/菜单
   ├─ 文档干净 ───────────────────────────────┐
   └─ 文档有未保存修改 → confirmUnsaved()      │
         ├─ cancel   → 返回，不调用 force_close │
         ├─ save     → saveDocument()           │
         │               ├─ 失败/取消 → 返回     │
         │               └─ 成功 ───────────────┤
         └─ discard  → 继续 ───────────────────┤
                                               ▼
                         desktop.forceClose() → invoke("force_close")
                                               │
Rust: request_force_close() 将标志置 true；window.close()
                                               │
                    新的 CloseRequested：should_intercept_close() == false
                                               │
                                               ▼
                                        窗口真正关闭
```

关键点：

- `Ctrl+Q`、菜单“退出”和自绘标题栏关闭按钮由前端直接调用 `requestClose()`；系统关闭（`Alt+F4`、任务栏等）由 Rust 拦截后发事件进入同一前端流程。
- `requestClose()` 的 `finally` 会复位 `closeRequestActive`，因此取消或保存失败后仍可再次关闭。重复关闭请求在流程进行中被忽略。
- 保存通过 `savePromise` 去重：写盘进行中再次触发保存会复用同一个 Promise。写盘期间文档若继续被编辑，写入完成后 `recomputeDirty()` 会重新比较当前内容与新基线，不会错误清除未保存状态。
- `CloseState` 没有“取消强制关闭”的复位方法：置位意味着本次应用生命周期即将结束。若 `window.close()` 投递失败，命令内部回退到 `destroy()` 或 `app.exit(0)`，不会让窗口卡在“无法再次关闭”的状态。
- 浏览器预览模式下 `desktop.isTauri` 为假：不监听 Rust 事件，`requestClose()` 只显示提示 toast，不会真正关闭页面。

### 4.5 文件编码、路径与错误策略

实现位于 `fs_ops.rs`，纯逻辑与文件 I/O 均不依赖 Tauri，便于单测。

**解码顺序**（`decode_markdown_bytes` → `decode_text`）：

1. 以 `EF BB BF` 开头：去掉 UTF-8 BOM，剩余字节严格 UTF-8 解码。
2. 以 UTF-32 LE/BE BOM 开头：明确返回“不支持该文件编码（例如 UTF-32）”。UTF-32 LE 的 BOM 以 UTF-16 LE BOM 开头，因此必须先判断 UTF-32。
3. 以 `FF FE` / `FE FF` 开头：去掉 BOM，按 UTF-16 LE/BE 解码；奇数字节或孤立代理项报错，合法代理对正常支持。
4. 无 BOM：严格 UTF-8；非法字节序列报错，不做有损替换。
5. 解码后若文本含 NUL（`\0`）：视为二进制或缺少 BOM 的 UTF-16，拒绝打开，避免把乱码当正文。

随后把 CRLF 与单独 CR 统一为 LF；已是 LF 的文本保持不变，Unicode 行分隔符等不替换。空文件是合法的空字符串。保存时 Rust 按传入文本原样以 UTF-8 无 BOM 写出，不追加换行；规范化由前端在保存前完成。

**路径策略**：

- 相对路径以进程当前工作目录补全为绝对路径；绝对路径保持绝对。二者都只做**词法**规范化：去掉 `.`、折叠 `..`、根目录的 `..` 不越界；不访问文件系统、不解析符号链接或 junction，因此不会引入 Windows `\\?\` 扩展前缀，结果适合展示与再次保存。
- 空路径或含 NUL 的路径被拒绝。
- `ensure_markdown_extension`：已有非空扩展名一律保留（如 `.md`、`.markdown`、`.txt`、`.MD`、`archive.tar.gz`）；没有扩展名时补 `.md`。结尾的点不算扩展名（`notes.` → `notes.md`）；点文件 `.gitignore` 没有扩展名，结果为 `.gitignore.md`。末尾是分隔符、`.`、`..` 等没有文件名的路径报错。
- 打开：`fs::metadata` 检查目标，目录明确拒绝；读取整个文件到内存。
- 保存：目标是目录时拒绝；**不会自动创建父目录**；直接 `fs::write` 覆盖/截断目标文件，不写临时文件再原子替换，也没有自动备份。写入失败时磁盘上的原文件可能已被截断，这是当前的数据可靠性边界。

**错误映射**：所有面向用户的错误为中文。读取区分不存在、目录、无权限、被占用（Windows 原始错误 32/33）；写入区分目标文件夹不存在、无权限/被占用、磁盘空间不足（112/39）、名称或路径格式无效（123）、路径过长（206），其余回退到系统错误文本。前端 `toErrorMessage()` 再统一 `invoke`/对话框拒绝原因并 toast。

## 5. Markdown 解析、序列化与规范化

### 5.1 编辑器扩展装配

`createEditorExtensions({ baseDir })` 每次挂载编辑器时创建：

| 扩展 / 配置 | 关键设置与目的 |
| --- | --- |
| `StarterKit` | `codeBlock: false`、`underline: false`、`heading.levels: [1..6]`、`link: false`；提供段落、标题、强调、列表、引用、分隔线、历史等基础能力，代码块与链接改用专用扩展 |
| `MarkdownLink`（继承 `Link`） | `openOnClick: false`、`enableClickSelection: false`、`autolink: true`、`linkOnPaste: true`、`markdownLinks: true`；`rel="noopener noreferrer nofollow"`、`target="_blank"`；`isAllowedUri` 接受安全编辑器地址或默认校验通过者；自定义 `renderMarkdown` |
| `CodeBlockLowlight` | lowlight 注册 `common` 语言集；`defaultLanguage: null`、`enableTabIndentation: true`、`tabSize: 2`、`exitOnTripleEnter: true`、`exitOnArrowDown: true` |
| `TableKit` | 表格节点 `resizable: false`、`lastColumnResizable: false`、`renderWrapper: true`、`allowTableNodeSelection: true`；支持表头、对齐与表格命令 |
| `TaskList` + `TaskItemWithoutBuiltInRule` | `nested: true`；移除 TaskItem 自带、假定已有任务列表的输入规则；复选框无障碍标签为“已完成/未完成：任务文本” |
| `ResolvedImage`（继承 `Image`） | `allowBase64: true`；自定义 `renderHTML` 解析相对路径，自定义 `renderMarkdown` 保留原始相对路径 |
| `Placeholder` | 空文档占位提示“开始写作，或直接粘贴 Markdown…” |
| `Markdown` | `indentation: { style: 'space', size: 2 }`，为解析与序列化提供 Markdown 支持 |
| `TaskInputRule` | 优先级 1000 的自定义输入规则，见 5.3 |

编辑器通过 `new Editor({ content: markdown, contentType: 'markdown', ... })` 解析初始 Markdown；`editor.getMarkdown()` 由 `@tiptap/markdown` 序列化。TipTap 3 的节点/标记往返并非对任意 Markdown 做字节级保留，而是以编辑器 schema 为准。

### 5.2 规范化与往返格式

`normalizeMarkdown(input)` 是所有持久化与比较的统一出口：

1. 非字符串或空串返回 `''`；CRLF 与单独 CR 统一为 LF。
2. 仅含空白的输入返回 `''`。
3. 逐行扫描，并识别围栏：最多 3 个前导空格，反引号或波浪线至少 3 个；反引号围栏的 info string 不能含反引号；闭合围栏须同字符且长度不少于开启围栏。
4. **围栏外**：前导/尾随空行删除；连续空行折叠为一个空行；TipTap 序列化产生的 `&nbsp;` / 不换行空格占位段落按空行处理。`pendingBlank` 机制确保只在两个非空块之间输出一个空行。
5. **围栏内**：逐行原样保留空行、缩进与尾随空格，包括多行空行；不把围栏内的 `#` 当作标题，也不把嵌套的不同围栏误当闭合。
6. 非空输出以恰好一个 LF 结尾，空文档保持 `''`。未闭合围栏的内部行保持原样，但文件末尾多余空行仍被清理，保证重复规范化稳定。

规范化是幂等的（`normalize(normalize(x)) === normalize(x)`），测试覆盖 CRLF/CR、空文档、空白占位、波浪线/长反引号围栏、表格周围空行等。

**表格与链接/图片的往返**：

- GFM 表格保留对齐标记与单元格内容，但序列化会按列宽对齐填充（单元格两侧空格数量可能与原文不同），表格前后空行会被规范化；这是所见即所得编辑器的正常行为，不是字节级保真。
- `MarkdownLink.renderMarkdown` 与 `ResolvedImage.renderMarkdown` 调用 `formatMarkdownDestination`：空格编码为 `%20`、制表符为 `%09`，其他空白去除；括号平衡则保留原样，不平衡时把 `(` / `)` 编码为 `%28` / `%29`；`<` / `>` 编码为 `%3C` / `%3E`。链接标题中的 `"` 与 `\` 转义；图片 alt 中的 `\`、`[`、`]` 转义。目的是让含空格、括号或尖括号的地址保存后能稳定重新打开。
- 不支持的原生 HTML 块、复杂扩展语法或 schema 外节点会被忽略或降级；不要承诺“打开再保存后原文逐字节不变”。

### 5.3 任务输入规则

TipTap 自带 TaskItem 输入规则假定已有任务列表容器，无法覆盖所有入口。`extensions.ts` 因此：

1. 用 `TaskItemWithoutBuiltInRule` 清空内置输入规则；
2. 以优先级 1000 注册 `TaskInputRule`，匹配 `/^\s*\[([ xX]?)\]\s$/`——行首可含空白的 `[ ] `、`[x] `、`[X] `（连同最后输入的空白）在段落文本中触发；
3. 按光标祖先分三支处理：

| 分支 | 触发位置 | 行为 |
| --- | --- | --- |
| 普通列表项 | 光标段落位于 `listItem` 内，且其父节点是 `bulletList` 或 `orderedList`（包括任务项内部嵌套的普通子列表） | 先删除匹配标记；把该普通列表的全部 `listItem` 重建为 `taskList` 内的 `taskItem`。当前项的 `checked` 取自输入标记（`x`/`X` 为真，其余为假），其他项为未完成；保留各项子内容与嵌套结构，把选区放入当前项。`- [ ] `、`1. [x] ` 由内置列表规则先生成普通列表，再由本支转换为任务列表 |
| 已在任务项内 | 光标段落位于 `taskItem` 内且没有更近的普通 `listItem` 祖先（例如新建的任务项或已有任务项） | 删除标记，只修改当前 `taskItem.checked`；`[ ] ` 取消完成、`[x] `/`[X] ` 标记完成。嵌套的普通子列表仍优先走上一支，因此不会误改外层任务状态 |
| 普通段落 | 无列表/任务祖先 | 用 `canReplaceWith` 确认可替换后，删除标记并把段落替换为 `taskList` → `taskItem(checked)` → 空段落，选区落在新任务项中 |

所有位置均在删除标记后基于新文档重新解析，避免 ProseMirror 位置偏移错误。E2E 覆盖 `- [ ] `、`1. [x] `、已有任务项内切换、嵌套普通列表、任务项内嵌套任务、复选框点击等组合。

### 5.4 相对路径图片

- `normalizeImageSrc` 接受：`data:image/…`（大小写不敏感）、完整 `http://` / `https://` 地址、以及任何不带 scheme 的相对路径。拒绝空值、不完整 URL、`file:` 等非允许协议。
- `isRelativeImageSrc`：非空、不匹配 `scheme:`、不以 `//` 开头、不以 `#` 开头。因此 `./images/a.png`、`assets/a.png`、`../img/a.png` 为相对路径；`C:\...` 被 scheme 正则识别为非相对，不会被当作相对图片解析。
- 挂载编辑器时，`createEditorExtensions({ baseDir })` 把当前文档目录写入模块级 `currentAssetBaseDir`；`baseDir` 来自 `dirNameFromPath(state.path)`，未保存的新文档为 `null`。
- `ResolvedImage.renderHTML` 复制节点 HTML 属性；仅当存在 `baseDir`、原始 `src` 为相对路径且运行在 Tauri 中时，才用 `joinNativePath(baseDir, rawSrc)` 拼出本机绝对路径并 `convertFileSrc(...)` 交给 WebView 的 `src`。`joinNativePath` 对 Windows 盘符或反斜杠基准使用反斜杠，否则用斜杠。转换失败时保留原值，不污染节点属性。
- `renderMarkdown` 始终读取节点 `attrs.src`（原始相对路径）并用 `formatMarkdownDestination` 输出。也就是说，**显示用地址与保存用地址分离**，写回磁盘不会出现 `asset://` 或本机绝对路径。
- 浏览器预览没有 Tauri asset 协议，不会改写 `src`；远程图片按普通 URL 加载。远程 `http(s)` 与 data URI 不走相对路径分支。
- 已知边界：在尚未保存的新文档中 `baseDir` 为 `null`，此时插入的相对路径图片无法解析。保存后 `state.path` 会更新，但当前编辑器实例不会自动重挂载；需要重新打开文档或切换一次源码模式（退出时会用新 `path` 重挂载）才会生效。

### 5.5 粘贴分类

`handlePaste` 仅在 WYSIWYG 模式拦截剪贴板：

1. 若 `text/html` 非空，返回 `false` 交给 ProseMirror 默认富文本粘贴，保留网页结构。
2. 取 `text/plain`；为空返回 `false`。
3. `insertMarkdownFromClipboard` 先用 `looksLikeMarkdown` 做强信号启发式判断：ATX 标题、引用、列表、任务、围栏、分隔线、带上下文的表格分隔行、行内代码、强调、删除线、图片/链接、自动链接、单行斜体等；会先剔除代码段，避免把普通文本或 `snake_case` 误判为 Markdown。
4. 解析前统一 CRLF/CR 为 LF；解析出的块为空则回退。若 `isInlineOnlyMarkdown` 为真（单行且不是块语法、含行内 Markdown 信号），把第一段的行内子节点直接插入当前段落，而不是新起块；否则 `insertContent(blocks)` 插入块级内容。
5. 解析抛错时 `console.warn` 并返回 `false`，交回默认粘贴，不丢用户剪贴板内容。

### 5.6 源码大纲与统计口径

- WYSIWYG 大纲由 `editor.state.doc.descendants` 遍历 `heading` 节点得到 `{ level, text, pos }`；空标题显示为“无标题”。
- 源码模式使用 `extractSourceHeadings` 围栏感知地扫描 ATX 标题（最多 3 个前导空格、1–6 个 `#`、至少一个空白、可带闭合 `#`），返回 `{ level, text, line, pos }`，围栏内 `#` 不算标题。源码不会为了刷新大纲而强制解析为 ProseMirror，输入中的不完整 Markdown 不会抛错。
- 字数统一由 `countTextStats` 计算：`\p{Script=Han}|Hiragana|Katakana|Hangul` 每个字符计一个词；连续的 `Latin` 字母或数字计一个词；空白与标点不计词。`chars` 遍历 Unicode 码点，统计所有非空白字符。WYSIWYG 用 `doc.textBetween(0, size, '\n', ' ')` 得到可见文本；源码模式尝试用同一 `editor.markdown.parse` + schema 转成文档后取 `textBetween`，保证与富文本口径一致；解析不可用或抛错时退回统计源码文本。

## 6. 前端状态与模块

### 6.1 文档状态

`app.ts` 的 `DocumentState`：

| 字段 | 含义 |
| --- | --- |
| `path` | 当前文件规范化绝对路径；未保存的新文档/欢迎草稿为 `null` |
| `title` | 标题栏与对话框使用的文件名；新文档为“未命名” |
| `baselineMarkdown` | 上次加载或保存时的规范化 Markdown，用于 dirty 比较 |
| `isDirty` | 当前规范化 Markdown 是否不同于基线 |
| `mode` | `'wysiwyg'` 或 `'source'` |
| `outlineOpen` | 大纲侧栏是否展开；持久化到 `localStorage`（键名随品牌为 `lullquill.outline.open`，值为 `'1'`/`'0'`），存储不可用时静默忽略 |
| `isMaximized` | 窗口最大化状态，用于切换图标与无障碍标签 |
| `stats` | `{ words, chars }` |

控制器还维护 `sourceText`、富文本 `headings`、源码 `sourceHeadings`、大纲签名与活动项、大纲滚动锁定、`savePromise`、`closeRequestActive`、toast 定时器、表格工具条 rAF、事件监听与清理函数等。构造时渲染静态骨架，绑定事件、恢复大纲偏好、挂载欢迎文档并暴露仅开发环境的调试 API，然后异步初始化桌面监听与启动文件。

### 6.2 加载、未保存判定与保存

- `loadDocument({ path, title, markdown })`：关闭菜单、切回 WYSIWYG、清空 `sourceText`、`normalizeMarkdown` 后按文档目录挂载新编辑器，设置 `path/title`，令 `baselineMarkdown = getRichMarkdown()`，清空源码框、滚动归零并 `syncFromEditor()`。欢迎文档因此从一开始就是“干净”的；`Ctrl+N` 得到空文档基线 `''`。
- `getCurrentMarkdown()`：WYSIWYG 返回 `normalizeMarkdown(editor.getMarkdown())`；源码模式返回 `normalizeMarkdown(sourceText)`。`recomputeDirty()` 只做 `current !== baseline`。因此规范化带来的格式差异（如表格列宽填充）不会在打开后立刻被误判为修改；改动后又撤销回原规范化文本会恢复干净。
- `saveDocument(forceDialog = false)`：用 `savePromise` 去重。非 Tauri 环境提示并返回 `false`。无路径或强制另存为时调用原生 `save`，默认文件名由 `defaultSaveFileName(title)` 生成（`.md` 保持不变，`.markdown/.mdown/.mkd/.txt` 改为 `.md`，其余追加 `.md`）。写盘内容在保存开始时取规范化 Markdown；成功后更新 `path`（Rust 返回的最终路径）、`title`、`baselineMarkdown`，再 `recomputeDirty()` 处理写盘期间的并发编辑，并刷新标题/状态与 toast。取消对话框或写盘失败返回 `false`，不改变基线与路径。
- 打开失败（对话框异常、编码不支持、文件不存在等）保留当前文档原状并 toast；`openDocument` 在弹对话框前先处理未保存确认。

### 6.3 源码模式与编辑器重建

- 进入：`sourceText = normalizeMarkdown(editor.getMarkdown())`，同步到 `<textarea>`，切换 `data-mode` 与显隐；重新计算 dirty、通过 `sourcePlainText` 计算统计、提取源码标题、刷新大纲、更新标题/状态并聚焦文本框，隐藏表格工具条。
- 源码输入：`input` 事件更新 `sourceText`，重算 dirty/统计/标题，提取并刷新大纲，按光标更新活动标题，不立即重建 ProseMirror。
- 源码 `Tab`：在选区插入两个空格（无修饰键）；`Shift+Tab` 删除当前行行首最多两个空格并调整选区；`Ctrl+Z/Y/X/C/V/A` 留给原生 textarea，其他富文本快捷键在源码模式不生效。
- 退出：`normalizeMarkdown(sourceText)` → 切回 `'wysiwyg'` → `mountEditor(markdown, dirName(state.path))` 重建编辑器 → 清空 `sourceText` 与 textarea → 滚动归零 → `syncFromEditor()`。每次挂载都是新的 TipTap `Editor` 实例，撤销历史不跨源码模式保留。
- 大纲点击：WYSIWYG 聚焦标题并把标题滚动到编辑区中部附近；源码模式定位标题文字起始偏移、设置选区并滚动 textarea。平滑滚动受 `prefers-reduced-motion` 控制；点击后有短暂的滚动锁定，避免滚动事件把活动项抢回旧位置。
- 活动标题：WYSIWYG 优先跟随光标所在标题；若该标题滚出可视区，则按编辑区约 28% 高度的阅读线找最后一个经过的标题。源码按光标所在行或 textarea 滚动位置计算。大纲签名变化时才重建 DOM 列表，减少无谓重绘。

### 6.4 表格上下文工具条

- 仅在 WYSIWYG 且选区祖先链包含 `table` 时显示。通过 `nodeDOM(tablePos)` 查找实际 `<table>`，必要时退回 `domAtPos` 最近的表格；以 `.tableWrapper`（若存在）为定位锚点。
- 调度：选区变化、文档更新、编辑区滚动、窗口 resize、大纲开合后通过 `requestAnimationFrame` 合并更新；同一帧只执行一次。表格完全在编辑区视口外时隐藏。
- 定位：先显示但 `visibility: hidden` 以测量尺寸，再计算位置：默认在表格下方 8px；下方放不下则翻到上方 8px；仍放不下则夹在编辑区可视范围；水平右对齐表格右缘，并夹在编辑区与窗口边界内。最终用整数像素设置 `top/left` 后显示。
- 按钮：`addRowAfter`、`addColumnAfter`、`deleteRow`、`deleteColumn`、`deleteTable`，经 `editor.chain().focus()...run()` 执行。仅一行时禁用删行，仅一列时禁用删列。工具条 `mousedown` 阻止默认行为以保留 ProseMirror 选区，点击后再调度一次更新。
- 表格节点不可缩放（`resizable: false`）；`Tab` / `Shift+Tab` 的单元格导航由表格扩展提供。

### 6.5 菜单、模态框与快捷键

- 菜单数据在 `menus.ts` 声明；`menubar.ts` 负责渲染与交互。打开菜单后首个可用项获得焦点，支持上下方向键、Home/End、左右方向键切换相邻菜单、Esc 关闭并把焦点还给触发按钮、Tab 离开、点击外部/窗口失焦/缩放关闭。`richOnly` 项在源码模式禁用；`checkable` 项通过 `aria-checked` 反映大纲/源码模式状态。
- `ModalHost` 同时只保留一个对话框，记录触发前的焦点；Esc、关闭按钮、遮罩点击经 `onDismiss` 路由（未提供时直接关闭）；Tab / Shift+Tab 在可见可聚焦元素间循环；关闭后恢复焦点。`bodyHtml` 只用于应用自身编写的可信模板，动态文件名等通过 DOM API/`textContent` 写入，避免把用户内容拼进 `innerHTML`。
- 全局快捷键在 `window` 捕获阶段处理：输入法组合输入中（`isComposing` 或 `keyCode === 229`）不拦截；模态框或菜单打开时不处理；使用物理 `event.code`（布局无关）。`Ctrl+S` 根据 Shift 决定另存为；`Ctrl+P` 被阻止以免弹出打印；`Alt+Shift+5` 删除线仅在富文本模式生效。源码 textarea 中的原生剪贴板/撤销快捷键直接放行。
- 标题栏左键按下时排除按钮、链接、输入框、导航与菜单，再调用 `start_drag`；双击同样排除这些区域后切换最大化。`window-maximized` 事件与命令返回值共同更新按钮状态。

## 7. 安全模型

| 层次 | 现状 | 贡献者注意 |
| --- | --- | --- |
| 内容安全策略 | `default-src 'self'`、`script-src 'self'`、`style-src 'self' 'unsafe-inline'`、`font-src 'self' data:`、`connect-src 'self' ipc: http://ipc.localhost http://asset.localhost`、`object-src 'none'`、`base-uri 'self'`、`frame-src 'none'`；`img-src` 允许 `self`、`data:`、`blob:`、`asset:`、`http://asset.localhost`、`https:`、`http:` | 不要加入 `unsafe-eval`、远程脚本或任意 `connect-src`。内联样式目前为表格列宽等布局需要而允许 |
| Tauri capabilities | 仅主窗口 `core:default` 与 `dialog:default` | 不要为方便引入 shell、通配 fs、HTTP 等插件权限；新命令须说明输入信任边界 |
| 外部链接 | 前端 `isExternalOpenableUrl` 只放行无空白的 `http(s)://` 或 `mailto:`；Rust `validate_external_url` 再校验并交给 `ShellExecuteExW`，无 shell 拼接 | 不要让普通点击导航离开应用；不要绕过 Rust 二次校验；新增协议需有明确威胁评估 |
| 编辑器链接 schema | `isSafeEditorHref` 允许 `http(s)`、`mailto:`、`#`、单斜杠 `/`、`./`、`../`、`?` 相对目标；拒绝 `javascript:` 等未知或可执行协议 | 相对链接可编辑但不交给操作系统打开；`//host` 被拒绝 |
| Markdown 内容 | 视为不可信输入；只进入 TipTap / ProseMirror 受限 schema，不支持的原生 HTML 被忽略或降级 | 不要引入未净化的原始 HTML 渲染、`dangerouslySetInnerHTML` 类捷径或把 Markdown 文本写入模态框 `innerHTML` |
| 本地图片与 asset protocol | 启用 asset protocol，scope 为 `**`，支持任意目录文档的相对图片；仅 `ResolvedImage.renderHTML` 在 Tauri 中把相对路径转成 asset URL，节点与输出保持原始相对路径 | `**` 是宽 scope，安全依赖 CSP 与渲染层不被注入。任何 XSS、DOM 注入或路径转换绕过都是高优先级问题 |
| 文件读写 | 8 个命令中的 `read_markdown_file` / `write_markdown_file` 以当前用户权限读写调用方给出的路径，没有目录白名单或操作系统沙箱；不自动执行文档内容 | 不要把任意未经验证的网络/剪贴板路径直接交给命令；保持错误文本不泄露无关信息 |
| 原生对话框 | 官方 dialog 插件；打开过滤 `md/markdown/mdown/mkd/txt`，保存提供 Markdown 与所有文件过滤 | 过滤只是使用便利，不是安全边界；Rust 仍校验编码与路径 |
| 二进制与供应链 | 未签名；校验和见发布资产；依赖锁文件 + Dependabot + 只读 CI | 不在仓库、Issue、日志或截图中暴露 secrets、个人路径或真实文档 |

更完整的安全报告渠道、支持版本与不在范围项见 [`SECURITY.md`](../SECURITY.md)。

## 8. 性能与复杂度注意点

v0.1.0 以简单、可验证为先，未做虚拟化或增量序列化。贡献性能改动时请先测量再优化，并保持行为与测试不变。

- **每次富文本编辑都是全量同步**：`onUpdate` → `syncFromEditor()` → `recomputeDirty()` 调用 `editor.getMarkdown()` 并规范化整篇文档；随后 `editorPlainText()` 遍历整篇文档统计字数，`doc.descendants` 再次遍历提取标题，刷新大纲并更新活动项。单次编辑的主要成本约为 O(n) 序列化 + O(n) 统计/遍历，并伴随字符串分配。大文档输入延迟主要来自这里。
- **源码模式输入**：每次 `input` 都规范化全文比较 dirty、提取标题；为了与富文本字数一致，还会把源码解析为 Markdown JSON 并构造 ProseMirror 文档后 `textBetween`，属于整篇解析，长文下比原生 textarea 输入更重。`sourcePlainText` 解析失败时回退为直接统计原文。
- **大纲**：`refreshOutline` 用标题签名避免无变化时重建列表 DOM，但标题提取本身仍是全量遍历。WYSIWYG 滚动时读取各标题 DOM 的 `getBoundingClientRect`，标题很多时可能触发多次布局计算；点击后的 `outlineLockUntil` 用于抑制动画期间的抢焦。
- **表格工具条**：选区/更新/滚动/resize 都只调度一次 `requestAnimationFrame`，在帧内测量并定位；滚动频繁时需留意强制布局成本。
- **源码模式切换**：销毁并重建 TipTap 编辑器，成本随文档规模增长；切换时丢失撤销历史，滚动位置重置到顶部。
- **保存**：写入前已有序列化字符串；`savePromise` 防止重复并发写盘。Rust 用 `fs::read` / `fs::write` 整文件处理，无流式、无大小上限、无防抖；同步文件命令在超大文件或慢磁盘上可能让应用短暂无响应。写盘不是原子替换，不提供崩溃保护。
- **粘贴**：富文本 HTML 走 ProseMirror 默认管线；纯文本 Markdown 解析失败会回退，不会因解析器异常卡住编辑。
- **样式**：手写 CSS 使用变量与少量过渡；`prefers-reduced-motion` 下减少动效。新增动画应沿用该约束。

可考虑但尚未实现的优化方向：对 dirty/统计做去抖或合并、用增量/脏标记替代每次全量序列化、在 worker 中处理大文档统计、Rust 侧采用临时文件 + 原子替换并报告进度。任何改动都需权衡实现复杂度、数据安全与现有测试，不应以牺牲正确性换取表面流畅。

## 9. 扩展指南

| 想改什么 | 主要位置 | 还必须检查 |
| --- | --- | --- |
| 新增 Markdown 节点/标记或 TipTap 扩展 | `src/editor/extensions.ts` 的 `createEditorExtensions`；必要时在 `src/styles/editor.css` 增加排版 | `@tiptap/markdown` 是否支持解析与序列化；若不支持需实现 `parseMarkdown` / `renderMarkdown` 或自定义规则，确保链接/图片目标仍安全编码；在 `tests/roundtrip.test.ts` 增加往返用例，必要时扩展 `normalizeMarkdown` 并测幂等；补 E2E；若改变支持范围，同步 README 限制与 CHANGELOG |
| 新增输入规则（如新的任务/列表语法） | `src/editor/extensions.ts`，用 `InputRule` 或独立 `Extension`，必要时提高 `priority`；参考 `TaskInputRule` 先删除匹配文本、再基于 `tr.doc` 重新解析位置 | 输入法组合输入、已有节点内的优先级、嵌套结构、撤销事务是否单个、选区落点；在 `scripts/e2e-check.mjs` 用真实键盘输入覆盖正反例；纯规则可抽到 `src/lib/markdown.ts` 做 Vitest |
| 新增 Rust 命令 | 把纯逻辑放到 `fs_ops.rs` / `url_policy.rs` / `startup.rs` 或新模块并写 `#[cfg(test)]`；`commands.rs` 只做薄包装；`main.rs` 的 `generate_handler!` 注册；`bridge.ts` 增加类型化方法与错误处理 | 校验所有输入、错误用中文、不阻塞窗口循环；是否需要 capability 权限；更新 `docs/ARCHITECTURE.md` 命令表与 `SECURITY.md` 边界；补 Rust 单测；检查 CSP/权限是否被放宽 |
| 新增菜单项或对话框 | `src/ui/menus.ts` 的 `MENUS`（`id`、`label`、`shortcut`、`icon`、`richOnly`、`checkable`）；`app.ts` 的 `handleMenuAction` / `handleRichAction` / `handleEditAction` 与 `getMenuItemState`；新对话框放 `dialogs.ts`，基于 `ModalHost` | 源码模式禁用逻辑、`aria-checked`、图标名在 `icons.ts` 中存在、键盘与焦点、Esc、`SHORTCUT_GROUPS` 速查表、README 快捷键表、E2E 菜单场景 |
| 新增或调整快捷键 | `app.ts` 的 `onGlobalKeyDown`（捕获阶段、`event.code`）；`menus.ts` 的菜单 `shortcut` 与 `SHORTCUT_GROUPS` | 避开 `Ctrl+C/V/X/Z/Y/A` 等原生 textarea 行为、输入法组合输入、模态框/菜单打开状态；源码模式是否应生效；Windows 与其他键盘布局；更新 README 与快捷键对话框，并补 E2E 按键验证 |
| 调整文件编码、路径或错误 | `src-tauri/src/fs_ops.rs` 与对应单测；前端 `lib/url.ts` 的默认文件名/路径辅助 | 更新架构文档 4.5、README 限制、CHANGELOG；用临时目录测试真实读写，不依赖固定盘符；注意 Windows 保留字符、长路径、符号链接与编码边界 |
| 调整外部链接或安全策略 | `src-tauri/src/url_policy.rs`、`src/lib/url.ts`、`src/app.ts` 的 `onEditorClick`/`openExternalLink`、`tauri.conf.json`、`capabilities/default.json` | 先写威胁模型；前后端规则保持一致；新增协议或放宽 CSP 必须更新 `SECURITY.md`；补恶意输入反例测试 |
| 调整界面/主题/响应式 | `src/app.ts` 的骨架模板与 `src/styles/*` | 保持 GitHub 浅色范围；检查 1180×800 与 760×640 等宽度、长文件名、焦点样式、对比度、`prefers-reduced-motion`；PR 附前后截图 |
| 发布新版本 | 见 [`RELEASE.md`](RELEASE.md) | 版本号多处同步、CHANGELOG、构建、产物、SHA-256、Release 资产与私有→公开检查 |

扩展完成后至少运行 `npm run build`、`npm test`、`cargo test --manifest-path src-tauri/Cargo.toml --locked`；涉及真实交互时按 [`TESTING.md`](TESTING.md) 运行 E2E 与必要的手工验收。
