# Changelog

本文件记录 Lullquill 的所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [语义化版本（SemVer）](https://semver.org/lang/zh-CN/)。

## [Unreleased]

暂无已记录的变更。

## [0.1.0] - 2026-12-23

首个公开版本：面向 Windows x64 的安静、轻量、Typora 风格所见即所得 Markdown 编辑器。

### Added

- **所见即所得编辑**：基于 TipTap 3 / ProseMirror 与 `@tiptap/markdown`，支持一至六级标题、粗体、斜体、删除线、行内代码、链接、图片、引用、无序/有序/嵌套/任务列表、围栏代码块与水平分隔线的实时 Markdown 输入规则。
- **任务列表增强**：支持 `- [ ] `、`1. [x] `、嵌套任务列表；在已有任务项内输入 `[ ] ` / `[x] ` 只切换当前项的完成状态，点击复选框同样可切换。
- **粘贴 Markdown**：剪贴板中的 Markdown 自动解析为富文本，单行行内 Markdown 在段落内保持行内；来自网页的富文本 HTML 保留结构，普通文本不误转换。
- **GFM 表格与上下文工具条**：表格支持列对齐、`Tab` / `Shift+Tab` 单元格移动，以及加行、加列、删行、删列、删除表格操作。
- **代码高亮**：使用 lowlight 为围栏代码块提供 GitHub 浅色系语法高亮，支持语言标注、`Tab` 缩进与 `Ctrl+Enter` 在代码块后新建段落。
- **GitHub 浅色主题与 Typora 风格界面**：居中书写列、GitHub 排版与配色、无边框自绘标题栏、中文菜单栏、状态栏、轻量 toast、模态框焦点陷阱与 `prefers-reduced-motion` 支持。
- **大纲侧栏**：`Ctrl+Shift+L` 切换；按标题层级缩进，随光标与滚动更新当前章节，点击定位光标，开合偏好保存在本地。
- **源码模式**：`Ctrl+/` 在富文本与原始 Markdown 之间双向切换；源码编辑实时更新字数、未保存状态与大纲，`Tab` / `Shift+Tab` 调整缩进。
- **字数统计**：CJK 字符逐字计词、连续拉丁字母/数字计一词、忽略标点；同时统计非空白字符数，富文本与源码模式口径一致。
- **链接、图片与对话框**：超链接对话框支持添加、编辑、移除与裸域名补全；图片对话框支持远程 `http(s)`、`data:image/` 与本地相对路径；提供快捷键速查与关于对话框。
- **本地文件工作流**：新建、打开、保存、另存为、退出；原生 Windows 打开/保存对话框；基于规范化 Markdown 基线的精确未保存状态；新建、打开、退出与系统关闭统一提供“保存 / 不保存 / 取消”确认。
- **编码与路径处理**：读取 UTF-8（含 BOM）与带 BOM 的 UTF-16 LE/BE，统一换行为 LF，保存为 UTF-8 无 BOM；非法编码明确报错；无扩展名自动补 `.md`；支持启动参数直接打开文件（含中文与空格路径）。
- **相对路径图片**：按当前已打开文件所在目录解析，通过 Tauri asset protocol 显示，写回 Markdown 时保留原始相对路径；Markdown 链接与图片目标会安全编码空格、不平衡括号与尖括号。
- **Rust 桌面外壳**：Tauri 2.13 无边框窗口控制、关闭拦截与 `force_close` 强制关闭状态机、`app-close-requested` 与 `window-maximized` 事件桥接、最小化/最大化/还原、拖动与启动参数命令。
- **安全模型**：严格 CSP；外部链接前后端双重校验，仅允许 `http://`、`https://`、`mailto:` 并直接调用 `ShellExecuteExW`；Tauri capabilities 仅授予主窗口 `core:default` 与 `dialog:default`。
- **Windows 分发**：`Lullquill_0.1.0_x64-setup.exe`（NSIS，currentUser，开始菜单/桌面快捷方式与卸载程序）与 `Lullquill_0.1.0_windows-x64-portable.zip`（含 `Lullquill.exe`、`WebView2Loader.dll`、`使用说明.txt`、`示例文档.md`），随附 `SHA256SUMS.txt` 校验和。
- **测试与开源治理**：Vitest 前端单测、Rust 单元测试、本机 Edge headless E2E、GitHub Actions CI、Issue Forms、PR 模板、Dependabot、贡献指南、行为准则、安全策略与支持文档。

[Unreleased]: https://github.com/Blackn-L/Lullquill/compare/v0.1.0...HEAD
