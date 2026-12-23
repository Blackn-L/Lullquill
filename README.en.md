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

### Local files and reliability

- New, Open, Save, Save As, and Quit with native open/save dialogs. Unsaved changes trigger a **Save / Don't Save / Cancel** prompt for New, Open, Quit, and system close requests. The original action continues only after a successful save.
- Reads UTF-8 (with or without BOM) and BOM-marked UTF-16 LE/BE, normalizes line endings to LF, and reports invalid encodings explicitly. Saves as UTF-8 without BOM; appends `.md` when missing; accepts a Markdown file as a startup argument, including Chinese characters and spaces in the path.
- **Atomic saves:** Rust exclusively creates a temporary file beside the target, writes every byte, calls `sync_all`, and atomically renames it over the original. Failures clean up the temporary file and leave the original intact. Reads, writes, and analysis run on a blocking thread pool instead of blocking the window message loop.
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
| File | `Ctrl+N` New · `Ctrl+O` Open · `Ctrl+S` Save · `Ctrl+Shift+S` Save As · `Ctrl+Q` Quit |
| Edit | `Ctrl+Z` Undo · `Ctrl+Y` Redo · `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+A` Cut / Copy / Paste / Select All |
| Paragraph | `Ctrl+0` Paragraph · `Ctrl+1`…`Ctrl+6` Heading 1–6 · `Ctrl+Shift+Q` Blockquote · `Ctrl+Shift+K` Code block · `Ctrl+Shift+[` Ordered list · `Ctrl+Shift+]` Bullet list · `Ctrl+Shift+X` Task list · `Ctrl+T` Insert a 3×3 table with header |
| Inline format | `Ctrl+B` Bold · `Ctrl+I` Italic · `Alt+Shift+5` Strikethrough · `Ctrl+E` Inline code · `Ctrl+K` Link · `Ctrl+Shift+I` Image |
| View | `Ctrl+Shift+L` Toggle outline · `Ctrl+/` Toggle source mode |
| Tips | `Ctrl+Enter` in a code block starts a paragraph after it · `Tab` / `Shift+Tab` indent lists/tasks or move table cells · `Ctrl+Click` opens a link externally · `Esc` closes menus/dialogs · the status-bar theme pill is keyboard operable |

