import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import type { Editor as TiptapEditor, JSONContent } from '@tiptap/core'
import Editor from '../../components/Editor.vue'
import { useTabsStore } from '../../stores/tabs'
import { serializeTabToFile } from '../../stores/autoSave'
import { htmlToMarkdown, markdownToHtml } from '../../utils/markdownConverter'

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

  // Files: a link that loads with whitespace-only text is saved with it.
  it.each([
    ['a[  ](/u)b\n', 'a[ ](/u)b\n'], // the editor collapses the run, as HTML does
    [`[&nbsp;](/url)\n`, `[${NBSP}](/url)\n`],
    [`a [&nbsp;](/url) b\n`, `a [${NBSP}](/url) b\n`],
    // The link is kept; a mark on the same whitespace is dropped, as on main.
    [`a [**&nbsp;**](/u) b\n`, `a [${NBSP}](/u) b\n`],
    [`a [<u>&nbsp;</u>](/u) b\n`, `a [${NBSP}](/u) b\n`],
    // As on main: other whitespace-only marks are dropped and the text kept.
    ['a<u> </u>b\n', 'a b\n'],
    ['a<mark> </mark>b\n', 'a b\n'],
    ['a<sub> </sub>b\n', 'a b\n'],
    ['a<sup> </sup>b\n', 'a b\n'],
    [`a<u>&nbsp;</u>b\n`, `a${NBSP}b\n`],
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

  // Made in the editor: the mark applied to one whitespace character between
  // "a" and "b". All as on main (links are in the table below).
  it.each<[string, JSONContent[], string, boolean]>([
    ['inline code', marked(' ', 'code'), 'a` `b\n', true],
    // Pinned, not right: the text is kept and the mark is dropped.
    ['underline', marked(' ', 'underline'), 'a b\n', false],
    ['underline, no-break space', marked(NBSP, 'underline'), `a${NBSP}b\n`, false],
    ['highlight', marked(' ', 'highlight'), 'a b\n', false],
    ['subscript', marked(' ', 'subscript'), 'a b\n', false],
    ['superscript', marked(' ', 'superscript'), 'a b\n', false],
    // Pinned, not right: `** **`, `* *` and `~~ ~~` are not emphasis in
    // markdown, so the text is kept and the mark is dropped.
    ['bold', marked(' ', 'bold'), 'a b\n', false],
    ['bold, no-break space', marked(NBSP, 'bold'), `a${NBSP}b\n`, false],
    ['italic', marked(' ', 'italic'), 'a b\n', false],
    ['strikethrough', marked(' ', 'strike'), 'a b\n', false],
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

  // A document full of private-use characters still finds its markers.
  const privateUse = (keep: (code: number) => boolean) =>
    Array.from({ length: 0xf900 - 0xe000 }, (_, i) => 0xe000 + i)
      .filter(keep)
      .map((code) => String.fromCharCode(code))
      .join('')
  it.each([
    ['every eighth private-use character', privateUse((code) => code % 8 === 0)],
    // all but one aligned group of seven (U+E188–U+E18E)
    ['all but seven private-use characters', privateUse((code) => code < 0xe188 || code > 0xe18e)],
  ])('saves a paragraph holding %s', async (_name, text) => {
    expect(await roundTrip(`a${text}b\n`)).toBe(`a${text}b\n`)
  })
})

// The editor always writes the link outside the other marks on the same text
// (`<a><strong> </strong></a>`), directly in its paragraph or heading.
describe('whitespace-only link made in the editor', () => {
  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  const text = (value: string, ...marks: Array<string | typeof LINK>): JSONContent => ({
    type: 'text',
    text: value,
    marks: marks.map((mark) => (typeof mark === 'string' ? { type: mark } : mark)),
  })
  const image: JSONContent = { type: 'image', attrs: { src: 'i.png', alt: '' } }
  const paragraph = (...content: JSONContent[]): JSONContent => ({
    type: 'doc',
    content: [{ type: 'paragraph', content }],
  })
  // [nodes, their markdown] on each side of the link
  const NEIGHBOURS: Record<string, [[JSONContent[], string], [JSONContent[], string]]> = {
    letters: [
      [[text('a')], 'a'],
      [[text('b')], 'b'],
    ],
    'start of paragraph': [
      [[], ''],
      [[text('b')], 'b'],
    ],
    'end of paragraph': [
      [[text('a')], 'a'],
      [[], ''],
    ],
    spaces: [
      [[text('a ')], 'a '],
      [[text(' b')], ' b'],
    ],
    punctuation: [
      [[text('.')], '.'],
      [[text(',')], ','],
    ],
    images: [
      [[image], '![](i.png)'],
      [[image], '![](i.png)'],
    ],
    'inline code': [
      [[text('c', 'code')], '`c`'],
      [[text('d', 'code')], '`d`'],
    ],
  }
  // An ordinary space is dropped by the editor's HTML parser at the edge of
  // its block or next to another space: load-time loss, not fixed here.
  const LOST_ON_LOAD = ['start of paragraph', 'end of paragraph', 'spaces']

  it('writes the link with its text in every position, with or without another mark', async () => {
    setActivePinia(createPinia())
    const editor = await mountEditor()
    expect(Object.keys(editor.schema.marks)[0]).toBe('link')
    const html = (content: JSONContent | string) => {
      editor.commands.setContent(content, { emitUpdate: false })
      return editor.getHTML()
    }

    const wrong: string[] = []
    const count = {
      'reloads the same': 0,
      'link kept, mark or second space dropped': 0,
      'lost on load': 0,
    }
    for (const blank of [' ', '  ', NBSP]) {
      for (const [neighbour, [[left, before], [right, after]]] of Object.entries(NEIGHBOURS)) {
        for (const mark of ['', 'bold', 'italic', 'strike', 'underline', 'highlight']) {
          const linked = text(blank, LINK, ...(mark ? [mark] : []))
          const first = html(paragraph(...left, linked, ...right))
          const saved = htmlToMarkdown(first)
          const reloaded = html(markdownToHtml(saved))
          // Runs of spaces collapse to one, as everywhere in the rich editor.
          const written = blank === NBSP ? NBSP : ' '
          const row = `${JSON.stringify(blank)} / ${neighbour} / ${mark || 'no mark'}: ${first} → ${JSON.stringify(saved)} → ${reloaded}`
          if (saved !== `${before}[${written}](/u)${after}\n`) wrong.push(`bytes ${row}`)
          if (blank !== NBSP && LOST_ON_LOAD.includes(neighbour)) {
            count['lost on load']++
            if (reloaded !== html(markdownToHtml(before + after))) wrong.push(`reload ${row}`)
          } else {
            count[
              first === reloaded ? 'reloads the same' : 'link kept, mark or second space dropped'
            ]++
            if (first === reloaded && (mark || blank === '  ')) wrong.push(`unexpected ${row}`)
            if (reloaded !== html(paragraph(...left, text(written, LINK), ...right)))
              wrong.push(`reload ${row}`)
          }
        }
      }
    }
    expect(wrong).toEqual([])
    expect(count).toEqual({
      'reloads the same': 11,
      'link kept, mark or second space dropped': 79,
      'lost on load': 36,
    })
  })

  it('keeps the link on a bold space between bold text and a bold image', async () => {
    setActivePinia(createPinia())
    const editor = await mountEditor()
    editor.commands.setContent(
      paragraph(
        text('a'),
        text('x', 'bold'),
        text(' ', 'bold', LINK),
        { ...image, marks: [{ type: 'bold' }] },
        text('y', 'bold'),
        text('b'),
      ),
      { emitUpdate: false },
    )
    const saved = htmlToMarkdown(editor.getHTML())
    expect(saved).toBe('a**x**[ ](/u)**![](i.png)y**b\n')
    editor.commands.setContent(markdownToHtml(saved), { emitUpdate: false })
    expect(editor.getHTML().replace(/ (class|rel|loading)="[^"]*"/g, '')).toBe(
      '<p>a<strong>x</strong><a href="/u"> </a><strong><img src="i.png" alt="">y</strong>b</p>',
    )
  })

  // Not the editor's HTML (its only caller passes the editor's own): a link
  // that is not directly in a paragraph or heading is written as on main.
  it.each([
    ['a<a href="/u"> </a>b', 'a [](/u)b\n'],
    ['<p>a<strong>x<a href="/u"> </a></strong>b</p>', 'a**x [](/u)** b\n'],
    ['<p>a<strong>x<u> </u></strong>b</p>', 'a**x** b\n'],
    ['<p><strong>x<u> </u><img src="i.png"></strong></p>', '**x ![](i.png)**\n'],
  ])('writes %j as on main', (source, saved) => {
    expect(htmlToMarkdown(source)).toBe(saved)
  })
})
