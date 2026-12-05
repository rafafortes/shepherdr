// What each CLI's models and effort levels really are, so the + menu, Settings and task add offer only what it takes.
// Each CLI is asked itself where it can tell: Claude Code's own model catalog in its install (which models it knows
// and which take xhigh and max) and its --help, `codex debug models`, `pi --list-models` and pi's --help. What they
// said is kept in cli-models.json. Each CLI's list is asked again as soon as the files it is made from change (claude:
// its install; pi, Codex, OpenCode and Antigravity: their own config and logins, and their install; see the xxxFrom
// functions below), and every 6 hours anyway; until then, or where a CLI can't tell, the table below holds. A level a
// model lacks becomes the nearest it has (nearest), never an error at start.
// pi lists every model of every provider it has a login for: where its settings name the models it cycles through
// (enabledModels), the menus offer only those, and the rest stay usable by id (others). Every CLI's list can be narrowed
// the same way by this machine's `<cli>.models` (claude.models, codex.models, pi.models, opencode.models, agy.models;
// setScope, set by settings.ts), on top of pi's own enabledModels; `none` there is a CLI that offers no model at all (its
// own default included), see Scope below. Antigravity (agy) lists its models
// with the effort in each id (gemini-3.8-flash-low): they are grouped into their base model, whose efforts those are.
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { home, readJson, writeJson } from '../store.ts'
import type { ModelMeta } from '../../shared/model-catalog.ts'
import { baseKind } from './cli-accounts.ts'
import { swallow } from './debug.ts'
import { codexHome, piHome } from './readers/find.ts'
import { agyHome } from './agy.ts'
import { defaultModel, listModels, opencodeConfigDir, opencodeDataDir, type OpencodeModel } from './opencode.ts'
import { publishedOpenRouter } from './openrouter.ts'

export interface Model {
  /** what the CLI takes: claude-opus-5-5, gpt-6-sol, exe-dev-openai/gpt-4.1@llm */
  id: string
  /** what the screen says: Opus 5.5 */
  label: string
  /** the effort levels it takes, lowest first; none: it has no effort to set */
  efforts: string[]
  /** its own default level */
  effort?: string
  /** what the CLI's own list says of its price and size, where it says it (OpenCode's and pi's lists only) */
  meta?: ModelMeta
}

export interface CliModels {
  /** what the menus offer, in the CLI's own order */
  models: Model[]
  /** older ones it still takes by id (--model claude-opus-4-8), offered only once one is in use */
  others?: Model[]
  /** every level the CLI takes, for its own default model */
  efforts: string[]
  /** the model it starts on by itself, by id: what the + menu shows until one is picked */
  default?: string
  /** what it was read from (a version, a binary), and when */
  from?: string
  at?: number
}

/** every level any CLI takes, lowest first; off and none are the same, lowest is the old name for the lowest level */
const RANK: Record<string, number> = { off: 0, none: 0, lowest: 1, minimal: 1, low: 2, medium: 3, high: 4, xhigh: 5, max: 6, ultra: 7 }
export const LEVELS = Object.keys(RANK)
/** a level's rank, nothing for a level that has none (OpenCode's variants such as thinking or default) */
const rankOf = (level: string) => (Object.hasOwn(RANK, level) ? RANK[level] : undefined)

const CLAUDE_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
const PI_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const claude = (id: string, label: string, effort: string): Model => ({ id, label, efforts: CLAUDE_LEVELS, effort })
const codex = (id: string, label: string, effort: string, ultra = true): Model => ({ id, label, efforts: [...CLAUDE_LEVELS, ...(ultra ? ['ultra'] : [])], effort })

/** what each CLI takes when it can't be asked (kept up to date by hand; the CLI's own answer wins). `shepherdr models
 *  --check` warns when these ids drift from the last real CLI read persisted in cli-models.json. */
export const TABLE: Record<string, CliModels> = {
  claude: {
    models: [
      claude('claude-fable-5-1', 'Fable 5.1', 'high'),
      claude('claude-opus-5-5', 'Opus 5.5', 'medium'),
      claude('claude-sonnet-5-5', 'Sonnet 5.5', 'medium'),
      claude('claude-haiku-5-5', 'Haiku 5.5', 'medium'),
    ],
    efforts: CLAUDE_LEVELS,
    default: 'claude-opus-5-5',
  },
  codex: {
    models: [
      codex('gpt-6.1-sol', 'GPT-6.1-Sol', 'low'),
      codex('gpt-6-astra', 'GPT-6-Astra', 'medium'),
      codex('gpt-6-sol', 'GPT-6-Sol', 'medium'),
      codex('gpt-6-luna', 'GPT-6-Luna', 'medium', false),
      codex('gpt-5.6-sol', 'GPT-5.6-Sol', 'low'),
      codex('gpt-5.6-terra', 'GPT-5.6-Terra', 'medium'),
      codex('gpt-5.6-luna', 'GPT-5.6-Luna', 'medium', false),
    ],
    efforts: [...CLAUDE_LEVELS, 'ultra'],
  },
  // pi reaches many providers' models: only pi itself can list them
  pi: { models: [], efforts: PI_LEVELS },
  // OpenCode's models come from its providers and their variants: only OpenCode itself can list them
  opencode: { models: [], efforts: [] },
  // agy's models too: `agy models` lists them (with their efforts in their ids)
  agy: { models: [], efforts: [] },
}

/**
 * Diff the hand-kept fallback table against what the CLIs last really reported (the cli-models.json store). One line
 * per CLI that drifted: table ids the CLI no longer lists (a stale fallback still being suggested), and ids the CLI
 * now lists that the table has never heard of. A warning, never a failure: a CLI with no stored read (offline that day,
 * fresh install) produces no diff and no line, and pi/opencode/agy have no table rows at all - their lists come only
 * from the CLI's own answer, so there is nothing to compare. `reads` is the persisted record; checkModelTable reads it.
 */
