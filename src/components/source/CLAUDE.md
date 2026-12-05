# Source Editor — CodeMirror 6

## Architecture
`SourceEditor.vue` is the CodeMirror-based raw markdown editor. It is a **completely separate component** from `Editor.vue` (Tiptap). They are never mounted simultaneously — App.vue uses `v-if` to switch.

## Mode Switching (CRITICAL)
- **Live-document adapter:** on mount SourceEditor registers `{ capture, load }` with `src/liveDocument.ts` and unregisters on unmount. `capture` writes the rendered tab's text, selection and scroll to tab state (`captureEditorState()` → `saveDocumentText()`); `load(tabId)` shows a reloaded tab through `restoreContent()`. Stores reach the editor only through that module.
- **Source → WYSIWYG:** SourceEditor.vue handles Cmd+/ via a window keydown listener with `stopImmediatePropagation` and calls `toggleEditorMode()`, which captures this editor and then changes the mode. The menu and status bar call the same function.
- **WYSIWYG → Source:** the same `toggleEditorMode()`; the markdown is already saved to tab state before SourceEditor mounts.
- **On mount:** SourceEditor assembles `tab.editorState.frontmatter` + `tab.editorState.markdown` to initialize CodeMirror content.
- **Undo boundary:** tab switches and file reloads (the adapter's `load`) go through `restoreContent()`, which replaces the whole `EditorState` (`view.setState`) so Undo cannot reach the previous document. Do not load content with `dispatch({ changes })` — even with `addToHistory: false`, older history entries replay into the new document.
- **NEVER** add Cmd+/ handling to App.vue — it causes double-fire bugs.
- **Find:** source mode uses `@codemirror/search` (exposed `openFind()`); App.vue routes Cmd+F/H there instead of `findReplaceStore`. Keys owned by window handlers are filtered out of the CodeMirror keymap (`APP_OWNED_KEYS`); add to it when a new app shortcut collides.
- **Outline:** SourceEditor owns the outline while mounted (debounced `updateFromMarkdown` on edits, immediate refresh in `restoreContent()` since `setState` skips update listeners, `navigateToHeading(offset)`), and clears it on unmount — offsets are into front matter + body.

## Source-only tabs
A tab with `tab.sourceOnly` set (not a markdown file, or over the rich-editor size limit — see
`src/utils/documentLimits.ts`) is always shown here, whatever the mode preference. `buildExtensions(true)`
leaves out the markdown language and the math/front-matter highlighters for it: the markdown parser is
quadratic on text with no blank lines and froze the editor on multi-megabyte CSVs. Such a tab also gets no
outline and is stored whole (no front-matter split).

The flag can change under a mounted editor (Save As to another file type, an edit past the size limit):
a watcher swaps `languageCompartment` in place, and the update listener re-decides it on growth only.
Read the editor's text for tab state through `editorText()`, which gives a CRLF file its line endings back.

`renderedTabId` must always name the tab whose text is in the editor: on a tab switch it changes only
when `restoreTab()` loads the new tab, never before.

## CodeMirror Extensions
Custom extensions are in `src/codemirror/`:
- Math highlight and preview
- Frontmatter detection
- MathJax inline preview

## Conventions
- Use CodeMirror 6 API (not legacy CM5)
- Extensions go in `src/codemirror/`
- State updates flow through Pinia stores, not direct DOM manipulation
