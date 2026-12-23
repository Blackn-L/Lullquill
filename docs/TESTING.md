# 测试指南

本文说明 Lullquill v0.1.0 的测试分层、如何运行各层检查、当前覆盖范围、真实发布包验收清单，以及常见失败如何排查。测试命令均以 Windows PowerShell、仓库根目录为前提。

## 1. 测试金字塔

| 层次 | 工具 / 位置 | 验证内容 | 运行环境 | 是否在 CI 阻塞合并 |
| --- | --- | --- | --- | --- |
| 静态检查与生产构建 | `tsc --noEmit`、Vite 7（`npm run build`） | TypeScript 严格类型、未使用变量/参数、前端可打包性、生产 bundle 生成 | Node 20+ | 是 |
| 前端单元测试 | Vitest 4 + happy-dom（`tests/*.test.ts`） | Markdown 规范化、粘贴分类、源码标题、TipTap 往返、字数、URL 规则 | Node 20+，无需浏览器 | 是 |
| Rust 单元测试 | `cargo test`（`src-tauri/src/*.rs` 内联模块） | 文件编解码、换行归一、路径与扩展名、错误映射、读写落盘、外部链接白名单、启动参数、关闭状态 | Rust stable，Windows | 是 |
| 浏览器端到端 E2E | `scripts/e2e-check.mjs` + `playwright-core` | 真实 Chromium/Edge 渲染下的编辑、输入规则、粘贴、菜单、模态框、大纲、源码模式、未保存流程、响应式布局 | 本机 Microsoft Edge headless + 运行中的 Vite 开发服务器 | 否（本地按需运行） |
| 真实桌面 / 发布验收 | release 可执行文件、NSIS 安装包、便携 zip | 原生文件对话框、asset protocol 本地图片、关闭拦截、写盘、安装/启动/卸载、DLL 依赖 | Windows 桌面会话 | 否（发布前人工/脚本验收） |
| 视觉检查 | `scripts/visual-check.mjs`、人工截图 | 多尺寸布局、溢出、品牌截图更新 | 本机 Edge headless | 否 |

**为什么需要多层**：happy-dom 没有真实排版与原生 IPC；浏览器预览没有 Tauri 命令、原生对话框、窗口关闭事件和 asset protocol；Rust 单测不会启动 WebView。只有把浏览器 E2E 与真实 release 验收结合，才能覆盖从输入规则到写盘和安装的完整链路。

## 2. 环境准备

- Windows 10/11 x64。
- Node.js 20+ 与 npm（CI 使用 Node 22）。首次安装：`npm install`；干净环境或 CI：`npm ci`。
- Rust stable（`cargo` 在 `PATH`）。开发机为 `rustc 1.100.1`、`x86_64-pc-windows-gnu`；CI 为 `windows-latest` 默认 MSVC 工具链。
- Microsoft Edge WebView2 Runtime。
- 运行 E2E 还需本机 Microsoft Edge；`playwright-core` 不会下载独立浏览器。
- 首次或干净检出后先运行 `npm run build` 生成 `dist/`。Tauri 的 `generate_context!` 在编译期需要 `frontendDist`，否则 `cargo test` 或 `cargo run` 可能因缺少 `dist/` 失败。

## 3. 命令速查

```powershell
# 安装依赖（package-lock.json 已同步时推荐 npm ci）
npm install

# 类型检查 + 生产构建，生成 dist/
npm run build

# 前端单测（单次）
npm test

# 前端单测（监听模式）
npm run test:watch

# Rust 单测（先确保 dist/ 已存在）
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --locked

# 仅检查 Rust 格式（不改文件；CI 阻塞门禁）
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check

# Rust 静态检查（-D warnings，CI 阻塞门禁）
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings

# 运行桌面调试版（Tauri 配置没有 devUrl，使用内嵌 dist/）
npm run build
cargo run --manifest-path src-tauri/Cargo.toml

# 构建 release + NSIS 安装包（内部先执行 npm run build）
npm run tauri build -- --bundles nsis
```

