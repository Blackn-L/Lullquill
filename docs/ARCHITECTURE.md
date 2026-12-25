# Lullquill 架构说明

本文面向希望理解或修改 Lullquill 的贡献者，描述当前实现：Rust + Tauri 2.13 原生外壳与引擎、TypeScript + TipTap 3 / ProseMirror 编辑内核、React/shadcn 组件岛与三层主题令牌如何协作，以及性能、文件可靠性、安全边界和扩展入口。

> 文档描述实现，不替代代码。若文档与代码不一致，以 `src/`、`src-tauri/src/` 与测试为准，欢迎提交文档修正。

## 1. 设计原则与边界

- **本地优先、单窗口多标签、共享一个编辑器**：没有账号、云同步、遥测或远程服务。窗口内可以打开多个文档标签，但 ProseMirror/源码 textarea 仍是单实例：切换时先捕获草稿、选区/滚动、恢复副本，再重挂载目标标签；撤销历史和显示模式不按标签保留。会话清单不含正文，未保存内容只进入独立恢复区。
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
| 保存 | `saveTab()` 按标签去重并捕获 Markdown/修订号/代数 → `invoke('write_markdown_file_checked', expectedFingerprint, overwrite)` → Rust 每目标进程锁内校验指纹、同目录临时文件 + `sync_all` + 原子替换 → 成功按快照/代数更新基线与删除草稿；冲突返回最新 `FileStamp` 由前端询问重新载入/覆盖/另存为/取消 |
| 打开/标签切换 | 当前标签先刷新草稿与恢复队列 → 清理旧标签定时器/编辑器 → 为目标标签重新读取恢复/磁盘内容、挂载、恢复有效选区/滚动；异步写盘与分析以标签代数作废旧结果 |
| 恢复草稿 | 输入后约 1.2 s 去抖 → 捕获当前或非活动标签草稿 → `save_recovery_snapshot`（桌面原子 JSON）/浏览器本地存储；FIFO 串行化保存与删除，保存成功/放弃/关闭删除对应 ID；启动 `list_recovery_snapshots` 逐份询问恢复/丢弃/稍后 |
| 外部修改 | 定时约 3 s + 聚焦 → `invoke('file_stamp')` → 对照 `diskFingerprint`；干净标签重载或标为缺失脏文档，脏标签提示冲突选择；保存时 checked write 再验证 |
| 图片资源 | 粘贴/拖放收集字节或原生路径 → `save_image_asset` / `import_image_asset_file` → `assets/` 原子无覆盖发布 → 富文本 `setImage` 或源码插入相对 Markdown；资源管理 `list` / `rename` / `trash`，改名后宿主改写精确引用 |
| 查找替换 | `FindReplaceController` 统一查询/选项 → 富文本在当前文档可见文本块中求匹配并设置 ProseMirror decorations；源码用原生/镜像高亮 → 替换单事务或源码修改并触发常规 dirty/分析/恢复；关闭清除装饰 |
| 同目录快速选择 | 标签栏右侧懒加载 Radix 菜单打开或活动文档路径变化 → `invoke('list_folder_markdown_files', { documentPath })` → Rust `folder.rs` 在 `spawn_blocking` 只读扫描父目录这一层 → `buildFolderView` 装饰活动/已打开/未保存状态 → 选择行由控制器新建标签或聚焦已有标签；未保存文档不发起请求 |
| 系统关闭 | Rust `CloseRequested` 拦截并 emit → 前端确认/保存 → `invoke('force_close')` 置强制标志再关闭 |
| 外部链接 | `Ctrl/Cmd+单击` → 前端白名单 → `invoke('open_external')` → Rust 二次校验 → `open::that_detached` |

## 3. 目录职责

