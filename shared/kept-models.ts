// Models kept for a priority (models.minPriority): a text of entries in models.maxAtOnce's syntax, each naming a provider or
// a model and the lowest priority that may run on it: `claude/claude-haiku-5-5=high, pi.anthropic=critical`. A task below
// that level never starts or resumes on the model (nor takes it on as a backup, a way back or a priority move): for that
// task alone the model counts as blocked, so its chain goes on to the next model. A model entry wins over its provider's.
// The engine reads it at the task's space (choose.ts); the Priority tab of Settings → Models writes it.

import { MAX_CAP_ENTRIES, MODEL_PATTERN, providerOfKey } from './model-caps.ts'
import { type RaisedLevel, RAISED_LEVELS, priorityRank } from './priority.ts'

/** the Settings key of the models kept for a priority */
export const MIN_PRIORITY_KEY = 'models.minPriority'

/** one entry: a provider or a model key, and the lowest level that may run on it */
export interface KeptEntry {
  pattern: string
  level: RaisedLevel
}

/** the words for a bad value, one line for the refusal and the hint */
export const KEPT_HINT = 'Write provider=level or model=level, separated by commas: claude/claude-haiku-5-5=high, pi.anthropic=critical (a level is high or critical), or off.'

/** the entries a setting's text holds, or why it can't be read. Empty and off are no entries. A pattern is lowercased; a level
 *  is high or critical; a pattern given twice is refused, and so is an entry past MAX_CAP_ENTRIES */
export function parseMinPriority(text: string): { ok: true; entries: KeptEntry[] } | { ok: false; error: string } {
  const raw = text.trim()
  if (!raw || raw.toLowerCase() === 'off') return { ok: true, entries: [] }
  const entries: KeptEntry[] = []
  for (const part of raw.split(',')) {
    const bit = part.trim()
    if (!bit) return { ok: false, error: `An entry is empty. ${KEPT_HINT}` }
    const eq = bit.lastIndexOf('=')
    const pattern = eq < 0 ? '' : bit.slice(0, eq).trim().toLowerCase()
    const level =
      eq < 0
        ? ''
        : bit
            .slice(eq + 1)
            .trim()
            .toLowerCase()
    if (!MODEL_PATTERN.test(pattern)) return { ok: false, error: `${bit.slice(0, eq < 0 ? undefined : eq).trim() || bit} is no provider or model. ${KEPT_HINT}` }
    if (!(RAISED_LEVELS as readonly string[]).includes(level)) return { ok: false, error: `${pattern} needs a level, high or critical, not "${level || 'nothing'}". ${KEPT_HINT}` }
    if (entries.some((e) => e.pattern === pattern)) return { ok: false, error: `${pattern} is set twice. ${KEPT_HINT}` }
    entries.push({ pattern, level: level as RaisedLevel })
  }
  if (entries.length > MAX_CAP_ENTRIES) return { ok: false, error: `At most ${MAX_CAP_ENTRIES} entries. ${KEPT_HINT}` }
  return { ok: true, entries }
}

/** the setting's text for some entries, in the order given ("" for none: off) */
export const formatMinPriority = (entries: KeptEntry[]): string => entries.map((e) => `${e.pattern}=${e.level}`).join(', ')

/** the entry that keeps a model key: its own model entry when there is one, else its provider's; none when neither does */
export function keptFor(entries: KeptEntry[], key: string): KeptEntry | undefined {
  const k = key.toLowerCase()
  return entries.find((e) => e.pattern === k) ?? entries.find((e) => e.pattern === providerOfKey(k) && !e.pattern.includes('/'))
}

/** whether a task at a level may run on a kept entry's model: at or above the entry's level */
export const mayRun = (level: RaisedLevel | 'normal', entry: KeptEntry): boolean => priorityRank(level) >= priorityRank(entry.level)

/** the words of a level that a kept model names: `high priority and above`, `critical priority` */
export const keptLevelWords = (level: RaisedLevel): string => (level === 'high' ? 'high priority and above' : 'critical priority')
