# 参与贡献 Lullquill

感谢你愿意让 Lullquill 更好。无论是报告缺陷、改进文档、补充测试，还是提交代码与设计建议，都欢迎参与。Lullquill 追求克制、可靠的基础写作体验：小而清晰的改动，比大而全的重构更容易被接受。

参与本项目即表示你同意遵守 [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)。发现安全漏洞时请不要公开提交 Issue，按 [`SECURITY.md`](SECURITY.md) 私下报告。

## 先讨论，再动手

- **缺陷**：先搜索已有 Issue（包括已关闭的），确认不是重复问题；然后使用 [Bug Report 模板](https://github.com/Blackn-L/Lullquill/issues/new/choose) 提交。
- **功能建议**：先开 Issue 说明使用场景与期望行为，使用 [Feature Request 模板](https://github.com/Blackn-L/Lullquill/issues/new/choose)。较大的功能或会改变当前范围（例如主题、导出、新平台）的提案，请先与维护者达成方向一致，再投入实现。
- **使用问题**：先读 [`README.md`](README.md)、[`README.en.md`](README.en.md) 与 [`SUPPORT.md`](SUPPORT.md)，仍无法解决再开 Issue。
- **安全问题**：只通过 GitHub Security 的私密漏洞报告入口提交，见 [`SECURITY.md`](SECURITY.md)。
- Issue 与 PR 可以使用中文或英文；请尽量用清晰的标题、可复现的步骤和具体的预期结果沟通。

## 开发环境

| 工具 | 要求 |
| --- | --- |
| 操作系统 | Windows 10/11 x64（PowerShell）。当前仅支持 Windows 桌面外壳与打包 |
| Node.js | `^22.18.0` 或 `>=24.0.0`（工具脚本使用 Node 原生 TypeScript 执行），附 npm；CI 使用 Node 22 |
| Rust | stable 工具链，`rustc` 与 `cargo` 在 `PATH` 中；Tauri 2 要求的最低 Rust 版本以 `src-tauri/Cargo.toml` 为准 |
| WebView2 | Microsoft Edge WebView2 Runtime |
| 浏览器 E2E（可选） | 本机安装的 Microsoft Edge；`playwright-core` 不下载额外浏览器 |

**GNU 与 MSVC 工具链**：开发机使用 `rustc 1.100.1`、`x86_64-pc-windows-gnu`；CI 在 `windows-latest` 使用默认 MSVC 工具链。两者都应通过测试。MSVC 通常需要 Visual Studio 的“使用 C++ 的桌面开发”组件；GNU 工具链的 release 链接可能输出 `.rsrc merge failure: multiple non-default manifests` 警告，这是已知无害提示，但便携分发必须带同目录的 `WebView2Loader.dll`。若你的改动涉及平台相关代码，请在 PR 中注明实际使用的工具链。

```powershell
# 1. 克隆自己的 Fork 后进入仓库
npm install

# 2. 启动浏览器预览（仅前端能力，http://127.0.0.1:1420/）
npm run dev

# 3. 类型检查 + 生产构建
npm run build

# 4. 前端单元测试
npm test

# 5. Rust 单元测试（先构建 dist/，Tauri 宏需要 frontendDist 存在）
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --locked

# 6. 桌面调试版（Tauri 配置没有 devUrl，使用内嵌 dist/）
npm run build
cargo run --manifest-path src-tauri/Cargo.toml
```

不要在未说明原因的情况下升级、替换或移除 `package-lock.json`、`src-tauri/Cargo.lock` 中的依赖。依赖变更应单独说明用途、体积与安全影响。

## Fork、分支与提交

1. 在 GitHub 上 Fork [Blackn-L/Lullquill](https://github.com/Blackn-L/Lullquill)，从最新的 `main` 创建主题分支，例如 `fix/table-toolbar-position`、`docs/testing-guide`、`feat/...`。
2. 一个分支聚焦一件事，避免把无关重构、格式化或品牌文案混进同一 PR。
3. 提交信息建议使用 [Conventional Commits](https://www.conventionalcommits.org/) 风格，例如：
   - `fix(editor): keep task marker from leaking into text`
   - `fix(fs): reject UTF-16 files without BOM`
   - `docs: clarify portable build DLL requirement`
   - `test(e2e): cover nested task toggle`
   这不是硬性门禁，但清晰的提交历史有助于评审与生成变更记录。
4. 如修改了用户可感知的行为，请在 `CHANGELOG.md` 的 `[Unreleased]` 下补充条目；如修改了架构、命令契约、测试方式或发布流程，请同步更新对应文档。
5. 向 `main` 提交 Pull Request，并在描述中关联相关 Issue。

## 代码风格

- **TypeScript**：遵循 `tsconfig.json` 的严格设置（`strict`、`noUnusedLocals`、`noUnusedParameters` 等），不使用 `any` 逃避类型；不引入 React、Vue 或其他前端框架，界面由原生 TypeScript 与 DOM API 构建。优先把可测试的纯逻辑放入 `src/lib/` 或独立模块。
- **Rust**：保持模块边界清晰，把可单测的纯逻辑从 Tauri 命令包装中分离（参考 `fs_ops.rs`、`url_policy.rs`、`startup.rs`）。提交前请运行：
  ```powershell
  cargo fmt --manifest-path src-tauri/Cargo.toml
  cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
  cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
  ```
  仓库已全量 rustfmt，CI 会把 `cargo fmt --check` 与 clippy `-D warnings` 作为阻塞检查；请保持改动格式化且不引入警告。不要混入无关的全仓重排。
- **CSS / 界面**：遵循现有 `src/styles/` 的变量与分层（`base` / `shell` / `editor` / `highlight` / `overlays`），保持 GitHub 浅色主题与克制的交互。界面文案当前为中文；新增菜单项或对话框时同步处理键盘、焦点、Esc、`aria-*` 与 reduced-motion。
- **安全**：不要放宽 CSP、capability 权限或外部链接白名单来“方便实现”。新增任何把 Markdown 内容交给 WebView、文件系统或操作系统的路径，都需要在 PR 中说明信任边界并补充测试。
- **范围**：当前只提供 GitHub 浅色主题，不包含查找替换、导出、自动保存、插件等能力。请不要在未讨论的情况下顺带引入这些功能或其半成品入口。

## 必须通过的检查

提交 PR 前请在本地运行：

```powershell
npm run build
npm test
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings
```

- `npm run build` 同时执行 `tsc --noEmit` 与 Vite 生产构建；`dist/` 必须先存在，Rust 测试才能通过 Tauri 的上下文宏。
- `npm test` 运行 4 个 Vitest 文件（Markdown 规范化与往返、文本统计、URL 规则）。
- `cargo test --manifest-path src-tauri/Cargo.toml --locked` 运行 Rust 单元测试（文件读写、编码、路径、链接白名单、关闭状态机、启动参数）；`cargo fmt --check` 与 `cargo clippy ... -D warnings` 检查格式与静态质量。以上步骤均在 CI 中阻塞执行。
- 新增行为应有对应测试：纯函数放 `tests/` 或 Rust 模块内 `#[cfg(test)]`；编辑器行为补充到 `tests/roundtrip.test.ts` 或 `scripts/e2e-check.ts`。详见 [`docs/TESTING.md`](docs/TESTING.md)。

### 本地浏览器 E2E

E2E 使用本机 Edge 的 headless 模式与真实键盘/鼠标事件，直接连接 Vite 开发服务器，不经过 Tauri 原生外壳。

```powershell
# 终端 1
npm run dev

# 终端 2：默认访问 http://127.0.0.1:1420/
node scripts/e2e-check.ts

# 只跑名称包含指定子串的场景组（大小写不敏感）
node scripts/e2e-check.ts task-marker-in-existing-task
```

脚本读取的环境变量（定义在 `scripts/e2e-check.ts` 顶部）：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `EDGE_PATH` | `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe` | 本机 Microsoft Edge 可执行文件路径 |
| `LULLQUILL_URL` | `http://127.0.0.1:1420/` | 被测试的 Vite 开发服务器地址 |

```powershell
$env:EDGE_PATH = 'D:\Apps\Edge\Application\msedge.exe'
$env:LULLQUILL_URL = 'http://127.0.0.1:1420/'
node scripts/e2e-check.ts
```

E2E 截图、失败截图与 `e2e-report.json` 写入 `scripts/screenshots/`，该目录已被忽略，不要提交。浏览器预览不具备原生文件对话框、窗口控制、asset protocol 本地图片或真实关闭拦截能力；涉及 Rust 外壳、打包配置或原生交互的改动，请先 `npm run build` 再运行 `cargo run --manifest-path src-tauri/Cargo.toml`，并按 [`docs/TESTING.md`](docs/TESTING.md) 的手工清单在真实程序中验证。发布前由维护者用 release 构建复核。

## UI 与品牌改动

界面、交互或品牌视觉改动请在 PR 中附上**改动前 / 改动后**截图（或短录屏说明），并注明测试的窗口尺寸（例如 1180×800、760×640）与是否开启减少动态效果。截图前请清除个人路径、真实文档内容、邮箱与其他隐私信息；不要用本地临时截图覆盖 `docs/screenshots/` 中的正式品牌截图，除非该 PR 的目的就是更新文档截图并已说明来源。

## Pull Request 检查清单

- [ ] 改动聚焦单一目的，已说明“改了什么、为什么改、如何验证”，并关联相关 Issue。
- [ ] 已阅读并遵守 [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md)。
- [ ] 已在本地运行并通过 `npm run build`、`npm test`、`cargo test --manifest-path src-tauri/Cargo.toml --locked`（或在 PR 中说明无法运行的原因）。
- [ ] 涉及编辑器交互时已运行相关 E2E 场景；涉及原生能力时已说明真实桌面程序或 release 的手工验证结果。
- [ ] 新增或修复的行为有对应测试或说明未添加测试的原因。
- [ ] 已按需更新文档、快捷键表、关于对话框版本号或 `CHANGELOG.md` 的 `[Unreleased]`。
- [ ] UI / 品牌改动已附前后截图，且截图中没有个人隐私。
- [ ] 未提交任何 secrets、token、证书、个人邮箱、本机绝对路径或真实私人文档内容。
- [ ] 未提交构建产物（`dist/`、`src-tauri/target/`、`release/`、`scripts/screenshots/` 等）；只提交源代码、测试与有意的文档资源。

## 许可证

除非你明确另行声明，你提交的贡献将按本项目的 [MIT License](LICENSE) 授权。请只提交你有权贡献的内容，并保留第三方代码原有的许可声明。
