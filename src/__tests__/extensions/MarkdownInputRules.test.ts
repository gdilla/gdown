import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { Editor as BareEditor, type Editor as TiptapEditor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import Editor from '../../components/Editor.vue'
import { useTabsStore } from '../../stores/tabs'
import { serializeTabToFile } from '../../stores/autoSave'
import { captureLiveDocument } from '../../liveDocument'
import { GdownImage } from '../../extensions/GdownImage'

let wrapper: VueWrapper | undefined

/** The real Editor component with its real extension set, on an empty document. */
async function mountEditor(filePath: string | null = null, markdown = '') {
  setActivePinia(createPinia())
  const tab = useTabsStore().createTab(filePath, markdown)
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
  return { editor, tab }
}

/**
 * Type `text` at the cursor one character at a time, the way the keyboard
 * does: every character is offered to the input rules first, and is inserted
 * as plain text only when no rule takes it.
 */
function type(editor: TiptapEditor, text: string): void {
  for (const char of text) {
    const { from, to } = editor.state.selection
    const handled = editor.view.someProp('handleTextInput', (handle) =>
      handle(editor.view, from, to, char, () => editor.state.tr.insertText(char, from, to)),
    )
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(char, from, to))
  }
}

/**
 * The inline content of the document on one line: plain text as is, a link as
 * `{link text -> href "title"}`, an image as `{image alt -> src "title"}`.
 */
function shape(editor: TiptapEditor): string {
  let out = ''
  editor.state.doc.descendants((node) => {
    const title = (value: unknown) => (value ? ` "${String(value)}"` : '')
    if (node.type.name === 'image') {
      out += `{image ${node.attrs.alt ?? ''} -> ${node.attrs.src}${title(node.attrs.title)}}`
    } else if (node.isText) {
      const link = node.marks.find((mark) => mark.type.name === 'link')
      const code = node.marks.some((mark) => mark.type.name === 'code')
      const text = code ? `{code ${node.text}}` : (node.text ?? '')
      out += link ? `{link ${text} -> ${link.attrs.href}${title(link.attrs.title)}}` : text
    }
  })
  return out
}

