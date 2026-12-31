# 获取帮助

感谢你使用 Lullquill。这是一个由社区维护的开源项目，支持按尽力而为原则提供，**不承诺响应时限或 SLA**。提问、报告与建议可以使用中文或英文。

## 先看这里

1. 阅读 [`README.md`](README.md)（中文）或 [`README.en.md`](README.en.md)（English），尤其是“快捷键”和“范围与已知限制”。
2. 查阅 [`CHANGELOG.md`](CHANGELOG.md) 与 [`ROADMAP.md`](ROADMAP.md)，确认你遇到的是否是已说明的限制或计划中的方向。
3. 在仓库的 [Issues](https://github.com/Blackn-L/Lullquill/issues) 中搜索已有问题（包括已关闭的 Issue），避免重复报告。
4. 开发、构建或测试问题还可以查看 [`CONTRIBUTING.md`](CONTRIBUTING.md)、[`docs/TESTING.md`](docs/TESTING.md) 与 [`docs/RELEASE.md`](docs/RELEASE.md)。

## 我应该去哪里？

| 你遇到的情况 | 去哪里 | 说明 |
| --- | --- | --- |
| 不知道怎么操作、结果是否符合预期、安装或校验疑问 | [GitHub Issues](https://github.com/Blackn-L/Lullquill/issues/new/choose) 选择通用问题，或先搜索已有讨论 | 项目目前以 Issues 为主要公开支持渠道；若仓库以后启用 Discussions，以页面实际显示的入口为准。提问时说明你希望完成什么、已经尝试过什么。 |
| 可复现的缺陷、崩溃、数据或兼容性问题 | [新建 Bug Report](https://github.com/Blackn-L/Lullquill/issues/new/choose) | 使用 Bug Report 模板，附最小复现信息；不要粘贴真实私人文档内容。 |
| 新功能想法、改进现有交互 | [新建 Feature Request](https://github.com/Blackn-L/Lullquill/issues/new/choose) | 说明使用场景与期望行为，而不只是“像某个其他软件”。功能是否实现、何时实现由维护者与社区讨论决定，见 [`ROADMAP.md`](ROADMAP.md)。 |
| 怀疑存在安全漏洞、权限绕过、危险链接可被打开、隐私或凭据泄露 | **私下报告，不要开公开 Issue** | 见 [`SECURITY.md`](SECURITY.md)：通过 [Security 页面](https://github.com/Blackn-L/Lullquill/security) 的 **Report a vulnerability** 私密入口；不可用时通过维护者 [@Blackn-L](https://github.com/Blackn-L) 的 GitHub 主页所列方式私下联系。 |
| 想贡献代码、测试或文档 | [`CONTRIBUTING.md`](CONTRIBUTING.md) | 先讨论较大的改动，再提交 PR。 |
| 认为有人违反了社区行为准则 | 私下联系维护者 | 见 [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)，通过维护者 GitHub 主页所列方式私下报告，不要在公开 Issue 发布事件细节或他人隐私。 |

## 报告缺陷时请提供最小复现信息

信息越具体，越容易定位。请使用合成的测试内容，并在发布前移除个人路径、真实文档、邮箱、密钥等隐私。

- **版本与分发形式**　当前受支持版本为 `0.1.10`。请在“帮助 → 关于 Lullquill”中查看版本，并注明安装包类型、便携版或自行构建的 commit。
- **操作系统与架构**　请注明 Windows、macOS 或 Linux 的版本与处理器架构。Mac 上的打印和 PDF 导出需要 macOS 11 或更高版本。
- **Windows 的 WebView2 Runtime 版本**：可从系统已安装应用或 Edge 的版本信息中确认；若无法获取，请说明。
- **复现步骤**：从启动或新建文档开始，逐条写出按键、点击、菜单路径或输入内容。尽量缩减到最少步骤。
- **期望结果与实际结果**：分别说明你认为应该发生什么，以及实际发生了什么。
- **样例 Markdown**：把触发问题的最小文档放进代码块，或作为小型 `.md` 附件。如果与特定编码有关（例如带 BOM 的 UTF-16、CRLF 换行、无扩展名保存），请注明或提供脱敏后的样例文件。
- **截图或录屏**：界面错位、对话框、toast、错误提示等最好附截图；请先遮挡个人信息。涉及窗口尺寸或输入法时请一并说明。
- **出现时机与可复现性**：每次都能复现，还是偶发？是否只在源码模式、打开已有文件、首次保存、另存为、关闭拦截等特定环节出现？
- **已经尝试过的办法**：例如重启应用、重新解压便携版、确认 `WebView2Loader.dll` 与 `Lullquill.exe` 同目录、核对 SHA-256。

如果问题涉及疑似数据丢失：请先备份原始文件，不要继续对同一文件反复保存；在 Issue 中只提供脱敏后的步骤与样例。

## 关于安装与更新

- 只从官方 GitHub Releases 或自己信任的源码构建获取程序，并核对 `SHA256SUMS.txt`。
- 便携版必须先完整解压，并保持 `WebView2Loader.dll` 与 `Lullquill.exe` 在同一目录（仅当压缩包内提供该 DLL 时需要）。
- **文件资源管理器里没有 Lullquill 的“打开方式”？** Windows 的 Markdown“打开方式”附加登记只随 `0.1.3` 及以上的 **NSIS 安装版**（当前用户安装或升级后）写入，覆盖 `md`、`markdown`、`mdown`、`mkd`，不包含 `.txt`；**便携 zip 不注册文件关联或“打开方式”**，这是设计行为。安装版也不会修改现有默认程序：请在目标文件上右键“打开方式 → 选择其他应用”或到“设置 → 默认应用”中主动选择 Lullquill。若已安装新版仍看不到候选，请通过 Bug Report 附上版本、分发形式、安装/升级路径与是否重启过资源管理器。
- 当前目录快速选择只读、不递归：仅当活动文档已保存时列出其所在文件夹这一层的 `md/markdown/mdown/mkd/txt` 普通文件，不读取正文、不索引子目录。菜单头部的目录名可打开当前文件夹；文件行的 `…`/右键菜单可重命名、复制文件路径或打开文件位置（重命名不会覆盖已有文件）。若菜单显示读取失败，请确认文件夹仍存在且当前用户有读取权限；未保存的欢迎页只显示保存后启用的指引属于预期行为。
- Windows 可执行文件未签名，SmartScreen 可能提示。macOS 应用采用 ad-hoc 签名且未公证。[安装与校验](docs/guide/index.md)
- v0.1.6 起可用“帮助 → 检查更新…”下载并安装新版。若无法下载，请检查 GitHub 连接，或从 Releases 手动安装相应平台的版本。