| 路径 | 职责 |
| --- | --- |
| `src/main.ts` | 导入样式；在挂载应用前应用已保存主题 |
| `src/app.ts` | 应用控制器：平台 Chrome、React 岛延迟水合、标签/会话/最近文件、修订号/去抖、大纲、模式切换、冲突保存、恢复队列、外部监测、图片宿主、查找栏集成、同目录快速选择宿主（首屏后懒加载 `folder-menu` 并推送活动标签快照）、快捷键、菜单、表格工具条、开发调试 API |
| `src/lib/workspace.ts` | 纯工作区模型：`WorkspaceTab`、稳定标签 ID、路径相等、最多 10 条最近文件、会话清单校验/读写；不存正文 |
| `src/lib/recovery.ts` | 串行恢复存储门面、桌面原生适配与浏览器 `localStorage` 回退、内存测试实现 |
| `src/lib/file-conflict.ts` | 磁盘 `FileStamp` 分类、冲突键去重、目标预期指纹与结果类型守卫 |
| `src/editor/search.ts` / `source-edit.ts` | 纯字面量查找（源码/富文本可见文本）、大小写/全词、TipTap `SearchHighlight` 扩展、高亮插件键；源码 textarea 可撤销程序化编辑 helper（原生 `insertText`、结果校验、默认拒绝或显式降级）。替换事务由查找控制器组合 |
| `src/images/` | `image-assets.ts` 纯函数：MIME/魔数约束、base64、命名/路径/引用解析与重写、链接分类、剪贴板/DOM 收集；`image-bridge.ts` 原生命令门面；`image-asset-controller.ts` 粘贴/拖放宿主与文档身份守卫 |
| `src/ui/find-bar.ts` / `image-manager.tsx` | 静态集成的查找替换浮条（双模式高亮、快捷键隔离）；懒加载 shadcn 图片资源管理 React 岛 |
| `src/lib/folder.ts` / `src/ui/folder-menu.tsx` | 同目录快速选择：纯视图模型（按平台语义匹配路径、活动/已打开/未保存状态、根目录/分隔符显示名）与懒加载 Radix DropdownMenu React 岛（请求序号丢弃陈旧响应、键盘焦点移交、加载/空/错误/未保存指引） |
| `src/lib/platform.ts` | 桌面平台检测（Windows / macOS / Linux）、`PLATFORM`、`formatShortcut`（macOS 显示 `⌘/⌥/⇧` 与 `⇧⌘Z`，其他平台原样） |
| `src/ui/lazy-dialogs.ts` | 缓存动态 `import('./dialogs')`；加载失败清除 Promise 以允许重试 |
| `src/bridge.ts` | `desktop` 门面：Tauri 环境检测、类型化 `invoke`（含原生分析结果）、事件、原生对话框、错误文本归一 |
| `src/lib/revision.ts` | `RevisionTracker`：不可变 ProseMirror 节点指纹缓存、精确跨 schema 结构比较、基线标记 |
| `src/editor/extensions.ts` | 扩展装配、自定义链接/图片 Markdown 序列化、相对图片 asset 解析、任务输入规则 |
| `src/editor/paste.ts` | 纯文本 Markdown 分类与插入，失败回退默认粘贴 |
| `src/lib/markdown.ts` | `normalizeMarkdown`、`looksLikeMarkdown`、`isInlineOnlyMarkdown`、源码大纲 `extractSourceHeadings`（TS 回退/单测口径） |
| `src/lib/text.ts` | 字数/字符统计与状态栏格式化（TS 回退/初始同步） |
| `src/lib/themes.ts` / `theme-store.ts` / `use-theme.ts` | 框架无关的 `theme-store.ts` 持有主题元数据、`REQUIRED_THEME_TOKENS`（113 项，含 `--lq-shadow-tab`）、应用/持久化/订阅；`themes.ts` 保留原桶导出；`use-theme.ts` 是仅被 React 岛引用的 `useTheme`，保证入口静态闭包无 React |
| `src/lib/url.ts` / `welcome.ts` / `icons.ts` | URL 规范化与安全判断、保存文件名、默认文档、内联 SVG |
| `src/components/ui/` | shadcn/ui 源码组件：`button`、`dialog`、`dropdown-menu`、`input`、`label`、`sonner`；已改写为消费 Lullquill 令牌与自有主题 |
| `src/components/brand-mark.tsx` | 关于对话框的 React 品牌标识 |
| `src/ui/modal.tsx` / `dialogs.tsx` | `ModalHost` 命令式桥（React 根 + `flushSync`）、shadcn Dialog 承载的未保存确认/链接/图片/快捷键/关于对话框 |
| `src/ui/theme-menu.tsx` / `toaster.tsx` / `toaster-runtime.tsx` | Radix DropdownMenu 主题选择岛、无依赖的同步通知门面与计时/队列状态机、懒加载的 Sonner + React 通知视图 |
| `src/ui/menubar.ts` / `menus.ts` | 原生桌面式菜单栏：交互、焦点、快捷键与菜单数据 |
| `src/styles/tokens.css` | 三层主题：原始色板 + 每套主题完整语义令牌 |
| `src/index.css` | Tailwind 4 与 shadcn 入口、层顺序、`@theme inline` 映射 |
| `src/styles/{base,shell,editor,overlays,highlight}.css` | 基础、桌面壳层、编辑器排版、浮层与扩展高亮，仅消费语义令牌 |
| `src-tauri/src/main.rs` | 初始化 Tauri、dialog 插件、`CloseState`、注册 21 个命令（`commands.rs` 20 个 + `folder.rs` 1 个）、窗口事件 |
| `src-tauri/src/commands.rs` | 20 个 `#[tauri::command]` 薄包装；所有文件/分析/恢复/资源操作经 `run_blocking` → `spawn_blocking` |
| `src-tauri/src/folder.rs` | 只读同目录 Markdown 列举命令 `list_folder_markdown_files`（`spawn_blocking`）：取父目录单层 `read_dir`，按 `md/markdown/mdown/mkd/txt` ASCII 忽略大小写过滤普通文件，跳过符号链接/junction 等非普通项，按 Unicode 小写 + 原名排序；不解码文件内容、不写入 |
| `src-tauri/src/file_stamp.rs` / `path_lock.rs` / `noreplace.rs` | 原始字节 FNV-1a64 指纹与带预期检查的原子写；进程内按目标共享互斥锁注册表；平台原子无覆盖重命名（Linux `renameat2`、macOS `renamex_np`、Windows `MoveFileExW` 不带替换） |
| `src-tauri/src/recovery.rs` | 应用数据 `recovery/<id>.json` 快照 CRUD、大小/ID 校验、损坏跳过、原子写与陈旧临时清理 |
| `src-tauri/src/assets.rs` | 受管 `assets/` / `.lullquill-trash/` 解析与真实目录检查、魔数识别、安全命名、原子无覆盖发布、引用资源改名、可逆清理与尽力回滚、受保护 `.preserved` 中转 |
| `src/styles/{find,images,workspace}.css` | 查找高亮/浮条、资源管理/标签/会话对话框，仅消费主题语义令牌 |
| `src-tauri/src/engine.rs` | 纯 Rust：`count_text_stats`、`normalize_markdown`、`extract_source_headings`、可见正文提取、`analyze_source` |
| `src-tauri/src/fs_ops.rs` | 解码、换行归一、路径、扩展名、错误映射、读取、原子写与单测 |
| `src-tauri/src/events.rs` / `close_state.rs` / `startup.rs` / `url_policy.rs` | 窗口事件、强制关闭标志、启动参数筛选、外部链接白名单 |
| `src-tauri/tauri.conf.json` + `tauri.{macos,linux}.conf.json` | 基础 Windows 无边框 NSIS 配置（`currentUser`、`installerHooks: "nsis/file-associations.nsh"`，不声明 `bundle.fileAssociations`）；macOS 原生装饰 + Overlay 标题栏/系统交通灯 + ad-hoc app/dmg；Linux 原生装饰 + deb/appimage |
| `src-tauri/nsis/file-associations.nsh` | Windows 当前用户 NSIS 钩子：`POSTINSTALL` 写自有 `Lullquill.Markdown` ProgID、`md/markdown/mdown/mkd` 的 `OpenWithProgids` 候选、Applications 打开命令/`SupportedTypes`、`Software\Lullquill\Capabilities` 与 `RegisteredApplications`；绝不写扩展名默认值或 `UserChoice`，不登记 `.txt`；`POSTUNINSTALL` 只删自有值/键并按 `/ifempty` 清理共享容器 |
| `tests/` | Vitest：**20 文件 402 项**：原 8 套 + workspace / recovery / file-conflict / bridge-contract / find-replace / images / accessibility / bundle-budget / theme-hook / modal-runtime-lazy / folder / about-github |
| `scripts/e2e-check.ts` / `visual-check.ts` | TypeScript 工具脚本（Node 原生类型剥离），本机 Edge headless 端到端与视觉检查（Windows CI 阻塞门禁） |
| `packaging/` | 便携版 `使用说明.txt` 版本模板、`release-version.ts`（TypeScript）版本一致性与 tag 校验；不提交二进制 |
| `docs/` | VitePress 使用文档站点、工程手册、截图；Pages 工作流构建 `docs/.vitepress/dist` |
| `.github/workflows/ci.yml` / `release.yml` / `pages.yml` | 四平台 CI 矩阵与 Windows E2E；标签/手动发布构建并上传各平台产物与统一校验和；文档构建与 GitHub Pages 部署 |

