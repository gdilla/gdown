# CLAUDE.md — Leaf

Leaf is a Typora-inspired markdown editor built with Tauri 2 + Vue 3 + Tiptap v3.
GitHub: https://github.com/gdilla/gdown

## Quality Gates

`HARNESS.md` is the canonical workflow and review-evidence guide. This file
owns Leaf's architecture and coding conventions.

For a PR, run:

```bash
pnpm verify:pr    # typecheck, lint, clippy, rustfmt, Vitest, Rust tests, Vite build
```

For an explicitly requested release, run:

```bash
pnpm verify:release  # PR gate plus optimized macOS .app build
```

## Feature Development Protocol

Read `HARNESS.md` for the canonical worktree, verification, review, and release
workflow. Keep feature work in `worktrees/<kind>/<slug>` on a dedicated branch,
then run `pnpm verify:pr` before reporting it ready.

**Worktree rules:** Always create worktrees inside `Leaf/worktrees/` — NEVER as siblings in `../` (that pollutes the parent projects folder). Run `pnpm install --frozen-lockfile` in each new worktree. Multiple features can run in parallel in separate worktrees.

## Done Criteria

A PR is ready when:
- All PR gates pass (`pnpm verify:pr`)
- Tests cover the new behavior
- No `any` types introduced
- CSS uses custom properties only (no hardcoded colors)
- CLAUDE.md updated if architecture changed
- After every PR, suggest improvements to CLAUDE.md and HARNESS.md based on what was learned

## Escalation Policy — Ask the Human

- Tauri permission/capability changes
- New dependency additions
- Architecture changes (new stores, new extension patterns)
- Anything touching mode switching between WYSIWYG and source

---

## Tech Stack

- **Framework:** Vue 3 + TypeScript 5.9 (strict), `<script setup>` Composition API
- **Desktop shell:** Tauri 2 (Rust backend in `src-tauri/`)
- **Rich editor:** Tiptap v3 (WYSIWYG mode) — 20+ custom extensions
- **Source editor:** CodeMirror 6 (raw markdown mode) — `src/components/source/SourceEditor.vue`
  (lazy-loaded: App.vue uses `defineAsyncComponent`, so CodeMirror stays out of the startup chunk)
- **State:** Pinia 3 — one store per domain in `src/stores/`
- **Build:** Vite 7
- **Package manager:** pnpm (NEVER use npm or yarn)
- **Testing:** Vitest + @vue/test-utils + jsdom
- **Linting:** ESLint (flat config) + Prettier + Clippy + rustfmt
- **CI:** GitHub Actions (`.github/workflows/ci.yml`)
- **Diagrams:** Mermaid 11 (lazy-loaded — only on first render)
- **Math:** KaTeX (eager) + MathJax (lazy-loaded — only on first render)
- **Markdown parsing:** markdown-it (MD→HTML) + Turndown (HTML→MD)
- **Tables:** `@tiptap/extension-table` + custom Turndown rules

## App Identity

- **App name:** Leaf (was "gdown" — fully renamed)
- **Bundle ID:** `com.gautambanerjee.leaf`
- **Cargo package:** `leaf` / lib: `leaf_lib`
- **macOS .app:** `src-tauri/target/release/bundle/macos/Leaf.app`
- **DMG:** `src-tauri/target/release/bundle/dmg/Leaf_0.1.0_aarch64.dmg`

## Project Structure

