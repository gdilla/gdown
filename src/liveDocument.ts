/**
 * The live document: the open tab's content while an editor holds it.
 *
 * Tab state (`Tab.editorState`) is what stores read, save and export. The
 * mounted editor (Editor.vue or SourceEditor.vue, never both) holds the newest
 * content and registers here as the adapter that can hand it over.
 */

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