## 4. Rust 外壳与异步命令

### 4.1 应用初始化

`main.rs` 注册 `tauri_plugin_dialog::init()`、`CloseState::new()`、21 个命令（`commands.rs` 20 个 + `folder::list_folder_markdown_files`）与 `events::handle_window_event`。release 使用 `windows_subsystem = "windows"` 隐藏控制台；debug 保留控制台便于日志。`tauri.conf.json` 定义唯一主窗口 `main`：1180×800、最小 760×520、居中、无系统装饰、可缩放。未配置 `devUrl`，调试运行也内嵌 `dist/`，因此 `cargo test` / `cargo run` 前需 `npm run build` 让 Tauri 的 `generate_context!` 读取 `frontendDist`。

### 4.2 命令契约

所有重活命令声明为 `async fn`，经 `run_blocking` 调用 `tauri::async_runtime::spawn_blocking`，只 `await` JoinHandle，不跨 `.await` 持锁、不在窗口消息循环做 CPU/磁盘工作。JoinError 映射为中文错误。

| 命令 | 参数 → 返回 | 行为与错误 |
| --- | --- | --- |
| `count_text_stats` | `{ text } → { words, chars }` | 纯 Rust 统计；与 JS `countTextStats` 同口径 |
| `analyze_source` | `{ source } → { stats:{words,chars}, headings:[{level,text,line,pos}], normalized }` | 一次拉取解析 + 围栏标题扫描 + 规范化，不构建 ProseMirror；`pos` 为规范化换行后的 UTF-16 行首偏移 |
| `read_markdown_file` | `{ path } → { path, name, content }` | 校验路径 → 词法绝对化 → 编码识别/严格解码 → NUL 拒绝 → 换行归一；中文错误区分缺失、目录、权限/占用、非法编码 |
| `write_markdown_file` | `{ path, content } → 最终绝对路径` | 补扩展名/绝对化/目录检查/原子写，详见 4.4 |
| `list_folder_markdown_files` | `{ documentPath } → { directory, directoryName, files:[{path,name}] }` | `folder.rs`：相对路径按当前工作目录词法绝对化并折叠 `.`/`..`；取父目录单层 `read_dir`，仅保留扩展名为 `md/markdown/mdown/mkd/txt`（ASCII 忽略大小写）且 `file_type`/元数据均为普通文件的条目，符号链接、junction 等非普通项及单个读取失败条目跳过；按 Unicode 小写后原名升序；只读、不递归、不读取文件内容；输入为目录、空/NUL、根路径无父级或父目录不可读时返回中文错误 |
| `open_external` | `{ url } → null` | `url_policy::validate_external_url` 后 `open::that_detached`；Windows 启用 `shellexecute-on-windows` 直接 `ShellExecuteExW`，不拼 shell |
| `get_startup_file` | `() → string \| null` | 取 `argv[1..]` 第一个非选项候选，不在 Rust 校验存在性 |
| `start_drag` / `minimize_window` / `toggle_maximize_window` | 窗口操作 | 自绘标题栏拖动、最小化、最大化/还原并返回切换结果 |
| `force_close` | 窗口 + AppHandle + CloseState | 置强制标志后关闭；`close()` 失败退回 `destroy()` 再退回 `app.exit(0)`，避免关闭死循环 |
| `save_recovery_snapshot` | `{ snapshot:{id,path,title,content,updatedAt} } → null` | 应用数据 `recovery/` 原子写；小写安全 ID、标题 ≤ 512 字符、内容 ≤ 50 MiB、序列化 ≤ 64 MiB；失败保留旧快照 |
| `list_recovery_snapshots` | `() → RecoverySnapshot[]` | 按 `updatedAt` 降序、同时间按 ID 稳定排序；缺失目录为空；跳过损坏/超大/错误命名文件，不跟随目录外内容 |
| `delete_recovery_snapshot` | `{ id } → null` | 校验 ID；不存在也成功（幂等） |
| `file_stamp` | `{ path } → FileStamp {path,exists,fingerprint,size,modifiedMs}` | 目标不存在返回 `exists:false` 其余为空；拒绝目录/空路径；FNV-1a64 依据原始字节，不以 mtime 判内容相同 |
| `write_markdown_file_checked` | `{ path, content, expectedFingerprint, overwrite } → {status:"written",path,fingerprint} \| {status:"conflict",current:FileStamp}` | 进程内按目标锁内读取指纹—比较—原子写；预期不匹配返回最新状态不写；缺文件且预期存在仍 conflict，即使 overwrite；显式 overwrite 才允许替换已存在的预期版本；扩展名/权限/目录检查复用 `fs_ops` |
| `save_image_asset` | `{ documentPath, dataBase64, suggestedName? } → ImageAsset {relativePath,fileName,bytes,mime}` | 文档必须已保存且父目录真实；解码/大小/魔数校验 → 原子发布到 `assets/`；不覆盖、不触碰文档 |
| `import_image_asset_file` | `{ documentPath, sourcePath } → ImageAsset` | 读取本地普通文件，按大小/魔数校验后发布副本到同一受管 `assets/`；源文件不改动 |
| `list_image_assets` | `{ documentPath } → ImageAsset[]` | 无目录返回空；只列真实可管理栅格文件，按文件名排序；按魔数给 MIME，跳过未知/错配；清理陈旧可丢弃写临时文件 |
| `rename_image_asset` | `{ documentPath, relativePath, newFileName } → string` | 校验真实图像、兼容扩展与合法新名；无覆盖改名且不覆盖竞态目标；仅大小写改名使用受保护 `.preserved` 中转与回滚；返回规范化 `assets/<新名>` |
| `trash_image_assets` | `{ documentPath, relativePaths } → string[]` | 校验去重后全部为 `assets/` 直接子项，移入 `.lullquill-trash/assets/<Unix 毫秒>/`；批次名防碰撞；中途失败回滚已移动项且不回滚覆盖新文件；返回被移动相对路径 |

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