- 测试不写仓库源码，但 Rust 测试会使用系统临时目录并在结束时清理；请保持测试可重复运行，不依赖固定盘符或网络。
- 当前不要求为单元测试启动桌面窗口或占用端口；只有 `npm run dev`、E2E 与手工桌面验收需要。

## 4. 前端单元测试（Vitest）

配置在 `vite.config.ts`：`environment: 'happy-dom'`、`include: ['tests/**/*.test.ts']`、`globals: false`。v0.1.0 基线为 **4 个文件、44 passed**。

### `tests/markdown.test.ts`

- `normalizeMarkdown`：CRLF/CR 归一、非空文档单个结尾 LF、空/纯空白为 `''`、围栏外连续空行折叠与首尾清理、幂等性。
- 围栏保护：保留代码块内空行、缩进、尾随空格、长空行序列；波浪线围栏、更长反引号围栏、反引号 info string 含反引号不视为围栏。
- 表格周围空行清理与表格行保留；TipTap `&nbsp;` 占位段落视作空行（围栏内不处理）；块之间只保留一个空行。
- `looksLikeMarkdown`：强块/行内信号识别，普通中文、`snake_case`、`camelCase`、算术、邮箱、版本号不被误判；`isInlineOnlyMarkdown` 区分单行行内与块语法/多行。
- `extractSourceHeadings`：提取 ATX 标题的 level、文本、行号、偏移，忽略围栏内 `#` 与普通文本。

### `tests/roundtrip.test.ts`

在 happy-dom 中创建真实 TipTap `Editor`（使用 `createEditorExtensions()` 与 `contentType: 'markdown'`），经 `normalizeMarkdown(editor.getMarkdown())` 做往返：

- 欢迎文档规范化后稳定，重复往返不变。
- 行内标记、嵌套列表、任务列表、引用。
- 代码围栏保留语言、空行与尾随空格。
- GFM 对齐表格、水平分隔线与周围段落。
- 普通链接/图片 URL；带平衡括号、空格、不平衡括号的链接/图片目标格式化后可再次解析；空/纯空白文档；块间连续空行规范化。

注意：这些是序列化层测试，不验证像素排版、真实键盘输入、焦点或原生能力。

### `tests/text.test.ts`

- CJK 字符逐字计词，拉丁字母/数字连续串计一词；忽略空白与标点；混合脚本、数字与补充平面字符；`formatStats` 输出“字数 N · 字符 N”。

### `tests/url.test.ts`

- `normalizeLinkHref`：裸域名补 `https://`、保留 `http(s)/mailto` 与相对目标、空白编码、拒绝空/不完整/危险协议。
- `normalizeImageSrc`：接受远程、`data:image/` 与相对路径；裁剪首尾空白；拒绝空值、非图片 data URI 与危险协议。
- `formatMarkdownDestination`：保留普通 URL 与平衡括号；编码空白与不平衡括号；转义尖括号。
- 安全辅助：`isExternalOpenableUrl` 只允许 `http(s)`/`mailto:`；`isSafeEditorHref` 允许安全编辑器链接与相对目标；`isRelativeImageSrc` 判断。
- 保存默认文件名：无扩展名/`.md`/其他 Markdown 或文本扩展名归一为 `.md`；路径提取显示名与目录。

运行单个文件或按名称过滤：

```powershell
npx vitest run tests/markdown.test.ts
npx vitest run -t "task"
```

## 5. Rust 单元测试（cargo test）

测试与被测模块放在一起，v0.1.0 基线为 **68 passed**。测试主要使用标准库临时目录与唯一名称，Drop 时清理。

