import { listen, type UnlistenFn } from '@tauri-apps/api/event'

/**
 * A key combination. A modifier that is left out is not checked; `true` means
 * it must be held and `false` that it must not be. Letters match either case.
 */
export interface Shortcut {
  key: string
  meta?: boolean
  shift?: boolean
  ctrl?: boolean
  alt?: boolean
}

/** One app-level action and every way of triggering it. The table is in App.vue. */
export interface AppAction {
  /** Tauri event that triggers it: a native menu item, or a request from the Rust backend. */
  event?: string
  shortcuts?: Shortcut[]
  /** Runs even while app actions are blocked, because the handler queues or guards by itself. */
  evenWhenBlocked?: true
  /** `payload` is the Tauri event's payload; a shortcut passes none. */
  run: (payload?: unknown) => void
}

function matches(shortcut: Shortcut, e: KeyboardEvent): boolean {
  return (
    e.key.toLowerCase() === shortcut.key.toLowerCase() &&
    (shortcut.meta === undefined || shortcut.meta === e.metaKey) &&
    (shortcut.shift === undefined || shortcut.shift === e.shiftKey) &&
    (shortcut.ctrl === undefined || shortcut.ctrl === e.ctrlKey) &&
    (shortcut.alt === undefined || shortcut.alt === e.altKey)
  )
}

function runIfAllowed(action: AppAction, isBlocked: () => boolean, payload?: unknown): boolean {
  if (!action.evenWhenBlocked && isBlocked()) return false
  action.run(payload)
  return true
}

/** Run the first action whose shortcut matches the key event, unless it is blocked. */
export function dispatchShortcut(
  actions: readonly AppAction[],
  isBlocked: () => boolean,
  e: KeyboardEvent,
): void {
  const action = actions.find((a) => a.shortcuts?.some((shortcut) => matches(shortcut, e)))
  if (action && runIfAllowed(action, isBlocked)) e.preventDefault()
}

/**
 * Listen for every action's Tauri event, under the same block as its shortcut.
 * Resolves to one function that removes all of the listeners.
 */
export async function listenForActions(
  actions: readonly AppAction[],
  isBlocked: () => boolean,
): Promise<UnlistenFn> {
  const unlisteners: UnlistenFn[] = []
  const unlistenAll = () => unlisteners.splice(0).forEach((unlisten) => unlisten())
  try {
    for (const action of actions) {
      if (!action.event) continue
      unlisteners.push(
        await listen(action.event, (event) => {
          runIfAllowed(action, isBlocked, event?.payload)
        }),
      )
    }
  } catch (err) {
    unlistenAll()
    throw err
  }
  return unlistenAll
}