边界：不复制 ACL/所有主/xattr；符号链接保留且更新真实目标，硬链接会被新文件替换而解除链接关系；进程强杀可能残留 `.lullquill-*.tmp`，正式文件仍是完整旧版本。`read_markdown` / `write_markdown` 同步签名保留供单测与阻塞池调用；旧 `write_markdown_file` 命令仍在注册表中兼容，但前端实际保存走下方 checked 封装。

**条件保存与跨平台原语**：`file_stamp::write_markdown_file_checked` 取得 `path_lock` 中规范化目标的进程内互斥锁；在锁内读当前字节指纹、判定是否与 `expectedFingerprint` 一致（或显式强制覆盖），调用 `fs_ops` 的原子写并返回新指纹，发现变化时以 `{status:"conflict",current}` 返回而不写。锁按目标路径合并（Windows/macOS 不区分大小写），引用计数在无等待者时回收。外部程序仍可在指纹读取与重命名间写入，这是有意承认的边界，不宣称跨进程 CAS。资源发布优先 `hard_link` 独占创建最终名（已有目标失败），不可用时回退到已落盘的隐藏临时文件 + 平台 no-replace 重命名；Linux `renameat2(RENAME_NOREPLACE)`、macOS `renamex_np(RENAME_EXCL)`、Windows `MoveFileExW` 不带 `REPLACE_EXISTING`，不支持/失败时明确报错并清理，不退化为覆盖。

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

- 早期单文档 `loadDocument()` 的修订号/基线重置语义保留为 `mountTab(tab,{restoreUi})` 的基础：取消旧分析、清理旧标签定时器、关闭菜单、按当前模式挂载；清/脏标签用各自基线标记 `RevisionTracker`，恢复有效选区/滚动，同步 TS 初始统计后聚焦。返回打开的干净磁盘文件时以 TipTap 序列化结果作为稳定基线，脏恢复草稿保留原基线并在规范化后保持未保存/待强制标脏。
- `saveTab(tabId, forceDialog, overwriteStamp)` 按标签去重；活动标签由编辑器/源码捕获不可变快照与 `markdown`，后台标签使用已刷新到 `tab.draftMarkdown` 的快照。非 Tauri 提示并返回 false。`saveTabInternal` 每轮记录实际尝试目标 `targetPath`，另存为选路径后消费 `forceDialog` 不重复弹框；同路径普通保存传标签 `diskFingerprint` 且 `overwrite=false`，新目标选择前即时 `fileStamp` 学习其身份（不存在预期 `null`），绝不把另一路径的指纹误用于新目标。明确覆盖/重建进入 `PendingForcedWrite{path,stamp,mode}` 固定目标与已确认基线；真正写入前再次 `fileStamp`，若状态已偏离确认值则不再写并重新询问；后端强制写若因竞态返回新 conflict 同样重新询问，不把覆盖升级成重建。只有用户明确选择 `recreate` 且当前缺失才发 `expectedFingerprint:null, overwrite:true`。写成功调用 `applyWriteSuccess`：校验标签仍存在且 `generation` 未变（关闭、放弃、重载或替换后的迟到结果不应用）；用提交的 `markdown`/修订号更新基线、路径、标题、权威新指纹与 UI；活动标签若期间继续编辑则按当前文档/源码重新判脏。后台标签的规范化草稿若仍不同则保持脏。成功写盘记录最近文件并持久化会话；干净则取消定时器并删除恢复快照，脏则安排下一次恢复写入；随后读取元数据只用于补 `diskModifiedMs`，不会用较新的外部指纹替换保存返回的预期指纹。失败仅报错，不改路径/基线/草稿。
- **冲突与目标绑定**：checked write 返回 `conflict` 时以当前磁盘指纹再次核对代数，弹窗处理结果：取消保留未保存状态；重新载入调用 `reloadTabFromDisk(tab,current,{path: attemptedTarget,allowDirty,expectedGeneration,expectedFingerprint,...})`，通过 `readDiskFileStable` 读取目标 B 并核对内容/指纹前后稳定，不会读取原 `tab.path` A。显式重载成功后原子重绑标签为 B 的路径、标题、基线、草稿、指纹并清理旧 recovery、更新最近文件/会话；读取不稳定或失败不改文档。仅原路径冲突才写 `lastConflictKey` 节流。另存为错误绑定已由 `desktop-saveas-conflict-bind` 实测；覆盖/重建竞态由 `desktop-overwrite-recreate-race` 覆盖。重载/覆盖后自增代数，旧保存与分析回调失效。
- **标签操作与退出**：`switchTab` 先去抖刷新旧标签编辑器状态到草稿（脏则立即排队恢复快照）并记录 UI，再挂载目标。`closeTab` 对脏标签先激活并询问保存/不保存/取消，保存后若又有新编辑或写入失败仍保持打开；`removeTab` 取消定时器、自增代数、立即入队删除恢复快照，再选邻接标签或创建新空白标签。`requestClose` 遍历开始时全部脏标签，逐个激活确认/保存或丢弃；任一取消/失败/保存时又变脏即返回，绝不静默退出；全部处理后才 `force_close`。关闭和导航期间标志防止重入。
- **恢复调度与队列**：`AutosaveScheduler` 每标签维护 trailing 与 max-interval。首次 dirty 固定 5 秒最大等待截止；后续 schedule 以 `min(trailing=1.2s, remainingMax)` 重排；触发结束周期并调用 `runAutosave`，若接着键入距上次触发 ≤1.2 秒则以下一次周期锚定上次触发时刻，周期快照间隔不超过约 5 秒；停止约 1.2 秒后尾随写入最终草稿。`cancel`/`forget` 清定时器、token 与周期；关闭、变干净、重载时调用并删除快照。触发后不自动续排，空闲脏标签不重复写；失败被捕获并 toast，队列继续，下一次键入或仍脏保存完成再开周期。`runAutosave` 捕获 `{id,path,title,content,updatedAt}`；`createSerializedRecoveryStore` 维护 FIFO 写入/删除链，保存请求在异步前入队，因此迟到 `save` 不会在删除之后复活。浏览器回退用 `localStorage` 映射，失败为尽力而为。
- **启动竞态与合并**：桌面启动异步列快照/读盘期间仍可输入、新建或打开；恢复完成后 `reconcileStartupRestore → mergeStartupTabs` 保留所有 live 标签（同 ID/路径冲突 live 胜出，未动欢迎占位只在用户明确选中时保留），先捕获正文/flush dirty 并立即入恢复 FIFO，再重新 `list` 得到包含实时草稿的新列表，逐份提示非 live 草稿；活动 live 标签不重挂载，保住其撤销状态。`requestClose` 的强制取消用 `ModalHost.cancel(false)` 结算 Promise 而不是只卸载 React；确认/冲突/恢复的 `finish → host.close(); resolve()` 幂等，替换现有模态也先 cancel。关闭流程等待挂起 `saveOps` 的 finally 清理与微任务，恢复循环遇系统关闭时按其结果继续后续草稿或停止，不会留下永挂任务。

