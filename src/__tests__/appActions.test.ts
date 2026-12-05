import { beforeEach, describe, expect, it, vi } from 'vitest'
import { listen } from '@tauri-apps/api/event'
import { dispatchShortcut, listenForActions, type AppAction } from '../appActions'

type Handler = (event: { payload: unknown }) => void
const handlers = new Map<string, Handler>()

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }))

const mockedListen = vi.mocked(listen)

function keydown(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent('keydown', { cancelable: true, ...init })
}

describe('app actions table', () => {
  let blocked = false
  const isBlocked = () => blocked
  const save = vi.fn()
  const saveAs = vi.fn()
  const sidebar = vi.fn()
  const focus = vi.fn()
  const openFiles = vi.fn()
  const actions: AppAction[] = [
    { event: 'menu-save-file', shortcuts: [{ key: 's', meta: true, shift: false }], run: save },
    { event: 'menu-save-as', shortcuts: [{ key: 's', meta: true, shift: true }], run: saveAs },
    {
      event: 'menu-toggle-sidebar',
      shortcuts: [
        { key: '\\', meta: true },
        { key: 'l', meta: true, shift: true },
      ],
      run: sidebar,
    },
    { shortcuts: [{ key: 'F8', meta: false, ctrl: false, alt: false, shift: false }], run: focus },
    { event: 'open-files', evenWhenBlocked: true, run: openFiles },
  ]

  beforeEach(() => {
    blocked = false
    handlers.clear()
    vi.clearAllMocks()
    mockedListen.mockImplementation((name, handler) => {
      handlers.set(name, handler as Handler)
      return Promise.resolve(() => handlers.delete(name))
    })
  })

  describe('dispatchShortcut', () => {
    it('runs the action whose shortcut matches and claims the key', () => {
      const e = keydown({ key: 's', metaKey: true })
      dispatchShortcut(actions, isBlocked, e)
      expect(save).toHaveBeenCalledOnce()
      expect(saveAs).not.toHaveBeenCalled()
      expect(e.defaultPrevented).toBe(true)
    })

    it('tells shortcuts apart by a modifier, and matches letters in either case', () => {
      dispatchShortcut(actions, isBlocked, keydown({ key: 'S', metaKey: true, shiftKey: true }))
      expect(saveAs).toHaveBeenCalledOnce()
      expect(save).not.toHaveBeenCalled()
    })

    it('does not check a modifier the shortcut leaves out', () => {
      dispatchShortcut(actions, isBlocked, keydown({ key: '\\', metaKey: true, shiftKey: true }))
      expect(sidebar).toHaveBeenCalledOnce()
    })

    it('offers every shortcut of an action', () => {
      dispatchShortcut(actions, isBlocked, keydown({ key: 'L', metaKey: true, shiftKey: true }))
      expect(sidebar).toHaveBeenCalledOnce()
    })

    it('rejects a key held with a modifier the shortcut forbids', () => {
      dispatchShortcut(actions, isBlocked, keydown({ key: 'F8', shiftKey: true }))
      expect(focus).not.toHaveBeenCalled()
      dispatchShortcut(actions, isBlocked, keydown({ key: 'F8' }))
      expect(focus).toHaveBeenCalledOnce()
    })

    it('leaves an unmatched key alone', () => {
      const e = keydown({ key: 's' })
      dispatchShortcut(actions, isBlocked, e)
      expect(save).not.toHaveBeenCalled()
      expect(e.defaultPrevented).toBe(false)
    })

    it('neither runs nor claims a blocked shortcut', () => {
      blocked = true
      const e = keydown({ key: 's', metaKey: true })
      dispatchShortcut(actions, isBlocked, e)
      expect(save).not.toHaveBeenCalled()
      expect(e.defaultPrevented).toBe(false)
    })
  })

  describe('listenForActions', () => {
    it('listens for exactly the events in the table', async () => {
      await listenForActions(actions, isBlocked)
      expect([...handlers.keys()]).toEqual([
        'menu-save-file',
        'menu-save-as',
        'menu-toggle-sidebar',
        'open-files',
      ])
    })

    it('runs the action for its event, passing the payload', async () => {
      await listenForActions(actions, isBlocked)
      handlers.get('menu-save-file')!({ payload: null })
      handlers.get('open-files')!({ payload: ['/docs/a.md'] })
      expect(save).toHaveBeenCalledOnce()
      expect(openFiles).toHaveBeenCalledWith(['/docs/a.md'])
    })

    it('applies the same block as the shortcut route, except where the row opts out', async () => {
      await listenForActions(actions, isBlocked)
      blocked = true
      handlers.get('menu-save-file')!({ payload: null })
      handlers.get('open-files')!({ payload: ['/docs/a.md'] })
      expect(save).not.toHaveBeenCalled()
      expect(openFiles).toHaveBeenCalledOnce()
    })

    it('removes every listener through the one function it resolves to', async () => {
      const unlisten = await listenForActions(actions, isBlocked)
      unlisten()
      expect([...handlers.keys()]).toEqual([])
    })

    it('removes the listeners already added when a later one cannot be registered', async () => {
      mockedListen.mockImplementationOnce((name, handler) => {
        handlers.set(name, handler as Handler)
        return Promise.resolve(() => handlers.delete(name))
      })
      mockedListen.mockImplementationOnce(() => Promise.reject(new Error('no Tauri')))
      await expect(listenForActions(actions, isBlocked)).rejects.toThrow('no Tauri')
      expect([...handlers.keys()]).toEqual([])
    })
  })
})
