# 快速开始

Lullquill 是一张安静的白纸：没有源码/预览分栏，没有账号与云同步。打开它，直接开始写，闲置与专注都留在同一页。

## 安装与运行

### 下载安装包

前往 [GitHub Releases](https://github.com/Blackn-L/Lullquill/releases/latest) 下载最新版本。每个 Release 提供：

| 文件 | 说明 |
| --- | --- |
| `Lullquill_<版本>_x64-setup.exe` | NSIS 安装包。按当前用户安装，通常无需管理员权限，创建开始菜单与桌面快捷方式并带卸载程序。安装或升级到新版本时会自动静默移除已注册的旧版本再安装当前版本，只保留一个已安装版本，并保留文档、恢复草稿、设置与快捷方式。安装 0.1.3 及之后的版本时，会为当前用户附加登记 `md`、`markdown`、`mdown`、`mkd` 的“打开方式”候选与应用条目，不修改默认应用；卸载只清理自有键值。 |
| `Lullquill_<版本>_windows-x64-portable.zip` | Windows 便携版。完整解压即用，包含 `Lullquill.exe`、`使用说明.txt` 与 `示例文档.md`；官方 MSVC 构建已静态链接 WebView2 加载器，GNU 构建还会附带需与 exe 同目录的 `WebView2Loader.dll`。**便携版不注册文件关联，也不会加入 Windows“打开方式”**，可用“打开…”、“快速打开…”或启动参数打开文档。 |
| `Lullquill_<版本>_macos-aarch64.dmg` | macOS Apple Silicon 安装镜像（ad-hoc 签名、未公证）。 |
| `Lullquill_<版本>_macos-x64.dmg` | macOS Intel 安装镜像（ad-hoc 签名、未公证）。 |
| `Lullquill_<版本>_linux-x86_64.deb` | Debian / Ubuntu x86_64 安装包。 |
| `Lullquill_<版本>_linux-x86_64.AppImage` | Linux x86_64 便携可执行文件（已设置可执行位）。 |
| `latest.json`、`*.app.tar.gz` | 应用内更新使用的清单和 macOS 更新包。首次手动安装 macOS 时请选择 DMG。 |
| `SHA256SUMS.txt` | 以上全部分发文件的 SHA-256 校验值。 |

**系统要求**：Windows 10/11 x64 + WebView2；macOS 10.15+（Apple Silicon 或 Intel，打印和 PDF 导出需要 macOS 11+）；Ubuntu 22.04 或兼容的 GTK3/WebKitGTK 4.1 发行版。macOS 与 Linux 的首次实机体验仍建议在对应设备上验收。

**未签名提示**：Windows 可执行文件未代码签名；macOS 为 ad-hoc 签名且未公证，首次打开可能被 Gatekeeper 拦截，可在“系统设置 → 隐私与安全性”中允许；Linux 包未签名。请核对 `SHA256SUMS.txt` 中的摘要。

```powershell
Get-FileHash -Algorithm SHA256 .\Lullquill_0.1.10_x64-setup.exe
Get-FileHash -Algorithm SHA256 .\Lullquill_0.1.10_windows-x64-portable.zip
```

### 更新提醒

从 **v0.1.6** 起，桌面应用会在工作区和草稿恢复完成后检查 GitHub 上的最新正式版。自动检查默认开启，每 24 小时最多一次。发现新版时，“帮助”旁会出现小圆点，编辑器仍可继续输入。

从 v0.1.5 或更早版本升级，请先手动安装 v0.1.6 或更高版本。从 v0.1.6 起可以在应用内更新。

1. 打开 **帮助 → 检查更新…**，选择 **下载更新**。下载来自 GitHub，可随时取消。应用会验证更新包的签名和版本。
2. 选择 **更新并重启**，按提示处理未保存的文稿。取消保存或保存失败时，更新会暂停。选择 **稍后** 可继续编辑，本次运行中重新打开检查窗口可以继续安装。
3. Windows 安装版静默升级。便携版只替换 `Lullquill.exe`，请先关闭其他 Lullquill 窗口。macOS 请先将应用从 DMG 拖到“应用程序”。Linux AppImage 需要所在目录可写，Debian 包更新可能请求系统授权。

选择 **前往下载** 可在系统浏览器打开官方发布页，手动下载安装包。

- **跳过此版本** 只隐藏这一版的提醒。再次手动检查可以下载该版本或恢复提醒。
- 取消勾选 **每天自动检查更新** 可以关闭后台检查。选择保存在本机，手动检查仍然可用。
- 离线时后台检查会静默结束。恢复网络后，可在检查窗口中重试。

### 从源码运行

需要 Node.js `^22.18.0` 或 `>=24.0.0`（工具脚本直接运行 TypeScript）、Rust stable（`cargo` / `rustc` 在 `PATH` 中）与对应平台的 Tauri WebView 运行时。

```powershell
npm ci
npm run build
cargo run --manifest-path src-tauri/Cargo.toml
```

只预览前端可运行 `npm run dev` 并打开 `http://127.0.0.1:1420/`；浏览器预览不支持原生文件对话框、指定路径写盘、外部程序打开与窗口控制，并会自动使用纯 TypeScript 的统计/规范化回退。可通过浏览器打印对话框另存为 PDF，直接下载 HTML、PNG 或 JPEG，或将多张图片打包为 ZIP 下载。

## 第一次打开

1. 首次启动会打开一份可编辑的欢迎文档，它是普通草稿，不会写回安装目录。
2. `Ctrl+N` 新建空白文档，直接输入 Markdown。例如键入 `# 标题`、`- 列表`、`> 引用` 或 ```` ```rust ````，观察语法即时变成排版。
3. `Ctrl+S` 保存。新文档会弹出原生保存对话框，默认以文档中首个一级标题（`# …`）作为文件名建议，自动清理非法字符；没有可用一级标题时使用“未命名.md”。文件名不带扩展名时自动保存为 `.md`。成功后会提示“已保存”。标签上的圆点表示有未保存的修改，专注写作时标记移到标题栏。
4. `Ctrl+Shift+L` 打开大纲侧栏；`Ctrl+/` 进入源码模式，再按一次返回排版视图。切换时会保留光标、选区和当前可见段落。
5. `Ctrl+F` 查找，`Ctrl+H` 替换；`Ctrl+N` 再开一个标签，`Ctrl+Tab` 切换，`Ctrl+W` 关闭当前标签。标签栏右侧的文件夹胶囊显示当前目录（窄窗口为文件夹图标），点击可查看并快速切换同一目录里的 Markdown 文件；点击目录名可在系统文件管理器中打开当前文件夹，文件行的 `…` 菜单可重命名、复制文件路径或打开文件位置。未保存的欢迎文档会提示先保存。标签外观为哑光中性画布胶囊，键盘聚焦时仍有实心焦点环。
6. `Ctrl+O` 打开已有 `.md` 文件。用“文件 → 快速打开…”查看最近文件。也可以把文件路径作为启动参数传给 `Lullquill.exe`。已保存的本地文档可以直接把图片粘贴或拖进编辑区，通过“格式 → 图片资源…”管理。
7. “帮助 → 关于 Lullquill”显示当前版本与 GitHub 仓库入口（<https://github.com/Blackn-L/Lullquill>），可点击为项目点 Star；桌面版由系统默认浏览器打开，浏览器预览不会打开新标签页或弹窗。

::: tip 先保存再让图片落盘
桌面端提供图片资源管理、版本历史和外部修改保护。粘贴/拖入图片保存到 `assets/` 前请先保存新文档；未保存文档只显示提示。手工插入相对路径图片可用“格式 → 图片…”对话框，地址仍以当前文档目录为基准。
:::

::: info 当前版本
当前发布版为 v0.1.10。请从 [GitHub Releases](https://github.com/Blackn-L/Lullquill/releases/latest) 获取最新安装包与 `SHA256SUMS.txt`。
:::

将 Markdown 文件拖入桌面窗口即可打开，或在标签栏右侧的文件夹中搜索文件名。在“文件”菜单中可以打印、导出 PDF 或离线 HTML，也可以用[导出图文](/guide/files#导出图文)将全文或选区保存为图片。“编辑 → 复制为富文本”可复制选区或全文，“视图 → 专注写作”可暂时隐藏菜单、标签、大纲和状态栏。

### 常用操作

- **回到文稿**　按 `Ctrl+Shift+O`，输入文件名、路径或本文标题，按 `Enter` 打开。按 `Ctrl+Shift+T` 重开刚关闭的本地文档。找回保存前的文字可用“文件 → 版本历史…”。[阅读位置、版本历史与图片管理](/guide/files)
- **写长文**　单独一行输入 `[TOC]` 后按 `Enter` 插入目录。点击条目跳到章节，按 `Ctrl+[` 返回。选中文字查看选区字数，点击状态栏字数查看章节统计与阅读时间。[脚注、公式、图表和正则替换](/guide/editing)

## 常用快捷键速览

下表使用 Windows 和 Linux 键位。macOS 上大多数命令使用 `⌘`（Command），切换标签、替换和引用使用 `⌃`（Control）。在“帮助 → 快捷键速查”中查看当前系统的按键。

| 场景 | 快捷键 |
| --- | --- |
| 文件与标签 | `Ctrl+N` 新建标签 · `Ctrl+O` 打开 · `Ctrl+S` 保存 · `Ctrl+Shift+S` 另存为 · `Ctrl+W` 关闭标签 · `Ctrl+Tab` / `Ctrl+Shift+Tab` 切换标签 · `Ctrl+Q` 退出 |
| 标题 | `Ctrl+0` 正文 · `Ctrl+1` … `Ctrl+6` 一至六级标题 |
| 段落 | `Ctrl+Shift+Q` 引用 · `Ctrl+Shift+K` 代码块 · `Ctrl+Shift+[` 有序列表 · `Ctrl+Shift+]` 无序列表 · `Ctrl+Shift+X` 任务列表 · `Ctrl+T` 插入 3×3 表格 |
| 行内格式 | `Ctrl+B` 加粗 · `Ctrl+I` 斜体 · `Alt+Shift+5` 删除线 · `Ctrl+E` 行内代码 · `Ctrl+K` 超链接 · `Ctrl+Shift+I` 图片 |
| 视图 | `Ctrl+Shift+L` 大纲 · `Ctrl+/` 源码模式 |
| 导航 | `Ctrl+Shift+O` 快速打开 · `Ctrl+Shift+T` 重开关闭的文档 · `Ctrl+[` 返回上次位置 |
| 常用操作 | 查找栏内 `Alt+R` 切换正则 · `Ctrl+P` 打印 · `Ctrl+Shift+F` 切换专注写作 · `Esc` 退出专注写作 |
| 查找替换 | `Ctrl+F` 查找 · `Ctrl+H` 替换 · `Enter` / `Shift+Enter` 下一个 / 上一个匹配 · `Esc` 关闭查找栏 |
| 通用 | `Ctrl+Z` 撤销 · `Ctrl+Y` 重做 · `Esc` 关闭菜单或对话框 |

下一步：[编辑与快捷键](/guide/editing) · [主题与界面](/guide/themes) · [文件与可靠性](/guide/files)
