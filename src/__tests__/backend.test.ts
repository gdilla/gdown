import { describe, it, expect } from 'vitest'
import { errorMessage } from '../backend'
import backendSource from '../backend.ts?raw'
import handlerSource from '../../src-tauri/src/lib.rs?raw'

/** Command names `src/backend.ts` passes to `invoke`. */
function commandsUsed(): string[] {
  return [...backendSource.matchAll(/\binvoke(?:<[^(]*>)?\(\s*'(\w+)'/g)].map((m) => m[1] ?? '')
}

/** Command names in the `generate_handler!` list in `src-tauri/src/lib.rs`. */
function commandsRegistered(): string[] {
  const handler = /generate_handler!\[([^\]]*)\]/.exec(handlerSource)
  return handler?.[1]?.match(/\w+/g) ?? []
}

describe('backend commands', () => {
  it('uses only commands the Rust handler registers', () => {
    const registered = commandsRegistered()
    expect(registered.length).toBeGreaterThan(0)
    expect(commandsUsed().length).toBeGreaterThan(0)
    expect(commandsUsed().filter((name) => !registered.includes(name))).toEqual([])
  })

  it('names each command once', () => {
    const used = commandsUsed()
    expect(used.filter((name, index) => used.indexOf(name) !== index)).toEqual([])
  })
})

describe('errorMessage', () => {
  it('passes a rejected command string through', () => {
    expect(errorMessage("File '/a.md' does not exist")).toBe("File '/a.md' does not exist")
  })

  it('uses the message of an Error', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom')
  })

  it('stringifies anything else', () => {
    expect(errorMessage(42)).toBe('42')
  })
})
