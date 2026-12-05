import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import type { Editor as TiptapEditor } from '@tiptap/core'
import { EditorView } from '@codemirror/view'
import App from '../App.vue'
import Editor from '../components/Editor.vue'
import { useTabsStore } from '../stores/tabs'
import { useEditorModeStore } from '../stores/editorMode'
import { useAutoSaveStore } from '../stores/autoSave'
import { captureLiveDocument, registerLiveEditor, toggleEditorMode } from '../liveDocument'

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn().mockResolvedValue(() => {}),
  emit: vi.fn().mockResolvedValue(undefined),
}))

// The real Editor and SourceEditor inside the real App, so the v-if swap and
// the async SourceEditor are part of what is tested.
const stubs = {
  TabBar: true,
  Sidebar: true,
  OutlinePanel: true,
  StatusBar: true,
  RecentFiles: true,
  ConflictDialog: true,
  SaveNotification: true,
  PreferencesWindow: true,
  ExportDialog: true,
  ExportToast: true,
  QuickOpenDialog: true,
  ImageViewer: true,
  EditorContent: { template: '<div />' },
  LinkTooltip: true,
  InsertLinkDialog: true,
  FindReplace: true,
}

async function mountApp(): Promise<VueWrapper> {
  const wrapper = mount(App, { global: { stubs }, attachTo: document.body })
  await flushPromises()
  return wrapper
}

function richEditorOf(wrapper: VueWrapper): TiptapEditor {
  return (
    wrapper.findComponent(Editor).vm as unknown as { getEditor: () => TiptapEditor }
  ).getEditor()
}

async function sourceViewOf(wrapper: VueWrapper): Promise<EditorView> {
  await vi.waitFor(() => expect(wrapper.find('.cm-editor').exists()).toBe(true))
  const view = EditorView.findFromDOM(wrapper.find('.cm-editor').element as HTMLElement)
  if (!view) throw new Error('CodeMirror view not mounted')
  return view
}

describe('live document: making tab state current', () => {
  it('is a safe no-op when no editor is mounted', () => {
    expect(captureLiveDocument()).toBe(false)
  })

  it('asks the mounted editor to hand over its content', () => {
    const capture = vi.fn()
    const unregister = registerLiveEditor({ capture })

    expect(captureLiveDocument()).toBe(true)
    expect(capture).toHaveBeenCalledTimes(1)

    unregister()
    expect(captureLiveDocument()).toBe(false)
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('keeps the incoming editor registered when the outgoing one unregisters late', () => {
    const outgoing = registerLiveEditor({ capture: vi.fn() })
    const capture = vi.fn()
    const incoming = registerLiveEditor({ capture })

    outgoing()
    expect(captureLiveDocument()).toBe(true)
    expect(capture).toHaveBeenCalledTimes(1)
    incoming()
  })
})

describe('live document: switching mode', () => {
  let wrapper: VueWrapper | undefined

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('hands an unsettled rich edit and its front matter to the source editor', async () => {
    const tabsStore = useTabsStore()
    const tab = tabsStore.createTab(null, '# Before')
    tabsStore.saveEditorState(tab.id, { frontmatter: 'title: Note' })
    wrapper = await mountApp()

    // Typed just now: the 200 ms snapshot has not run, so tab state is stale.
    richEditorOf(wrapper).commands.insertContentAt(
      richEditorOf(wrapper).state.doc.content.size,
      '<p>Typed in rich mode</p>',
    )
    expect(tab.editorState.markdown).toBe('# Before')

    toggleEditorMode()

    expect(useEditorModeStore().mode).toBe('source')
    expect(tab.editorState.markdown).toBe('\n# Before\n\nTyped in rich mode\n')
    expect(tab.editorState.frontmatter).toBe('title: Note')
    expect(tab.editorState.doc).toBeNull()

    const view = await sourceViewOf(wrapper)
    expect(view.state.doc.toString()).toBe(
      '---\ntitle: Note\n---\n# Before\n\nTyped in rich mode\n',
    )
    // The rich editor's unmount did not bring its JSON snapshot back.
    expect(tab.editorState.doc).toBeNull()
  })

  it('hands a source edit and its front matter to the rich editor', async () => {
    const tabsStore = useTabsStore()
    const modeStore = useEditorModeStore()
    const tab = tabsStore.createTab(null, '# Before')
    wrapper = await mountApp()
    toggleEditorMode()
    const view = await sourceViewOf(wrapper)

    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: '---\ntitle: New\n---\n# After' },
    })
    toggleEditorMode()
    await flushPromises()

    expect(modeStore.mode).toBe('wysiwyg')
    expect(tab.editorState.markdown).toBe('# After')
    expect(tab.editorState.frontmatter).toBe('title: New')
    expect(tab.editorState.frontmatterAttributes).toEqual({ title: 'New' })
    expect(tab.editorState.doc).toBeNull()
    expect(wrapper.find('.cm-editor').exists()).toBe(false)
    expect(richEditorOf(wrapper).getText()).toContain('After')
  })

  it('refuses rich mode on a source-only tab and keeps its text', async () => {
    const tabsStore = useTabsStore()
    const csv = tabsStore.createTab('/tmp/data.csv', 'a,b\n1,2')
    wrapper = await mountApp()
    const view = await sourceViewOf(wrapper)
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\n3,4' } })

    toggleEditorMode()
    await flushPromises()

    expect(useEditorModeStore().mode).toBe('source')
    expect(wrapper.find('.cm-editor').exists()).toBe(true)
    expect(csv.editorState.markdown).toBe('a,b\n1,2\n3,4')
    expect(useAutoSaveStore().saveNotification).toEqual({
      message: 'data.csv is a plain-text file, so it stays in source mode.',
      type: 'warning',
    })
  })
})