| 模块 | 覆盖点 |
| --- | --- |
| `fs_ops.rs` | UTF-8、UTF-8 BOM、UTF-16 LE/BE BOM（含代理对）解码；空文件/BOM-only；拒绝非法 UTF-8、非法 UTF-16、UTF-32、含 NUL 的二进制与无 BOM UTF-16；CRLF/CR/混合换行归一且保留 LF 与其他空白；词法路径折叠 `.`/`..`、绝对化、文件名提取；扩展名补全（无扩展名、目录名带点、已有扩展名保留、结尾点、点文件、无文件名拒绝）；真实读取（路径/名称/内容、BOM/UTF-16、空文件、缺失、目录、非法编码、空路径、相对路径）；真实写入（UTF-8 无 BOM、补 `.md` 返回最终路径、保留显式扩展名、覆盖截断、空内容、LF 往返、缺失目录报错且不创建、目录目标拒绝、空路径拒绝、相对路径绝对化）；`MarkdownFile` 序列化字段名 |
| `url_policy.rs` | 允许 `http`/`https`（含端口、路径、查询、锚点、Unicode 域名、大小写混合、IPv4 环回）；允许 `mailto:`（查询、Unicode、大小写）；裁剪首尾空白；拒绝空、危险/不支持协议（`javascript:`、`vbscript:`、`file:`、`data:`、`ftp:`、`ms-msdt:`、`search-ms:`、`shell:`、`cmd:`、`tel:`、`about:`、`blob:`、`powershell:` 等）；拒绝本地路径与无协议文本；拒绝畸形 HTTP URL、空 mailto 目标、控制字符、`mailto:` 仿冒 |
| `startup.rs` | 无参数/仅选项返回 None；跳过 `--flag`、`--other=1`、`--`、`-x` 取第一个文件；多文件取第一个；文件后的选项不影响；空/空白参数忽略；`--path=a.md` 不当作文件；Unicode 与空格路径保留；相对路径原样返回 |
| `close_state.rs` | 初始/默认状态拦截关闭；调用 `request_force_close` 后放行；重复调用幂等 |

运行指定测试：

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --locked -- --list
cargo test --manifest-path src-tauri/Cargo.toml --locked read_
cargo test --manifest-path src-tauri/Cargo.toml --locked -- --nocapture
```

说明：仓库 Rust 代码已全量 rustfmt，`cargo fmt -- --check` 与 `cargo clippy ... -D warnings` 在本地和 CI 中均为阻塞检查。提交前先运行 `cargo fmt --manifest-path src-tauri/Cargo.toml`，不要把无关的全仓重排混入功能 PR。

## 6. 浏览器端到端测试（Edge headless）

### 启动方式

```powershell
# 终端 1：Vite 开发服务器，固定 http://127.0.0.1:1420/（strictPort）
npm run dev

# 终端 2：在仓库根目录
node scripts/e2e-check.mjs
```

脚本位于 `scripts/e2e-check.mjs`，使用 `playwright-core` 启动**本机** Microsoft Edge 的 headless 模式，视口 1180×800、`zh-CN` 区域设置，通过真实 `page.keyboard` / 点击/剪贴板事件驱动页面，不使用进程内 mock 或测试替身替代编辑器。

### 环境变量与场景过滤

脚本顶部读取：

| 变量 / 参数 | 默认 | 说明 |
| --- | --- | --- |
| `EDGE_PATH` | `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` | 本机 Edge 可执行文件路径；Edge 安装在其他位置时设置 |
| `LULLQUILL_URL` | `http://127.0.0.1:1420/` | 被测试页面地址；必须是可访问的 Vite 开发服务器 |
| 第一个命令行参数 `argv[2]` | 空（运行全部） | 按 `section` 名称做大小写不敏感的**子串**过滤，只运行匹配的场景组 |

```powershell
# 只运行任务标记相关场景
node scripts/e2e-check.mjs task-marker-in-existing-task

# 自定义 Edge 位置与测试地址
$env:EDGE_PATH = 'D:\Apps\Edge\Application\msedge.exe'
$env:LULLQUILL_URL = 'http://127.0.0.1:1420/'
node scripts/e2e-check.mjs outline
```

注意：环境变量只在当前 PowerShell 会话有效；E2E 依赖开发构建暴露的只读调试 API 读取编辑器状态与 Markdown，生产构建不暴露该 API，因此不能用 release 静态页面直接跑此脚本。过滤后断言总数会减少，不能用过滤运行的通过数替代全量基线。

