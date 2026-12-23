# 获取帮助

感谢你使用 Lullquill。这是一个由社区维护的开源项目，支持按尽力而为原则提供，**不承诺响应时限或 SLA**。提问、报告与建议可以使用中文或英文。

## 先看这里

1. 阅读 [`README.md`](README.md)（中文）或 [`README.en.md`](README.en.md)（English），尤其是“快速上手”“快捷键”和“范围与已知限制”。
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

- **版本与分发形式**：`0.1.0`（在“帮助 → 关于 Lullquill”或 `Lullquill.exe` 文件属性中查看），以及 NSIS 安装版、便携版还是自行构建的 commit。
- **Windows 版本**：例如 Windows 11 24H2 x64（可运行 `winver` 查看版本与内部版本号）。
- **WebView2 Runtime 版本**：可从系统已安装应用或 Edge 的版本信息中确认；若无法获取，请说明。
- **复现步骤**：从启动或新建文档开始，逐条写出按键、点击、菜单路径或输入内容。尽量缩减到最少步骤。
- **期望结果与实际结果**：分别说明你认为应该发生什么，以及实际发生了什么。
- **样例 Markdown**：把触发问题的最小文档放进代码块，或作为小型 `.md` 附件。如果与特定编码有关（例如带 BOM 的 UTF-16、CRLF 换行、无扩展名保存），请注明或提供脱敏后的样例文件。
- **截图或录屏**：界面错位、对话框、toast、错误提示等最好附截图；请先遮挡个人信息。涉及窗口尺寸或输入法时请一并说明。
- **出现时机与可复现性**：每次都能复现，还是偶发？是否只在源码模式、打开已有文件、首次保存、另存为、关闭拦截等特定环节出现？
- **已经尝试过的办法**：例如重启应用、重新解压便携版、确认 `WebView2Loader.dll` 与 `Lullquill.exe` 同目录、核对 SHA-256。

如果问题涉及疑似数据丢失：请先备份原始文件，不要继续对同一文件反复保存；在 Issue 中只提供脱敏后的步骤与样例。

## 关于安装与更新

- 只从官方 GitHub Releases 或自己信任的源码构建获取程序，并核对 `SHA256SUMS.txt`。
- 便携版必须先完整解压，并保持 `WebView2Loader.dll` 与 `Lullquill.exe` 在同一目录。
- 当前可执行文件未做代码签名，SmartScreen 提示属于已知情况，详见 [`README.md`](README.md) 的“下载与安装”。
- 应用没有内置自动更新器；请关注 Releases 与 [`CHANGELOG.md`](CHANGELOG.md) 了解新版本。
