# 主题与界面

## 三套内置主题

| 主题 | 标识 | 气质 |
| --- | --- | --- |
| <span class="lq-swatches"><span class="lq-swatch" style="background:#ffffff"></span><span class="lq-swatch" style="background:#0969da"></span><span class="lq-swatch" style="background:#1f2328"></span></span> **GitHub 浅色**（默认） | `github-light` | 明亮白纸、经典 GitHub 配色 |
| <span class="lq-swatches"><span class="lq-swatch" style="background:#0d1117"></span><span class="lq-swatch" style="background:#388bfd"></span><span class="lq-swatch" style="background:#e6edf3"></span></span> **GitHub 深色** | `github-dark` | 深邃夜色、柔和蓝光，代码语法使用深色配色 |
| <span class="lq-swatches"><span class="lq-swatch" style="background:#faf6ec"></span><span class="lq-swatch" style="background:#a4471f"></span><span class="lq-swatch" style="background:#2b2620"></span></span> **暖纸** | `paper` | Lullquill 自有的米白纸页、赤陶与墨色 |

点击状态栏右侧的主题胶囊（或键盘聚焦后按 Enter / Space）打开菜单，用方向键选择后立即生效并保存到本地存储 `lullquill.theme`。窄屏下主题胶囊收缩为带完整无障碍标签的调色盘图标按钮，仍可打开同一菜单。下次启动在应用绘制前由同源引导脚本恢复主题，同时更新 `color-scheme` 与浏览器/WebView 的 `theme-color`，避免已保存深色或暖纸时先闪默认浅色。无效、过期或损坏的偏好会安全回落到默认主题；本地存储不可用时仅本次会话生效，不报错。

**v0.1.6 开发版**可在主题菜单中选择“跟随系统”。系统切换浅色或深色时，编辑器会自动切换到 GitHub 浅色或 GitHub 深色。手动选择任一主题即可停止跟随。

![三套主题](/screenshots/paper.png)

选中文字后，状态栏的字数区域显示选区统计。点击字数可查看阅读时间和章节统计。表格、代码块的操作菜单可在内容上右击或按 `Shift+F10` 打开，按 `Esc` 收起。

