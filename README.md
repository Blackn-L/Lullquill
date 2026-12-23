# Lullquill

**落笔无声。**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml)
[![Rust + Tauri](https://img.shields.io/badge/Rust%20%2B%20Tauri-2.13-000000?logo=rust&logoColor=white)](https://www.tauri.app/)

简体中文 | [English](README.en.md)

Lullquill（**Lull** + **Quill**）是一张安静的白纸：一款本地优先、轻量、所见即所得（WYSIWYG）的 Markdown 编辑器。没有源码/预览分栏，没有账号、云同步或弹窗打扰；像在文档里直接写字一样输入 Markdown，语法随即变成排版结果。

桌面外壳由 **Rust + Tauri 2.13** 驱动，编辑内核由 **TypeScript + TipTap 3 / ProseMirror** 驱动。界面以 **React 19 + shadcn/ui（Radix）+ Tailwind CSS 4** 作为可复用组件基础，由自有的三层主题令牌驱动排版，内置 **GitHub 浅色、GitHub 深色与暖纸（paper）** 三套完整主题。Rust 同时负责原生文本分析、去抖后的字数与源码大纲，以及异步原子文件读写。

在使用文档站点阅读：[Lullquill 使用指南](https://blackn-l.github.io/Lullquill/) · [GitHub Releases](https://github.com/Blackn-L/Lullquill/releases/latest)

![Lullquill 默认浅色主题](docs/screenshots/overview.png)

## 为什么是 Lullquill

- **所见即所得**：标题、强调、列表、任务、引用、代码块、表格与图片都在同一张纸面上完成，不需要来回切换预览。
- **安静，但可以换一种光线**：三套完整的令牌化主题、单一书写列、克制的动效，并尊重系统的“减少动态效果”偏好。
- **本地优先、写入可靠**：文件是标准 `.md`，打开、编辑、保存都在本机完成；保存采用原子替换，失败不会截断原稿。
- **为长篇写作保留跟手的感觉**：脏状态由修订号与不可变节点指纹即时判断；字数、大纲等派生信息去抖计算，原生热点交给 Rust 阻塞线程池。
- **为后续迭代留好接口**：主题按统一契约扩展；通用控件来自 shadcn/ui，桌面壳层与文档控制器解耦，平台能力收口在类型化桥接层。

## 功能特性

### 所见即所得编辑

- 在文档中直接键入 Markdown，实时呈现排版结果：
  - `# ` 至 `###### ` 生成一至六级标题；`---` 等分隔线语法生成水平分隔线。
  - `**加粗**`、`*斜体*`、`~~删除线~~`、`` `行内代码` ``、`[文字](链接)`、`![描述](图片)` 实时转换为对应格式。
  - `- `、`* `、`+ ` 生成无序列表，`1. ` 生成有序列表，`> ` 生成引用；```` ```rust ```` 等围栏代码块带语法高亮。
  - 任务列表支持 `- [ ] `、`1. [x] ` 等写法与嵌套列表。在已有任务项内输入 `[ ] ` 或 `[x] ` 只切换当前项的完成状态；点击复选框同样可以切换。
- 粘贴 Markdown 时自动解析为富文本，覆盖标题、列表、任务、引用、表格、代码块等；单行行内 Markdown 粘贴到段落中仍保持行内；网页富文本 HTML 保留结构，普通文本不会被误转换。
- 支持 GFM 表格（含列对齐）。光标位于表格内时出现上下文工具条：**加行、加列、删行、删列、删除表格**；`Tab` / `Shift+Tab` 在单元格间移动。
- 代码块由 [lowlight](https://github.com/wooorm/lowlight) 高亮，语法配色随主题切换；`Tab` 缩进，`Ctrl+Enter` 在代码块后新建段落。
- 支持撤销/重做、列表缩进与取消缩进、清除格式等基础编辑操作。撤销回基线或再次取消勾选任务回到原内容时，“已保存”状态会精确恢复。
- 状态栏显示字数与字符数：CJK 字符逐字计 1，连续拉丁字母/数字计 1 个词，标点不计词；字符数统计非空白码点。富文本与源码模式保持同一口径。

### 主题与界面基础

- **三套内置主题**：`GitHub 浅色`（默认）、`GitHub 深色`、`暖纸`。点击状态栏主题胶囊即可切换，下次启动记住选择；无效或损坏的本地偏好会安全回落到默认主题。
- **三层令牌契约**：`--lq-raw-*` 原始色板 → `--lq-*` 语义令牌（112 项，涵盖画布/表面、文字层级、边框、强调/危险/成功、焦点、表单、编辑器排版、语法高亮、阴影与遮罩）→ Tailwind / shadcn 映射。正文、代码高亮、菜单、对话框、大纲、状态栏与 Toast 都由同一套令牌驱动，组件不内联主题颜色。
- **新增主题只需补齐契约**：在 `src/styles/tokens.css` 添加一个完整主题块、在 `src/lib/themes.ts` 注册元数据即可；`tests/theme.test.ts` 会校验各主题令牌完备、引用可解析、对比度、持久化与回退。
- **可访问的浮层**：对话框、表单字段、按钮、主题选择菜单与 Toast 使用 `src/components/ui/` 的 shadcn/ui 组件（Radix Dialog / DropdownMenu / Sonner）。焦点陷阱、Esc/遮罩关闭、关闭后焦点恢复与单选语义由成熟原语提供。
- **克制的桌面交互**：无边框窗口与自绘标题栏、中文菜单栏、大纲侧栏、源码切换、表格工具条继续采用贴合桌面习惯的交互，并全部主题化。所有动效尊重 `prefers-reduced-motion`。

### 专注的写作工作流

- **大纲侧栏**（`Ctrl+Shift+L`）：按标题层级缩进，随光标与滚动高亮当前章节；点击标题定位光标并滚动到视野中部。开合偏好保存在本地，不写入文档。
- **源码模式**（`Ctrl+/`）：在所见即所得与原始 Markdown 之间切换。源码输入即时更新文本与脏标记，字数、大纲与规范化在短暂停顿后统一刷新；`Tab` 插入两个空格，`Shift+Tab` 取消行首缩进。
- **链接与图片**：对话框支持添加、编辑、移除链接，校验协议并自动补全裸域名；图片支持远程 `http(s)`、`data:image/` 与本地相对路径；相对路径按当前文档目录解析，写回 Markdown 时仍保留原始相对路径。
- 链接、图片、快捷键速查与关于对话框；菜单支持鼠标、方向键、Enter、Esc 与点击外部关闭；Toast 单条展示最新消息并自动消失。

### 本地文件与可靠性

- 新建、打开、保存、另存为、退出；使用原生打开/保存对话框。新建、打开、退出及系统关闭（`Alt+F4`、任务栏关闭等）时如有未保存修改，统一弹出 **保存 / 不保存 / 取消** 确认；只有保存成功才继续原操作。
- 读取支持 UTF-8（含 BOM）与带 BOM 的 UTF-16 LE/BE，换行统一为 LF；非法编码明确报错。保存为 UTF-8 无 BOM；无扩展名路径自动补 `.md`；支持通过启动参数打开 Markdown 文件（含中文与空格路径）。
- **原子写入**：Rust 在目标同目录独占创建临时文件，完整写入并 `sync_all` 后原子重命名替换；中途失败会清理临时文件并保留原文件。读取、写入与分析均在阻塞线程池执行，不阻塞窗口消息循环。
- **编辑热路径不序列化全文**：所见即所得模式每次编辑只重算变更 ProseMirror 节点及祖先的结构指纹，并递增修订号；不再逐键调用整篇 Markdown 序列化/规范化/字数/大纲遍历。异步返回的过期结果按修订号丢弃。
- **Rust 原生文本引擎**：桌面端由 `pulldown-cmark` 拉取可见正文并统计字数；源码分析一次返回统计、大纲与规范化 Markdown，避免为统计重建 ProseMirror 文档。含原始 HTML、`<br>`、自动链接或空任务标记等富文本特有写法的源码自动使用同一富文本解析口径统计可见文本，确保切换模式数字一致；浏览器预览与非 Tauri 环境整体使用同口径 TypeScript 回退。
- 外部链接默认只移动光标；`Ctrl+单击` 才交给系统默认程序，且仅允许 `http://`、`https://`、`mailto:`。

## 界面预览

以下截图来自当前应用：默认浅色欢迎页、深色主题下的大纲/代码/表格，以及暖纸主题。

| 默认浅色 · GitHub Light | 深色 · GitHub Dark |
| --- | --- |
| ![浅色主题](docs/screenshots/overview.png) | ![深色主题](docs/screenshots/github-dark.png) |
| 暖纸 · Paper | 大纲侧栏与代码、表格 |
| ![暖纸主题](docs/screenshots/paper.png) | ![大纲侧栏](docs/screenshots/outline.png) |

随包示例位于 [`examples/示例文档.md`](examples/示例文档.md)，安装后可以用 Lullquill 直接打开体验。

## 快捷键

应用内“帮助 → 快捷键速查”列出同样的内容；菜单项会显示当前模式和可用状态。界面暂为中文。

| 分类 | 快捷键 |
| --- | --- |
| 文件 | `Ctrl+N` 新建 · `Ctrl+O` 打开 · `Ctrl+S` 保存 · `Ctrl+Shift+S` 另存为 · `Ctrl+Q` 退出 |
| 编辑 | `Ctrl+Z` 撤销 · `Ctrl+Y` 重做 · `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+A` 剪切 / 复制 / 粘贴 / 全选 |
| 段落 | `Ctrl+0` 正文 · `Ctrl+1` … `Ctrl+6` 一至六级标题 · `Ctrl+Shift+Q` 引用 · `Ctrl+Shift+K` 代码块 · `Ctrl+Shift+[` 有序列表 · `Ctrl+Shift+]` 无序列表 · `Ctrl+Shift+X` 任务列表 · `Ctrl+T` 插入 3×3 表格（含表头） |
| 行内格式 | `Ctrl+B` 加粗 · `Ctrl+I` 斜体 · `Alt+Shift+5` 删除线 · `Ctrl+E` 行内代码 · `Ctrl+K` 超链接 · `Ctrl+Shift+I` 图片 |
| 视图 | `Ctrl+Shift+L` 切换大纲 · `Ctrl+/` 切换源码模式 |
| 编辑技巧 | 代码块内 `Ctrl+Enter` 在其后新建段落 · 列表/任务项内 `Tab` / `Shift+Tab` 缩进或取消缩进 · 表格内 `Tab` / `Shift+Tab` 移动单元格 · `Ctrl+单击` 打开外部链接 · `Esc` 关闭菜单或对话框 · 状态栏主题胶囊可从键盘打开并选择主题 |

段落与行内格式命令仅在所见即所得模式生效；源码模式保留文件、视图、剪贴板与原生撤销/重做行为。

## 技术架构

Lullquill 是 **Rust 原生引擎与 Tauri 外壳 + TypeScript 编辑内核 + React/shadcn 组件岛**的混合架构。

| 层 | 技术 | 职责 |
| --- | --- | --- |
| 桌面外壳与原生引擎 | Rust + Tauri 2.13、`pulldown-cmark`、`unicode-script` | 无边框窗口与窗口控制、关闭拦截与 `force_close`、原生对话框插件、文件编解码、原子读写、外部链接白名单、启动参数、窗口事件桥接；`engine.rs` 负责字数、源码可见正文/大纲与规范化；计算与 I/O 经阻塞线程池异步执行 |
| 编辑内核 | TypeScript 7 + TipTap 3 / ProseMirror + `@tiptap/markdown` + lowlight | 富文本文档模型、输入规则、剪贴板解析、GFM 往返序列化、代码高亮、表格与任务编辑；`RevisionTracker` 以不可变节点指纹 + 修订号即时跟踪脏状态，派生统计尾随去抖 |
| 界面 | React 19 + shadcn/ui（Radix）+ Tailwind CSS 4 + 主题令牌 + 原生 TS 控制器 | shadcn/ui 驱动对话框、表单、按钮、主题菜单与 Sonner Toast；原生 TS 控制器保留标题栏、中文菜单、大纲、状态栏、表格工具条、快捷键与 TipTap 生命周期；所有视觉由 `tokens.css` 三层令牌与 `themes.ts` 注册表统一驱动 |
| 构建与打包 | Vite 8、tsc、Tauri CLI 2.13、NSIS | 类型检查、React/Tailwind 前端打包、Rust release 优化、Windows 安装包与便携分发 |

```text
┌──────────────────────────── WebView 前端（src/）────────────────────────────┐
│ 原生 TS 控制器 app.ts：文档生命周期 · 修订号/指纹 · 去抖分析 · 快捷键 · 菜单 │
│        │                              │                                    │
│        ▼                              ▼                                    │
│ TipTap 3 / ProseMirror        React 岛 + shadcn/ui（Dialog/Dropdown/Sonner）│
│ 输入规则 · 表格 · 任务 · 高亮  主题令牌 themes.ts → tokens.css → Tailwind    │
│        │                                      │                            │
│        └──────────── bridge.ts（类型化 invoke / 事件 / 原生对话框）─────────┤
└──────────────────────────────────────┬─────────────────────────────────────┘
                                       │ Tauri IPC（异步命令 / 事件）
┌──────────────────────────────────────▼─────────────────────────────────────┐
│ Rust + Tauri 2.13（src-tauri/）                                            │
│ commands.rs（async + spawn_blocking）→ engine.rs 文本分析                   │
│                                      → fs_ops.rs 编解码 / 原子写            │
│ events.rs · close_state.rs · startup.rs · url_policy.rs                    │
└──────────────────────────────────────┬─────────────────────────────────────┘
                                       ▼
                     本机文件系统 · 原生对话框 · 默认浏览器 / 邮件客户端
```

模块职责、关闭状态机、命令契约、Markdown 规范化、主题令牌、修订号、原子写与扩展指南见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

### 编辑与保存为什么这样分工

- **脏标记与修订号留在 TypeScript**：它们必须与 ProseMirror 事务同步。每次按键只重新计算变更块及祖先的指纹并递增修订号，不调用整篇 Markdown 序列化；异步字数/大纲结果若修订号已过期就丢弃。指纹命中基线时再做精确结构比较，确保撤销与重复切换回到干净状态，且哈希碰撞不会造成误判。
- **Rust 做适合原生层的重活**：桌面端富文本字数、源码模式的可见正文统计/大纲/规范化由 Rust 一次计算；保存和读取在阻塞线程池执行，原子替换保证失败不截断旧文件。浏览器预览与非 Tauri 环境自动回退纯 TypeScript 实现。
- **主题与组件的扩展口**：新增主题只添加完整令牌块与注册元数据；新增通用控件优先从 shadcn/ui 添加到 `src/components/ui/`，只消费语义令牌。桌面壳层与文档控制器无需推倒重来。

## 项目结构

```text
Lullquill/
├─ src/
│  ├─ main.ts                   应用入口：先应用主题，再挂载控制器
│  ├─ app.ts                    文档生命周期、修订号/去抖、大纲、快捷键、菜单、表格工具条
│  ├─ bridge.ts                 Tauri invoke / 事件 / 原生对话框的薄封装（含原生分析类型）
│  ├─ editor/                   TipTap 扩展、输入规则、粘贴解析
│  ├─ lib/
│  │  ├─ revision.ts            不可变 ProseMirror 节点指纹与精确结构比较
│  │  ├─ themes.ts              主题注册表、112 项语义令牌契约、持久化与订阅
│  │  ├─ platform.ts            Windows/macOS/Linux 检测与平台快捷键显示
│  │  ├─ markdown.ts / text.ts / url.ts / welcome.ts / icons.ts / utils.ts
│  ├─ components/
│  │  ├─ ui/                    shadcn/ui 组件：button / dialog / dropdown-menu / input / label / sonner
│  │  └─ brand-mark.tsx         关于对话框的 React 品牌标识
│  ├─ ui/
│  │  ├─ lazy-dialogs.ts        对话框动态导入缓存（失败可重试）
│  │  ├─ modal.tsx / dialogs.tsx     Radix Dialog 承载的模态桥与业务表单
│  │  ├─ theme-menu.tsx         Radix 主题菜单（首屏后懒水合）
│  │  ├─ toaster.tsx / toaster-runtime.tsx 同步通知门面、计时队列与懒加载 Sonner 视图
│  │  └─ menubar.ts / menus.ts       原生桌面式菜单
│  ├─ styles/
│  │  ├─ tokens.css             原始色板 → 语义令牌（github-light / github-dark / paper）
│  │  ├─ base.css / shell.css / editor.css / overlays.css / highlight.css
│  │  └─ （Tailwind 入口与映射在 src/index.css）
├─ src-tauri/
│  ├─ src/main.rs               Tauri 初始化、10 个命令注册
│  ├─ src/commands.rs           async 命令 + run_blocking（spawn_blocking）
│  ├─ src/engine.rs             纯 Rust：字数、可见正文、源码大纲、规范化
│  ├─ src/fs_ops.rs             编码/路径/错误映射/原子写
│  ├─ src/events.rs / close_state.rs / startup.rs / url_policy.rs
│  ├─ capabilities/default.json core:default、dialog:default
│  ├─ tauri.conf.json           Windows CSP、asset protocol、NSIS 配置
│  ├─ tauri.macos.conf.json     原生 Overlay 标题栏、app/dmg、ad-hoc 签名
│  ├─ tauri.linux.conf.json     原生装饰窗口、deb/AppImage
│  └─ Cargo.toml / Cargo.lock
├─ packaging/                   便携版使用说明模板、发布版本校验脚本
├─ tests/                       Vitest：8 文件 105 项（revision / theme / platform / packaging-config 等）
├─ scripts/                     e2e-check.mjs、visual-check.mjs（Edge headless）
├─ examples/示例文档.md
├─ docs/                        VitePress 使用文档、ARCHITECTURE.md、TESTING.md、RELEASE.md、screenshots/
├─ components.json              shadcn/ui 配置（radix-nova、CSS 变量、@/ 别名）
├─ package.json / package-lock.json / vite.config.ts / tsconfig.json
└─ .github/                     CI 四平台矩阵、Release 多平台打包、Pages、Issue Forms、Dependabot
```

## 运行、测试与构建

### 环境要求

- Windows 10/11 x64、macOS 或 Linux 桌面；Tauri 桌面端需要对应平台的 WebView 运行时（Windows 为 WebView2 Runtime）。
- Node.js `^22.12.0` 或 `>=24.0.0` 与 npm（Vitest 5 要求 Node 22.12+；CI 使用 Node 22，本机验证使用 Node 24）。
- Rust stable（`rustc` / `cargo` 在 `PATH` 中）。本机开发工具链为 `rustc 1.100.1` 的 `x86_64-pc-windows-gnu`；CI 使用 `windows-latest` 默认 MSVC 工具链。
- 浏览器 E2E 额外需要本机 Microsoft Edge；`playwright-core` 不下载额外浏览器。

### 常用命令

```powershell
# 安装依赖（干净环境或 CI 使用 npm ci）
npm install

# 浏览器预览： http://127.0.0.1:1420/
# 可编辑、主题切换、菜单、大纲、源码模式与 TS 回退可用；原生对话框与窗口控制会提示预览模式不支持
npm run dev

# 类型检查 + 生产构建到 dist/
npm run build

# 前端单元测试（Vitest）
npm test

# Rust 单元测试（Tauri 的 generate_context! 宏需要 dist/ 已存在，因此先构建前端）
cargo test --manifest-path src-tauri/Cargo.toml --locked

# Rust 格式与静态检查
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings

# 桌面调试版：Tauri 配置没有 devUrl，cargo run 使用内嵌 dist/
npm run build
cargo run --manifest-path src-tauri/Cargo.toml

# Windows：生成 release 与 NSIS 安装包
npm run tauri build -- --bundles nsis
```

- 浏览器 E2E：先在一个终端运行 `npm run dev`，再在另一个终端运行 `node scripts/e2e-check.mjs`。脚本用本机 Edge 真实键鼠输入，截图与报告写入被忽略的 `scripts/screenshots/`；详见 [`docs/TESTING.md`](docs/TESTING.md)。
- Windows NSIS 原始输出位于 `src-tauri/target/release/bundle/nsis/`；GNU 工具链链接 release 时可能打印 `.rsrc merge failure: multiple non-default manifests` 警告，这是资源清单合并的已知提示，不影响产物运行。GNU 本地构建会输出需随便携版附带的 `WebView2Loader.dll`；Release 工作流的官方 MSVC 构建静态链接加载器，因此新上传的便携 zip 可直接运行 exe。分发步骤见 [`docs/RELEASE.md`](docs/RELEASE.md)。

### 当前验证结果

| 验证项 | 结果 |
| --- | --- |
| 前端构建 | `tsc --noEmit`（TypeScript 7.1.2）通过；Vite 8.4.5 构建通过 |
| 前端单元测试 | 8 个文件，**105 passed / 0 failed**：markdown / roundtrip / text / url / revision / theme / platform / packaging-config |
| Rust 单元测试 | **129 passed / 0 failed**：文本引擎 48、文件编码与原子读写 57、URL 白名单 10、启动参数 11、关闭状态 3 |
| Rust 静态检查 | `cargo fmt --check` 通过；`cargo clippy --locked --all-targets -- -D warnings` 通过 |
| 浏览器 E2E | 16 个场景组，**304 passed / 0 failed**，无控制台错误、无 `pageerror` |
| 主题视觉检查 | 三套主题在 1180×800 下的编辑区、代码、表格、大纲、菜单、对话框、Toast 与 640px 窄屏检查通过 |
| 大文档微基准 | 约 3.9 万字符、640 个顶层块：所见即所得派发由 7.04 ms/次降至 0.76 ms/次（9.3×），逐键序列化 30 次 → 0 次；源码输入派发由 26.68 ms/次降至 0.72 ms/次（37×）。环境为 Windows Edge headless，指标为同步处理耗时，不含绘制与桌面 IPC |
| 跨平台 Chrome 与懒加载 | Windows 原生浏览器 E2E 304 项通过；模拟 macOS / Linux 浏览器探针 198 项通过（原生按钮隐藏、macOS 交通灯留白、平台快捷键、1180/760/640/390 布局、390 主题切换）；入口 JS gzip 369.56 → 309.91 kB |
| 真实便携版实机冒烟（Windows x64） | 启动参数打开 UTF-8 样例，初始 5 词/27 字符；键入后未保存状态即时更新，约 0.5 s 后原生 Rust 统计更新为 7 词/37 字符；`Ctrl+S` 原子写盘为 47 字节 UTF-8 无 BOM、无临时残留；源码模式输入标题后 Rust 源码分析更新为 10 词/43 字符；NSIS 静默安装、启动已安装程序、卸载清理快捷方式/注册表项通过 |
| 多平台构建与发布 | GitHub Actions `CI` 在 Windows、Ubuntu 22.04 x64、macOS arm64 与 macOS x64 runner 运行前端测试与 Rust 门禁；`Release` 工作流构建 NSIS、便携 zip、`.deb`、AppImage 与两种架构 DMG，并生成统一 `SHA256SUMS.txt` 上传至 GitHub Release |

> 浏览器 E2E 运行在非 Tauri 环境，验证 Windows 自定义标题栏、TypeScript 回退与懒加载流程；macOS/Linux 的 Chrome 布局通过模拟平台探针在真实 Chromium 中验证，原生安装包由对应系统的 GitHub runner 实际编译打包。macOS / Linux 物理机上的窗口拖动、系统对话框与安装体验仍应作为后续实机验收项。

## 平台现状

Lullquill 面向跨平台写作，同时坚持只发布经过真实验证的平台。

| 平台 | 当前状态 |
| --- | --- |
| Windows x64 | 已验证并分发：Tauri 2.13 + WebView2，自定义无边框标题栏，NSIS 安装包与便携 zip；浏览器 E2E、Rust 单测、原子写、NSIS 安装/卸载、实机冒烟与默认浅色视觉回归通过 |
| macOS（Apple Silicon / Intel） | 原生 Tauri Overlay 标题栏与系统交通灯、macOS `⌘/⇧/⌥` 快捷键显示；由 macOS arm64 与 Intel runner 构建并运行完整测试，发布 `macos-aarch64.dmg` 与 `macos-x64.dmg`。当前为 ad-hoc 签名的未公证构建，首次打开可能需在“系统设置 → 隐私与安全性”中允许 |
| Linux x86_64 | 原生窗口装饰、应用内菜单工具栏与 `Ctrl` 快捷键；在 Ubuntu 22.04 runner 构建并运行完整测试，发布 `linux-x86_64.deb` 与 `linux-x86_64.AppImage`（AppImage 已设置可执行位） |
| Web | 前端可在浏览器中运行，主题切换、编辑与 TS 回退可用；浏览器预览不支持原生文件对话框、任意路径保存与窗口控制。完整 Web 版需要接入浏览器持久化适配（如 File System Access API 或浏览器存储），原生 Rust 引擎可通过共享 WASM 核心等方案复用 |
| iOS / Android | 未支持。Tauri 2 的移动端能力可作为未来基础，但桌面优先的标题栏、悬停菜单、快捷键与最小宽度需要针对触控、软键盘、安全区和原生文件选择重新设计，并补充移动端打包签名 |

## 范围与已知限制

- **仅内置三套主题**：`GitHub 浅色`、`GitHub 深色`、`暖纸`，支持手动切换与本地持久化；暂不支持跟随系统自动切换、用户自定义主题或主题市场。
- **渐进式组件架构与按需加载**：对话框、表单、按钮、主题菜单与 Toast 使用 React/shadcn，分别拆为独立异步 chunk；主题菜单在首屏后水合，Sonner 在浏览器空闲或首次通知时加载，对话框首次打开时才请求。标题栏、桌面式菜单栏、大纲、源码切换与表格工具条仍由原生 TypeScript 控制器与令牌化 CSS 实现，未做全量 React 重写。
- **字数与大纲是去抖派生值**：输入、脏标记与窗口标题即时更新；字数、大纲与源码规范化在停止输入约 120–140 ms 后刷新，过期结果自动丢弃。
- **Rust 与浏览器回退的极少数 Unicode 边界差异**：`unicode-script` 与 WebView/Node ICU 使用的 Unicode 版本可能不同，极少数最新分配码点的计词归类可能不同；常用文字、CJK、假名、谚文、emoji 与标点由两套实现的测试覆盖。
- **原子写保留的边界**：仅尽力保留基本权限位，不复制 ACL、所有者或扩展属性；目标是符号链接时解析并原子更新真实目标、保留链接本身（悬空链接明确报错），硬链接仍会被新文件替换而解除；进程被强制终止可能遗留同目录 `.lullquill-*.tmp` 临时文件，但正式文件仍是完整的旧版本。不提供自动备份或版本历史。
- **没有导出与打印**：不支持 PDF / HTML / Word 导出或打印排版。
- **没有查找替换**：不支持全文查找、正则替换或跳转到行。
- **没有自动保存或崩溃恢复**：需要手动保存；应用不保留编辑历史或恢复副本。
- **没有拖放打开**：请使用“打开”对话框或启动参数。
- **没有图片上传或资源管理**：图片通过远程 URL、`data:image/` 或文档相对路径插入，不会自动上传或复制到 `assets/`。未保存的新文档没有目录基准，插入相对路径图片前请先保存并重新打开（或切换一次源码模式）；远程图片是否显示取决于网络与远端站点。
- **Markdown 往返会规范化**：表格会按列宽对齐填充，围栏代码块之外的连续空行会折叠、首尾空行会清理；围栏内部保留空行、缩进与尾随空格。不受支持的 HTML 按编辑器 schema 忽略或降级，不保证逐字节保留原始排版。
- **桌面安装包未签名**：Windows 可执行文件未代码签名，可能触发 SmartScreen；macOS 使用 ad-hoc 签名且未公证，可能被 Gatekeeper 拦截；Linux 包未签名。没有内置自动更新器。
- **界面语言**：应用界面与内置文案目前为简体中文。

## 参与贡献

欢迎报告缺陷、提出建议或改进文档。开始之前请阅读：

- [`CONTRIBUTING.md`](CONTRIBUTING.md)：开发环境、提交流程、测试与代码风格。
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) 与 [`docs/TESTING.md`](docs/TESTING.md)：架构、扩展与验证指南。
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)：社区行为准则。
- [`SECURITY.md`](SECURITY.md)：漏洞的私下报告方式与安全边界。
- [`SUPPORT.md`](SUPPORT.md)：使用问题、缺陷、功能建议与安全问题分别去哪里。
- [`CHANGELOG.md`](CHANGELOG.md)、[`ROADMAP.md`](ROADMAP.md) 与 [`docs/RELEASE.md`](docs/RELEASE.md)：版本记录、后续方向与发布手册。

## 许可证

Lullquill 以 [MIT License](LICENSE) 开源，版权行为 `Copyright (c) 2026 Lullquill Contributors`。第三方依赖遵循各自的开源许可。Lullquill 与 GitHub、Microsoft 没有关联，相关名称仅用于说明配色或兼容格式。
