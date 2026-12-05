# Stores — Pinia State Management

## Pattern
All stores use the composable (setup) style with `defineStore`:

```ts
export const useMyStore = defineStore('myStore', () => {
  const value = ref<Type>(default)
  const derived = computed(() => ...)
  function action() { ... }
  return { value, derived, action }
})
```

## Rules
- One store per domain — don't put unrelated state in the same store
- Use `ref()` for state, `computed()` for derived, plain functions for actions
- Prefer `computed()` over `watch()` when possible
- Store files go in `src/stores/`, named after the domain (e.g., `tabs.ts`, `preferences.ts`)
- Avoid circular imports between stores — use lazy `import()` if needed (see tabs.ts → autoSave.ts pattern)

## Testing
- Every behavior-changing store should have focused tests in
  `src/__tests__/stores/`.
- Test with `createPinia()` + `setActivePinia()` in `beforeEach`
- Stores call the backend through `src/backend.ts`, never `invoke` directly.
- In store tests, stand in for the backend with `installFakeBackend()` from
  `src/__tests__/helpers/fakeBackend.ts` (in `beforeEach`); it replaces the `''`-for-everything `invoke`
  mock from setup.ts with an in-memory disk and session. Direct command behavior belongs to Rust
  or IPC integration coverage.

## Existing Stores
- `tabs.ts` — Tab CRUD, active tab, content persistence
- `preferences.ts` — Theme, font, editor settings with localStorage persistence
- `autoSave.ts` — Debounced save, conflict detection
- `editorMode.ts` — WYSIWYG/source mode preference and the mode in effect (switch with `toggleEditorMode()`)
- `sidebar.ts` — File tree visibility and folder state
- `outline.ts` — Heading extraction and navigation
- `findReplace.ts` — Search/replace panel state
- `focusMode.ts` — Focus mode toggle
- `typewriterMode.ts` — Typewriter mode toggle
- `wordCount.ts` — Word/character/line counting
- `session.ts` — Session save/restore
- `recentFiles.ts` — Recent files tracking

## The live document (`src/liveDocument.ts`, not a store)
The mounted editor holds newer content than tab state. A store that reads a tab's content at a
boundary calls `captureLiveDocument()` first; one that replaces a tab's content from disk calls
`loadDocument(tabId, content)`. Stores never dispatch window events to the editors. In store tests,
stand in for the editor with `fakeLiveEditor(capture)` from `src/__tests__/helpers/fakeLiveEditor.ts`.
`saveEditorState` drops the TipTap `doc` whenever `markdown` is written without one.
