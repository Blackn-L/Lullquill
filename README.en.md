# Lullquill

**Quiet by design.**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml)
[![Rust + Tauri](https://img.shields.io/badge/Rust%20%2B%20Tauri-2.13-000000?logo=rust&logoColor=white)](https://www.tauri.app/)

English | [简体中文](README.md)

Lullquill (**Lull** + **Quill**) is a quiet sheet of paper for your words: a local-first, lightweight, WYSIWYG Markdown editor. There is no source/preview split, no account, no cloud sync, and no pop-up noise. Type Markdown directly in the document and the syntax becomes typeset content as you go.

The desktop shell is built with **Rust and Tauri 2.13**; the editing core is **TypeScript with TipTap 3 / ProseMirror**. The interface uses **React 19 + shadcn/ui (Radix) + Tailwind CSS 4** as its reusable component foundation, driven by our own three-layer theme tokens. Three complete themes ship built in: **GitHub Light, GitHub Dark, and warm `paper`**. Rust also owns native text analysis, debounced word counts and source outline, and asynchronous atomic file I/O.

Read the [Lullquill documentation](https://blackn-l.github.io/Lullquill/) (Chinese) or browse [GitHub Releases](https://github.com/Blackn-L/Lullquill/releases/latest).

![Lullquill in the default light theme](docs/screenshots/overview.png)

> [!NOTE]
> **v0.1.1** was released on 2026-12-24 and includes the find/replace, local recovery drafts, conflict-safe saving, image asset management, tabs, and accessibility upgrades described below. Download the package for your platform and its checksum from [GitHub Releases](https://github.com/Blackn-L/Lullquill/releases/tag/v0.1.1), or build from the current source.

## Why Lullquill

- **What you see is what you write.** Headings, emphasis, lists, tasks, quotes, code blocks, tables, and images live on the same page. No switching back and forth to a preview.
- **Quiet, with more than one light.** Three complete token-driven themes, a single writing column, restrained motion, and respect for the system's reduced-motion preference.
- **Local first, reliable writes.** Files stay ordinary `.md` documents. Opening, editing, and saving happen on your machine, and saves use atomic replacement so a failure never truncates your draft.
- **Responsive on long documents.** Revision numbers and immutable-node fingerprints keep dirty state instant; derived statistics are debounced; native hot paths run in Rust on a blocking pool.
- **Extension seams built in.** Themes follow one complete contract, generic controls come from shadcn/ui, native work is isolated behind a typed bridge, and the desktop chrome is independent from the document controller.

## Features

### WYSIWYG editing

- Type Markdown directly and see it rendered in place:
  - `# ` through `###### ` create headings 1–6; horizontal-rule syntax such as `---` inserts a divider.
  - `**bold**`, `*italic*`, `~~strikethrough~~`, `` `inline code` ``, `[text](link)`, and `![alt](image)` become formatted content as you type.
  - `- `, `* `, and `+ ` start bullet lists; `1. ` starts an ordered list; `> ` starts a blockquote; fenced code blocks such as ```` ```rust ```` get syntax highlighting.
  - Task lists accept `- [ ] `, `1. [x] `, and nested lists. Inside an existing task item, typing `[ ] ` or `[x] ` toggles only that item's state. Clicking the checkbox works too.
- Pasting Markdown parses it into rich content, including headings, lists, tasks, quotes, tables, and code blocks. A single line of inline Markdown stays inline inside a paragraph. Rich HTML from web pages keeps its structure; ordinary plain text is left alone.
- GFM tables with column alignment. When the caret is inside a table, a contextual toolbar offers **add row, add column, delete row, delete column, and delete table**. `Tab` / `Shift+Tab` move between cells.
- Fenced code blocks are highlighted with [lowlight](https://github.com/wooorm/lowlight); syntax colors follow the active theme. `Tab` indents; `Ctrl+Enter` starts a new paragraph after the block.
- Undo/redo, list indent/outdent, clear formatting, and other basic editing commands. Undoing back to the baseline, or toggling a task twice back to its original content, restores the clean “Saved” state exactly.
- The status bar shows word and character counts. Each CJK character counts as one word; a contiguous run of Latin letters or digits counts as one word; punctuation is ignored. Characters count non-whitespace code points. WYSIWYG and source modes share the same rules.

### Themes and interface foundation

- **Three built-in themes:** GitHub Light (default), GitHub Dark, and warm `paper`. Click the status-bar theme pill to switch; the choice is remembered on the next launch. Invalid or corrupt local preferences fall back safely to the default.
- **A three-layer token contract:** `--lq-raw-*` raw palettes → 112 semantic `--lq-*` tokens (canvas/surfaces, text hierarchy, borders, accent/danger/success, focus, forms, editor typography, syntax highlighting, shadows, scrims) → Tailwind/shadcn mapping. Prose, syntax colors, menus, dialogs, outline, status bar, and toasts are all driven by the same tokens; components do not inline theme colors.
- **Adding a theme means completing the contract:** add one full `[data-theme]` block in `src/styles/tokens.css` and register metadata in `src/lib/themes.ts`. `tests/theme.test.ts` verifies token completeness, reference resolution, contrast, persistence, and fallback.
- **Accessible overlays:** dialogs, form fields, buttons, the theme picker, and toasts use the shadcn/ui components in `src/components/ui/` (Radix Dialog, DropdownMenu, Sonner). Focus trapping, Escape/backdrop dismissal, focus restoration, and radio menu semantics come from those primitives.
- **Restrained desktop interaction:** the borderless title bar, Chinese menus, outline sidebar, source toggle, and table toolbar remain tailored to desktop habits and fully themed. Motion respects `prefers-reduced-motion`.

### A focused writing workflow

- **Outline sidebar** (`Ctrl+Shift+L`): headings are indented by level and the active section follows the caret or scroll position. Clicking a heading moves the caret and scrolls it near the middle of the viewport. Whether the sidebar is open is stored locally, never written into the document.
- **Source mode** (`Ctrl+/`): switch between rendered content and raw Markdown. Source input immediately updates text and dirty state; counts, outline, and canonicalization refresh together after a short pause. `Tab` inserts two spaces; `Shift+Tab` removes leading indentation.
- **Links and images:** dialogs add, edit, and remove links, validate schemes, and prefix bare domains. Images accept remote `http(s)` URLs, `data:image/` URIs, or local relative paths resolved against the current document's directory while keeping the original relative path in Markdown.
- Link, image, keyboard-shortcut, and About dialogs; menus support mouse, arrow keys, Enter, Escape, and outside-click dismissal. A single toast shows the latest notice and dismisses automatically.

### Find and replace, image assets, and multi-document work

- **Find and replace** (`Ctrl+F` / `Ctrl+H`) works in both WYSIWYG and source mode. Search is literal and non-overlapping, with optional **match case** and Unicode-aware **whole word**. Every match is highlighted with the active one emphasized; `Enter` / `Shift+Enter` (or `F3` / `Shift+F3`) cycle through matches, and `Esc` closes the bar and returns to the editor. Rich mode searches visible text across inline marks such as bold, italic, links, and code within one text block; it does not cross hard breaks, images, or block boundaries. Source mode searches raw Markdown. Replace-one and replace-all are literal (`$&`, `$1`, and `$$` have no special meaning) and inherit inline formatting valid at the start of the replaced range (bold, italic, links, inline code). Replace-all in WYSIWYG is one undoable transaction. Source replacements enter the textarea's native undo stack through the native editing pipeline: each replacement is one step and earlier typing history is kept (verified in Windows Edge/WebView2; on other WebViews that cannot provide a native undoable insertion, Lullquill explicitly warns and either uses a disclosed fallback or refuses the edit). Shortcuts do not fire during IME composition.
- **Local recovery drafts:** each edit combines a trailing debounce of roughly 1.2 seconds with a hard maximum wait of 5 seconds: after typing pauses, the latest draft is written about 1.2 seconds later, and even continuous typing refreshes a snapshot at least roughly every 5 seconds. Unsaved changes go to a separate recovery store under the app-data `recovery/` directory (one atomically written snapshot per tab; up to 50 MiB of content and 64 MiB serialized). Your original Markdown file is never overwritten by autosave. After an unexpected exit, the next launch prompts for each draft with **restore / discard / dismiss**, showing title, original path, save time, and an excerpt. Restored drafts stay unsaved until saved or explicitly discarded; if the original file is gone, the draft returns as an untitled document. These are bounded recovery copies, not version history.
- **External-change detection and conflict-safe saves:** for saved files on desktop, Lullquill compares content fingerprints about every three seconds and when the window gains focus. A clean tab reloads the disk version after an external edit. With unsaved local edits it offers **reload from disk / overwrite disk file / Save As… / Cancel** instead of silently overwriting either version. If the file was deleted or moved externally, local text is kept: a clean tab becomes unsaved, and saving offers **recreate file / Save As… / Cancel**. Every save asks Rust to compare the expected fingerprint and write atomically inside a per-target lock; a mismatch returns the latest disk state without writing.
- **Paste or drop images:** in a saved local document, paste a clipboard bitmap or drag a local image file onto the editor; both insert a document-relative path. Lullquill stores PNG, JPEG, GIF, WebP, or BMP under the sibling `assets/` directory (up to 20 MiB each, checked by magic bytes for the real format), sanitizes names, and never overwrites an existing asset. Works in WYSIWYG and source mode. Unsaved documents and browser preview have no local write basis and show a notice instead. Remote images are neither downloaded nor uploaded.
- **Image asset manager** (**Format → Image assets…**): lists images in `assets/` as **referenced / unreferenced / missing**, with previews and inline rename. Renaming updates exact document references to that asset without changing other assets, links, or code blocks. Cleanup accepts only selected unreferenced files and moves them into `.lullquill-trash/assets/<timestamp>/` under the document directory instead of permanently deleting them; move a file back into `assets/` to restore it manually. The existing image dialog still inserts remote URLs, `data:image/`, and local relative paths.
- **Tabs and recent files:** `Ctrl+N`, opening a file, **Recent files…**, or the tab-strip `+` adds a tab; `Ctrl+W` closes the active tab and `Ctrl+Tab` / `Ctrl+Shift+Tab` cycle through tabs. Tabs also support clicks, arrow keys, Enter, and Space. Closing a dirty tab prompts individually; quitting walks through every dirty tab. On restart the session restores the tab list, active tab, WYSIWYG selection where still valid, and editor scroll position, re-reading clean files from disk. Dirty bodies are offered only through recovery drafts; the session manifest never stores document text. Recent files keeps up to 10 local paths on this device and can be cleared; opening a file already in a tab focuses it. **Architecture boundary:** one editor instance is shared across the window. Switching flushes the old tab's draft and recovery snapshot before remounting, so undo history is not kept per tab and returning to a tab uses WYSIWYG mode rather than remembering its mode. Saving, recovery writes, and disk checks carry tab identity so late results cannot alter another tab.

### Local files and reliability

- New, Open, Recent files, Save, Save As, and Quit with native open/save dialogs. Unsaved changes trigger a **Save / Don't Save / Cancel** prompt for New, opening/closing tabs, Quit, and system close requests. Multiple dirty tabs are handled one at a time; cancel or failure stops the operation, and the original action continues only after a successful save.
- Reads UTF-8 (with or without BOM) and BOM-marked UTF-16 LE/BE, normalizes line endings to LF, and reports invalid encodings explicitly. Saves as UTF-8 without BOM; appends `.md` when missing; accepts a Markdown file as a startup argument, including Chinese characters and spaces in the path.
- **Atomic saves with conditional writes:** Rust exclusively creates a temporary file beside the target, writes every byte, calls `sync_all`, and atomically renames it over the original. Failures clean up the temporary file and leave the original intact. Normal saves verify expected content fingerprints so external changes are not overwritten directly. Saves and recovery writes are serialized per tab, and reads, writes, and analysis run on a blocking thread pool instead of blocking the window message loop.
- **No whole-document serialization on the edit hot path:** each WYSIWYG edit only re-fingerprints the changed ProseMirror nodes and their ancestors and increments a revision number. It no longer serializes, normalizes, and walks the whole document for counts and outline on every keystroke. Stale asynchronous results are discarded by revision.
- **Native Rust text engine:** on desktop, `pulldown-cmark` extracts visible prose for word counting; source analysis returns counts, outline, and canonical Markdown in one pass without rebuilding a ProseMirror document merely to count. Sources with rich-parser-specific syntax such as raw HTML, `<br>`, autolinks, or empty task markers use the same rich-parser visible text for counts so switching modes keeps the numbers identical. Browser preview and non-Tauri environments use the equivalent TypeScript fallback throughout.
- Clicking a link only moves the caret. `Ctrl+Click` hands `http://`, `https://`, or `mailto:` targets to the operating system.

## Screenshots

All screenshots show the current application: the default light welcome screen, dark theme with outline/code/table, and the warm paper theme.

| GitHub Light (default) | GitHub Dark |
| --- | --- |
| ![Light theme](docs/screenshots/overview.png) | ![Dark theme](docs/screenshots/github-dark.png) |
| Paper | Outline sidebar with code and table |
| ![Paper theme](docs/screenshots/paper.png) | ![Outline sidebar](docs/screenshots/outline.png) |

An optional practice document lives at [`examples/示例文档.md`](examples/示例文档.md).

## Keyboard shortcuts

The in-app **Help → Keyboard Shortcuts** dialog lists the same bindings; menu items reflect the current mode and availability. The interface is currently in Simplified Chinese.

| Area | Shortcuts |
| --- | --- |
| File | `Ctrl+N` New tab · `Ctrl+O` Open · `Ctrl+S` Save · `Ctrl+Shift+S` Save As · `Ctrl+W` Close tab · `Ctrl+Tab` / `Ctrl+Shift+Tab` Next / previous tab · `Ctrl+Q` Quit |
| Edit | `Ctrl+Z` Undo · `Ctrl+Y` Redo · `Ctrl+F` Find · `Ctrl+H` Find and replace · `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+A` Cut / Copy / Paste / Select All |
| Paragraph | `Ctrl+0` Paragraph · `Ctrl+1`…`Ctrl+6` Heading 1–6 · `Ctrl+Shift+Q` Blockquote · `Ctrl+Shift+K` Code block · `Ctrl+Shift+[` Ordered list · `Ctrl+Shift+]` Bullet list · `Ctrl+Shift+X` Task list · `Ctrl+T` Insert a 3×3 table with header |
| Inline format | `Ctrl+B` Bold · `Ctrl+I` Italic · `Alt+Shift+5` Strikethrough · `Ctrl+E` Inline code · `Ctrl+K` Link · `Ctrl+Shift+I` Image |
| View | `Ctrl+Shift+L` Toggle outline · `Ctrl+/` Toggle source mode |
| Tips | In the find field, `Enter` / `Shift+Enter` go to the next / previous match; in the replace field, `Enter` replaces the current match; `Esc` closes and returns to the editor · `Ctrl+Enter` in a code block starts a paragraph after it · `Tab` / `Shift+Tab` indent lists/tasks or move table cells · `Ctrl+Click` opens a link externally · `Esc` closes menus/dialogs · the status-bar theme pill is keyboard operable |

Paragraph and inline format commands apply in WYSIWYG mode only. Find/replace, tab switching, and file/view shortcuts work in both modes. Source mode keeps clipboard behavior and native textarea undo/redo.

## Architecture

Lullquill combines a **Rust native engine and Tauri shell**, a **TypeScript editing core**, and **React/shadcn component islands**.

| Layer | Technology | Responsibilities |
| --- | --- | --- |
| Desktop shell and native engine | Rust + Tauri 2.13, `pulldown-cmark`, `unicode-script` | Borderless window and controls, close interception and `force_close`, native dialog plugin, encoding/decoding, atomic I/O, external-link allowlist, startup arguments, window-event bridge; `engine.rs` counts words, extracts visible source text/outline and canonicalizes Markdown; compute and I/O run asynchronously on a blocking pool |
| Editing core | TypeScript 7 + TipTap 3 / ProseMirror + `@tiptap/markdown` + lowlight | Rich document model, input rules, clipboard parsing, GFM round-trip serialization, syntax highlighting, table/task editing; `RevisionTracker` uses immutable-node fingerprints plus a revision number for immediate dirty state, with debounced derived stats |
| Interface | React 19 + shadcn/ui (Radix) + Tailwind CSS 4 + theme tokens + native TS controller | shadcn/ui drives dialogs, forms, buttons, theme menu, and Sonner toasts; the native TS controller owns the title bar, Chinese menus, outline, status bar, table toolbar, shortcuts, and TipTap lifecycle; all visuals come from tokens in `tokens.css` and the registry in `themes.ts` |
| Build and packaging | Vite 8, tsc, Tauri CLI 2.13, NSIS | Type checking, React/Tailwind bundling, optimized Rust release builds, Windows installer/portable distribution |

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
│  ├─ app.ts                    Document lifecycle, tabs/session, revisions/debounce, recovery, conflict saves, outline, shortcuts, menus, find/image hosts
│  ├─ bridge.ts                 Typed Tauri invoke/events/dialog facade (analysis, recovery, stamps, checked writes, image assets)
│  ├─ editor/                   TipTap extensions, input rules, paste parsing, literal search + search-highlight extension
│  ├─ images/                   Asset naming/reference logic, native gateway, clipboard/DOM/native-drop controller
│  ├─ lib/
│  │  ├─ revision.ts            Immutable ProseMirror node fingerprints + exact structural equality
│  │  ├─ themes.ts              Theme registry, 112-token semantic contract, persistence and subscription
│  │  ├─ workspace.ts / recovery.ts / file-conflict.ts  Tab manifest, recovery stores, disk-stamp conflict rules
│  │  └─ markdown.ts / text.ts / url.ts / welcome.ts / icons.ts / utils.ts
│  ├─ components/
│  │  ├─ ui/                    shadcn/ui: button / dialog / dropdown-menu / input / label / sonner
│  │  └─ brand-mark.tsx         React brand mark for the About dialog
│  ├─ ui/
│  │  ├─ modal.tsx / dialogs.tsx     Radix Dialog host bridge and business forms (incl. recovery, conflict, recent)
│  │  ├─ find-bar.ts / image-manager.tsx  Native find/replace bar and lazy shadcn image manager island
│  │  ├─ theme-menu.tsx / toaster.tsx Radix theme menu and Sonner notifications
│  │  └─ menubar.ts / menus.ts       Native desktop-style menus
│  ├─ styles/
│  │  ├─ tokens.css             Raw palette → semantic tokens (github-light / github-dark / paper)
│  │  ├─ base.css / shell.css / editor.css / overlays.css / highlight.css
│  │  ├─ workspace.css / find.css / images.css  Tabs/dialogs, search highlights, image manager
│  │  └─ (Tailwind entry and mapping live in src/index.css)
├─ src-tauri/
│  ├─ src/main.rs               Tauri setup and registration of 20 commands
│  ├─ src/commands.rs           Async commands + run_blocking (spawn_blocking)
│  ├─ src/engine.rs             Pure Rust: counts, visible text, source outline, canonicalization
│  ├─ src/fs_ops.rs             Encoding, paths, error mapping, atomic writes
│  ├─ src/recovery.rs           Local recovery snapshot store under app-data
│  ├─ src/file_stamp.rs         FNV-1a64 raw-byte stamps + fingerprint-checked atomic save
│  ├─ src/assets.rs             Managed raster assets, no-overwrite publish, rename, reversible trash
│  ├─ src/path_lock.rs / noreplace.rs  Per-target process locks and OS no-replace rename
│  ├─ src/events.rs / close_state.rs / startup.rs / url_policy.rs
│  ├─ capabilities/default.json core:default, dialog:default
│  ├─ tauri.conf.json           CSP, asset protocol, NSIS settings
│  └─ Cargo.toml / Cargo.lock
├─ tests/                       Vitest: 18 files, 362 tests (workspace / recovery / conflict / bridge / find / images / accessibility / bundle budget / theme hook / lazy modal + originals)
├─ scripts/                     e2e-check.mjs, visual-check.mjs (local headless Edge)
├─ examples/示例文档.md
├─ docs/                        ARCHITECTURE.md, TESTING.md, RELEASE.md, screenshots/
├─ components.json              shadcn/ui config (radix-nova, CSS variables, @/ alias)
├─ package.json / package-lock.json / vite.config.ts / tsconfig.json
└─ .github/                     CI, Issue Forms, PR template, Dependabot
```

## Development, testing, and building

### Requirements

- Windows 10/11 x64, macOS, or Linux desktop; a Tauri WebView runtime for the platform (WebView2 on Windows).
- Node.js `^22.12.0` or `>=24.0.0` with npm (Vitest 5 requires Node 22.12+; CI uses Node 22 and local verification used Node 24).
- Rust stable with `rustc`/`cargo` on `PATH`. Local development used `rustc 1.100.1` (`x86_64-pc-windows-gnu`); CI uses the default MSVC toolchain on `windows-latest`.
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

- Browser E2E: run `npm run dev` in one terminal and `node scripts/e2e-check.mjs` in another. The script drives local Edge with real keyboard and mouse input and writes reports/screenshots to the ignored `scripts/screenshots/`; see [`docs/TESTING.md`](docs/TESTING.md) (Chinese).
- Raw Windows NSIS output is under `src-tauri/target/release/bundle/nsis/`. Linking a GNU release may print `.rsrc merge failure: multiple non-default manifests`; this is a known resource-manifest warning and does not affect running the product. Distribution steps are in [`docs/RELEASE.md`](docs/RELEASE.md).

### Current verification results

| Check | Result |
| --- | --- |
| Frontend build | `tsc --noEmit` (TypeScript 7.1.2) and Vite 8.4.5 build pass (2,661 modules). **Entry JS 888.11 kB raw / 274.11 kB gzip** (about 19% smaller raw than 1,098.82 kB / 340.26 kB before React decoupling in the same round); entry CSS 94.10 kB / 18.10 kB gzip; the image manager remains a lazy chunk (JS 14.43 kB / 4.77 kB gzip, CSS 5.51 kB / 1.27 kB gzip). React/ReactDOM load only in later async shared chunks; the static entry closure contains no React |
| Frontend unit tests | **18 files, 362 passed / 0 failed**: the original eight suites + `workspace`, `recovery`, `file-conflict`, `bridge-contract`, `find-replace`, `images`, `accessibility`, `bundle-budget`, `theme-hook`, `modal-runtime-lazy`; covers tab sessions, periodic recovery, conflict rules, find marks/source undo, image references and clipboard dedupe, focus/contrast/ARIA/reflow contracts, React-free entry budget, and lazy-modal error recovery |
| Rust unit tests | Windows **215 passed / 0 failed**: text engine 48, codecs/atomic I/O 57, URL allowlist 10, startup 11, close state 3, recovery snapshots 14, stamps/checked writes 24, image assets 41, path lock 3, OS no-replace rename 4. New Rust branches have run locally on Windows only; new Unix/macOS runs and remote CI are still pending |
| Rust static checks | `cargo fmt --check` and `cargo clippy --locked --offline --all-targets -- -D warnings` pass on local Windows GNU |
| Browser E2E | **38 scenario groups, 1830 passed / 0 failed**, no console errors, exit 0. On top of the 32 functional groups: `find-link-hit-contrast` (ordinary/active hit foreground inside links across three themes), `accessibility-regressions` (real keyboard focus/contrast/ARIA/fonts/icons across three themes), `narrow-reflow-and-targets` (320/360/390 across themes/source/find and hit targets), `outline-composited-animation`, `tab-new-button-native`, and `tab-overflow-reveal-native` |
| Real Tauri native-window acceptance (Windows WebView2) | Built the debug exe from final source and drove the real window with cua: opened a sample via startup argument; native find/replace-all changed 7 hits while retaining bold/link marks; `Ctrl+S` wrote to disk, a clean external edit auto-reloaded, and a dirty conflict showed keyboard focus and accepted Tab/Enter overwrite; source replace was undone with `Ctrl+Z` back to Saved; the `+` button created a clean tab from a dirty file, `Ctrl+Tab` switched tabs, and unsaved/quit prompts worked; the theme menu had no resting boxes and only the keyboard-focused row was outlined; one system-clipboard bitmap paste saved/inserted exactly one image, a second intentional paste kept another, and saving emitted document-relative `assets/…` links; after autosave reached disk the process was force-killed, relaunched with a recovery prompt, restored the draft, and discarding cleared the recovery store. Native acceptance caught the resting dropdown outlines and duplicate bitmap paste; both were fixed and retested |
| Native acceptance boundary | The real-window run covered a Windows 11 WebView2 debug build. Runtime OS file drag/drop, native Save As path picking, installer upgrades, and physical macOS/Linux WKWebView/WebKitGTK checks of the new native flows are still pending. GNU linker `.rsrc merge failure` is a known harmless resource warning |
| Theme visual checks (v0.1.0 baseline) | Three themes at 1180×800 across editor, code, table, outline, menus, dialogs, toasts, and 640px narrow layout passed. The new tab/find/image-manager overlays were not re-screenshotted for this round; they use existing semantic tokens and pass build/E2E |
| Large-document microbenchmark (v0.1.0 baseline) | ~39k characters, 640 top-level blocks: WYSIWYG dispatch 7.04 ms → 0.76 ms per edit (9.3×), 30 full serializations → 0 for 30 edits; source input dispatch 26.68 ms → 0.72 ms (37×). Windows Edge headless; not re-run for the new features |
| Cross-platform chrome and lazy loading (v0.1.0 baseline) | The then-current Windows browser E2E passed 304 checks; simulated macOS/Linux probes passed 198 checks (native buttons hidden, macOS traffic-light inset, platform shortcuts, 1180/760/640/390 layout, theme switching at 390). Current Windows E2E still includes those responsive/theme groups, but simulated macOS/Linux probes were not re-run this round |
| Real portable smoke (historical v0.1.0 baseline, Windows x64) | The then-current package opened a UTF-8 sample by startup argument, updated native stats while typing, wrote 47 UTF-8 bytes without BOM atomically via `Ctrl+S` with no temp residue, updated Rust source analysis after adding a heading, and passed NSIS silent install/uninstall cleanup. v0.1.0 binaries predate these features and are not acceptance evidence for them |
| Multi-platform build/release workflows | CI and Release cover native builds, tests, and publication on Windows, Ubuntu 22.04 x64, macOS arm64, and macOS x64. v0.1.1 ships through branch → PR → CI → merge to main → version tag; exact CI conclusions, six package assets, and checksums live in GitHub Actions and Releases |

> Automated browser E2E still runs without Tauri and models desktop races with injected bridge doubles; in addition, the main native persistence, recovery, modal and clipboard-bitmap flows were accepted through a real Windows Tauri/WebView2 window driven by cua. That native smoke is not full-platform certification: OS file drag/drop, native Save As picking, and physical macOS/Linux WebView differences still need release acceptance. The entry-size reduction is deterministic; small FCP/LongTask changes are within noise and no speedup is promised under low-end CPU throttling.

## Platform status

Lullquill is built for cross-platform writing while only shipping platforms that have been verified on real devices or browsers.

| Platform | Current status |
| --- | --- |
| Windows x64 | Verified and shipped: Tauri 2.13 + WebView2, custom borderless title bar, NSIS installer and portable zip; browser E2E, Rust tests, atomic writes, NSIS install/uninstall, portable smoke, and default light-theme visual regression pass |
| macOS (Apple Silicon / Intel) | Native Tauri Overlay title bar with system traffic lights and macOS `⌘/⇧/⌥` shortcut labels; built and fully tested on macOS arm64 and Intel runners, shipping `macos-aarch64.dmg` and `macos-x64.dmg`. These are ad-hoc signed, unnotarized builds; first launch may require approval in System Settings → Privacy & Security |
| Linux x86_64 | Native window decorations, in-app menu toolbar, and `Ctrl` shortcuts; built and fully tested on an Ubuntu 22.04 runner, shipping `linux-x86_64.deb` and `linux-x86_64.AppImage` (executable bit set) |
| Web | The frontend runs in a browser with themes, editing, and the TS fallback. Browser preview does not provide native file dialogs, arbitrary-path saving, or window controls. A full web edition needs a persistence adapter (for example File System Access API or browser storage); native Rust code could be shared through a WASM core |
| iOS / Android | Not supported yet. Tauri 2's mobile capability is a possible future foundation, but the desktop-first title bar, hover menus, keyboard shortcuts, and minimum width need a touch-first redesign including soft keyboards, safe areas, native file pickers, and mobile signing/distribution |

## Scope and known limitations

- **Three built-in themes only:** GitHub Light, GitHub Dark, and Paper, switchable manually and persisted locally. No automatic system-theme following, custom user themes, or theme marketplace yet.
- **Progressive component architecture with on-demand loading:** dialogs, forms, buttons, theme menu, and toasts use React/shadcn in separate async chunks; the theme menu hydrates after first paint, Sonner loads when the browser is idle or on the first notice, and dialogs are fetched only when first opened. The title bar, desktop-style menu bar, outline, source toggle, and table toolbar remain native TypeScript controlled with tokenized CSS; this is intentionally not a full React rewrite.
- **Counts and outline are debounced derived values:** input, dirty state, and window title update immediately; counts, outline, and source canonicalization refresh after roughly 120–140 ms of idle input. Stale async results are discarded.
- **Small Unicode edge differences between native Rust and browser fallbacks:** `unicode-script` and WebView/Node ICU can use different Unicode versions, so word classification for a handful of newly assigned code points may differ. Common scripts, CJK, kana, Hangul, emoji, and punctuation are covered by both implementations' tests.
- **Atomic-write and conditional-save boundaries:** only basic permission bits are preserved, not ACLs, owners, or extended attributes; when the target is a symlink its resolved real file is atomically updated and the link itself is preserved (dangling links fail explicitly), while hard links are still replaced by a new file; a hard process kill may leave `.lullquill-*.tmp` beside the target while the real file remains the complete previous version. Reading a fingerprint and then atomically replacing the target is not a filesystem-wide CAS against arbitrary external processes: a write between check and rename can still race. In-process concurrency is guarded by locks and tab generations; external writers are caught by the last check before saving. No full history or automatic backups.
- **No export or printing.** No PDF, HTML, or Word export and no print layout.
- **Literal search only.** No regular expressions, cross-paragraph/cross-block matching, folded regions, or case transforms on replacement. Rich mode searches visible text and does not match hidden Markdown syntax. No go-to-line.
- **Recovery drafts are bounded local snapshots.** Timed saves hold the latest edited state, not a version history; a hard kill can lose edits from roughly the last 5-second snapshot window and writes still queued on disk. A failed snapshot reports an error but is not retried forever; the next edit or a still-dirty save completion starts another cycle. Drafts live under the local app-data directory; browser preview falls back to browser storage with tighter limits and best-effort writes. Autosave never writes to the original Markdown file in the background. A restored draft remains until saved or explicitly discarded.
- **External monitoring polls rather than using filesystem notifications.** Desktop checks the active tab about every three seconds and on focus, and rechecks a tab when switching back; other tabs are handled once active. Non-Tauri browser preview has no native monitor or live external-update notice for clean tabs.
- **Tabs share one editor instance.** Switching remounts content to keep Markdown modeling, counts, and baselines reliable, but undo history does not carry across tabs and mode is not remembered per tab. The saved WYSIWYG selection is reapplied where positions remain valid; source selections are recorded only and are not reapplied to the source textarea. Editor scroll is restored on a best-effort basis. On startup, missing clean path tabs with no recovery copy are skipped; a clean tab whose file disappears while running keeps its text as unsaved so it can be recreated or saved elsewhere.
- **Image assets are local raster files only.** PNG / JPEG / GIF / WebP / BMP up to 20 MiB each; SVG, HTML, unknown, or mismatched content is rejected. Pasting or dropping to disk and the asset manager require a saved local document; browser preview only shows a notice. Images are not uploaded, synced, or transcoded. The existing image dialog still accepts remote URLs, `data:image/`, and local relative paths; remote images depend on network access and the remote host. The manager recognizes document references under `assets/` and keeps a conservative safety net for unrecognized syntax; rename rewrites matching document references but not links in other files. A case-only rename uses a protected `.lullquill-keep-*.preserved` staging name; after an interruption it is not auto-cleaned or auto-restored, so rename that file to a normal image name with the right extension to recover it. Cleanup only moves selected unreferenced files into `.lullquill-trash/`, with no in-app undo/restore or automatic emptying. Dragging Markdown documents into the window to open them is still unsupported; use Open or a startup argument.
- **Markdown round trips normalize text.** Tables are padded to align columns; blank-line runs outside fenced code collapse and leading/trailing blank lines are trimmed. Inside fences, blank lines, indentation, and trailing spaces are preserved. Unsupported HTML is ignored or downgraded according to the editor schema; byte-for-byte preservation is not guaranteed.
- **Unsigned desktop packages.** Windows executables are not code-signed and SmartScreen may warn; macOS builds are ad-hoc signed and not notarized, so Gatekeeper may block first launch; Linux packages are unsigned. There is no built-in auto-updater.
- **Interface language.** In-app UI and built-in copy are currently Simplified Chinese.

## Contributing

Bug reports, suggestions, and documentation improvements are welcome. Before contributing, read:

- [`CONTRIBUTING.md`](CONTRIBUTING.md) (Chinese): environment, workflow, tests, and code style.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) and [`docs/TESTING.md`](docs/TESTING.md) (Chinese): architecture, extension seams, and verification.
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md), [`SECURITY.md`](SECURITY.md), and [`SUPPORT.md`](SUPPORT.md).
- [`CHANGELOG.md`](CHANGELOG.md), [`ROADMAP.md`](ROADMAP.md), and [`docs/RELEASE.md`](docs/RELEASE.md) (Chinese).

## License

Lullquill is released under the [MIT License](LICENSE). Copyright (c) 2026 Lullquill Contributors. Third-party dependencies remain under their own licenses. Lullquill is not affiliated with GitHub or Microsoft; those names are used only to describe color palettes or compatible formats.
