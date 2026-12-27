import type { IconName } from '../lib/icons';

export type MenuId = 'file' | 'edit' | 'paragraph' | 'format' | 'view' | 'help';

export interface MenuItemDef {
  kind: 'item' | 'separator';
  id?: string;
  label?: string;
  shortcut?: string;
  icon?: IconName;
  /** Paragraph and format commands are unavailable while editing source. */
  richOnly?: boolean;
  /** Checkable items report their state through aria-checked. */
  checkable?: boolean;
}

export interface MenuDef {
  id: MenuId;
  label: string;
  items: MenuItemDef[];
}

const separator: MenuItemDef = { kind: 'separator' };

export const MENUS: MenuDef[] = [
  {
    id: 'file',
    label: '文件',
    items: [
      { kind: 'item', id: 'file.new', label: '新建标签页', shortcut: 'Ctrl+N', icon: 'filePlus' },
      { kind: 'item', id: 'file.open', label: '打开…', shortcut: 'Ctrl+O', icon: 'folderOpen' },
      { kind: 'item', id: 'file.recent', label: '快速打开…', shortcut: 'Ctrl+Shift+O', icon: 'folderOpen' },
      { kind: 'item', id: 'file.reopenClosed', label: '重开关闭的文档', shortcut: 'Ctrl+Shift+T' },
      separator,
      { kind: 'item', id: 'file.save', label: '保存', shortcut: 'Ctrl+S', icon: 'save' },
      { kind: 'item', id: 'file.saveAs', label: '另存为…', shortcut: 'Ctrl+Shift+S', icon: 'saveAs' },
      { kind: 'item', id: 'file.versions', label: '版本历史…' },
      separator,
      { kind: 'item', id: 'file.exportPdf', label: '导出 PDF…', icon: 'exportFile' },
      { kind: 'item', id: 'file.exportHtml', label: '导出 HTML…', icon: 'exportFile' },
      { kind: 'item', id: 'file.exportCards', label: '导出图文…', icon: 'image' },
      { kind: 'item', id: 'file.exportQuote', label: '生成摘录卡片…', icon: 'quote' },
      { kind: 'item', id: 'file.print', label: '打印…', shortcut: 'Ctrl+P', icon: 'print' },
      separator,
      { kind: 'item', id: 'file.quit', label: '退出', shortcut: 'Ctrl+Q', icon: 'quit' },
    ],
  },
  {
    id: 'edit',
    label: '编辑',
    items: [
      { kind: 'item', id: 'edit.undo', label: '撤销', shortcut: 'Ctrl+Z', icon: 'undo' },
      { kind: 'item', id: 'edit.redo', label: '重做', shortcut: 'Ctrl+Y', icon: 'redo' },
      separator,
      { kind: 'item', id: 'edit.find', label: '查找…', shortcut: 'Ctrl+F' },
      { kind: 'item', id: 'edit.replace', label: '替换…', shortcut: 'Ctrl+H' },
      separator,
      { kind: 'item', id: 'edit.cut', label: '剪切', shortcut: 'Ctrl+X', icon: 'cut' },
      { kind: 'item', id: 'edit.copy', label: '复制', shortcut: 'Ctrl+C', icon: 'copy' },
      { kind: 'item', id: 'edit.copyRich', label: '复制为富文本', icon: 'copy' },
      { kind: 'item', id: 'edit.paste', label: '粘贴', shortcut: 'Ctrl+V', icon: 'paste' },
      { kind: 'item', id: 'edit.pastePlain', label: '粘贴为纯文本', shortcut: 'Ctrl+Shift+V' },
      { kind: 'item', id: 'edit.selectAll', label: '全选', shortcut: 'Ctrl+A', icon: 'selectAll' },
    ],
  },
  {
    id: 'paragraph',
    label: '段落',
    items: [
      { kind: 'item', id: 'paragraph.paragraph', label: '正文', shortcut: 'Ctrl+0', icon: 'paragraph', richOnly: true },
      separator,
      { kind: 'item', id: 'paragraph.h1', label: '一级标题', shortcut: 'Ctrl+1', icon: 'heading1', richOnly: true },
      { kind: 'item', id: 'paragraph.h2', label: '二级标题', shortcut: 'Ctrl+2', icon: 'heading2', richOnly: true },
      { kind: 'item', id: 'paragraph.h3', label: '三级标题', shortcut: 'Ctrl+3', icon: 'heading3', richOnly: true },
      { kind: 'item', id: 'paragraph.h4', label: '四级标题', shortcut: 'Ctrl+4', icon: 'heading4', richOnly: true },
      { kind: 'item', id: 'paragraph.h5', label: '五级标题', shortcut: 'Ctrl+5', icon: 'heading5', richOnly: true },
      { kind: 'item', id: 'paragraph.h6', label: '六级标题', shortcut: 'Ctrl+6', icon: 'heading6', richOnly: true },
      separator,
      { kind: 'item', id: 'paragraph.quote', label: '引用', shortcut: 'Ctrl+Shift+Q', icon: 'quote', richOnly: true },
      { kind: 'item', id: 'paragraph.codeBlock', label: '代码块', shortcut: 'Ctrl+Shift+K', icon: 'codeBlock', richOnly: true },
      { kind: 'item', id: 'paragraph.orderedList', label: '有序列表', shortcut: 'Ctrl+Shift+[', icon: 'orderedList', richOnly: true },
      { kind: 'item', id: 'paragraph.bulletList', label: '无序列表', shortcut: 'Ctrl+Shift+]', icon: 'bulletList', richOnly: true },
      { kind: 'item', id: 'paragraph.taskList', label: '任务列表', shortcut: 'Ctrl+Shift+X', icon: 'taskList', richOnly: true },
      separator,
      { kind: 'item', id: 'paragraph.toc', label: '目录', richOnly: true },
      { kind: 'item', id: 'paragraph.math', label: '公式块…', richOnly: true },
      { kind: 'item', id: 'paragraph.mermaid', label: 'Mermaid 图表', richOnly: true },
      { kind: 'item', id: 'paragraph.table', label: '表格', shortcut: 'Ctrl+T', icon: 'table', richOnly: true },
      separator,
      { kind: 'item', id: 'paragraph.hr', label: '水平分隔线', shortcut: '---', icon: 'minus', richOnly: true },
    ],
  },
  {
    id: 'format',
    label: '格式',
    items: [
      { kind: 'item', id: 'format.bold', label: '加粗', shortcut: 'Ctrl+B', icon: 'bold', richOnly: true },
      { kind: 'item', id: 'format.italic', label: '斜体', shortcut: 'Ctrl+I', icon: 'italic', richOnly: true },
      { kind: 'item', id: 'format.strike', label: '删除线', shortcut: 'Alt+Shift+5', icon: 'strike', richOnly: true },
      { kind: 'item', id: 'format.math', label: '行内公式…', richOnly: true },
      { kind: 'item', id: 'format.code', label: '行内代码', shortcut: 'Ctrl+E', icon: 'inlineCode', richOnly: true },
      separator,
      { kind: 'item', id: 'format.link', label: '超链接…', shortcut: 'Ctrl+K', icon: 'link', richOnly: true },
      { kind: 'item', id: 'format.image', label: '图片…', shortcut: 'Ctrl+Shift+I', icon: 'image', richOnly: true },
      separator,
      { kind: 'item', id: 'format.assets', label: '图片资源…' },
      { kind: 'item', id: 'format.chinese', label: '中文自动排版…' },
      separator,
      { kind: 'item', id: 'format.clear', label: '清除格式', icon: 'clearFormat', richOnly: true },
    ],
  },
  {
    id: 'view',
    label: '视图',
    items: [
      { kind: 'item', id: 'view.outline', label: '大纲', shortcut: 'Ctrl+Shift+L', icon: 'outline', checkable: true },
      { kind: 'item', id: 'view.source', label: '源代码模式', shortcut: 'Ctrl+/', icon: 'source', checkable: true },
      { kind: 'item', id: 'view.focus', label: '专注写作', shortcut: 'Ctrl+Shift+F', icon: 'focus', checkable: true },
      { kind: 'item', id: 'view.typewriter', label: '打字机模式', checkable: true },
      { kind: 'item', id: 'view.showCardExport', label: '显示“导出图文”', checkable: true },
      separator,
      { kind: 'item', id: 'view.back', label: '返回上次位置', shortcut: 'Ctrl+[' },
    ],
  },
  {
    id: 'help',
    label: '帮助',
    items: [
      { kind: 'item', id: 'help.shortcuts', label: '快捷键速查', icon: 'shortcuts' },
      { kind: 'item', id: 'help.updates', label: '检查更新…', icon: 'updates' },
      { kind: 'item', id: 'help.about', label: '关于 Lullquill', icon: 'about' },
    ],
  },
];

