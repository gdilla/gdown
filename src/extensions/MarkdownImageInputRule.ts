import { InputRule } from '@tiptap/core'
import { NodeType } from '@tiptap/pm/model'
import { getActivePinia } from 'pinia'
import { getDocumentDir, resolveRelativeSrc } from '../utils/imagePathResolver'
import { useTabsStore } from '../stores/tabs'

/**
 * The folder of the document being edited. The store is read on every call: a
 * reference cached at module scope kept pointing at the first store it saw.
 * An editor used without a store has no document folder.
 */
function getActiveDocDir(): string | null {
  if (!getActivePinia()) return null
  return getDocumentDir(useTabsStore().activeTab?.filePath ?? null)
}

/**
 * Markdown image input rule: ![alt](src "title")
 * Matches markdown image syntax and converts to an inline image node.
 * Typora behavior: as soon as the closing ) is typed, the markdown syntax
 * disappears and the image renders inline with a preview.
 *
 * Relative image paths are resolved to Tauri asset protocol URLs so the
 * webview can display them.
 */
export function markdownImageInputRule(imageType: NodeType): InputRule {
  // Matches: ![alt text](url) or ![alt text](url "title")
  const imageRegex = /!\[([^\]]*)\]\(([^)"]+)(?:\s+"([^"]*)")?\)$/

  return new InputRule({
    find: imageRegex,
    handler: ({ state, range, match }) => {
      const [, alt, src, title] = match
      if (!src) return

      // Resolve relative paths to asset URLs for webview display
      const resolvedSrc = resolveRelativeSrc(src, getActiveDocDir())

      const attrs: Record<string, string | null> = {
        src: resolvedSrc,
        alt: alt ?? null,
        title: title ?? null,
      }

      const tr = state.tr
      const node = imageType.create(attrs)
      tr.replaceWith(range.from, range.to, node)
    },
  })
}
