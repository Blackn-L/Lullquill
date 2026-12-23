# 安全策略

Lullquill 是一个本地优先的 Windows 桌面 Markdown 编辑器。我们认真对待安全问题，但这是一个由社区维护的开源项目：响应与修复按尽力而为（best-effort）原则进行，**不承诺 SLA、固定响应时限或特定披露时间表**。

## 支持的版本

| 版本 | 是否接收安全修复 |
| --- | --- |
| 0.1.x（当前为 0.1.0） | 是 |
| 其他旧版本、未发布的开发分支或第三方修改版 | 否 |

当前仅维护 `main` 分支上的 0.1.x 系列。请先在最新版本或最新 `main` 上确认问题仍然存在。

## 如何私下报告漏洞

**不要通过公开 Issue、PR、Discussion、评论或社交媒体披露漏洞细节、利用代码或受影响的私人文件。**

优先使用 GitHub 的私密漏洞报告：

1. 打开仓库的 [Security 页面](https://github.com/Blackn-L/Lullquill/security)。
2. 选择 **Report a vulnerability**（GitHub Security Advisories 的私密报告入口）。该功能未启用或按钮不可用时，请通过维护者的 GitHub 主页 [@Blackn-L](https://github.com/Blackn-L) 所列的联系方式私下联系，并先只发送“希望私下报告安全问题”的简短说明，不要在公开渠道附上细节。
3. 在私密报告里尽量提供：
   - 受影响的版本（About 对话框或 `Lullquill.exe` 文件版本）与获取渠道（NSIS 安装版 / 便携版 / 自行构建的 commit）；
   - 操作系统版本与 WebView2 Runtime 版本；
   - 问题的安全影响与攻击者需要具备的前提；
   - 最小复现步骤、概念验证（PoC）或相关的最小 Markdown 样本；
   - 是否已公开、是否已告知第三方，以及你希望的署名方式（可选）。
4. 请使用合成的测试文档与测试路径，不要附带真实 token、密钥、个人邮箱、私人文档或与本问题无关的本机信息。若敏感文件可能已被暴露，请先自行轮换凭据并保护现场。

维护者会尽力确认收到报告、评估影响、与报告者协调修复与披露；在修复发布前，请保持细节私密。是否公开致谢由报告者选择，维护者不会在未经同意时公开报告者身份。

## 安全边界与设计说明

以下描述是 v0.1.0 的实现现状，帮助研究者判断问题是否落在项目责任范围内；它不构成“已通过某项认证”或“对所有文档绝对安全”的保证。

### 本地文件访问

- 打开、读取、写入与另存为都在本机完成，以当前 Windows 用户的权限执行。应用没有账号、云同步、遥测或远程代码加载逻辑，也没有尝试把用户主动打开的文件放进操作系统沙箱。
- 文件路径来自原生打开/保存对话框、启动参数或当前文档路径。`read_markdown_file` / `write_markdown_file` 是前端可调用的命令，本身不限制到某个目录；信任边界是“应用自身渲染进程 + 严格的 CSP”，而不是操作系统级路径白名单。请只打开可信来源的 Markdown 文件，不要运行被篡改的 WebView2 或注入脚本的客户端。
- 读取时严格识别 UTF-8、UTF-8 BOM、带 BOM 的 UTF-16 LE/BE，拒绝非法编码、UTF-32 与含 NUL 的内容，避免静默损坏或把二进制当文本打开。
- 保存为 UTF-8 无 BOM，使用直接覆盖写（非事务性、非原子替换），不保留自动备份。磁盘写满、文件被占用或写入中断可能导致保存失败或原文件被截断，这属于已知数据可靠性边界，不是绕过权限的漏洞；如果你发现可在正常交互下导致**意外覆盖非预期路径**或**未确认丢失修改**的问题，请报告。

### Markdown 是不可信输入

- 文档内容应被视为不可信输入。应用只把 Markdown 解析到 TipTap / ProseMirror 的受限 schema，不把任意原始 HTML 当作可执行页面注入；不支持的 HTML 会被忽略或降级。
- 渲染层受到 CSP 约束，脚本仅允许来自应用自身的资源。请特别关注任何可能绕过 schema、把原始 HTML、事件处理属性、危险 URL 或恶意样式带入 DOM 的路径；这类问题属于安全范围。
- 图片地址支持远程 `http(s)`、`data:image/` 与文档相对路径。远程图片由 WebView 直接向对应站点发起请求，站点因此可能看到你的 IP 与常规请求信息；远程内容是否可信由来源站点决定。应用不会上传本地文档或图片。
- 相对路径图片通过 Tauri asset protocol 读取并显示，写回 Markdown 时保留原始相对路径。asset protocol 的 scope 配置为 `**`，以支持打开任意目录中的文档及其相对图片；这是有意的功能设计，也意味着渲染层一旦被注入脚本，本地文件读取面会较宽。请把 CSP 绕过、脚本注入、路径解析逃逸等视为高优先级报告。

### 外部链接与系统调用

- Markdown 中的链接默认不会让 WebView 导航离开应用；普通单击只移动光标，`Ctrl+单击` 才请求系统打开。
- 前端先检查只允许 `http(s)://` 或 `mailto:`，Rust 侧 `open_external` 再次独立校验：去除首尾空白，拒绝控制字符，要求字面量 `http://`、`https://`（且解析出有效主机）或 `mailto:`（且目标非空、非路径），拒绝 `file:`、`javascript:`、`vbscript:`、`data:`、`ms-msdt:`、`search-ms:`、`shell:`、`ftp:`、本地路径、无协议文本等。
- Windows 上通过启用 `shellexecute-on-windows` 的 `open::that_detached` 直接调用 `ShellExecuteExW`，不经过 `cmd.exe`、PowerShell 或字符串拼接的命令行，避免 URL 中的 `&`、`?` 等被 shell 解释；调用在异步工作线程执行，不阻塞窗口消息循环。
- 绕过协议白名单、通过 URL 触发命令执行、或把非允许协议交给系统默认程序，属于安全范围。默认浏览器或邮件客户端打开目标后的行为属于相应第三方软件。

### CSP、权限与 IPC

- `tauri.conf.json` 配置了内容安全策略：`default-src 'self'`、`script-src 'self'`、`style-src 'self' 'unsafe-inline'`、`object-src 'none'`、`base-uri 'self'`、`frame-src 'none'`；图片额外允许 `data:`、`blob:`、`asset:`、`http://asset.localhost` 以及 `http(s):`；字体允许自身与 `data:`；连接仅允许自身、Tauri IPC 与 asset 来源。内联样式用于表格列宽等编辑器布局，不包含 `unsafe-eval` 或内联脚本。
- Tauri capabilities 仅为主窗口授予 `core:default` 与 `dialog:default`，原生打开/保存对话框通过官方 dialog 插件调用。没有启用 shell、任意 fs 或 HTTP 等额外插件权限。
- 对外只暴露 8 个自定义命令：文件读写、外部链接、启动文件、开始拖动、最小化、切换最大化、强制关闭。新增命令、放宽 CSP 或扩大 asset scope 都需要专门的安全评审。

### 未签名二进制与供应链

- 当前 Windows 可执行文件**尚未进行 Authenticode 代码签名**，也没有内置自动更新器。Windows SmartScreen 可能提示未知发布者。请只从官方 GitHub Releases 或自己信任的源码构建获取程序，并核对 `SHA256SUMS.txt` 中的 SHA-256；校验和不是签名，只能帮助确认文件与对应发布一致。
- 依赖由 `package-lock.json` 与 `src-tauri/Cargo.lock` 锁定，CI 使用只读权限并通过 Dependabot 跟踪 npm、Cargo 与 GitHub Actions 依赖更新。上游依赖、构建工具链、GitHub Actions 或 Microsoft WebView2 Runtime 自身的漏洞由相应维护方负责修复与披露；如果 Lullquill 的集成方式放大了影响，我们仍欢迎私下告知。
- 仓库不应包含任何真实凭据。若你发现提交历史、构建产物或发布附件中意外暴露了密钥、证书或私人信息，请按漏洞私下报告，不要复制或扩散该凭据。

## 通常不在范围内

- 仅影响已越狱、已被恶意软件控制、已安装被篡改的 WebView2/Edge 或已被第三方调试工具注入的本机的场景；仅靠社会工程获取凭据；物理访问；对自有设备发起的自伤式资源耗尽且不涉及信任边界绕过。
- 普通功能缺陷、界面/文案问题、兼容性偏好、主题或路线图建议（请走 [Issues](https://github.com/Blackn-L/Lullquill/issues) 或 [`SUPPORT.md`](SUPPORT.md)）。
- 第三方网站、远程图片托管方、默认浏览器、邮件客户端、GitHub 平台自身的行为。
- 仅存在于非 `main` 分支、未发布原型、旧版本或修改版中的问题，且无法在受支持的 0.1.x 中复现。

即使某个问题最终被判定为范围外或已知限制，我们也欢迎你在不公开敏感细节的前提下私下告知；如果发现可导致崩溃、数据意外丢失或修改未确认写盘的问题，也请按缺陷报告并尽量提供最小复现。
