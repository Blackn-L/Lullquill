# Lullquill

**Write softly.**

[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Blackn-L/Lullquill/actions/workflows/ci.yml)
[![Rust + Tauri](https://img.shields.io/badge/Rust%20%2B%20Tauri-2.13-000000?logo=rust&logoColor=white)](https://www.tauri.app/)
[![Platform: Windows x64](https://img.shields.io/badge/Platform-Windows%20x64-0078D6)](#download-and-install-windows-x64)

English | [简体中文](README.md)

Lullquill (**Lull** + **Quill**) is a quiet sheet of paper for your words: a lightweight, Typora-style WYSIWYG Markdown editor for Windows x64. There is no source/preview split, no account, no cloud sync, and no pop-up noise. You type Markdown directly in the document and the syntax turns into typeset content as you go.

The desktop shell is built with **Rust and Tauri 2.13**. The editing engine is **TypeScript with TipTap 3 / ProseMirror**, and the interface is native TypeScript with hand-written CSS. Lullquill ships a single GitHub light theme and concentrates on one thing: making basic writing feel good.

![Lullquill welcome screen](docs/screenshots/overview.png)

## Why Lullquill

- **What you see is what you write.** Headings, emphasis, lists, tasks, quotes, code blocks, tables, and images all live on the same page. No switching back and forth to a preview.
- **Small on purpose, complete where it matters.** Lullquill covers everyday Markdown and GitHub Flavored Markdown (GFM) without piling on features you rarely use.
- **Local first.** Opening, editing, and saving happen on your machine. Your files stay ordinary `.md` documents with no lock-in and no network requirement.
- **A quiet interface.** GitHub-inspired light typography, a single writing column, restrained motion, and respect for the system's reduced-motion preference.

## Features

### WYSIWYG editing

- Type Markdown directly and see it rendered in place:
  - `# ` through `###### ` create headings 1–6; horizontal-rule syntax such as `---` inserts a divider.
  - `**bold**`, `*italic*`, `~~strikethrough~~`, `` `inline code` ``, `[text](link)`, and `![alt](image)` become formatted content as you type.
  - `- `, `* `, and `+ ` start bullet lists; `1. ` starts an ordered list; `> ` starts a blockquote; fenced code blocks such as ```` ```rust ```` get syntax highlighting.
  - Task lists accept `- [ ] `, `1. [x] `, and nested lists. Inside an existing task item, typing `[ ] ` or `[x] ` toggles only that item's state instead of leaving a literal marker. Clicking the checkbox works too.
- Pasting Markdown parses it into rich content, including headings, lists, tasks, quotes, tables, and code blocks. A single line of inline Markdown stays inline when pasted into a paragraph. Rich HTML copied from web pages keeps its structure, while ordinary plain text is left alone.
- GFM tables with column alignment. When the caret is inside a table, a contextual toolbar offers **add row, add column, delete row, delete column, and delete table**. `Tab` / `Shift+Tab` move between cells.
- Fenced code blocks are highlighted with [lowlight](https://github.com/wooorm/lowlight) in GitHub light colors. `Tab` indents; `Ctrl+Enter` starts a new paragraph after the block.
- Undo/redo, list indent/outdent, clear formatting, and other basic editing commands.
- The status bar shows live word and character counts. Each CJK character counts as one word; a contiguous run of Latin letters or digits counts as one word; punctuation is ignored. Characters count non-whitespace code points. Both modes use the same rules.

### A Typora-style workspace

- A borderless window with a custom title bar: brand mark, Chinese menu bar (File / Edit / Paragraph / Format / View / Help), centered document name with an unsaved dot, outline button, and minimize / maximize-restore / close buttons. Drag the bar to move the window; double-click to maximize.
- GitHub light Markdown styling: a centered writing column, heading rules, quote bars, inline-code background, link and checkbox colors, table headers, and code highlighting.
- **Outline sidebar** (`Ctrl+Shift+L`): headings are indented by level and the active section follows the caret or scroll position. Clicking a heading scrolls smoothly and moves the caret there. Whether the sidebar is open is remembered locally and never written into your document.
- **Source mode** (`Ctrl+/`): switch between the rendered document and its raw Markdown. Editing in source mode updates word counts, unsaved state, and the outline live; returning to WYSIWYG reparses and resynchronizes the document. `Tab` inserts two spaces and `Shift+Tab` removes leading indentation.
- Link, image, keyboard-shortcut, and About dialogs. Menus work with the mouse, arrow keys, Enter, Esc, and click-outside dismissal. Modals trap focus and restore it on close.
- Lightweight toasts, and non-essential motion is disabled under `prefers-reduced-motion`.

### Local file workflow

- New, Open, Save, Save As, and Quit. Open and Save use native Windows dialogs filtered for Markdown text.
- Accurate unsaved tracking: the current normalized Markdown is compared with the baseline from the last open or save. If you edit and then undo back to the original content, the document becomes clean again instead of reporting a false change.
- New, Open, Quit, and system close requests (`Alt+F4`, closing from the taskbar, and so on) all use the same **Save / Don't Save / Cancel** prompt when there are unsaved changes. The original action continues only after a successful save; canceling Save As or failing to write keeps the document open.
- Reads UTF-8 (with or without BOM) and BOM-marked UTF-16 LE/BE, normalizes line endings to LF, and reports invalid encodings instead of silently replacing characters. Saves as UTF-8 without BOM. A path with no extension gets `.md` appended.
- Open a Markdown file directly from a startup argument, including paths with Chinese characters or spaces. Only the first non-option argument is used.
- Clicking a link only moves the caret. `Ctrl+Click` hands it to the operating system, and only `http://`, `https://`, and `mailto:` targets are allowed.
- Images can use remote `http(s)` URLs, `data:image/` URIs, or local relative paths. Relative images resolve against the directory of the currently open file, render through the Tauri asset protocol, and keep their original relative path when written back to Markdown.

## Screenshots

| Writing directly in the document | Outline sidebar |
| --- | --- |
| ![WYSIWYG writing view](docs/screenshots/editing.png) | ![Outline sidebar](docs/screenshots/outline.png) |

A bundled sample lives at [`examples/示例文档.md`](examples/示例文档.md). Open it with Lullquill to try the editor on real content.

## Download and install (Windows x64)

> Lullquill is currently at **v0.1.0**. Release installers and the portable archive are distributed through this repository's GitHub Releases; binaries are not committed to the source tree. Install only from the official Releases or from a build you produced yourself.

### Where to get it

- **GitHub Releases**: download the `v0.1.0` assets from this repository's Releases page once published. Every release also includes `SHA256SUMS.txt`.
- **Local build output**: after building and packaging from source, artifacts are placed in `release/`, which is ignored by Git:

| Artifact | Description |
| --- | --- |
| `release/Lullquill_0.1.0_x64-setup.exe` | NSIS installer. Installs per user (`currentUser`, no administrator rights required), creates Start Menu and desktop shortcuts, and includes an uninstaller. |
| `release/Lullquill_0.1.0_windows-x64-portable.zip` | Portable build. Extract and run; contains `Lullquill.exe`, `WebView2Loader.dll`, `使用说明.txt` (usage notes), and `示例文档.md` (sample document). |
| `release/SHA256SUMS.txt` | SHA-256 checksums for the two distributable files above. |

### Verify your download

Checksums are written for each build to `release/SHA256SUMS.txt` or to the GitHub Release assets. To check a downloaded file in PowerShell:

```powershell
Get-FileHash -Algorithm SHA256 .\Lullquill_0.1.0_x64-setup.exe
# Compare the digest with the same file name in SHA256SUMS.txt (case-insensitive)
```

**System requirements**

- Windows 10 or Windows 11, x64.
- Microsoft Edge WebView2 Runtime. Windows 11 normally includes it; if it is missing, install the Evergreen Runtime from Microsoft's official channels.
- The installer and portable archive are about 2 MiB each and do not bundle the WebView2 Runtime. Extracting and running require a writable user temporary directory.

**Installer**

1. Run `Lullquill_0.1.0_x64-setup.exe` and follow the wizard.
2. Launch Lullquill from the Start Menu or the desktop shortcut.
3. Uninstall through Settings → Apps or the Start Menu entry to remove the application and shortcuts.

**Portable build**

1. **Fully extract** `Lullquill_0.1.0_windows-x64-portable.zip` into a writable folder. Do not run it from inside the archive preview.
2. Make sure `WebView2Loader.dll` sits next to `Lullquill.exe`. A GNU-toolchain build of `Lullquill.exe` dynamically depends on this DLL and will not start without it.
3. Double-click `Lullquill.exe`. If you move the portable build, move the whole folder.

> **About SmartScreen**: the Windows executables are not currently code-signed, so Microsoft Defender SmartScreen may warn on first launch. Continue only if the file came from this repository or a build you trust and its SHA-256 matches the official checksum. Do not download binaries from unofficial mirrors.

## Quick start

1. The first launch opens an editable welcome document. It is an ordinary draft and is never written back to the installation directory automatically.
2. Press `Ctrl+N` for an empty document and start writing. Try `# Heading`, `- list`, `> quote`, or a fenced code block to see Markdown render as you type.
3. Press `Ctrl+S` to save. The first save opens the native Save As dialog; a name without an extension is saved as `.md`. When the unsaved dot disappears and the status bar says “已保存” (saved), the content is on disk.
4. Press `Ctrl+Shift+L` to open the outline. Press `Ctrl+/` to inspect or edit the raw Markdown, then press it again to return to the rendered view.
5. Press `Ctrl+O` to open an existing `.md` file, or pass a file path as the first argument to `Lullquill.exe`.

## Keyboard shortcuts

On Windows the modifier is `Ctrl`. The same reference is available inside the app under Help → Keyboard Shortcuts; menus also show shortcuts and whether an action is available in the current mode.

| Area | Shortcuts |
| --- | --- |
| File | `Ctrl+N` New · `Ctrl+O` Open · `Ctrl+S` Save · `Ctrl+Shift+S` Save As · `Ctrl+Q` Quit |
| Edit | `Ctrl+Z` Undo · `Ctrl+Y` Redo · `Ctrl+X` / `Ctrl+C` / `Ctrl+V` / `Ctrl+A` Cut / Copy / Paste / Select All |
| Paragraph | `Ctrl+0` Paragraph · `Ctrl+1` … `Ctrl+6` Heading 1–6 · `Ctrl+Shift+Q` Blockquote · `Ctrl+Shift+K` Code block · `Ctrl+Shift+[` Ordered list · `Ctrl+Shift+]` Bullet list · `Ctrl+Shift+X` Task list · `Ctrl+T` Insert a 3×3 table with a header row |
| Inline format | `Ctrl+B` Bold · `Ctrl+I` Italic · `Alt+Shift+5` Strikethrough · `Ctrl+E` Inline code · `Ctrl+K` Link · `Ctrl+Shift+I` Image |
| View | `Ctrl+Shift+L` Toggle outline · `Ctrl+/` Toggle source mode |
| Editing tips | `Ctrl+Enter` in a code block starts a paragraph after it · `Tab` / `Shift+Tab` indent or outdent lists and tasks · `Tab` / `Shift+Tab` move between table cells · `Ctrl+Click` opens an external link · `Esc` closes menus and dialogs |

Paragraph and inline-format commands apply in WYSIWYG mode only. Source mode keeps file, view, clipboard, and native undo/redo behavior. A horizontal rule can be inserted with its input rule or from the Paragraph menu.

## Architecture

Lullquill uses a **Rust desktop shell plus a TypeScript editing frontend**. It is neither a pure Rust GUI nor a React/Vue application.

| Layer | Technology | Responsibilities |
| --- | --- | --- |
| Desktop shell | Rust + Tauri 2.13 | Borderless window and window controls, close interception and `force_close`, native dialog plugin, file decoding and text I/O, external-link allowlist, startup arguments, window-event bridge |
| Editing core | TypeScript + TipTap 3 / ProseMirror + `@tiptap/markdown` + lowlight | Rich document model, input rules, clipboard parsing, GFM round-trip serialization, syntax highlighting, table and task editing |
| Interface | Native TypeScript + hand-written CSS | Custom title bar, Chinese menus, outline, status bar, modals, toasts, GitHub light theme, responsive layout |
| Build and packaging | Vite 7, tsc, Tauri CLI 2.13, NSIS | Type checking, frontend bundling, optimized Rust release builds, Windows installer and portable distribution |

```text
┌──────────────────────── WebView2 frontend (src/) ────────────────────────────┐
│  Native TypeScript UI: title bar · menus · outline · status · dialogs · toast│
│                              │ calls / events                                │
│                              ▼                                               │
│  App controller app.ts: document state · dirty check · save/close · shortcuts│
│          │                                        │                          │
│          ▼                                        ▼                          │
│  TipTap 3 / ProseMirror  ◀── Markdown parse/serialize ──▶  pure lib/         │
│  input rules · tables · tasks · lowlight · relative images  markdown/text/url│
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ Tauri IPC: invoke commands / emitted events
┌───────────────────────────────▼──────────────────────────────────────────────┐
│ Rust + Tauri 2.13 (src-tauri/)                                               │
│ commands.rs → fs_ops.rs (encoding/paths/I/O) · url_policy.rs (URL allowlist) │
│              startup.rs (startup args) · close_state.rs (close flag)         │
│ events.rs: CloseRequested → app-close-requested; Resized → window-maximized  │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                ▼
             Windows: local file system · native dialogs · default browser/mail
```

For module responsibilities, the close state machine, command contracts, Markdown normalization rules, and extension guides, see [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (Chinese).

## Project layout

```text
Lullquill/
├─ src/                         Frontend TypeScript source
│  ├─ main.ts                   Entry: mount styles and the app controller
│  ├─ app.ts                    Document lifecycle, modes, outline, shortcuts, table toolbar
│  ├─ bridge.ts                 Thin facade over Tauri invoke/events/native dialogs
│  ├─ editor/
│  │  ├─ extensions.ts          TipTap setup: task input rule, link/image serializers, image resolution
│  │  └─ paste.ts               Clipboard Markdown parsing and insertion
│  ├─ lib/
│  │  ├─ markdown.ts            Normalization, paste detection, source outline extraction
│  │  ├─ text.ts                Word and character statistics
│  │  ├─ url.ts                 Link/image normalization and safety helpers
│  │  ├─ welcome.ts             Welcome document
│  │  └─ icons.ts               Inline SVG icons
│  ├─ ui/                       menubar / menus / modal / dialogs
│  └─ styles/                   base / shell / editor / highlight / overlays
├─ src-tauri/                   Rust desktop shell
│  ├─ src/main.rs               Build the Tauri app, register plugins and commands
│  ├─ src/commands.rs           Eight Tauri commands callable from the frontend
│  ├─ src/fs_ops.rs             Decoding, newline normalization, paths, file I/O, unit tests
│  ├─ src/url_policy.rs         External-link allowlist and unit tests
│  ├─ src/startup.rs            Startup-argument selection and unit tests
│  ├─ src/events.rs             Window events → frontend events
│  ├─ src/close_state.rs        Forced-close flag and unit tests
│  ├─ capabilities/default.json Main-window permissions: core:default, dialog:default
│  ├─ tauri.conf.json           Window, CSP, asset protocol, NSIS configuration
│  ├─ Cargo.toml / Cargo.lock   Dependencies and reproducible builds
│  └─ icons/                    Application icons
├─ tests/                       Vitest suites: markdown / roundtrip / text / url
├─ scripts/
│  ├─ e2e-check.mjs             End-to-end checks in local headless Edge
│  └─ visual-check.mjs          Multi-size visual-check screenshots
├─ examples/示例文档.md         Optional practice document
├─ docs/
│  ├─ ARCHITECTURE.md           Architecture and extension guide (Chinese)
│  ├─ TESTING.md                Test strategy, checklists, troubleshooting (Chinese)
│  ├─ RELEASE.md                Maintainer release manual (Chinese)
│  └─ screenshots/              Product screenshots (tracked in Git)
├─ assets/icon.svg              Brand icon source
├─ public/                      Static assets copied by Vite
├─ .github/                     CI, issue forms, PR template, Dependabot
├─ release/                     Local distributables (gitignored, never committed)
└─ package.json / vite.config.ts / tsconfig.json
```

## Development, testing, and building

### Requirements

- Windows 10/11 x64 with PowerShell.
- Node.js 20 or newer and npm (CI uses Node 22).
- Rust stable with `rustc` and `cargo` on `PATH`. The development machine uses `rustc 1.100.1` with `x86_64-pc-windows-gnu`; CI uses the default MSVC toolchain on `windows-latest`. Both build and test.
- Microsoft Edge WebView2 Runtime. Browser E2E also needs Microsoft Edge installed locally; `playwright-core` does not download a separate browser.

### Commands

```powershell
# Install dependencies (use npm ci in a clean or CI environment)
npm install

# Browser-only preview at http://127.0.0.1:1420/
# Editing, menus, outline, and source mode work; native dialogs and window controls explain that preview does not support them
npm run dev

# Type-check the frontend and build production assets into dist/
npm run build

# Frontend unit tests (Vitest)
npm test

# Rust unit tests (Tauri macros need dist/ to exist, so run npm run build first)
cargo test --manifest-path src-tauri/Cargo.toml --locked

# Desktop debug build: Tauri has no devUrl configured, so cargo run embeds dist/
npm run build
cargo run --manifest-path src-tauri/Cargo.toml

# Release build plus NSIS installer (runs npm run build first)
npm run tauri build -- --bundles nsis
```

- The raw NSIS output is under `src-tauri/target/release/bundle/nsis/`. Before distribution, maintainers stage it into `release/` with the documented names and checksums; see [`docs/RELEASE.md`](docs/RELEASE.md).
- The Rust release executable is under `src-tauri/target/release/`. Portable distribution must include `WebView2Loader.dll` beside it; GNU builds depend on that DLL at runtime.
- Linking a release with the GNU toolchain may print `.rsrc merge failure: multiple non-default manifests`. This known warning comes from merging resource manifests and is harmless; release artifacts still must pass install, launch, and uninstall checks.
- Browser E2E: run `npm run dev` in one terminal, then `node scripts/e2e-check.mjs` in another. The script drives local Edge with real keyboard and mouse input and writes screenshots and a report to the gitignored `scripts/screenshots/`. Scenario filtering, environment variables, and the full acceptance checklist are in [`docs/TESTING.md`](docs/TESTING.md) (Chinese).

## Verification (v0.1.0 baseline)

The numbers below are the local v0.1.0 baseline. For the latest run, see the repository's CI runs and the pre-release verification.

| Check | Result |
| --- | --- |
| Frontend unit tests (Vitest) | 4 files, **44 passed / 0 failed** |
| Rust unit tests (`cargo test`) | **68 passed / 0 failed**: file I/O, encodings, newlines, paths, URL allowlist, close state, startup arguments |
| Browser E2E (local headless Edge, real keyboard input) | 15 scenario groups, **283 passed / 0 failed**, with no console errors and no `pageerror` |
| Production frontend build | `tsc --noEmit` passes; Vite build passes; the production bundle contains no development-only debug hook |
| Real release executable | Task input rules, nested lists, and menu Esc regression pass; opening a UTF-8 file from a startup argument, rendering a local relative image, writing to disk with `Ctrl+S` after editing, close interception, and quitting without saving all pass |
| Native dialogs (release) | Windows Save As (appends `.md` when missing, updates the title, clears dirty state) and Open (Chinese-named sample document) pass |
| NSIS installer | Silent install into a temporary directory succeeds; the install directory contains `Lullquill.exe`, `WebView2Loader.dll`, and the uninstaller; Start Menu/desktop shortcuts and uninstall registration are present; the installed app renders; silent uninstall removes the directory, shortcuts, and registry entries |
| Portable archive | Runs after full extraction; `Lullquill.exe` depends only on Windows system DLLs and the adjacent `WebView2Loader.dll`, with no MinGW runtime dependency |

## Scope and known limitations

v0.1.0 deliberately focuses on **basic WYSIWYG Markdown writing plus open/save**. It does **not** include:

- **Only the GitHub light theme.** There is no dark mode, theme picker, or custom CSS.
- **No export or printing.** No PDF, HTML, or Word export, and no print layout.
- **No find and replace.** No full-text search, replace, regex search, or go-to-line.
- **No autosave or crash recovery.** Save manually; the app keeps no edit history or backup copies.
- **No drag-and-drop opening.** Drop a file on the window does nothing; use Open or a startup argument.
- **No image upload or asset management.** Images are not uploaded to a host and are not copied into `assets/` automatically. Insert an image by address: a remote URL, a data URI, or a path relative to the document.
- **No math formulas, Mermaid diagrams, footnotes, table-of-contents syntax, raw HTML blocks, collaboration, or plugin system.** There is also no spell checking, multi-tab editing, or recent-files list.
- **Relative image resolution.** Relative paths resolve against the directory of the **currently open file**. An unsaved new document has no directory basis; save and reopen it (or toggle source mode once) before inserting a relative-path image. Remote images depend on network access and the remote host.
- **Markdown round trips normalize the text.** Tables are padded to align columns; runs of blank lines outside fenced code blocks collapse, and leading/trailing blank lines are trimmed. Inside fences, blank lines, indentation, and trailing spaces are preserved. Unsupported HTML is ignored or downgraded according to the editor schema; byte-for-byte preservation of the original formatting is not guaranteed.
- **Windows x64 only.** No macOS/Linux packages and no ARM64 release.
- **Unsigned Windows executables.** SmartScreen may warn. Check the source and SHA-256. There is no built-in auto-updater.
- **Large documents.** Every edit serializes and normalizes the whole Markdown document for dirty tracking and statistics, so very large files may feel delayed. See the architecture document for performance notes.

## Contributing

Bug reports, feature suggestions, documentation improvements, and code contributions are welcome. Please read:

- [`CONTRIBUTING.md`](CONTRIBUTING.md) — development setup, workflow, tests, and code style (Chinese).
- [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) — Contributor Covenant v2.1, with reporting and enforcement notes.
- [`SECURITY.md`](SECURITY.md) — how to report vulnerabilities privately and what the security boundary is (Chinese). Do not disclose vulnerability details in a public issue.
- [`SUPPORT.md`](SUPPORT.md) — where to ask usage questions, report bugs, suggest features, or report security issues (Chinese).
- [`CHANGELOG.md`](CHANGELOG.md) and [`ROADMAP.md`](ROADMAP.md) — release history and future directions. The roadmap is not a schedule commitment.

## License

Lullquill is released under the [MIT License](LICENSE). Copyright (c) 2026 Lullquill Contributors. Third-party dependencies remain under their own licenses. Lullquill is not affiliated with Typora, GitHub, or Microsoft; those names are used only to describe design inspiration or compatible formats.
