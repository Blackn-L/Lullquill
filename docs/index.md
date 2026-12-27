---
layout: home
title: 落笔无声
hero:
  name: Lullquill
  text: 落笔无声
  tagline: 一款轻量的 Markdown 编辑器。边写边看排版，文件保存在本机。
  image:
    light: /screenshots/overview.png
    dark: /screenshots/github-dark.png
    alt: Lullquill 编辑器中的 Markdown 排版
  actions:
    - theme: brand
      text: 开始使用
      link: /guide/
    - theme: alt
      text: 视频介绍
      link: /videos
    - theme: alt
      text: 下载桌面版
      link: https://github.com/Blackn-L/Lullquill/releases/latest
---

<script setup>
import { useData, withBase } from 'vitepress'

const { isDark } = useData()
const lightImage = withBase('/screenshots/overview.png')
const darkImage = withBase('/screenshots/github-dark.png')
const paperImage = withBase('/screenshots/paper.png')
const outlineImage = withBase('/screenshots/outline.png')
</script>

<nav class="lq-guide-links" aria-label="使用指南">

[编辑与快捷键](/guide/editing)
[主题与界面](/guide/themes)
[保存与恢复](/guide/files)
[平台支持](/guide/platforms)
[架构与扩展](/ARCHITECTURE)

</nav>

## 编辑示例

<div class="lq-examples">
  <figure v-if="isDark">
    <a :href="lightImage">
      <img :src="lightImage" width="1180" height="800" loading="lazy" decoding="async" alt="GitHub 浅色主题下的欢迎页，包含标题、引用和任务清单">
    </a>
    <figcaption>用标题和引用组织正文</figcaption>
  </figure>
  <figure v-else>
    <a :href="darkImage">
      <img :src="darkImage" width="1180" height="800" loading="lazy" decoding="async" alt="GitHub 深色主题下的 Rust 代码块和快捷键表格">
    </a>
    <figcaption>查看代码的语法高亮</figcaption>
  </figure>
  <figure>
    <a :href="paperImage">
      <img :src="paperImage" width="1180" height="800" loading="lazy" decoding="async" alt="暖纸主题下的任务清单，前两项已勾选">
    </a>
    <figcaption>用任务清单记录进度</figcaption>
  </figure>
  <figure>
    <a :href="outlineImage">
      <img :src="outlineImage" width="1180" height="800" loading="lazy" decoding="async" alt="左侧大纲选中“为代码而生”，右侧显示对应章节">
    </a>
    <figcaption>从大纲跳转到章节</figcaption>
  </figure>
</div>
