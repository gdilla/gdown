import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { Editor as TiptapEditor, JSONContent } from '@tiptap/core'
import Editor from '../../components/Editor.vue'
import { useTabsStore } from '../../stores/tabs'
import { serializeTabToFile } from '../../stores/autoSave'
import { htmlToMarkdown, markdownToHtml } from '../../utils/markdownConverter'

const fixtures = import.meta.glob<string>('../fixtures/roundtrip/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
})

let wrapper: VueWrapper | undefined

// Same mount as components/MarkdownRoundTrip.test.ts.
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

/**
 * Load a file into the real editor, type and delete one character, and return
 * the bytes the app would write (as `roundTrip` in MarkdownRoundTrip.test.ts).
 */
async function roundTrip(markdown: string): Promise<string> {
  setActivePinia(createPinia())
  const tab = useTabsStore().createTab('/Users/me/notes/doc.md', markdown)
  const editor = await mountEditor()
  let pos = -1
  editor.state.doc.descendants((node, nodePos) => {
    if (pos === -1 && node.isTextblock) pos = nodePos + 1
    return pos === -1
  })
  editor.view.dispatch(editor.state.tr.insertText('x', pos))
  vi.advanceTimersByTime(200)
  editor.view.dispatch(editor.state.tr.delete(pos, pos + 1))
  vi.advanceTimersByTime(200)
  expect(tab.editorState.doc).not.toBeNull()
  const saved = serializeTabToFile(tab)
  wrapper?.unmount()
  wrapper = undefined
  return saved
}

/** Save a document made in the editor; `reloads` says whether the saved file loads as the same document. */
async function saveAndReload(content: JSONContent[]): Promise<{ saved: string; reloads: boolean }> {
  setActivePinia(createPinia())
  const editor = await mountEditor()
  editor.commands.setContent(
    { type: 'doc', content: [{ type: 'paragraph', content }] },
    { emitUpdate: false },
  )
  const first = editor.getHTML()
  const saved = htmlToMarkdown(first)
  editor.commands.setContent(markdownToHtml(saved), { emitUpdate: false })
  return { saved, reloads: editor.getHTML() === first }
}

const NBSP = ' '
const LINK = { type: 'link', attrs: { href: '/u' } }
const marked = (text: string, ...marks: Array<string | typeof LINK>): JSONContent[] => [
  { type: 'text', text: 'a' },
  {
    type: 'text',
    text,
    marks: marks.map((mark) => (typeof mark === 'string' ? { type: mark } : mark)),
  },
  { type: 'text', text: 'b' },
]

