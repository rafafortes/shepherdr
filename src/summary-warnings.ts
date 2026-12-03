// The warnings of Settings → Models → Summary that were hidden in this browser session (sessionStorage: gone when the tab
// closes). One store, so the Summary's list and the count on its tab agree.
import { useSyncExternalStore } from 'react'
import type { SummaryWarning } from '@shared/types.ts'

const HIDDEN = 'models-summary:hidden'

function read(): string[] {
  try {
    return (JSON.parse(sessionStorage.getItem(HIDDEN) ?? '[]') as unknown[]).filter((x): x is string => typeof x === 'string')
  } catch {
    // a browser that keeps no session storage (a private window) shows every warning again
    return []
  }
}

let hidden = read()
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => {
    listeners.delete(f)
  }
}

/** the ids of the warnings hidden now */
export const useHidden = () => useSyncExternalStore(subscribe, () => hidden)

/** hide one warning for this session */
export function hideWarning(id: string) {
  hidden = [...hidden, id]
  try {
    sessionStorage.setItem(HIDDEN, JSON.stringify(hidden))
  } catch {
    // a browser that keeps no session storage hides it until the screen is read again
  }
  for (const f of listeners) f()
}

/** the warnings still shown */
export const shownWarnings = (list: SummaryWarning[], ids: string[]) => list.filter((w) => !ids.includes(w.id))