可在“文件 → 导出 PDF…”中单独选择 GitHub 浅色或暖纸。导出 HTML 时，暖纸主题沿用暖纸配色，GitHub 浅色和深色均导出为 GitHub 浅色。[导出图文](/guide/files#导出图文)时可单独选择暖纸、素白或夜读。

## 界面由什么组成

- **应用外壳与文档控制器**：原生 TypeScript + 令牌化 CSS，负责标题栏与窗口控制、中文菜单栏、大纲侧栏、状态栏、源码切换、表格和代码块操作菜单与快捷键。Windows 使用自绘无边框标题栏；macOS 使用原生交通灯与 `⌃/⌥/⇧/⌘` 快捷键显示；Linux 使用原生窗口装饰。这些区域交互强依赖桌面习惯，保留原生实现已足够，无需全量 React 重写。
- **React 岛与 shadcn/ui（Radix），按需加载**：对话框首次打开时才加载；主题菜单在首屏后异步水合；Toast 运行时在浏览器空闲或首次通知时加载。首屏不下载这些非必要浮层代码。
- **同一套令牌驱动全部区域**：正文与标题排版、代码高亮、表格与任务复选框、滚动条、菜单、模态框、遮罩、阴影、Toast 与窗口关闭按钮颜色都来自当前主题，不会只给正文反色。

## 令牌契约

主题定义在 `src/styles/tokens.css`，分三层：

1. **原始色板** `--lq-raw-<theme>-*`：只记录原始颜色、阴影等值，组件不直接消费。
2. **语义令牌** `--lq-*`：每套主题必须定义完全相同的 113 项（v0.1.3 新增 `--lq-shadow-tab`）。涵盖：
   - 表面与文字：画布、常规/抬升/悬停表面、反色表面、文字/弱化/淡色/反色文字；
   - 边框、强调色与交互态、焦点环、选区；
   - 危险、成功、注意、窗口关闭色、Toast 图标色；
   - 输入框、按钮、代码、行内代码、高亮标记、表头/选中单元格、滚动条；
   - 语法高亮：注释、关键字、字符串、数字、函数、类型、变量、标签、元信息、标点、新增/删除配色；
   - 阴影（含活动标签抬升 `--lq-shadow-tab`）、遮罩、编辑器与源码字体排版度量。
3. **工具映射**：`src/index.css` 使用 Tailwind CSS 4 的 `@theme inline` 把语义令牌映射为 `bg-background`、`text-foreground`、`bg-popover`、`bg-primary` 等 shadcn 槽位与 `lq-*` 工具类。`inline` 保留 `var()` 引用，切换主题无需重建 CSS。

`src/lib/theme-store.ts` 是无框架的主题注册表与运行时：`THEMES`、`REQUIRED_THEME_TOKENS`、`applyTheme`、`setTheme`、`initTheme` 以及安全存储读写；`src/lib/themes.ts` 保留原有桶导出，`src/lib/use-theme.ts` 提供 React `useTheme`。

## 标签栏与关于页（v0.1.3）

- 标签栏高 38px，活动标签是 8px 圆角的哑光中性画布胶囊：静止时没有饱和蓝色顶线或强调色内阴影，只以 `--lq-shadow-tab`（浅色/深色/暖纸各自定义的低透明度外阴影）从标签条上抬升；非活动标签透明，悬停使用中性表面。键盘聚焦的活动标签绘制“1px 画布隔层 + 实心 `--lq-focus-ring`”的两层内嵌环，非活动标签也保留实色焦点轮廓；关闭按钮、脏点、溢出滚动与 ARIA 不变。标签视口额外向外扩出 3px 阴影绘制区，负外边距抵消布局占位。
- 标签栏右侧的同目录文件夹胶囊沿用非活动标签的克制节奏（透明底、弱化文字、悬停中性底），打开的是 Radix 下拉菜单；当前活动条目只用中性 `surface-hover` 与 ✓ 区分，未保存圆点取 `--lq-attention` 琥珀色。它消费同一套语义令牌，因此无需为三套主题分别写颜色。
- “帮助 → 关于 Lullquill”新增 GitHub 仓库入口，卡片使用 `--lq-accent-tint`/`--lq-text` 等语义令牌，悬停、按下与 `focus-visible` 轮廓在深浅主题中保持一致；图标为装饰性（`aria-hidden`），可访问名称说明点击后会打开 GitHub 仓库。该卡片只是应用内入口，不嵌入或托管任何网页。

## 新增一套内置主题

1. 在 `src/styles/tokens.css` 添加 `[data-theme='your-theme']` 块，先定义原始色板，再把全部语义令牌映射到该色板；设置正确的 `color-scheme`。
2. 在 `src/lib/theme-store.ts` 的 `THEMES` 与 `THEME_IDS` 注册标识、中文标签、描述、明暗类型、`themeColor` 与三枚预览色。
3. 运行 `npm test`。`tests/theme.test.ts` 会验证所有主题的令牌集合完全一致、`var()` 引用可解析、关键文字/背景对比度、元数据与持久化/回退行为。
4. 运行 `npm run build` 与浏览器 E2E，并至少在 1180×800 与 640px 窄屏检查正文、代码、表格、菜单、对话框、Toast 的可读性。

## 新增通用控件

优先从 shadcn/ui 添加组件到 `src/components/ui/`，然后：

- 只使用语义工具类或 `--lq-*` 令牌，不写死具体主题颜色；
- 保持主题切换时自动变化，不读取当前主题名做条件分支；
- 交互可键盘操作、焦点可见，并尊重 `prefers-reduced-motion`；
- 不向渲染层注入未净化的 Markdown HTML，也不放宽 Tauri CSP。

下一步：[文件与可靠性](/guide/files) · [平台与边界](/guide/platforms)
