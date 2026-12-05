<template>
  <div class="app">
    <TabBar />
    <div class="main-container" :class="{ 'single-file-mode': !sidebarStore.visible }">
      <Sidebar />
      <main class="editor-area">
        <div v-if="tabsStore.activeTab" class="editor-content">
          <ImageViewer v-if="tabsStore.activeTab.isImage" />
          <Editor v-else-if="editorModeStore.mode === 'wysiwyg'" ref="editorRef" />
          <SourceEditor v-else ref="sourceEditorRef" />
        </div>
        <div v-else class="no-tab-placeholder">
          <div class="empty-state">
            <h2 class="empty-state-title">Leaf</h2>
            <p class="empty-state-subtitle">Open a file or create a new document</p>
            <div class="empty-state-actions">
              <button class="empty-state-button" @click="tabsStore.createTab()">
                New Document
              </button>
              <button class="empty-state-button" @click="sidebarStore.openFolderDialog()">
                Open Folder
              </button>
            </div>
            <RecentFiles v-if="recentFilesStore.hasRecent" class="empty-state-recent" />
          </div>
        </div>
      </main>
      <!-- Outline panel (right side, like Typora) -->
      <aside v-if="outlineStore.visible" class="outline-aside">
        <OutlinePanel @navigate="handleOutlineNavigate" />
      </aside>
    </div>
    <StatusBar />
    <ConflictDialog />
    <SaveNotification />
    <PreferencesWindow />
    <ExportDialog />
    <ExportToast />
    <QuickOpenDialog />
    <div
      v-if="closePrompt"
      class="close-prompt-backdrop"
      role="presentation"
      @click.self="resolveClosePrompt('cancel')"
    >
      <div
        ref="closePromptElement"
        class="close-prompt"
        role="dialog"
        aria-modal="true"
        aria-labelledby="close-prompt-title"
        tabindex="-1"
        @keydown="handleClosePromptKeydown"
      >
        <h2 id="close-prompt-title">Save changes to {{ closePrompt.tab.title }}?</h2>
        <p>This document has unsaved changes.</p>
        <div class="close-prompt-actions">
          <button type="button" @click="resolveClosePrompt('cancel')">Cancel</button>
          <button type="button" @click="resolveClosePrompt('discard')">Don't Save</button>
          <button type="button" class="close-prompt-save" @click="resolveClosePrompt('save')">
            Save
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted, onUnmounted, watch, nextTick, defineAsyncComponent } from 'vue'
import { emit, type UnlistenFn } from '@tauri-apps/api/event'
import { invoke } from '@tauri-apps/api/core'
import { dispatchShortcut, listenForActions, type AppAction } from './appActions'
import TabBar from './components/tabs/TabBar.vue'
import Editor from './components/Editor.vue'
import ImageViewer from './components/ImageViewer.vue'
import Sidebar from './components/sidebar/Sidebar.vue'
import OutlinePanel from './components/sidebar/OutlinePanel.vue'
import StatusBar from './components/StatusBar.vue'
import RecentFiles from './components/RecentFiles.vue'
import ConflictDialog from './components/ConflictDialog.vue'
import SaveNotification from './components/SaveNotification.vue'
import PreferencesWindow from './components/preferences/PreferencesWindow.vue'
import ExportDialog from './components/ExportDialog.vue'
import ExportToast from './components/ExportToast.vue'
import QuickOpenDialog from './components/QuickOpenDialog.vue'
// CodeMirror is only needed in source mode; keep it out of the startup chunk.
const SourceEditor = defineAsyncComponent(() => import('./components/source/SourceEditor.vue'))
import { useTabsStore } from './stores/tabs'
import { useSidebarStore } from './stores/sidebar'
import { useRecentFilesStore } from './stores/recentFiles'
import { useEditorModeStore } from './stores/editorMode'
import { useAutoSaveStore } from './stores/autoSave'
import { sourceOnlyNotice } from './utils/documentLimits'
import { useOutlineStore, type OutlineHeading } from './stores/outline'
import { useSessionStore } from './stores/session'
import { useFocusModeStore } from './stores/focusMode'
import { useTypewriterModeStore } from './stores/typewriterMode'
import { useFindReplaceStore } from './stores/findReplace'
import { usePreferencesStore } from './stores/preferences'
import { useEditorSettingsStore } from './stores/editorSettings'
import { useExportStore } from './stores/export'
import { usePublishStore } from './stores/publish'
import type { CloseDecision } from './stores/tabs'
import type { Tab } from './types/tab'