### 场景组与覆盖点

脚本当前包含以下顶层 `section()` 场景（以文件为准）：

| 场景组 | 主要覆盖 |
| --- | --- |
| `initial-layout` | 欢迎文档初始状态：WYSIWYG、干净基线、标题/状态栏、H1/H2、Rust 代码高亮 span、表格、任务项、外部链接、1180 宽度无横向溢出、滚动后标题栏分隔 |
| `outline` | 打开/关闭大纲、宽度与剩余区域居中、活动标题随点击/光标更新、滚动同步、偏好持久化、源码模式大纲与点击定位 |
| `source-mode` | 进入/退出源码模式、内容双向同步、字数一致、只读/禁用富文本菜单、Tab 缩进、空白源码归一为空文档、dirty 行为 |
| `menus-and-dialogs` | 菜单点击/悬停/方向键/Home/End/Esc/点击外部关闭、快捷键速查、关于、模态框焦点陷阱与恢复、链接/图片对话框校验 |
| `dirty-and-confirm` | 编辑/撤销回基线的精确 dirty、保存状态与圆点、新建/打开/退出/关闭请求的保存/不保存/取消分支、写盘期间变更、保存失败等（浏览器预览下以可测路径模拟） |
| `input-rules` | 标题、引用、粗体/斜体/删除线/行内代码、链接、图片、有序/无序/任务列表、代码块、分隔线等实时输入规则与快捷键格式 |
| `paste-markdown` | 粘贴 Markdown 块、单行行内 Markdown 保持行内、富文本 HTML 保留结构、普通文本不误转、表格/任务/代码块等 |
| `task-marker-in-existing-task` | 已有任务项内输入 `[ ] ` / `[x] ` 只切换当前项；`- [ ] `、`1. [x] `、嵌套普通列表、任务项内嵌套任务等组合 |
| `task-checkbox` | 点击复选框切换完成状态、嵌套任务与键盘/无障碍属性 |
| `links-and-images` | 链接添加/编辑/移除、裸域名补全、空格编码、相对/不安全协议校验；图片远程/data/相对地址、对话框错误提示、保留原始路径等 |
| `formatting-and-table-toolbar` | 行内格式与清除格式、表格插入、对齐、工具条显隐与定位、加行/加列/删行/删列/删除表格、禁用状态、Tab 单元格移动 |
| `nested-list-styles` | 有序/无序嵌套列表、缩进/取消缩进、混合列表与序列化稳定性 |
| `shortcuts-commands-and-source-outline` | 段落/格式/文件/视图快捷键与菜单命令状态、源码模式禁用范围、源码大纲同步 |
| `shortcuts-misc` | 其他快捷键与边界按键、撤销/重做、选择/剪贴板相关行为 |
| `responsive-screens` | 窄窗口（如 760×640 等）布局、标题栏/菜单/状态栏/书写列无横向溢出、菜单与模态框可用性 |

> 基线记录：v0.1.0 发布验证记录为 **15 个场景组、283 passed / 0 failed**。场景会随回归补充或重组，最终以当前脚本实际输出及 `scripts/screenshots/e2e-report.json` 为准；如需精确数字，请运行全量 E2E 并查看控制台末尾汇总。

### 输出与判定

- 每个检查打印 `ok` 或 `FAIL`；场景抛异常时打印 `THREW` 并保存失败截图 `failure-<section>.png`。
- 截图与报告写入 `scripts/screenshots/`（被 `.gitignore` 忽略，不提交）。
- 控制台 `error` / `warning` 与 `pageerror` 会被收集（favicon 相关噪声除外），最终 `CONSOLE_ERRORS` 非空同样使进程以非零退出。
- `e2e-report.json` 包含 `{ passed, failures, consoleErrors }`。退出码非零表示有失败、控制台错误或页面异常。

### 视觉检查脚本

