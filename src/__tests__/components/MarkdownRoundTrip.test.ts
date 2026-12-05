import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { Editor as TiptapEditor } from '@tiptap/core'
import Editor from '../../components/Editor.vue'
import { useTabsStore } from '../../stores/tabs'
import { serializeTabToFile } from '../../stores/autoSave'
import { htmlToMarkdown, markdownToHtml } from '../../utils/markdownConverter'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import claudeMd from '../../../CLAUDE.md?raw'
import readmeMd from '../../../README.md?raw'

const fixtures = import.meta.glob<string>('../fixtures/roundtrip/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

const DOC_PATH = '/Users/me/notes/doc.md'

/**
 * Load markdown into the real Editor component, type and delete one character
 * (letting the coalesced snapshot run after each), and return what the app
 * would write to disk.
 */
async function roundTrip(markdown: string): Promise<string> {
  setActivePinia(createPinia())
  const tabsStore = useTabsStore()
  const tab = tabsStore.createTab(DOC_PATH, markdown)
  wrapper = mount(Editor, {
    global: {
      stubs: {
        EditorContent: { template: '<div />' },
        LinkTooltip: true,
        InsertLinkDialog: true,
        FindReplace: true,
      },
    },
  })
  await nextTick()

  const editor = (
    wrapper.vm as unknown as { getEditor: () => TiptapEditor | undefined }
  ).getEditor()
  if (!editor) throw new Error('editor did not mount')
  let pos = -1
  editor.state.doc.descendants((node, nodePos) => {
    if (pos === -1 && node.isTextblock) pos = nodePos + 1
    return pos === -1
  })
  // Tiptap skips update events for no-op transactions, so type and then undo
  // the character as two real edits, each settling its own snapshot.
  editor.view.dispatch(editor.state.tr.insertText('x', pos))
  vi.advanceTimersByTime(200)
  editor.view.dispatch(editor.state.tr.delete(pos, pos + 1))
  vi.advanceTimersByTime(200)
  // Proves captureState() really serialized the rich document.
  expect(tab.editorState.doc).not.toBeNull()

  const saved = serializeTabToFile(tab)
  wrapper.unmount()
  wrapper = undefined
  return saved
}

let wrapper: VueWrapper | undefined

async function mountEditor(): Promise<TiptapEditor> {
  wrapper = mount(Editor, {
    global: {
      stubs: {
        EditorContent: { template: '<div />' },
        LinkTooltip: true,
        InsertLinkDialog: true,
        FindReplace: true,
      },
    },
  })
  await nextTick()
  const editor = (
    wrapper.vm as unknown as { getEditor: () => TiptapEditor | undefined }
  ).getEditor()
  if (!editor) throw new Error('editor did not mount')
  return editor
}

describe('WYSIWYG markdown round-trip', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.useRealTimers()
  })

  const names = Object.keys(fixtures).sort()

  it('has fixtures', () => {
    expect(names.length).toBeGreaterThanOrEqual(8)
  })

  for (const name of names) {
    it(`round-trips ${name.split('/').pop()} byte-for-byte`, async () => {
      const source = fixtures[name]!
      expect(await roundTrip(source)).toBe(source)
    })
  }

  it('serializes lists, tasks, math and autolinks created in WYSIWYG', async () => {
    setActivePinia(createPinia())
    const tab = useTabsStore().createTab(DOC_PATH, '')
    wrapper = mount(Editor, {
      global: {
        stubs: {
          EditorContent: { template: '<div />' },
          LinkTooltip: true,
          InsertLinkDialog: true,
          FindReplace: true,
        },
      },
    })
    await nextTick()
    const editor = (
      wrapper.vm as unknown as { getEditor: () => TiptapEditor | undefined }
    ).getEditor()!
    const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] })
    const item = (type: string, text: string, attrs = {}) => ({
      type,
      attrs,
      content: [paragraph(text)],
    })
    editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            item('taskItem', 'todo', { checked: false }),
            item('taskItem', 'done', { checked: true }),
          ],
        },
        paragraph('then'),
        { type: 'bulletList', content: [item('listItem', 'a'), item('listItem', 'b')] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'see ' },
            { type: 'mathInline', attrs: { latex: 'x^2' } },
            { type: 'text', text: ' and ' },
            {
              type: 'text',
              text: 'CLAUDE.md',
              marks: [{ type: 'link', attrs: { href: 'http://CLAUDE.md' } }],
            },
          ],
        },
      ],
    })
    vi.advanceTimersByTime(200)

    expect(serializeTabToFile(tab)).toBe(
      '- [ ] todo\n- [x] done\n\nthen\n\n- a\n- b\n\nsee $x^2$ and [CLAUDE.md](http://CLAUDE.md)\n',
    )
  })

  it('serializes images inserted in WYSIWYG so they reload with the same alt and path', async () => {
    setActivePinia(createPinia())
    const tab = useTabsStore().createTab(DOC_PATH, '')
    const editor = await mountEditor()
    const image = (name: string, alt: string) => ({
      type: 'image',
      attrs: { src: convertFileSrc(`/Users/me/notes/${name}`), alt },
    })
    editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            image('scan].png', 'scan]'),
            { type: 'text', text: ' ' },
            image('a).png', 'a)'),
            { type: 'text', text: ' ' },
            image('assets/x.png', 'x'),
          ],
        },
      ],
    })
    vi.advanceTimersByTime(200)

    const saved = serializeTabToFile(tab)
    expect(saved).toBe('![scan\\]](scan%5D.png) ![a)](a%29.png) ![x](assets/x.png)\n')
    const template = document.createElement('template')
    template.innerHTML = markdownToHtml(saved)
    expect(
      Array.from(template.content.querySelectorAll('img'), (img) => [
        img.getAttribute('alt'),
        decodeURI(img.getAttribute('src') ?? ''),
      ]),
    ).toEqual([
      ['scan]', 'scan].png'],
      ['a)', 'a).png'],
      ['x', 'assets/x.png'],
    ])
  })

  it('converts image paths for the document folder inside the round-trip module', () => {
    const source = '![a](assets/my%20pic.png) ![b](../shared/x.png) ![c](/abs/y.png)\n'
    const html = markdownToHtml(source, '/Users/me/notes')
    const template = document.createElement('template')
    template.innerHTML = html
    expect(
      Array.from(template.content.querySelectorAll('img'), (img) => img.getAttribute('src')),
    ).toEqual(
      ['/Users/me/notes/assets/my pic.png', '/Users/me/shared/x.png', '/abs/y.png'].map((path) =>
        convertFileSrc(path),
      ),
    )
    expect(htmlToMarkdown(html, '/Users/me/notes')).toBe(source)

    // An untitled document has no folder: only absolute paths can be displayed.
    const untitled = markdownToHtml(source)
    expect(untitled).toContain('src="assets/my%20pic.png"')
    expect(untitled).toContain(`src="${convertFileSrc('/abs/y.png')}"`)
    expect(htmlToMarkdown(untitled)).toBe(source)
  })

  it('saves the same path for one file inserted by picker, paste, drop and typed markdown', async () => {
    const FILE = '/Users/me/notes/assets/my pic (1).png'
    const MARKDOWN_PATH = 'assets/my%20pic%20%281%29.png'
    vi.mocked(invoke).mockImplementation(async (command) =>
      command === 'write_image_to_assets' ? 'assets/my pic (1).png' : '',
    )
    const file = new File([new Uint8Array([1])], 'my pic (1).png', { type: 'image/png' })

    const savedAfter = async (insert: (editor: TiptapEditor) => Promise<void> | void) => {
      setActivePinia(createPinia())
      const tab = useTabsStore().createTab(DOC_PATH, '')
      const editor = await mountEditor()
      await insert(editor)
      // The picker and the asset copy are async.
      vi.useRealTimers()
      await new Promise((resolve) => setTimeout(resolve, 20))
      window.dispatchEvent(new Event('gdown:capture-state'))
      const saved = serializeTabToFile(tab)
      wrapper?.unmount()
      wrapper = undefined
      vi.useFakeTimers()
      return saved.match(/\]\((.*)\)/)?.[1]
    }

    const picked = await savedAfter(() => {
      vi.mocked(open).mockResolvedValueOnce(FILE)
      window.dispatchEvent(new CustomEvent('gdown:insert-image'))
    })
    const pasted = await savedAfter((editor) => {
      editor.view.someProp('handlePaste', (handle) =>
        handle(
          editor.view,
          {
            clipboardData: { items: [{ type: 'image/png', getAsFile: () => file }] },
            preventDefault: () => {},
          } as unknown as ClipboardEvent,
          editor.state.selection.content(),
        ),
      )
    })
    const dropped = await savedAfter((editor) => {
      editor.view.posAtCoords = () => ({ pos: 1, inside: -1 })
      editor.view.someProp('handleDrop', (handle) =>
        handle(
          editor.view,
          {
            dataTransfer: { files: [file] },
            clientX: 0,
            clientY: 0,
            preventDefault: () => {},
          } as unknown as DragEvent,
          editor.state.selection.content(),
          false,
        ),
      )
    })
    const typed = await savedAfter((editor) => {
      // Empty alt text: with one, the link input rule takes `[alt](…)` first.
      const text = `![](${MARKDOWN_PATH}`
      editor.view.dispatch(editor.state.tr.insertText(text, 1))
      const end = 1 + text.length
      const handled = editor.view.someProp('handleTextInput', (handle) =>
        handle(editor.view, end, end, ')', () => editor.state.tr.insertText(')', end)),
      )
      expect(handled).toBe(true)
    })

    expect({ picked, pasted, dropped, typed }).toEqual({
      picked: MARKDOWN_PATH,
      pasted: MARKDOWN_PATH,
      dropped: MARKDOWN_PATH,
      typed: MARKDOWN_PATH,
    })
    vi.mocked(invoke).mockReset().mockResolvedValue('')
  })

  it('loads a mermaid fence as a diagram block, and other fences as code blocks', async () => {
    setActivePinia(createPinia())
    useTabsStore().createTab(DOC_PATH, fixtures['../fixtures/roundtrip/mermaid.md']!)
    const editor = await mountEditor()
    const blocks: string[] = []
    editor.state.doc.forEach((node) => blocks.push(node.type.name))
    expect(blocks.slice(0, 3)).toEqual(['paragraph', 'mermaidBlock', 'codeBlock'])
    // Like a code block, the node keeps the fence's final newline.
    expect(editor.state.doc.child(1).textContent).toBe(
      'graph TD\n  A[Start] --> B{Choice}\n  B -->|yes| C[Done]\n',
    )
    expect(editor.state.doc.child(2).textContent).toBe('const notADiagram = true\n')
  })

  it('keeps a fence whose language only contains "mermaid" as a code block', async () => {
    for (const lang of ['notmermaidx', '{mermaid}', 'mermaid-js']) {
      setActivePinia(createPinia())
      useTabsStore().createTab(DOC_PATH, `Before.\n\n\`\`\`${lang}\ngraph TD\n\`\`\`\n`)
      const editor = await mountEditor()
      expect([lang, editor.state.doc.child(1).type.name]).toEqual([lang, 'codeBlock'])
      wrapper?.unmount()
      wrapper = undefined
    }
    const source = 'Before.\n\n```notmermaidx\ngraph TD\n```\n'
    expect(await roundTrip(source)).toBe(source)
  })

  for (const [name, source] of [
    ['CLAUDE.md', claudeMd],
    ['README.md', readmeMd],
  ] as const) {
    it(`is idempotent on the repo ${name}`, async () => {
      const first = await roundTrip(source)
      const second = await roundTrip(first)
      expect(second).toBe(first)
    })
  }
})