const tabsStore = useTabsStore()
const sidebarStore = useSidebarStore()
const recentFilesStore = useRecentFilesStore()
const editorModeStore = useEditorModeStore()
const autoSaveStore = useAutoSaveStore()
const outlineStore = useOutlineStore()
const sessionStore = useSessionStore()
const focusModeStore = useFocusModeStore()
const typewriterModeStore = useTypewriterModeStore()
const findReplaceStore = useFindReplaceStore()
const preferencesStore = usePreferencesStore()
const editorSettings = useEditorSettingsStore()
const exportStore = useExportStore()
const publishStore = usePublishStore()
const editorRef = ref<InstanceType<typeof Editor> | null>(null)
// Structural type: stays valid if SourceEditor is loaded asynchronously, and
// is null until it resolves.
const sourceEditorRef = ref<{
  openFind: () => void
  navigateToHeading: (pos: number) => void
  getPrintContent: () => { text: string; tabSize: number } | null
} | null>(null)

interface ClosePrompt {
  tab: Tab
  resolve: (decision: CloseDecision) => void
}

const closePrompt = ref<ClosePrompt | null>(null)
const closePromptElement = ref<HTMLElement | null>(null)
let exitInProgress = false
let exitApproved = false

function requestCloseDecision(tab: Tab): Promise<CloseDecision> {
  if (closePrompt.value) return Promise.resolve('cancel')
  return new Promise((resolve) => {
    closePrompt.value = { tab, resolve }
  })
}

function resolveClosePrompt(decision: CloseDecision): void {
  const prompt = closePrompt.value
  if (!prompt) return
  closePrompt.value = null
  prompt.resolve(decision)
}

watch(closePrompt, (prompt) => {
  if (!prompt) return
  void nextTick(() => closePromptElement.value?.querySelector<HTMLButtonElement>('button')?.focus())
})

function handleClosePromptKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    resolveClosePrompt('cancel')
    return
  }
  if (event.key !== 'Tab') return

  const buttons = Array.from(
    closePromptElement.value?.querySelectorAll<HTMLButtonElement>('button') ?? [],
  )
  if (buttons.length === 0) return
  const first = buttons[0]!
  const last = buttons[buttons.length - 1]!
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

function appActionsBlocked(): boolean {
  return closePrompt.value !== null || exitInProgress || preferencesStore.visible
}

/**
 * Print the active document: rendered from the rich editor, or the source text
 * as shown when the source editor is active (its markdown is not rendered).
 * Resolves to whether the document was handed to the print sheet.
 */
function printActiveDocument(): Promise<boolean> {
  const tab = tabsStore.activeTab
  if (appActionsBlocked() || !tab) return Promise.resolve(false)
  if (tab.isImage) {
    autoSaveStore.showNotification('An image cannot be printed from Leaf.', 'warning')
    return Promise.resolve(false)
  }
  const editor = editorRef.value?.getEditor()
  if (editor) return publishStore.printToPdf({ html: editor.getHTML() })
  // The source editor's own text, so the printout matches the screen exactly.
  const source = sourceEditorRef.value?.getPrintContent()
  return source ? publishStore.printToPdf(source) : Promise.resolve(false)
}

/**
 * The rich editor, for a command that publishes its rendered HTML. In source
 * mode there is none: say why, since a source-only tab cannot switch to it.
 */
function richEditorFor(command: string, sourceOnlyAlternative = '') {
  const editor = editorRef.value?.getEditor()
  const tab = tabsStore.activeTab
  if (!editor && tab && !tab.isImage) {
    autoSaveStore.showNotification(
      `${command} needs the rich editor. ` +
        (tab.sourceOnly
          ? sourceOnlyNotice(tab.title, tab.sourceOnly) + sourceOnlyAlternative
          : 'Switch to it with Cmd+/ first.'),
      'warning',
    )
  }
  return editor ?? null
}

