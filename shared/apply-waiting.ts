// The Settings whose change can apply to the tasks already created and still waiting (Settings' question "Apply to the
// tasks already created?", apply-to-waiting, shepherdr set … --apply-waiting). A task agent's keys (task.agent, task.model,
// task.effort) change the CLI a waiting task starts on; a reviewer's (reviewer.*, the backup reviewers' keys too) change
// the reviewer its brief's Settings block names; a task's backups (task.fallback…, backup.*) are read from Settings when
// a task starts or falls back, so a waiting task with backups of its own (task add --set) is the one that takes them.
// A priority level's keys (Settings → Models by priority) reach the waiting tasks of that level alone, the same way: its task
// chain's agent keys the CLI a waiting task of that level starts on, its backups the backups it falls back on, its reviewer
// chain the reviewer its brief names (shared/priority-keys.ts).
// The advisor's applies at once: each question is advised with the advisor Settings name when it is asked, so no
// waiting task has anything to take.

import { levelKeyOf } from './priority-keys.ts'

/** the backups of a role's chain after its first, by number: Backup 2 to Backup 10, each with three keys of its own
 *  (`<role>.fallback<n>`, `<role>.fallback<n>Model`, `<role>.fallback<n>Effort`). The one place that says how long a chain may be:
 *  Settings' keys (server/live/settings.ts) and the lists below are built from it */
export const EXTRA_BACKUPS = [2, 3, 4, 5, 6, 7, 8, 9, 10] as const
/** the most backups a role's chain holds, after its primary */
export const MAX_BACKUPS = EXTRA_BACKUPS.length + 1

/** the task agent's keys: a waiting task starts on what they name */
export const TASK_AGENT_KEYS = ['task.agent', 'task.model', 'task.effort']

/** the reviewer's keys: the primary reviewer, and each backup reviewer of the chain with its model and effort */
export const REVIEWER_KEYS = [
  'reviewer.agent',
  'reviewer.model',
  'reviewer.effort',
  'reviewer.fallback',
  'reviewer.fallbackModel',
  'reviewer.fallbackEffort',
  ...EXTRA_BACKUPS.flatMap((n) => [`reviewer.fallback${n}`, `reviewer.fallback${n}Model`, `reviewer.fallback${n}Effort`]),
]

/** the task chain's backups: Backup 1's CLI, model and effort (task.fallback, backup.model, backup.effort), then Backups 2
 *  to 10 (task.fallback<n>, task.fallback<n>Model, task.fallback<n>Effort) */
export const BACKUP_KEYS = ['task.fallback', 'backup.model', 'backup.effort', ...EXTRA_BACKUPS.flatMap((n) => [`task.fallback${n}`, `task.fallback${n}Model`, `task.fallback${n}Effort`])]

/** whose waiting tasks a change reaches: the task agent's, the reviewer's, or the task chain's backups */
export type WaitingKind = 'agent' | 'reviewer' | 'backup'

/** which waiting tasks a change of this key reaches; undefined for any other key */
export function waitingKind(key: string): WaitingKind | undefined {
  if (TASK_AGENT_KEYS.includes(key)) return 'agent'
  if (REVIEWER_KEYS.includes(key)) return 'reviewer'
  if (BACKUP_KEYS.includes(key)) return 'backup'
  // a level's own: the same three kinds, for its tasks alone (a level's keys stay out of the lists above, which are Normal's)
  const level = levelKeyOf(key)
  if (level) return level.role === 'reviewer' ? 'reviewer' : level.n === 0 ? 'agent' : 'backup'
  return undefined
}

/** the answer for an advisor's key: it applies at once already, so nothing waits to change */
export const ADVISOR_AT_ONCE = 'advisor.* applies at once: every question is advised with the advisor Settings name when it is asked, running tasks included, so there is no waiting task to change.'

/** what a backup change's dry run or answer counts, as the question reads it */
export interface BackupAnswer {
  /** waiting tasks with backups of their own, which take what Settings name */
  changed: number
  /** waiting tasks already on Settings' backups */
  same: number
  /** waiting tasks that read Settings' backups at their turn anyway */
  follow: number
  /** the spaces whose waiting tasks changed */
  spaces: { name: string }[]
  /** spaces whose own setting keeps its backups (Everywhere or this machine's scope) */
  kept: string[]
}

const waitingTasks = (n: number) => `${n} waiting ${n === 1 ? 'task' : 'tasks'}`

/** a backup change's question, in words: the waiting tasks with backups of their own take what Settings name; the rest
 *  read Settings' backups at their turn, and at a fall back, anyway */
export function backupQuestion(w: BackupAnswer): string[] {
  const n = w.changed
  const [only] = w.spaces
  const where = only && w.spaces.length === 1 ? `of ${only.name}` : `in ${w.spaces.length} spaces`
  const change = n
    ? `${waitingTasks(n)} ${where} (queued, To do, scheduled) ${n === 1 ? 'has' : 'have'} backups of ${n === 1 ? 'its' : 'their'} own from task add: ${n === 1 ? 'it takes' : 'they take'} what Settings name when ${n === 1 ? 'its' : 'their'} turn comes or it falls back.`
    : ''
  const follow = w.follow ? `${waitingTasks(w.follow)} read Settings' backups at their turn anyway.` : ''
  return [
    change,
    follow,
    w.same ? `${w.same} ${w.same === 1 ? 'is' : 'are'} already on Settings' backups.` : '',
    w.kept.length ? `${w.kept.join(', ')} ${w.kept.length === 1 ? 'keeps' : 'keep'} its own setting.` : '',
  ].filter(Boolean)
}

/** what a backup change's answer did, in words (the question's Done line) */
export function backupDone(r: { changed?: number; same?: number; follow?: number }): string {
  const parts = [
    r.changed ? `Backups applied to ${waitingTasks(r.changed)}.` : 'No waiting task had backups of its own.',
    r.same ? `${r.same} ${r.same === 1 ? 'was' : 'were'} already on them.` : '',
    r.follow ? `${r.follow} read Settings' backups at ${r.follow === 1 ? 'its' : 'their'} turn anyway.` : '',
  ]
  return parts.filter(Boolean).join(' ')
}
