---
layout: home
title: 落笔无声
hero:
  name: Lullquill
  text: 落笔无声
  tagline: 本地优先、轻量、所见即所得的 Markdown 编辑器。三套令牌化主题，原生 Rust 文本引擎与原子保存，让写作保持安静、跟手、可靠。
  image:
    src: /screenshots/overview.png
    alt: Lullquill 默认浅色主题的欢迎页
  actions:
    - theme: brand
      text: 开始使用
      link: /guide/
    - theme: alt
      text: 下载 Windows 版
      link: https://github.com/Blackn-L/Lullquill/releases/latest
    - theme: alt
      text: GitHub 仓库
      link: https://github.com/Blackn-L/Lullquill
features:
  - icon: ✍️
    title: 所见即所得
    details: 直接书写 Markdown，标题、强调、任务、引用、代码高亮、GFM 表格与图片在同一张纸面上实时排版；支持 Markdown 粘贴解析与双向源模式。
  - icon: 🎨
    title: 三套完整主题
    details: GitHub 浅色、GitHub 深色与暖纸。原始色板、113 项语义令牌与 Tailwind / shadcn 映射分层，正文、代码高亮、菜单、对话框、懒加载浮层与 Toast 一同切换。
  - icon: ⚡
    title: 为长文保留跟手
    details: 修订号与不可变节点指纹即时跟踪未保存状态，不再逐键序列化全文；字数、大纲与源码分析去抖后由 TypeScript 或 Rust 原生引擎一次计算。
  - icon: 🛡️
    title: 写入可靠
    details: 保存先写同目录临时文件、落盘后原子替换；失败清理临时文件并保留原稿。UTF-8 / UTF-16 严格解码，外部链接白名单与最小权限边界。
  - icon: 🧩
    title: 可扩展的组件基础
    details: 对话框、表单、主题菜单与 Toast 由 shadcn/ui（Radix）驱动，全部消费自有主题令牌；新增主题或通用控件都有清晰入口。
  - icon: 🌿
    title: 本地优先
    details: 标准 Markdown 文件留在本机，无账号、无遥测、无云同步。内置搜索与键盘导航，尊重系统“减少动态效果”偏好。
---

## 看看不同光线下的 Lullquill

| GitHub 浅色（默认） | GitHub 深色 |
| --- | --- |
| ![GitHub 浅色主题](/screenshots/overview.png) | ![GitHub 深色主题的代码块、表格与大纲](/screenshots/github-dark.png) |
| **暖纸（Paper）** | **大纲、代码与表格** |
| ![暖纸主题](/screenshots/paper.png) | ![浅色主题下的大纲、代码与表格](/screenshots/outline.png) |

## 从这里继续

- 第一次使用：阅读[快速开始](/guide/)。
- 想了解每个快捷键与编辑技巧：查看[编辑与快捷键](/guide/editing)。
- 想换主题或设计新主题：查看[主题与界面](/guide/themes)。
- 关心文件安全、未保存判定与原子写：阅读[文件与可靠性](/guide/files)。
- 了解各平台现状与扩展方向：查看[平台与边界](/guide/platforms)及[架构](/ARCHITECTURE)。