/** Export dialog > PDF without a LaTeX engine (stores/export.ts) is answered with how the print went. */
function handlePrintRequest(event: Event): void {
  ;(event as CustomEvent<{ started?: Promise<boolean> }>).detail.started = printActiveDocument()
}

// Files opened from Finder while a modal blocks app actions wait here
// instead of being dropped; they open once the block clears.
const pendingOpenPaths: string[] = []

function openOrQueueFiles(paths: string[]): void {
  pendingOpenPaths.push(...paths.filter(Boolean))
  if (appActionsBlocked()) return
  for (const filePath of pendingOpenPaths.splice(0)) {
    void tabsStore.openFile(filePath)
  }
}

watch(
  () => closePrompt.value === null && !preferencesStore.visible,
  (unblocked) => {
    if (unblocked) openOrQueueFiles([])
  },
)

/** Resolve dirty tabs before Rust completes a native quit or window close. */
async function handleExitRequested(): Promise<void> {
  if (exitInProgress) return
  exitInProgress = true

  try {
    // Snapshot live editor state before any discard decision can clear a
    // recovery tab. The tab list remains open for the final session save.
    window.dispatchEvent(new Event('gdown:capture-state'))
    if (!(await tabsStore.prepareCloseAll())) {
      await invoke('cancel_exit')
      return
    }

    await autoSaveStore.waitForAllSaves()
    // The live editor was captured before close decisions. Do not recapture
    // it after an untitled draft has been discarded.
    await sessionStore.teardown(false)
    // Keep the guard active while Rust tears down the window. This also stops
    // onUnmounted/beforeunload from recapturing discarded recovery text.
    exitApproved = true
    await invoke('allow_exit')
  } catch (err) {
    console.error('Failed to prepare app exit:', err)
    try {
      await invoke('cancel_exit')
    } catch {
      // Tauri is unavailable in browser development mode.
    }
  } finally {
    if (!exitApproved) {
      exitInProgress = false
      openOrQueueFiles([])
    }
  }
}

/** Handle outline heading navigation */
function handleOutlineNavigate(heading: OutlineHeading) {
  // `pos` is a ProseMirror position in WYSIWYG and a character offset in source.
  if (editorModeStore.mode === 'wysiwyg') {
    editorRef.value?.navigateToHeading(heading.pos)
  } else {
    sourceEditorRef.value?.navigateToHeading(heading.pos)
  }
}

/** Cmd+F / Cmd+H. Source mode uses CodeMirror's own panel, which always includes the replace field. */
function openFind(withReplace: boolean): void {
  if (editorModeStore.mode === 'source') sourceEditorRef.value?.openFind()
  else findReplaceStore.open(withReplace)
}

const CMD = { meta: true, shift: false } as const
const CMD_SHIFT = { meta: true, shift: true } as const
const NO_MODIFIERS = { meta: false, ctrl: false, alt: false, shift: false } as const

/**
 * Every app-level action: what it does, the Tauri event that triggers it (a
 * native menu item unless noted), and its keyboard shortcuts. Both routes are
 * blocked by `appActionsBlocked()` unless the row says `evenWhenBlocked`.
 *
 * Cmd+/ has no shortcut here on purpose: the key is handled by Editor.vue
 * (wysiwyg→source) and source/SourceEditor.vue (source→wysiwyg) to avoid
 * double-fire content loss. Only the native menu item is handled here.
 */