```powershell
# 终端 1
npm run dev

# 终端 2：默认 initial 模式，输出欢迎页 1180x800 与 760x640 截图及布局测量
node scripts/visual-check.mjs
```

`scripts/visual-check.mjs` 同样读取 `EDGE_PATH` 与 `LULLQUILL_URL`，输出到 `scripts/screenshots/`。它只做辅助视觉/布局冒烟，不替代正式文档截图；正式 `docs/screenshots/` 的品牌截图由维护者在最终 release 上截取并审查后提交。

## 7. 真实 release 与安装包验收清单

浏览器 E2E 不能验证原生能力。每次发布前，维护者必须对**最终 release 产物**执行以下验证并记录结果；具体构建与暂存步骤见 [`RELEASE.md`](RELEASE.md)。

### 7.1 最终 release 可执行文件

- [ ] 使用最终 release 构建启动程序，欢迎页正常渲染；GitHub 浅色主题、标题栏、中文菜单、状态栏、图标与品牌名均为 Lullquill，无旧名称残留。
- [ ] **任务输入规则回归**：真实键盘输入 `- [ ] `、`1. [x] `、`- [x] 父任务` + 嵌套普通列表/子任务，以及已有任务项内 `[ ] ` / `[x] ` 切换；确认不残留字面标记、只改当前项。
- [ ] **嵌套列表**：`Tab` / `Shift+Tab` 缩进/取消，有序/无序/任务混排后源码输出结构正确。
- [ ] **菜单 Esc**：打开各级菜单，方向键移动与 `Esc` 关闭，焦点回到触发按钮；无残留面板或焦点丢失。
- [ ] **启动参数打开文件**：通过 `Lullquill.exe <文件路径>` 打开 UTF-8 文档（含中文/空格路径），标题、内容、未保存状态正确；带选项参数时取第一个文件。
- [ ] **本地相对图片**：打开位于某目录的 Markdown，其相对路径图片经 asset protocol 正常显示；`Ctrl+/` 查看或保存后 Markdown 仍为原始相对路径，没有 `asset://` 或绝对路径写回。
- [ ] **`Ctrl+S` 写盘**：编辑已有文件后保存，状态栏/标题未保存标记清除，用外部编辑器或重新打开确认磁盘内容为规范化 Markdown。
- [ ] **关闭拦截**：有未保存修改时尝试 `Alt+F4`、任务栏关闭、标题栏关闭或 `Ctrl+Q`，弹出确认；取消后文档保留且可再次关闭；不保存则退出且文件未改；保存成功后退出；干净文档直接退出；无重复弹窗或死循环。
- [ ] **原生“另存为”**：首次保存/`Ctrl+Shift+S` 打开 Windows 原生对话框；无扩展名输入自动补 `.md`，标题更新、dirty 清除、toast 提示；取消对话框不改变路径与基线。
- [ ] **原生“打开”**：打开对话框过滤 Markdown 文本，选择中文文件名示例可正确显示；打开不存在/非法编码文件时保留当前文档并给出中文错误。
- [ ] 其他编码与错误：UTF-8 BOM、UTF-16 LE/BE BOM、CRLF 文件正常打开并归一；GBK/二进制/UTF-32 明确报错；无权限/被占用/目标目录不存在等给出可理解提示。
- [ ] 源码模式与大纲在 release 中切换、统计一致；相对图片在未保存新文档中的已知限制符合文档说明。

### 7.2 NSIS 安装包

- [ ] 产物名称为 `Lullquill_0.1.0_x64-setup.exe`（按最终版本替换），SHA-256 与 `release/SHA256SUMS.txt` 一致。
- [ ] 静默或交互式安装到临时目录/当前用户配置；不要求管理员权限；安装过程无错误。
- [ ] 安装目录包含 `Lullquill.exe`、`WebView2Loader.dll` 与卸载程序（如 `uninstall.exe`），无缺失运行库。
- [ ] 开始菜单与桌面快捷方式指向正确程序；卸载注册表项存在且 publisher/display name 为 Lullquill。
- [ ] 从安装后的快捷方式或可执行文件启动，界面正常渲染，版本/关于对话框显示正确。
- [ ] 运行卸载程序（或对应静默卸载）；安装目录、快捷方式与卸载注册表项被清理，不残留旧名称。
- [ ] 记录安装/卸载副作用：测试在临时目录或可控环境进行，不污染正式用户配置；测试后清理临时目录。

