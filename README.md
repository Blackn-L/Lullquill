# Lullquill

**落笔无声。**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml)
[![Rust + Tauri](https://img.shields.io/badge/Rust%20%2B%20Tauri-2.13-000000?logo=rust&logoColor=white)](https://www.tauri.app/)

简体中文 | [English](README.en.md)

Lullquill（**Lull** + **Quill**）是一张安静的白纸：一款本地优先、轻量、所见即所得（WYSIWYG）的 Markdown 编辑器。没有源码/预览分栏，没有账号、云同步或弹窗打扰；像在文档里直接写字一样输入 Markdown，语法随即变成排版结果。

桌面外壳由 **Rust + Tauri 2.13** 驱动，编辑内核由 **TypeScript + TipTap 3 / ProseMirror** 驱动。界面以 **React 19 + shadcn/ui（Radix）+ Tailwind CSS 4** 作为可复用组件基础，由自有的三层主题令牌驱动排版，内置 **GitHub 浅色、GitHub 深色与暖纸（paper）** 三套完整主题。Rust 同时负责原生文本分析、去抖后的字数与源码大纲，以及异步原子文件读写。

[Lullquill 使用指南](https://blackn-l.github.io/Lullquill/) · [GitHub Releases](https://github.com/Blackn-L/Lullquill/releases/latest)

[32 秒看懂 Lullquill](https://blackn-l.github.io/Lullquill/videos.html) · [中文自动排版](https://blackn-l.github.io/Lullquill/videos.html#typography) · [大纲拖动排序](https://blackn-l.github.io/Lullquill/videos.html#outline) · [图文导出与摘录](https://blackn-l.github.io/Lullquill/videos.html#cards)

![Lullquill 默认浅色主题](docs/screenshots/overview.png)

> [!NOTE]
> **v0.1.10** 支持拖拽调整大纲宽度，修复含图片的链接、行内代码与粘贴相关的问题：从 Office 复制文字会直接插入文本，不再变成图片。[更新日志](CHANGELOG.md)

## 为什么是 Lullquill

- **所见即所得**：标题、强调、列表、任务、引用、代码块、表格与图片都在同一张纸面上完成，不需要来回切换预览。
- **安静，但可以换一种光线**：三套完整的令牌化主题、单一书写列、克制的动效，并尊重系统的“减少动态效果”偏好。
- **本地优先、写入可靠**：文件是标准 `.md`，打开、编辑、保存都在本机完成；保存采用原子替换，失败不会截断原稿。
- **为长篇写作保留跟手的感觉**：脏状态由修订号与不可变节点指纹即时判断；字数、大纲等派生信息去抖计算，原生热点交给 Rust 阻塞线程池。
- **为后续迭代留好接口**：主题按统一契约扩展；通用控件来自 shadcn/ui，桌面壳层与文档控制器解耦，平台能力收口在类型化桥接层。

## 功能特性

### v0.1.10 行内图片、链接与粘贴修复

- **大纲宽度**　大纲停靠展开时可拖动右侧分隔条调整宽度，双击恢复默认；宽度只在本次窗口会话内保留。
- **图片与链接**　图片与文字同段时可直接编辑，“连同图片另存”不再报错。修改图片的链接只改链接本身，不会把图片换成网址；行内代码可以与链接、加粗等同时使用。
- **粘贴**　从 PowerPoint、Word、Excel 复制文字会直接插入可编辑文本，不再导入预览图片或提示先保存；粘贴的网页富文本会去掉隐藏内容。
- **硬换行与导出**　只有硬换行的段落保存为 `<br>`，段首、段尾的硬换行不再丢失；导出的 Mermaid 图表带不透明白底。

### v0.1.9 编辑与保存修复

- **尖括号文字**　`<Data>`、`<字段名>` 等文字在排版视图中可逐字编辑，保存后保留尖括号。下一行可以直接接表格。
- **源码保护**　代码示例、金额和分隔线后的网址更少触发提示。若转换会丢失表格单元格或图片外层链接，打开时保留源码，粘贴时插入原始文字。
- **保存后重开**　修复带缩进的代码块和表格后紧接的标题、列表项可能丢失的问题，保留标题里的换行和代码示例里的反引号。

### v0.1.8 新增与改进

- **预览 PDF**　在“文件 → 导出 PDF…”里翻页、缩放，调整纸张、方向或页边距后就能看到分页效果。桌面版直接保存预览中的 PDF。按 `Esc` 可回到编辑器。[导出与打印](docs/guide/files.md#导出与打印)
- **在同一窗口打开文档**　再次启动桌面版会唤起原窗口。新文件各开一个标签，已打开的文件会切回原标签并保留草稿。
- **Windows 多页打印**　按 `Ctrl+P` 或转到系统打印对话框时，长文能完整分页，页面只显示排版后的正文和页码。
- **排版与源码切换**　列表符号、标题写法和表格间距等格式差异更少触发源码保护。转换可能丢失图片外层链接等内容时，保留源码。

### v0.1.7 新增与改进

- **当前目录文件操作**：文件夹菜单的目录名可直接在系统文件管理器中打开当前目录；每个文件的 `…` 菜单（或右键菜单）支持 **重命名…**（`F2`）、**复制文件路径** 与 **打开文件位置**。重命名在同一目录内原子完成，不覆盖同名文件。
- **新文档按一级标题命名**：保存尚未落盘的新文档时，保存对话框默认使用文档中首个一级标题（`# …`）作为文件名建议，自动清理 Markdown 标记与非法字符；没有可用一级标题时仍为“未命名.md”。另存为已有文档仍默认使用当前文件名。
- **宽屏正文自适应**：编辑列在笔记本宽度下保持 860px，在 1920px 以上随窗口加宽，2K 全屏最高 1120px，并保持大纲展开后的居中布局。
- **源码切换保留阅读位置**：修复从已滚动位置切换到源码时落到靠后位置乃至文末的问题；即使文档开头包含 `[!NOTE]` 提示块或 HTML 实体等转义内容，也会保留光标、选区和当前可见段落。

### v0.1.6 新增功能

- **帮助 → 检查更新…** 桌面版默认每天检查一次 GitHub 正式版。发现新版后，点击“下载更新”，验签通过后选择“更新并重启”。重启前会提示处理未保存的文稿。可跳过此版本或关闭自动检查。从 v0.1.5 及更早版本升级，请先手动安装 v0.1.6。[更新提醒](docs/guide/index.md#更新提醒)
- **视图 → 打字机模式** 默认关闭。开启后，在排版和源码模式中输入时，当前行会保持在编辑区中央。
- **编辑 → 粘贴为纯文本**（`Ctrl+Shift+V`）只插入文字，保留 Markdown 标记。**格式 → 中文自动排版…** 高亮全文或选区中的间距与标点变化，可逐段勾选后应用。[中文排版](docs/guide/editing.md#中文自动排版)
- 大纲可折叠、全部展开或展开到指定层级。右击标题或聚焦后按 `Shift+F10`，可复制标题链接、复制章节为 Markdown、在同级间上下移动或删除章节。也可拖动标题或按 `Alt+↑/↓` 排序。[大纲与源码模式](docs/guide/editing.md#大纲与源码模式)
- **文件 → 导出图文…** 提供经典、杂志、手记、极简四种模板。可单独设置封面模板、标题、副标题和作者。在预览中点段落调整分页，点缩略图跳页，用“复制本页”复制原分辨率 PNG。
- 选中文字后用 **文件 → 生成摘录卡片…**，在“更多设置”中可填写出处。摘录卡片和导出图文共用 **视图 → 显示“导出图文”** 开关。
- 图文和摘录在本机分别记住上次的排版样式与图片格式。可在“更多设置”中保存、使用或删除自定义模板。仅自定义模板可记住“添加封面”开关。偏好和模板均不保存文稿文字或手动分页，也不写入文稿。[导出图文](docs/guide/files.md#导出图文)
- 查看原图时可用滚轮缩放、拖动平移，按 `F` 适应窗口，按 `0` 恢复到 100%。状态栏主题菜单可选“跟随系统”，在 GitHub 浅色与深色间自动切换。

### v0.1.5 新增功能

- 在 **文件 → 导出 PDF…** 中选择纸张、方向、页边距和主题，按需开关页码、代码高亮和图片。直接打印用 **文件 → 打印…**（`Ctrl+P`）。
- **文件 → 导出 HTML…** 将正文、样式和可嵌入的图片保存为一个可离线阅读的 HTML 文件。桌面端通过系统保存对话框导出 PDF 和 HTML。浏览器预览通过打印对话框另存为 PDF，直接下载 HTML。
- **文件 → 导出图文…** 将当前草稿排成 1080 像素宽的分页图片或长图。有选区时默认预览选区，可切回全文。可翻页预览，将本页或全部页面保存为 PNG 或 JPEG。入口默认显示，可用 **视图 → 显示“导出图文”** 切换，设置仅保存在本机。[分页与封面设置](docs/guide/files.md#导出图文)
- **编辑 → 复制为富文本** 复制选区，未选中时复制全文，同时提供纯文本。源码模式会先解析 Markdown。
- 将一个或多个 `.md`、`.markdown`、`.mdown`、`.mkd` 或 `.txt` 文件**拖入桌面窗口打开**，已打开的文件会切到对应标签。混合拖入文档和图片时只打开文档。
- 要**查看当前目录的 Markdown 文档**，请在保存文档后点击标签栏右侧的文件夹。在“搜索文件名”中输入文件名片段或扩展名，按 `Enter` 打开首个结果；点击目录名可打开当前文件夹，文件行的 `…` 菜单（或右键菜单）可重命名、复制文件路径或打开文件位置。
- **视图 → 专注写作**（`Ctrl+Shift+F`）暂时隐藏菜单栏、标签栏、大纲和状态栏。按 `Esc` 或点击“退出专注写作”返回。
- 文件名和未保存圆点显示在标签页上，专注写作时移到标题栏。切换源码模式会尽量保留光标、选区和阅读位置。
- 独占一行的大图按编辑区宽高等比缩小。双击图片，或选中图片后按 `Alt+Enter` 查看原图。

**切换文稿与跳转**

- “文件 → 快速打开…”合并最近文件、已开标签和同目录文档。输入文件名、路径或本文标题，按方向键选择、回车打开。移除一条或清空最近文件时，关联的阅读位置和重开记录也会删除。
- “文件 → 重开关闭的文档”从磁盘重开本次会话中最近关闭的文件。关闭前已保存的文稿会尽量恢复阅读位置，内容变化时尝试定位到原章节。切回排版标签可在缓存范围内继续撤销、重做。
- 按住 `Ctrl` 单击 `#安装` 或 `指南.md#安装` 这样的链接，跳到本文或另一篇文档的标题。通过“视图 → 返回上次位置”回到原处。

**写作与排版**

- 保留可识别的文首 YAML、脚注、链接定义、HTML 批注与折叠块。点击脚注标记可往返引用和定义。按 `Ctrl+/` 编辑原文，检测到排版转换可能改写这些语法时会自动保留源码模式。
- 选中文字即可在状态栏查看选区统计。点击字数可查看全文、各章节的字数和预计阅读时间。查找栏支持正则表达式、捕获组替换和当前匹配的替换预览。
- 粘贴制表符分列的纯文本（TSV）可新建或填充表格。右击表格可移动行列、设置列对齐。右击代码块可复制纯代码、切换语言和长行折行。
- “格式 → 行内公式…”和“段落 → 公式块…”支持 LaTeX。“段落 → Mermaid 图表”插入可编辑示例。两者都支持离线预览、打印与导出。

**保存与交付**

- 新建文档保存时默认以文档中首个一级标题作为文件名建议，自动清理非法字符；没有一级标题时使用“未命名.md”。另存为已有文档仍沿用当前文件名。
- 跨目录另存可选“连同图片另存”，复制引用的本地图片并更新副本路径。“格式 → 图片资源…”可重新定位缺图，或从回收站还原图片。
- “文件 → 版本历史…”可对比旧版、复制原文或恢复为新草稿。外部修改产生冲突时，先点“查看差异”核对磁盘版本，再决定重新载入、覆盖或另存。
- 用“段落 → 目录”或单独一行 `[TOC]` 插入目录。HTML 支持点击目录跳转，PDF 可选“包含目录”。打印和 PDF 支持长代码跨页，尽量重复表头、避免拆行。无法嵌入的图片会有数量提示。

### 所见即所得编辑

- 在文档中直接键入 Markdown，实时呈现排版结果：
  - `# ` 至 `###### ` 生成一至六级标题；`---` 等分隔线语法生成水平分隔线。
  - `**加粗**`、`*斜体*`、`~~删除线~~`、`` `行内代码` ``、`[文字](链接)`、`![描述](图片)` 实时转换为对应格式。
  - `- `、`* `、`+ ` 生成无序列表，`1. ` 生成有序列表，`> ` 生成引用；```` ```rust ```` 等围栏代码块带语法高亮。
  - 任务列表支持 `- [ ] `、`1. [x] ` 等写法与嵌套列表。在已有任务项内输入 `[ ] ` 或 `[x] ` 只切换当前项的完成状态；点击复选框同样可以切换。
- 粘贴 Markdown 时自动解析为富文本，覆盖标题、列表、任务、引用、表格、代码块等；单行行内 Markdown 粘贴到段落中仍保持行内；网页富文本 HTML 保留结构，普通文本不会被误转换。
- 支持 GFM 表格（含列对齐）。用 `Tab` / `Shift+Tab` 在单元格间移动。点击表格左侧按钮、右击单元格或按 `Shift+F10` 可增删行列或删除表格。
- 代码块由 [lowlight](https://github.com/wooorm/lowlight) 高亮，语法配色随主题切换；`Tab` 缩进，`Ctrl+Enter` 在代码块后新建段落。
- 支持撤销/重做、列表缩进与取消缩进、清除格式等基础编辑操作。撤销回基线或再次取消勾选任务回到原内容时，未保存圆点随之消失。
- 状态栏显示字数与字符数：CJK 字符逐字计 1，连续拉丁字母/数字计 1 个词，标点不计词；字符数统计非空白码点。富文本与源码模式保持同一口径。

### 主题与界面基础

- **三套内置主题**：`GitHub 浅色`（默认）、`GitHub 深色`、`暖纸`。点击状态栏主题胶囊即可切换，下次启动记住选择；无效或损坏的本地偏好会安全回落到默认主题。
- **三层令牌契约**：`--lq-raw-*` 原始色板 → `--lq-*` 语义令牌（113 项，涵盖画布/表面、文字层级、边框、强调/危险/成功、焦点、表单、编辑器排版、语法高亮、阴影与遮罩）→ Tailwind / shadcn 映射。正文、代码高亮、菜单、对话框、大纲、状态栏与 Toast 都由同一套令牌驱动，组件不内联主题颜色；活动标签的抬升阴影 `--lq-shadow-tab` 也在三套主题中分别定义。
- **新增主题只需补齐契约**：在 `src/styles/tokens.css` 添加一个完整主题块、在 `src/lib/theme-store.ts` 的 `THEMES` 注册元数据即可（`src/lib/themes.ts` 保留原有桶导出）；`tests/theme.test.ts` 会校验各主题令牌完备、引用可解析、对比度、持久化与回退。
- **可访问的浮层**：对话框、表单字段、按钮、主题选择菜单与 Toast 使用 `src/components/ui/` 的 shadcn/ui 组件（Radix Dialog / DropdownMenu / Sonner）。焦点陷阱、Esc/遮罩关闭、关闭后焦点恢复与单选语义由成熟原语提供。
- **哑光标签栏（v0.1.3）**：活动标签不再使用顶部高饱和蓝色强调线，而是哑光中性画布胶囊（圆角 8px，标签栏高 38px），仅由 `--lq-shadow-tab` 的轻微外阴影抬升；键盘聚焦时仍显示实心语义焦点环。滚动视口为外阴影留出 3px 绘制区而不再裁切它，点击、ARIA、溢出滚动与窄屏表现保持不变。
- **克制的桌面交互**：无边框窗口与自绘标题栏、中文菜单栏、大纲侧栏、源码切换、表格操作菜单继续采用贴合桌面习惯的交互，并全部主题化。所有动效尊重 `prefers-reduced-motion`。

### 专注的写作工作流

- **大纲侧栏**（`Ctrl+Shift+L`）：按标题层级缩进，随光标与滚动高亮当前章节；点击标题定位光标并滚动到视野中部。开合偏好保存在本地，不写入文档。
- **源码模式**（`Ctrl+/`）：在所见即所得与原始 Markdown 之间切换。源码输入即时更新文本与脏标记，字数、大纲与规范化在短暂停顿后统一刷新；`Tab` 插入两个空格，`Shift+Tab` 取消行首缩进。先按 `Esc`，再按 `Tab` 或 `Shift+Tab` 可将焦点移出编辑区。
- **链接与图片**：对话框支持添加、编辑、移除链接，校验协议并自动补全裸域名；图片支持远程 `http(s)`、`data:image/` 与本地相对路径；相对路径按当前文档目录解析，写回 Markdown 时仍保留原始相对路径。
- 链接、图片、快捷键速查与关于对话框；菜单支持鼠标、方向键、Enter、Esc 与点击外部关闭；Toast 单条展示最新消息并自动消失。
- **关于页 GitHub Star 入口（v0.1.3）**：“帮助 → 关于 Lullquill”显示版本、品牌标识与仓库链接 <https://github.com/Blackn-L/Lullquill>，可点击“在 GitHub 上为 Lullquill 点个 Star”。桌面端经白名单校验的 `open_external` 交给系统默认浏览器；浏览器预览不会回退到 `window.open`、新标签页或弹窗。

### 查找替换、图片资源与多文档

- **查找与替换**（`Ctrl+F` / `Ctrl+H`）默认按字面量匹配，可切换区分大小写和全词。`Enter` / `Shift+Enter` 或 `F3` / `Shift+F3` 循环定位，`Esc` 关闭。排版模式匹配同一块内的可见文字，替换会继承起点的有效格式，全部替换可一步撤销。源码模式可搜索 Markdown 标记，使用系统编辑控件的撤销记录。
- **本地恢复草稿**：每次修改同时启动约 1.2 秒尾随去抖与最长 5 秒等待：停手约 1.2 秒后写入最新草稿，即使持续输入也至少约每 5 秒刷新一次快照。未保存内容写入应用数据目录的独立恢复区（`recovery/`，每标签一份原子写入的快照；最多 50 MiB 文档、序列化后 64 MiB）；不会写入或覆盖原 Markdown 文件。应用异常退出后再次启动会逐份提示 **恢复草稿 / 丢弃 / 稍后处理**，显示标题、原路径、保存时间与摘要。恢复的草稿保持未保存状态，保存或明确放弃后才清除；若原文件丢失，草稿作为未命名文档恢复。要找回保存前的旧正文，请用“文件 → 版本历史…”。
- **外部修改检测与冲突安全保存**：桌面端对已保存文件定时（约 3 秒）及窗口聚焦时核对内容指纹。干净标签遇到外部修改会重新载入磁盘版本；有未保存修改时提示 **重新载入磁盘版本 / 覆盖磁盘文件 / 另存为… / 取消**，不会静默覆盖任一版本。外部删除或移动后本地文字仍保留：干净文档转为待保存，保存时提供 **重新创建文件 / 另存为… / 取消**。每次保存由 Rust 在按目标串行化的锁内比较预期指纹并原子写入，发现冲突返回最新磁盘状态而非直接写入。
- **粘贴或拖入图片**：已保存的文档中，可在编辑区粘贴剪贴板位图，或拖入本地图片文件；也支持从文件拖放导入。Lullquill 在文档同级 `assets/` 中保存 PNG、JPEG、GIF、WebP 或 BMP（最大 20 MiB，按文件魔数校验真实格式），并以文档相对路径插入 Markdown，所见即所得与源码模式均可使用。文件名经过清理，同名不覆盖既有资源。未保存的文档和浏览器预览没有本地写入基准，会提示先保存；远程图片由 WebView 加载，按网址引用。
- **图片资源管理**（“格式 → 图片资源…”）：列出 `assets/` 中的图片并区分 **已被文档引用 / 未引用 / 文档引用但文件缺失**；可预览并重命名图片，成功后同步改写文档中指向该资源的精确引用，其他资源、链接与代码块不受影响。清理仅允许选中未引用的文件，将其移动到文档目录下的 `.lullquill-trash/assets/<时间戳>/` 而非永久删除。已保存的本地相对路径图片、远程 URL 与 `data:image/` 仍可通过原有图片对话框插入。
- **多标签页与最近文件**：`Ctrl+N` 或标签栏 `+` 新建，`Ctrl+W` 关闭，`Ctrl+Tab` / `Ctrl+Shift+Tab` 循环切换。关闭或退出时逐个确认未保存的修改。重启后从磁盘读取已保存文件，未保存内容通过恢复草稿找回。最近文件保留最多 10 条本机记录，打开同一路径会切回已有标签。
- **当前目录 Markdown 快速选择与文件操作**：标签栏右侧的文件夹胶囊以当前文档所在文件夹命名，悬停/读屏文案为“当前目录：文件夹名（点击查看本目录的 Markdown 文档）”；窄窗口（≤700px）收缩为仅文件夹图标的按钮，仍保留完整无障碍名称。点击后以 Radix 下拉菜单列出当前文档所在文件夹这一层的普通文件：不递归子目录、跳过符号链接/junction 等非普通目录项；列目录本身不读取文件内容、不建立索引。扩展名接受 `md`、`markdown`、`mdown`、`mkd`、`txt`（仅 ASCII 忽略大小写），按文件名 Unicode 小写升序排序，小写后相同再以原名定序。菜单显示文件夹名、完整路径与“共 N 篇”（空文件夹显示 `共 0 篇`）。列表底部提示“仅显示本层文档”，只有当前一篇且搜索框为空时改为“当前目录没有其他 Markdown 文档”。当前活动标签以中性高亮与 ✓ 标出，已打开但有未保存修改的标签带琥珀色圆点。点击条目会打开新标签；若同一文件已在标签中打开则聚焦已有标签，不重复打开。点击目录名/路径在系统文件管理器中打开当前文件夹；每行的 `…` 菜单（或右键）支持 **重命名…**（`F2`）、**复制文件路径** 与 **打开文件位置**。重命名是显式原子无覆盖操作，只接受受支持的 Markdown 纯文件名，成功后同步更新已打开标签、最近文件、关闭记录与恢复草稿；仅大小写改名使用 `.lullquill-keep-*.preserved` 受保护中转。未保存文档（如欢迎页）仅提示保存后启用，不发起列目录请求；加载中、空文件夹与读取失败都有就地状态，失败不影响当前文档。桌面端命令 `list_folder_markdown_files(documentPath)`、`open_document_location(documentPath)` 与 `rename_markdown_file(path, newFileName)` 在 Rust `spawn_blocking` 中执行。

### 本地文件与可靠性

- **PDF 预览**　打开“文件 → 导出 PDF…”即可翻页、缩放，调整排版后预览自动更新。桌面版保存预览中的同一份 PDF。浏览器版的最终分页以打印对话框为准。
- 桌面端使用系统打开和保存对话框。“文件 → 快速打开…”可查看最近文件。关闭标签或退出应用时，逐个确认有未保存修改的标签，提供 **保存 / 不保存 / 取消**。取消或保存失败会停止关闭操作。
- 读取支持 UTF-8（含 BOM）与带 BOM 的 UTF-16 LE/BE，换行统一为 LF；非法编码明确报错。保存为 UTF-8 无 BOM；无扩展名路径自动补 `.md`；支持通过启动参数打开 Markdown 文件（含中文与空格路径）。
- **原子写入与条件保存**：Rust 在目标同目录独占创建临时文件，完整写入并 `sync_all` 后原子重命名替换；中途失败会清理临时文件并保留原文件。普通保存使用内容指纹检查外部变化，冲突时不会直接覆盖；保存与恢复副本写入均为每标签串行，读取、写入与分析均在阻塞线程池执行，不阻塞窗口消息循环。
- **编辑热路径不序列化全文**：所见即所得模式每次编辑只重算变更 ProseMirror 节点及祖先的结构指纹，并递增修订号；不再逐键调用整篇 Markdown 序列化/规范化/字数/大纲遍历。异步返回的过期结果按修订号丢弃。
- **Rust 原生文本引擎**：桌面端由 `pulldown-cmark` 拉取可见正文并统计字数；源码分析一次返回统计、大纲与规范化 Markdown，避免为统计重建 ProseMirror 文档。含原始 HTML、`<br>`、自动链接或空任务标记等富文本特有写法的源码自动使用同一富文本解析口径统计可见文本，确保切换模式数字一致；浏览器预览与非 Tauri 环境整体使用同口径 TypeScript 回退。
- 在外部链接上按 `Ctrl+K` 并选择“打开链接”，或按住 `Ctrl` 单击，即可用系统默认程序打开 `http://`、`https://` 或 `mailto:` 链接。
- **Windows 安装版附加 Markdown“打开方式”（v0.1.3）**：NSIS 安装包通过 `src-tauri/nsis/file-associations.nsh`（`bundle.windows.nsis.installerHooks`）在安装或升级到本版后，为当前用户注册自有的 `Lullquill.Markdown` ProgID，并在 `md`、`markdown`、`mdown`、`mkd` 的 `OpenWithProgids` 下附加候选；同时登记 `Applications\<可执行文件>.exe` 的 `SupportedTypes`/打开命令与每用户 `Capabilities`/`RegisteredApplications`，使资源管理器“打开方式”与 Windows“设置 → 默认应用”能够发现 Lullquill。钩子刻意不使用 Tauri `bundle.fileAssociations`（其宏会覆盖扩展名默认处理程序，重装时的备份也可能在卸载后留下悬空 ProgID），从不写入扩展名默认值或受保护的 `UserChoice`，不改变现有默认应用，也不登记 `.txt`；卸载只移除钩子自有的键值，共享容器仅在为空时删除。**便携 zip 不运行安装钩子，不会注册文件关联或“打开方式”**。v0.1.4 本地构建的安装包已在 Windows 实机验证登记、运行中升级、重装和卸载，详见[测试指南](docs/TESTING.md)。

## 界面预览

以下截图来自当前应用：默认浅色欢迎页、深色主题下的大纲/代码/表格，以及暖纸主题。

| 默认浅色 · GitHub Light | 深色 · GitHub Dark |
| --- | --- |
| ![浅色主题](docs/screenshots/overview.png) | ![深色主题](docs/screenshots/github-dark.png) |
| 暖纸 · Paper | 大纲侧栏与代码、表格 |
| ![暖纸主题](docs/screenshots/paper.png) | ![大纲侧栏](docs/screenshots/outline.png) |

随包示例位于 [`examples/示例文档.md`](examples/示例文档.md)，安装后可以用 Lullquill 直接打开体验。

## 快捷键

下表使用 Windows 和 Linux 键位。macOS 上大多数命令用 `⌘` 代替 `Ctrl`，切换标签、替换和引用使用 `⌃`，重做用 `⇧⌘Z`。在“帮助 → 快捷键速查”中查看当前系统的按键。

| 分类 | 快捷键 |
| --- | --- |
| 文件 | `Ctrl+N` 新建标签 · `Ctrl+O` 打开 · `Ctrl+S` 保存 · `Ctrl+Shift+S` 另存为 · `Ctrl+W` 关闭标签 · `Ctrl+Tab` / `Ctrl+Shift+Tab` 下一个 / 上一个标签 · `Ctrl+Q` 退出 |
| 编辑 | `Ctrl+Z` 撤销 · `Ctrl+Y` 重做 · `Ctrl+F` 查找 · `Ctrl+H` 查找并替换 · `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+A` 剪切 / 复制 / 粘贴 / 全选 |
| 段落 | `Ctrl+0` 正文 · `Ctrl+1` … `Ctrl+6` 一至六级标题 · `Ctrl+Shift+Q` 引用 · `Ctrl+Shift+K` 代码块 · `Ctrl+Shift+[` 有序列表 · `Ctrl+Shift+]` 无序列表 · `Ctrl+Shift+X` 任务列表 · `Ctrl+T` 插入 3×3 表格（含表头） |
| 行内格式 | `Ctrl+B` 加粗 · `Ctrl+I` 斜体 · `Alt+Shift+5` 删除线 · `Ctrl+E` 行内代码 · `Ctrl+K` 超链接 · `Ctrl+Shift+I` 图片 |
| 视图 | `Ctrl+Shift+L` 切换大纲 · `Ctrl+/` 切换源码模式 |
| 导航 | `Ctrl+Shift+O` 快速打开 · `Ctrl+Shift+T` 重开关闭的文档 · `Ctrl+[` 返回上次位置（Mac 用 `⌘[`） |
| v0.1.6 | `Ctrl+Shift+V` 粘贴为纯文本 · 大纲标题上按 `Shift+F10` 打开章节操作，`Alt+↑/↓` 移动同级章节 |
| 常用操作 | 查找栏内 `Alt+R` 切换正则 · `Ctrl+P` 打印 · `Ctrl+Shift+F` 切换专注写作 · `Esc` 退出专注写作 · `Shift+F10` 表格或代码块操作 · `Alt+Enter` 查看选中图片的原图 |
| 编辑技巧 | 查找框内 `Enter` / `Shift+Enter` 下一个 / 上一个匹配，替换框内 `Enter` 替换当前匹配，`Esc` 关闭并返回编辑区 · 代码块内 `Ctrl+Enter` 在其后新建段落 · 列表/任务项内 `Tab` / `Shift+Tab` 缩进或取消缩进 · 表格内 `Tab` / `Shift+Tab` 移动单元格 · `Ctrl+单击` 打开链接 · `Esc` 关闭菜单或对话框 · 状态栏主题胶囊可从键盘打开并选择主题 |

段落与行内格式命令仅在所见即所得模式生效；查找替换、标签切换、文件与视图快捷键两种模式均可用。源码模式保留文件、视图、剪贴板与原生撤销/重做行为。

## 技术架构

Lullquill 是 **Rust 原生引擎与 Tauri 外壳 + TypeScript 编辑内核 + React/shadcn 组件岛**的混合架构。

| 层 | 技术 | 职责 |
| --- | --- | --- |
| 桌面外壳与原生引擎 | Rust + Tauri 2.13、`pulldown-cmark`、`unicode-script` | 无边框窗口与窗口控制、关闭拦截与 `force_close`、原生对话框插件、文件编解码、原子读写、只读同目录 Markdown 列举、打开当前目录与同目录 Markdown 重命名、外部链接白名单、启动参数、窗口事件桥接；`engine.rs` 负责字数、源码可见正文/大纲与规范化；计算与 I/O 经阻塞线程池异步执行 |
| 编辑内核 | TypeScript 7 + TipTap 3 / ProseMirror + `@tiptap/markdown` + lowlight | 富文本文档模型、输入规则、剪贴板解析、GFM 往返序列化、代码高亮、表格与任务编辑；`RevisionTracker` 以不可变节点指纹 + 修订号即时跟踪脏状态，派生统计尾随去抖 |
| 界面 | React 19 + shadcn/ui（Radix）+ Tailwind CSS 4 + 主题令牌 + 原生 TS 控制器 | shadcn/ui 驱动对话框、表单、按钮、主题菜单、同目录快速选择菜单与 Sonner Toast；原生 TS 控制器保留标题栏、中文菜单、大纲、状态栏、表格操作菜单、快捷键与 TipTap 生命周期；所有视觉由 `tokens.css` 三层令牌与主题注册表统一驱动 |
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
│  ├─ app.ts                    连接编辑器与界面，协调文件读写、恢复提示、外部变更和快捷键
│  ├─ bridge.ts                 Tauri invoke / 事件 / 原生对话框薄封装（分析、恢复、指纹、条件写入、图片资源、同目录只读列目录、打开当前目录与重命名）
│  ├─ editor/                   EditorSession、TipTap 扩展、列表解析、粘贴、搜索与高亮
│  ├─ images/                   资源命名/引用解析、原生网关、剪贴板/DOM/原生拖放控制器
│  ├─ lib/
│  │  ├─ revision.ts            不可变 ProseMirror 节点指纹与精确结构比较
│  │  ├─ theme-store.ts / themes.ts / use-theme.ts  无框架主题注册表与运行时、113 项语义令牌契约、持久化、订阅与 React hook
│  │  ├─ workspace-controller.ts / close-controller.ts  标签与最近文件、启动合并、关闭确认与视图恢复
│  │  ├─ file-session-controller.ts / save-controller.ts  文件版本、重载、保存队列与冲突处理
│  │  ├─ workspace.ts / recovery.ts / file-conflict.ts  会话清单、恢复存储、磁盘冲突规则
│  │  ├─ folder.ts              同目录快速选择的纯视图模型：文件夹名/路径语义、标签匹配、活动与未保存状态
│  │  ├─ file-name.ts          Markdown 文件名校验与同目录重命名路径构造（与 Rust 校验同口径）
│  │  ├─ platform.ts            Windows/macOS/Linux 检测与平台快捷键显示
│  │  ├─ markdown.ts / text.ts / url.ts / welcome.ts / icons.ts / utils.ts
│  ├─ components/
│  │  ├─ ui/                    shadcn/ui 组件：button / dialog / dropdown-menu / input / label / sonner
│  │  └─ brand-mark.tsx         关于对话框的 React 品牌标识
│  ├─ ui/
│  │  ├─ lazy-dialogs.ts        对话框动态导入缓存（失败可重试）
│  │  ├─ modal.tsx / dialogs.tsx     Radix Dialog 模态桥与业务表单（含恢复、冲突）
│  │  ├─ find-bar.ts / image-manager.tsx  原生查找替换栏、懒加载 shadcn 图片资源管理
│  │  ├─ theme-menu.tsx         Radix 主题菜单（首屏后懒水合）
│  │  ├─ folder-menu.tsx        Radix 当前目录 Markdown 快速选择与文件行操作（首屏后懒加载的独立 chunk）
│  │  ├─ toaster.tsx / toaster-runtime.tsx 同步通知门面、计时队列与懒加载 Sonner 视图
│  │  └─ menubar.ts / menus.ts       原生桌面式菜单
│  ├─ styles/
│  │  ├─ tokens.css             原始色板 → 语义令牌（github-light / github-dark / paper，含 --lq-shadow-tab）
│  │  ├─ base.css / shell.css / editor.css / overlays.css / highlight.css
│  │  ├─ workspace.css / find.css / images.css  哑光标签栏/同目录菜单/对话框、查找高亮、资源管理
│  │  └─ （Tailwind 入口与映射在 src/index.css）
├─ src-tauri/
│  ├─ src/main.rs               Tauri 初始化、38 个命令注册
│  ├─ src/commands.rs           async 命令 + run_blocking（spawn_blocking）
│  ├─ src/folder.rs             只读同目录 Markdown 列举（扩展名过滤、忽略大小写排序、跳过符号链接等非普通项、不读正文）
│  ├─ src/document_actions.rs   打开当前目录与同目录 Markdown 原子重命名（不覆盖目标、仅大小写改名走受保护中转）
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
├─ tests/                       Vitest 单元测试和编辑器往返测试
├─ scripts/                     e2e-check.ts 运行 e2e/ 下的场景，visual-check.ts 生成视觉检查截图
├─ tsconfig.tools.json          工具脚本的独立 TypeScript 检查（构建时自动执行）
├─ examples/示例文档.md
├─ docs/                        VitePress 使用文档、ARCHITECTURE.md、TESTING.md、RELEASE.md、screenshots/
├─ components.json              shadcn/ui 配置（radix-nova、CSS 变量、@/ 别名）
├─ package.json / package-lock.json / vite.config.ts / tsconfig.json
└─ .github/                     CI 四平台矩阵、Release 多平台打包、Pages、Issue Forms、Dependabot
```

## 运行、测试与构建

### 环境要求

- Windows 10/11 x64、macOS 10.15+ 或 Linux 桌面。Mac 上的打印和 PDF 导出需要 macOS 11+。桌面端需要对应平台的 WebView 运行时（Windows 为 WebView2 Runtime）。
- Node.js `^22.18.0` 或 `>=24.0.0` 与 npm。工具脚本使用 Node 原生 TypeScript 类型剥离。
- Rust stable，确保 `rustc` 和 `cargo` 位于 `PATH` 中。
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

## 平台现状

Lullquill 面向跨平台写作，同时坚持只发布经过真实验证的平台。

| 平台 | 当前状态 |
| --- | --- |
| Windows x64 | Tauri 2.13 与 WebView2，自定义无边框标题栏。提供 NSIS 安装包和便携 zip。安装版支持原地替换旧版本并注册 Markdown 打开方式。 |
| macOS（Apple Silicon / Intel） | 原生 Tauri Overlay 标题栏与系统交通灯、macOS `⌃/⌥/⇧/⌘` 快捷键显示；由 macOS arm64 与 Intel runner 构建并运行完整测试，发布 `macos-aarch64.dmg` 与 `macos-x64.dmg`。当前为 ad-hoc 签名的未公证构建，首次打开可能需在“系统设置 → 隐私与安全性”中允许 |
| Linux x86_64 | 原生窗口装饰、应用内菜单工具栏与 `Ctrl` 快捷键；在 Ubuntu 22.04 runner 构建并运行完整测试，发布 `linux-x86_64.deb` 与 `linux-x86_64.AppImage`（AppImage 已设置可执行位） |
| Web | 前端可在浏览器中运行，主题切换、编辑与 TS 文本回退可用；浏览器预览不支持原生文件对话框、任意路径保存、文件关联登记与窗口控制，也没有原生目录读取——同目录快速选择在无桌面桥时于菜单内提示读取失败且不落盘，打开当前目录与重命名仅桌面端可用（自动化 E2E 通过注入的桌面桥替身验证该菜单）。“关于”页的 GitHub 入口在预览中不打开新标签页、窗口或弹窗。完整 Web 版需要接入浏览器持久化适配（如 File System Access API 或浏览器存储），原生 Rust 引擎可通过共享 WASM 核心等方案复用 |
| iOS / Android | 未支持。Tauri 2 的移动端能力可作为未来基础，但桌面优先的标题栏、悬停菜单、快捷键与最小宽度需要针对触控、软键盘、安全区和原生文件选择重新设计，并补充移动端打包签名 |

## 范围与已知限制

- **仅内置三套主题**：`GitHub 浅色`、`GitHub 深色`、`暖纸`，选择保存在本机。暂不支持用户自定义主题或主题市场。
- **渐进式组件架构与按需加载**：对话框、表单、按钮、主题菜单与 Toast 使用 React/shadcn，分别拆为独立异步 chunk；主题菜单在首屏后水合，Sonner 在浏览器空闲或首次通知时加载，对话框首次打开时才请求。标题栏、桌面式菜单栏、大纲、源码切换与表格操作菜单仍由原生 TypeScript 控制器与令牌化 CSS 实现，未做全量 React 重写。
- **字数与大纲是去抖派生值**：输入、脏标记与窗口标题即时更新；字数、大纲与源码规范化在停止输入约 120–140 ms 后刷新，过期结果自动丢弃。
- **Rust 与浏览器回退的极少数 Unicode 边界差异**：`unicode-script` 与 WebView/Node ICU 使用的 Unicode 版本可能不同，极少数最新分配码点的计词归类可能不同；常用文字、CJK、假名、谚文、emoji 与标点由两套实现的测试覆盖。
- **原子写与条件保存的边界**：仅尽力保留基本权限位，不复制 ACL、所有者或扩展属性；目标是符号链接时解析并原子更新真实目标、保留链接本身（悬空链接明确报错），硬链接仍会被新文件替换而解除；进程被强制终止可能遗留同目录 `.lullquill-*.tmp` 临时文件，但正式文件仍是完整的旧版本。读取指纹再原子替换无法对任意外部程序构成文件系统级 CAS（检查与改名之间仍可能被改写）；进程内并发由锁与标签代数约束，外部程序写入以保存前检查为最后防线。
- **正则查找**每次限当前文档，最多 2000 处，限时 1 秒，跳过零宽匹配。替换可用 `$1` 引用捕获组。详见[编辑与快捷键](docs/guide/editing.md)。
- **恢复草稿是有限的本地快照**：定时保存最近编辑状态，不是 Git 式历史；应用被强杀时可能丢失最近约 5 秒周期窗口内尚未进入快照的修改，以及已排队但尚未落盘的写入。一次快照写入失败会提示错误但不会无限自动重试，下一次键入或仍为脏状态的保存完成会重新启动周期。草稿存于本机应用数据目录，浏览器预览回退到浏览器本地存储且容量更小、写入失败仅为尽力而为；应用不会在后台把草稿写入原 Markdown 文件。恢复后保存或放弃前不会自动清除该草稿。
- **外部修改检测是轮询而非文件系统通知**：桌面端约每 3 秒及获得焦点时检查当前标签，切换回来时重新检查；其他标签的变更在激活后处理。非 Tauri 浏览器预览不执行原生监测，干净标签不显示实时外部更新提示。
- **排版模式的撤销记录**最多缓存 8 个后台标签，大文档或大量修改会使缓存提前释放。源码撤销记录可能在切换时重置。重新载入、关闭或重启会清除对应的撤销记录。
- **本地版本历史**将覆盖前的 Markdown 以未加密的纯文本保存在本机应用数据目录下的 `versions/`。每版最多 2 MiB，最长保留 30 天，每个文件最多 20 版、12 MiB，全部文件合计最多 200 版、64 MiB。可在版本历史窗口按文档或全部清空。各系统路径和草稿隐私见[文件与可靠性](docs/guide/files.md)。
- **当前目录快速选择与文件操作**：菜单只对已保存的活动文档生效，只列其所在文件夹这一层的普通文件，扩展名限于 `md`/`markdown`/`mdown`/`mkd`/`txt`（仅 ASCII 忽略大小写）；不列出子目录内容，也不跟随符号链接、junction 等非普通项。列目录本身只读、不读取或解码文件内容、不建立索引或跨目录搜索；未保存文档（含欢迎页）只显示保存后启用的指引；目录不存在、无权限或读取失败时在菜单内显示中文错误，不影响当前文档与其他标签。列表仅在打开菜单或活动路径变化时重新读取，不监听文件夹变化；条目顺序为文件名 Unicode 小写升序，小写相同再按原名升序。`打开文件位置` 通过系统默认文件管理器打开当前文件夹（Windows 使用 ShellExecuteExW，不经过 cmd/PowerShell）；`复制文件路径` 写入剪贴板；`重命名…` 是显式用户动作，只接受纯文件名和受支持的 Markdown 扩展名，拒绝覆盖已有文件，仅大小写改名使用 `.lullquill-keep-*.preserved` 受保护中转，成功后同步更新已打开标签、最近文件、关闭记录与恢复草稿。`.txt` 可由选择器打开，但不能通过 Windows“打开方式”登记打开。
- **Windows“打开方式”是安装版的可选附加登记，不是默认关联**：只随 NSIS 安装版或升级安装为当前用户写入，便携 zip 不登记、不写注册表；登记的是 `md`/`markdown`/`mdown`/`mkd` 四种扩展名的“打开方式”候选，不包含 `.txt`。它从不改写扩展名默认值、已有处理程序或受保护的 `UserChoice`，因此在“打开方式”中选择一次 Lullquill 才会用本版打开；如需设为默认，由用户在 Windows 设置中自行决定并可随时改回。卸载仅清理钩子自有的 ProgID、Applications 条目、Capabilities 与候选值。如遇登记问题，请参阅 [`SUPPORT.md`](SUPPORT.md)。
- **图片资源限于本地栅格文件**：支持 PNG / JPEG / GIF / WebP / BMP，单图最大 20 MiB，拒绝 SVG、HTML、未知或伪装格式；仅对已保存的本地文档启用粘贴/拖入落盘与资源管理，浏览器预览仅提示。图片不上传、不进行云端同步或压缩转码；现有图片对话框仍接受远程 URL、`data:image/` 与文档相对路径，远程图片是否显示取决于网络与远端站点。资源管理只识别指向文档 `assets/` 的精确相对引用并保守保留疑似引用；重命名会改写文中引用，但不会修复外部文件中的链接；仅大小写改名使用受保护的 `.lullquill-keep-*.preserved` 中转，若在中途崩溃不会自动清理或恢复，须按提示把该文件重命名为正确扩展名的普通图片以还原；清理仅移动未引用文件到 `.lullquill-trash/`，回收站需手动清理。
- **PDF 导出与打印**在 Mac 上需要 macOS 11+。“系统页眉和页码”同时控制页码和页眉，页眉包含应用名 Lullquill 和系统时间。Windows 与 Linux 的页码显示取决于系统 WebView 对 CSS 页码的支持。暂不支持 Word 导出。
- 在**导出、打印和复制富文本**时可嵌入有效的内联栅格图。桌面端还可读取文档目录及其子目录内以相对路径引用的普通栅格图片。远程、越界或无效图片用替代文字表示。取消勾选 PDF 的“包含图片”会直接略过图片。
- **Markdown 往返会规范化**：表格会按列宽对齐填充，围栏代码块之外的连续空行会折叠、首尾空行会清理；围栏内部保留空行、缩进与尾随空格。编辑器会保护可识别的扩展语法，普通排版仍可能变化。
- **桌面安装包未签名**：Windows 可执行文件未代码签名，可能触发 SmartScreen；macOS 使用 ad-hoc 签名且未公证，可能被 Gatekeeper 拦截；Linux 包未签名。应用内更新通过独立的更新签名验证安装包、文件名和版本。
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
