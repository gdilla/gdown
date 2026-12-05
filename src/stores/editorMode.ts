import { defineStore } from 'pinia'
import { ref, computed } from 'vue'
import { useTabsStore } from './tabs'
import { useAutoSaveStore } from './autoSave'
import { sourceOnlyNotice, tabSourceOnlyReason } from '../utils/documentLimits'

export type EditorMode = 'wysiwyg' | 'source'

export const useEditorModeStore = defineStore('editorMode', () => {
  /** The mode the user asked for; it applies to every tab that allows it. */
  const preferredMode = ref<EditorMode>('wysiwyg')

  /**
   * The mode in effect for the active tab. A source-only tab (plain text, or too
   * large for the rich editor) is in source mode whatever the preference, so
   * everything that reads the mode treats it as a source-mode document.
   */
  const mode = computed<EditorMode>({
    get: () => (useTabsStore().activeTab?.sourceOnly ? 'source' : preferredMode.value),
    set: setMode,
  })

  const isWysiwyg = computed(() => mode.value === 'wysiwyg')
  const isSource = computed(() => mode.value === 'source')

  /**
   * Set the preferred mode. Rich mode is refused, with a notice, on a source-only tab.
   * This does not ask the mounted editor for its content: a switch the user
   * asked for goes through `toggleEditorMode()` in liveDocument.ts.
   */
  function setMode(newMode: EditorMode) {
    const tab = useTabsStore().activeTab
    // Re-decide on every request, in either direction: the document may have
    // been trimmed under the limit, or have grown past it (in the rich editor
    // too, whose flush runs before this) since the tab was classified. The
    // editor that mounts next must not get a document it cannot handle.
    if (tab && !tab.isImage) tab.sourceOnly = tabSourceOnlyReason(tab)
    if (newMode === 'wysiwyg' && tab?.sourceOnly) {
      useAutoSaveStore().showNotification(sourceOnlyNotice(tab.title, tab.sourceOnly), 'warning')
      return
    }
    preferredMode.value = newMode
  }

  return {
    mode,
    isWysiwyg,
    isSource,
    setMode,
  }
})