```
Leaf/
├── src/
│   ├── App.vue               — Root; keyboard shortcuts, Tauri event listeners, v-if Editor/SourceEditor
│   ├── backend.ts            — The Rust backend: one typed function per Tauri command, plus errorMessage()
│   ├── liveDocument.ts       — Owner of the editor ↔ tab-state handoff (capture, mode switch, reload)
│   ├── __tests__/            — Vitest tests (mirrors src/ structure)
│   ├── components/
│   │   ├── Editor.vue        — Tiptap WYSIWYG editor (only mounted in wysiwyg mode)
│   │   ├── source/
│   │   │   └── SourceEditor.vue  — CodeMirror source editor (only mounted in source mode)
│   │   ├── StatusBar.vue     — Save status, path display, panel toggles, mode toggle
│   │   ├── sidebar/          — File tree, outline panel
│   │   ├── tabs/             — Tab bar and tab items
│   │   └── preferences/      — Preferences window (4 panes)
│   ├── extensions/           — Custom Tiptap extensions (GdownTable, MermaidBlock, etc.)
│   ├── stores/               — Pinia stores (tabs, autoSave, preferences, editorMode, etc.)
│   ├── utils/
│   │   ├── markdownConverter.ts  — htmlToMarkdown (Turndown) + markdownToHtml (markdown-it)
│   │   └── frontmatter.ts        — YAML front-matter parsing
│   ├── codemirror/           — CodeMirror extensions (math highlight, frontmatter, mathjax preview)
│   └── style.css             — CSS custom properties for all themes
├── src-tauri/
│   ├── src/
│   │   ├── lib.rs            — Tauri setup, menu builder, event handlers
│   │   ├── main.rs           — Entry point (calls leaf_lib::run())
│   │   └── commands/         — fs.rs, export.rs, session.rs, ai_files.rs, mod.rs
│   └── tauri.conf.json       — App config (productName: "Leaf", identifier: com.gautambanerjee.leaf)
├── .github/workflows/ci.yml  — CI: canonical `pnpm verify:pr` gate
├── eslint.config.js          — ESLint flat config (Vue 3 + TS)
├── vitest.config.ts          — Vitest configuration
└── public/
```

## Code Conventions

- Always `<script setup lang="ts">` — no Options API
- No hardcoded colors — use CSS custom properties (`var(--text-primary)`, `var(--sidebar-border)`, etc.)
- Themes are pure CSS: add `[data-theme="name"]` block in `style.css` + entry in `preferences.ts` ThemeMode
- Custom Tiptap extensions in `src/extensions/`, named `Gdown*`
- Pinia stores: one file per domain, composable style (not options)
- Prefer `computed()` over watchers
- Every new feature MUST include tests in `src/__tests__/`

## Architecture: Mode Switching (critical — many bugs here)

The WYSIWYG/source switch uses `v-if` in App.vue — **two separate components**, not v-show:

```html
<Editor v-if="editorModeStore.mode === 'wysiwyg'" />   <!-- Tiptap -->
<SourceEditor v-else />                                  <!-- CodeMirror -->
```

**Content handoff protocol** — `src/liveDocument.ts` owns it. Tab state (`Tab.editorState`) is what
stores read; the mounted editor holds the newest content and registers with the module as its adapter
(`registerLiveEditor({ capture, load })` on mount, unregistered on unmount). Everything else calls the
module, never an editor and never a window event:
1. Make tab state current: `captureLiveDocument()` before any read of a tab's content at a boundary
   (save, export, copy, session, close, quit). It calls the adapter's `capture` (Editor.vue: flush the
   200 ms coalesced snapshot; SourceEditor.vue: write its text) and is a no-op returning `false` when no
   editor is mounted (an image tab, or while the async SourceEditor is still loading).
