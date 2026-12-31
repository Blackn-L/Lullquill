# 安全策略

Lullquill 是一个本地优先的跨平台桌面 Markdown 编辑器，支持 Windows、macOS 与 Linux。我们认真对待安全问题，但这是一个由社区维护的开源项目：响应与修复按尽力而为（best-effort）原则进行，**不承诺 SLA、固定响应时限或特定披露时间表**。

## 支持的版本

| 版本 | 是否接收安全修复 |
| --- | --- |
| 0.1.x（当前为 0.1.10） | 是 |
| 旧版本、实验分支或第三方修改版 | 否 |

当前仅维护 `main` 分支上的 0.1.x 系列。请先在最新版本或最新 `main` 上确认问题仍然存在。

## 如何私下报告漏洞

**不要通过公开 Issue、PR、Discussion、评论或社交媒体披露漏洞细节、利用代码或受影响的私人文件。**

优先使用 GitHub 的私密漏洞报告：

1. 打开仓库的 [Security 页面](https://github.com/Blackn-L/Lullquill/security)。
2. 选择 **Report a vulnerability**（GitHub Security Advisories 的私密报告入口）。该功能未启用或按钮不可用时，请通过维护者的 GitHub 主页 [@Blackn-L](https://github.com/Blackn-L) 所列的联系方式私下联系，并先只发送“希望私下报告安全问题”的简短说明，不要在公开渠道附上细节。
3. 在私密报告里尽量提供：
   - 受影响的版本（About 对话框或 `Lullquill.exe` 文件版本）与获取渠道（官方安装包 / 便携版 / 自行构建的 commit）；
   - 操作系统版本与架构，Windows 请附 WebView2 Runtime 版本；
   - 问题的安全影响与攻击者需要具备的前提；
   - 最小复现步骤、概念验证（PoC）或相关的最小 Markdown 样本；
   - 是否已公开、是否已告知第三方，以及你希望的署名方式（可选）。
4. 请使用合成的测试文档与测试路径，不要附带真实 token、密钥、个人邮箱、私人文档或与本问题无关的本机信息。若敏感文件可能已被暴露，请先自行轮换凭据并保护现场。

维护者会尽力确认收到报告、评估影响、与报告者协调修复与披露；在修复发布前，请保持细节私密。是否公开致谢由报告者选择，维护者不会在未经同意时公开报告者身份。

## 安全边界与设计说明

以下说明适用于 v0.1.10，帮助研究者判断问题是否落在项目责任范围内。

### 本地文件访问

- 打开、读取、写入与另存为都在本机完成，以当前用户权限执行。应用没有账号、云同步、遥测或远程代码加载逻辑，也没有尝试把用户主动打开的文件放进操作系统沙箱。
- 文件路径来自原生对话框、文件拖放、最近文件与会话清单、启动参数、当前文档路径或用户打开的相对文档链接。文件命令本身不限制到某个目录；信任边界是“应用自身渲染进程 + 严格的 CSP”，而不是操作系统级路径白名单。恢复区写入限定在应用数据目录的 `recovery/` 子目录；图片资源命令限定在已保存文档真实父目录下的 `assets/` 与 `.lullquill-trash/`。当前目录的 `list_folder_markdown_files(documentPath)` 只读列举当前文档父目录这一层的普通文件：不递归、不打开或解码任何文件内容、不写入/创建/删除任何路径，跳过符号链接、junction 等非普通目录项；它只返回文件名与规范化后的父目录路径，不扩大写权限。`open_document_location` 只把当前文档父目录交给系统文件管理器；`rename_markdown_file` 仅在输入路径所在父目录内对普通 Markdown 文件执行无覆盖原子改名，拒绝路径分隔符、控制字符、Windows 保留名、符号链接与已存在目标，仅大小写改名使用同目录 `.lullquill-keep-*.preserved` 受保护中转并在失败时回滚。请只打开可信来源的 Markdown 文件，不要运行被篡改的 WebView 或注入脚本的客户端。
- 读取时严格识别 UTF-8、UTF-8 BOM、带 BOM 的 UTF-16 LE/BE，拒绝非法编码、UTF-32 与含 NUL 的内容，避免静默损坏或把二进制当文本打开。
- 手动保存为 UTF-8 无 BOM：Rust 在同目录独占创建临时文件、完整写入并落盘后原子替换，失败保留原文件且不清空目标。保存前检查预期内容指纹以发现外部修改；用户确认覆盖或重建后，写入前仍会复核确认时的磁盘状态。检查与提交之间对外部进程不构成严格的跨进程原子 CAS；仅尽力保留基本权限位，不复制 ACL/所有者/扩展属性。
- 自动保存只写独立的本地恢复草稿，不静默覆盖原文档；恢复区与未保存内容属于本地敏感数据，其大小、陈旧快照与浏览器回退限制见 [README](README.md)。如果发现可在正常交互下导致**意外覆盖非预期路径**、**未确认丢失修改**或**绕过资源目录边界**的问题，请报告。
- 桌面端在本机应用数据目录的 `versions/` 中以未加密的纯文本保留覆盖前的 Markdown，单版最多 2 MiB，最长保留 30 天。删除原稿或清空最近文件后，历史副本仍可能存在。可在“文件 → 版本历史…”中清空单篇或全部记录。[存储位置和清理方式](docs/guide/files.md#本地版本历史)

### Markdown 是不可信输入

- 文档内容应被视为不可信输入。应用只把 Markdown 解析到 TipTap / ProseMirror 的受限 schema，不把任意原始 HTML 当作可执行页面注入；不支持的 HTML 会被忽略或降级。
- 渲染层受到 CSP 约束，脚本仅允许来自应用自身的资源。请特别关注任何可能绕过 schema、把原始 HTML、事件处理属性、危险 URL 或恶意样式带入 DOM 的路径；这类问题属于安全范围。
- 图片地址支持远程 `http(s)`、`data:image/` 与文档相对路径。远程图片由 WebView 直接向对应站点发起请求，站点因此可能看到你的 IP 与常规请求信息；远程内容是否可信由来源站点决定。应用不会上传本地文档或图片。
- 相对路径图片通过 Tauri asset protocol 读取并显示，写回 Markdown 时保留原始相对路径。asset protocol 的 scope 配置为 `**`，以支持打开任意目录中的文档及其相对图片；这是有意的功能设计，也意味着渲染层一旦被注入脚本，本地文件读取面会较宽。请把 CSP 绕过、脚本注入、路径解析逃逸等视为高优先级报告。

### 外部链接与系统调用

- 桌面更新检查由 Rust 向固定地址 `https://github.com/Blackn-L/Lullquill/releases/latest` 发送 HTTPS HEAD 请求。GitHub 可见 IP 和常规请求信息。命令无参数，使用系统信任库，仅解析指向本仓库正式版标签的响应头，版本比较在本机完成。请求不包含文稿、文件路径或当前版本号。点击“前往下载”后，应用用校验过的版本号拼接官方发布页地址，交给系统浏览器。可在“帮助 → 检查更新…”中关闭默认开启的每日检查。
- 点击“下载更新”后，Rust 从本仓库 Releases 读取 `latest.json`，按当前平台和安装方式限定目标地址，只接受本仓库及 GitHub 资产域名上的 HTTPS 跳转。更新包上限 256 MiB。应用内置公钥，要求更新包签名包含目标版本与文件名。校验通过后将更新包保存在本次会话的临时文件中，安装前重新验签。网页端没有通用更新插件权限。
- “更新并重启”先完成文稿保存确认。Windows 安装版调用原有 NSIS 静默升级，便携版只从已验签的 ZIP 提取根目录 `Lullquill.exe`。macOS 和 Linux 使用 Tauri 平台安装器，系统可能要求授权。
- 篇内标题和相对文档链接在应用内打开。外部链接可用 `Ctrl+单击`（macOS 用 `⌘+单击`）或链接对话框中的“打开链接”交给系统默认程序。
- 对于外部链接，前端只允许 `http(s)://` 或 `mailto:`，Rust 侧 `open_external` 再次独立校验，去除首尾空白，拒绝控制字符，要求字面量 `http://`、`https://`（且解析出有效主机）或 `mailto:`（且目标非空、非路径），拒绝 `file:`、`javascript:`、`vbscript:`、`data:`、`ms-msdt:`、`search-ms:`、`shell:`、`ftp:`、本地路径、无协议文本等。
- Windows 上通过启用 `shellexecute-on-windows` 的 `open::that_detached` 直接调用 `ShellExecuteExW`，不经过 `cmd.exe`、PowerShell 或字符串拼接的命令行，避免 URL 中的 `&`、`?` 等被 shell 解释；调用在异步工作线程执行，不阻塞窗口消息循环。
- “帮助 → 关于 Lullquill”的 GitHub 仓库/Star 入口只把固定常量 `https://github.com/Blackn-L/Lullquill` 交给同一个 `open_external` 命令，受相同的协议白名单与 Rust 二次校验约束。浏览器预览没有 Tauri，点击被 `preventDefault` 后直接返回，不调用 `window.open`、不打开新标签页、窗口或弹窗；应用本身不托管网页。
- 绕过协议白名单、通过 URL 触发命令执行、或把非允许协议交给系统默认程序，属于安全范围。默认浏览器或邮件客户端打开目标后的行为属于相应第三方软件。

### CSP、权限与 IPC

- `tauri.conf.json` 配置了内容安全策略：`default-src 'self'`、`script-src 'self'`、`style-src 'self' 'unsafe-inline'`、`object-src 'none'`、`base-uri 'self'`、`frame-src 'none'`；图片额外允许 `data:`、`blob:`、`asset:`、`http://asset.localhost` 以及 `http(s):`；字体允许自身与 `data:`；连接仅允许自身、Tauri IPC 与 asset 来源。内联样式用于表格列宽等编辑器布局，不包含 `unsafe-eval` 或内联脚本。
- Tauri capabilities 仅为主窗口授予 `core:default` 与 `dialog:default`，原生打开/保存对话框通过官方 dialog 插件调用。没有启用 shell、任意 fs 或 HTTP 等额外插件权限。
- 对外暴露 36 个自定义命令，涵盖文本统计与源码分析、文件读写与内容指纹、只读的同目录 Markdown 列举、恢复快照与本地版本历史、外部链接、版本检查与更新、启动文件、窗口操作、图片资源管理和文档导出。新增命令、放宽 CSP 或扩大 asset scope 都需要专门的安全评审。
- `read_export_image` 以传入文档的父目录为根，逐级校验相对路径，并检查文件类型、大小和栅格图片魔数。离线输出将远程或无法嵌入的图片转成替代文字。前端按标签和属性白名单重建内容，独立 HTML 带有禁用脚本和外部资源加载的 CSP。
- `export_html` 与 `print_document` 通过系统对话框选择导出位置。原生打印引擎在临时目录生成 PDF。`preview_pdf` 校验 PDF 头尾标记，在内存中保留最新一份预览供保存。前端用预览 ID 请求保存或丢弃，过期 ID 无法写入文件。替换已有文件前复核内容指纹。
- `export_card_images` 仅接受 PNG 或 JPEG 的纯 Base64 字符串数组。Rust 校验图片格式和完整性，每次 1 至 500 张，解码后单张最多 20 MiB、合计最多 64 MiB。用户通过系统对话框指定单张文件或批量保存目录，批量图片按页码写入独立子目录。
- 粘贴/拖入的资源按魔数校验为受支持栅格图像（PNG/JPEG/GIF/WebP/BMP，单张≤20 MiB）；SVG/HTML 等主动内容不接受为资源。资源重命名不会自动修改其他文档；受保护中转、回收目录及声明式搜索高亮不执行文档内容。

### Windows 安装器与文件关联注册表

- v0.1.3 起，NSIS 安装包通过 `bundle.windows.nsis.installerHooks` 编入 `src-tauri/nsis/file-associations.nsh`，且不声明 Tauri `bundle.fileAssociations`：后者的关联宏会覆盖扩展名默认处理程序，重装时的无条件备份还可能在卸载后留下悬空 ProgID。安装钩子只在当前用户上下文（`SHCTX`，当前用户安装即 `HKCU`）写入自有键：私有 `ProgID` `Lullquill.Markdown`（图标、打开动词、`"%1"` 命令）、`.md`/`.markdown`/`.mdown`/`.mkd` 的 `OpenWithProgids` 候选、`Applications\<可执行文件>.exe` 的 `SupportedTypes`/打开命令，以及 `Software\Lullquill\Capabilities` 与 `RegisteredApplications` 登记，供资源管理器“打开方式”和系统默认应用设置发现 Lullquill。
- 钩子刻意**不写**任何扩展名的默认值、`UserChoice` 哈希或 `OpenWithList`，不登记 `.txt`，不替换其他程序的候选或现有默认程序；把 Lullquill 设为默认只能由用户在系统 UI 中主动完成。卸载仅删除钩子自有的值/键，共享的 `OpenWithProgids` 容器仅在为空时删除，`Software\Lullquill` 仅在无其他内容时删除。便携 zip 不运行钩子、不写注册表。
- 上述键值清单由 `tests/packaging-config.test.ts` 精确断言。`v0.1.3` 的钩子已编入本地 debug NSIS 安装包并核对了真实生成的安装器模板；当时未在干净 Windows 实机上验收。v0.1.4 本地安装包已在 Windows 上验证登记、升级、重装、卸载和保留默认应用。若发现注册表残留、候选缺失或误改其他处理程序，请私下报告。

### 未签名二进制与供应链

- 当前各平台可执行文件均未进行商业代码签名：Windows 未 Authenticode 签名，macOS 为 ad-hoc 签名且未公证，Linux 包未使用发行版签名。应用内更新独立验证 Tauri 更新签名。Windows SmartScreen 或 macOS Gatekeeper 可能提示，请只从官方 GitHub Releases 或自己信任的源码构建获取程序，并核对 `SHA256SUMS.txt` 中的 SHA-256；校验和不是签名，只能帮助确认文件与对应发布一致。
- 依赖由 `package-lock.json` 与 `src-tauri/Cargo.lock` 锁定，CI 使用只读权限并通过 Dependabot 跟踪 npm、Cargo 与 GitHub Actions 依赖更新。上游依赖、构建工具链、GitHub Actions 或 Microsoft WebView2 Runtime 自身的漏洞由相应维护方负责修复与披露；如果 Lullquill 的集成方式放大了影响，我们仍欢迎私下告知。
- 仓库不应包含任何真实凭据。若你发现提交历史、构建产物或发布附件中意外暴露了密钥、证书或私人信息，请按漏洞私下报告，不要复制或扩散该凭据。

## 通常不在范围内

- 仅影响已越狱、已被恶意软件控制、已安装被篡改的 WebView2/Edge 或已被第三方调试工具注入的本机的场景；仅靠社会工程获取凭据；物理访问；对自有设备发起的自伤式资源耗尽且不涉及信任边界绕过。
- 普通功能缺陷、界面/文案问题、兼容性偏好、主题或路线图建议（请走 [Issues](https://github.com/Blackn-L/Lullquill/issues) 或 [`SUPPORT.md`](SUPPORT.md)）。
- 第三方网站、远程图片托管方、默认浏览器、邮件客户端、GitHub 平台自身的行为。
- 仅存在于非 `main` 分支、实验原型、旧版本或修改版中的问题，且无法在受支持的 0.1.x 中复现。

即使某个问题最终被判定为范围外或已知限制，我们也欢迎你在不公开敏感细节的前提下私下告知；如果发现可导致崩溃、数据意外丢失或修改未确认写盘的问题，也请按缺陷报告并尽量提供最小复现。
