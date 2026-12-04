// A task's priority: normal, high or critical (the word the CLI, the screen and the docs use; `priorityLevel` in code,
// stored records and JSON, never a bare `level`, which already means a Settings scope). The server and the screen read it
// from here, so they cannot disagree on the levels, on what an unknown value means, or on what puts a task first in line.
//
// It sits beside, and apart from, "first in line" (TaskRec.priority, the boolean `shepherdr task priority <id>` sets):
// that is queue order alone, and the older release kept for rollback reads it as `!!priority`, so it never holds a
// string. A level is a second, separate key; `critical` implies first in line (firstInLine below).

/** the levels, lowest first; `normal` is what a task without one is */
export const PRIORITY_LEVELS = ['normal', 'high', 'critical'] as const
export type PriorityLevel = (typeof PRIORITY_LEVELS)[number]

/** the level a record or a task row carries: `normal` is never written, absence means it */
export type RaisedLevel = Exclude<PriorityLevel, 'normal'>

/** the levels above normal, lowest first: the ones Settings may name models for (Settings → Models by priority) */
export const RAISED_LEVELS: readonly RaisedLevel[] = ['high', 'critical']

/** how many changes of a task's level its log keeps, newest last */
export const PRIORITY_LOG_MAX = 20

/** one change of a task's level (TaskRec.priorityLog): when, who made it, what it was and became, and the reason given */
export interface PriorityChange {
  at: number
  by: string
  from: PriorityLevel
  to: PriorityLevel
  why?: string
}

/** whether a value is one of the levels: a level a browser or another machine's server sent as JSON is checked with this before anything reads it */
export function isPriorityLevel(value: unknown): value is PriorityLevel {
  return (PRIORITY_LEVELS as readonly unknown[]).includes(value)
}

/** the refusal of a level that is none of the three, said in these words by the web app's priority-level action in the live
 *  source and in the demo world alike (the CLI's own refusals name the flag or the form they came from) */
export const NOT_A_PRIORITY = 'A priority is normal, high or critical.'

/** the level a record keeps: high or critical, and nothing for normal (it is never written) or for anything unknown */
export function raisedLevelOf(value: unknown): RaisedLevel | undefined {
  return value === 'high' || value === 'critical' ? value : undefined
}

/** the one reader of a stored or typed level: anything it does not know (an older record, a newer release's level, a
 *  hand-edited file, a wrong type) is `normal` */
export function priorityLevelOf(value: unknown): PriorityLevel {
  return raisedLevelOf(value) ?? 'normal'
}

/** whether a task is first in line to start: marked so (`task priority`, `task add --priority`, Start now), or critical */
export function firstInLine(t: { priority?: unknown; priorityLevel?: unknown }): boolean {
  return !!t.priority || priorityLevelOf(t.priorityLevel) === 'critical'
}

/** a level's place among the levels, lowest first: 0 normal, 1 high, 2 critical */
export const priorityRank = (level: PriorityLevel): number => PRIORITY_LEVELS.indexOf(level)

/** the highest priority a coordinator may give a task by itself (coordinator.maxPriority) when Settings say nothing */
export const MAX_PRIORITY_DEFAULT: PriorityLevel = 'critical'

/** the limit a Settings value names: a level, else the default (the key refuses anything else, so this only guards a hand-edited file) */
export function maxPriorityOf(value: unknown): PriorityLevel {
  return typeof value === 'string' && PRIORITY_LEVELS.includes(value.trim().toLowerCase() as PriorityLevel) ? (value.trim().toLowerCase() as PriorityLevel) : MAX_PRIORITY_DEFAULT
}