### 7.3 便携版 zip

- [ ] 产物名称为 `Lullquill_0.1.0_windows-x64-portable.zip`，SHA-256 与 `release/SHA256SUMS.txt` 一致。
- [ ] 压缩包包含 `Lullquill.exe`、`WebView2Loader.dll`、`使用说明.txt`、`示例文档.md`；使用说明与示例文档已改为 Lullquill 品牌且无旧名称。
- [ ] 解压到**全新空目录**后直接运行 `Lullquill.exe` 成功；确认没有依赖构建机上的 MinGW/开发环境 DLL（可用依赖查看工具检查仅依赖 Windows 系统 DLL 与同目录 `WebView2Loader.dll`）。
- [ ] 单独移走 `WebView2Loader.dll` 的对照测试应表现为无法启动（用于确认依赖关系与说明准确）；放回后恢复。不要将此失败包分发。
- [ ] 无 WebView2 Runtime 的机器上给出可理解的缺失提示或安装引导，文档引导安装 Evergreen Runtime。

### 7.4 校验和、归档与清理

- [ ] `release/SHA256SUMS.txt` 覆盖安装包与便携 zip，重新计算摘要逐一一致。
- [ ] 最终 `release/` 不包含旧品牌产物、临时日志、调试符号或未列入清单的文件；`release/` 不进入 Git。
- [ ] 测试产生的临时安装目录、临时文档、`scripts/screenshots/`、日志与下载缓存按需清理；不删除仓库已有且被忽略的本地 QA 输出，除非确认不再需要。
- [ ] 在 CHANGELOG/Release notes 中记录实际通过的测试数、已知限制、校验和获取方式；不要写未实际验证的结论。

## 8. 手工验收清单（功能与体验）

以下清单用于发布前复核或较大改动的回归；带“浏览器”说明的项可先用 E2E 覆盖，但发布前仍建议在真实桌面程序抽查。

### 编辑与格式

- [ ] 输入 `# `…`###### ` 生成对应级别标题；`Ctrl+0`…`Ctrl+6` 切换标题/正文。
- [ ] 粗体、斜体、删除线、行内代码、链接、图片的输入规则与快捷键；`Alt+Shift+5` 删除线与 `Ctrl+E` 行内代码生效。
- [ ] 引用、有序/无序/嵌套/任务列表、水平分隔线、围栏代码块（含语言）输入规则正确；代码块有 lowlight 高亮，`Tab` 缩进，`Ctrl+Enter` 在代码块后新建段落。
- [ ] 撤销/重做、剪切/复制/粘贴/全选在富文本与源码模式行为符合预期；列表/任务缩进取消正确。
- [ ] 粘贴 Markdown 块转换为富文本；单行行内 Markdown 在段落内保持行内；网页富文本保留结构；普通文本保持原样。
- [ ] 表格插入为 3×3 含表头；对齐（左/中/右）保留；工具条加行/加列/删行/删列/删除表格正确；仅一行/一列时对应删除按钮禁用；表格靠近底部时工具条翻到上方且不溢出；`Tab`/`Shift+Tab` 单元格移动。
- [ ] 字数统计与字符统计在中英混排、数字、标点、emoji 下符合规则；富文本与源码模式显示一致。

### 界面与可访问性