const appActions: AppAction[] = [
  // File > New
  { event: 'menu-new-file', shortcuts: [{ key: 'n', ...CMD }], run: () => tabsStore.createTab() },
  // File > Open — show native file picker dialog
  {
    event: 'menu-open-file',
    shortcuts: [{ key: 'o', ...CMD }],
    run: () => tabsStore.openFileDialog(),
  },
  // File > Open Folder
  {
    event: 'menu-open-folder',
    shortcuts: [{ key: 'o', ...CMD_SHIFT }],
    run: () => sidebarStore.openFolderDialog(),
  },
  // File > Open by Path (macOS Finder "Go to Folder" shortcut)
  {
    event: 'menu-open-by-path',
    shortcuts: [{ key: 'g', ...CMD_SHIFT }],
    run: () => window.dispatchEvent(new CustomEvent('gdown:quick-open')),
  },
  // File > Save — save active tab to disk
  {
    event: 'menu-save-file',
    shortcuts: [{ key: 's', ...CMD }],
    run: () => autoSaveStore.saveNow(),
  },
  // File > Save As — always prompt for location
  {
    event: 'menu-save-as',
    shortcuts: [{ key: 's', ...CMD_SHIFT }],
    run: () => autoSaveStore.saveActiveTabAs(),
  },
  // View > Toggle Sidebar (Cmd+\, or Cmd+Shift+L as in Typora)
  {
    event: 'menu-toggle-sidebar',
    shortcuts: [
      { key: '\\', meta: true },
      { key: 'l', ...CMD_SHIFT },
    ],
    run: () => sidebarStore.toggleSidebar(),
  },
  // View > Toggle Source Mode (Cmd+/, menu only — see above)
  {
    event: 'menu-toggle-source-mode',
    run: () => {
      if (editorModeStore.isWysiwyg) {
        window.dispatchEvent(new CustomEvent('gdown:toggle-mode'))
      } else {
        editorModeStore.setMode('wysiwyg')
      }
    },
  },
  // View > Toggle Outline Panel
  {
    event: 'menu-toggle-outline',
    shortcuts: [{ key: '1', ...CMD_SHIFT }],
    run: () => outlineStore.toggleOutline(),
  },
  // View > Focus Mode — dim all blocks except active
  {
    event: 'menu-toggle-focus-mode',
    shortcuts: [{ key: 'F8', ...NO_MODIFIERS }],
    run: () => focusModeStore.toggle(),
  },
  // View > Typewriter Mode — keep cursor vertically centered
  {
    event: 'menu-toggle-typewriter-mode',
    shortcuts: [{ key: 'F9', ...NO_MODIFIERS }],
    run: () => typewriterModeStore.toggle(),
  },
  // App > Preferences
  {
    event: 'menu-open-preferences',
    shortcuts: [{ key: ',', ...CMD }],
    run: () => preferencesStore.open(),
  },
  // File > Export — open export dialog
  {
    event: 'menu-export',
    shortcuts: [{ key: 'e', ...CMD_SHIFT }],
    run: () => exportStore.openDialog(),
  },
  // File > Close Tab (overrides default close window)
  {
    event: 'menu-close-tab',
    shortcuts: [{ key: 'w', ...CMD }],
    run: () => {
      if (tabsStore.activeTab) {
        void tabsStore.closeTab(tabsStore.activeTab.id)
      }
    },
  },
  // View > Next Tab (Cmd+Shift+], or Ctrl+Tab)
  {
    event: 'menu-next-tab',
    shortcuts: [
      { key: ']', ...CMD_SHIFT },
      { key: 'Tab', ctrl: true, shift: false },
    ],
    run: () => tabsStore.nextTab(),
  },
  // View > Previous Tab (Cmd+Shift+[, or Ctrl+Shift+Tab)
  {
    event: 'menu-prev-tab',
    shortcuts: [
      { key: '[', ...CMD_SHIFT },
      { key: 'Tab', ctrl: true, shift: true },
    ],
    run: () => tabsStore.previousTab(),
  },
  // File > Export as HTML (Cmd+Shift+H, menu only)
  {
    event: 'menu-export-html',
    run: () => {
      const editor = richEditorFor('Export as HTML', ' File > Export… can make HTML from it.')
      if (!editor) return
      const tab = tabsStore.activeTab
      const title = tab?.title?.replace(/\.[^.]+$/, '') ?? 'Untitled'
      const fileName = `${title}.html`
      publishStore.exportHtml(() => editor.getHTML(), title, fileName)
    },
  },
  // Edit > Copy as Rich Text (Cmd+Shift+C, menu only)
  {
    event: 'menu-copy-rich-text',
    run: () => {
      const editor = richEditorFor('Copy as Rich Text')
      if (!editor) return
      const tab = tabsStore.activeTab
      const title = tab?.title?.replace(/\.[^.]+$/, '') ?? 'Untitled'
      publishStore.copyRichText(() => editor.getHTML(), title)
    },
  },
  // File > Print / Export PDF (Cmd+P, menu only)
  { event: 'menu-print-pdf', run: () => void printActiveDocument() },
  // Clear recent files
  { event: 'menu-clear-recent', run: () => recentFilesStore.clearAll() },
  // Themes menu
  {
    event: 'menu-set-theme',
    run: (payload) => {
      preferencesStore.theme = payload as import('./stores/preferences').ThemeMode
    },
  },
  // Native window close and application quit are held by Rust until the
  // frontend resolves every dirty tab. Not blocked: it guards re-entry itself.
  { event: 'app-exit-requested', evenWhenBlocked: true, run: () => void handleExitRequested() },
  // Files opened via macOS Open With, double-click, or dock drag (fired by
  // RunEvent::Opened). Not blocked: they are queued until the block clears.
  {
    event: 'open-files',
    evenWhenBlocked: true,
    run: (payload) => {
      if (Array.isArray(payload)) openOrQueueFiles(payload as string[])
    },
  },
  // Cmd+1..9: Switch to tab by index
  ...Array.from({ length: 9 }, (_, index) => ({
    shortcuts: [{ key: String(index + 1), ...CMD, ctrl: false, alt: false }],
    run: () => {
      const tab = tabsStore.tabs[index]
      if (tab) tabsStore.setActiveTab(tab.id)
    },
  })),
  // Cmd+F: Find / Cmd+H: Find and Replace (Typora shortcuts)
  { shortcuts: [{ key: 'f', ...CMD }], run: () => openFind(false) },
  { shortcuts: [{ key: 'h', ...CMD }], run: () => openFind(true) },
]

