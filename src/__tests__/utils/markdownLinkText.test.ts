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

// A kept whitespace-only element must not change whether the delimiters of
// the bold, italic, strikethrough or link around it open and close.
describe('whitespace-only element inside or next to another mark', () => {
  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  it('keeps bold that ends in an underlined space before a letter', async () => {
    setActivePinia(createPinia())
    const editor = await mountEditor()
    const saved = htmlToMarkdown('<p>a<strong>x<u> </u></strong>b</p>')
    expect(saved).toBe('a**x** b\n')
    editor.commands.setContent(markdownToHtml(saved), { emitUpdate: false })
    expect(editor.getHTML()).toBe('<p>a<strong>x</strong> b</p>')
  })

  it('keeps the whitespace of bare inline HTML (no paragraph around it)', () => {
    expect(htmlToMarkdown('a<u> </u>b')).toBe('a<u> </u>b\n')
    expect(htmlToMarkdown(`x <a href="/u">${NBSP}</a> y`)).toBe(`x [${NBSP}](/u) y\n`)
  })

  const OUTER: Record<string, string[]> = {
    bold: ['strong'],
    italic: ['em'],
    'bold+italic': ['strong', 'em'],
    strikethrough: ['s'],
    link: ['a href="/o"'],
  }
  const INNER: Record<string, [tag: string, mark: string]> = {
    link: ['a href="/u"', 'link'],
    underline: ['u', 'underline'],
    highlight: ['mark', 'highlight'],
    subscript: ['sub', 'subscript'],
    superscript: ['sup', 'superscript'],
  }
  const NEIGHBOURS: Record<string, [string, string]> = {
    letter: ['a', 'b'],
    space: ['a ', ' b'],
    punctuation: ['.', ','],
    'line edge': ['', ''],
  }
  const wrap = (tags: string[], html: string) =>
    tags.reduceRight((inner, tag) => `<${tag}>${inner}</${tag.split(' ')[0]}>`, html)
  // Where the whitespace-only element sits relative to the outer run "x".
  const POSITIONS: Record<string, (outer: string[], blank: string) => string> = {
    start: (outer, blank) => wrap(outer, `${blank}x`),
    end: (outer, blank) => wrap(outer, `x${blank}`),
    whole: (outer, blank) => wrap(outer, blank),
    middle: (outer, blank) => wrap(outer, `x${blank}y`),
    before: (outer, blank) => `${blank}${wrap(outer, 'x')}`,
    after: (outer, blank) => `${wrap(outer, 'x')}${blank}`,
  }

  it('reloads every combination with the same text and outer marks, keeping the inner mark where it is safe', async () => {
    setActivePinia(createPinia())
    const editor = await mountEditor()
    const load = (html: string, inner: string) => {
      editor.commands.setContent(html, { emitUpdate: false })
      const chars: string[] = []
      let kept = false
      editor.state.doc.descendants((node) => {
        if (!node.isText) return
        const marks = node.marks.map((mark) => `${mark.type.name}${mark.attrs.href ?? ''}`).sort()
        for (const char of node.text ?? '') {
          if (/\S/.test(char)) chars.push(`${char}:${marks.join('+')}`)
          else if (node.marks.some((mark) => mark.type.name === inner)) kept = true
        }
      })
      const text = editor.state.doc.textContent.replace(/\s+/g, ' ').trim()
      return { html: editor.getHTML(), document: `${text} | ${chars.join(' ')}`, kept }
    }

    const damaged: string[] = []
    const innerMark: string[] = []
    const count = { kept: 0, 'fell back': 0, 'lost on load': 0 }
    for (const [outerName, outer] of Object.entries(OUTER)) {
      for (const [innerName, [tag, mark]] of Object.entries(INNER)) {
        if (outerName === 'link' && innerName === 'link') continue
        for (const [position, build] of Object.entries(POSITIONS)) {
          for (const [neighbour, [left, right]] of Object.entries(NEIGHBOURS)) {
            const html = `<p>${left}${build(outer, wrap([tag], ' '))}${right}</p>`
            const loaded = load(html, mark)
            // The converter is given both the nesting above and the editor's own.
            for (const source of [html, loaded.html]) {
              const saved = htmlToMarkdown(source)
              const reloaded = load(markdownToHtml(saved), mark)
              const cell = `${outerName} / ${innerName} / ${position} / ${neighbour}: ${source} → ${JSON.stringify(saved)}`
              if (reloaded.document !== loaded.document) damaged.push(cell)
              // The inner mark stays on its whitespace everywhere except at the
              // start or end of a bold, italic or strikethrough run (or as all
              // of it), where the whitespace is written outside the run without
              // the mark. The editor nests a link outside those marks, so its
              // own link is never in that position.
              const safe =
                outerName === 'link' ||
                ['middle', 'before', 'after'].includes(position) ||
                (innerName === 'link' && source !== html)
              if (reloaded.kept !== (loaded.kept && safe)) innerMark.push(cell)
              count[reloaded.kept ? 'kept' : loaded.kept ? 'fell back' : 'lost on load']++
            }
          }
        }
      }
    }
    expect(damaged).toEqual([])
    expect(innerMark).toEqual([])
    // 576 combinations, each saved from two nestings
    expect(count).toEqual({ kept: 516, 'fell back': 252, 'lost on load': 384 })
  })
})
