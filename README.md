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

> [!NOTE]
> 当前版本 **v0.1.4**（版本准备中，尚未发布）：修复 Windows 安装版升级时的单实例自动替换、所见即所得空文档残留垂直滚动条，以及重开已保存空文档时先闪现欢迎正文再清空的问题，并将全部工具脚本与首屏主题引导源文件迁移为 TypeScript。真机 QA 后进一步纳入干净文件误标未保存、普通列表任务标记（含有序列表拆分后的 Markdown 往返）、同目录选择焦点与异步读取防护、菜单栏点击、标签栏滚轮横向滚动，以及多脏标签退出后的活动标签、源码视图、原始草稿及保存挂起期间新键入不丢失的回归修复。同时完成中键关闭标签、首次欢迎占位原地转为普通空白文档、恢复草稿内嵌图片可读预览等体验润色，并让带启动文件的冷启动不再闪现欢迎正文。0.1.3 引入的写作界面、同目录快速选择和“打开方式”能力保持不变。发布后请从 [GitHub Releases](https://github.com/Blackn-L/Lullquill/releases/latest) 下载安装包与校验和，或直接从源码构建。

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
- **三层令牌契约**：`--lq-raw-*` 原始色板 → `--lq-*` 语义令牌（113 项，涵盖画布/表面、文字层级、边框、强调/危险/成功、焦点、表单、编辑器排版、语法高亮、阴影与遮罩）→ Tailwind / shadcn 映射。正文、代码高亮、菜单、对话框、大纲、状态栏与 Toast 都由同一套令牌驱动，组件不内联主题颜色；活动标签的抬升阴影 `--lq-shadow-tab` 也在三套主题中分别定义。
- **新增主题只需补齐契约**：在 `src/styles/tokens.css` 添加一个完整主题块、在 `src/lib/theme-store.ts` 的 `THEMES` 注册元数据即可（`src/lib/themes.ts` 保留原有桶导出）；`tests/theme.test.ts` 会校验各主题令牌完备、引用可解析、对比度、持久化与回退。
- **可访问的浮层**：对话框、表单字段、按钮、主题选择菜单与 Toast 使用 `src/components/ui/` 的 shadcn/ui 组件（Radix Dialog / DropdownMenu / Sonner）。焦点陷阱、Esc/遮罩关闭、关闭后焦点恢复与单选语义由成熟原语提供。
- **哑光标签栏（v0.1.3）**：活动标签不再使用顶部高饱和蓝色强调线，而是哑光中性画布胶囊（圆角 8px，标签栏高 38px），仅由 `--lq-shadow-tab` 的轻微外阴影抬升；键盘聚焦时仍显示实心语义焦点环。滚动视口为外阴影留出 3px 绘制区而不再裁切它，点击、ARIA、溢出滚动与窄屏表现保持不变。
- **克制的桌面交互**：无边框窗口与自绘标题栏、中文菜单栏、大纲侧栏、源码切换、表格工具条继续采用贴合桌面习惯的交互，并全部主题化。所有动效尊重 `prefers-reduced-motion`。

### 专注的写作工作流

- **大纲侧栏**（`Ctrl+Shift+L`）：按标题层级缩进，随光标与滚动高亮当前章节；点击标题定位光标并滚动到视野中部。开合偏好保存在本地，不写入文档。
- **源码模式**（`Ctrl+/`）：在所见即所得与原始 Markdown 之间切换。源码输入即时更新文本与脏标记，字数、大纲与规范化在短暂停顿后统一刷新；`Tab` 插入两个空格，`Shift+Tab` 取消行首缩进。
- **链接与图片**：对话框支持添加、编辑、移除链接，校验协议并自动补全裸域名；图片支持远程 `http(s)`、`data:image/` 与本地相对路径；相对路径按当前文档目录解析，写回 Markdown 时仍保留原始相对路径。
- 链接、图片、快捷键速查与关于对话框；菜单支持鼠标、方向键、Enter、Esc 与点击外部关闭；Toast 单条展示最新消息并自动消失。
- **关于页 GitHub Star 入口（v0.1.3）**：“帮助 → 关于 Lullquill”显示版本、品牌标识与仓库链接 <https://github.com/Blackn-L/Lullquill>，可点击“在 GitHub 上为 Lullquill 点个 Star”。桌面端经白名单校验的 `open_external` 交给系统默认浏览器；浏览器预览不会回退到 `window.open`、新标签页或弹窗。

### 查找替换、图片资源与多文档

- **查找与替换**（`Ctrl+F` / `Ctrl+H`）：同时适用于所见即所得与源码模式。查找为不重叠的字面量匹配，支持 **区分大小写** 与 Unicode 友好的 **全词匹配**；所有匹配同时高亮、当前匹配单独强调，`Enter` / `Shift+Enter`（或 `F3` / `Shift+F3`）循环跳转，`Esc` 关闭并回到编辑区。富文本模式匹配可见正文、可跨同一段落内的加粗/斜体/链接等行内格式，不跨硬换行、图片或块边界；源码模式按原始 Markdown 匹配。替换当前项与全部替换都只做字面量替换（`$&`、`$1`、`$$` 等没有特殊含义），并继承替换起点处有效的行内格式（粗体、斜体、链接、行内代码等）。所见即所得的全部替换为单次可撤销事务；源码替换通过原生编辑管线进入 textarea 撤销栈，一次替换对应一步并保留此前键入历史（在 Windows Edge/WebView2 实测，其他 WebView 不支持原生可撤销插入时会明确提示并采用显式降级或取消）。输入法组合期间不触发快捷键。
- **本地恢复草稿**：每次修改同时启动约 1.2 秒尾随去抖与最长 5 秒等待：停手约 1.2 秒后写入最新草稿，即使持续输入也至少约每 5 秒刷新一次快照。未保存内容写入应用数据目录的独立恢复区（`recovery/`，每标签一份原子写入的快照；最多 50 MiB 文档、序列化后 64 MiB）；不会写入或覆盖原 Markdown 文件。应用异常退出后再次启动会逐份提示 **恢复草稿 / 丢弃 / 稍后处理**，显示标题、原路径、保存时间与摘要。恢复的草稿保持未保存状态，保存或明确放弃后才清除；若原文件丢失，草稿作为未命名文档恢复。这是有限的恢复副本，不是版本历史。
- **外部修改检测与冲突安全保存**：桌面端对已保存文件定时（约 3 秒）及窗口聚焦时核对内容指纹。干净标签遇到外部修改会重新载入磁盘版本；有未保存修改时提示 **重新载入磁盘版本 / 覆盖磁盘文件 / 另存为… / 取消**，不会静默覆盖任一版本。外部删除或移动后本地文字仍保留：干净文档转为待保存，保存时提供 **重新创建文件 / 另存为… / 取消**。每次保存由 Rust 在按目标串行化的锁内比较预期指纹并原子写入，发现冲突返回最新磁盘状态而非直接写入。
- **粘贴或拖入图片**：已保存的文档中，可在编辑区粘贴剪贴板位图，或拖入本地图片文件；也支持从文件拖放导入。Lullquill 在文档同级 `assets/` 中保存 PNG、JPEG、GIF、WebP 或 BMP（最大 20 MiB，按文件魔数校验真实格式），并以文档相对路径插入 Markdown，所见即所得与源码模式均可使用。文件名经过清理，同名不覆盖既有资源。未保存的文档和浏览器预览没有本地写入基准，会提示先保存；远程图片不下载、不上传。
- **图片资源管理**（“格式 → 图片资源…”）：列出 `assets/` 中的图片并区分 **已被文档引用 / 未引用 / 文档引用但文件缺失**；可预览并重命名图片，成功后同步改写文档中指向该资源的精确引用，其他资源、链接与代码块不受影响。清理仅允许选中未引用的文件，将其移动到文档目录下的 `.lullquill-trash/assets/<时间戳>/` 而非永久删除；需要恢复时可将文件移回 `assets/`。已保存的本地相对路径图片、远程 URL 与 `data:image/` 仍可通过原有图片对话框插入。
- **多标签页与最近文件**：`Ctrl+N`、打开文件、“最近文件…”或标签栏 `+` 打开新标签；`Ctrl+W` 关闭当前标签，`Ctrl+Tab` / `Ctrl+Shift+Tab` 循环切换，标签支持点击、方向键以及 Enter/空格。关闭未保存标签会逐个确认；退出会处理全部脏标签。会话重启时恢复标签列表、活动标签、所见即所得选区（仍有效时）与编辑器滚动位置，并从磁盘重新读取干净文件；脏内容只从恢复草稿提示恢复，不会把全文存进会话清单。最近文件对话框保留最多 10 条本地路径，仅存本机、可清空；重新打开已打开的文件会聚焦现有标签。**架构边界**：单窗口共用一个编辑器实例，切换标签会先刷新旧标签草稿与恢复副本再重新挂载，因此不保留各标签独立的撤销历史；返回标签时使用所见即所得模式，不按标签记录显示模式。后台保存、恢复写入与外部校验携带标签身份，迟到结果不会误改其他标签。
- **同文件夹 Markdown 快速选择（v0.1.3）**：标签栏右侧的文件夹胶囊以当前文档所在文件夹命名；窄窗口（≤700px）收缩为仅文件夹图标的按钮，仍保留完整无障碍名称。点击后以 Radix 下拉菜单**只读**列出当前文档所在文件夹这一层的普通文件：不递归子目录、不读取任何文件内容、不创建或改写任何文件，跳过符号链接、junction 等非普通目录项。扩展名接受 `md`、`markdown`、`mdown`、`mkd`、`txt`（仅 ASCII 忽略大小写），按文件名 Unicode 小写升序排序，小写后相同再以原名定序。菜单显示文件夹名、完整路径与篇数（空文件夹显示 `0 篇` 与说明）；当前活动标签以中性高亮与 ✓ 标出，已打开但有未保存修改的标签带琥珀色圆点。点击条目会打开新标签；若同一文件已在标签中打开则聚焦已有标签，不重复打开。未保存文档（如欢迎页）仅提示保存后启用，不发起列目录请求；加载中、空文件夹与读取失败都有就地状态，失败不影响当前文档。桌面端命令 `list_folder_markdown_files(documentPath)` 在 Rust `spawn_blocking` 中执行。

### 本地文件与可靠性

- 新建、打开、最近文件、保存、另存为、退出；使用原生打开/保存对话框。新建、打开标签、关闭标签、退出及系统关闭（`Alt+F4`、任务栏关闭等）时如有未保存修改，统一弹出 **保存 / 不保存 / 取消** 确认；保存多个脏标签时逐个处理，任一取消或失败则停止，只有成功才继续原操作。
- 读取支持 UTF-8（含 BOM）与带 BOM 的 UTF-16 LE/BE，换行统一为 LF；非法编码明确报错。保存为 UTF-8 无 BOM；无扩展名路径自动补 `.md`；支持通过启动参数打开 Markdown 文件（含中文与空格路径）。
- **原子写入与条件保存**：Rust 在目标同目录独占创建临时文件，完整写入并 `sync_all` 后原子重命名替换；中途失败会清理临时文件并保留原文件。普通保存使用内容指纹检查外部变化，冲突时不会直接覆盖；保存与恢复副本写入均为每标签串行，读取、写入与分析均在阻塞线程池执行，不阻塞窗口消息循环。
- **编辑热路径不序列化全文**：所见即所得模式每次编辑只重算变更 ProseMirror 节点及祖先的结构指纹，并递增修订号；不再逐键调用整篇 Markdown 序列化/规范化/字数/大纲遍历。异步返回的过期结果按修订号丢弃。
- **Rust 原生文本引擎**：桌面端由 `pulldown-cmark` 拉取可见正文并统计字数；源码分析一次返回统计、大纲与规范化 Markdown，避免为统计重建 ProseMirror 文档。含原始 HTML、`<br>`、自动链接或空任务标记等富文本特有写法的源码自动使用同一富文本解析口径统计可见文本，确保切换模式数字一致；浏览器预览与非 Tauri 环境整体使用同口径 TypeScript 回退。
- 外部链接默认只移动光标；`Ctrl+单击` 才交给系统默认程序，且仅允许 `http://`、`https://`、`mailto:`。
- **Windows 安装版附加 Markdown“打开方式”（v0.1.3）**：NSIS 安装包通过 `src-tauri/nsis/file-associations.nsh`（`bundle.windows.nsis.installerHooks`）在安装或升级到本版后，为当前用户注册自有的 `Lullquill.Markdown` ProgID，并在 `md`、`markdown`、`mdown`、`mkd` 的 `OpenWithProgids` 下附加候选；同时登记 `Applications\<可执行文件>.exe` 的 `SupportedTypes`/打开命令与每用户 `Capabilities`/`RegisteredApplications`，使资源管理器“打开方式”与 Windows“设置 → 默认应用”能够发现 Lullquill。钩子刻意不使用 Tauri `bundle.fileAssociations`（其宏会覆盖扩展名默认处理程序，重装时的备份也可能在卸载后留下悬空 ProgID），从不写入扩展名默认值或受保护的 `UserChoice`，不改变现有默认应用，也不登记 `.txt`；卸载只移除钩子自有的键值，共享容器仅在为空时删除。**便携 zip 不运行安装钩子，不会注册文件关联或“打开方式”**；v0.1.4 最终稳定工作树的 debug 与 release 优化两种 NSIS 均已在真实 Windows 机器验证登记、旧版运行时静默就地升级、运行中覆盖重装后保留及卸载清理（见下文验证结果；release 产物为本地未签名构建，尚未上传 GitHub 或对外发布）。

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
| 文件 | `Ctrl+N` 新建标签 · `Ctrl+O` 打开 · `Ctrl+S` 保存 · `Ctrl+Shift+S` 另存为 · `Ctrl+W` 关闭标签 · `Ctrl+Tab` / `Ctrl+Shift+Tab` 下一个 / 上一个标签 · `Ctrl+Q` 退出 |
| 编辑 | `Ctrl+Z` 撤销 · `Ctrl+Y` 重做 · `Ctrl+F` 查找 · `Ctrl+H` 查找并替换 · `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+A` 剪切 / 复制 / 粘贴 / 全选 |
| 段落 | `Ctrl+0` 正文 · `Ctrl+1` … `Ctrl+6` 一至六级标题 · `Ctrl+Shift+Q` 引用 · `Ctrl+Shift+K` 代码块 · `Ctrl+Shift+[` 有序列表 · `Ctrl+Shift+]` 无序列表 · `Ctrl+Shift+X` 任务列表 · `Ctrl+T` 插入 3×3 表格（含表头） |
| 行内格式 | `Ctrl+B` 加粗 · `Ctrl+I` 斜体 · `Alt+Shift+5` 删除线 · `Ctrl+E` 行内代码 · `Ctrl+K` 超链接 · `Ctrl+Shift+I` 图片 |
| 视图 | `Ctrl+Shift+L` 切换大纲 · `Ctrl+/` 切换源码模式 |
| 编辑技巧 | 查找框内 `Enter` / `Shift+Enter` 下一个 / 上一个匹配，替换框内 `Enter` 替换当前匹配，`Esc` 关闭并返回编辑区 · 代码块内 `Ctrl+Enter` 在其后新建段落 · 列表/任务项内 `Tab` / `Shift+Tab` 缩进或取消缩进 · 表格内 `Tab` / `Shift+Tab` 移动单元格 · `Ctrl+单击` 打开外部链接 · `Esc` 关闭菜单或对话框 · 状态栏主题胶囊可从键盘打开并选择主题 |

段落与行内格式命令仅在所见即所得模式生效；查找替换、标签切换、文件与视图快捷键两种模式均可用。源码模式保留文件、视图、剪贴板与原生撤销/重做行为。

## 技术架构

Lullquill 是 **Rust 原生引擎与 Tauri 外壳 + TypeScript 编辑内核 + React/shadcn 组件岛**的混合架构。

| 层 | 技术 | 职责 |
| --- | --- | --- |
| 桌面外壳与原生引擎 | Rust + Tauri 2.13、`pulldown-cmark`、`unicode-script` | 无边框窗口与窗口控制、关闭拦截与 `force_close`、原生对话框插件、文件编解码、原子读写、只读同目录 Markdown 列举、外部链接白名单、启动参数、窗口事件桥接；`engine.rs` 负责字数、源码可见正文/大纲与规范化；计算与 I/O 经阻塞线程池异步执行 |
| 编辑内核 | TypeScript 7 + TipTap 3 / ProseMirror + `@tiptap/markdown` + lowlight | 富文本文档模型、输入规则、剪贴板解析、GFM 往返序列化、代码高亮、表格与任务编辑；`RevisionTracker` 以不可变节点指纹 + 修订号即时跟踪脏状态，派生统计尾随去抖 |
| 界面 | React 19 + shadcn/ui（Radix）+ Tailwind CSS 4 + 主题令牌 + 原生 TS 控制器 | shadcn/ui 驱动对话框、表单、按钮、主题菜单、同目录快速选择菜单与 Sonner Toast；原生 TS 控制器保留标题栏、中文菜单、大纲、状态栏、表格工具条、快捷键与 TipTap 生命周期；所有视觉由 `tokens.css` 三层令牌与主题注册表统一驱动 |
| 构建与打包 | Vite 8、tsc、Tauri CLI 2.13、NSIS | 类型检查、React/Tailwind 前端打包、Rust release 优化、Windows 安装包（含附加“打开方式”安装钩子）与便携分发 |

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
│  ├─ app.ts                    文档生命周期、标签/会话、修订号/去抖、大纲、恢复队列、冲突保存、快捷键、菜单、表格工具条、查找/图片/同目录快速选择宿主
│  ├─ bridge.ts                 Tauri invoke / 事件 / 原生对话框薄封装（分析、恢复、指纹、条件写入、图片资源、同目录只读列目录）
│  ├─ editor/                   TipTap 扩展、输入规则、粘贴解析、纯字面量搜索与高亮扩展
│  ├─ images/                   资源命名/引用解析、原生网关、剪贴板/DOM/原生拖放控制器
│  ├─ lib/
│  │  ├─ revision.ts            不可变 ProseMirror 节点指纹与精确结构比较
│  │  ├─ theme-store.ts / themes.ts / use-theme.ts  无框架主题注册表与运行时、113 项语义令牌契约、持久化、订阅与 React hook
│  │  ├─ workspace.ts / recovery.ts / file-conflict.ts  标签会话清单、恢复存储门面、磁盘指纹冲突规则
│  │  ├─ folder.ts              同目录快速选择的纯视图模型：文件夹名/路径语义、标签匹配、活动与未保存状态
│  │  ├─ platform.ts            Windows/macOS/Linux 检测与平台快捷键显示
│  │  ├─ markdown.ts / text.ts / url.ts / welcome.ts / icons.ts / utils.ts
│  ├─ components/
│  │  ├─ ui/                    shadcn/ui 组件：button / dialog / dropdown-menu / input / label / sonner
│  │  └─ brand-mark.tsx         关于对话框的 React 品牌标识
│  ├─ ui/
│  │  ├─ lazy-dialogs.ts        对话框动态导入缓存（失败可重试）
│  │  ├─ modal.tsx / dialogs.tsx     Radix Dialog 模态桥与业务表单（含恢复、冲突、最近文件）
│  │  ├─ find-bar.ts / image-manager.tsx  原生查找替换栏、懒加载 shadcn 图片资源管理
│  │  ├─ theme-menu.tsx         Radix 主题菜单（首屏后懒水合）
│  │  ├─ folder-menu.tsx        Radix 同目录 Markdown 快速选择（首屏后懒加载的独立 chunk）
│  │  ├─ toaster.tsx / toaster-runtime.tsx 同步通知门面、计时队列与懒加载 Sonner 视图
│  │  └─ menubar.ts / menus.ts       原生桌面式菜单
│  ├─ styles/
│  │  ├─ tokens.css             原始色板 → 语义令牌（github-light / github-dark / paper，含 --lq-shadow-tab）
│  │  ├─ base.css / shell.css / editor.css / overlays.css / highlight.css
│  │  ├─ workspace.css / find.css / images.css  哑光标签栏/同目录菜单/对话框、查找高亮、资源管理
│  │  └─ （Tailwind 入口与映射在 src/index.css）
├─ src-tauri/
│  ├─ src/main.rs               Tauri 初始化、21 个命令注册
│  ├─ src/commands.rs           async 命令 + run_blocking（spawn_blocking）
│  ├─ src/folder.rs             只读同目录 Markdown 列举（扩展名过滤、忽略大小写排序、跳过符号链接等非普通项、不读正文）
│  ├─ src/engine.rs             纯 Rust：字数、可见正文、源码大纲、规范化
│  ├─ src/fs_ops.rs             编码/路径/错误映射/原子写
│  ├─ src/recovery.rs           应用数据恢复快照存储
│  ├─ src/file_stamp.rs         原始字节 FNV-1a64 指纹与条件原子保存
│  ├─ src/assets.rs             栅格资源发布、改名、可逆清理与目录验证
│  ├─ src/path_lock.rs / noreplace.rs  每目标进程锁与平台无覆盖重命名
│  ├─ src/events.rs / close_state.rs / startup.rs / url_policy.rs
│  ├─ capabilities/default.json core:default、dialog:default
│  ├─ tauri.conf.json           Windows CSP、asset protocol、NSIS currentUser 与 installerHooks（指向 nsis/file-associations.nsh）
│  ├─ nsis/file-associations.nsh  Windows 当前用户附加“打开方式”安装钩子（md/markdown/mdown/mkd；不写扩展名默认值或 UserChoice）
│  ├─ tauri.macos.conf.json     原生 Overlay 标题栏、app/dmg、ad-hoc 签名
│  ├─ tauri.linux.conf.json     原生装饰窗口、deb/AppImage
│  └─ Cargo.toml / Cargo.lock
├─ packaging/                   便携版使用说明模板、发布版本校验脚本
├─ tests/                       Vitest：29 文件 505 项（工作区/恢复/冲突/桥接/查找替换/图片资源/同目录选择/关于页 GitHub/无障碍/主题/打包配置/性能预算/干净编辑基线/任务标记与 Markdown 往返/有序列表解析回归/关闭后恢复活动标签与源码视图/菜单栏交互/标签滚轮/欢迎占位复用/恢复预览内嵌图片等；helpers/ 为共享辅助非测试文件）
├─ scripts/                     e2e-check.ts、visual-check.ts（TypeScript，Node 原生类型剥离 + Edge headless）
├─ tsconfig.tools.json          工具脚本的独立 TypeScript 检查（构建时自动执行）
├─ examples/示例文档.md
├─ docs/                        VitePress 使用文档、ARCHITECTURE.md、TESTING.md、RELEASE.md、screenshots/
├─ components.json              shadcn/ui 配置（radix-nova、CSS 变量、@/ 别名）
├─ package.json / package-lock.json / vite.config.ts / tsconfig.json
└─ .github/                     CI 四平台矩阵、Release 多平台打包、Pages、Issue Forms、Dependabot
```

## 运行、测试与构建

### 环境要求

- Windows 10/11 x64、macOS 或 Linux 桌面；Tauri 桌面端需要对应平台的 WebView 运行时（Windows 为 WebView2 Runtime）。
- Node.js `^22.18.0` 或 `>=24.0.0` 与 npm。工具脚本 `scripts/*.ts`、`packaging/scripts/release-version.ts` 直接由 Node 原生 TypeScript 类型剥离执行（因此下限为 Node 22.18）；CI 使用 Node 22，本机验证使用 Node 26。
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

- 浏览器 E2E：先在一个终端运行 `npm run dev`，再在另一个终端运行 `node scripts/e2e-check.ts`。脚本用本机 Edge 真实键鼠输入，截图与报告写入被忽略的 `scripts/screenshots/`；详见 [`docs/TESTING.md`](docs/TESTING.md)。
- Windows NSIS 原始输出位于 `src-tauri/target/release/bundle/nsis/`；GNU 工具链链接 release 时可能打印 `.rsrc merge failure: multiple non-default manifests` 警告，这是资源清单合并的已知提示，不影响产物运行。GNU 本地构建会输出需随便携版附带的 `WebView2Loader.dll`；Release 工作流的官方 MSVC 构建静态链接加载器，因此新上传的便携 zip 可直接运行 exe。分发步骤见 [`docs/RELEASE.md`](docs/RELEASE.md)。

### 当前验证结果

| 验证项 | 结果 |
| --- | --- |
| 前端构建 | `npm run build` exit 0：应用严格 `tsc --noEmit`（TypeScript 7.1.2）、工具脚本 `tsc -p tsconfig.tools.json` 与 Vite 8.4.5 均通过（**2,669 个模块**）。**入口 JS 905.29 kB raw / 279.08 kB gzip**；`dist/theme-init.js` 1.07 kB；同目录快速选择保持独立懒加载 chunk（8.72 kB raw / 3.49 kB gzip），`dialogs` 懒加载 chunk 22.32 kB raw / 7.27 kB gzip，主题菜单、图片资源管理器与 Toast 等既有懒加载浮层继续按需加载。React/ReactDOM 仅在后续异步共享 chunk 中加载，入口静态闭包无 React |
| 前端单元测试 | **29 个文件，505 passed / 0 failed**：原 8 套基础测试 + `workspace`、`recovery`、`file-conflict`、`bridge-contract`、`find-replace`、`images`、`accessibility`、`bundle-budget`、`theme-hook`、`modal-runtime-lazy`、`folder`、`about-github`，以及新增的 9 个测试文件 `editor-clean-baseline`（7 项）、`task-marker`（8 项）、`task-marker-roundtrip`（16 项）、`ordered-list-markdown-regression`（8 项）、`close-active`（8 项）、`menubar`（6 项）、`tab-wheel`（17 项）、`recovery-preview`（25 项）、`welcome-tab`（8 项），合计新增 103 项（`tests/helpers/tiptap-input.ts` 为共享辅助，不是测试文件）；覆盖标签会话、恢复周期调度、冲突规则、查找 marks/源码撤销、图片引用与剪贴板去重、同目录选择视图模型与路径语义、关于页 GitHub 入口源码契约、标签外阴影令牌与焦点/对比度/ARIA/响应式契约、NSIS 注册表写入清单、React-free 入口预算与懒 Modal 错误恢复，并新增干净编辑基线与尾随段落稳定、普通列表任务标记转换/拆分及有序列表拆分后的 Markdown 往返保真（嵌套、字母/罗马风格编号、相邻任务列表规范合并、非首段光标留在实际输入段落）、普通有序列表沿用 TipTap 原生解析与手写 4 空格任务/有序混合列表保持稳定层级的回归（4/5/8 空格嵌套、前导空格、懒续行、缩进规则、围栏与真正的罗马数字编号，以及嵌套父任务项内的孤立字母尾序保持字母类型并按下一字母继续）、关闭后恢复原活动标签的纯选择规则与源码视图选区归一化/滚动夹取、菜单栏指针/键盘交互、标签栏纵向滚轮转横向滚动、恢复草稿预览对 HTML 数字/十六进制/常用命名实体解码后再判断内嵌图片、以线性时间扫描未闭合畸形片段与大量完整内嵌图并清除 base64、只改预览不改原快照、欢迎占位是否仍原始未改动的复用判定等回归 |
| Rust 单元测试 | Windows **235 passed / 0 failed**：在既有文本引擎、编解码与原子写、恢复快照、指纹与条件写入、图片资源基础上，新增 `folder.rs` 的只读同目录列举测试（扩展名过滤、非递归、跳过符号链接与非普通项、忽略大小写排序、Unicode/空格路径、错误路径、只读且不读取正文）；其中真实创建文件/目录/悬空符号链接的用例在具备权限的 Unix CI 上执行，无建链权限的 Windows 普通账户会按测试条件跳过建链断言。本机结果来自 Windows；macOS/Linux 由 CI 原生运行 |
| Rust 静态检查 | `cargo fmt --check` 通过；`cargo clippy --locked --all-targets -- -D warnings` 通过（本机 Windows GNU 工具链） |
| Windows debug 与 release 优化 NSIS 构建及真实安装验收（v0.1.4 最终 hardened 代码） | **最终 hardened 代码重新构建**：从冷 target 首次构建约 2m29s（release 优化）/68.7 s（debug）；最终 hardened 增量重建 **release 61.7 s、debug 59.0 s，均 exit 0**，仅有仓内已记录的 GNU `.rsrc merge failure: multiple non-default manifests` 警告。最终产物：`src-tauri/target/release/lullquill.exe` **4,423,680 字节、`ProductVersion=0.1.4`**；release 安装包 `...\target\release\bundle\nsis\Lullquill_0.1.4_x64-setup.exe` **1,867,080 字节**；`src-tauri/target/debug/lullquill.exe` **232,585,839 字节**；debug 安装包 `...\target\debug\bundle\nsis\Lullquill_0.1.4_x64-setup.exe` **30,209,811 字节**。四个最终产物 SHA-256、实际装出 exe 的 bundle-patched SHA-256、安装耗时与逐项证据见 [`docs/TESTING.md`](docs/TESTING.md) §7.3。**最终 hardened release 安装包再次完成完整真机复验**：静默安装官方 `v0.1.3`（exit 0、1.05 s）→ 启动旧真实窗口后运行最终新 release `/S`（exit 0、1.31 s，旧进程退出，仅 1 个 `0.1.4` 卸载项，安装目录 3 个文件、2 个快捷方式，ProgID/Registered 正常）→ 启动最终 release 验证 fresh 欢迎 clean、物理 Win32 `Ctrl+N` → 单普通空白标签 clean、物理 Microsoft Pinyin `ceshi` 实时 `ce'shi`（完整 composition 事件链）空格提交“测试”进入所见即所得并变脏 → 对运行中 release 再 `/S` 覆盖重装（exit 0、1.03 s，旧 PID 退出，仍 1 个 `0.1.4` 卸载项、3 个文件）→ `uninstall.exe /S`（exit 0、1.14 s，目录/快捷方式/自有注册表/OpenWith 清理，`VSCode.*` 与 `.txt` 原值保留）→ 原数据恢复（Roaming 1 文件 212 字节、哈希与原 mtime 复原；Local 377 文件 36,099,421 字节）、临时 profiles 删除、最终无残留。此前 debug 构建轮次也完成过同类安装与物理 Microsoft Pinyin 验收，该记录属于已被 hardened 增量重建替代的早期产物。**release 产物是本地未签名构建，尚未上传 GitHub 发布；`v0.1.4` 尚未发布/未打 tag** |
| 浏览器 E2E（v0.1.4 QA 回归与 UX 润色后） | **53 个场景组，2548 passed / 0 failed**，无控制台错误（`NO_CONSOLE_ERRORS`）、exit 0；主 Agent 用同一份脚本在最终 hardened 代码上再次全量跑到尾（约 441.4 s），全部为本机真实 Microsoft Edge headless + 注入原生桥替身的自动回归。QA 修复前基线为 41 个场景组 2060 项通过（含 v0.1.4 早期新增 `empty-editor-scroll` 27 项：600–1440px 空白/短文档无幽灵滚动范围、长文输入后全选删除复位、底部过滚空间与可点击编辑面；`desktop-saved-empty-startup` 6 项：真实首次启动仍显示欢迎页，已有空会话重开期间只显示空白编辑器与常规占位提示，恢复后保持为空、不闪现欢迎正文）。自动回归相对旧基线累计新增 12 个独立节共 488 项。其中 QA 修复 8 节 314 项：`desktop-clean-trailing-blocks`（83 项：标题、列表、任务列表、图片、代码块、分隔线或表格结尾的干净文件经点击、选区与等待仍干净且无恢复草稿；真实输入、撤销、保存、外部重载、源码模式保存返回、恢复草稿保存及重开均正确）；`desktop-task-marker-lists`（12 项：普通列表退出后新建任务只转换新项、旧项保持普通，回车延续任务；三项目列表中间项转任务只改当前项并拆分前后列表）；`folder-menu-editor-focus`（27 项：鼠标与键盘 Enter/Space 选择已打开、新打开或当前行后焦点回编辑器，可立即输入含前导空格，Esc/外部关闭回触发按钮）；`folder-menu-async-focus`（16 项：慢读期间焦点留在触发按钮、键入不泄漏到旧文档；读取失败提示并回触发；被切标签取代的迟到读取与离开再切回均不覆盖当前选择或打开过期标签）；`desktop-close-restores-active`（42 项：多个真实脏后台标签保存/放弃、取消、保存失败后恢复并持久化退出前活动标签与标签顺序，已保存/已放弃内容与草稿语义不变，成功关闭重启后仍恢复原活动标签）；`desktop-close-restores-source-view`（55 项：中止退出恢复原源码模式、焦点、选区方向与滚动位置并写入会话；原源码文档自身变脏后放弃，再取消后台询问时回干净基线、选区夹取且不复活草稿/快照）；`desktop-close-restores-raw-source-draft`（57 项：含 Setext 标题、原始 HTML、实体、注释与 front matter 的脏源码草稿在取消、保存失败或强制关闭被拒后逐字节保留，不经 TipTap 规范化；退出中保存原始草稿逐字节写盘并保持干净，后续保存不重写规范化，已放弃标签不复活；保存挂起时源码编辑器仍可继续键入，写入完成后因存在更新键入而中止关闭，保留新草稿、光标与恢复快照，后续显式保存再写盘并重建干净基线）；`tab-wheel-horizontal-scroll`（22 项：溢出标签栏在真实 Edge 中纵向下滚向右、上滚向左并夹取两端，未溢出、横向与 Shift+滚轮保持原生）；UX 润色 4 节 174 项：`ux-middle-click-close-native`（61 项：真实鼠标中键关闭干净活动/后台标签及关闭按钮覆盖层并阻止中键默认；脏标签走保存/不保存/取消确认，取消保留草稿、放弃仅清该草稿、保存写盘后关闭；左键点击与键盘激活不变）；`ux-welcome-new-tab`（49 项：首次欢迎页按 Ctrl+N 或点击 `+` 原地把同一标签转为普通、干净、空基线的未命名文档，不再出现两个同名标签；之后输入、自动恢复草稿、持久化、干净或脏草稿重开都按普通文档处理，普通空标签再次 Ctrl+N 只复用聚焦）；`ux-desktop-fresh-startup-welcome-native`（54 项：冷启动异步确认启动文件期间只显示空白可编辑占位，有启动文件时直接打开且欢迎正文从未出现；确认无工作区且无启动文件后才填入欢迎；抢先输入、输入与启动文件竞态、等待期间 Ctrl+N 均不被延迟欢迎覆盖，保留实时输入并按普通文档落盘/恢复）；`ux-recovery-preview-embedded-image-native`（10 项：恢复弹窗预览把超大 PNG Markdown data 图与 SVG HTML 内嵌图显示为可读占位，保留标题与上下文，不泄漏 base64/data:image/`<img>`，预览有界；原始恢复快照及完整内嵌数据保持不变，丢弃仍按原语义删除）。 |
| 真实 Tauri 原生窗口验收（历史：v0.1.1/v0.1.2 基线，Windows WebView2） | 该轮从当时源码构建并启动 debug exe，用 cua 操作真实窗口：启动参数载入样例；原生查找/全部替换 7 处并保留粗体与链接；`Ctrl+S` 落盘、外部修改干净文件自动重载、脏文件冲突对话框键盘焦点与 Tab/Enter 覆盖；源码替换 `Ctrl+Z` 恢复并回到已保存；`+` 按钮在脏文件下新建空标签、`Ctrl+Tab` 切换、未保存/退出确认；主题下拉三主题静止无多余边框、键盘打开时仅焦点项有实心轮廓；系统剪贴板真实位图一次粘贴仅保存并插入 1 张，保存为相对 `assets/…` 链接；自动保存快照落盘后强杀进程，重启弹出恢复提示并恢复草稿。**v0.1.3 未重复此类真实原生窗口人工验收，上述结果不覆盖本版标签外观、关于页 GitHub 入口、同目录菜单或安装器关联登记** |
| 原生验收边界（历史：v0.1.3） | v0.1.3 当轮的记录为前端/Rust 自动测试、本地调试 NSIS 构建与生成模板核对；当轮未把真实 Windows 安装/升级/卸载、资源管理器右键“打开方式”或默认应用切换、关于页桌面实际拉起默认浏览器、同目录菜单在真实 Tauri 窗口的人工验收列入，物理 macOS/Linux 的 WKWebView/WebKitGTK 原生流程仍待实机反馈。该历史行不代表 v0.1.4 状态；v0.1.4 最终稳定工作树的 debug 与 release 优化构建真实验收见本表上文及 [`docs/TESTING.md`](docs/TESTING.md) §7.3。GNU 链接器的 `.rsrc merge failure` 为已知无害资源警告 |
| 主题视觉检查（v0.1.0 基线） | 三套主题在 1180×800 下的编辑区、代码、表格、大纲、菜单、对话框、Toast 与 640px 窄屏检查通过（当时截图）。v0.1.3 **未更新 `docs/screenshots/`，也未重做人工三主题截图签收**；哑光标签与同目录菜单由主题令牌、无障碍与 E2E 断言覆盖，不等同人工视觉验收 |
| 大文档微基准（v0.1.0 基线） | 约 3.9 万字符、640 个顶层块：所见即所得派发由 7.04 ms/次降至 0.76 ms/次（9.3×），逐键序列化 30 次 → 0 次；源码输入派发由 26.68 ms/次降至 0.72 ms/次（37×）。环境为 Windows Edge headless；v0.1.3 未重跑该基准，不宣称启动加速 |
| 跨平台 Chrome 与懒加载（v0.1.0 基线） | 当时 Windows 原生浏览器 E2E 304 项通过；模拟 macOS / Linux 浏览器探针 198 项通过（原生按钮隐藏、macOS 交通灯留白、平台快捷键、1180/760/640/390 布局、390 主题切换）。v0.1.3 新增的 `folder-menu` 已纳入当前 E2E 脚本，本轮未重跑模拟 macOS/Linux 探针 |
| 真实便携版实机冒烟（v0.1.0 基线，Windows x64） | 当时安装包实机验证：启动参数打开 UTF-8 样例、键入后原生 Rust 统计更新、`Ctrl+S` 原子写盘 47 字节无 BOM 且无临时残留、源码标题分析更新、NSIS 静默安装/卸载清理通过。v0.1.0 产物早于后续新增功能与 v0.1.3 安装钩子，不能当作新能力的实机验收 |
| 多平台构建与发布流程 | CI 与 Release 工作流覆盖 Windows、Ubuntu 22.04 x64、macOS arm64 与 macOS x64 的原生构建、测试及发布。v0.1.3 按“分支 → PR → CI → 合入 main → 版本标签”发布，跨平台发布资产由 CI 构建；精确的 CI 结论、六件产物与校验和以同一提交的 GitHub Actions / Releases 为准 |

> 浏览器 E2E 自动化仍在非 Tauri 环境通过注入桌面桥替身验证竞态与桌面命令契约；`v0.1.1`/`v0.1.2` 曾在真实 Windows Tauri/WebView2 debug 窗口由 cua 验收主要原生读写、恢复、模态与剪贴板位图流程，`v0.1.3` 的 NSIS 钩子当时只在本地 debug 安装包中编译并核对生成模板，这些是历史基线。`v0.1.4` 真机 QA 发现的六项回归与后续 UX 润色已由前端单元测试与真实 Edge headless + 注入原生桥替身的自动 E2E 覆盖，并在最终 hardened 代码上再次全量通过。除自动回归外，主 Agent 已在真实 Windows 机器对最终冻结（hardened）代码重新构建的 debug 与 release 优化产物开展实机验证：**最终 hardened release 安装包再次完成完整真机复验**——静默安装官方 `v0.1.3`（exit 0、1.05 s），启动旧真实窗口后运行最终新 release `/S`（exit 0、1.31 s，旧进程退出，仅 1 个 `0.1.4` 卸载项；实际装出的 exe 为 4,423,680 字节、`ProductVersion=0.1.4`，bundle-patched SHA-256 `E33B53B8C4DD0E843936BB62D5A892DD0E5A37CDD8C1A5EF6A3F08F67477D3AB`，目录 3 个文件、2 个快捷方式，ProgID 与 Registered 正常）；启动最终 release 验证 fresh 欢迎正文且 clean、物理 Win32 `Ctrl+N` 得到单个普通空白标签且 clean、物理 Microsoft Pinyin `ceshi` 实时组合 `ce'shi`（完整 composition 事件链）空格提交后“测试”进入所见即所得编辑器并变为未保存；对运行中 release 再执行同一安装包 `/S` 覆盖重装（exit 0、1.03 s，旧 PID 退出，仍仅 1 个 `0.1.4` 卸载项、3 个文件）；`uninstall.exe /S`（exit 0、1.14 s）清理目录、快捷方式、自有注册表与 OpenWith 项，保留 `VSCode.*` 与 `.txt` 原值；原始用户数据恢复（Roaming 1 文件 212 字节，哈希与原 mtime 复原；Local 377 文件 36,099,421 字节），临时 profiles 删除，最终无进程、安装、键或快捷方式残留。此前 debug 构建轮次也完成过同类安装/升级/重装/卸载与物理 Microsoft Pinyin 验收，该记录属于已被 hardened 增量重建替代的早期产物；最终 hardened debug 与 release 产物大小、SHA-256 及增量构建耗时见 [`docs/TESTING.md`](docs/TESTING.md) §7.3。release 产物是**本地未签名构建，尚未上传 GitHub、未打 tag、未对外发布**，`v0.1.4` 仍处于准备中。残余仅限：未逐屏人工点选交互式向导，未人工触发 Restart Manager 确认关闭弹窗或旧卸载器损坏/失败分支，未覆盖其他第三方输入法/键盘或物理 macOS/Linux 平台；对外正式发布仍需按 [`docs/RELEASE.md`](docs/RELEASE.md) 流程提交、打标签并由 Release 工作流产出并核对资产。本版不新增性能声明；打包体积数字以构建日志为准。

## 平台现状

Lullquill 面向跨平台写作，同时坚持只发布经过真实验证的平台。

| 平台 | 当前状态 |
| --- | --- |
| Windows x64 | 已验证并分发：Tauri 2.13 + WebView2，自定义无边框标题栏，NSIS 安装包与便携 zip；历史版本通过浏览器 E2E、Rust 单测、原子写、NSIS 安装/卸载、实机冒烟与默认浅色视觉回归。最终冻结（hardened）代码已重新构建 debug 与 release 优化桌面 exe / NSIS 安装包；**最终 hardened release 安装包再次完成完整真机复验**（官方 `v0.1.3` 静默安装 → 旧真实窗口运行时静默升级最终 `0.1.4` → 运行中 release 再 `/S` 覆盖重装 → 静默卸载清理；目录/快捷方式/文件关联/注册表/用户数据恢复与物理 Microsoft Pinyin `ceshi` → `ce'shi` → “测试”均通过）。此前 debug 构建轮次也完成过同类安装与物理 Pinyin 验收，属于已被 hardened 增量重建替代的早期产物；最终 debug 与 release 产物大小/哈希见 [`docs/TESTING.md`](docs/TESTING.md) §7.3。**release 产物是本地未签名构建，未上传 GitHub、未打 tag、未对外发布，`v0.1.4` 尚未发布**。残余为交互式向导逐屏人工点选、Restart Manager 确认关闭弹窗或旧卸载器损坏/失败分支未覆盖，以及未覆盖其他第三方输入法/键盘或物理 macOS/Linux；对外正式发布仍需按 RELEASE 流程产出资产；跨平台发布资产由 CI 构建 |
| macOS（Apple Silicon / Intel） | 原生 Tauri Overlay 标题栏与系统交通灯、macOS `⌘/⇧/⌥` 快捷键显示；由 macOS arm64 与 Intel runner 构建并运行完整测试，发布 `macos-aarch64.dmg` 与 `macos-x64.dmg`。当前为 ad-hoc 签名的未公证构建，首次打开可能需在“系统设置 → 隐私与安全性”中允许 |
| Linux x86_64 | 原生窗口装饰、应用内菜单工具栏与 `Ctrl` 快捷键；在 Ubuntu 22.04 runner 构建并运行完整测试，发布 `linux-x86_64.deb` 与 `linux-x86_64.AppImage`（AppImage 已设置可执行位） |
| Web | 前端可在浏览器中运行，主题切换、编辑与 TS 文本回退可用；浏览器预览不支持原生文件对话框、任意路径保存、文件关联登记与窗口控制，也没有原生目录读取——同目录快速选择在无桌面桥时于菜单内提示读取失败且不落盘（自动化 E2E 通过注入的桌面桥替身验证该菜单）。“关于”页的 GitHub 入口在预览中不打开新标签页、窗口或弹窗。完整 Web 版需要接入浏览器持久化适配（如 File System Access API 或浏览器存储），原生 Rust 引擎可通过共享 WASM 核心等方案复用 |
| iOS / Android | 未支持。Tauri 2 的移动端能力可作为未来基础，但桌面优先的标题栏、悬停菜单、快捷键与最小宽度需要针对触控、软键盘、安全区和原生文件选择重新设计，并补充移动端打包签名 |

## 范围与已知限制

- **仅内置三套主题**：`GitHub 浅色`、`GitHub 深色`、`暖纸`，支持手动切换与本地持久化；暂不支持跟随系统自动切换、用户自定义主题或主题市场。
- **渐进式组件架构与按需加载**：对话框、表单、按钮、主题菜单与 Toast 使用 React/shadcn，分别拆为独立异步 chunk；主题菜单在首屏后水合，Sonner 在浏览器空闲或首次通知时加载，对话框首次打开时才请求。标题栏、桌面式菜单栏、大纲、源码切换与表格工具条仍由原生 TypeScript 控制器与令牌化 CSS 实现，未做全量 React 重写。
- **字数与大纲是去抖派生值**：输入、脏标记与窗口标题即时更新；字数、大纲与源码规范化在停止输入约 120–140 ms 后刷新，过期结果自动丢弃。
- **Rust 与浏览器回退的极少数 Unicode 边界差异**：`unicode-script` 与 WebView/Node ICU 使用的 Unicode 版本可能不同，极少数最新分配码点的计词归类可能不同；常用文字、CJK、假名、谚文、emoji 与标点由两套实现的测试覆盖。
- **原子写与条件保存的边界**：仅尽力保留基本权限位，不复制 ACL、所有者或扩展属性；目标是符号链接时解析并原子更新真实目标、保留链接本身（悬空链接明确报错），硬链接仍会被新文件替换而解除；进程被强制终止可能遗留同目录 `.lullquill-*.tmp` 临时文件，但正式文件仍是完整的旧版本。读取指纹再原子替换无法对任意外部程序构成文件系统级 CAS（检查与改名之间仍可能被改写）；进程内并发由锁与标签代数约束，外部程序写入以保存前检查为最后防线。不提供完整版本历史或自动备份。
- **查找为字面量匹配**：不支持正则表达式、跨段/跨块匹配、折叠区或替换大小写变换；富文本模式只查找可见正文，不匹配隐藏的 Markdown 标记。未实现跳转到行。
- **恢复草稿是有限的本地快照**：定时保存最近编辑状态，不是 Git 式历史；应用被强杀时可能丢失最近约 5 秒周期窗口内尚未进入快照的修改，以及已排队但尚未落盘的写入。一次快照写入失败会提示错误但不会无限自动重试，下一次键入或仍为脏状态的保存完成会重新启动周期。草稿存于本机应用数据目录，浏览器预览回退到浏览器本地存储且容量更小、写入失败仅为尽力而为；应用不会在后台把草稿写入原 Markdown 文件。恢复后保存或放弃前不会自动清除该草稿。
- **外部修改检测是轮询而非文件系统通知**：桌面端约每 3 秒及获得焦点时检查当前标签，切换回来时重新检查；其他标签的变更在激活后处理。非 Tauri 浏览器预览不执行原生监测，干净标签不显示实时外部更新提示。
- **多标签共用一个编辑器**：切换会重挂载内容以保持 Markdown 模型、字数和基线可靠，但撤销历史不跨标签保留，模式不按标签记忆；切回、重载或重启后按保存的所见即所得文档位置尽量恢复选区（源码选区只记录、不会自动重新应用）；滚动位置按当前编辑器容器尽力恢复。启动时仅跳过已不存在且没有恢复副本的干净文件标签；磁盘上被外部删除的干净标签会保留内容为待保存，等待重新创建或另存。
- **同目录快速选择只读、非递归且仅限当前文件夹**：只对已保存的活动文档生效，只列其所在文件夹这一层的普通文件，扩展名限于 `md`/`markdown`/`mdown`/`mkd`/`txt`（仅 ASCII 忽略大小写）；不列出子目录内容，也不跟随符号链接、junction 等非普通项。仅读取目录项名称与类型，不读取或解码文件内容，不创建、修改或删除任何文件；不建立索引，不能跨目录搜索或筛选。未保存文档（含欢迎页）只显示保存后启用的指引；目录不存在、无权限或读取失败时在菜单内显示中文错误，不影响当前文档与其他标签。列表仅在打开菜单或活动路径变化时重新读取，不监听文件夹变化；条目顺序为文件名 Unicode 小写升序，小写相同再按原名升序。`.txt` 可由选择器打开，但不能通过 Windows“打开方式”登记打开。
- **Windows“打开方式”是安装版的可选附加登记，不是默认关联**：只随 NSIS 安装版或升级安装为当前用户写入，便携 zip 不登记、不写注册表；登记的是 `md`/`markdown`/`mdown`/`mkd` 四种扩展名的“打开方式”候选，不包含 `.txt`。它从不改写扩展名默认值、已有处理程序或受保护的 `UserChoice`，因此在“打开方式”中选择一次 Lullquill 才会用本版打开；如需设为默认，由用户在 Windows 设置中自行决定并可随时改回。卸载仅清理钩子自有的 ProgID、Applications 条目、Capabilities 与候选值；由于本版尚未在干净 Windows 实机上执行安装、升级、卸载与资源管理器右键菜单验收，该集成仍属待实机确认的发行边界，诊断信息可参考 [`SUPPORT.md`](SUPPORT.md)。
- **图片资源限于本地栅格文件**：支持 PNG / JPEG / GIF / WebP / BMP，单图最大 20 MiB，拒绝 SVG、HTML、未知或伪装格式；仅对已保存的本地文档启用粘贴/拖入落盘与资源管理，浏览器预览仅提示。图片不上传、不进行云端同步或压缩转码；现有图片对话框仍接受远程 URL、`data:image/` 与文档相对路径，远程图片是否显示取决于网络与远端站点。资源管理只识别指向文档 `assets/` 的精确相对引用并保守保留疑似引用；重命名会改写文中引用，但不会修复外部文件中的链接；仅大小写改名使用受保护的 `.lullquill-keep-*.preserved` 中转，若在中途崩溃不会自动清理或恢复，须按提示把该文件重命名为正确扩展名的普通图片以还原；清理仅移动未引用文件到 `.lullquill-trash/`，应用内没有一键撤销/还原或自动清空回收站。拖放不会打开 Markdown 文档；请使用“打开”对话框或启动参数。
- **没有导出与打印**：不支持 PDF / HTML / Word 导出或打印排版。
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