Paragraph and inline format commands apply in WYSIWYG mode only. Source mode keeps file/view shortcuts, native clipboard behavior, and native textarea undo/redo.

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
│  ├─ app.ts                    Document lifecycle, revisions/debounce, outline, shortcuts, menus, table toolbar
│  ├─ bridge.ts                 Typed Tauri invoke/events/dialog facade (incl. native analysis types)
│  ├─ editor/                   TipTap extensions, input rules, paste parsing
│  ├─ lib/
│  │  ├─ revision.ts            Immutable ProseMirror node fingerprints + exact structural equality
│  │  ├─ themes.ts              Theme registry, 112-token semantic contract, persistence and subscription
│  │  └─ markdown.ts / text.ts / url.ts / welcome.ts / icons.ts / utils.ts
│  ├─ components/
│  │  ├─ ui/                    shadcn/ui: button / dialog / dropdown-menu / input / label / sonner
│  │  └─ brand-mark.tsx         React brand mark for the About dialog
│  ├─ ui/
│  │  ├─ modal.tsx / dialogs.tsx     Radix Dialog host bridge and business forms
│  │  ├─ theme-menu.tsx / toaster.tsx Radix theme menu and Sonner notifications
│  │  └─ menubar.ts / menus.ts       Native desktop-style menus
│  ├─ styles/
│  │  ├─ tokens.css             Raw palette → semantic tokens (github-light / github-dark / paper)
│  │  ├─ base.css / shell.css / editor.css / overlays.css / highlight.css
│  │  └─ (Tailwind entry and mapping live in src/index.css)
├─ src-tauri/
│  ├─ src/main.rs               Tauri setup and registration of 10 commands
│  ├─ src/commands.rs           Async commands + run_blocking (spawn_blocking)
│  ├─ src/engine.rs             Pure Rust: counts, visible text, source outline, canonicalization
│  ├─ src/fs_ops.rs             Encoding, paths, error mapping, atomic writes
│  ├─ src/events.rs / close_state.rs / startup.rs / url_policy.rs
│  ├─ capabilities/default.json core:default, dialog:default
│  ├─ tauri.conf.json           CSP, asset protocol, NSIS settings
│  └─ Cargo.toml / Cargo.lock
├─ tests/                       Vitest: revision / theme / markdown / roundtrip / text / url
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
| Frontend build | `tsc --noEmit` (TypeScript 7.1.2) passes; Vite 8.4.5 build passes |
| Frontend unit tests | 8 files, **105 passed / 0 failed**: markdown / roundtrip / text / url / revision / theme / platform / packaging-config |
| Rust unit tests | **129 passed / 0 failed**: text engine 48, encoding/atomic I/O 57, URL allowlist 10, startup arguments 11, close state 3 |
| Rust static checks | `cargo fmt --check` passes; `cargo clippy --locked --all-targets -- -D warnings` passes |
| Browser E2E | 16 scenario groups, **304 passed / 0 failed**, no console errors and no `pageerror` |
| Theme visual checks | Three themes at 1180×800 across editor, code, table, outline, menus, dialogs, toasts, plus 640px narrow layout pass |
| Large-document microbenchmark | ~39k characters, 640 top-level blocks: WYSIWYG dispatch 7.04 ms → 0.76 ms per edit (9.3×), 30 full serializations → 0 for 30 edits; source input dispatch 26.68 ms → 0.72 ms (37×). Windows Edge headless; synchronous handler time excludes paint and desktop IPC |
| Cross-platform chrome and lazy loading | Native Windows browser E2E passes 304 checks; simulated macOS / Linux browser probes pass 198 checks (native buttons hidden, macOS traffic-light inset, platform shortcuts, 1180/760/640/390 layout, theme switching at 390); entry JS gzip 369.56 → 309.91 kB |
| Real portable build smoke (Windows x64) | Opened a UTF-8 sample via startup argument, initially 5 words/27 characters; typing updated the unsaved indicator immediately and native Rust statistics reached 7 words/37 characters after ~0.5 s; `Ctrl+S` atomically wrote 47 bytes of UTF-8 without BOM and left no temp file; adding a heading in source mode updated native analysis to 10 words/43 characters; NSIS silent install, launching the installed app, and uninstall cleanup of shortcuts/registry entries pass |
| Multi-platform builds and release | GitHub Actions `CI` runs frontend tests and Rust gates on Windows, Ubuntu 22.04 x64, macOS arm64, and macOS x64 runners; the `Release` workflow builds NSIS, portable zip, `.deb`, AppImage, and DMGs for both Mac architectures, then publishes all assets with one `SHA256SUMS.txt` to GitHub Releases |

> Browser E2E runs without Tauri and covers the Windows custom title bar, TypeScript fallback, and lazy-loaded flows. macOS/Linux chrome layout is verified by simulated-platform probes in real Chromium, while native packages are compiled and packaged on the corresponding GitHub-hosted operating systems. Dragging, native dialogs, and installation on physical macOS/Linux machines remain real-device acceptance items.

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
- **Atomic-write boundaries:** only basic permission bits are preserved, not ACLs, owners, or extended attributes; when the target is a symlink its resolved real file is atomically updated and the link itself is preserved (dangling links fail explicitly), while hard links are still replaced by a new file; a hard process kill may leave `.lullquill-*.tmp` beside the target while the real file remains the complete previous version. There is no automatic backup or version history.
- **No export or printing.** No PDF, HTML, or Word export and no print layout.
- **No find and replace.** No full-text search, regex replace, or go-to-line.
- **No autosave or crash recovery.** Save manually; the app keeps no edit history or recovery copies.
- **No drag-and-drop opening.** Use Open or a startup argument.
- **No image upload or asset management.** Images are inserted by remote URL, `data:image/` URI, or document-relative path; nothing is uploaded or copied into `assets/` automatically. An unsaved new document has no directory basis; save and reopen it (or toggle source mode once) before inserting relative images. Remote images depend on network access and the remote host.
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
