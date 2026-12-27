import { defineConfig } from 'vitepress'

const repository = 'https://github.com/Blackn-L/Lullquill'
const releases = `${repository}/releases/latest`

export default defineConfig({
  title: 'Lullquill',
  titleTemplate: ':title · Lullquill',
  description: '落笔无声。Lullquill 是一款本地优先、轻量、所见即所得的 Markdown 编辑器。',
  lang: 'zh-CN',
  base: '/Lullquill/',
  head: [
    ['link', { rel: 'icon', href: '/Lullquill/favicon.svg', type: 'image/svg+xml' }],
    ['meta', { name: 'theme-color', content: '#ffffff' }],
  ],
  // The long-form engineering manuals intentionally link to repository files
  // outside docs/ (SECURITY.md, CONTRIBUTING.md, …). Keep those links as
  // written instead of failing the docs build on paths VitePress does not own.
  ignoreDeadLinks: true,
  markdown: {
    shikiSetup(shiki) {
      // Match the editor's GitHub palette for comments, operators and list markers.
      for (const name of shiki.getLoadedThemes()) {
        const theme = shiki.getTheme(name)
        theme.colorReplacements ??= {}
        theme.colorReplacements['#6a737d'] = theme.type === 'dark' ? '#8b949e' : '#59636e'
        if (theme.type === 'light') {
          theme.colorReplacements['#d73a49'] = '#cf222e'
          theme.colorReplacements['#e36209'] = '#953800'
        }
      }
    },
  },
  themeConfig: {
    logo: '/favicon.svg',
    siteTitle: 'Lullquill',
    nav: [
      { text: '使用指南', link: '/guide/', activeMatch: '/guide/' },
      { text: '视频介绍', link: '/videos' },
      { text: '架构', link: '/ARCHITECTURE' },
      { text: '测试', link: '/TESTING' },
      { text: '发布', link: '/RELEASE' },
      { text: '下载', link: releases },
    ],
    sidebar: [
      {
        text: '使用指南',
        items: [
          { text: '快速开始', link: '/guide/' },
          { text: '编辑与快捷键', link: '/guide/editing' },
          { text: '主题与界面', link: '/guide/themes' },
          { text: '文件与可靠性', link: '/guide/files' },
          { text: '平台与边界', link: '/guide/platforms' },
        ],
      },
      {
        text: '工程文档',
        items: [
          { text: '架构与扩展', link: '/ARCHITECTURE' },
          { text: '测试指南', link: '/TESTING' },
          { text: '发布手册', link: '/RELEASE' },
          { text: '路线图', link: `${repository}/blob/main/ROADMAP.md` },
          { text: '变更记录', link: `${repository}/blob/main/CHANGELOG.md` },
        ],
      },
      {
        text: '参与项目',
        items: [
          { text: '贡献指南', link: `${repository}/blob/main/CONTRIBUTING.md` },
          { text: '安全策略', link: `${repository}/blob/main/SECURITY.md` },
          { text: '开源许可', link: `${repository}/blob/main/LICENSE` },
        ],
      },
    ],
    socialLinks: [{ icon: 'github', link: repository }],
    search: {
      provider: 'local',
      options: {
        miniSearch: {
          options: {
            tokenize: (text: string) => Array.from(
              new Intl.Segmenter('zh', { granularity: 'word' }).segment(text),
            ).filter(part => part.isWordLike).map(part => part.segment),
          },
        },
        translations: {
          button: { buttonText: '搜索文档', buttonAriaLabel: '搜索文档 ⌘K / Ctrl+K' },
          modal: {
            displayDetails: '显示详细结果',
            resetButtonTitle: '清除搜索',
            backButtonTitle: '关闭搜索',
            noResultsText: '没有找到结果',
            footer: {
              selectText: '选择', selectKeyAriaLabel: '回车键',
              navigateText: '切换', navigateUpKeyAriaLabel: '上方向键',
              navigateDownKeyAriaLabel: '下方向键', closeText: '关闭', closeKeyAriaLabel: '退出键',
            },
          },
        },
      },
    },
    outline: { level: [2, 3], label: '本页目录' },
    docFooter: { prev: '上一篇', next: '下一篇' },
    returnToTopLabel: '回到顶部',
    sidebarMenuLabel: '菜单',
    darkModeSwitchLabel: '外观',
    lightModeSwitchTitle: '切换至浅色模式',
    darkModeSwitchTitle: '切换至深色模式',
    langMenuLabel: '语言',
    footer: {
      message: '以 MIT License 开源 · 落笔无声',
      copyright: 'Copyright © 2026 Lullquill Contributors',
    },
    notFound: {
      title: '页面未找到',
      quote: '这一页还没有写下。',
      linkLabel: '回到使用指南',
      linkText: '回到使用指南',
    },
  },
})