let unlistenAppActions: UnlistenFn | null = null

/** Handle keyboard shortcuts */
function handleKeydown(e: KeyboardEvent) {
  if (closePrompt.value) {
    if (e.key === 'Escape') {
      e.preventDefault()
      resolveClosePrompt('cancel')
    }
    return
  }
  dispatchShortcut(appActions, appActionsBlocked, e)
}

/** Save session state on page unload (app close, refresh) */
function handleBeforeUnload() {
  if (exitApproved || exitInProgress) return
  // Capture the live editor's body, front-matter, cursor, and scroll first.
  window.dispatchEvent(new Event('gdown:capture-state'))
  void sessionStore.saveSession()
}

onMounted(async () => {
  // Initialize preferences (apply theme, font size, etc.)
  preferencesStore.initialize()
  editorModeStore.setMode(editorSettings.defaultMode)
  tabsStore.setCloseDecisionHandler(requestCloseDecision)

  // Register global keyboard shortcuts
  window.addEventListener('keydown', handleKeydown)
  // Register beforeunload handler to save session on app close
  window.addEventListener('beforeunload', handleBeforeUnload)
  window.addEventListener('gdown:print', handlePrintRequest)

  // Listen for menu events from Tauri backend
  try {
    unlistenAppActions = await listenForActions(appActions, appActionsBlocked)

    // Check for pending files from CLI args or early macOS open events
    // that arrived before the frontend was ready.
    try {
      const pendingFiles = await invoke<string[]>('get_pending_open_files')
      if (pendingFiles && pendingFiles.length > 0) {
        for (const filePath of pendingFiles) {
          await tabsStore.openFile(filePath)
        }
      }
    } catch (err) {
      console.warn('Failed to get pending open files:', err)
    }
  } catch (e) {
    // Tauri events may not be available in dev mode without Tauri
    console.warn('Failed to register Tauri event listeners:', e)
  }

  // Sync theme checkmark in native menu
  const themeMenuId =
    preferencesStore.theme === 'auto' ? 'theme-system' : `theme-${preferencesStore.theme}`
  emit('sync-theme-menu', themeMenuId).catch(() => {})

  // Start periodic conflict detection for external file changes
  autoSaveStore.startConflictDetection()

  // Restore previous session (open tabs, sidebar, scroll positions) when enabled.
  // This runs after pending files are processed so CLI-opened files take precedence.
  await sessionStore.initialize(preferencesStore.restoreSessionOnLaunch)

  // Open a default untitled tab on startup if no files were opened
  // (from CLI args, pending open events, session restore, or other sources)
  if (tabsStore.tabs.length === 0) {
    tabsStore.createTab()
  }
})

