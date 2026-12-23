# Lullquill

**落笔无声。**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml)
[![Rust + Tauri](https://img.shields.io/badge/Rust%20%2B%20Tauri-2.13-000000?logo=rust&logoColor=white)](https://www.tauri.app/)
[![Platform: Windows x64](https://img.shields.io/badge/Platform-Windows%20x64-0078D6)](#下载与安装windows-x64)

简体中文 | [English](README.en.md)

Lullquill（**Lull** + **Quill**）是一张安静的白纸：一款面向 Windows x64 的轻量、所见即所得（WYSIWYG）Markdown 编辑器。没有源码/预览分栏，没有账号、云同步或弹窗打扰；像在文档里直接写字一样输入 Markdown，语法随即变成排版结果。

桌面外壳由 **Rust + Tauri 2.13** 驱动，编辑内核由 **TypeScript + TipTap 3 / ProseMirror** 驱动，界面是原生 TypeScript 与手写 CSS。它只提供 GitHub 浅色主题，只专注一件事：把基础写作做好。

![Lullquill 欢迎页](docs/screenshots/overview.png)

## 为什么是 Lullquill

- **所见即所得**：标题、强调、列表、任务、引用、代码块、表格与图片都在同一张纸面上完成，不需要来回切换预览。
- **克制而完整**：覆盖日常写作所需的基础 Markdown 与 GitHub Flavored Markdown（GFM），不堆叠用不到的功能。
- **本地优先**：打开、编辑、保存都在本机完成；文件是标准 `.md`，不锁定格式，也不依赖网络。
- **安静的设计**：GitHub 浅色排版、单一书写列、克制的动效，并尊重系统的“减少动态效果”偏好。

## 功能特性

### 所见即所得编辑

- 在文档中直接键入 Markdown，实时呈现排版结果：
  - `# ` 至 `###### ` 生成一至六级标题；`---` 等分隔线语法生成水平分隔线。
  - `**加粗**`、`*斜体*`、`~~删除线~~`、`` `行内代码` ``、`[文字](链接)`、`![描述](图片)` 实时转换为对应格式。
  - `- `、`* `、`+ ` 生成无序列表，`1. ` 生成有序列表，`> ` 生成引用；```` ```rust ```` 等围栏代码块带语法高亮。
  - 任务列表支持 `- [ ] `、`1. [x] ` 等写法，也支持嵌套列表。在已有任务项内输入 `[ ] ` 或 `[x] ` 只切换当前项的完成状态，不会留下字面标记；点击复选框同样可以切换。
- 粘贴 Markdown 时自动解析为富文本，覆盖标题、列表、任务、引用、表格、代码块等；单行行内 Markdown 粘贴到段落中仍保持行内。来自网页的富文本 HTML 保留原有结构，普通文本不会被误转换。
- 支持 GFM 表格（含列对齐）。光标位于表格内时出现上下文工具条：**加行、加列、删行、删列、删除表格**；`Tab` / `Shift+Tab` 在单元格间移动。
- 代码块由 [lowlight](https://github.com/wooorm/lowlight) 高亮，配色取自 GitHub 浅色系；`Tab` 缩进，`Ctrl+Enter` 在代码块后新建段落。
- 支持撤销/重做、列表缩进与取消缩进、清除格式等基础编辑操作。
- 底部状态栏实时显示字数与字符数：CJK 字符逐字计 1，连续拉丁字母/数字计 1 个词，忽略标点；字符数统计非空白字符。富文本与源码模式口径一致。

### Typora 风格的界面与交互

- 无边框窗口与自绘标题栏：品牌标识、中文菜单栏（文件 / 编辑 / 段落 / 格式 / 视图 / 帮助）、居中的文件名与未保存圆点、大纲按钮、最小化 / 最大化·还原 / 关闭按钮；标题栏可拖动、双击最大化。
- GitHub 浅色 Markdown 排版：居中的书写列、标题分隔线、引用边框、行内代码底色、链接与任务复选框、表头与代码块高亮。
- **大纲侧栏**（`Ctrl+Shift+L`）：按标题层级缩进，随光标与滚动高亮当前章节；点击标题平滑滚动并定位光标。开合偏好保存在本地，不写入文档。
- **源码模式**（`Ctrl+/`）：在所见即所得与原始 Markdown 之间切换。源码中可继续编辑、实时更新字数、未保存状态与大纲；返回富文本时重新解析并同步。`Tab` 插入两个空格，`Shift+Tab` 取消行首缩进。
- 链接、图片、快捷键速查与关于对话框；菜单支持鼠标、方向键、Enter、Esc 与点击外部关闭；模态框带焦点陷阱与焦点恢复。
- 轻量 toast 提示；在 `prefers-reduced-motion` 下禁用非必要动效。

### 本地文件工作流

- 新建、打开、保存、另存为、退出；打开与保存使用 Windows 原生对话框，文件类型过滤 Markdown 文本。
- 精确的未保存状态：比较“当前规范化 Markdown”与“上次打开/保存基线”。改动后又撤销回原样会恢复为“已保存”，不会误报。
- 新建、打开、退出以及系统关闭（`Alt+F4`、任务栏关闭等）时如有未保存修改，统一弹出 **保存 / 不保存 / 取消**。只有保存成功才继续原操作；另存为被取消或保存失败时停留在当前文档。
- 读取支持 UTF-8（含 BOM）与带 BOM 的 UTF-16 LE/BE，换行统一为 LF；非法编码明确报错，不静默替换。保存为 UTF-8 无 BOM；无扩展名的路径自动补 `.md`。
- 支持通过启动参数直接打开 Markdown 文件（含中文与空格路径）；只取第一个非选项参数。
- 链接默认只移动光标，`Ctrl+单击` 才交给系统默认程序打开，且仅允许 `http://`、`https://`、`mailto:`。
- 图片支持远程 `http(s)` 地址、`data:image/` 与本地相对路径。相对路径图片按当前已打开文件所在目录解析，经 Tauri asset protocol 显示，写回 Markdown 时仍保留原始相对路径。

## 界面预览

| 直接在文档里写作 | 大纲侧栏 |
| --- | --- |
| ![所见即所得写作界面](docs/screenshots/editing.png) | ![大纲侧栏](docs/screenshots/outline.png) |

随包示例位于 [`examples/示例文档.md`](examples/示例文档.md)，安装后也可以用 Lullquill 直接打开体验。

## 下载与安装（Windows x64）

> Lullquill 目前处于 **v0.1.0**。仓库正式公开后，安装包与便携版通过 GitHub Releases 分发；当前源码仓库不提交二进制产物。请只从本仓库的 Releases 或自己从源码构建的产物安装。

### 获取方式

- **GitHub Releases**：仓库公开后，在本仓库的 Releases 页面下载 `v0.1.0` 对应附件。每个 Release 同时提供 `SHA256SUMS.txt`。
- **本地构建产物**：源码目录执行构建与打包后，产物位于被 `.gitignore` 忽略的 `release/`：

| 产物 | 说明 |
| --- | --- |
| `release/Lullquill_0.1.0_x64-setup.exe` | NSIS 安装包。按当前用户安装（`currentUser`，无需管理员权限），创建开始菜单与桌面快捷方式，并带卸载程序。 |
| `release/Lullquill_0.1.0_windows-x64-portable.zip` | 便携版。解压即用，包含 `Lullquill.exe`、`WebView2Loader.dll`、`使用说明.txt` 与 `示例文档.md`。 |
| `release/SHA256SUMS.txt` | 上述两个分发文件的 SHA-256 校验和。 |

### 校验下载

校验和随每次构建写入 `release/SHA256SUMS.txt` 或 GitHub Release 附件。下载后可在 PowerShell 中核对：

```powershell
Get-FileHash -Algorithm SHA256 .\Lullquill_0.1.0_x64-setup.exe
# 与 SHA256SUMS.txt 中同名文件的摘要逐字比对（不区分大小写）
```

**系统要求**

- Windows 10 或 Windows 11，x64。
- Microsoft Edge WebView2 Runtime（Windows 11 通常已自带；缺失时请从 Microsoft 官方渠道安装 Evergreen Runtime）。
- 约 2 MiB 的安装包/便携包体积，不含 WebView2 运行时；解压与运行需要可写的用户临时目录。

**安装版**

1. 运行 `Lullquill_0.1.0_x64-setup.exe`，按向导完成安装。
2. 从开始菜单或桌面快捷方式启动 Lullquill。
3. 在“设置 → 应用”或开始菜单中运行卸载程序，可移除应用与快捷方式。

**便携版**

1. 将 `Lullquill_0.1.0_windows-x64-portable.zip` **完整解压**到一个有写入权限的目录，不要在压缩包预览窗口中直接运行。
2. 确认 `WebView2Loader.dll` 与 `Lullquill.exe` 位于同一目录。GNU 工具链构建的 `Lullquill.exe` 动态依赖这个同目录 DLL，缺少时无法启动。
3. 双击 `Lullquill.exe`。移动便携版时请整体移动整个文件夹。

> **关于 SmartScreen**：当前 Windows 可执行文件尚未使用代码签名证书签名，首次运行可能出现 Microsoft Defender SmartScreen 提示。请在确认文件来自本仓库或可信构建、且 SHA-256 与官方校验和一致后再决定是否运行；不要从来源不明的网盘或转载站下载。

## 快速上手

1. 首次启动会打开一份可编辑的欢迎文档。它是普通草稿，不会被自动写回安装目录。
2. 按 `Ctrl+N` 得到空白文档，直接开始书写。例如输入 `# 标题`、`- 列表`、`> 引用` 或围栏代码块（```` ```rust ````），观察 Markdown 即时排版。
3. 按 `Ctrl+S` 保存。首次保存会弹出原生“另存为”对话框；文件名不带扩展名时自动保存为 `.md`。标题栏的未保存圆点消失、状态栏显示“已保存”即表示已写盘。
4. 按 `Ctrl+Shift+L` 打开大纲；按 `Ctrl+/` 查看或修改原始 Markdown，再按一次返回排版视图。
5. 按 `Ctrl+O` 打开已有 `.md` 文件；也可以把文件路径作为第一个参数传给 `Lullquill.exe`。

## 快捷键

Windows 下修饰键为 `Ctrl`。应用内“帮助 → 快捷键速查”列出同样的内容；菜单项会显示当前模式和可用状态。

| 分类 | 快捷键 |
| --- | --- |
| 文件 | `Ctrl+N` 新建 · `Ctrl+O` 打开 · `Ctrl+S` 保存 · `Ctrl+Shift+S` 另存为 · `Ctrl+Q` 退出 |
| 编辑 | `Ctrl+Z` 撤销 · `Ctrl+Y` 重做 · `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+A` 剪切 / 复制 / 粘贴 / 全选 |
| 段落 | `Ctrl+0` 正文 · `Ctrl+1` … `Ctrl+6` 一至六级标题 · `Ctrl+Shift+Q` 引用 · `Ctrl+Shift+K` 代码块 · `Ctrl+Shift+[` 有序列表 · `Ctrl+Shift+]` 无序列表 · `Ctrl+Shift+X` 任务列表 · `Ctrl+T` 插入 3×3 表格（含表头） |
| 行内格式 | `Ctrl+B` 加粗 · `Ctrl+I` 斜体 · `Alt+Shift+5` 删除线 · `Ctrl+E` 行内代码 · `Ctrl+K` 超链接 · `Ctrl+Shift+I` 图片 |
| 视图 | `Ctrl+Shift+L` 切换大纲 · `Ctrl+/` 切换源码模式 |
| 编辑技巧 | 代码块内 `Ctrl+Enter` 在其后新建段落 · 列表/任务项内 `Tab` / `Shift+Tab` 缩进或取消缩进 · 表格内 `Tab` / `Shift+Tab` 移动单元格 · `Ctrl+单击` 打开外部链接 · `Esc` 关闭菜单或对话框 |

说明：段落与行内格式命令仅在所见即所得模式生效；源码模式保留文件、视图、剪贴板与原生撤销/重做行为。水平分隔线可通过输入规则或“段落”菜单插入。

## 技术架构

Lullquill 是 **Rust 桌面外壳 + TypeScript 编辑前端**的混合架构：不是纯 Rust GUI，也不是 React / Vue 应用。

| 层 | 技术 | 职责 |
| --- | --- | --- |
| 桌面外壳 | Rust + Tauri 2.13 | 无边框窗口与窗口控制、关闭拦截与 `force_close`、原生对话框插件、文件编码解码与读写、外部链接白名单、启动参数、窗口事件桥接 |
| 编辑内核 | TypeScript + TipTap 3 / ProseMirror + `@tiptap/markdown` + lowlight | 富文本文档模型、输入规则、剪贴板解析、GFM 往返序列化、代码高亮、表格与任务编辑 |
| 界面 | 原生 TypeScript + 手写 CSS | 自绘标题栏、中文菜单、大纲、状态栏、模态框、toast、GitHub 浅色主题与响应式布局 |
| 构建与打包 | Vite 7、tsc、Tauri CLI 2.13、NSIS | 类型检查、前端打包、Rust release 优化、Windows 安装包与便携分发 |

```text
┌──────────────────────────── WebView2 前端（src/）────────────────────────────┐
│  原生 TypeScript UI：标题栏 · 菜单 · 大纲 · 状态栏 · 对话框 · toast          │
│                              │ 调用 / 事件                                   │
│                              ▼                                               │
│  应用控制器 app.ts：文档状态 · 未保存判定 · 保存/关闭流程 · 快捷键 · 工具条  │
│          │                                        │                          │
│          ▼                                        ▼                          │
│  TipTap 3 / ProseMirror  ◀── Markdown 解析/序列化 ──▶  纯函数库 lib/         │
│  输入规则 · 表格 · 任务 · lowlight · 相对图片渲染      markdown / text / url │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ Tauri IPC：invoke 命令 / emit 事件
┌───────────────────────────────▼──────────────────────────────────────────────┐
│ Rust + Tauri 2.13（src-tauri/）                                              │
│ commands.rs → fs_ops.rs（编码/路径/读写） · url_policy.rs（链接白名单）       │
│              startup.rs（启动参数） · close_state.rs（关闭状态）             │
│ events.rs：CloseRequested → app-close-requested；Resized → window-maximized  │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                ▼
           Windows：本地文件系统 · 原生对话框 · 默认浏览器 / 邮件客户端
```

更完整的模块职责、关闭状态机、命令契约、Markdown 规范化与扩展指南见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

## 项目结构

```text
Lullquill/
├─ src/                         前端 TypeScript 源码
│  ├─ main.ts                   入口：挂载样式与主应用
│  ├─ app.ts                    应用控制器：文档生命周期、模式切换、大纲、快捷键、表格工具条
│  ├─ bridge.ts                 Tauri invoke / 事件 / 原生对话框的薄封装
│  ├─ editor/
│  │  ├─ extensions.ts          TipTap 扩展装配：任务输入规则、链接/图片序列化、相对图片解析
│  │  └─ paste.ts               剪贴板 Markdown 解析与插入
│  ├─ lib/
│  │  ├─ markdown.ts            规范化、粘贴识别、源码大纲提取
│  │  ├─ text.ts                字数/字符统计
│  │  ├─ url.ts                 链接/图片地址规范化与安全判断
│  │  ├─ welcome.ts             欢迎文档
│  │  └─ icons.ts               内联 SVG 图标
│  ├─ ui/                       menubar / menus / modal / dialogs
│  └─ styles/                   base / shell / editor / highlight / overlays
├─ src-tauri/                   Rust 桌面外壳
│  ├─ src/main.rs               构建 Tauri 应用、注册插件与命令
│  ├─ src/commands.rs           8 个前端可调用的 Tauri 命令
│  ├─ src/fs_ops.rs             解码、换行归一、路径处理、读写与单测
│  ├─ src/url_policy.rs         外部链接白名单与单测
│  ├─ src/startup.rs            启动参数筛选与单测
│  ├─ src/events.rs             窗口事件 → 前端事件桥接
│  ├─ src/close_state.rs        强制关闭状态标志与单测
│  ├─ capabilities/default.json 主窗口权限：core:default、dialog:default
│  ├─ tauri.conf.json           窗口、CSP、asset 协议、NSIS 配置
│  ├─ Cargo.toml / Cargo.lock   依赖与可复现构建
│  └─ icons/                    应用图标
├─ tests/                       Vitest 单测：markdown / roundtrip / text / url
├─ scripts/
│  ├─ e2e-check.mjs             本机 Edge headless 端到端检查
│  └─ visual-check.mjs          多尺寸视觉检查截图
├─ examples/示例文档.md         可选的练习文档
├─ docs/
│  ├─ ARCHITECTURE.md           架构与扩展指南
│  ├─ TESTING.md                测试策略、清单与排障
│  ├─ RELEASE.md                维护者发版手册
│  └─ screenshots/              产品截图（随仓库提交）
├─ assets/icon.svg              品牌图标源文件
├─ public/                      Vite 原样复制的静态资源
├─ .github/                     CI、Issue Forms、PR 模板、Dependabot
├─ release/                     本地分发包（被 .gitignore 忽略，不提交）
└─ package.json / vite.config.ts / tsconfig.json
```

## 本地开发、测试与构建

### 环境要求

- Windows 10/11 x64，PowerShell。
- Node.js 20 或更高版本与 npm（CI 使用 Node 22）。
- Rust stable（`rustc` / `cargo` 在 `PATH` 中）。开发机使用 `rustc 1.100.1` 的 `x86_64-pc-windows-gnu` 工具链；CI 使用 `windows-latest` 默认的 MSVC 工具链，二者均可构建与测试。
- Microsoft Edge WebView2 Runtime；运行浏览器 E2E 还需要本机安装 Microsoft Edge（`playwright-core` 不下载额外浏览器）。

### 常用命令

```powershell
# 安装依赖（干净环境或 CI 使用 npm ci）
npm install

# 仅浏览器预览：http://127.0.0.1:1420/
# 可编辑、菜单、大纲、源码模式可用；原生文件对话框与窗口控制会提示预览模式不支持
npm run dev

# 前端类型检查 + 生产构建到 dist/
npm run build

# 前端单元测试（Vitest）
npm test

# Rust 单元测试（Tauri 宏需要 dist/ 已存在，因此先执行 npm run build）
cargo test --manifest-path src-tauri/Cargo.toml --locked

# 桌面调试版：Tauri 配置没有 devUrl，cargo run 使用内嵌 dist/
npm run build
cargo run --manifest-path src-tauri/Cargo.toml

# 生成 release 与 NSIS 安装包（内部会先运行 npm run build）
npm run tauri build -- --bundles nsis
```

- NSIS 安装包原始输出位于 `src-tauri/target/release/bundle/nsis/`，发布前由维护者按 [`docs/RELEASE.md`](docs/RELEASE.md) 整理为 `release/` 下的命名产物与校验和。
- Rust release 可执行文件位于 `src-tauri/target/release/`；便携分发必须附带同目录的 `WebView2Loader.dll`（GNU 构建动态依赖该 DLL）。
- 使用 GNU 工具链链接 release 时可能出现 `.rsrc merge failure: multiple non-default manifests` 警告。这是多份资源清单合并时的已知无害提示，不影响生成程序运行；实际产物仍须通过安装、启动与卸载验证。
- 浏览器 E2E：先在一个终端运行 `npm run dev`，再在另一个终端运行 `node scripts/e2e-check.mjs`。脚本使用本机 Edge 真实键鼠输入，截图与报告写入被忽略的 `scripts/screenshots/`。可选场景过滤、环境变量与完整验收清单见 [`docs/TESTING.md`](docs/TESTING.md)。

## 验证结果（v0.1.0 基线）

下表是 v0.1.0 的本地验证基线；最新结果以仓库 CI 运行记录与发布前复核为准。

| 验证项 | 结果 |
| --- | --- |
| 前端单元测试（Vitest） | 4 个文件，**44 passed / 0 failed** |
| Rust 单元测试（`cargo test`） | **68 passed / 0 failed**：文件读写、编码、换行、路径、URL 白名单、关闭状态机、启动参数 |
| 浏览器 E2E（本机 Edge headless，真实键鼠输入） | 15 个场景组，**283 passed / 0 failed**；无控制台错误、无 `pageerror` |
| 生产前端构建 | `tsc --noEmit` 通过；Vite 构建通过；生产包不包含仅开发环境可用的调试钩子 |
| 真实 release 程序 | 任务输入规则、嵌套列表、菜单 Esc 回归通过；启动参数打开 UTF-8 文件、相对路径本地图片加载、编辑后 `Ctrl+S` 写盘、关闭拦截与“不保存”退出均通过 |
| 原生对话框（release） | Windows 原生“另存为”（无扩展名自动补 `.md`、标题更新、未保存状态清除）与“打开”（中文文件名示例文档）均通过 |
| NSIS 安装包 | 静默安装到临时目录成功；安装目录包含 `Lullquill.exe`、`WebView2Loader.dll` 与卸载程序；开始菜单/桌面快捷方式与卸载项正常；安装后可启动渲染；卸载后目录、快捷方式与注册表项清理 |
| 便携版 zip | 完整解压后直接运行成功；`Lullquill.exe` 仅依赖 Windows 系统 DLL 与同目录 `WebView2Loader.dll`，不依赖 MinGW 运行库 |

## 范围与已知限制

v0.1.0 有意聚焦“基础 Markdown 所见即所得写作 + 打开/保存”，以下能力**当前不包含**：

- **仅 GitHub 浅色主题**：没有深色模式、主题切换或自定义 CSS。
- **没有导出与打印**：不支持 PDF / HTML / Word 导出，也不提供打印排版。
- **没有查找替换**：不支持全文查找、替换、正则搜索或跳转到行。
- **没有自动保存或崩溃恢复**：需要手动保存；应用不保留编辑历史或备份副本。
- **没有拖放打开**：不能把文件拖进窗口打开；请使用“打开”对话框或启动参数。
- **没有图片上传或资源管理**：不会上传图床，也不会自动把图片复制到 `assets/`；图片通过地址插入（远程 URL、data URI 或文档相对路径）。
- **没有公式、Mermaid、脚注、目录语法、HTML 块、协同编辑或插件系统**；也没有拼写检查、多标签页或最近文件列表。
- **相对路径图片的解析基准**：按当前**已打开文件**所在目录解析。尚未保存的新文档没有目录基准，请先保存并重新打开（或切换一次源码模式）后再插入相对路径图片。远程图片是否可显示取决于网络与远程站点。
- **Markdown 往返会规范化**：表格会按列宽做对齐填充，围栏代码块之外的连续空行会折叠、首尾空行会清理；围栏内部保留空行、缩进与尾随空格。不受支持的 HTML 会按编辑器 schema 忽略或降级，不保证逐字节保留原始排版。
- **仅 Windows x64**：没有 macOS / Linux 安装包，也未在 ARM64 上发布。
- **未签名的 Windows 可执行文件**：可能触发 SmartScreen；请核对来源与 SHA-256。应用没有内置自动更新器。
- **大文档性能**：每次编辑会序列化并规范化整篇 Markdown 以计算未保存状态与统计，超大文档可能出现输入延迟；详见架构文档的性能说明。

## 参与贡献

欢迎报告缺陷、提出建议或改进文档与代码。开始之前请阅读：

- [`CONTRIBUTING.md`](CONTRIBUTING.md)：开发环境、提交流程、测试与代码风格。
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)：社区行为准则（Contributor Covenant v2.1）。
- [`SECURITY.md`](SECURITY.md)：漏洞的私下报告方式与安全边界；请勿在公开 Issue 中披露漏洞细节。
- [`SUPPORT.md`](SUPPORT.md)：使用问题、缺陷、功能建议与安全问题分别去哪里。
- [`CHANGELOG.md`](CHANGELOG.md) 与 [`ROADMAP.md`](ROADMAP.md)：版本变更与后续方向（路线图不构成时间承诺）。

## 许可证

Lullquill 以 [MIT License](LICENSE) 开源，版权行为 `Copyright (c) 2026 Lullquill Contributors`。第三方依赖遵循各自的开源许可。Lullquill 与 Typora、GitHub、Microsoft 没有关联，相关名称仅用于说明设计灵感或兼容格式。