async function typed(text: string): Promise<string> {
  const { editor } = await mountEditor()
  type(editor, text)
  return shape(editor)
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

describe('typed markdown images and links', () => {
  it('turns a typed image with alt text into an image, not a link after a stray "!"', async () => {
    expect(await typed('![cat](cat.png)')).toBe('{image cat -> cat.png}')
  })

  it.each([
    // Images: every alt text the image rule accepts.
    ['![](cat.png)', '{image  -> cat.png}'],
    ['![cat](cat.png)', '{image cat -> cat.png}'],
    ['![a small cat](cat.png)', '{image a small cat -> cat.png}'],
    [
      "![cat, sat: on-a_mat? (yes!) & 'so'.](cat.png)",
      "{image cat, sat: on-a_mat? (yes!) & 'so'. -> cat.png}",
    ],
    ['![猫 café ñ](cat.png)', '{image 猫 café ñ -> cat.png}'],
    ['![!](cat.png)', '{image ! -> cat.png}'],
    // Images: every destination the image rule accepts.
    ['![cat](my%20cat.png)', '{image cat -> my%20cat.png}'],
    ['![cat](https://example.com/cat.png)', '{image cat -> https://example.com/cat.png}'],
    ['![cat](cat.png "A cat")', '{image cat -> cat.png "A cat"}'],
    ['![](cat.png "A cat")', '{image  -> cat.png "A cat"}'],
    // Images next to other content.
    ['see ![cat](cat.png)', 'see {image cat -> cat.png}'],
    ['wow!![cat](cat.png)', 'wow!{image cat -> cat.png}'],
    ['![a](a.png)![b](b.png)', '{image a -> a.png}{image b -> b.png}'],
    // Links are unchanged.
    ['[text](url)', '{link text -> url}'],
    ['[text](url "Title")', '{link text -> url "Title"}'],
    ['see [text](url)', 'see {link text -> url}'],
    ['![a](b.png)[c](d)', '{image a -> b.png}{link c -> d}'],
    ['[!important](url)', '{link !important -> url}'],
    ['wow! [x](y)', 'wow! {link x -> y}'],
    ['[a](b)![c](d.png)', '{link a -> b}{image c -> d.png}'],
    // An escaped "!" does not open an image.
    ['\\![x](y)', '\\!{link x -> y}'],
  ])('typing %s gives %s', async (text, expected) => {
    expect(await typed(text)).toBe(expected)
  })

  it.todo('leaves an escaped "\\![](y)" as text (today it becomes an image after the backslash)')
  it.todo('reads "![cat](<my cat.png>)" as the file "my cat.png" (today the "<" and ">" are kept)')

  it.each([
    // [loaded markdown, what typing ")" at the end gives]
    // A "!" that belongs to other formatting is not the start of an image.
    ['`stop!`[x](url', '{code stop!}{link x -> url}'],
    ['**wow!**[x](url', 'wow!{link x -> url}'],
    ['*wow!*[x](url', 'wow!{link x -> url}'],
    ['`stop!` [x](url', '{code stop!} {link x -> url}'],
    // A plain "!" is.
    ['wow ![x](u.png', 'wow {image x -> u.png}'],
    ['`code` ![x](u.png', '{code code} {image x -> u.png}'],
    // A backslash inside code does not escape a plain "!" after it.
    ['`a\\\\`![x](u.png', '{code a\\\\}{image x -> u.png}'],
  ])('typing ")" after %s gives %s', async (markdown, expected) => {
    const { editor } = await mountEditor(null, markdown)
    editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 1)
    type(editor, ')')
    expect(shape(editor)).toBe(expected)
  })

  it('converts nothing when the "[x](url" after a plain "!" is inline code', async () => {
    const { editor } = await mountEditor(null, '!`[x](url`')
    editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 1)
    type(editor, ')')
    expect(shape(editor)).toMatch(/^!\{code \[x\]\(url\)?\}\)?$/)
  })

  it('makes a typed image in an editor that has no store (no document folder)', () => {
    setActivePinia(undefined)
    const editor = new BareEditor({
      extensions: [StarterKit, GdownImage.configure({ inline: true })],
    })
    try {
      type(editor, '![](cat.png)')
      expect(shape(editor)).toBe('{image  -> cat.png}')
    } finally {
      editor.destroy()
    }
  })

  it('saves a typed image with its alt text and path', async () => {
    const { editor, tab } = await mountEditor('/Users/me/notes/doc.md')
    type(editor, '![cat](cat.png)')
    captureLiveDocument()
    expect(serializeTabToFile(tab)).toBe('![cat](cat.png)\n')
  })

  it.each(['![cat](cat.png)', '![](cat.png)', '[text](url)'])(
    'leaves %s as typed inside inline code and inside a code block',
    async (text) => {
      const inline = await mountEditor(null, 'a `code` b')
      inline.editor.commands.setTextSelection(5)
      type(inline.editor, text)
      expect(shape(inline.editor)).toBe(`a {code co${text}de} b`)
      wrapper?.unmount()

      const block = await mountEditor(null, '```\ncode\n```')
      block.editor.commands.setTextSelection(3)
      type(block.editor, text)
      expect(block.editor.state.doc.firstChild?.type.name).toBe('codeBlock')
      expect(shape(block.editor)).toContain(`co${text}de`)
    },
  )

  it.each(['![cat](cat.png)', '![](cat.png)', '[text](url)'])(
    'restores %s as typed when the conversion is undone',
    async (text) => {
      const { editor } = await mountEditor()
      type(editor, text)
      expect(shape(editor)).not.toBe(text)
      expect(editor.commands.undoInputRule()).toBe(true)
      expect(shape(editor)).toBe(text)
    },
  )
})
