import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { Editor as TiptapEditor, JSONContent } from '@tiptap/core'
import Editor from '../../components/Editor.vue'
import { useTabsStore } from '../../stores/tabs'
import { serializeTabToFile } from '../../stores/autoSave'
import { htmlToMarkdown, markdownToHtml } from '../../utils/markdownConverter'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { open } from '@tauri-apps/plugin-dialog'
import claudeMd from '../../../CLAUDE.md?raw'
import readmeMd from '../../../README.md?raw'
import { captureLiveDocument } from '../../liveDocument'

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
      captureLiveDocument()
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

  /** Open `markdown` as a file in a freshly mounted editor; returns the loaded document. */
  async function loadFile(markdown: string) {
    wrapper?.unmount()
    setActivePinia(createPinia())
    useTabsStore().createTab(DOC_PATH, markdown)
    return (await mountEditor()).getJSON().content
  }

  /** Put `content` in the editor, save it, and return the file with the document it reloads as. */
  async function saveAndReload(content: JSONContent[]) {
    setActivePinia(createPinia())
    const tab = useTabsStore().createTab(DOC_PATH, '')
    const editor = await mountEditor()
    editor.commands.setContent({ type: 'doc', content })
    vi.advanceTimersByTime(200)
    const before = editor.getJSON().content
    const saved = serializeTabToFile(tab)
    return { saved, before, after: await loadFile(saved) }
  }

  type MarkJSON = NonNullable<JSONContent['marks']>[number]
  const text = (value: string, ...marks: Array<string | MarkJSON>): JSONContent => ({
    type: 'text',
    text: value,
    ...(marks.length && {
      marks: marks.map((mark) => (typeof mark === 'string' ? { type: mark } : mark)),
    }),
  })
  const para = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })
  const LINK = { type: 'link', attrs: { href: 'https://e.com/a' } }

  it('keeps highlight, superscript and subscript applied in WYSIWYG after save and reload', async () => {
    setActivePinia(createPinia())
    const tab = useTabsStore().createTab(DOC_PATH, '')
    const editor = await mountEditor()
    editor.commands.setContent('<p>note E=mc2 and H2O</p>')
    // "note" is 1–5, the "2" of mc2 is 10–11, the "2" of H2O is 17–18
    editor.chain().setTextSelection({ from: 1, to: 5 }).toggleHighlight().run()
    editor.chain().setTextSelection({ from: 10, to: 11 }).toggleSuperscript().run()
    editor.chain().setTextSelection({ from: 17, to: 18 }).toggleSubscript().run()
    vi.advanceTimersByTime(200)
    const applied = [
      para(
        text('note', 'highlight'),
        text(' E=mc'),
        text('2', 'superscript'),
        text(' and H'),
        text('2', 'subscript'),
        text('O'),
      ),
    ]
    expect(editor.getJSON().content).toEqual(applied)

    const saved = serializeTabToFile(tab)
    expect(saved).toBe('<mark>note</mark> E=mc<sup>2</sup> and H<sub>2</sub>O\n')
    expect(await loadFile(saved)).toEqual(applied)
  })

  const MARK_CASES: Array<[string, JSONContent[]]> = [
    ['angle brackets and ampersands', [text('a < b > c & d &amp; <b>x</b> <', 'highlight')]],
    [
      'a literal closing tag',
      [text('a </mark> b <mark> c', 'highlight'), text('</sup> x', 'superscript')],
    ],
    ['backticks', [text('a ` b `` c `d`', 'highlight'), text('`', 'subscript')]],
    ['emphasis characters', [text('*a* **b** _c_ ~~d~~ 2 * 3 x_y \\*', 'highlight')]],
    ['brackets, dollars and bangs', [text('[a] [b](c) ![d](e) $x$ $5 [^1] !', 'highlight')]],
    [
      'the old delimiters',
      [text('==a== ^b^ ~c~', 'highlight'), text('^', 'superscript'), text('~', 'subscript')],
    ],
    ['a URL and an email', [text('https://e.com/a me@e.com', 'highlight')]],
    ['line-start syntax', [text('# a', 'highlight')]],
    ['a list marker', [text('- a', 'highlight')]],
    ['a number marker', [text('1. a', 'superscript')]],
    ['a quote marker', [text('> a', 'subscript')]],
    [
      'a leading hard break',
      [{ type: 'hardBreak', marks: [{ type: 'highlight' }] }, text('b', 'highlight')],
    ],
    ['a pipe', [text('a | b', 'highlight')]],
    [
      'a hard break',
      [
        text('a', 'highlight'),
        { type: 'hardBreak', marks: [{ type: 'highlight' }] },
        text('b', 'highlight'),
      ],
    ],
    [
      'bold, italic and strike',
      [
        text('a', 'highlight', 'bold', 'italic', 'strike'),
        text(' b ', 'bold'),
        text('c', 'bold', 'highlight'),
      ],
    ],
    ['underline', [text('a', 'underline', 'highlight'), text('b', 'underline')]],
    [
      'a link',
      [text('a', LINK, 'highlight'), text('b', 'highlight'), text('c', LINK, 'superscript')],
    ],
    ['a bare URL link', [text('https://e.com/a', LINK, 'highlight')]],
    ['code next to marks', [text('a', 'highlight'), text('b', 'code'), text('c', 'subscript')]],
    [
      'superscript in subscript in highlight',
      [
        text('a', 'highlight'),
        text('b', 'highlight', 'subscript'),
        text('c', 'highlight', 'subscript', 'superscript'),
      ],
    ],
    [
      'adjacent marks',
      [
        text('a', 'superscript'),
        text('b', 'subscript'),
        text('c', 'highlight'),
        text('d', 'superscript'),
      ],
    ],
    [
      'inline math',
      [
        text('a ', 'highlight'),
        { type: 'mathInline', attrs: { latex: 'x^2' }, marks: [{ type: 'highlight' }] },
      ],
    ],
  ]

  it.each(MARK_CASES)('reloads marked text with %s as the same document', async (_name, inline) => {
    const { before, after } = await saveAndReload([para(...inline)])
    expect(after).toEqual(before)
  })

  it('reloads marks in headings, lists, quotes and table cells as the same document', async () => {
    const marked = () =>
      para(text('a', 'highlight'), text(' b '), text('2', 'superscript'), text('3', 'subscript'))
    const cell = (type: string) => ({ type, content: [marked()] })
    const { saved, before, after } = await saveAndReload([
      { type: 'heading', attrs: { level: 2 }, content: marked().content },
      { type: 'bulletList', content: [{ type: 'listItem', content: [marked()] }] },
      { type: 'blockquote', content: [marked()] },
      {
        type: 'table',
        content: [
          { type: 'tableRow', content: [cell('tableHeader'), cell('tableHeader')] },
          { type: 'tableRow', content: [cell('tableCell'), cell('tableCell')] },
        ],
      },
    ])
    const line = '<mark>a</mark> b <sup>2</sup><sub>3</sub>'
    expect(saved).toBe(
      `## ${line}\n\n- ${line}\n\n> ${line}\n\n| ${line} | ${line} |\n| --- | --- |\n| ${line} | ${line} |\n`,
    )
    expect(after).toEqual(before)
  })

  // What the editor cannot hold is respelled on save: it nests marks in one
  // fixed order (bold, italic and links outside a highlight), its code mark
  // excludes every other mark, and Turndown moves a mark's edge spaces outside it.
  it.each([
    ['<mark>a **b** c</mark>', '<mark>a</mark> **<mark>b</mark>** <mark>c</mark>'],
    ['<mark>*a*</mark>', '*<mark>a</mark>*'],
    ['<mark>[a](https://e.com/a)</mark>', '[<mark>a</mark>](https://e.com/a)'],
    ['<sub><mark>a</mark></sub>', '<mark><sub>a</sub></mark>'],
    ['<mark>`a`</mark>', '`a`'],
    ['a<mark> b </mark>c', 'a <mark>b</mark> c'],
  ])('saves %s as %s', async (source, saved) => {
    expect(await roundTrip(`${source}\n`)).toBe(`${saved}\n`)
  })

  // No parser rule reads `==x==`, `^x^` or `~x~`: prose and code notes use
  // these characters far too often. They stay text and are saved as written.
  it.each([
    'x^2+y^2 = z^2',
    'H~2~O',
    'if a==b and c==d',
    'cite[^1][^2] end',
    'path /home/~user/~other here',
    '==not a highlight==',
    '~~strike~~',
  ])('keeps %s as plain text, saved byte-for-byte', async (line) => {
    const source = `${line}\n`
    expect(JSON.stringify(await loadFile(source))).not.toMatch(
      /"type":"(highlight|subscript|superscript)"/,
    )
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
