import { describe, expect, it, vi } from 'vitest'
import { captureLiveDocument, registerLiveEditor } from '../liveDocument'

describe('live document: making tab state current', () => {
  it('is a safe no-op when no editor is mounted', () => {
    expect(captureLiveDocument()).toBe(false)
  })

  it('asks the mounted editor to hand over its content', () => {
    const capture = vi.fn()
    const unregister = registerLiveEditor({ capture })

    expect(captureLiveDocument()).toBe(true)
    expect(capture).toHaveBeenCalledTimes(1)

    unregister()
    expect(captureLiveDocument()).toBe(false)
    expect(capture).toHaveBeenCalledTimes(1)
  })

  it('keeps the incoming editor registered when the outgoing one unregisters late', () => {
    const outgoing = registerLiveEditor({ capture: vi.fn() })
    const capture = vi.fn()
    const incoming = registerLiveEditor({ capture })

    outgoing()
    expect(captureLiveDocument()).toBe(true)
    expect(capture).toHaveBeenCalledTimes(1)
    incoming()
  })
})
