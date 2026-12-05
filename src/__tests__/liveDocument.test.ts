import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import type { Editor as TiptapEditor } from '@tiptap/core'
import { EditorView } from '@codemirror/view'
import { undoDepth } from '@codemirror/commands'
import App from '../App.vue'
import Editor from '../components/Editor.vue'
import { useTabsStore } from '../stores/tabs'
import { useEditorModeStore } from '../stores/editorMode'
import { useAutoSaveStore } from '../stores/autoSave'
import {
  captureLiveDocument,
  loadDocument,
  registerLiveEditor,
  toggleEditorMode,
} from '../liveDocument'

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
    const unregister = registerLiveEditor({ capture, load: vi.fn() })

    expect(captureLiveDocument()).toBe(true)
    expect(capture).toHaveBeenCalledTimes(1)

    unregister()
    expect(captureLiveDocument()).toBe(false)
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('keeps the incoming editor registered when the outgoing one unregisters late', () => {
    const outgoing = registerLiveEditor({ capture: vi.fn(), load: vi.fn() })
    const capture = vi.fn()
    const incoming = registerLiveEditor({ capture, load: vi.fn() })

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

describe('live document: loading content from disk', () => {
  let wrapper: VueWrapper | undefined

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('writes tab state without an editor mounted', () => {
    const tabsStore = useTabsStore()
    const tab = tabsStore.createTab('/tmp/a.md', '# Old')
    tabsStore.saveEditorState(tab.id, { doc: { type: 'doc' } })

    loadDocument(tab.id, '---\ntitle: Disk\n---\n# New')

    expect(tab.editorState.markdown).toBe('# New')
    expect(tab.editorState.frontmatter).toBe('title: Disk')
    expect(tab.editorState.doc).toBeNull()
  })

  it('tells the mounted editor which tab to load, after tab state is written', () => {
    const tabsStore = useTabsStore()
    const tab = tabsStore.createTab('/tmp/a.md', '# Old')
    const seen: string[] = []
    const unregister = registerLiveEditor({
      capture: vi.fn(),
      load: (tabId) => seen.push(`${tabId}:${tab.editorState.markdown}`),
    })

    loadDocument(tab.id, '# New')
    unregister()

    expect(seen).toEqual([`${tab.id}:# New`])
  })

  it('reloads the rich editor from disk on a conflict, body and front matter, with no undo', async () => {
    const tabsStore = useTabsStore()
    const autoSaveStore = useAutoSaveStore()
    const tab = tabsStore.createTab('/tmp/a.md', '# Mine')
    wrapper = await mountApp()
    const richEditor = richEditorOf(wrapper)
    richEditor.commands.insertContentAt(richEditor.state.doc.content.size, '<p>My edit</p>')
    expect(tab.isModified).toBe(true)

    autoSaveStore.conflictDialog = {
      tabId: tab.id,
      filePath: '/tmp/a.md',
      diskContent: '---\ntitle: Disk\n---\n# Theirs',
      modifiedTime: 200,
    }
    autoSaveStore.resolveConflict('reload')

    expect(autoSaveStore.conflictDialog).toBeNull()
    expect(tab.isModified).toBe(false)
    expect(tab.editorState.markdown).toBe('# Theirs')
    expect(tab.editorState.frontmatter).toBe('title: Disk')
    expect(richEditor.getText()).toContain('Theirs')
    expect(richEditor.getText()).not.toContain('My edit')
    expect(richEditor.getJSON().content?.[0]?.type).toBe('frontMatter')
    expect(richEditor.can().undo()).toBe(false)

    // The edit that was pending when the file was reloaded is not written back.
    captureLiveDocument()
    expect(tab.editorState.markdown).toBe('# Theirs')
    expect(tab.isModified).toBe(false)
  })

  it('reloads the source editor from disk on a conflict, body and front matter, with no undo', async () => {
    const tabsStore = useTabsStore()
    const autoSaveStore = useAutoSaveStore()
    const tab = tabsStore.createTab('/tmp/a.md', '# Mine')
    wrapper = await mountApp()
    toggleEditorMode()
    const view = await sourceViewOf(wrapper)
    view.dispatch({ changes: { from: view.state.doc.length, insert: '\nMy edit' } })
    expect(tab.isModified).toBe(true)

    autoSaveStore.conflictDialog = {
      tabId: tab.id,
      filePath: '/tmp/a.md',
      diskContent: '---\ntitle: Disk\n---\n# Theirs',
      modifiedTime: 200,
    }
    autoSaveStore.resolveConflict('reload')

    expect(tab.isModified).toBe(false)
    expect(view.state.doc.toString()).toBe('---\ntitle: Disk\n---\n# Theirs')
    expect(undoDepth(view.state)).toBe(0)
    expect(tab.editorState.markdown).toBe('# Theirs')
    expect(tab.editorState.frontmatter).toBe('title: Disk')
  })
})
