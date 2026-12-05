import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { shallowMount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { invoke } from '@tauri-apps/api/core'
import App from '../../App.vue'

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

  it('unregisters every Tauri listener when the app unmounts', () => {
    expect(handlers.has('menu-toggle-typewriter-mode')).toBe(true)
    expect(handlers.has('menu-set-theme')).toBe(true)

    wrapper!.unmount()
    wrapper = undefined

    expect([...handlers.keys()]).toEqual([])
  })
})