### 6.4 源码模式与派生分析时序

- 进入源码：取消待处理分析；`sourceText = normalize(editor.getMarkdown())`；`sourceBaselineRaw = baselineMarkdown`；两边均规范化可直接比较得到脏状态；同步初始统计（TS）与源码标题并聚焦。切出：取消分析、`normalize(sourceText)`、切回并重建编辑器、清空源码状态、`syncFromEditor()`。
- WYSIWYG `handleEditorUpdate` 仅修订号 +1、`revisions.isDirty`、渲染标题/状态栏、安排 120 ms 去抖。到期 `runRichAnalysis` 取捕获文档的可见纯文本与标题位置：Tauri 下 `await desktop.countTextStats(plain)`，失败或非 Tauri 回退 TS `countTextStats`；若代数、模式、编辑器身份或修订号已变化则丢弃；否则应用统计/大纲并刷新活动项。
- 源码 `handleSourceInput` 仅更新 `sourceText`、修订号 +1、`isDirty = sourceBaselineRaw===null || sourceText!==sourceBaselineRaw`、渲染标题/状态栏、安排 140 ms 去抖。到期 `analyzeSourceText(raw)`：Tauri 调 `desktop.analyzeSource(raw)` 映射为 `{stats,headings,normalized}`，失败/非 Tauri 回退 TS `sourcePlainText`（TipTap 解析取可见文本）+ `extractSourceHeadings` + `normalizeMarkdown`。返回后校验代数/模式/修订号/原文，再应用 `isDirty = normalized !== baselineMarkdown` 并刷新。
- 大纲 DOM 仅签名变化时重建；活动标题优先跟随光标所在标题，若滚出可视区则按阅读线或 textarea 滚动/光标行更新，`outlineLockUntil` 抑制点击平滑滚动期间抢焦。切换模式不保留 TipTap 撤销历史。

### 6.5 表格工具条、菜单与快捷键

- 表格工具条仅在 WYSIWYG 选区祖先含 `table` 时显示，经 rAF 合并选区/更新/滚动/resize；`nodeDOM` 找表格/`.tableWrapper` 定位，先隐藏测量再在下方/上方翻转、夹在编辑区与窗口边界；`mousedown` 阻止默认以保留选区；行/列仅一个时禁用删除。
- 菜单数据声明在 `menus.ts`，`menubar.ts` 管打开/悬停切换/方向键/Home/End/Esc/外部点击/失焦/缩放关闭与焦点恢复。对话框用 shadcn Dialog，`ModalHost` 通过 `flushSync` 让 `isOpen/close` 对控制器同步；记录打开前焦点及菜单项被卸载时的最近稳定焦点，关闭时恢复，输入校验仍同步走 `normalizeLinkHref` / `normalizeImageSrc`。
- 全局快捷键在 window 捕获阶段、`event.code` 布局无关；跳过输入法组合（`isComposing`/`keyCode 229`）、模态或菜单打开状态；`Ctrl/Cmd` 均可用；`Ctrl+P` 被阻止打开打印；源码 textarea 保留原生剪贴板/撤销；`Alt+Shift+5` 删除线仅富文本。React 菜单与 Toast 的键盘交互由 Radix/Sonner 提供并接入同一控制器。

### 6.6 查找替换：统一控制器、双模式投影