export function tableDiff(reads: Record<string, CliModels>): string[] {
  const lines: string[] = []
  for (const [kind, table] of Object.entries(TABLE)) {
    if (!table.models.length) continue // pi, opencode, agy: only the CLI lists them
    const read = reads[kind]
    if (!read?.models.length) continue // no stored read: no diff, no warning
    // a model in `others` is retired from the menus but the CLI still takes it by id: it is not gone
    const known = new Set([...read.models, ...(read.others ?? [])].map((m) => m.id))
    const ids = table.models.map((m) => m.id)
    const gone = ids.filter((id) => !known.has(id))
    const unlisted = read.models.map((m) => m.id).filter((id) => !ids.includes(id))
    if (!gone.length && !unlisted.length) continue
    const parts: string[] = []
    if (gone.length) parts.push(`the table still suggests ${gone.join(', ')}, but ${kind} no longer lists them`)
    if (unlisted.length) parts.push(`${kind} now lists ${unlisted.join(', ')}, which the table doesn't`)
    lines.push(`${kind}: ${parts.join('; ')}`)
  }
  return lines
}

/** the same check, reading cli-models.json from a Shepherdr home (the store the server persists real CLI reads into).
 *  `compared` names the CLIs that had a read, so the verb can tell a clean pass from nothing having been compared. */
export function checkModelTable(dir = home()): { warnings: string[]; compared: string[] } {
  const reads = readJson<Record<string, CliModels>>('cli-models.json', {}, dir)
  const compared = Object.keys(TABLE).filter((kind) => TABLE[kind].models.length && reads[kind]?.models.length)
  return { warnings: tableDiff(reads), compared }
}

/** the effort levels agy puts at the end of a model id (gemini-3.8-flash-low), lowest first */
export const AGY_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
const AGY_SUFFIX = new RegExp(`-(${AGY_EFFORTS.join('|')})$`)
/** an agy model id without its effort: gemini-3.8-flash-low is gemini-3.8-flash (an id with no effort is its own base) */
export const agyBaseId = (id: string) => id.replace(AGY_SUFFIX, '')
/** the ids agy takes for one model: each effort its own (base-effort), or the model's id when it has no effort */
export const agyFullIds = (m: Model) => (m.efforts.length ? m.efforts.map((e) => `${m.id}-${e}`) : [m.id])

/** Claude Code's families as its /model menu offers them, newest of each; its aliases (opus, haiku) name these too */
const FAMILIES = ['fable', 'opus', 'sonnet', 'haiku']
const STALE = 6 * 3_600_000
const TEST = process.env.NODE_ENV === 'test'

let cache: Record<string, CliModels> = TEST ? {} : readJson('cli-models.json', {})
const asking = new Set<string>()
const looked = new Map<string, number>()

/** what this CLI takes, as it was read (or the table's), before any scope; nothing for a CLI Shepherdr passes no model to */
export function rawOf(kind: string): CliModels | undefined {
  const base = baseKind(kind)
  if (!TABLE[base]) return undefined
  if (!TEST) ask(base)
  const c = cache[base]
  return c?.models.length || (c && !TABLE[base].models.length) ? c : TABLE[base]
}

/** the harnesses whose own list has a model of this provider (pi, opencode): where a provider's models are offered at all */
export function offers(provider: string): string[] {
  const p = `${provider.toLowerCase()}/`
  return ['pi', 'opencode'].filter((kind) => (rawOf(kind)?.models ?? []).some((m) => m.id.toLowerCase().startsWith(p)))
}

/** the chat CLIs whose models Shepherdr's own list can narrow (`<cli>.models`); Claude Code's extra accounts follow claude */
export const SCOPED_CLIS = ['claude', 'codex', 'pi', 'opencode', 'agy'] as const
/** the setting that narrows a CLI's models: claude.models, codex.models, pi.models, opencode.models, agy.models */
export const scopeKeyOf = (kind: string) => `${baseKind(kind)}.models`
/** every such setting's key */
export const SCOPE_KEYS: string[] = SCOPED_CLIS.map(scopeKeyOf)

/** what this CLI takes; nothing for a CLI Shepherdr passes no model or effort to */
export function modelsOf(kind: string): CliModels | undefined {
  const base = baseKind(kind)
  const got = rawOf(base)
  if (!got) return undefined
  const outer = base === 'pi' ? piEnabled() : undefined
  const mine = scopes[base]
  if (!outer && !mine && base !== 'pi') return got
  return scopeOf(base, got, outer, mine).out
}

/** one CLI's list as its patterns last scoped it, and what it was scoped from */
interface Scoped {
  from: CliModels
  /** pi's own enabledModels, the outer scope */
  outer?: string[]
  /** Shepherdr's own `<cli>.models` */
  mine?: Scope
  /** what the menus offer, with the models left out kept in `others` */
  out: CliModels
  /** every model the list covers (the CLI's own, in its order; for pi, its enabled ones): what the available list picks among */
  universe: Model[]
  /** the ids (lowercase) Shepherdr's list leaves out: never the CLI's own older models, nor pi's outside its enabledModels */
  excluded: Set<string>
  /** the list has patterns and none keeps a model, so every model stays on offer */
  unmatched: boolean
}
const scoped: Record<string, Scoped> = {}

/** scoping runs a glob per pattern over every model, and one snapshot asks for these models thousands of times (each
 *  place's restart hint): kept while neither the list nor its patterns change */
