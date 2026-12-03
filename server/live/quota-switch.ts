// The quota switch: a NEW start leaves a provider whose usage reading is at or past a share (quota.switchAt, set per level,
// off by default), before the quota runs out, instead of after the error. Pure: it says which reading may decide a start and
// which window holds a provider off; choose.ts skips the entry, quotas.ts hands over the readings, source.ts wires the two.
//
// A reading decides only when it is usable, and anything doubtful leaves the start alone (fail OPEN):
//   - there is a figure, and its Settings switch is on (a switch turned off leaves the last figure in the ledger: it is not read);
//   - its last read did not fail and gave no hint (no key, no bubblewrap, an API-key login that shows no plan limits);
//   - it is not stale: Claude Code's and Command Code's reads run every 10 minutes (quotas.ts EVERY), so a figure older than
//     two missed reads plus one slow one (25 minutes) says nothing of now. OpenCode Go's estimate is built from the ledger at
//     each look, so it is never stale, and it counts: it is called an estimate wherever it is said.
// A window that has refilled since its read says nothing of now either.
import { shareOf } from '../../shared/quota-words.ts'
import type { QuotaFigure, QuotaRead, QuotaWindow } from '../../shared/types.ts'

/** how often a read runs by itself (quotas.ts EVERY), and how old a read figure may be and still decide a start: two missed
 *  reads and a slow one */
const EVERY = 10 * 60_000
export const STALE_AFTER = EVERY * 2.5

/** what happens when no entry of a chain can start because of the threshold alone: the first one held only by it starts
 *  (use it anyway, the default), or the start is held until a window refills (wait) */
export type SwitchLast = 'anyway' | 'wait'

/** quota.switchAt as a share in percent, or none when it is off */
export const switchShare = (value: string): number | undefined => {
  const n = Number.parseFloat(value)
  return value.trim().toLowerCase() === 'off' || !Number.isFinite(n) ? undefined : n
}

/** quota.switchLast as its mode: anything that is not "wait for the refill" is the default, use it anyway */
export const switchLastOf = (value: string): SwitchLast => (value.trim().toLowerCase().startsWith('wait') ? 'wait' : 'anyway')

/** why a provider is held off by the threshold now: its provider, the window at its highest share, that share, the
 *  threshold it is held by, when the window refills (every window over the threshold has one) and whether the figure is an
 *  estimate; `until` is that moment in words, added by whoever knows the time zone */
export interface QuotaHold {
  provider: string
  window: string
  share: number
  at: number
  resetAt?: number
  until?: string
  estimate?: true
}

/** the figure that may decide a start, or none: its switch is on, its last read neither failed nor gave a hint, and it is not
 *  stale (an estimate never is) */
export function usableFigure(figure: QuotaFigure | undefined, read: QuotaRead | undefined, now: number): QuotaFigure | undefined {
  if (!figure || !read?.on || read.failed || read.hint) return undefined
  if (!figure.estimate && now - figure.at > STALE_AFTER) return undefined
  return figure
}

/** a window that still says something of now: not refilled since it was read */
const live = (w: QuotaWindow, now: number) => w.resetAt === undefined || w.resetAt > now

/** the hold a figure puts on its provider at a threshold: the window at the highest share among those at or past it and not
 *  refilled, and the moment the last of them refills (none when one has no refill time: it ends when a fresher reading is
 *  below the threshold). None when no window is at or past it */
export function holdOf(provider: string, figure: QuotaFigure, at: number, now: number): QuotaHold | undefined {
  const over = figure.windows.flatMap((w) => {
    const share = shareOf(w)
    return share !== undefined && share >= at && live(w, now) ? [{ w, share }] : []
  })
  if (!over.length) return undefined
  const top = over.reduce((a, b) => (b.share > a.share ? b : a))
  const resets = over.map((x) => x.w.resetAt)
  const resetAt = resets.every((r) => r !== undefined) ? Math.max(...(resets as number[])) : undefined
  return { provider, window: top.w.name, share: top.share, at, ...(resetAt !== undefined ? { resetAt } : {}), ...(figure.estimate ? { estimate: true as const } : {}) }
}
