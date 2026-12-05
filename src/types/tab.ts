import type { JSONContent } from '@tiptap/core'
import type { SourceOnlyReason } from '../utils/documentLimits'

export interface EditorState {
  /** TipTap JSON of `markdown`, or null; dropped whenever markdown is written without it */
  doc: JSONContent | null
  /** Raw markdown content (body only, without front-matter) */
  markdown: string
  /** Scroll position (pixels from top) */
  scrollTop: number
  /** Cursor position as { from, to } selection */
  selection: { from: number; to: number }
  /** Raw YAML front-matter string (without --- delimiters), null if none */
  frontmatter: string | null
  /** Parsed front-matter key-value attributes (simple scalars) */
  frontmatterAttributes: Record<string, string>
}

export interface Tab {
  /** Unique tab identifier */
  id: string
  /** Display title (filename or 'Untitled') */
  title: string
  /** Full file path on disk, null for unsaved */
  filePath: string | null
  /** Whether the tab has unsaved changes */
  isModified: boolean
  /** Whether the tab has never been saved */
  isUntitled: boolean
  /** Whether this tab displays an image file (not a text editor) */
  isImage: boolean
  /**
   * Set when the rich editor must never load this tab (see documentLimits.ts);
   * the tab is then shown in the source editor whatever the mode preference.
   */
  sourceOnly: SourceOnlyReason | null
  /** Monotonic revision for content changes used by the save owner. */
  contentRevision: number
  /** Persisted editor state for this tab */
  editorState: EditorState
}

export function createDefaultEditorState(markdown: string = ''): EditorState {
  return {
    doc: null,
    markdown,
    scrollTop: 0,
    selection: { from: 0, to: 0 },
    frontmatter: null,
    frontmatterAttributes: {},
  }
}
