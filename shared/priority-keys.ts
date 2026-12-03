// The Settings keys that name the models of a priority level (Settings → Models by priority): for each level above
// normal and each of the two roles a level has models for, the same chain every role has: a primary (`task.high.agent`,
// `.model`, `.effort`) and as many backups as every role's chain holds (shared/chain-length.ts: `task.high.fallback`,
// `.fallbackModel`, `.fallbackEffort`, then `fallback2` to `fallback10` with their `Model` and `Effort`). The server
// (settings.ts) and the shared question that applies a change to waiting tasks (apply-waiting.ts) read their names from
// here, so they cannot disagree on which key is which.
import { MAX_BACKUPS } from './chain-length.ts'
import { RAISED_LEVELS, type RaisedLevel } from './priority.ts'

/** the roles a level sets models for: a task's agent and its reviewer (not the coordinator, not the advisor) */
export const LEVEL_ROLES = ['task', 'reviewer'] as const
export type LevelRole = (typeof LEVEL_ROLES)[number]

/** the value of a level's agent key that means "this level sets no chain: its tasks run on Normal's, backups included" */
export const SAME_AS_NORMAL = 'Same as Normal'

/** the three keys of one place in a level's chain: 0 is the primary, 1 to MAX_BACKUPS the backups in turn */
export function levelPair(role: LevelRole, level: RaisedLevel, n: number): { cli: string; model: string; effort: string } {
  const p = `${role}.${level}`
  if (n === 0) return { cli: `${p}.agent`, model: `${p}.model`, effort: `${p}.effort` }
  const f = n === 1 ? `${p}.fallback` : `${p}.fallback${n}`
  return { cli: f, model: `${f}Model`, effort: `${f}Effort` }
}

/** a level's whole chain for a role, primary first, as its pairs of keys */
export const levelPairs = (role: LevelRole, level: RaisedLevel) => Array.from({ length: MAX_BACKUPS + 1 }, (_, n) => levelPair(role, level, n))

/** every key of a level's chain for a role, primary first: each place's CLI, model and effort */
export const levelChainKeys = (role: LevelRole, level: RaisedLevel): string[] => levelPairs(role, level).flatMap((p) => [p.cli, p.model, p.effort])

/** what a level key is: its role and level, its place in the chain (0 the primary) and which of the three it is */
export interface LevelKey {
  role: LevelRole
  level: RaisedLevel
  n: number
  what: 'cli' | 'model' | 'effort'
}

const BY_KEY = new Map<string, LevelKey>(
  LEVEL_ROLES.flatMap((role) =>
    RAISED_LEVELS.flatMap((level) => levelPairs(role, level).flatMap((pair, n) => (['cli', 'model', 'effort'] as const).map((what): [string, LevelKey] => [pair[what], { role, level, n, what }]))),
  ),
)

/** what a key is when it is one of a level's, else nothing */
export const levelKeyOf = (key: string): LevelKey | undefined => BY_KEY.get(key)

/** every level key, in the order of the Settings page: each role's levels, each level's chain */
export const LEVEL_KEYS: string[] = LEVEL_ROLES.flatMap((role) => RAISED_LEVELS.flatMap((level) => levelChainKeys(role, level)))

/** the Settings key of the highest priority a coordinator may give a task by itself: the human's, like the models of a priority */
export const MAX_PRIORITY_KEY = 'coordinator.maxPriority'

/** whether a Settings key is the human's alone: a coordinator's chat and a task's agent never set or unset it, as they never
 *  choose the models of a priority or their own limit on it */
export const humanOnlyKey = (key: string): boolean => key === MAX_PRIORITY_KEY || levelKeyOf(key) !== undefined