2. Switch mode: `toggleEditorMode()`, the same call in both directions and from every entry point (menu,
   status bar, both editors' Cmd+/). Order: capture → drop the TipTap `doc` when going to source →
   `editorModeStore.setMode()` (re-decides `sourceOnly`, refuses rich mode with a notice, else changes
   the preference) → the `v-if` swaps editors. The editor that mounts reads tab state: Editor.vue
   `onMounted` → `restoreState()` loads the TipTap JSON `doc` when present and there is no front-matter,
   otherwise front-matter + markdown as HTML.
3. Reload from disk: `loadDocument(tabId, content)` (autoSave's `applyDiskContent`) writes tab state,
   then calls the adapter's `load(tabId)`. The editor takes body and front matter from tab state.
4. Stored shape: editors write their text with `saveDocumentText(tabId, text, rest)`, which splits it
   as the tab stores it (source-only tabs whole). `tabsStore.saveEditorState` drops `doc` whenever
   `markdown` is written without one, so only Editor.vue's full capture (JSON + the markdown serialised
   from it) ever stores a non-null `doc`; nobody else passes `doc: null` by hand.
5. Undo boundary: every programmatic load (mount, tab switch, external/conflict reload) resets undo
   history — Editor.vue `resetUndoHistory()`, SourceEditor.vue `restoreContent()` → `view.setState()`.
   Never load a document with a plain `setContent`/`dispatch({ changes })` alone (Undo would cross tabs).

**Source-only tabs and size limits** (`src/utils/documentLimits.ts` holds the limits and the measurements
behind them):
- `Tab.sourceOnly` is set when a tab is created: `'plain-text'` for any file that is not markdown
  (`.md .markdown .mdown .mkd .txt .text`), `'too-large'` for a document over `MAX_RICH_CHARS` (200 KB).
  The rich editor rewrites what it loads as markdown (a CSV comes back with rows joined), and converts
  the whole document on every edit, so it must never load such a tab.
- `editorModeStore.mode` is the mode **in effect**: `'source'` whenever the active tab is source-only,
  otherwise the user's preference. Rich mode is refused with a notice on a source-only tab (`setMode`,
  reached through `toggleEditorMode()`).
  Switching between a rich tab and a source-only tab therefore swaps Editor/SourceEditor through the
  `v-if`, like an image tab does — not through the handoff protocol above.
- Size only bounds work that is linear in the document. Work that can be quadratic is kept away from
  source-only tabs altogether: SourceEditor loads them as plain text (the markdown parser takes 67 s on a
  4 MB CSV) and builds no outline for them (the heading scan takes 62 s on 1 MB that opens with an unclosed
  link-reference title), and `wordCount` counts them in one plain pass (its markdown-stripping patterns
  take 33 s on a 440 KB CSV of `<LOD` values).
- A source-only tab is stored whole (`splitDocument(content, true)`: `frontmatter` is null and `markdown`
  is the entire file). In a plain-text file a leading `---` block is content, not front matter, so saving
  cannot rewrite it; in a large markdown file it avoids re-parsing the front matter on every keystroke.
  Front matter counts towards the 200 KB limit (`tabSourceOnlyReason`).