function scopeOf(base: string, got: CliModels, outer: string[] | undefined, mine: Scope): Scoped {
  const s = scoped[base]
  if (s?.from === got && s.outer === outer && s.mine === mine) return s
  const built = buildScope(base, got, outer, mine)
  scoped[base] = built
  return built
}

function buildScope(base: string, got: CliModels, outer: string[] | undefined, mine: Scope): Scoped {
  const first = base === 'pi' ? scopePi(withProvider(got), outer) : got
  const split = isNone(mine) ? noneSplit(first) : splitScope(first, mine)
  return { from: got, outer, mine, out: split.out, universe: first.models, excluded: new Set(split.excluded.map((m) => m.id.toLowerCase())), unmatched: split.unmatched }
}

/**
 * A CLI's list of available models as `<cli>.models` parses it (scopePatterns): glob patterns that keep some of its models,
 * `NONE` (the word none: the CLI offers no model on this machine, so nothing new starts on it, whatever it is asked to run,
 * its own default included), or undefined (all, or empty: every model). `none` is an object of its own, never an empty list,
 * so no place that tests a list's length can read it as every model: a place that takes a Scope must say what it does with
 * each of the three, and the types make it.
 */
export type Scope = string[] | NoScope | undefined
export interface NoScope {
  readonly none: true
}
export const NONE: NoScope = Object.freeze({ none: true })
/** whether a list is `none`: the CLI offers no model */
export const isNone = (s: Scope): s is NoScope => !!s && !Array.isArray(s)

/** each CLI's own list of the models Shepherdr offers (`<cli>.models`, parsed by scopePatterns); undefined: every model */
const scopes: Record<string, Scope> = {}

/** settings.ts hands in this machine's `<cli>.models` for a CLI, parsed (scopePatterns); undefined: every model */
export function setScope(kind: string, patterns: Scope) {
  scopes[baseKind(kind)] = patterns
}

/** the OpenCode models the menus offer (opencode.models): none offers every model OpenCode lists */
export const setOpencodeScope = (patterns: Scope) => setScope('opencode', patterns)

/** this machine's `<cli>.models` as text, handed in by settings.ts: a value nothing keeps (a pattern error) is logged once
 *  and every model listed, so it never stops the server */
export function scopeText(kind: string, text: string) {
  try {
    setScope(kind, scopePatterns(text))
  } catch (e) {
    console.error(`shepherdr: ${scopeKeyOf(kind)} ignored: ${(e as Error).message}`)
    setScope(kind, undefined)
  }
}
export const scopeOpencodeText = (text: string) => scopeText('opencode', text)

/** what Shepherdr's own list does to a CLI's models now: the models it covers (the CLI's own list, pi's enabled ones), the
 *  ones it leaves out, and whether its patterns keep none (so every model stays offered). Nothing for a CLI with no list.
 *  `none`: the list is the word none, every model is left out (and nothing is `unmatched`) */
export interface ScopeView {
  patterns?: string[]
  none?: true
  universe: Model[]
  excluded: Model[]
  unmatched: boolean
}
export const scopeView = (kind: string): ScopeView | undefined => scopeViewOf(kind, scopes[baseKind(kind)])

/** the same for patterns of the caller's own: a seeded world's settings (the demo's) never set the live lists */
export function scopeViewOf(kind: string, patterns: Scope): ScopeView | undefined {
  const base = baseKind(kind)
  const got = rawOf(base)
  if (!got) return undefined
  const outer = base === 'pi' ? piEnabled() : undefined
  // nothing scopes it (no list of Shepherdr's, no pi settings): the CLI's own models are the whole list
  if (!outer && !patterns && base !== 'pi') return { universe: got.models, excluded: [], unmatched: false }
  const s = patterns === scopes[base] ? scopeOf(base, got, outer, patterns) : buildScope(base, got, outer, patterns)
  const list = isNone(patterns) ? { none: true as const } : patterns ? { patterns } : {}
  return { ...list, universe: s.universe, excluded: s.universe.filter((x) => s.excluded.has(x.id.toLowerCase())), unmatched: s.unmatched }
}

/** whether Shepherdr's own list for a CLI leaves a model out (not the CLI's own older ones, not pi's models outside its
 *  enabledModels): the model by id, name or alias, as findModel takes it. A CLI whose list is `none` leaves every model out,
 *  whatever the value (its own default too) */
export function excludedModel(kind: string, value?: string): boolean {
  const base = baseKind(kind)
  if (!scopes[base]) return false
  if (isNone(scopes[base])) return true
  const m = findModel(base, value)
  return !!m && !!scoped[base]?.excluded.has(m.id.toLowerCase())
}

/** the CLI a model key names (claude in claude/claude-opus-5-5 and in claude-work/…, pi in pi.spark/…) as `<cli>.models` takes
 *  it, and the model's id as that list has it (pi's with its provider: spark/qwen…); nothing for a key with no model part */
function cliOfKey(key: string): { base: string; id: string } | undefined {
  const k = key.toLowerCase()
  const slash = k.indexOf('/')
  if (slash < 0) return undefined
  const provider = k.slice(0, slash)
  const dot = provider.indexOf('.')
  return { base: baseKind(dot < 0 ? provider : provider.slice(0, dot)), id: dot < 0 ? k.slice(slash + 1) : `${provider.slice(dot + 1)}/${k.slice(slash + 1)}` }
}

/** the same for a model key as the ledger and the caps name it (claude/claude-opus-5-5, pi.spark/qwen…, agy/gemini-3.8-flash):
 *  the engine's choice asks this of each model it may start an agent on. Every key of a CLI whose list is `none` is left out,
 *  the key of its own default (`codex/unknown`) too */
