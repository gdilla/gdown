/**
 * The live document: the open tab's content while an editor holds it.
 *
 * Tab state (`Tab.editorState`) is what stores read, save and export. The
 * mounted editor (Editor.vue or SourceEditor.vue, never both) holds the newest
 * content and registers here as the adapter that can hand it over.
 */
import { useEditorModeStore } from './stores/editorMode'
import { useTabsStore } from './stores/tabs'
import { splitDocument } from './utils/frontmatter'
import type { EditorState } from './types/tab'

/** What a mounted editor provides. */
export interface LiveEditor {
  /** Write the editor's content, selection and scroll into its tab's state. */
  capture(): void
  /** Show this tab's state if the editor holds that tab, as a new floor for Undo. */
  load(tabId: string): void
}

let liveEditor: LiveEditor | null = null

/** Called by an editor when it mounts; call the returned function when it unmounts. */
export function registerLiveEditor(editor: LiveEditor): () => void {
  liveEditor = editor
  return () => {
    if (liveEditor === editor) liveEditor = null
  }
}

/**
 * Make tab state current now. Call before reading a tab's content at a
 * boundary (save, export, copy, session, close, mode switch). Returns false
 * when no editor is mounted, in which case tab state is already the newest.
 */
export function captureLiveDocument(): boolean {
  if (!liveEditor) return false
  liveEditor.capture()
  return true
}

/**
 * Switch between the rich and the source editor. The one way to change mode on
 * the user's request, safe from anywhere: the outgoing editor hands over its
 * content first, then `setMode` re-decides `sourceOnly` and refuses rich mode,
 * with a notice, for a tab that must stay in source mode.
 */
export function toggleEditorMode(): void {
  const modeStore = useEditorModeStore()
  const tabsStore = useTabsStore()
  const target = modeStore.isWysiwyg ? 'source' : 'wysiwyg'
  captureLiveDocument()
  // Source mode owns raw markdown; discard the rich editor's JSON snapshot.
  const tabId = tabsStore.activeTabId
  if (target === 'source' && tabId) tabsStore.saveEditorState(tabId, { doc: null })
  modeStore.setMode(target)
}

/**
 * Replace a tab's document with `content` (the whole file, as read from disk)
 * and show it in the mounted editor. Tab state is written first and is the
 * editor's only source for both the body and the front matter.
 */
export function loadDocument(tabId: string, content: string): void {
  saveDocumentText(tabId, content)
  liveEditor?.load(tabId)
}

/**
 * Write a document's whole text into its tab, in the parts the tab stores:
 * body and front matter apart, or the text whole for a source-only tab.
 * `rest` is what the editor captured with it. Only the rich editor passes
 * `doc`; without one the tab's TipTap JSON is dropped (`saveEditorState`).
 */
export function saveDocumentText(
  tabId: string,
  text: string,
  rest: Partial<Pick<EditorState, 'doc' | 'selection' | 'scrollTop'>> = {},
): void {
  const tabsStore = useTabsStore()
  const tab = tabsStore.tabs.find((candidate) => candidate.id === tabId)
  if (!tab) return
  tabsStore.saveEditorState(tabId, { ...splitDocument(text, Boolean(tab.sourceOnly)), ...rest })
}