- `sourceOnly` is a stored decision, re-made at fixed points — never derive it live, or a paste in the
  rich editor would swap editors mid-edit. The points: open, disk reload and session recovery; Save As
  (`setFilePath`); a tab becoming active (a sync watcher on `activeTabId` in `tabs.ts`, so every way of
  activating a tab is covered); a mode request in either direction (`setMode`, which `toggleEditorMode()`
  calls after the outgoing editor's capture); and, growth only, each source-editor edit (the language is switched off inside the
  crossing transaction itself, by a `transactionExtender`, so a large paste is never parsed; both measure
  the editor's text, and the tab is stored whole from that edit on). SourceEditor and `wordCount` watch the active tab's flag, because it can change without a tab
  switch (SourceEditor swaps its language through `languageCompartment`, keeping cursor and undo).
- A source-only tab is saved byte for byte: SourceEditor restores CRLF line endings on every read of
  its text (`editorText`), since CodeMirror reads CRLF and writes LF.
- SourceEditor's `renderedTabId` is the tab whose text is in the editor. On a tab switch it moves only
  when the new tab is loaded (`pendingTabId` covers the gap): a `captureLiveDocument()` in between must
  save the outgoing document to its own tab. Moving it early wrote one tab's text into another.
- `read_file` takes the open-size limit (`MAX_OPEN_BYTES`, 4 MB) on every call — opening, the
  external-change reload and the save-conflict check — and refuses a larger file before reading it; when
  opening, its error text is shown to the user. A reload re-decides `sourceOnly` (`applyDiskContent`).
  Saving is never refused: `writeFileToDisk` warns, once per crossing, when it writes a file over the
  limit (counted in UTF-8 bytes), since Leaf will not reopen it.

**Keyboard shortcut rule:** Cmd+/ is handled by:
- `Editor.vue` window listener (mounted in rich mode) and `source/SourceEditor.vue` window listener
  (mounted in source mode, with `stopImmediatePropagation`); both call `toggleEditorMode()`
- App.vue does NOT handle Cmd+/ (removed to prevent double-fire bug); its menu row calls
  `toggleEditorMode()` for the menu item only

## Dev Workflow

```bash
pnpm dev          # Start Tauri dev server (hot reload, Vite on :1420)
pnpm vite:dev     # Frontend only (no Tauri window)
pnpm verify:pr    # PR gate: typecheck, lint, clippy, rustfmt, tests, Vite build
pnpm verify:release # PR gate plus optimized macOS .app build → Leaf.app
```

## Build & Install (macOS)

Use `/release` after the user has explicitly requested a release. It runs
`pnpm verify:release` before the signing and installation steps below. The
release gate builds and validates the `.app`; `pnpm build` remains an optional
full-distribution command when a DMG is needed.

```bash
# 1. Build and validate the release app bundle
pnpm verify:release
# Output: src-tauri/target/release/bundle/macos/Leaf.app

# Optional full distribution package (including DMG)
# pnpm build
# Outputs: src-tauri/target/release/bundle/macos/Leaf.app
#          src-tauri/target/release/bundle/dmg/Leaf_0.1.0_aarch64.dmg

# 2. Ad-hoc sign (no Apple Developer account needed — personal use only)
codesign --force --deep --sign - \
  src-tauri/target/release/bundle/macos/Leaf.app

# 3. Remove quarantine (if moving from Downloads)
xattr -rd com.apple.quarantine \
  src-tauri/target/release/bundle/macos/Leaf.app

# 4. Install to Applications
cp -r src-tauri/target/release/bundle/macos/Leaf.app /Applications/
```

First launch may show a Gatekeeper prompt — right-click → Open to bypass once.

## Themes

Themes are CSS-only. To add a new theme:
1. Add `[data-theme="name"] { --var: value; ... }` block to `src/style.css`
2. Add `'name'` to `ThemeMode` union in `src/stores/preferences.ts`
3. Add option to `themeOptions` array in `src/components/preferences/AppearancePane.vue`
4. Add `.preview-name { ... }` CSS in AppearancePane.vue's scoped style
5. Add `CheckMenuItemBuilder` entry in `src-tauri/src/lib.rs` Themes submenu + event handler

Current themes: `light`, `dark`, `auto`, `solarized-light`, `solarized-dark`, `github`
(`auto` is resolved to `light`/`dark` in `preferences.ts`; it has no CSS block).

Semantic colour tokens (every colour token in `:root` needs a value in every theme block —
`src/__tests__/theme/colorLiterals.test.ts` enforces this and rejects new colour literals):
- Neutral: `--ink-rgb` (use `rgba(var(--ink-rgb), a)` for hover/pressed tints), `--text-secondary`,
  `--text-emphasis`, `--text-muted`, `--text-faint`, `--text-placeholder`, `--bg-secondary`,
  `--surface-hover`, `--surface-muted`, `--border-color`, `--border-subtle`, `--border-faint`,
  `--border-strong`, `--input-border`, `--button-*`, `--dialog-*`
- Accent: `--accent-color`, `--accent-rgb`, `--accent-hover`, `--accent-text`, `--control-accent(-rgb)`,
  `--link-color`, `--focus-outline(-rgb)`, `--focus-surface`
- Status: `--error-rgb`, `--success-color`, `--success-text`, `--danger-text`, `--system-{green,red}-rgb`,
  `--save-{ok,error}-*`, `--notice-{success,danger,warning}-{bg,text,border}`,
  `--status-{success,danger,info}-{bg,text}`, `--warning-panel-*`, `--math-error-*`
- Code/content: `--code-inline-*`, `--code-block-*`, `--syntax-*`, `--math-source-*`, `--blockquote-*`,
  `--mark-bg`, `--search-{match,current}-{bg,ring}`, `--block-*` (front matter)
- Preferences: `--prefs-*`, `--pref-*`
Exported HTML copies only `.gdown-editor` rules, so content tokens also get light values on
`.gdown-editor.content` in `style.css` — add new content tokens there too.

## Git

- Repo: https://github.com/gdilla/gdown
- Commit style: `feat:`, `fix:`, `chore:`, `perf:` prefixes
- Never commit to main directly
- Pre-commit hook runs lint-staged + typecheck automatically

## Common Mistakes

<!-- Say "Add that to CLAUDE.md Common Mistakes" when Claude makes an error -->

- Switch mode for the user with `toggleEditorMode()` (`src/liveDocument.ts`); it is safe from anywhere.
  `editorModeStore.setMode()` only sets the preference (startup, tests) and does not capture the editor.
- **DO NOT** read a tab's content at a boundary without `captureLiveDocument()` first, and do not add
  window events between stores and editors — add to the adapter in `liveDocument.ts` instead.
- **DO NOT** add Cmd+/ handling to App.vue — it causes double-fire and clears document content.
- **Cargo lib name** is `leaf_lib` (not `gdown_lib`) — main.rs calls `leaf_lib::run()`.
- Mermaid and MathJax are **lazy-loaded** — do not add top-level imports of these packages.
- The source editor is `src/components/source/SourceEditor.vue`; it is mounted only when source mode is active.
- Anything that reads a tab's text to clean up or convert it as markdown must check
  `tab.sourceOnly ?? tabSourceOnlyReason(tab)` first (the Outline panel's whole-document copy does): a source-only tab's
  text is copied or saved as it is, never converted.
- Commands that publish the rich editor's HTML (Export as HTML, Copy as Rich Text) go through
  `richEditorFor()` in App.vue, which says why nothing happened when the source editor is showing.
- **DO NOT** load a tab into the rich editor without checking `tab.sourceOnly`, and do not add per-edit
  work that scans the whole document without checking it against the limits in `documentLimits.ts`.
- **Printing:** on macOS `window.print()` is a Tauri IPC call that needs `core:webview:allow-print` and
  rejects without it. Print through `publishDocument.printDocument()`, which renders the document into
  `#print-root` (shown only by the `@media print` rules in `style.css`, all scoped to `body > #print-root`
  so an element with that id inside a document is unaffected; `@page` supplies the margins,
  because the native print operation sets none). Images in that hidden root must be `loading="eager"`
  (the editor serialises them lazy, which never loads there), and do not `await img.decode()` on an
  image that is not displayed — WebKit never settles it. `collectThemeCss()` skips rules that mention
  `#print-root`: in an exported file they would hide the whole document when it is printed. A print is
  requested from outside App.vue with a `gdown:print` CustomEvent; App.vue sets `detail.started`, a
  promise of whether the print sheet was reached. Source mode prints the editor's own text
  (`SourceEditor.getPrintContent()`, with its tab width), not a re-assembly of tab state. `exportStore.pdfViaPrint` is the one
  test of "this PDF export will be a print": the export dialog reads it to say so beforehand, and
  `runExport` acts on it before any Pandoc-only check (an empty body still prints its front matter). It is true
  only for PDF with no LaTeX engine found **and no Pandoc flags set**: any flags mean "run Pandoc as
  configured" — do not add heuristics for which flags choose an engine (two review rounds each found
  one the heuristic missed). `printDocument()` first asks the `print_supported` command, because before macOS 11 the
  webview's print command does nothing without reporting it.
- **DO NOT** import `invoke` outside `src/backend.ts` (ESLint rejects it). A new command gets one function
  there that owns its name, argument keys and return type, checked against the Rust signature;
  `src/__tests__/backend.test.ts` fails if the name is not registered in `lib.rs`. Turn a caught backend
  error into text with `errorMessage()` from the same module.
- **Tests reach the backend through `installFakeBackend()`** (`src/__tests__/helpers/fakeBackend.ts`): an
  in-memory disk, session and clock behind the mocked `invoke`, with `fail`, `respond`, `hold`,
  `changeOnDisk` and `calls`. Do not write a per-test `if (command === …)` switch or a
  `mockResolvedValueOnce` chain that depends on call order. Without the helper the global mock still
  resolves `''` for any command, typos included.
- **Test files use `.test.ts`** extension (not `.spec.ts`). Tests live in `src/__tests__/` mirroring `src/` structure.
- **Worktree pnpm setup:** `pnpm-workspace.yaml` intentionally denies esbuild build scripts. Do not symlink binaries, approve dependency scripts ad hoc, or bypass hooks with `--no-verify`. Report missing build outputs as a setup/config failure and handle policy changes separately.