export function excludedKey(key: string): boolean {
  const c = cliOfKey(key)
  if (!c || !scopes[c.base]) return false
  if (isNone(scopes[c.base])) return true
  // the list as the patterns scope it now (modelsOf keeps it until the patterns or the CLI's list change)
  modelsOf(c.base)
  return !!scoped[c.base]?.excluded.has(c.id)
}

/** whether a CLI offers no model on this machine: its list is `none` */
export const noModels = (kind: string): boolean => isNone(scopes[baseKind(kind)])

/** whether a model key belongs to a CLI that offers no model (excludedKey is true for it, and the words say why) */
export function noModelsKey(key: string): boolean {
  const c = cliOfKey(key)
  return !!c && isNone(scopes[c.base])
}

/** whether a CLI that has a list of available models set (`<cli>.models`) does not offer a model key: the list leaves it out, or
 *  it is outside what the list picks among (pi's models outside its enabledModels, a CLI's older models, a stale name a cap still
 *  holds). A CLI whose list is all, or whose models are not read yet, offers whatever it has: nothing is off. This is the screens'
 *  rule for what to list (shared/off-list.ts); a start is blocked only for the models the list leaves out (excludedKey). A key whose
 *  model the logs never named (`unknown`) is the CLI's own default: never off, unless the list is `none` (then every key is) */
export function notOffered(key: string): boolean {
  const c = cliOfKey(key)
  if (!c || !scopes[c.base]) return false
  if (isNone(scopes[c.base])) return true
  if (c.id === 'unknown') return false
  const offered = modelsOf(c.base)?.models ?? []
  return offered.length > 0 && !offeredIds(offered).has(c.id)
}

/** a list's ids, lowercase, kept while the list itself is (one pass of the summary asks this of every model it draws) */
const lowered = new WeakMap<Model[], Set<string>>()
function offeredIds(models: Model[]): Set<string> {
  const kept = lowered.get(models)
  if (kept) return kept
  const ids = new Set(models.map((m) => m.id.toLowerCase()))
  lowered.set(models, ids)
  return ids
}

/** the patterns of a list written as text (`<cli>.models`): commas or spaces between them, any case; `all` or empty is
 *  every model (undefined), `none` no model at all (NONE). Throws on a pattern that is no model id or glob, and on all or none
 *  written beside anything else. */
