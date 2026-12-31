# Lullquill

**Quiet by design.**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml)
[![Rust + Tauri](https://img.shields.io/badge/Rust%20%2B%20Tauri-2.13-000000?logo=rust&logoColor=white)](https://www.tauri.app/)

English | [简体中文](README.md)

Lullquill (**Lull** + **Quill**) is a quiet sheet of paper for your words: a local-first, lightweight, WYSIWYG Markdown editor. There is no source/preview split, no account, no cloud sync, and no pop-up noise. Type Markdown directly in the document and the syntax becomes typeset content as you go.

The desktop shell is built with **Rust and Tauri 2.13**; the editing core is **TypeScript with TipTap 3 / ProseMirror**. The interface uses **React 19 + shadcn/ui (Radix) + Tailwind CSS 4** as its reusable component foundation, driven by our own three-layer theme tokens. Three complete themes ship built in: **GitHub Light, GitHub Dark, and warm `paper`**. Rust also owns native text analysis, debounced word counts and source outline, and asynchronous atomic file I/O.

Read the [Lullquill documentation](https://blackn-l.github.io/Lullquill/) (Chinese) or browse [GitHub Releases](https://github.com/Blackn-L/Lullquill/releases/latest).

[32-second overview](https://blackn-l.github.io/Lullquill/videos.html) · [Chinese typography](https://blackn-l.github.io/Lullquill/videos.html#typography) · [Reordering sections](https://blackn-l.github.io/Lullquill/videos.html#outline) · [Image and quote cards](https://blackn-l.github.io/Lullquill/videos.html#cards) (videos in Chinese)

![Lullquill in the default light theme](docs/screenshots/overview.png)

> [!NOTE]
> **v0.1.10** adds a draggable outline width and fixes links around images, inline code, and pasting: text copied from Office is inserted as text instead of an image. [Changelog](CHANGELOG.md)

## Why Lullquill

- **What you see is what you write.** Headings, emphasis, lists, tasks, quotes, code blocks, tables, and images live on the same page. No switching back and forth to a preview.
- **Quiet, with more than one light.** Three complete token-driven themes, a single writing column, restrained motion, and respect for the system's reduced-motion preference.
- **Local first, reliable writes.** Files stay ordinary `.md` documents. Opening, editing, and saving happen on your machine, and saves use atomic replacement so a failure never truncates your draft.
- **Responsive on long documents.** Revision numbers and immutable-node fingerprints keep dirty state instant; derived statistics are debounced; native hot paths run in Rust on a blocking pool.
- **Extension seams built in.** Themes follow one complete contract, generic controls come from shadcn/ui, native work is isolated behind a typed bridge, and the desktop chrome is independent from the document controller.

## Features

### Image, link, and paste fixes in v0.1.10

- **Outline width.** Drag the divider on the right edge of the open outline to resize it; double-click to restore the default. The width lasts for the current window session only.
- **Images and links.** Images can sit inline with text and stay editable, and "save with images" no longer fails. Editing a link around an image changes only the link, and inline code can be combined with links and emphasis.
- **Pasting.** Text copied from PowerPoint, Word, or Excel is inserted as editable text instead of an image preview or a "save first" prompt. Hidden content is removed from pasted web HTML.
- **Hard breaks and export.** A paragraph that holds only hard breaks is saved as `<br>`, and leading or trailing hard breaks survive a save. Exported Mermaid diagrams get an opaque white background.

### Editing and saving fixes in v0.1.9

- **Text in angle brackets.** Edit names such as `<Data>` and `<字段名>` directly. The brackets survive a save, and a table can start on the very next line.
- **Source protection.** Code samples, prices, and URLs after thematic breaks trigger fewer warnings. If conversion would drop a table cell or a link around an image, Lullquill opens the source or pastes the original text.
- **Reopening documents.** Saved documents retain indented code fences, backticks inside code samples, line breaks inside headings, and headings or lists immediately after a table.

### New in v0.1.8

- **PDF preview.** In **File → Export PDF…**, browse pages, zoom in, and check page breaks as you change paper size, orientation, or margins. The desktop app saves the PDF you previewed. Press `Esc` to return to the editor.
- **One desktop window.** Launching Lullquill again brings the existing window forward. Each new file gets a tab. Reopening a file selects its tab and keeps your unsaved edits.
- **Windows printing.** Both `Ctrl+P` and the system print dialog now print the full document across pages, without the editor UI.
- **Markdown editing.** Equivalent changes to list markers, heading syntax, and table spacing trigger fewer unnecessary switches to source mode. The editor keeps the source when conversion could lose content such as a link around an image.

### New in v0.1.7

- **Current-folder file actions:** click the directory name in the folder menu to open the folder in the system file manager. Each file row’s `…` menu (or right-click menu) offers **Rename…** (`F2`), **Copy File Path**, and **Open File Location**. Renames are atomic within the same folder and never overwrite an existing file.
- **H1-based filenames for new documents:** saving a new unsaved document pre-fills the Save dialog with the first level-1 heading (`# …`), stripped of Markdown markers and invalid filename characters. If no usable H1 exists, it proposes `未命名.md`. Save As on an existing file keeps its current filename.
- **Responsive wide-screen reading column:** the editor keeps its 860px laptop measure and expands on wider windows, reaching 1120px at 2K full screen while remaining centered when the outline is open.
- **Source-mode reading position fix:** switching from a scrolled document to source no longer jumps toward the end of the file, including documents that start with `[!NOTE]` alerts or HTML entities. Cursor, selection, and the visible passage stay aligned in both directions.

### New in v0.1.6

- **Help → Check for Updates…** checks GitHub for the latest stable desktop release. Lullquill checks daily by default and shows a dot beside Help when a newer version is available. Choose Download Update, then Update and Restart after signature verification. Lullquill prompts you about unsaved documents before restarting. You can also skip a version or disable automatic checks. Install v0.1.6 manually when upgrading from v0.1.5 or earlier.
- **View → Typewriter Mode** keeps the current line centered as you type in either WYSIWYG or source mode. It’s off by default.
- **Edit → Paste as Plain Text** (`Ctrl+Shift+V`) keeps Markdown markers literal. **Format → Autoformat Chinese Text…** highlights punctuation and spacing changes in the selection or the whole document. Choose which paragraphs to update, then apply the changes in one undoable edit.
- Collapse or expand the outline, or expand to a specific heading level. Right-click a heading or focus it and press `Shift+F10` to copy its link, copy the section as Markdown, move it among siblings, or delete it. Drag a heading or press `Alt+↑/↓` to move it with its subsections.
- **File → Export as Images…** offers Classic, Magazine, Notes, and Minimal layouts. Choose a separate cover template, title, subtitle, and author. Click paragraphs to adjust page breaks and thumbnails to jump between pages. **Copy This Page** puts a full-resolution PNG on the clipboard.
- Select text and choose **File → Generate Quote Card…**. You can add a source under **More Settings**. **View → Show “Export as Images”** controls both menu entries.
- Image exports and quote cards remember their last layout and image format separately on this device. Under **More Settings**, save, apply, or delete custom templates. Only custom templates can remember the **Add Cover** toggle. Both preferences and templates exclude document text and manual page breaks. Settings stay out of the Markdown file.
- In the image viewer, scroll to zoom and drag to pan. Press `F` to fit the image to the window or `0` to return to 100%. In the status bar’s theme menu, choose **Follow System** to switch automatically between GitHub Light and GitHub Dark.

### New in v0.1.5

- **PDF export and printing.** Use **File → Export PDF…** to choose paper size, orientation, margins, and theme, and toggle page numbers, syntax highlighting, and images. For direct printing, choose **File → Print…** (`Ctrl+P`).
- **File → Export HTML…** bundles the document, styles, and supported images into a single offline HTML file. Desktop builds use a native save dialog for both PDF and HTML. In browser preview, save as PDF from the print dialog or download the HTML file directly.
- **File → Export as Images…** turns your draft into pages or a single tall image, each 1080 px wide. The preview defaults to your selection, if any. You can switch to the full document, browse the pages, and save one or all as PNG or JPEG. The menu item is visible by default. Toggle it under **View → Show “Export as Images”**. Lullquill saves this preference locally. [Page breaks and covers (Chinese)](docs/guide/files.md#导出图文)
- **Edit → Copy as Rich Text** copies the selection or, if nothing is selected, the whole document. It also supplies plain text. Source mode renders the Markdown first.
- **Drag to open.** Drop one or more `.md`, `.markdown`, `.mdown`, `.mkd`, or `.txt` files into the desktop window. Files already open reuse their tabs. If you drop documents and images together, only the documents open.
- **Current-folder documents.** After saving a document, click the folder at the end of the tab strip. Type part of a filename or extension and press `Enter` to open the first match; click the folder name to open the containing folder, and use the row `…` menu (or right-click) to rename, copy the file path, or open its location.
- **View → Focus Mode** (`Ctrl+Shift+F`) temporarily hides the menu bar, tab strip, outline, and status bar. Press `Esc` or click **Exit Focus Mode** to return.
- The filename and unsaved marker appear on the tab, moving to the title bar in Focus Mode. Switching to or from source mode keeps the caret, selection, and reading position where possible.
- Standalone images scale down to fit the editor. Double-click an image or select it and press `Alt+Enter` to view it at its original size.

**Switching documents and following links**

- **File → Quick Open…** combines recent files, open tabs, and files in the current folder. Search by filename, path, or a heading in the current document. Use the arrow keys and press `Enter`. Removing a recent entry or clearing the list also removes the associated reading positions and reopen records.
- **File → Reopen Closed Document** reads a file closed in this session from disk. For documents closed with all changes saved, Lullquill tries to restore the reading position or find the same section if the file changed. Cached rich-text tabs retain their own undo and redo history.
- `Ctrl`-click a link such as `#setup` or `guide.md#setup` to jump to a heading here or in another document. Use **View → Back to Previous Position** to return.

**Writing and formatting**

- Lullquill preserves recognized YAML front matter, footnotes, reference definitions, HTML comments, and `<details>` blocks. Click a footnote marker to jump between the reference and definition. Use `Ctrl+/` to edit the source. Lullquill stays in source mode if it detects that rendering would rewrite this syntax.
- Select text to see selection counts in the status bar. Click the count for totals, section counts, and estimated reading time. The find bar supports regular expressions, capture groups, and a replacement preview for the current match.
- Paste plain tab-separated values (TSV) to create or fill a table. Right-click a cell to move rows or columns and set column alignment. Right-click a code block to copy code without fences, change the language, or wrap long lines.
- Use **Format → Inline Math…** or **Paragraph → Math Block…** for LaTeX. **Paragraph → Mermaid Diagram** inserts an editable example. Both render offline for preview, printing, and export.

**Saving and sharing**

- When saving a new unsaved document, the file dialog suggests the first level-1 heading as the filename, cleaned of Markdown markers and invalid characters. Without a usable H1 it proposes `未命名.md`; Save As on an existing file keeps the current filename.
- When saving to another folder, choose **Save with Images** to copy referenced local images and update paths in the copy. **Format → Image Assets…** can locate missing images and restore files from the trash.
- **File → Version History…** lets you compare versions, copy the original text, or restore a version as a new draft. For external conflicts, choose **View Differences** to compare the file on disk before reloading, overwriting, or saving a copy.
- Insert a table of contents with **Paragraph → Table of Contents** or `[TOC]` on its own line. HTML includes clickable entries. PDF offers an **Include Table of Contents** option. Printing and PDF export allow long code blocks to span pages and try to repeat table headers and keep rows together. A notice reports how many images could not be embedded.

### WYSIWYG editing

- Type Markdown directly and see it rendered in place:
  - `# ` through `###### ` create headings 1–6; horizontal-rule syntax such as `---` inserts a divider.
  - `**bold**`, `*italic*`, `~~strikethrough~~`, `` `inline code` ``, `[text](link)`, and `![alt](image)` become formatted content as you type.
  - `- `, `* `, and `+ ` start bullet lists; `1. ` starts an ordered list; `> ` starts a blockquote; fenced code blocks such as ```` ```rust ```` get syntax highlighting.
  - Task lists accept `- [ ] `, `1. [x] `, and nested lists. Inside an existing task item, typing `[ ] ` or `[x] ` toggles only that item's state. Clicking the checkbox works too.
- Pasting Markdown parses it into rich content, including headings, lists, tasks, quotes, tables, and code blocks. A single line of inline Markdown stays inline inside a paragraph. Rich HTML from web pages keeps its structure; ordinary plain text is left alone.
- GFM tables with column alignment. `Tab` / `Shift+Tab` move between cells. Use the button to the left of the table, right-click a cell, or press `Shift+F10` to add or remove rows or columns, or delete the table.
- Fenced code blocks are highlighted with [lowlight](https://github.com/wooorm/lowlight); syntax colors follow the active theme. `Tab` indents; `Ctrl+Enter` starts a new paragraph after the block.
- Undo/redo, list indent/outdent, clear formatting, and other basic editing commands. Undoing back to the baseline, or toggling a task twice back to its original content, restores the clean “Saved” state exactly.
- The status bar shows word and character counts. Each CJK character counts as one word; a contiguous run of Latin letters or digits counts as one word; punctuation is ignored. Characters count non-whitespace code points. WYSIWYG and source modes share the same rules.

### Themes and interface foundation

- **Three built-in themes:** GitHub Light (default), GitHub Dark, and warm `paper`. Click the status-bar theme pill to switch; the choice is remembered on the next launch. Invalid or corrupt local preferences fall back safely to the default.
- **A three-layer token contract:** `--lq-raw-*` raw palettes → 113 semantic `--lq-*` tokens (canvas/surfaces, text hierarchy, borders, accent/danger/success, focus, forms, editor typography, syntax highlighting, shadows, scrims) → Tailwind/shadcn mapping. Prose, syntax colors, menus, dialogs, outline, status bar, and toasts are all driven by the same tokens; components do not inline theme colors. The active-tab elevation token `--lq-shadow-tab` is defined in all three themes too.
- **Adding a theme means completing the contract:** add one full `[data-theme]` block in `src/styles/tokens.css` and register metadata in `THEMES` in `src/lib/theme-store.ts` (`src/lib/themes.ts` keeps the original barrel export). `tests/theme.test.ts` verifies token completeness, reference resolution, contrast, persistence, and fallback.
- **Accessible overlays:** dialogs, form fields, buttons, the theme picker, and toasts use the shadcn/ui components in `src/components/ui/` (Radix Dialog, DropdownMenu, Sonner). Focus trapping, Escape/backdrop dismissal, focus restoration, and radio menu semantics come from those primitives.
- **Matte tab strip (v0.1.3):** the active tab no longer carries a saturated blue top rail. It is a matte, neutral canvas pill (8px radius; the bar stays 38px tall), lifted only by the new `--lq-shadow-tab` elevation shadow, and keyboard focus still paints a solid semantic focus ring. The scrolling viewport now extends 3px around the pill row so the outer shadow is no longer clipped, while clicks, ARIA, overflow scrolling, and narrow layouts stay unchanged.
- **Restrained desktop interaction:** the borderless title bar, Chinese menus, outline sidebar, source toggle, and table menu remain tailored to desktop habits and fully themed. Motion respects `prefers-reduced-motion`.

### A focused writing workflow

- **Outline sidebar** (`Ctrl+Shift+L`): headings are indented by level and the active section follows the caret or scroll position. Clicking a heading moves the caret and scrolls it near the middle of the viewport. Whether the sidebar is open is stored locally, never written into the document.
- **Source mode** (`Ctrl+/`): switch between rendered content and raw Markdown. Source input immediately updates text and dirty state; counts, outline, and canonicalization refresh together after a short pause. `Tab` inserts two spaces. `Shift+Tab` removes leading indentation. Press `Esc`, then `Tab` or `Shift+Tab` to move focus out of the editor.
- **Links and images:** dialogs add, edit, and remove links, validate schemes, and prefix bare domains. Images accept remote `http(s)` URLs, `data:image/` URIs, or local relative paths resolved against the current document's directory while keeping the original relative path in Markdown.
- Link, image, keyboard-shortcut, and About dialogs; menus support mouse, arrow keys, Enter, Escape, and outside-click dismissal. A single toast shows the latest notice and dismisses automatically.
- **GitHub Star link in About (v0.1.3):** **Help → About Lullquill** now shows the version, brand mark, and a repository link to <https://github.com/Blackn-L/Lullquill> with a “在 GitHub 上为 Lullquill 点个 Star” call to action. On desktop the click goes through the allowlisted `open_external` command to the system default browser; browser preview never falls back to `window.open`, a new tab, or a popup.

### Find and replace, image assets, and multi-document work

- **Find and replace** (`Ctrl+F` / `Ctrl+H`) defaults to literal matching with optional case and whole-word controls. Cycle through matches with `Enter` / `Shift+Enter` or `F3` / `Shift+F3`. Press `Esc` to close. Rich mode searches visible text within a block, inherits compatible formatting at the start of each match, and groups Replace All into one undo step. Source mode searches raw Markdown and uses the native editor’s undo history.
- **Local recovery drafts:** each edit combines a trailing debounce of roughly 1.2 seconds with a hard maximum wait of 5 seconds: after typing pauses, the latest draft is written about 1.2 seconds later, and even continuous typing refreshes a snapshot at least roughly every 5 seconds. Unsaved changes go to a separate recovery store under the app-data `recovery/` directory (one atomically written snapshot per tab; up to 50 MiB of content and 64 MiB serialized). Your original Markdown file is never overwritten by autosave. After an unexpected exit, the next launch prompts for each draft with **restore / discard / dismiss**, showing title, original path, save time, and an excerpt. Restored drafts stay unsaved until saved or explicitly discarded; if the original file is gone, the draft returns as an untitled document. To recover earlier saved text, use **File → Version History…**.
- **External-change detection and conflict-safe saves:** for saved files on desktop, Lullquill compares content fingerprints about every three seconds and when the window gains focus. A clean tab reloads the disk version after an external edit. With unsaved local edits it offers **reload from disk / overwrite disk file / Save As… / Cancel** instead of silently overwriting either version. If the file was deleted or moved externally, local text is kept: a clean tab becomes unsaved, and saving offers **recreate file / Save As… / Cancel**. Every save asks Rust to compare the expected fingerprint and write atomically inside a per-target lock; a mismatch returns the latest disk state without writing.
- **Paste or drop images:** in a saved local document, paste a clipboard bitmap or drag a local image file onto the editor; both insert a document-relative path. Lullquill stores PNG, JPEG, GIF, WebP, or BMP under the sibling `assets/` directory (up to 20 MiB each, checked by magic bytes for the real format), sanitizes names, and never overwrites an existing asset. Works in WYSIWYG and source mode. Unsaved documents and browser preview have no local write basis and show a notice instead. The WebView loads remote images from their URLs.
- **Image asset manager** (**Format → Image assets…**): lists images in `assets/` as **referenced / unreferenced / missing**, with previews and inline rename. Renaming updates exact document references to that asset without changing other assets, links, or code blocks. Cleanup accepts only selected unreferenced files and moves them into `.lullquill-trash/assets/<timestamp>/` under the document directory for later recovery. The existing image dialog still inserts remote URLs, `data:image/`, and local relative paths.
- **Tabs and recent files.** `Ctrl+N` or `+` creates a tab, `Ctrl+W` closes it, and `Ctrl+Tab` / `Ctrl+Shift+Tab` cycle through tabs. Closing or quitting prompts for each unsaved tab. On restart, saved files reload from disk and unsaved work is available through recovery drafts. The recent list stores up to 10 paths locally. Opening the same path switches to the existing tab.
- **Current-folder Markdown quick picker and file actions:** a folder chip at the trailing end of the tab strip is named after the active document's folder; its accessible name and tooltip say `当前目录：<folder>` (current folder), and at narrow widths (≤700px) it collapses to a folder-icon-only button that keeps its full accessible name. Clicking it opens a Radix dropdown that lists regular files directly in the active document's folder only: it never recurses into subfolders and skips symlinks, junctions, and other non-regular entries. Listing is read-only: it never reads file contents or creates/modifies/deletes files. Accepted extensions are `md`, `markdown`, `mdown`, `mkd`, and `txt` (ASCII case-insensitive); files are sorted by Unicode-lowercased name, with the original name breaking case ties. The header shows the folder name, full path, and total (`共 N 篇`). An empty folder shows `共 0 篇`. The footer says `仅显示本层文档` (documents in this folder only). When the current document is the only one and the search field is empty, it says `当前目录没有其他 Markdown 文档`. The active tab has a neutral highlight and ✓, and an open tab with unsaved changes carries an amber dot. Choosing a row opens a new tab, or focuses the existing tab when the file is already open without duplicating it. Clicking the folder name/path opens the containing folder in the system file manager. Each row has a `…` menu (also via right-click; `F2` renames) with **Rename…**, **Copy File Path**, and **Open File Location**. Rename is an explicit atomic no-overwrite operation within the same folder; it requires a supported Markdown extension, rejects symlinks and invalid or reserved names, and uses the protected `.lullquill-keep-*.preserved` staging name for case-only renames. A successful rename updates open tabs, recent files, closed-file history, and recovery drafts. An unsaved document such as the welcome draft only explains that saving enables the list and makes no listing request; loading, empty-folder, and read-error states appear inline without affecting the current document. The desktop commands `list_folder_markdown_files(documentPath)`, `open_document_location(documentPath)`, and `rename_markdown_file(path, newFileName)` run on Rust's `spawn_blocking` pool.

### Local files and reliability

- **PDF preview.** Open **File → Export PDF…** to turn pages and zoom in. The preview updates as you change the layout. The desktop app saves the PDF you previewed. In the browser, check the final page breaks in the print dialog.
- The desktop app uses native open and save dialogs. Find recent files under **File → Quick Open…**. Closing a tab or quitting prompts you to **Save / Don’t Save / Cancel** for each tab with unsaved changes. Canceling or failing to save stops the close operation.
- Reads UTF-8 (with or without BOM) and BOM-marked UTF-16 LE/BE, normalizes line endings to LF, and reports invalid encodings explicitly. Saves as UTF-8 without BOM; appends `.md` when missing; accepts a Markdown file as a startup argument, including Chinese characters and spaces in the path.
- **Atomic saves with conditional writes:** Rust exclusively creates a temporary file beside the target, writes every byte, calls `sync_all`, and atomically renames it over the original. Failures clean up the temporary file and leave the original intact. Normal saves verify expected content fingerprints so external changes are not overwritten directly. Saves and recovery writes are serialized per tab, and reads, writes, and analysis run on a blocking thread pool instead of blocking the window message loop.
- **No whole-document serialization on the edit hot path:** each WYSIWYG edit only re-fingerprints the changed ProseMirror nodes and their ancestors and increments a revision number. It no longer serializes, normalizes, and walks the whole document for counts and outline on every keystroke. Stale asynchronous results are discarded by revision.
- **Native Rust text engine:** on desktop, `pulldown-cmark` extracts visible prose for word counting; source analysis returns counts, outline, and canonical Markdown in one pass without rebuilding a ProseMirror document merely to count. Sources with rich-parser-specific syntax such as raw HTML, `<br>`, autolinks, or empty task markers use the same rich-parser visible text for counts so switching modes keeps the numbers identical. Browser preview and non-Tauri environments use the equivalent TypeScript fallback throughout.
- To open an `http://`, `https://`, or `mailto:` link with the system default app, place the caret in the link, press `Ctrl+K`, and choose **打开链接** (Open link). You can also hold `Ctrl` and click the link.
- **Additive Markdown “Open with” for the Windows installer (v0.1.3):** through `src-tauri/nsis/file-associations.nsh` (`bundle.windows.nsis.installerHooks`), the NSIS installer registers a private `Lullquill.Markdown` ProgID for the current user after installing or upgrading to this version, adds it as an `OpenWithProgids` candidate for `md`, `markdown`, `mdown`, and `mkd`, and registers the `Applications\<executable>.exe` `SupportedTypes`/open command plus per-user `Capabilities`/`RegisteredApplications`, so Explorer's Open with and Windows Settings → Default apps can discover Lullquill. The hook deliberately avoids Tauri's `bundle.fileAssociations`, whose macro overwrites extension default handlers and whose reinstall backup can leave a dangling ProgID after uninstall. It never writes an extension default value or the protected `UserChoice`, never changes the current default app, and does not register `.txt`; uninstall removes only hook-owned keys and values and deletes shared containers only when empty. **The portable zip does not run the installer hook and registers no file associations or Open-with entries.** Local v0.1.4 installers were tested on Windows for registration, in-place upgrades with the app running, reinstallation, and cleanup on uninstall. See the [test guide](docs/TESTING.md).

## Screenshots

All screenshots show the current application: the default light welcome screen, dark theme with outline/code/table, and the warm paper theme.

| GitHub Light (default) | GitHub Dark |
| --- | --- |
| ![Light theme](docs/screenshots/overview.png) | ![Dark theme](docs/screenshots/github-dark.png) |
| Paper | Outline sidebar with code and table |
| ![Paper theme](docs/screenshots/paper.png) | ![Outline sidebar](docs/screenshots/outline.png) |

An optional practice document lives at [`examples/示例文档.md`](examples/示例文档.md).

## Keyboard shortcuts

The table uses Windows and Linux shortcuts. On macOS, use `⌘` for most commands, `⌃` for tab switching, replace, and block quotes, and `⇧⌘Z` for redo. Open **Help → Keyboard Shortcuts** to see the bindings for your platform.

| Area | Shortcuts |
| --- | --- |
| File | `Ctrl+N` New tab · `Ctrl+O` Open · `Ctrl+S` Save · `Ctrl+Shift+S` Save As · `Ctrl+W` Close tab · `Ctrl+Tab` / `Ctrl+Shift+Tab` Next / previous tab · `Ctrl+Q` Quit |
| Edit | `Ctrl+Z` Undo · `Ctrl+Y` Redo · `Ctrl+F` Find · `Ctrl+H` Find and replace · `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+A` Cut / Copy / Paste / Select All |
| Paragraph | `Ctrl+0` Paragraph · `Ctrl+1`…`Ctrl+6` Heading 1–6 · `Ctrl+Shift+Q` Blockquote · `Ctrl+Shift+K` Code block · `Ctrl+Shift+[` Ordered list · `Ctrl+Shift+]` Bullet list · `Ctrl+Shift+X` Task list · `Ctrl+T` Insert a 3×3 table with header |
| Inline format | `Ctrl+B` Bold · `Ctrl+I` Italic · `Alt+Shift+5` Strikethrough · `Ctrl+E` Inline code · `Ctrl+K` Link · `Ctrl+Shift+I` Image |
| View | `Ctrl+Shift+L` Toggle outline · `Ctrl+/` Toggle source mode |
| Navigation | `Ctrl+Shift+O` Quick Open · `Ctrl+Shift+T` Reopen closed document · `Ctrl+[` Back to previous position (`⌘[` on Mac) |
| v0.1.6 | `Ctrl+Shift+V` Paste as plain text · On an outline heading, `Shift+F10` opens the section menu and `Alt+↑/↓` moves the section among siblings |
| Common actions | `Alt+R` Toggle regex in the find bar · `Ctrl+P` Print · `Ctrl+Shift+F` Toggle focus mode · `Esc` Exit focus mode · `Shift+F10` Table or code block menu · `Alt+Enter` View selected image at original size |
| Tips | In the find field, `Enter` / `Shift+Enter` go to the next / previous match; in the replace field, `Enter` replaces the current match; `Esc` closes and returns to the editor · `Ctrl+Enter` in a code block starts a paragraph after it · `Tab` / `Shift+Tab` indent lists/tasks or move table cells · `Ctrl+Click` follows a link · `Esc` closes menus/dialogs · the status-bar theme pill is keyboard operable |

Paragraph and inline format commands apply in WYSIWYG mode only. Find/replace, tab switching, and file/view shortcuts work in both modes. Source mode keeps clipboard behavior and native textarea undo/redo.

## Architecture

Lullquill combines a **Rust native engine and Tauri shell**, a **TypeScript editing core**, and **React/shadcn component islands**.

| Layer | Technology | Responsibilities |
| --- | --- | --- |
| Desktop shell and native engine | Rust + Tauri 2.13, `pulldown-cmark`, `unicode-script` | Borderless window and controls, close interception and `force_close`, native dialog plugin, encoding/decoding, atomic I/O, read-only sibling Markdown listing, opening the current folder, sibling Markdown rename, external-link allowlist, startup arguments, window-event bridge; `engine.rs` counts words, extracts visible source text/outline and canonicalizes Markdown; compute and I/O run asynchronously on a blocking pool |
| Editing core | TypeScript 7 + TipTap 3 / ProseMirror + `@tiptap/markdown` + lowlight | Rich document model, input rules, clipboard parsing, GFM round-trip serialization, syntax highlighting, table/task editing; `RevisionTracker` uses immutable-node fingerprints plus a revision number for immediate dirty state, with debounced derived stats |
| Interface | React 19 + shadcn/ui (Radix) + Tailwind CSS 4 + theme tokens + native TS controller | shadcn/ui drives dialogs, forms, buttons, the theme menu, the current-folder quick picker and row actions, and Sonner toasts; the native TS controller owns the title bar, Chinese menus, outline, status bar, table menu, shortcuts, and TipTap lifecycle; all visuals come from the three-layer tokens in `tokens.css` and the theme registry |
| Build and packaging | Vite 8, tsc, Tauri CLI 2.13, NSIS | Type checking, React/Tailwind bundling, optimized Rust release builds, Windows installer (including the additive “Open with” hook) and portable distribution |

```text
┌──────────────────────────── WebView frontend (src/) ─────────────────────────┐
│ Native TS controller app.ts: lifecycle · revision/fingerprint · debounce ·   │
│                              shortcuts · menus                               │
│        │                              │                                      │
│        ▼                              ▼                                      │
│ TipTap 3 / ProseMirror        React islands + shadcn/ui (Dialog/Dropdown/    │
│ input rules · tables · tasks    Sonner); themes.ts → tokens.css → Tailwind   │
│        │                                      │                              │
│        └──────────── bridge.ts (typed invoke / events / native dialogs) ─────┤
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       │ Tauri IPC (async commands / events)
┌──────────────────────────────────────▼───────────────────────────────────────┐
│ Rust + Tauri 2.13 (src-tauri/)                                               │
│ commands.rs (async + spawn_blocking) → engine.rs text analysis               │
│                                      → fs_ops.rs codecs / atomic writes      │
│ events.rs · close_state.rs · startup.rs · url_policy.rs                     │
└──────────────────────────────────────┬───────────────────────────────────────┘
                                       ▼
                   Local file system · native dialogs · default browser/mail
```

For module responsibilities, close-state machine, command contracts, Markdown normalization, theme tokens, revisions, atomic writes, and extension guides, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Chinese).

### How editing and saving are divided

- **Dirty state and revisions stay in TypeScript** because they must be synchronous with ProseMirror transactions. A keystroke re-fingerprints only the changed block and its ancestors and increments a revision; whole-document Markdown serialization is not called. Debounced count/outline results with a stale revision are dropped. When a fingerprint matches the baseline, an exact structural comparison confirms it, so undo and repeated task toggles become clean without trusting a hash alone.
- **Rust handles work suited to the native layer:** desktop WYSIWYG counts and source visible-text stats/outline/canonicalization are computed natively; reads and writes use a blocking pool and atomic replacement. Browser preview and non-Tauri shells fall back to pure TypeScript.
- **Theme and component seams:** a new theme supplies one complete token block and registry entry; new generic controls should be added from shadcn/ui into `src/components/ui/` and consume semantic tokens only. The desktop chrome and document controller do not need to be rewritten.

## Project layout

```text
Lullquill/
├─ src/
│  ├─ main.ts                   Entry: apply theme first, then mount controller
│  ├─ app.ts                    Connects editor and UI, coordinates file operations, recovery prompts, external changes and shortcuts
│  ├─ bridge.ts                 Typed Tauri invoke/events/dialog facade (analysis, recovery, stamps, checked writes, image assets, read-only folder listing, folder location, and rename)
│  ├─ editor/                   EditorSession, TipTap extensions, list parsing, paste, search and highlighting
│  ├─ images/                   Asset naming/reference logic, native gateway, clipboard/DOM/native-drop controller
│  ├─ lib/
│  │  ├─ revision.ts            Immutable ProseMirror node fingerprints + exact structural equality
│  │  ├─ theme-store.ts / themes.ts / use-theme.ts  Framework-free registry and runtime, 113-token semantic contract, persistence, subscription, React hook
│  │  ├─ workspace-controller.ts / close-controller.ts  Tabs, recent files, startup merge, close prompts and view restoration
│  │  ├─ workspace.ts / recovery.ts / file-conflict.ts  Manifest, recovery stores and disk conflicts
│  │  ├─ folder.ts              Pure view model for the same-folder picker: folder/path semantics, tab matching, active and dirty state
│  │  ├─ file-name.ts          Markdown file-name validation and rename path helper (same rules as Rust)
│  │  └─ markdown.ts / text.ts / url.ts / welcome.ts / icons.ts / utils.ts
│  ├─ components/
│  │  ├─ ui/                    shadcn/ui: button / dialog / dropdown-menu / input / label / sonner
│  │  └─ brand-mark.tsx         React brand mark for the About dialog
│  ├─ ui/
│  │  ├─ modal.tsx / dialogs.tsx     Radix Dialog host bridge and business forms (including recovery and conflicts)
│  │  ├─ find-bar.ts / image-manager.tsx  Native find/replace bar and lazy shadcn image manager island
│  │  ├─ theme-menu.tsx / toaster.tsx Radix theme menu and Sonner notifications
│  │  ├─ folder-menu.tsx        Radix current-folder Markdown quick picker and row actions (lazy chunk hydrated after first paint)
│  │  └─ menubar.ts / menus.ts       Native desktop-style menus
│  ├─ styles/
│  │  ├─ tokens.css             Raw palette → semantic tokens (github-light / github-dark / paper, including --lq-shadow-tab)
│  │  ├─ base.css / shell.css / editor.css / overlays.css / highlight.css
│  │  ├─ workspace.css / find.css / images.css  Matte tab strip, folder menu, dialogs; search highlights; image manager
│  │  └─ (Tailwind entry and mapping live in src/index.css)
├─ src-tauri/
│  ├─ src/main.rs               Tauri setup and registration of 38 commands
│  ├─ src/commands.rs           Async commands + run_blocking (spawn_blocking)
│  ├─ src/folder.rs             Read-only sibling Markdown listing (extension filter, case-insensitive sort, skips symlinks/non-regular entries, never reads contents)
│  ├─ src/document_actions.rs   Open current folder and atomic sibling Markdown rename (no overwrite, protected staging for case-only renames)
│  ├─ src/engine.rs             Pure Rust: counts, visible text, source outline, canonicalization
│  ├─ src/fs_ops.rs             Encoding, paths, error mapping, atomic writes
│  ├─ src/recovery.rs           Local recovery snapshot store under app-data
│  ├─ src/file_stamp.rs         FNV-1a64 raw-byte stamps + fingerprint-checked atomic save
│  ├─ src/assets.rs             Managed raster assets, no-overwrite publish, rename, reversible trash
│  ├─ src/path_lock.rs / noreplace.rs  Per-target process locks and OS no-replace rename
│  ├─ src/events.rs / close_state.rs / startup.rs / url_policy.rs
│  ├─ capabilities/default.json core:default, dialog:default
│  ├─ tauri.conf.json           CSP, asset protocol, NSIS currentUser and installerHooks (nsis/file-associations.nsh)
│  ├─ nsis/file-associations.nsh  Per-user additive Windows “Open with” hook (md/markdown/mdown/mkd; never writes extension defaults or UserChoice)
│  ├─ tauri.macos.conf.json     Native Overlay title bar, app/dmg, ad-hoc signing
│  ├─ tauri.linux.conf.json     Native decorated window, deb/AppImage
│  └─ Cargo.toml / Cargo.lock
├─ tests/                       Vitest unit tests and editor round-trip tests
├─ scripts/                     e2e-check.ts runs the scenarios in e2e/, visual-check.ts captures screenshots
├─ tsconfig.tools.json          Separate TypeScript check for tooling scripts (run by the build)
├─ examples/示例文档.md
├─ docs/                        ARCHITECTURE.md, TESTING.md, RELEASE.md, screenshots/
├─ components.json              shadcn/ui config (radix-nova, CSS variables, @/ alias)
├─ package.json / package-lock.json / vite.config.ts / tsconfig.json
└─ .github/                     CI, Issue Forms, PR template, Dependabot
```

## Development, testing, and building

### Requirements

- Windows 10/11 x64, macOS 10.15+, or Linux desktop with the platform's WebView runtime (WebView2 on Windows). Printing and PDF export on Mac require macOS 11+.
- Node.js `^22.18.0` or `>=24.0.0` with npm. The tools use Node's native TypeScript type stripping.
- Rust stable with `rustc` and `cargo` on `PATH`.
- Browser E2E additionally needs Microsoft Edge installed locally; `playwright-core` does not download a browser.

### Commands

```powershell
# Install dependencies (use npm ci in a clean or CI environment)
npm install

# Browser preview at http://127.0.0.1:1420/
# Editing, themes, menus, outline, source mode and the TS fallback work; native dialogs/window controls show preview notices
npm run dev

# Type-check and build production assets into dist/
npm run build

# Frontend unit tests (Vitest)
npm test

# Rust unit tests (Tauri's generate_context! needs dist/, so build the frontend first)
cargo test --manifest-path src-tauri/Cargo.toml --locked

# Rust formatting and lint
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --locked --all-targets -- -D warnings

# Desktop debug build: no devUrl is configured, cargo run embeds dist/
npm run build
cargo run --manifest-path src-tauri/Cargo.toml

# Windows: release build plus NSIS installer
npm run tauri build -- --bundles nsis
```

- Browser E2E: run `npm run dev` in one terminal and `node scripts/e2e-check.ts` in another. The script drives local Edge with real keyboard and mouse input and writes reports/screenshots to the ignored `scripts/screenshots/`; see [`docs/TESTING.md`](docs/TESTING.md) (Chinese).
- Raw Windows NSIS output is under `src-tauri/target/release/bundle/nsis/`. Linking a GNU release may print `.rsrc merge failure: multiple non-default manifests`; this is a known resource-manifest warning and does not affect running the product. Distribution steps are in [`docs/RELEASE.md`](docs/RELEASE.md).

## Platform status

Lullquill is built for cross-platform writing while only shipping platforms that have been verified on real devices or browsers.

| Platform | Current status |
| --- | --- |
| Windows x64 | Tauri 2.13 and WebView2 with a custom borderless title bar. Available as an NSIS installer or portable zip. The installer supports in-place upgrades and Markdown “Open with” registration. |
| macOS (Apple Silicon / Intel) | Native Tauri Overlay title bar with system traffic lights and macOS `⌃/⌥/⇧/⌘` shortcut labels; built and fully tested on macOS arm64 and Intel runners, shipping `macos-aarch64.dmg` and `macos-x64.dmg`. These are ad-hoc signed, unnotarized builds; first launch may require approval in System Settings → Privacy & Security |
| Linux x86_64 | Native window decorations, in-app menu toolbar, and `Ctrl` shortcuts; built and fully tested on an Ubuntu 22.04 runner, shipping `linux-x86_64.deb` and `linux-x86_64.AppImage` (executable bit set) |
| Web | The frontend runs in a browser with themes, editing, and the TS text fallback. Browser preview does not provide native file dialogs, arbitrary-path saving, file-association registration, window controls, or native directory listing, and opening or renaming from the folder menu is desktop-only: without the desktop bridge the same-folder picker reports the read failure inline and writes nothing (automated E2E exercises the menu through an injected bridge double). The About GitHub link opens no new tab, window, or popup in preview. A full web edition needs a persistence adapter (for example File System Access API or browser storage); native Rust code could be shared through a WASM core |
| iOS / Android | Not supported yet. Tauri 2's mobile capability is a possible future foundation, but the desktop-first title bar, hover menus, keyboard shortcuts, and minimum width need a touch-first redesign including soft keyboards, safe areas, native file pickers, and mobile signing/distribution |

## Scope and known limitations

- **Three built-in themes only:** GitHub Light, GitHub Dark, and Paper. Your choice is saved locally. Custom themes and a theme marketplace are unavailable.
- **Progressive component architecture with on-demand loading:** dialogs, forms, buttons, theme menu, and toasts use React/shadcn in separate async chunks; the theme menu hydrates after first paint, Sonner loads when the browser is idle or on the first notice, and dialogs are fetched only when first opened. The title bar, desktop-style menu bar, outline, source toggle, and table menu remain native TypeScript controlled with tokenized CSS; this is intentionally not a full React rewrite.
- **Counts and outline are debounced derived values:** input, dirty state, and window title update immediately; counts, outline, and source canonicalization refresh after roughly 120–140 ms of idle input. Stale async results are discarded.
- **Small Unicode edge differences between native Rust and browser fallbacks:** `unicode-script` and WebView/Node ICU can use different Unicode versions, so word classification for a handful of newly assigned code points may differ. Common scripts, CJK, kana, Hangul, emoji, and punctuation are covered by both implementations' tests.
- **Atomic-write and conditional-save boundaries:** only basic permission bits are preserved, not ACLs, owners, or extended attributes; when the target is a symlink its resolved real file is atomically updated and the link itself is preserved (dangling links fail explicitly), while hard links are still replaced by a new file; a hard process kill may leave `.lullquill-*.tmp` beside the target while the real file remains the complete previous version. Reading a fingerprint and then atomically replacing the target is not a filesystem-wide CAS against arbitrary external processes: a write between check and rename can still race. In-process concurrency is guarded by locks and tab generations; external writers are caught by the last check before saving.
- **PDF export and printing** require macOS 11 or later on Mac. The system header, which includes Lullquill and the system time, toggles together with page numbers. On Windows and Linux, page numbers depend on the system WebView's CSS support. Word export is unavailable.
- Lullquill can embed inline raster images when **exporting, printing, or copying rich text**. Desktop builds also accept relative paths to regular raster files in the document's folder or its subfolders. Remote images, files outside that folder, and invalid images appear as alt text. Clearing **Include images** in PDF settings skips images entirely.
- **Regex search** scans the current document, skips zero-width matches, and stops with an error above 2,000 matches or after one second. Use `$1` in the replacement to insert a captured group.
- **Recovery drafts are bounded local snapshots.** Timed saves hold the latest edited state, not a version history; a hard kill can lose edits from roughly the last 5-second snapshot window and writes still queued on disk. A failed snapshot reports an error but is not retried forever; the next edit or a still-dirty save completion starts another cycle. Drafts live under the local app-data directory; browser preview falls back to browser storage with tighter limits and best-effort writes. Autosave never writes to the original Markdown file in the background. A restored draft remains until saved or explicitly discarded.
- **External monitoring polls rather than using filesystem notifications.** Desktop checks the active tab about every three seconds and on focus, and rechecks a tab when switching back; other tabs are handled once active. Non-Tauri browser preview has no native monitor or live external-update notice for clean tabs.
- **Per-tab undo** caches up to eight inactive tabs. Large files or extensive edits may evict history sooner. Source mode can lose native undo history when switching tabs. Reloading, closing, or restarting clears the affected history.
- **Local version history** stores previous Markdown contents as unencrypted plain text in `versions/` under the app’s local data directory. Versions are limited to 2 MiB each and kept for up to 30 days, with caps of 20 versions and 12 MiB per file, 200 versions and 64 MiB overall. Clear one document’s history or all history from the dialog. [Storage locations and privacy (Chinese)](docs/guide/files.md)
- **Current-folder quick picker and file actions.** The menu works only for a saved active document and lists regular files directly in that document's folder, limited to `md`/`markdown`/`mdown`/`mkd`/`txt` (ASCII case-insensitive); it does not descend into subfolders and does not follow symlinks, junctions, or other non-regular entries. Listing itself is read-only: it reads directory entry names and types only, never file contents, and builds no index or cross-folder search. An unsaved document (including the welcome draft) only explains that saving enables the list; a missing folder, permission failure, or other read error is shown inline in Chinese without affecting the current document or other tabs. The list is fetched only when the menu opens or the active path changes, with no folder watching; ordering is by Unicode-lowercased name, then original name. `Open File Location` opens the folder in the system file manager (ShellExecuteExW on Windows, not cmd/PowerShell); `Copy File Path` writes to the clipboard; `Rename…` is an explicit user action limited to a bare filename with a supported Markdown extension, never overwrites an existing file, uses the protected `.lullquill-keep-*.preserved` staging name for case-only renames, and updates open tabs, recent files, closed history, and recovery drafts. `.txt` files can be opened from the picker but are not registered for Windows “Open with”.
- **Windows “Open with” is an optional additive registration from the installer, not a default association.** It is written per user only by the NSIS installer or an upgrade, never by the portable zip, which writes no registry entries. It covers `md`/`markdown`/`mdown`/`mkd` only, not `.txt`, and never overwrites extension default values, existing handlers, or the protected `UserChoice`; choosing Lullquill once via Open with uses it for that action, and making it the default remains a user decision in Windows Settings that can be reverted at any time. Uninstall removes only hook-owned ProgIDs, Applications entries, Capabilities, and candidate values. For help with registration, see [`SUPPORT.md`](SUPPORT.md).
- **Image assets are local raster files only.** PNG / JPEG / GIF / WebP / BMP up to 20 MiB each; SVG, HTML, unknown, or mismatched content is rejected. Pasting or dropping to disk and the asset manager require a saved local document; browser preview only shows a notice. Images are not uploaded, synced, or transcoded. The existing image dialog still accepts remote URLs, `data:image/`, and local relative paths; remote images depend on network access and the remote host. The manager recognizes document references under `assets/` and keeps a conservative safety net for unrecognized syntax; rename rewrites matching document references but not links in other files. A case-only rename uses a protected `.lullquill-keep-*.preserved` staging name; after an interruption it is not auto-cleaned or auto-restored, so rename that file to a normal image name with the right extension to recover it. Cleanup only moves selected unreferenced files into `.lullquill-trash/`. Trash stays on disk until manually cleared or restored.
- **Markdown round trips normalize text.** Tables are padded to align columns; blank-line runs outside fenced code collapse and leading/trailing blank lines are trimmed. Inside fences, blank lines, indentation, and trailing spaces are preserved. Lullquill protects recognized extensions. Other Markdown formatting may change.
- **Unsigned desktop packages.** Windows executables are not code-signed and SmartScreen may warn; macOS builds are ad-hoc signed and not notarized, so Gatekeeper may block first launch; Linux packages are unsigned. In-app updates use a separate signing key to verify the package, filename, and version.
- **Interface language.** In-app UI and built-in copy are currently Simplified Chinese.

## Contributing

Bug reports, suggestions, and documentation improvements are welcome. Before contributing, read:

- [`CONTRIBUTING.md`](CONTRIBUTING.md) (Chinese): environment, workflow, tests, and code style.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/TESTING.md`](docs/TESTING.md) (Chinese): architecture, extension seams, and verification.
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), [`SECURITY.md`](SECURITY.md), and [`SUPPORT.md`](SUPPORT.md).
- [`CHANGELOG.md`](CHANGELOG.md), [`ROADMAP.md`](ROADMAP.md), and [`docs/RELEASE.md`](docs/RELEASE.md) (Chinese).

## License

Lullquill is released under the [MIT License](LICENSE). Copyright (c) 2026 Lullquill Contributors. Third-party dependencies remain under their own licenses. Lullquill is not affiliated with GitHub or Microsoft; those names are used only to describe color palettes or compatible formats.