- `src/editor/search.ts` 是纯搜索与 ProseMirror 插件层：`findLiteralMatches` 把查询转义为 Unicode 正则仅用于扫描字面量，使用原始字符串避免 `toLowerCase` 改变长度；全词按 Unicode 字母/数字/下划线判断相邻码点，不把被拒绝的候选当作已消费。`findLiteralMatches` 返回左至右不重叠 UTF-16 区间；`findSourceMatches` 按源码原样偏移；`findRichMatches` 只遍历 textblock，连接相邻文本节点（可跨 marks），图片/硬换行/块边界切断运行，返回装饰用文档位置。
- `SearchHighlight` 扩展注册 ProseMirror PluginKey 管理匹配集与活动项；装饰只标 `.find-match` / `--active`，不更改文档或 history，不进入序列化。替换当前/全部由控制器直接构造事务：右到左 `replaceRangeWith`（空替换用 `delete`）。非空替换文本继承匹配起点处且跨区间合法的 marks（`$from.marksAcross($to) ?? $from.marks()`，不读取 `storedMarks`），因此粗体、斜体、行内代码、链接在 partial/整段替换后保持；起点在粗体内跨入 plain 时整段继承粗体，起点在 plain 跨入粗体时保持 plain 且未触及后缀不变。`closeHistory` 隔离事务以便撤销：全部替换一次派发、撤销一步，连续 replace-one 各自一步。替换均为纯字面量，不解释 `$&` 等。源码替换不直接改 `.value`，而经 `src/editor/source-edit.ts` 的原生编辑管线 `execCommand('insertText')`，保留此前键入历史并产生可撤销步骤；控制器清理查找框输入的瞬时 undo 条目避免其夹在文档撤销之前。execCommand 不可用/失败时默认安全拒绝并提供显式 `setRangeText` opt-in 回退，查找控制器会 toast 告知该回退不可撤销。查找状态不写入 Markdown。
- `ui/find-bar.ts` 的 `FindReplaceController` 统一管理 DOM、选项、查询、活动索引、计数 aria-live、输入法组合与滚动到活动匹配；`app.ts` 只提供活编辑器/模式/源码 textarea 与换标签通知。富文本走 decorations 与编辑器滚动；源码用透明镜像叠层画所有高亮并用原生 textarea 选区标识当前匹配，替换写入源码路径后重新计数并沿用常规 dirty/分析/恢复流程。
- 查找栏内 window 捕获阶段隔离编辑器格式快捷键；Esc 关闭并归还焦点，切换标签保留打开状态重新针对新文档查找。栏内 Enter/Shift+Enter/F3 与替换 Enter 由控制器处理，不冒泡为编辑器按键。匹配/替换失败或没有结果时不派发事务。

### 6.7 外部修改监测与数据身份

- `FileStamp` 路径按保存补扩展名/绝对化，缺失返回 `exists:false`；存在则读原始字节 FNV-1a64 指纹（与 UTF-16 解码后的 Markdown 基线不同，指纹针对磁盘原始字节）、大小和 mtime。前端 `classifyDiskStamp(expected, current)` 区分 `none/modified/deleted/unknown`；仅 `modified` 或由存在变缺失才处理。保存成功以 Rust 写后返回指纹为权威，mtime 仅元数据。
- `startExternalMonitor` 仅在 Tauri 添加 `focus` 监听和约 3 秒间隔；`checkActiveExternalChange → checkTabExternalChange` 只检查当前活动、有路径、非保存中标签，模态/冲突/恢复/关闭流程时不打扰。异步 `fileStamp` 返回前后均核对标签身份、路径、generation、预期指纹与活动状态；`reloadTabFromDisk` 同样读取前后校验，避免把旧内容配上新指纹。
- 干净磁盘编辑 → 自动重载（读取失败不破坏当前内容）；读取期间用户开始输入 → 不覆盖本地内容，改走脏冲突。干净磁盘删除 → `markTabDeletedOnDisk` 保留文字、`forceDirty` 并进入待保存/恢复；脏冲突 → `handleDirtyExternalConflict` 按 `conflictKey` 去重后询问选择。取消不清除脏状态；重新载入明确放弃本地改动；覆盖/另存为沿用保存管线；保存失竞争后再次询问最新状态。

### 6.8 图片生命周期与文档引用一致性