export function scopePatterns(text: string): Scope {
  const list = text
    .split(/[\s,]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase())
  if (!list.length || (list.length === 1 && list[0] === 'all')) return undefined
  if (list.length === 1 && list[0] === 'none') return NONE
  const alone = ['all', 'none'].filter((w) => list.includes(w))
  if (alone.length) throw new Error(`Write ${alone.length > 1 ? 'all or none' : alone[0]} on its own, or the patterns without ${alone.length > 1 ? 'them' : 'it'}.`)
  for (const p of list) if (!/^[a-z0-9._\-/*?]+$/.test(p)) throw new Error(`${p} is not a model pattern: use letters, digits, . - _ / and the wildcards * ?`)
  return list
}

/** a list's text as patterns (a Scope), or every model for a text no list can be: for a value read from outside
 *  Settings, which refuses such a text when it is set and drops one a file holds */
export function patternsOrAll(text: string): Scope {
  try {
    return scopePatterns(text)
  } catch {
    return undefined
  }
}

/** pi's models named with their provider, as parsePi names them now: a list read before it did named most without */
const bare = (m: Model) => m.label === m.id.slice(m.id.indexOf('/') + 1)
const named = (m: Model) => (bare(m) ? { ...m, label: m.id } : m)
const withProvider = (c: CliModels): CliModels => ([...c.models, ...(c.others ?? [])].some(bare) ? { ...c, models: c.models.map(named), others: c.others?.map(named) } : c)

/** pi's enabledModels (its global settings), read again only when the file changes; nothing when it names none */
let enabled: { at: string; patterns?: string[] } = { at: '' }
export function piEnabled(): string[] | undefined {
  const file = join(piHome(), 'settings.json')
  let at = ''
  try {
    at = `${file}@${statSync(file).mtimeMs}`
  } catch (e) {
    // a machine with no pi settings has nothing to read: only a file that went away is worth saying, once
    if (enabled.at) swallow('pi settings stat', e, 'pi', file)
  }
  if (at !== enabled.at) {
    let patterns: string[] | undefined
    try {
      const list = at ? JSON.parse(readFileSync(file, 'utf8'))?.enabledModels : undefined
      if (Array.isArray(list)) patterns = list.filter((p): p is string => typeof p === 'string' && !!p.trim())
    } catch (e) {
      swallow('pi settings parse', e, 'pi', file)
    }
    enabled = { at, patterns: patterns?.length ? patterns : undefined }
  }
  return enabled.patterns
}

/** pi's models as its enabledModels scope them: a pattern is a glob on provider/model or on the model alone, any case,
 *  with an optional :level after it (pi's own --models format, the level is dropped here). */
export function scopePi(c: CliModels, patterns?: string[]): CliModels {
  return scopeModels(
    c,
    patterns?.map((p) => {
      const colon = p.lastIndexOf(':')
      return colon > 0 &&
        p
          .slice(colon + 1)
          .trim()
          .toLowerCase() in RANK
        ? p.slice(0, colon)
        : p
    }),
  )
}

/** the models a list of patterns keeps, in that order: a glob on provider/model or on the model alone, any case. The
 *  others stay findable by id (others); none matching leaves the list as it was. */
export const scopeModels = (c: CliModels, patterns?: string[]): CliModels => splitScope(c, patterns).out

/** the same scope with what it left out: `excluded` are the models of `c.models` the patterns do not keep (none when they
 *  keep none: the list stays whole, and `unmatched` says so, for the warning that the patterns match nothing) */
export function splitScope(c: CliModels, patterns?: string[]): { out: CliModels; excluded: Model[]; unmatched: boolean } {
  if (!patterns?.length || !c.models.length) return { out: c, excluded: [], unmatched: false }
  const picked: Model[] = []
  for (const p of patterns) {
    const glob = new Bun.Glob(p.trim().toLowerCase())
    for (const m of c.models) {
      const id = m.id.toLowerCase()
      if (!picked.includes(m) && (glob.match(id) || glob.match(id.slice(id.indexOf('/') + 1)))) picked.push(m)
    }
  }
  if (!picked.length) return { out: c, excluded: [], unmatched: true }
  const excluded = c.models.filter((m) => !picked.includes(m))
  return { out: { ...c, models: picked, others: [...excluded, ...(c.others ?? [])] }, excluded, unmatched: false }
}

/** the scope of a list that is `none`: every model of `c` is left out, and kept in `others` (still found by id) */
const noneSplit = (c: CliModels): { out: CliModels; excluded: Model[]; unmatched: boolean } => ({
  out: { ...c, models: [], others: [...c.models, ...(c.others ?? [])] },
  excluded: c.models,
  unmatched: false,
})

/** a model by its id, its name on screen or an alias (opus, sonnet:high's sonnet), any case; nothing when this CLI
 *  doesn't have it, or can't tell (pi before it was asked) */
export function findModel(kind: string, value?: string): Model | undefined {
  const base = baseKind(kind)
  const v = value?.trim().toLowerCase()
  const c = modelsOf(base)
  if (!v || v === 'default' || !c) return undefined
  const all = [...c.models, ...(c.others ?? [])]
  return (
    all.find((m) => m.id.toLowerCase() === v || m.label.toLowerCase() === v) ??
    (base === 'claude' ? c.models.find((m) => m.id.startsWith(`claude-${v}-`) || m.id === `claude-${v}`) : undefined) ??
    // pi: a model without its provider
    (base === 'pi' ? all.find((m) => m.id.toLowerCase().endsWith(`/${v}`)) : undefined) ??
    // agy: a full id (gemini-3.8-flash-low) is its base model, with that effort
    (base === 'agy' ? all.find((m) => agyFullIds(m).includes(v)) : undefined)
  )
}

/** OpenCode's enabled models, and the levels of all of them together: its variants, the ranked ones lowest first, then
 *  the others in the order OpenCode lists them. `def`: the model it starts on by itself, when it says */
export function opencodeList(models: OpencodeModel[], def?: string): CliModels {
  const all = [...new Set(models.flatMap((m) => m.efforts))]
  const ranked = all.filter((l) => rankOf(l) !== undefined).sort((a, b) => rankOf(a)! - rankOf(b)!)
  return { models, efforts: [...ranked, ...all.filter((l) => rankOf(l) === undefined)], ...(def ? { default: def } : {}) }
}

/** whether this CLI can say which models it has: else any model id goes. A CLI whose list is `none` still knows them (they
 *  are all left out, kept in `others`): it must not read as one that takes any id */
export function knowsModels(kind: string): boolean {
  const c = modelsOf(kind)
  return !!c && (c.models.length > 0 || (noModels(kind) && (c.others?.length ?? 0) > 0))
}

/** agy's full model ids, as its list has them (each effort its own): what --model takes. The models Shepherdr's own list
 *  (agy.models) leaves out are still taken by id, so their ids stay here: a slot that names one starts on its full id */
export const agyIds = (): string[] => [...(modelsOf('agy')?.models ?? []), ...(modelsOf('agy')?.others ?? [])].flatMap(agyFullIds)

/** the model as the CLI takes it: its id, or what was written when the CLI can't tell */
export function modelArg(kind: string, value?: string): string | undefined {
  if (!value || value === 'default') return undefined
  const base = baseKind(kind)
  // agy takes its effort in the id: a full id stands as it is
  if (base === 'agy' && agyIds().includes(value)) return value
  return findModel(base, value)?.id ?? value
}

/** the levels this model takes (the CLI's own, for its default model or one it can't tell about) */
export function effortsOf(kind: string, model?: string): string[] {
  const base = baseKind(kind)
  const c = modelsOf(base)
  if (!c) return []
  return findModel(base, model ?? c.default)?.efforts ?? c.efforts
}

/** the level nearest to this one among these, a tie going to the lower; nothing for the CLI's own or an unknown word.
 *  A level with no rank is taken only as it is written: the nearest is picked among the ranked ones, and nothing when none is */
export function nearest(levels: string[], effort?: string): string | undefined {
  const e = effort?.trim().toLowerCase()
  if (!e || e === 'default' || !levels.length) return undefined
  if (levels.includes(e)) return e
  const r = rankOf(e)
  const ranked = levels.filter((l) => rankOf(l) !== undefined)
  if (r === undefined || !ranked.length) return undefined
  return ranked.reduce((best, l) => (Math.abs(rankOf(l)! - r) < Math.abs(rankOf(best)! - r) ? l : best))
}

/** an effort as this CLI and model take it: the nearest level it has, or nothing for its own default */
export const effortFor = (kind: string, effort?: string, model?: string) => nearest(effortsOf(kind, model), effort)

/* ---------- asking the CLIs ---------- */

function ask(kind: string) {
  // looked at most once a minute: the + menu asks on every chat it draws
  if (Date.now() - (looked.get(kind) ?? 0) < 60_000) return
  looked.set(kind, Date.now())
  const c = cache[kind]
  const from = fromOf[kind]?.()
  if (stillHolds(kind, c, from)) return
  void keep(kind, from)
}

/** reads a CLI's list and keeps it (the cache and cli-models.json) as the list it gave: nothing is kept when the read fails,
 *  lists no model, or another read of this CLI is still running (one at a time, so it is never asked twice at once) */
function keep(kind: string, from: string | undefined): Promise<CliModels | undefined> {
  if (asking.has(kind)) return Promise.resolve(undefined)
  asking.add(kind)
  return read(kind, from)
    .then((got) => {
      if (!got?.models.length) return undefined
      const kept = { ...got, from, at: Date.now() }
      cache = { ...cache, [kind]: kept }
      writeJson('cli-models.json', cache)
      return kept
    })
    .catch(() => undefined)
    .finally(() => asking.delete(kind))
}

/** a CLI's list read now, whatever stillHolds says, and kept as ask keeps it. The model catalog reads every CLI this way: OpenCode's
 *  and pi's lists change on their providers' side, where no file of theirs does, so ask alone would miss a new free model for hours */
export function refresh(kind: string): Promise<CliModels | undefined> {
  return keep(kind, fromOf[kind]?.())
}

/** when each named file of a folder last changed, as `<name>@<mtime>` (0 when there is none): only looked at, never read */
function filesOf(dir: string, names: string[]) {
  return names
    .map((f) => {
      try {
        return `${f}@${statSync(join(dir, f)).mtimeMs}`
      } catch {
        return `${f}@0`
      }
    })
    .join(' ')
}

/** the install a CLI runs, by its path and when it changed (`@0` when there is none): a new version is read again */
export function installOf(cmd: string) {
  const found = Bun.which(cmd)
  if (!found) return '@0'
  try {
    const p = realpathSync(found)
    return `${p}@${statSync(p).mtimeMs}`
  } catch {
    return '@0'
  }
}

/**
 * What pi's list is made from: its providers and their models (models.json), its logins (auth.json) and its settings
 * (settings.json: a provider with a catalog of its own, as OpenRouter's, lists only the models its enabledModels names),
 * by when each last changed. Only looked at, never read: a model added there is in the menus within a minute, not hours
 * later. (A new version of pi itself waits for STALE: npm keeps the same paths and dates across versions.)
 */
export function piFrom(dir = piHome()) {
  return filesOf(dir, ['models.json', 'auth.json', 'settings.json'])
}

/** What Codex's list is made from: its config (config.toml: model providers and profiles) and its install */
export function codexFrom(dir = codexHome(), install = installOf('codex')) {
  return `${filesOf(dir, ['config.toml'])} ${install}`
}

/** What OpenCode's list is made from: its config (opencode.json and opencode.jsonc: providers, enabled and disabled
 *  ones), its logins (auth.json in its data folder) and its install */
export function opencodeFrom(config = opencodeConfigDir(), data = opencodeDataDir(), install = installOf('opencode')) {
  return `${filesOf(config, ['opencode.json', 'opencode.jsonc'])} ${filesOf(data, ['auth.json'])} ${install}`
}

/** What Antigravity's list is made from: its settings (custom models in settings) and its install */
export function agyFrom(dir = agyHome(), install = installOf('agy')) {
  return `${filesOf(dir, ['settings.json'])} ${install}`
}

/** Claude Code's install, by its path and when it changed: undefined when there is none */
export function claudeFrom(install = installOf('claude')) {
  return install === '@0' ? undefined : install
}

/** what each CLI's list is made from, as the files it reads say now */
const fromOf: Record<string, (() => string | undefined) | undefined> = {
  claude: claudeFrom,
  pi: piFrom,
  codex: codexFrom,
  opencode: opencodeFrom,
  agy: agyFrom,
}

/** whether a list kept from before still holds: claude's while its install is the same one; every other CLI's while
 *  what its list is made from is as it was, for STALE at most. A list kept before that was recorded holds nothing */
export function stillHolds(kind: string, c: CliModels | undefined, from: string | undefined, now = Date.now()) {
  if (!c) return false
  if (kind === 'claude') return c.from === from
  return c.from === from && now - (c.at ?? 0) < STALE
}

async function run(cmd: string[], limitMs = 20_000) {
  const p = Bun.spawn(cmd, { stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' })
  const t = setTimeout(() => p.kill(), limitMs)
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  clearTimeout(t)
  return `${out}${err}`
}

/** whether pi's list also takes the models OpenRouter publishes (pi.openrouterList, handed in by settings.ts): off until the human
 *  turns it on, and nothing is fetched while it is off */
let openRouterOn = false
/** for tests only: the fetch the OpenRouter list is read with. Nothing is fetched in a test that gave none */
let testFetch: typeof fetch | undefined

/** settings.ts hands in pi.openrouterList. A change asks pi again at once: its list holds for six hours otherwise, and the switch
 *  would not show until then */
export function setOpenRouterList(on: boolean) {
  if (on === openRouterOn) return
  openRouterOn = on
  looked.delete('pi')
  // a list read without the OpenRouter models is no longer the one it was made from
  if (cache.pi) cache = { ...cache, pi: { ...cache.pi, from: undefined } }
}

/** for tests only: the fetch the OpenRouter list is read with (none: no outside list is read) */
export function setOpenRouterFetch(f?: typeof fetch) {
  testFetch = f
}

export async function read(kind: string, from?: string): Promise<CliModels | undefined> {
  if (kind === 'opencode') {
    const models = await listModels()
    return opencodeList(models, await defaultModel())
  }
  if (kind === 'agy') return readAgy()
  if (kind === 'claude' && from) {
    const bin = from.slice(0, from.lastIndexOf('@'))
    const [catalog, help] = await Promise.all([
      run(['grep', '-aoE', '\\{id:"claude-[a-z0-9-]+",family:"[a-z]+",display_name:"[^"]+"|capabilities:\\[[^]]*\\]|default_effort:"[a-z]+"', bin]),
      run([bin, '--help']),
    ])
    return parseClaude(catalog, help)
  }
  if (kind === 'codex') return parseCodex(await run(['codex', 'debug', 'models']))
  if (kind === 'pi') {
    const [list, help] = await Promise.all([run(['pi', '--list-models']), run(['pi', '--help'])])
    const c = parsePi(list, help)
    if (!c) return undefined
    const own = withMeta(c, piMeta())
    // a test reads no outside list unless it gave a fetch of its own
    if (!openRouterOn || (TEST && !testFetch)) return own
    return withPublished(own, await publishedOpenRouter(Date.now(), piLevels(help), testFetch))
  }
  return undefined
}

/** the levels a --help lists for this flag: "--effort <level> … (low, medium, high, xhigh, max)" */
export function helpLevels(help: string, flag: string): string[] {
  const m = help.replace(/\s+/g, ' ').match(new RegExp(`${flag} <\\w+>[^-]*?[(:] ?((?:[a-z]+, )+[a-z]+)`))
  return m ? m[1].split(', ').filter((l) => l in RANK) : []
}

/** Claude Code's model catalog as grep finds it in its install: each model's id, family and name, then its
 *  capabilities (effort, xhigh_effort, max_effort) and default level */
export function parseClaude(catalog: string, help: string): CliModels | undefined {
  const levels = helpLevels(help, '--effort')
  const all: (Model & { family: string })[] = []
  for (const line of catalog.split('\n')) {
    const id = line.match(/^\{id:"([^"]+)",family:"([^"]+)",display_name:"([^"]+)"/)
    const last = all.at(-1) as (Model & { family: string; caps?: boolean; dflt?: boolean }) | undefined
    if (id) all.push({ id: id[1], family: id[2], label: id[3], efforts: [] })
    else if (last && !last.caps && line.startsWith('capabilities:')) {
      last.caps = true
      const caps = line.match(/"([a-z_]+)"/g)?.map((x) => x.slice(1, -1)) ?? []
      const has = caps.includes('effort') ? ['low', 'medium', 'high', ...(caps.includes('xhigh_effort') ? ['xhigh'] : []), ...(caps.includes('max_effort') ? ['max'] : [])] : []
      last.efforts = levels.length ? has.filter((l) => levels.includes(l)) : has
    } else if (last && !last.dflt && last.caps && line.startsWith('default_effort:')) {
      last.dflt = true
      last.effort = line.match(/"([a-z]+)"/)?.[1]
    }
  }
  const tidy = ({ id, label, efforts, effort }: Model): Model => ({ id, label, efforts, ...(effort && efforts.includes(effort) ? { effort } : {}) })
  const models = FAMILIES.map((f) => all.findLast((m) => m.family === f)).filter((m): m is Model & { family: string } => !!m)
  if (!models.length) return undefined
  return {
    models: models.map(tidy),
    others: all.filter((m) => !models.includes(m)).map(tidy),
    efforts: levels.length ? levels : CLAUDE_LEVELS,
    default: models.find((m) => m.family === 'opus')?.id ?? models[0].id,
  }
}

/** `codex debug models`: the ones it lists in its own picker, and the hidden ones it still takes */
export function parseCodex(json: string): CliModels | undefined {
  type Raw = { slug?: string; display_name?: string; visibility?: string; default_reasoning_level?: string; supported_reasoning_levels?: { effort?: string }[] }
  let raw: Raw[]
  try {
    const d = JSON.parse(json.slice(json.indexOf('{')))
    raw = Array.isArray(d) ? d : d.models
  } catch {
    return undefined
  }
  if (!Array.isArray(raw)) return undefined
  const model = (m: Raw): Model => {
    const efforts = (m.supported_reasoning_levels ?? [])
      .map((l) => l.effort ?? '')
      .filter((l) => l in RANK)
      .sort((a, b) => RANK[a] - RANK[b])
    return { id: m.slug!, label: m.display_name || m.slug!, efforts, ...(m.default_reasoning_level && efforts.includes(m.default_reasoning_level) ? { effort: m.default_reasoning_level } : {}) }
  }
  const ok = raw.filter((m) => m.slug)
  const models = ok.filter((m) => m.visibility !== 'hide').map(model)
  if (!models.length) return undefined
  const efforts = [...new Set(models.flatMap((m) => m.efforts))].sort((a, b) => RANK[a] - RANK[b])
  return { models, others: ok.filter((m) => m.visibility === 'hide').map(model), efforts }
}

/** `agy models`: the models it lists, its own list of `<id>\t<label>` lines after a "Fetching" line (a run that fails or
 *  times out says nothing). An id with an effort suffix is grouped into its base model; the label loses its "(Effort)" part */
export function parseAgy(out: string): CliModels | undefined {
  const groups = new Map<string, Model>()
  for (const line of out.split('\n')) {
    const tab = line.indexOf('\t')
    const id = line.slice(0, tab).trim()
    if (tab < 0 || !id) continue
    const base = agyBaseId(id)
    const effort = base === id ? undefined : id.slice(base.length + 1)
    const label = line
      .slice(tab + 1)
      .trim()
      .replace(/\s*\((low|medium|high|xhigh|max)\)$/i, '')
    const g = groups.get(base) ?? { id: base, label, efforts: [] }
    if (effort && !g.efforts.includes(effort)) g.efforts.push(effort)
    groups.set(base, g)
  }
  if (!groups.size) return undefined
  const models = [...groups.values()].map((m) => ({ ...m, efforts: [...m.efforts].sort((a, b) => AGY_EFFORTS.indexOf(a) - AGY_EFFORTS.indexOf(b)) }))
  const efforts = AGY_EFFORTS.filter((e) => models.some((m) => m.efforts.includes(e)))
  return { models, efforts }
}

/** agy's model list as its own `agy models` says it: nothing when it fails or runs past limitMs */
export const readAgy = (limitMs = 20_000) => run(['agy', 'models'], limitMs).then(parseAgy)

/** the thinking levels pi's --help names, or all of pi's when it names none */
const piLevels = (help: string) => {
  const levels = helpLevels(help, '--thinking')
  return levels.length ? levels : PI_LEVELS
}

/** `pi --list-models`: a table of provider, model, …, thinking (yes or no); the levels from its --help */
export function parsePi(list: string, help: string): CliModels | undefined {
  const efforts = piLevels(help)
  const rows = list.split('\n').map((l) => l.trim().split(/\s+/))
  const head = rows.findIndex((r) => r[0] === 'provider' && r[1] === 'model')
  if (head < 0) return undefined
  const think = rows[head].indexOf('thinking')
  const found = rows.slice(head + 1).filter((r) => r.length >= 2 && r[0])
  const models = found.map((r) => ({
    id: `${r[0]}/${r[1]}`,
    // with its provider always: the same model comes from several (a plan, an API, a machine of the operator's own)
    label: `${r[0]}/${r[1]}`,
    efforts: think < 0 || r[think] === 'yes' ? efforts : [],
  }))
  return models.length ? { models, efforts } : undefined
}

/** what pi's models-store.json keeps of one model; any of it may be missing or of another type */
interface PiStoreModel {
  id?: unknown
  /** chat, image, classifier…: an entry with no type is taken as a chat model */
  type?: unknown
  cost?: { input?: unknown; output?: unknown }
  contextWindow?: unknown
}

/**
 * pi's own catalog of its models (models-store.json in its home): each provider's models with their price per million tokens
 * and context window. `pi --list-models` names neither, so this is where a pi model's price comes from. Keyed by provider/model,
 * the id parsePi builds; {} when the file is missing or cannot be read. Only read, never copied: the file is pi's.
 */
export function piMeta(dir = piHome()): Record<string, ModelMeta> {
  let store: Record<string, { models?: unknown } | null>
  try {
    store = JSON.parse(readFileSync(join(dir, 'models-store.json'), 'utf8'))
  } catch {
    return {}
  }
  const meta: Record<string, ModelMeta> = {}
  for (const [provider, entry] of Object.entries(store ?? {})) {
    const models = (Array.isArray(entry?.models) ? entry.models : []) as (PiStoreModel | null)[]
    for (const m of models) {
      if (typeof m?.id !== 'string') continue
      const key = `${provider}/${m.id}`
      const known = meta[key] ?? {}
      // one id can be listed as an image model too, and that entry's price is not the chat model's: only a chat entry gives a
      // price. A router or an alias has no price of its own (it picks whatever model it runs), so under openrouter it has none
      const chat = m.type === undefined || m.type === 'chat'
      const router = provider === 'openrouter' && (m.id.startsWith('openrouter/') || m.id.startsWith('~'))
      const input = m.cost?.input
      const output = m.cost?.output
      const cost = chat && !router && typeof input === 'number' && typeof output === 'number' ? { input, output } : known.cost
      // a chat entry's size is the model's; another type's entry fills in only what is missing
      const size = typeof m.contextWindow === 'number' && m.contextWindow > 0 ? m.contextWindow : undefined
      const context = chat ? (size ?? known.context) : (known.context ?? size)
      if (cost || context !== undefined) meta[key] = { ...(cost ? { cost } : {}), ...(context !== undefined ? { context } : {}) }
    }
  }
  return meta
}

/** a CLI's list with what its own catalog says of each model (piMeta): a model with no entry keeps no meta */
export function withMeta(c: CliModels, meta: Record<string, ModelMeta>): CliModels {
  return { ...c, models: c.models.map((m) => (Object.hasOwn(meta, m.id) ? { ...m, meta: meta[m.id] } : m)) }
}

/** a model's facts without its price: OpenRouter's published price is the one that counts for its models, so pi's is dropped */
const unpriced = (meta: ModelMeta | undefined): ModelMeta => {
  const { cost: _cost, ...rest }: ModelMeta = meta ?? {}
  return rest
}

/**
 * A list with the models OpenRouter publishes that it lacks: each one whose id (any case) neither its models nor its others hold
 * is added after pi's own. OpenRouter's own price is the one that counts for its models: a model the published list holds takes
 * the published price in place of pi's, and has none where the published list has none. Pi's other facts stay where the published
 * list has none. A model the published list holds takes tools, and one of pi's own OpenRouter models that it lacks is marked as
 * taking none and loses its price, since OpenRouter publishes no price for it as a text model (its routers and aliases always, as
 * the published list leaves them out). Nothing changes on an empty list: a failed read says nothing about tools or prices. The
 * list given is not changed.
 */
export function withPublished(c: CliModels, published: Model[]): CliModels {
  if (!published.length) return c
  const have = new Map(published.map((m) => [m.id.toLowerCase(), m]))
  const known = new Set([...c.models, ...(c.others ?? [])].map((m) => m.id.toLowerCase()))
  const models = c.models.map((m) => {
    const p = have.get(m.id.toLowerCase())
    if (p) return { ...m, meta: { ...unpriced(m.meta), ...p.meta, tools: true } }
    if (!m.id.startsWith('openrouter/')) return m
    return { ...m, meta: { ...unpriced(m.meta), tools: false } }
  })
  const added = published.filter((m) => !known.has(m.id.toLowerCase()))
  return { ...c, models: [...models, ...added] }
}

/** for tests: what the CLIs said */
export function setModels(kind: string, c: CliModels | undefined) {
  const base = baseKind(kind)
  cache = { ...cache }
  if (c) cache[base] = c
  else delete cache[base]
}