- [ ] 无边框标题栏可拖动、双击最大化/还原；最小化、最大化/还原、关闭按钮图标与 `aria-label` 随状态更新；菜单/按钮 hover 与 focus-visible 清晰。
- [ ] 六个中文菜单内容与快捷键提示正确；鼠标悬停切换、方向键/Home/End、Enter、Esc、点击外部/失焦/窗口缩放关闭均正常。
- [ ] 大纲按层级缩进，当前章节高亮并跟随光标/滚动；点击平滑滚动并定位；开合状态跨重启记忆；源码模式大纲同步；`prefers-reduced-motion` 下不强制平滑动画。
- [ ] 链接对话框：有选区添加链接、光标在链接内编辑/移除、空选区插入；裸域名补 `https://`、空格编码、空/非法协议错误提示与焦点；保存后 Markdown 地址安全。
- [ ] 图片对话框：远程、data URI、相对路径插入；空/非法协议错误提示；相对路径显示与写回规则符合文档。
- [ ] 快捷键速查、关于对话框版本号 `v0.1.0` 与品牌正确；模态框焦点陷阱、Esc/遮罩/关闭按钮行为一致，关闭后焦点返回；toast 不阻挡操作。
- [ ] 1180×800、760×640 及更窄可用宽度下无横向溢出、标题栏按钮与菜单不被遮挡、长文件名合理截断、对话框不超出窗口。

### 文件与关闭流程

- [ ] 启动欢迎文档为干净草稿；`Ctrl+N` 得到空白干净文档；编辑后撤销回原样恢复“已保存”。
- [ ] 新建、打开、退出、系统关闭在有未保存修改时均询问保存/不保存/取消；取消保留文档与焦点；不保存继续原操作；保存成功后继续，保存失败/另存为取消则中止。
- [ ] 写盘进行中继续编辑，完成后仍保持未保存状态；快速连续触发保存不产生重复写盘/状态错乱。
- [ ] UTF-8、UTF-8 BOM、UTF-16 LE/BE BOM 读取正确；CRLF/单独 CR 归一为 LF；保存后无 BOM、LF；非法编码/二进制/UTF-32 报错且不打开损坏内容。
- [ ] 无扩展名保存补 `.md`；已有其他扩展名保留；标题与 `path` 更新；目标目录不存在不自动创建；文件被占用/只读/磁盘错误给出中文提示且不误清 dirty。
- [ ] 启动参数：无文件打开欢迎页；有效文件直接打开；带 `--flag` 跳过选项；中文/空格路径可用；不存在/不可读文件 toast 并保留欢迎页。
- [ ] `Ctrl+单击` 打开 `http(s)`/`mailto:` 外部目标；普通单击只移动光标不导航；危险协议被前端或 Rust 拒绝并提示。
- [ ] 本地相对路径图片仅从已打开文档目录解析；未保存新文档的已知限制与 README 一致。

### 安全与发布前抽查

- [ ] Markdown 中的原始 HTML、脚本、事件属性、危险链接不会被执行；检查 CSP 未放宽、capabilities 未新增不必要权限。
- [ ] 便携版保持 `WebView2Loader.dll` 同目录；未签名 SmartScreen 行为与文档一致。
- [ ] 在全新临时目录/干净配置下验证安装、启动、卸载与便携运行，记录最终结果并更新发布说明。

## 9. 常见失败排查