- `ImageAssetController` 检查所有粘贴、拖入与导入入口：DOM 只接受编辑区目标；Tauri 原生 `onDragDropEvent` 经宿主 `isInteractionBlocked` 守卫（模态或关闭流程时忽略，抛错按阻断处理），在排队前、读字节/导入前、等待 gateway 返回后插入前均重查。收集 `File` 字节（按 MIME 或受支持扩展兜底）或原生真实路径，顺序处理队列；开始与写后核对目标文档 ID、路径、模式与编辑器仍匹配；未保存或非 Tauri 给提示，不创建孤立图片。插入前确认真正是图片且 ≤ 20 MiB，后端按魔数确定扩展与 MIME。富文本调用 `setImage` 插入相对 src；源码经 `insertTextareaTextUndoable` 在选区做原生可撤销插入（相对 Markdown，helper 发正规 input，必要时显式降级提示），因此 dirty、统计、恢复与 Ctrl+Z 正常，不重复派发 input。若写入后编辑器已不可用，提示已保存但未插入。远程 URL 图片对话框保持原路径。
- 后端 `assets.rs` 先在真实文档父目录验证/创建受管目录；`assets`/`.lullquill-trash` 等每一级必须是规范根内非链接的真实目录，返回磁盘实际路径（大小写不敏感卷允同一目录 ASCII 大小写变体），符号链接/重解析点或重定向到别处一律拒绝。所有资源操作用规范化根+资源目录作为进程锁键。写入/导入先校验与解码再落盘；隐藏写临时独占创建、同步、硬链接或 no-replace 发布；已有目标绝不覆盖，临时写从未作为最终文件露出。
- 仅大小写改名不能直接 rename 到同一目录项的另一拼写：先生成 `.lullquill-keep-<pid>-<seq>-<nonce>.preserved` 专用中转并 no-replace 移动，再发布目标拼写；失败尽力无覆盖回滚。陈旧清理仅识别 `fs_ops` 严格三段数字 `.lullquill-<pid>-<seq>-<nonce>.tmp` 且超 10 分钟的普通写临时文件，旧中转/受保护文件不删。崩溃余留 `.preserved` 是唯一完整原稿，由用户按错误路径手动恢复；不会自动清空。
- 前端 `image-assets.ts` 采用共享 token/扫描模型：内联扫描跳过反斜杠转义（不把 `` \` `` 当代码段）、把 code span/HTML 注释作为整体、解析含 code span `]` 的标签；块扫描识别 0–4 空格与 Tab 缩进代码、blockquote/列表容器内围栏及缩进内容；引用定义整行（含容器前缀与 title）不作为图片语法改写。`extractImageTokens`、`replaceImageReferencesInMarkdown`、`renameRichImageReferences` 与 `planImageReferenceRewrite` 共用解析与匹配口径。规范化 `assets/<name>` 比较键保留外部 URL/data/越界路径隔离；Windows/macOS 默认大小写不敏感，但仅当已有资源在磁盘上属于唯一大小写组才匹配变体（`existingAssetPaths` + `ImageReferenceMatchOptions`），Linux/显式敏感平台精确匹配，歧义组只改精确拼写。`classifyImageAssets` 将真实图片 token、引用定义、HTML img 等判为 referenced；对 raw Markdown 中任何保守提及（包括代码示例/注释/标题字面量）也至少标为 referenced，避免误清；rename 只修改真实图片语法，不碰代码示例/title。`unused` 集合只会包含文档完全未提及的资源。
- 重命名管理器在调用 gateway **之前**用 plan 检查 `unresolved`（可能有未建模真实引用，如多行定义/普通下载链接/自动链接/srcset）与源码适配器：不安全则 inline 报错并取消，不改磁盘；仅未引用的改名可直接进行。后端改名成功后，宿主回调接收旧/新规范化路径与匹配选项，富文本单事务改精确节点（校验更新数量）或源码经可撤销 helper 更新；管理器等待回调并独立读取 live Markdown 复核，防止静默 no-op。回调失败/残留时若文档已完整迁移则保留新名并报告回调错误；部分迁移给出明确手动指导不强行回滚；仍是旧文档则调用后端把它改回旧名。回滚成功提示已恢复；回滚失败或跳过则列表对齐磁盘新名并明确告知“图片已改名”及需手动替换的旧/新相对路径。重命名与清理期间用同步 operationRef 阻止关闭按钮、Radix X、遮罩、Esc 与刷新，`aliveRef` 只防卸载后 setState，不再跳过回调；批次完成/反馈后才解锁。清理 UI 仅提交未引用选择，后端 `trash_image_assets` 仍独立校验并尽力回滚，不覆盖新出现同名文件。

## 7. 主题令牌与组件系统

### 7.1 三层契约

- **Layer 1** `--lq-raw-<theme>-*`：原始色板/字体等值，仅主题块内部使用。
- **Layer 2** `--lq-*`：`src/styles/tokens.css` 中每个 `[data-theme]` 块必须定义 113 项语义令牌（v0.1.3 新增活动标签抬升 `--lq-shadow-tab`），覆盖画布/表面、文字层级、反色、边框、强调/链接/选区/焦点、危险/成功/注意/窗口关闭/Toast 图标、表单与按钮、编辑器/代码/表格/滚动条、语法高亮、阴影/遮罩、编辑器与源码字体度量。布局半径与时长在 `:root` 共享。
- **Layer 3** `src/index.css` 的 `@theme inline`：把语义令牌映射为 Tailwind/shadcn 槽位（`--color-background`、`foreground`、`popover`、`primary`、`muted`、`accent`、`border`、`input`、`ring` 等）与 `bg-lq-*` 工具类。`inline` 保留 `var()` 引用，切换主题无需重建 CSS；旧 `--accent` 与 shadcn `--accent` 的语义冲突通过 `--lq-` 前缀消解（shadcn accent 为安静悬停面，品牌动作色映射 primary）。

### 7.2 主题运行时与组件

- `themes.ts`：`THEMES` 三套元数据（`github-light`、`github-dark`、`paper`）、`REQUIRED_THEME_TOKENS`、`normalizeThemeId/readStoredTheme/writeStoredTheme`、`applyTheme/initTheme/setTheme`、`useTheme`（`useSyncExternalStore`）。为防止已保存深色/暖纸时首屏闪现默认浅色，`src/theme-init.ts` 由 `vite.config.ts` 的 `lullquill-theme-init` 插件用 `transformWithOxc` 编译为运行时经典脚本 `theme-init.js`（dev 由中间件按需提供，build 作为未哈希资产输出）；`index.html` 用占位注释接入相对 `./theme-init.js`，在样式与入口模块之前同步加载：它只含三个合法主题的校验与映射，在首次绘制前设置 `data-theme`、`.dark`、`color-scheme` 与 `theme-color`，不内联脚本、不使用 eval，符合 `script-src 'self'`。随后 `main.ts` 的 `initTheme()` 读取同一存储并建立运行时订阅；存储不可用/损坏同样安全回落默认。`tests/theme.test.ts`（v0.1.3 增加三主题 `--lq-shadow-tab` 令牌值断言）校验令牌完整且各主题一致、`var()` 可解析、文字/背景对比度（含深色/暖纸 faint 在 surface/hover/active 及 on-danger）、元数据、存储回退/异常、DOM 应用、订阅。
- React 岛由 `createRoot` 挂载到 `#modal-root`、`#theme-menu-root`、`#folder-menu-root`、`#toaster-root`。`dialog.tsx`/`dropdown-menu.tsx`/`input.tsx`/`label.tsx`/`button.tsx`/`sonner.tsx` 基于 Radix 原语并改写为消费令牌；`sonner.tsx` 用 `useTheme` 而非 next-themes，并定制底部居中定位与短淡入。`toaster.tsx` 维护单个 Sonner 槽与 `idle/active/closing` 状态机：可见期间复用同一 id 原位更新并重置自有定时器（success/info 2400 ms、error 4000 ms）；到期调用 `toast.dismiss` 后等待旧节点真正离开 DOM（MutationObserver，约 200 ms），退场窗口内到达的新通知只保留最新一条，待旧节点移除后重新呈现并获得完整生命周期，避免对已标记移除的 id 更新导致新通知不可见。窄屏（≤700px）保留紧凑的图标主题触发按钮与完整 aria-label，不再隐藏唯一切换入口。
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
| 同目录列举与外部打开 | `list_folder_markdown_files` 只读父目录一层、只返回名称/路径、不解码正文、不创建/写入、跳过符号链接/junction；前端不把条目内容当 HTML 注入。“关于”页 GitHub 入口是固定常量 URL，经同一 `open_external` 白名单校验后仅在 Tauri 桌面交给系统；预览不调用 `window.open`/不导航/不弹窗 |
| Windows 安装钩子 | 仅 `src-tauri/nsis/file-associations.nsh` 以当前用户 `SHCTX` 写自有 ProgID/Applications/Capabilities 与 `OpenWithProgids` 候选；不写扩展名默认值、`UserChoice` 或 `OpenWithList`，不登记 `.txt`；卸载只删自有值/键。`tests/packaging-config.test.ts` 对写入/删除清单做精确断言；实际安装/卸载/右键菜单验收仍未在干净 Windows 实机执行 |
| 其他 | 原生对话框仅便利过滤不是边界；二进制未签名、SHA-256 校验；依赖锁文件、Dependabot、只读 CI；仓库、Issue、日志、截图不暴露 secrets、个人路径或真实文档 |

