import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shallowMount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { invoke } from '@tauri-apps/api/core'
import App from '../../App.vue'
import { useTabsStore } from '../../stores/tabs'
import { useSidebarStore } from '../../stores/sidebar'
import { usePreferencesStore } from '../../stores/preferences'
import { useEditorModeStore } from '../../stores/editorMode'
import { useTypewriterModeStore } from '../../stores/typewriterMode'

type Handler = (event: { payload: unknown }) => void
const handlers = new Map<string, Handler>()

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn((name: string, handler: Handler) => {
    handlers.set(name, handler)
    return Promise.resolve(() => handlers.delete(name))
  }),
  emit: vi.fn().mockResolvedValue(undefined),
}))

const mockedInvoke = vi.mocked(invoke)

describe('App actions', () => {
  let wrapper: VueWrapper | undefined

  beforeEach(async () => {
    handlers.clear()
    mockedInvoke.mockReset()
    mockedInvoke.mockImplementation((cmd: string) =>
      Promise.resolve(cmd === 'get_pending_open_files' ? [] : null),
    )
    setActivePinia(createPinia())
    wrapper = shallowMount(App)
    await flushPromises()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
  })

  function emitTauri(name: string, payload: unknown = null): void {
    const handler = handlers.get(name)
    expect(handler, `listener for ${name}`).toBeDefined()
    handler!({ payload })
  }

  function press(init: KeyboardEventInit): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })
    window.dispatchEvent(event)
    return event
  }

  it('runs the same action from its menu event and from its shortcut', () => {
    const createTab = vi.spyOn(useTabsStore(), 'createTab')
    emitTauri('menu-new-file')
    expect(createTab).toHaveBeenCalledTimes(1)
    expect(press({ key: 'n', metaKey: true }).defaultPrevented).toBe(true)
    expect(createTab).toHaveBeenCalledTimes(2)
  })

  it('offers both sidebar shortcuts and both next-tab shortcuts', () => {
    const toggleSidebar = vi.spyOn(useSidebarStore(), 'toggleSidebar')
    const nextTab = vi.spyOn(useTabsStore(), 'nextTab')
    press({ key: '\\', metaKey: true })
    press({ key: 'L', metaKey: true, shiftKey: true })
    press({ key: ']', metaKey: true, shiftKey: true })
    press({ key: 'Tab', ctrlKey: true })
    expect(toggleSidebar).toHaveBeenCalledTimes(2)
    expect(nextTab).toHaveBeenCalledTimes(2)
  })

  it('switches to a tab by its number', () => {
    const tabsStore = useTabsStore()
    const first = tabsStore.tabs[0]!.id
    tabsStore.createTab()
    expect(tabsStore.activeTabId).not.toBe(first)
    press({ key: '1', metaKey: true })
    expect(tabsStore.activeTabId).toBe(first)
  })

  it('passes the theme menu payload to the preferences', () => {
    emitTauri('menu-set-theme', 'dark')
    expect(usePreferencesStore().theme).toBe('dark')
  })

  it('blocks an action on both routes while Preferences is open', () => {
    const createTab = vi.spyOn(useTabsStore(), 'createTab')
    const typewriter = vi.spyOn(useTypewriterModeStore(), 'toggle')
    usePreferencesStore().open()

    emitTauri('menu-new-file')
    emitTauri('menu-toggle-typewriter-mode')
    expect(press({ key: 'n', metaKey: true }).defaultPrevented).toBe(false)
    expect(press({ key: 'F9' }).defaultPrevented).toBe(false)
    // Preferences is already open: Cmd+, is blocked like the menu item.
    expect(press({ key: ',', metaKey: true }).defaultPrevented).toBe(false)

    expect(createTab).not.toHaveBeenCalled()
    expect(typewriter).not.toHaveBeenCalled()
  })

  it('blocks an action on both routes while the close prompt is open, and Escape cancels it', async () => {
    const tabsStore = useTabsStore()
    tabsStore.activeTab!.isModified = true
    const closing = tabsStore.closeTab(tabsStore.activeTab!.id)
    await flushPromises()
    expect(wrapper!.find('.close-prompt').exists()).toBe(true)

    const createTab = vi.spyOn(tabsStore, 'createTab')
    emitTauri('menu-new-file')
    press({ key: 'n', metaKey: true })
    expect(createTab).not.toHaveBeenCalled()

    expect(press({ key: 'Escape' }).defaultPrevented).toBe(true)
    await closing
    await flushPromises()
    expect(wrapper!.find('.close-prompt').exists()).toBe(false)
    expect(tabsStore.tabs).toHaveLength(1)
  })

  it('leaves the Cmd+/ key to the editors', () => {
    const modeStore = useEditorModeStore()
    const mode = modeStore.mode
    expect(press({ key: '/', metaKey: true }).defaultPrevented).toBe(false)
    expect(modeStore.mode).toBe(mode)
  })

  it('does not listen for the open-file event that nothing emits', () => {
    expect(handlers.has('open-file')).toBe(false)
    expect(handlers.has('open-files')).toBe(true)
  })

  it('unregisters every Tauri listener when the app unmounts', () => {
    expect(handlers.has('menu-toggle-typewriter-mode')).toBe(true)
    expect(handlers.has('menu-set-theme')).toBe(true)

    wrapper!.unmount()
    wrapper = undefined

    expect([...handlers.keys()]).toEqual([])
  })
})
