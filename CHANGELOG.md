# Changelog

本文件记录 Lullquill 的所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本（SemVer）](https://semver.org/lang/zh-CN/)。

## [0.1.4] - 2026-12-25

Lullquill `0.1.4` 是稳定性与工程基础设施更新：修正 Windows 安装版的单实例自动升级、所见即所得空文档的幽灵滚动条与重开空会话时闪现欢迎正文的问题，并把仓库中的全部 JavaScript 源文件迁移为 TypeScript。`0.1.3` 的写作界面、同目录快速选择与“打开方式”登记保持兼容。

### Fixed

- **Windows 安装版单实例自动升级**：移除 Tauri 默认的“安装前卸载 / 请勿卸载”维护选择页。新安装包检测到已注册的旧版 Lullquill 时，会在写入新文件前以 `/S /UPDATE _?=<旧目录>` 静默就地运行旧卸载器，保留快捷方式、AppUserModelId、自动启动登记、文档、恢复草稿与设置，再正常安装当前版本，因此系统上始终只保留一个已安装版本。交互式安装若发现旧版本正在运行，会先通过 Restart Manager 请求确认关闭；旧卸载器缺失或返回失败、或旧主程序仍然存在时，安装会中止并给出中文/英文错误，不会并行覆盖留下两份可用程序。旧版卸载后无法自删的卸载器与空目录由新安装器收尾清理，`SetOutPath` 随后重建目标目录。
- **所见即所得空文档的幽灵垂直滚动条**：编辑列改为纵向弹性布局，`.editor-surface` 与 `.tiptap` 以 `flex: 1 1 auto; min-height: 0` 填满顶部留白与 `35vh` 底部滚动余量之间的剩余空间，不再用会叠加溢出的固定 `55vh` 最小高度。空白或短文档的 `scrollHeight` 现在等于 `clientHeight`；填入长文、滚到底再全选删除后滚动范围立即归零，长文档的滚动与底部过滚空间保持不变。
- **重开已保存的空文档不再先闪现欢迎正文再清空**：桌面端只在没有任何已保存工作区元数据（真正首次启动）时用欢迎文档填充临时占位；检测到已保存会话时改为挂载空白的可编辑占位，等异步恢复完成后再切换为会话/磁盘标签。重开的空标签从头到尾只显示常规“开始写作，或直接粘贴 Markdown…”占位提示，不再短暂出现“欢迎使用 Lullquill”；恢复期间用户抢先输入仍会作为实时未保存标签保留。

### Changed

- **工具链全面迁移 TypeScript**：`scripts/e2e-check.mjs`、`scripts/visual-check.mjs`、`packaging/scripts/release-version.mjs` 改为 `.ts` 并由 Node 原生类型剥离直接执行（`engines.node` 调整为 `^22.18.0 || >=24.0.0`）；新增 `tsconfig.tools.json`、`scripts/test-globals.d.ts` 与 `npm run typecheck:tools`，`npm run build` 同时校验应用严格类型与工具脚本。`public/theme-init.js` 改为 `src/theme-init.ts`，由 Vite 插件在 dev/build 生成同名同步引导脚本；CI、Release 工作流与文档同步更新。
- **版本与发布元数据**：包、锁文件、Tauri 配置、关于对话框、E2E 版本断言、Release 工作流默认标签与发布文档同步为 `0.1.4`。

### Known limitations

- Windows 自动升级在交互式页面、正在运行的旧版编辑器与失败分支复用 Tauri `Restart Manager` 与旧卸载器能力；本机已验证官方 `0.1.2` 静默升级到修复后的 debug 构建，但未对交互式向导、旧版 `0.1.3` 实机升级或所有异常分支做穷举人工测试。便携 zip 不注册文件关联或“打开方式”。

## [0.1.3] - 2026-12-25

Lullquill `0.1.3` 是一次围绕写作界面与文件切换效率的增量更新：重绘标签栏、在“关于”中加入 GitHub Star 入口、新增同文件夹 Markdown 快速选择，并让 Windows 安装版以附加方式登记 Markdown 的“打开方式”。查找替换、恢复草稿、冲突保护、图片资源与多标签等 `0.1.1` 引入的能力保持不变。

### Added

- **同文件夹 Markdown 快速选择**：标签栏右侧新增以当前文件夹命名的入口（窄屏仅显示文件夹图标，保留完整无障碍标签）。点击后以 Radix 下拉菜单只读列出当前文档所在文件夹这一层的普通文件，不递归、不读取文件内容，跳过符号链接、junction 等非普通目录项；接受 `md`、`markdown`、`mdown`、`mkd`、`txt`（仅 ASCII 忽略大小写），按文件名 Unicode 小写升序排列，小写后相同再以原名定序。菜单显示文件夹名、路径与篇数；当前活动标签以中性高亮与 ✓ 标记，已打开但未保存的标签带琥珀色圆点。选择条目会打开新标签，或聚焦指向同一文件的已有标签。未保存的欢迎文档会显示保存后启用的指引；加载中、空文件夹（`0 篇`）与读取失败均有就地反馈。Rust 新增 `list_folder_markdown_files(documentPath)`，在 `spawn_blocking` 中完成只读目录遍历。
- **关于页 GitHub Star 入口**：“帮助 → 关于 Lullquill”新增指向 <https://github.com/Blackn-L/Lullquill> 的仓库链接与“在 GitHub 上为 Lullquill 点个 Star”入口。桌面端经已有的 `open_external` 白名单校验后交给系统默认浏览器；浏览器预览不会回退到 `window.open`、新标签页或弹窗。
- **Windows 安装版附加 Markdown“打开方式”**：新增 `src-tauri/nsis/file-associations.nsh`，经 `bundle.windows.nsis.installerHooks` 编入 NSIS 安装包。安装钩子为当前用户写入自有的 `Lullquill.Markdown` ProgID，在 `md`、`markdown`、`mdown`、`mkd` 四种扩展名的 `OpenWithProgids` 下附加候选，并登记 `Applications\<可执行文件>.exe` 的 `SupportedTypes`/打开命令与每用户 `Capabilities`/`RegisteredApplications`，让资源管理器“打开方式”与系统默认应用设置能够发现 Lullquill。不登记 `.txt`。

### Changed

- **标签栏重绘**：移除活动标签顶部的高饱和蓝色强调线，改为哑光中性画布胶囊：标签栏仍高 38px，胶囊圆角 8px，活动标签以 `--lq-shadow-tab` 的轻微外阴影抬升。三套主题的 `tokens.css` 均新增该令牌，语义令牌契约由 112 项增至 113 项。键盘聚焦时活动标签显示“画布隔层 + 实心语义焦点色”的两层内嵌环，颜色来自主题焦点令牌。标签行为、ARIA 结构、溢出滚动与窄屏布局保持不变。
- **版本与发布元数据**：`package.json`/`package-lock.json`、`src-tauri/Cargo.toml`/`Cargo.lock` 的 `lullquill` 包、`tauri.conf.json`、关于对话框、E2E 版本断言、Release 工作流默认标签与当前文档同步为 `0.1.3`。
- **打包说明**：Windows 便携版 `使用说明.txt` 补充同目录快速选择、标签栏外观、关于页 GitHub 入口，以及便携版不注册文件关联、NSIS 安装版才提供附加“打开方式”的边界；在线使用指南同步更新。

### Fixed

- 修正活动标签外阴影可能被横向滚动视口裁切的问题：视口以负外边距与内边距向外扩出 3px 的阴影绘制区，标签栏高度、胶囊位置与滚动区域尺寸不变。

### Known limitations

- 同目录快速选择只列出已保存的活动文档所在文件夹这一层的普通文件，不递归子目录、不读取文件内容、不建立索引、不提供跨目录搜索；未保存文档仅显示保存后启用的指引。读取失败时菜单内显示 Rust 返回的中文错误，不创建或改写任何文件或目录。`.txt` 可被列出和打开，但不在 Windows“打开方式”登记范围内。
- Windows“打开方式”仅随当前用户 NSIS 安装或升级安装生效；便携 zip 不运行安装钩子，不会登记文件关联或“打开方式”。钩子刻意不使用 Tauri `bundle.fileAssociations`（其宏会覆盖扩展名默认处理程序，且重装时的备份可能在卸载后留下悬空 ProgID）；它从不写入扩展名默认值或受保护的 `UserChoice`，现有默认应用保持不变。卸载仅移除钩子自有的键与值，共享容器仅在为空时删除。`v0.1.3` 的钩子已编入本地 debug NSIS 安装包，并核对了真实生成的安装器模板；**尚未在干净 Windows 机器上实际执行安装、升级、卸载或资源管理器右键“打开方式”菜单验收**，跨平台发布资产由 CI 构建。
- 关于页的 GitHub 入口只在桌面端调用系统默认浏览器；浏览器预览中点击不会打开新标签页、窗口或弹窗，因为应用本身不托管网页。桌面端最终拉起浏览器后的行为属于系统与浏览器。

## [0.1.2] - 2026-12-24

文档修正版本。应用功能与 `0.1.1` 相同；修正 Windows 便携包内 `使用说明.txt` 仍把查找替换、自动恢复、多标签与新图片资源描述为“不包含”的过期范围说明，并新增打包配置测试防止旧文案回归。

### Fixed

- Windows 便携版说明更新为当前功能、恢复/冲突/图片资源边界与多标签限制；版本号、关于对话框、Release 工作流默认标签及文档同步为 `0.1.2`。
- `0.1.1` 仍保留为历史 Release；新安装与便携包请使用 `0.1.2`。

## [0.1.1] - 2026-12-24

Lullquill `0.1.1` 是面向高频写作工作流的可靠性与无障碍更新。本版本在保持原有本地优先、轻量所见即所得体验的基础上，加入查找替换、恢复草稿、冲突保护、本地图片资源与多标签，并修复界面焦点、对比度、窄屏适配与原生剪贴板问题。

### Added

- **查找与替换**：`Ctrl+F` / `Ctrl+H`，所见即所得与源码双模式；字面量匹配、全部高亮与当前匹配强调、区分大小写/全词选项、逐个与全部替换；富文本全部替换为单次可撤销事务，输入法组合与查找栏焦点隔离。
- **本地恢复草稿**：约 1.2 秒尾随去抖 + 最长约 5 秒等待，持续键入仍周期快照；保存到应用数据 `recovery/`，异常退出后逐份恢复/丢弃/稍后；恢复后保持未保存，不静默写回原文件。启动恢复与用户抢先输入/新建/打开竞态时保留并合并实时标签，不覆盖丢失。浏览器预览提供独立存储回退。
- **外部修改检测与冲突安全保存**：内容指纹轮询 + 聚焦检查；干净标签外部编辑自动重载、删除时保留内容标为待保存；脏标签冲突提供重新载入、显式覆盖、另存为、取消，缺失时提供重新创建。Rust 检查写入按目标串行并原子落盘，返回最新冲突状态。
- **本地图片资源**：粘贴/拖入 PNG/JPEG/GIF/WebP/BMP（单张 ≤ 20 MiB）保存至文档 `assets/` 并插入相对 Markdown；魔数校验、安全命名、不覆盖发布。图片资源管理器列引用/未引用/缺失，引用感知重命名，仅允许将未引用资源移入可逆 `.lullquill-trash/`。
- **多标签、最近文件与会话恢复**：脏标签逐个确认关闭；会话恢复标签列表/活动标签并重读磁盘，脏正文通过恢复草稿恢复；最近文件最多 10 条；`Ctrl+W`、`Ctrl+Tab`、`Ctrl+Shift+Tab`。
- **Rust 可靠 I/O 模块**：`recovery.rs`、`file_stamp.rs`、`assets.rs`、`path_lock.rs`、`noreplace.rs`，新增 10 个异步 Tauri 命令；新增 target-specific `libc` / `windows-sys` 与 `base64` 依赖。受保护 `.preserved` 中转避免大小写改名数据被陈旧清理删除；真实大小写变体目录按同目录处理，符号链接重定向拒绝。
- **界面无障碍与响应式加固**：所有 shadcn 按钮真实实色键盘焦点（三主题高压对比 ring）；Light faint/placeholder/syntax comment/pressed toggle 达到 AA；find active/普通命中显式高亮对比；激活/未激活标签、原生菜单/任务 checkbox、Radix 下拉焦点可见；标签 ARIA 重构为纯 tablist + 独立关闭控件 + tabpanel；命中区 ≥24px、320/360 窄预览无裁切；大纲滑入改 composited transform。
- **入口按需解耦**：框架无关 theme store 与懒加载 modal runtime 将 React/ReactDOM 移出入口，入口 JS 1,098.82→888.11 kB raw、340.26→274.11 kB gzip（约 −19%），并新增 bundle budget/theme hook/modal 懒加载测试。注意总 settle 传输基本持平，弱机节流 CPU 启动成本不一定降低。

### Fixed

- 独立 review 加固：源码模式替换、图片插入与图片引用重命名改走原生可撤销编辑管线（保留此前键入历史、一次编辑一步撤销；不支持环境显式降级提示或拒绝，不再静默破坏撤销栈）；富文本替换继承匹配起点的合法 marks。
- 修复源码软换行长段落查找不滚动、查找栏内格式快捷键（含 `Ctrl+Shift+Q`）穿透；源码图片引用识别/重写区分转义、代码块、容器围栏、引用定义标题与大小写唯一组。
- 图片资源管理器在重命名/清理在途时阻止关闭；原生拖放在模态框打开时忽略；更新前预检无法安全改写的引用，失败优先回滚或明确告知手工替换；引用分类保守保护代码示例中的路径，避免误清。
- 保存冲突解决绑定实际尝试目标：另存为冲突的覆盖/重新载入针对目标文件；强制覆盖遇外部删除/再次变化会重新询问；系统关闭取消挂起对话框会结算 Promise，不使后续保存/恢复/监测永久卡死。
- POSIX 路径不再被 Windows 式裁剪/反斜杠折叠；后台自动保存失败提示但不阻塞队列。
- 真实 Tauri 窗口验收发现并修复：Radix 菜单静止行被无条件轮廓框住（仅 focus-visible 绘制）；标签 ARIA 重构后 `+` 漏绑定鼠标/键盘点击；右端活动标签首次变脏被挤出滚动视口；Windows 剪贴板位图在 `items`/`.files` 中 `lastModified` 不同导致一次粘贴重复落盘两张（忽略不稳定 mtime 交叉去重 + 精确字节去重，保留真实多图与连续粘贴）；模态 runtime 失败统一 toast/结算；`cancel(false)` 不再抢回焦点。

### Known limitations

- 查找仅字面量、不跨块；恢复是有限快照非完整历史；外部保护不构成跨进程原子 CAS；图片仅本地栅格且回收站手动还原；标签共享一个编辑器，撤销历史不按标签保留。
- 新原生流程已过 Rust/前端单测、真实 Edge E2E 与真实 Windows Tauri debug 窗口验收；原生可撤销编辑路径为已弃用的 `execCommand('insertText')`，Windows WebView2 实测，物理 macOS WKWebView / Linux WebKitGTK 的真实撤销/拖放与运行时 OS 文件拖放、另存为路径选择仍待实机验收。
- `0.1.1` 重点验证 Windows 原生窗口与跨平台自动测试；安装包继续采用未签名/ad-hoc 签名，不含内置自动更新；物理 macOS/Linux 新功能的体验建议在升级后补充验收。

## [0.1.0] - 2026-12-23

首个正式版本：安静、轻量、本地优先的所见即所得 Markdown 编辑器，提供 Windows x64、macOS（Apple Silicon / Intel）与 Linux x86_64 桌面发行包。

### Added

- **所见即所得编辑**：基于 TipTap 3 / ProseMirror 与 `@tiptap/markdown`，支持一至六级标题、粗体、斜体、删除线、行内代码、链接、图片、引用、有序/无序/嵌套/任务列表、围栏代码块与水平分隔线的实时 Markdown 输入规则。
- **任务列表增强**：支持 `- [ ] `、`1. [x] `、嵌套任务列表；在已有任务项内输入 `[ ] ` / `[x] ` 只切换当前项的完成状态，点击复选框同样可切换。
- **粘贴 Markdown**：剪贴板中的 Markdown 自动解析为富文本，单行行内 Markdown 在段落内保持行内；网页富文本 HTML 保留结构，普通文本不误转换。
- **GFM 表格与上下文工具条**：表格支持列对齐、`Tab` / `Shift+Tab` 单元格移动，以及加行、加列、删行、删列、删除表格操作。
- **代码高亮与语法主题**：使用 lowlight 为围栏代码块提供高亮，语法配色由主题令牌提供；`Tab` 缩进，`Ctrl+Enter` 在代码块后新建段落。
- **三套令牌化主题**：内置 GitHub 浅色（默认）、GitHub 深色与 Lullquill 暖纸（paper）。原始色板 → 112 项语义令牌 → Tailwind / shadcn 映射分层；正文、代码高亮、菜单、对话框、大纲、状态栏、Toast 与滚动条统一由主题契约驱动，可在状态栏切换并持久化。
- **shadcn/ui 界面基础**：采用 React 19、Radix、Tailwind CSS 4 与 shadcn/ui 组件（Dialog、DropdownMenu、Button、Input、Label、Sonner）；对话框、表单、按钮、主题菜单与 Toast 使用可访问原语，桌面标题栏、中文菜单栏、大纲、源码切换与表格工具条由令牌化原生 TypeScript 控制器提供。
- **大纲侧栏与源码模式**：`Ctrl+Shift+L` 切换层级大纲并随光标/滚动高亮；`Ctrl+/` 在富文本与原始 Markdown 间切换，`Tab` / `Shift+Tab` 调整缩进。
- **字数统计**：CJK 字符逐字计词，连续拉丁字母或 Unicode 数字计一词，忽略标点；同时统计非空白字符数，富文本与源码口径一致。
- **Rust 原生文本引擎**：`count_text_stats` 与 `analyze_source` 在 Tauri 阻塞线程池执行；使用 `pulldown-cmark` 提取可见正文统计，`unicode-script` 对齐字符脚本口径，源码分析一次返回统计、规范大纲与规范化 Markdown。含原始 HTML、`<br>`、自动链接或空任务标记等富文本特有写法时，源码统计回退到同一 TipTap 解析口径以保证两模式字数一致；浏览器预览与非 Tauri 环境整体回退纯 TypeScript。
- **修订号与去抖热路径**：所见即所得模式通过 ProseMirror 不可变节点指纹 + 单调修订号即时判断未保存状态，不再逐键全量序列化；撤销回基线或往返切换任务复选框可精确恢复“已保存”。字数、大纲与源码规范化尾随去抖（120/140 ms），陈旧异步结果按修订号丢弃。
- **可靠本地文件工作流**：新建、打开、保存、另存为、退出；原生打开/保存对话框；精确未保存状态与“保存 / 不保存 / 取消”确认；UTF-8（含 BOM）/UTF-16 LE/BE（带 BOM）读取、LF 归一、UTF-8 无 BOM 保存、无扩展名补 `.md`、启动参数打开文件。
- **异步原子写**：同目录独占临时文件 → 完整写入 → 尽力沿用权限 → `sync_all` → 原子重命名替换；任何失败清理临时文件并保留原文件，不回退直接截断。目标是符号链接时解析并更新真实目标、保留链接；读取、写入与文本分析均为异步阻塞池任务；跨文档切换时迟到的旧保存不会覆盖新文档状态。
- **相对路径图片与安全打开**：相对图片按文档目录解析，写回时保留原始相对路径；仅允许安全链接协议，外部链接前端预检 + Rust 二次校验，只交给系统默认程序。
- **跨平台桌面**：Windows 保留自绘无边框标题栏；macOS 使用原生装饰窗口、Overlay 标题栏、系统交通灯与 `⌘/⇧/⌥` 快捷键显示；Linux 使用原生窗口装饰与应用内菜单工具栏。前端按平台自动选择 Chrome，macOS 窄窗口自适应标题布局，Linux 保留 `Ctrl` 文案。
- **按需加载浮层**：确认/链接/图片/快捷键/关于对话框按首次打开动态导入；Radix 主题菜单在首屏后异步水合；Sonner Toast 运行时在空闲或首次通知时加载并保持同步通知门面。TipTap 与桌面壳层不拆包；全量入口 JS gzip 369.56 → 309.91 kB，重型浮层进入独立异步 chunk。
- **多平台 CI 与发布自动化**：CI 在 Windows、Ubuntu 22.04、macOS arm64 与 Intel 四个 runner 上执行前端/Rust 门禁，并把完整浏览器 E2E 纳入 Windows CI；Release 工作流在标签或手动触发时构建 NSIS、便携 zip、`.deb`、AppImage 与双架构 DMG，校验版本一致性、生成统一 `SHA256SUMS.txt` 并发布到 GitHub Release。便携版说明模板纳入 `packaging/`。
- **安全边界**：严格 CSP；Tauri capabilities 仅 `core:default` 与 `dialog:default`；Markdown 仅进入受限编辑器 schema，React 岛默认转义文本。
- **文档与分发**：中英双语 README、VitePress 使用文档与 GitHub Pages 工作流、架构/测试/发布手册、贡献指南、行为准则、安全策略、Issue Forms、PR 模板、Dependabot、GitHub Actions CI；Windows NSIS 安装包与便携 zip、macOS DMG、Linux deb/AppImage 及统一 SHA-256 校验和。

### 已知限制

- Windows、macOS、Linux 桌面包均由对应系统工具链实际构建并通过自动测试；macOS 与 Linux 物理机上的窗口拖拽、系统对话框、安装体验仍应作为后续实机验收。完整 Web 版、iOS 与 Android 尚未发布。
- 桌面安装包未签名/未公证：Windows 可能触发 SmartScreen，macOS 为 ad-hoc 签名可能被 Gatekeeper 拦截，Linux 包未签名。
- 内置三套主题，不含自定义主题导入或跟随系统自动切换。
- 不含导出/打印、查找替换、拼写检查、自动保存/崩溃恢复、拖放打开、图片上传、公式/Mermaid/脚注、协同编辑、插件、多标签页或最近文件。
- 无内置自动更新；界面暂为简体中文。

[0.1.4]: https://github.com/Blackn-L/Lullquill/releases/tag/v0.1.4
[0.1.3]: https://github.com/Blackn-L/Lullquill/releases/tag/v0.1.3
[0.1.2]: https://github.com/Blackn-L/Lullquill/releases/tag/v0.1.2
[0.1.1]: https://github.com/Blackn-L/Lullquill/releases/tag/v0.1.1
[0.1.0]: https://github.com/Blackn-L/Lullquill/releases/tag/v0.1.0