安全报告渠道与支持范围见 [`SECURITY.md`](../SECURITY.md)。

## 9. 性能设计与实测

### 9.1 成本模型

- **键入 WYSIWYG**：O(变更块大小 + 祖先分支 + 顶层子节点数) 的指纹混合，无 Markdown 序列化、无整篇正则规范化。32 位指纹缓存于 WeakMap，旧节点可被 GC。
- **富文本派生**：每段停顿一次 O(n) 提取可见纯文本/标题 + 桌面端 Rust O(n) 统计；异步过期丢弃，不阻塞键入。
- **源码键入**：同步路径仅字符串赋值/复制与修订号/脏标记；桌面端每段停顿 Rust O(n) 拉取可见正文 + 行扫描 + 规范化一次；浏览器回退 TipTap 解析一次（比逐键重解析显著轻）。
- **保存**：写入时有序列化与编码一次 O(n)；Rust 阻塞线程池写临时文件、fsync、rename，窗口可继续响应。
- **UI 壳层**：表格工具条 rAF 合并；大纲 DOM 按签名重建；主题切换纯 CSS 变量；菜单/大纲滚动仅在必要时测量。
- **前端包体与按需拆包**：入口为原生 TS 控制器、TipTap/ProseMirror 与静态查找栏（查找需即时响应快捷键），**不含 React/ReactDOM/Radix/Sonner/lucide**；框架无关的 `theme-store.ts` 提供首屏主题运行时，React `use-theme.ts` 仅被懒岛引用；`modal.tsx` 是无 React 门面，`modal-runtime.ts` 等 `preloadModalRuntime` 到达后挂载，`dialogs`、`image-manager` 首次打开才动态加载，加载失败可重试，过期文档快照不应用；`theme-menu` 在首屏后微任务异步水合（随之拉取共享 React chunk）；`folder-menu`（v0.1.3 同目录快速选择）同样在首屏后微任务异步水合并保持独立 chunk；`toaster-runtime` 经 `requestIdleCallback`/`setTimeout` 空闲加载，通知先到则立即请求并保留完整时长。v0.1.3 的 Vite 8 构建为 2,663 模块：入口 JS 889.69 kB raw / 274.61 kB gzip，入口静态闭包仍无 React；`folder-menu` 懒加载 chunk 为 7.94 kB raw / 3.22 kB gzip，`image-manager`、`dialogs`、`theme-menu`、`toaster-runtime` 等既有浮层继续按需加载。TipTap/ProseMirror、lowlight `common` 语言仍留在首屏；`tests/bundle-budget.test.ts` 防止 React 与 `folder-menu.tsx` 回归入口静态闭包。v0.1.3 只报告确定性包体实测，不新增启动耗时或弱机性能结论。

### 9.2 本地微基准

Windows Edge headless、Vite 开发服务、约 3.9 万字符 Markdown / 640 个顶层块 / 16,735 初始词：

| 指标 | 全量同步路径 | 当前架构 | 改善 |
| --- | --- | --- | --- |
| WYSIWYG 连续插入 30 次（同步处理） | 7.04 ms/次，`getMarkdown` 30 次 | 0.76 ms/次，`getMarkdown` 0 次 | 约 9.3× |
| 源码 textarea 连续派发 15 次 input | 26.68 ms/次 | 0.72 ms/次（去抖后统一分析） | 约 37× |
| 稳定后统计 | 16,768 词 / 24,166 字符；大纲 200 | 16,768 词 / 24,166 字符；大纲 200 | 结果一致 |

基准只统计同步事件处理耗时，不含绘制、浏览器合成与桌面 IPC；绝对值随机器与文档形状变化，可用 `scripts/e2e-check.ts` 与 cargo 测试复验正确性。浏览器 E2E 走 TS 回退，原生 Rust 路径由 `cargo test` 覆盖。

## 10. 扩展指南

| 想改什么 | 主要位置 | 还必须检查 |
| --- | --- | --- |
| 新增 Markdown 节点/标记或扩展 | `src/editor/extensions.ts`；必要时 `src/styles/editor.css` 令牌排版 | `@tiptap/markdown` 解析/序列化；未知标记需自定义规则并保持 URL 安全编码；`tests/roundtrip.test.ts` 加往返；更新 TS 规范化与 Rust `engine.rs` 双实现及差分测试；更新使用文档/CHANGELOG（若影响格式） |
| 新增输入规则 | `extensions.ts` 的 `InputRule`/`Extension` 或 `markdown.ts` 纯函数 | 输入法组合、嵌套优先级、撤销单事务、选区落点；`scripts/e2e-check.ts` 真实键入；Vitest 纯规则 |
| 新增/调整 Rust 命令 | `engine.rs` 或新纯模块 + `commands.rs` 薄包装 + `main.rs` 注册 + `bridge.ts` 类型 | 输入校验、中文错误、`spawn_blocking`、无跨 await 锁；契约序列化测试；安全边界与 capability；更新本节与 `docs/TESTING.md` |
| 新增主题 | `src/styles/tokens.css` + `src/lib/themes.ts` | 全部 113 语义令牌（含 `--lq-shadow-tab`）、`color-scheme`、对比度、`tests/theme.test.ts`、三主题截图与 640px 窄屏 |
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

涉及真实交互时启动 `npm run dev` 后运行 `node scripts/e2e-check.ts`；涉及文档站点时运行 `npm run build --prefix docs`。发布构建与验收步骤见 [`RELEASE.md`](RELEASE.md)，测试分层与排查见 [`TESTING.md`](TESTING.md)。