// Sync native theme menu checkmark when theme changes (e.g. from Preferences UI)
watch(
  () => preferencesStore.theme,
  (newTheme) => {
    const menuId = newTheme === 'auto' ? 'theme-system' : `theme-${newTheme}`
    emit('sync-theme-menu', menuId).catch(() => {})
  },
)

// Watch for active tab changes — sync auto-save status and cancel pending saves
watch(
  () => tabsStore.activeTabId,
  () => {
    autoSaveStore.syncStatus()
  },
)

onUnmounted(() => {
  if (!exitApproved) window.dispatchEvent(new Event('gdown:capture-state'))
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('beforeunload', handleBeforeUnload)
  window.removeEventListener('gdown:print', handlePrintRequest)
  tabsStore.setCloseDecisionHandler(null)
  autoSaveStore.cleanup()
  if (!exitApproved) void sessionStore.teardown()

  // Clean up Tauri event listeners
  unlistenAppActions?.()
})
</script>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100vh;
  width: 100vw;
}

.main-container {
  display: flex;
  flex: 1;
  overflow: hidden;
}

.editor-area {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* Single-file mode: editor takes full width with no sidebar artifacts */
.single-file-mode .editor-area {
  flex: 1;
  width: 100%;
}

.editor-content {
  flex: 1;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.no-tab-placeholder {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-faint);
  font-size: 14px;
}

.empty-state {
  text-align: center;
}

.empty-state-title {
  font-size: 28px;
  font-weight: 300;
  color: var(--text-secondary);
  margin-bottom: 8px;
}

.empty-state-subtitle {
  font-size: 14px;
  color: var(--text-faint);
  margin-bottom: 20px;
}

.empty-state-button {
  padding: 8px 20px;
  border: 1px solid var(--button-border);
  border-radius: 6px;
  background: var(--button-bg);
  color: var(--text-primary);
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s ease;
}

.empty-state-button:hover {
  background: var(--button-hover-bg);
  border-color: var(--button-hover-border);
}

.empty-state-actions {
  display: flex;
  gap: 10px;
  justify-content: center;
  margin-bottom: 24px;
}

.empty-state-recent {
  margin-top: 8px;
  border-top: 1px solid var(--border-subtle);
  padding-top: 8px;
}

/* Outline panel (right sidebar) */
.outline-aside {
  width: 240px;
  min-width: 180px;
  max-width: 360px;
  height: 100%;
  background-color: var(--sidebar-bg, #f5f5f5);
  border-left: 1px solid var(--sidebar-border, #e0e0e0);
  overflow: hidden;
  flex-shrink: 0;
}

.close-prompt-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--dialog-backdrop, rgba(0, 0, 0, 0.35));
}

.close-prompt {
  width: min(420px, calc(100vw - 32px));
  padding: 20px;
  border: 1px solid var(--dialog-border, #d0d0d0);
  border-radius: 8px;
  background: var(--dialog-bg, #fff);
  color: var(--text-primary, #333);
  box-shadow: var(--dialog-shadow, 0 12px 32px rgba(0, 0, 0, 0.2));
}

.close-prompt h2 {
  margin: 0 0 8px;
  font-size: 16px;
  font-weight: 600;
}

.close-prompt p {
  margin: 0 0 20px;
  color: var(--text-secondary, #666);
  font-size: 13px;
}

.close-prompt-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.close-prompt-actions button {
  padding: 6px 12px;
  border: 1px solid var(--dialog-button-border, #c8c8c8);
  border-radius: 5px;
  background: var(--dialog-button-bg, #f5f5f5);
  color: var(--text-primary, #333);
  cursor: pointer;
}

.close-prompt-actions .close-prompt-save {
  border-color: var(--accent-color, #4a9eff);
  background: var(--accent-color, #4a9eff);
  color: var(--accent-text, #fff);
}
</style>
