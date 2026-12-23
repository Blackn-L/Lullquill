# Changelog

本文件记录 Lullquill 的所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本（SemVer）](https://semver.org/lang/zh-CN/)。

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

[0.1.0]: https://github.com/Blackn-L/Lullquill/releases/tag/v0.1.0
