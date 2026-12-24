# 平台与边界

## 各平台现状

| 平台 | 当前状态 | 说明 |
| --- | --- | --- |
| **Windows x64** | 已验证并分发 | Tauri 2.13 + WebView2；自绘无边框标题栏；NSIS 安装包与便携版；浏览器 E2E、Rust 单测、原子写、安装/卸载与主题视觉回归通过 |
| **macOS（Apple Silicon / Intel）** | 已支持并自动构建分发 | Tauri 原生装饰窗口 + `Overlay` 标题栏/系统交通灯；界面快捷键显示 `⌘/⇧/⌥`；GitHub macOS runner 构建测试并发布 arm64 与 x64 `.dmg`。当前为 ad-hoc 签名、未公证，首次打开可能需在系统设置允许 |
| **Linux x86_64** | 已支持并自动构建分发 | Tauri 原生窗口装饰 + 应用内菜单工具栏；保留 `Ctrl` 文案；Ubuntu 22.04 runner 构建测试并发布 `.deb` 与 AppImage（已设置可执行位） |
| **Web** | 前端可运行，适合预览与轻量使用 | `npm run dev` 的浏览器版本支持编辑、主题切换、菜单、大纲、源码模式、查找替换、多标签与会话草稿（`localStorage` 回退）、懒加载浮层与 TypeScript 统计回退；没有原生文件对话框、任意路径保存、窗口控制、原生恢复区、外部文件指纹监测与图片资源落盘。完整 Web 版需要浏览器持久化适配，并可评估将纯 Rust 文本核心编译为 WASM 共享 |
| **iOS / Android** | 尚未支持 | Tauri 2 具备移动端能力，但当前界面是桌面优先：触控目标、软键盘、安全区与移动端文件模型需要重新设计，并补齐签名分发 |

### 跨平台 Chrome 与懒加载

- 前端按平台识别 Windows / macOS / Linux：Windows 保留自绘标题栏与窗口按钮；macOS 预留交通灯安全区并显示 Apple 快捷键符号；Linux 使用原生窗口框和 `Ctrl` 文案。模拟平台探针覆盖三种布局与 1180/760/640/390 宽度。
- 非首屏浮层已按需拆包：对话框首次打开才加载，主题 Radix 菜单首屏后异步水合，Sonner Toast 空闲/首次通知时加载；首屏编辑器与主题初始化保持同步。
- 三种桌面构建均由 GitHub Actions 在对应系统 runner 上运行自动测试并打包；物理 macOS/Linux 设备的窗口拖动、系统对话框与安装体验仍应作为发布后实机验收。

## 跨平台可移植设计

Windows、macOS 与 Linux 使用同一套可移植代码，并按平台选择原生桌面 Chrome：

- **Rust 文本引擎**：`engine.rs` 只依赖纯 Rust crate 与标准库，不调用平台 API；UTF-16 偏移与 JavaScript 字符串下标一致，不依赖操作系统。
- **异步与 I/O**：Tauri 命令统一经 `spawn_blocking`；原子替换采用同目录临时文件 + 标准 `rename`。Windows 专属错误码映射与只读处理位于 `cfg(windows)`，Unix 不会把 `errno 32 (EPIPE)` 误判成文件占用，Unix 还尽力 `fsync` 父目录。
- **前端主题与组件**：CSS 自定义属性、React、Radix、Tailwind 均为 Web 标准，在 WebView2、WKWebView、WebKitGTK 与普通浏览器可运行；字体使用跨平台系统栈（Segoe UI、PingFang SC、Noto Sans 等），不远程加载字体。
- **桥接层**：`src/bridge.ts` 集中封装原生能力；没有 Tauri 时应用自动识别并回退纯 TypeScript 计算，不把平台检测散落到 UI 组件。
- **安全的默认边界**：Tauri capability、CSP 与外部链接白名单不因组件库引入而放宽。

## 当前产品边界

- 内置三套主题，支持手动切换与持久化；没有自定义主题导入、跟随系统自动切换或主题市场。
- 通用浮层使用 shadcn/ui；标题栏、菜单栏、大纲与表格工具条保持原生 TypeScript 控制器，不是全量 React 应用。
- 字数为去抖派生值；`unicode-script` 与浏览器 ICU 的 Unicode 数据版本可能不同，极少数最新分配码点的计词归类可能不同。
- v0.1.2 已提供以下能力：字面量查找替换（大小写/全词选项、双模式高亮）、独立恢复草稿与崩溃后确认恢复、外部修改指纹检查与冲突安全保存、图片粘贴/拖入 `assets/` 与可逆清理、多标签、最近文件及会话恢复。Windows 原生窗口已人工验收；macOS/Linux 由跨平台 CI 构建与测试，新原生流程的物理设备体验仍建议升级后补充验收。
- 查找不含正则、跨块匹配或跳转到行；恢复草稿是有限快照而非完整版本历史；标签共享单一编辑器，撤销历史与显示模式不按标签保留；外部监测为桌面轮询且保存检查不构成跨进程原子 CAS；图片限于本地栅格文件（单张 ≤ 20 MiB），不上传/同步，清理移动到回收站后在应用内无自动还原。
- 仍不支持：Markdown 文件拖放直接打开、拼写检查、图片上传/云同步、PDF/HTML/Word 导出或打印、公式/Mermaid/脚注、协同编辑、插件系统与内置自动更新；没有内置自动更新器。
- Markdown 往返会规范化：表格按列宽填充，围栏外连续空行折叠并清理首尾空行，围栏内空白原样保留；不保证逐字节保留原始排版。
- 界面与内置文案目前为简体中文，Windows 可执行文件未签名，无内置自动更新。

下一步：[编辑与快捷键](/guide/editing) · [主题与界面](/guide/themes) · [架构与扩展](/ARCHITECTURE) · [路线图](https://github.com/Blackn-L/Lullquill/blob/main/ROADMAP.md)