describe('whitespace-only inline text', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.useRealTimers()
  })

  it('keeps a link whose text is a single space when the file is saved', async () => {
    expect(await roundTrip('a[ ](/u)b\n')).toBe('a[ ](/u)b\n')
  })

  it('keeps a reference link whose text is a single space', async () => {
    expect(await roundTrip('word[ ][x]end\n\n[x]: /url\n')).toBe('word[ ](/url)end\n')
  })

  // Files: what loads with the marked whitespace is saved with it.
  it.each([
    ['a[  ](/u)b\n', 'a[ ](/u)b\n'], // the editor collapses the run, as HTML does
    [`[&nbsp;](/url)\n`, `[${NBSP}](/url)\n`],
    [`a [&nbsp;](/url) b\n`, `a [${NBSP}](/url) b\n`],
    ['a<u> </u>b\n', 'a<u> </u>b\n'],
    ['a<mark> </mark>b\n', 'a<mark> </mark>b\n'],
    ['a<sub> </sub>b\n', 'a<sub> </sub>b\n'],
    ['a<sup> </sup>b\n', 'a<sup> </sup>b\n'],
    [`a<u>&nbsp;</u>b\n`, `a<u>${NBSP}</u>b\n`],
    [`a [<u>&nbsp;</u>](/u) b\n`, `a [<u>${NBSP}</u>](/u) b\n`],
    [`a [**&nbsp;**](/u) b\n`, `a [${NBSP}](/u) b\n`], // link kept; bold has no spelling (below)
    // Not whitespace-only: unchanged by this rule.
    ['[  \n](/url)\n', '[\\\n](/url)\n'],
    ['[![img](a.png)](/url)\n', '[![img](a.png)](/url)\n'],
    ['a [ ![img](a.png) ](/url) b\n', 'a [![img](a.png) ](/url)b\n'],
    ['a [ t ](/url) b\n', 'a [t](/url) b\n'],
    ['a ` ` b\n', 'a b\n'],
    // Pinned, not right: the editor's HTML parser drops a space-only inline
    // element next to another space (or alone in its block) on load, so the
    // link or mark is already gone before anything is saved.
    ['[ ](/url)\n', ''],
    ['a [ ](/url) b\n', 'a b\n'],
    ['a [ ][x] b\n\n[x]: /url\n', 'a b\n'],
    ['a <u> </u> b\n', 'a b\n'],
    ['a [](/url) b\n', 'a b\n'],
    ['word[ ][x]\n\n[x]: /url\n', 'word\n'],
  ])('saves %j as %j', async (source, saved) => {
    expect(await roundTrip(source)).toBe(saved)
  })

  // Made in the editor: the mark applied to one whitespace character between "a" and "b".
  it.each<[string, JSONContent[], string, boolean]>([
    ['link, space', marked(' ', LINK), 'a[ ](/u)b\n', true],
    ['link, no-break space', marked(NBSP, LINK), `a[${NBSP}](/u)b\n`, true],
    ['underline', marked(' ', 'underline'), 'a<u> </u>b\n', true],
    ['underline, no-break space', marked(NBSP, 'underline'), `a<u>${NBSP}</u>b\n`, true],
    ['highlight', marked(' ', 'highlight'), 'a<mark> </mark>b\n', true],
    ['subscript', marked(' ', 'subscript'), 'a<sub> </sub>b\n', true],
    ['superscript', marked(' ', 'superscript'), 'a<sup> </sup>b\n', true],
    ['inline code', marked(' ', 'code'), 'a` `b\n', true],
    ['link + underline', marked(' ', LINK, 'underline'), 'a[<u> </u>](/u)b\n', true],
    ['link + highlight', marked(' ', LINK, 'highlight'), 'a[<mark> </mark>](/u)b\n', true],
    // Pinned, not right: `** **`, `* *` and `~~ ~~` are not emphasis in
    // markdown, so the text is kept and the mark is dropped.
    ['bold', marked(' ', 'bold'), 'a b\n', false],
    ['bold, no-break space', marked(NBSP, 'bold'), `a${NBSP}b\n`, false],
    ['italic', marked(' ', 'italic'), 'a b\n', false],
    ['strikethrough', marked(' ', 'strike'), 'a b\n', false],
    ['link + bold', marked(' ', LINK, 'bold'), 'a[ ](/u)b\n', false],
    // Pinned, not right: the editor drops a link on inline code when it loads
    // (with or without whitespace: "[`c`](d)" loads as "`c`").
    ['link + inline code', marked(' ', LINK, 'code'), 'a[` `](/u)b\n', false],
  ])('%s: saved as written and reloads', async (_name, content, saved, reloads) => {
    expect(await saveAndReload(content)).toEqual({ saved, reloads })
  })
})

// Must pass unchanged on main's converter: existing prose and links are written as before.
describe('existing prose and links are saved byte-for-byte', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    vi.useRealTimers()
  })

  it.each([
    'x^2+y^2 = z^2\n',
    'H~2~O\n',
    'if a==b and c==d\n',
    'cite[^1][^2] end\n',
    'path /home/~user/~other here\n',
    '[text](url)\n',
    '[a b](url "title")\n',
    '[![img](a.png)](url)\n',
    'a [b](c) d\n',
    '- item [b](c) d\n- [link](url)\n',
    '| a | b |\n| --- | --- |\n| [b](c) | x [d](e) y |\n',
    '<u>u</u> <mark>m</mark> H<sub>2</sub>O x<sup>2</sup>\n',
    '[**b**](c) [*i*](c) [~~s~~](c)\n',
  ])('%j', async (source) => {
    expect(await roundTrip(source)).toBe(source)
  })

  // Not byte-for-byte on main either; pinned so this change cannot move them.
  it.each([
    ['[text][ref]\n\n[ref]: /url\n', '[text](/url)\n'],
    ['[](empty)\n', ''],
    ['<https://example.com>\n', 'https://example.com\n'],
  ])('%j is saved as %j, as on main', async (source, saved) => {
    expect(await roundTrip(source)).toBe(saved)
  })

  for (const name of Object.keys(fixtures).sort()) {
    it(`fixture ${name.split('/').pop()}`, async () => {
      expect(await roundTrip(fixtures[name]!)).toBe(fixtures[name]!)
    })
  }
})