export interface ShortcutGroup {
  title: string;
  items: Array<{ label: string; keys: string }>;
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: '文件',
    items: [
      { label: '新建标签页', keys: 'Ctrl+N' },
      { label: '打开', keys: 'Ctrl+O' },
      { label: '快速打开', keys: 'Ctrl+Shift+O' },
      { label: '重开关闭的文档', keys: 'Ctrl+Shift+T' },
      { label: '保存', keys: 'Ctrl+S' },
      { label: '另存为', keys: 'Ctrl+Shift+S' },
      { label: '打印', keys: 'Ctrl+P' },
      { label: '关闭标签页', keys: 'Ctrl+W' },
      { label: '下一个标签页', keys: 'Ctrl+Tab' },
      { label: '上一个标签页', keys: 'Ctrl+Shift+Tab' },
      { label: '退出', keys: 'Ctrl+Q' },
    ],
  },
  {
    title: '编辑',
    items: [
      { label: '撤销', keys: 'Ctrl+Z' },
      { label: '重做', keys: 'Ctrl+Y' },
      { label: '查找', keys: 'Ctrl+F' },
      { label: '替换', keys: 'Ctrl+H' },
      { label: '查找栏切换正则表达式', keys: 'Alt+R' },
      { label: '剪切', keys: 'Ctrl+X' },
      { label: '复制', keys: 'Ctrl+C' },
      { label: '粘贴', keys: 'Ctrl+V' },
      { label: '粘贴为纯文本', keys: 'Ctrl+Shift+V' },
      { label: '全选', keys: 'Ctrl+A' },
    ],
  },
  {
    title: '段落',
    items: [
      { label: '正文', keys: 'Ctrl+0' },
      { label: '一级标题', keys: 'Ctrl+1' },
      { label: '二级标题', keys: 'Ctrl+2' },
      { label: '三级标题', keys: 'Ctrl+3' },
      { label: '四级标题', keys: 'Ctrl+4' },
      { label: '五级标题', keys: 'Ctrl+5' },
      { label: '六级标题', keys: 'Ctrl+6' },
      { label: '引用', keys: 'Ctrl+Shift+Q' },
      { label: '代码块', keys: 'Ctrl+Shift+K' },
      { label: '有序列表', keys: 'Ctrl+Shift+[' },
      { label: '无序列表', keys: 'Ctrl+Shift+]' },
      { label: '任务列表', keys: 'Ctrl+Shift+X' },
      { label: '插入表格', keys: 'Ctrl+T' },
    ],
  },
  {
    title: '格式',
    items: [
      { label: '加粗', keys: 'Ctrl+B' },
      { label: '斜体', keys: 'Ctrl+I' },
      { label: '删除线', keys: 'Alt+Shift+5' },
      { label: '行内代码', keys: 'Ctrl+E' },
      { label: '添加、编辑或打开链接', keys: 'Ctrl+K' },
      { label: '插入图片', keys: 'Ctrl+Shift+I' },
    ],
  },
  {
    title: '视图',
    items: [
      { label: '返回上次位置', keys: 'Ctrl+[' },
      { label: '切换大纲', keys: 'Ctrl+Shift+L' },
      { label: '在大纲中移动同级章节', keys: 'Alt+↑/↓' },
      { label: '打开大纲章节菜单', keys: 'Shift+F10' },
      { label: '源码模式', keys: 'Ctrl+/' },
      { label: '切换专注写作', keys: 'Ctrl+Shift+F' },
      { label: '退出专注写作', keys: 'Esc' },
    ],
  },
  {
    title: '编辑技巧',
    items: [
      { label: '鼠标打开链接', keys: 'Ctrl+单击' },
      { label: '查看选中图片的原图', keys: 'Alt+Enter' },
      { label: '打开表格操作菜单', keys: 'Shift+F10' },
      { label: '移出源码编辑区', keys: 'Esc 再按 Tab' },
      { label: '退出代码块', keys: 'Ctrl+Enter' },
      { label: '任务缩进 / 取消', keys: 'Tab / Shift+Tab' },
    ],
  },
];
