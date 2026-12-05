/**
 * The live document: the open tab's content while an editor holds it.
 *
 * Tab state (`Tab.editorState`) is what stores read, save and export. The
 * mounted editor (Editor.vue or SourceEditor.vue, never both) holds the newest
 * content and registers here as the adapter that can hand it over.
 */
import { useEditorModeStore } from './stores/editorMode'
import { useTabsStore } from './stores/tabs'

/** What a mounted editor provides. */
export interface LiveEditor {
  /** Write the editor's content, selection and scroll into its tab's state. */
  capture(): void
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
