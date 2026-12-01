// The instruction files and the host rules file of a task's agent, by the model it starts on: tasks.contextFilesByModel and
// tasks.hostRulesByModel. Each is one text of `pattern=value` entries separated by commas, with the patterns of
// models.maxAtOnce (shared/model-caps.ts): a provider (`pi.spark`, `claude`) covers every model of it, a model key
// (`pi.spark/inkling-2-mini-tf-v3`, `claude/claude-opus-5-5`) covers that model, and a model's entry wins over its provider's.
// A model no entry covers reads the plain setting (tasks.contextFiles, tasks.hostRules).
import { MAX_CAP_ENTRIES, MODEL_PATTERN } from '../../shared/model-caps.ts'
import { covers } from './engine/choose.ts'

/** which instruction files a task's agent reads (tasks.contextFiles): every one its CLI finds, only the worktree's own and the
 *  CLI's user-level ones (`worktree`), or only the worktree's own (`project`; context-files.ts) */
export const CONTEXT_FILES = ['all', 'worktree', 'project'] as const
export type ContextFiles = (typeof CONTEXT_FILES)[number]

/** one entry: a provider or a model key, and what a task agent started on a model it covers gets (a host rules path; '' for none) */
export interface ByModel<T> {
  pattern: string
  value: T
}

/** the words of a refusal for tasks.contextFilesByModel */
export const CONTEXT_BY_MODEL_HINT = `Write pattern=level entries separated by commas, the level one of ${CONTEXT_FILES.join(', ')}: pi.spark/inkling-2-mini-tf-v3=project, claude=worktree (a provider such as pi.spark or claude, or one model), or off.`

/** the words of a refusal for tasks.hostRulesByModel */
export const RULES_BY_MODEL_HINT =
  'Write pattern=value entries separated by commas, the value the absolute path of a text file (with no comma in it) or none: pi.spark/inkling-2-mini-tf-v3=/home/you/task-safety-rules.md, claude=none (a provider such as pi.spark or claude, or one model), or off.'

type Parsed<T> = { ok: true; entries: ByModel<T>[] } | { ok: false; error: string }

/** the words that mean "no file" for one entry's value */
const NO_FILE = /^(none|off)$/i

/**
 * The entries of a text, or why it can't be read. Empty, `off` and `none` are no entries. A pattern is lowercased (it is
 * matched against a model key, which is); an entry is split at its first `=`, so a path may hold more of them; a pattern
 * given twice is refused, and so is an entry past MAX_CAP_ENTRIES. `read` turns an entry's text into its value, or says why not.
 */
function parseEntries<T>(text: string, hint: string, read: (pattern: string, raw: string) => { value: T } | { error: string }): Parsed<T> {
  const raw = text.trim()
  if (!raw || /^(off|none)$/i.test(raw)) return { ok: true, entries: [] }
  const entries: ByModel<T>[] = []
  for (const part of raw.split(',')) {
    const bit = part.trim()
    if (!bit) return { ok: false, error: `An entry is empty. ${hint}` }
    const eq = bit.indexOf('=')
    if (eq < 0) return { ok: false, error: `"${bit}" is not pattern=value. ${hint}` }
    const pattern = bit.slice(0, eq).trim().toLowerCase()
    if (!MODEL_PATTERN.test(pattern)) return { ok: false, error: `${bit.slice(0, eq).trim() || bit} is no provider or model. ${hint}` }
    if (entries.some((e) => e.pattern === pattern)) return { ok: false, error: `${pattern} is set twice. ${hint}` }
    const got = read(pattern, bit.slice(eq + 1).trim())
    if ('error' in got) return { ok: false, error: `${got.error} ${hint}` }
    entries.push({ pattern, value: got.value })
  }
  if (entries.length > MAX_CAP_ENTRIES) return { ok: false, error: `At most ${MAX_CAP_ENTRIES} entries. ${hint}` }
  return { ok: true, entries }
}

/** the entries of tasks.contextFilesByModel: a level (all, worktree or project, any case) for each pattern */
export const parseContextFilesByModel = (text: string): Parsed<ContextFiles> =>
  parseEntries<ContextFiles>(text, CONTEXT_BY_MODEL_HINT, (pattern, raw) => {
    const level = raw.toLowerCase()
    return (CONTEXT_FILES as readonly string[]).includes(level) ? { value: level as ContextFiles } : { error: `${pattern} needs ${CONTEXT_FILES.join(', ')}, not "${raw || 'nothing'}".` }
  })

/** the entries of tasks.hostRulesByModel: an absolute path (as it is written, case kept) or none (the value '') for each pattern */
export const parseHostRulesByModel = (text: string): Parsed<string> =>
  parseEntries<string>(text, RULES_BY_MODEL_HINT, (pattern, raw) => {
    if (NO_FILE.test(raw)) return { value: '' }
    if (!raw.startsWith('/') || raw.length > 4096 || raw.includes('\0')) return { error: `${pattern} needs the absolute path of a text file, or none, not "${raw.slice(0, 80) || 'nothing'}".` }
    return { value: raw }
  })

/** the text of entries as it is kept: patterns lowercase, a level lowercase, none for no file, in the order given; empty for none */
export const formatByModel = (entries: ByModel<string>[]) => entries.map((e) => `${e.pattern}=${e.value || 'none'}`).join(', ')

/** what the entries say for a model key: its own model's entry, else its provider's, else nothing (undefined: the plain setting
 *  decides). An entry's value can be '' (no file), which is an answer of its own */
export function byModel<T>(entries: ByModel<T>[], key: string): T | undefined {
  const own = entries.find((e) => e.pattern.includes('/') && covers(e.pattern, key))
  return (own ?? entries.find((e) => !e.pattern.includes('/') && covers(e.pattern, key)))?.value
}
