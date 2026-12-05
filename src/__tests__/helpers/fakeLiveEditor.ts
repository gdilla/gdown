import { vi } from 'vitest'
import { registerLiveEditor } from '../../liveDocument'

/**
 * Stand in for a mounted editor in store tests: `capture` runs whenever a
 * store asks for the live document. Call `unregister` when the test ends.
 */
export function fakeLiveEditor(capture: () => void = () => {}) {
  const editor = { capture: vi.fn(capture), load: vi.fn() }
  return { ...editor, unregister: registerLiveEditor(editor) }
}
