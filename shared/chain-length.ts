// How long a role's chain of backups may be, said once. Settings' keys (server/live/settings.ts), the lists of keys a change
// applies to waiting tasks (shared/apply-waiting.ts) and a priority level's chain (shared/priority-keys.ts) are all built
// from it. It is a file of its own, with no imports, so that apply-waiting.ts and priority-keys.ts, which read each other,
// can both read it without a cycle.

/** the backups of a role's chain after its first, by number: Backup 2 to Backup 10, each with three keys of its own
 *  (`<role>.fallback<n>`, `<role>.fallback<n>Model`, `<role>.fallback<n>Effort`) */
export const EXTRA_BACKUPS = [2, 3, 4, 5, 6, 7, 8, 9, 10] as const

/** the most backups a role's chain holds, after its primary: Backup 1 and the extra ones */
export const MAX_BACKUPS = EXTRA_BACKUPS.length + 1