| 现象 | 可能原因 | 处理 |
| --- | --- | --- |
| `cargo test` / `cargo run` 编译失败，提示读取 `dist` 或 `generate_context` 相关错误 | 干净检出尚未构建前端，`frontendDist` 不存在 | 先 `npm run build` 再运行 Cargo 命令；修改前端后也需重新构建，因为 debug 使用内嵌 dist（没有 `devUrl`） |
| `cargo test --locked` 报 lock file 需要更新 | `Cargo.toml` / 包名 / 依赖与 `Cargo.lock` 不一致 | 确认变更是否有意；同步更新 `src-tauri/Cargo.lock` 并一并提交，不要用 `--locked` 之外的方式掩盖漂移 |
| `npm ci` 报 `package.json` 与 lock 不一致 | 依赖声明改了但 `package-lock.json` 未同步 | 在干净分支运行 `npm install` 生成并审查 lock 变更后提交 |
| E2E 连接失败或一直等待页面 | `npm run dev` 未启动、已退出或端口不是 1420 | 确认终端 1 显示 `http://127.0.0.1:1420/`；检查 `LULLQUILL_URL` 是否指向错误地址；重新运行 `npm run dev` |
| `npm run dev` 报端口被占用 | Vite 配置 `strictPort: true`，1420 已被其他进程占用 | 结束占用端口的旧开发服务器或使用其他方式启动 Vite 后用 `LULLQUILL_URL` 指向它；不要盲目换端口导致 E2E 仍访问旧地址 |
| E2E 报找不到浏览器可执行文件 | Edge 不在默认路径 | 设置 `EDGE_PATH` 为本机 `msedge.exe` 的完整路径；确认已安装 Microsoft Edge |
| E2E 某些场景偶发失败 | 前一次运行残留 UI/动画/焦点状态，或开发服务器热更新中 | 查看 `scripts/screenshots/e2e-report.json` 与对应截图/`failure-*.png`；确认没有正在进行的 HMR；重跑全量或单场景判断是否稳定复现；不要通过放宽断言掩盖回归 |
| E2E 报控制台警告/错误或 `pageerror` | 前端运行时异常、资源加载失败或 CSP 拒绝 | 在浏览器/Edge DevTools 复现并查看首个错误；`e2e-report.json` 的 `consoleErrors` 记录了内容；favicon 噪声已过滤 |
| 前端预览点击保存/打开/窗口按钮只弹 toast | 浏览器没有 Tauri IPC，预览模式有意降级 | 这是预期行为；原生能力用 `cargo run`（先构建）或 release 实测，不要当浏览器 E2E 的失败 |
| 相对路径图片在浏览器或未保存新文档中不显示 | 浏览器无 asset protocol；新文档 `baseDir` 为空 | 在真实桌面程序打开已保存文档；新文档先保存并重新打开或切换一次源码模式；检查路径大小写与文件是否存在 |
| 桌面程序运行的是旧前端 | Tauri 没有 `devUrl`，内嵌的是上次构建的 `dist/` | `npm run build` 后重新 `cargo run` 或重新打包 |
| 便携版双击无反应或提示缺少 WebView2 | `WebView2Loader.dll` 不在 exe 同目录，或系统缺少 WebView2 Runtime | 完整解压，保持 DLL 与 exe 同目录；安装 Microsoft Edge WebView2 Evergreen Runtime |
| GNU release 链接输出 `.rsrc merge failure: multiple non-default manifests` | MinGW 链接器合并多份资源清单的已知提示 | 通常不影响运行；仍须实际启动与验收，若生成文件缺失或启动失败再按真实错误排查 |
| `cargo fmt -- --check` 失败 | 代码未按 rustfmt 格式化（CI 阻塞门禁） | 运行 `cargo fmt --manifest-path src-tauri/Cargo.toml`，确认只改动了预期文件后重跑检查 |
| Vitest 中布局/对话框像素断言不可靠 | happy-dom 不实现真实布局与原生行为 | 纯逻辑用 Vitest；真实键盘/焦点/布局用 Edge E2E；原生能力用 release 手工验收 |
| 测试修改了文件或卸载影响本机 | 测试不应操作真实用户文档；安装/卸载测试应使用临时目录并核对目标 | 立即检查测试脚本的临时目录隔离与清理逻辑；发布验收前备份个人配置，不在真实工作文档上做破坏性测试 |
| 杀毒软件/Defender 锁定刚构建的 exe 或测试目录 | 实时扫描短暂占用新生成二进制 | 等待扫描结束，确认程序已关闭后重试；不要为绕过安全软件而排除整个目录，除非你清楚风险 |

若失败原因不在上表，请保留完整命令输出、首个错误、环境（Node/Rust/Windows/WebView2/Edge 版本）与最小复现，按 [`SUPPORT.md`](../SUPPORT.md) 提交；疑似漏洞按 [`SECURITY.md`](../SECURITY.md) 私下报告。
