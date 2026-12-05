import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import StatusBar from '../../components/StatusBar.vue'
import { useTabsStore } from '../../stores/tabs'
import { serializeTabToFile } from '../../stores/autoSave'

describe('StatusBar Copy Markdown', () => {
  const writeText = vi.fn().mockResolvedValue(undefined)

  beforeEach(() => {
    setActivePinia(createPinia())
    writeText.mockClear()
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  })

  it('copies exactly the text a save would write, for a document with front matter', async () => {
    const source = '---\ntitle: Notes\n---\n# Hello\n\nBody\n'
    const tabs = useTabsStore()
    const tab = tabs.createTab('/tmp/notes.md', '')
    tabs.saveEditorState(tab.id, { markdown: '# Hello\n\nBody\n', frontmatter: 'title: Notes' })
    const wrapper = mount(StatusBar)

    await wrapper.find('.copy-md-btn').trigger('click')
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith(serializeTabToFile(tab))
    expect(writeText).toHaveBeenCalledWith(source)
    wrapper.unmount()
  })
})
