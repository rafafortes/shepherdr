// The most agents at once per model or per provider (models.maxAtOnce): one text setting, `pi.spark=4, pi.radeon=1`, read by
// the server (settings, the tasks' gate) and drawn by the Models page. An entry's pattern is a provider (`pi.spark`: every
// `pi.spark/…` model; `claude`: every Claude Code model) or a model key (`pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold`,
// `claude/claude-opus-5-5`), and the old names (`spark`, `anthropic/…`) are written in that form (toHarnessPatterns); a model
// entry wins over its provider's. Patterns are lowercase, as the model keys are kept. A number is 0 to 200: 0 BLOCKS the
// model, so nothing starts on it (never waits for it either); no entry is no cap (unlimited), and off is no caps at all.

import { patternWords } from './harness.ts'
import type { BlockedCap, SummaryAtOnce, SummarySpaceCap, UnblockInfo } from './types.ts'

/** the most entries one setting holds: every provider and model of the CLIs (five of them, each with many models) can
 *  have its own limit; the bound only keeps a runaway text out */
export const MAX_CAP_ENTRIES = 200
/** the highest number an entry may hold */
export const MAX_CAP = 200

/** one entry: a provider or a model key, and how many agents at once it may have on this machine */
export interface MaxEntry {
  pattern: string
  max: number
}

/** a model key's provider: the prefix before the first "/" (the same as the usage ledger's) */
export const providerOfKey = (key: string) => (key.includes('/') ? key.slice(0, key.indexOf('/')) : key)

/** a pattern: a provider id (letters, digits, dots, dashes), or a model key with one "/" or more after its provider. Other
 *  per-model settings (the instruction files of a task's agent, context-by-model.ts) name their models the same way */
export const MODEL_PATTERN = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._:@+\-/[\]]*)?$/

/** the setting's words for a bad value, one line for the refusal and the hint */
export const CAP_HINT = 'Write provider=number or model=number, separated by commas: pi.spark=4, claude/claude-opus-5-5=2 (0 to 200 each; 0 blocks it), or off.'

/**
 * The entries a setting's text holds, or why it can't be read. Empty and off are no entries. A pattern is lowercased; a
 * number is whole and from 0 to 200 (0 blocks the model); a pattern given twice is refused, so is an entry past MAX_CAP_ENTRIES.
 */
export function parseMaxAtOnce(text: string): { ok: true; entries: MaxEntry[] } | { ok: false; error: string } {
  const raw = text.trim()
  if (!raw || raw.toLowerCase() === 'off') return { ok: true, entries: [] }
  const entries: MaxEntry[] = []
  for (const part of raw.split(',')) {
    const bit = part.trim()
    if (!bit) return { ok: false, error: `An entry is empty. ${CAP_HINT}` }
    const eq = bit.lastIndexOf('=')
    const pattern = eq < 0 ? '' : bit.slice(0, eq).trim().toLowerCase()
    const num = eq < 0 ? '' : bit.slice(eq + 1).trim()
    if (!MODEL_PATTERN.test(pattern)) return { ok: false, error: `${bit.slice(0, eq < 0 ? undefined : eq).trim() || bit} is no provider or model. ${CAP_HINT}` }
    if (!/^\d+$/.test(num) || Number(num) > MAX_CAP) return { ok: false, error: `${pattern} needs a whole number from 0 to ${MAX_CAP}, not "${num || 'nothing'}". ${CAP_HINT}` }
    if (entries.some((e) => e.pattern === pattern)) return { ok: false, error: `${pattern} is set twice. ${CAP_HINT}` }
    entries.push({ pattern, max: Number(num) })
  }
  if (entries.length > MAX_CAP_ENTRIES) return { ok: false, error: `At most ${MAX_CAP_ENTRIES} entries. ${CAP_HINT}` }
  return { ok: true, entries }
}

/** the text a cap write starts from at a level: this machine's (Everywhere's, while it sets none), Everywhere's, or a space's
 *  OWN text only. A space that sets none starts from nothing, never from the machine's entries: copying them there would
 *  freeze them in the space, so a later change of the machine would not reach it */
export function levelText(level: 'all' | 'machine' | 'space', t: { all: string; machine: string; space: string }): string {
  return level === 'all' ? t.all : level === 'machine' ? t.machine || t.all : t.space
}

/** a level's text with one entry set to `max`, or with the entry taken out when `max` is undefined: the other entries of
 *  the text stay as they are (an unreadable text keeps none of them) */
export function withEntry(text: string, pattern: string, max?: number): string {
  const p = parseMaxAtOnce(text)
  const entries = (p.ok ? p.entries : []).filter((e) => e.pattern !== pattern)
  if (max !== undefined) entries.push({ pattern, max })
  return formatMaxAtOnce(entries)
}

/** the setting's text for some entries, in the order given ("" for none: off) */
export function formatMaxAtOnce(entries: MaxEntry[]): string {
  return entries.map((e) => `${e.pattern}=${e.max}`).join(', ')
}

/** a model's own limit lowered to its provider's: the model, the number it had, and the one it has now */
export interface Lowered {
  pattern: string
  from: number
  to: number
}

/**
 * The entries of one level with each model's own limit no higher than its provider's limit at that level (the provider's
 * total holds every model of it, so a model's own number above it would never be reached and only misleads). A provider
 * that is blocked (0) or has no entry lowers nothing: blocking is a choice of its own, and unblocking it gives each model
 * back the number it had. The entries keep their order; `lowered` names each one that changed.
 */
export function fitToProviders(entries: MaxEntry[]): { entries: MaxEntry[]; lowered: Lowered[] } {
  const lowered: Lowered[] = []
  const fitted = entries.map((e) => {
    if (!e.pattern.includes('/')) return e
    const provider = entries.find((p) => p.pattern === providerOfKey(e.pattern) && !p.pattern.includes('/'))
    if (!provider || provider.max === 0 || e.max <= provider.max) return e
    lowered.push({ pattern: e.pattern, from: e.max, to: provider.max })
    return { pattern: e.pattern, max: provider.max }
  })
  return { entries: fitted, lowered }
}

/** the models a write lowers to their provider's limit, in words: `pi · spark/qwen… from 3 to 2 (pi · spark allows 2 at once)` */
export const loweredWords = (lowered: Lowered[]) =>
  lowered.map((l) => `${patternWords(l.pattern)} from ${l.from} to ${l.to} (${patternWords(providerOfKey(l.pattern))} allows ${l.to} at once)`).join(', ')

/** the entry of one list that blocks a model key (0 allowed): the model's own entry when it has one — at 0 it blocks the
 *  model, above 0 it lifts a 0 of its provider's at the same level (unblocking a model under a blocked CLI writes
 *  `claude=0, claude/claude-haiku-5-5=1`) — else the broader entry that covers it; none when nothing blocks it. The engine's
 *  own choice reads it (choose.ts), so a mark and a start never disagree */
export function blockInLevel(entries: MaxEntry[], key: string): MaxEntry | undefined {
  const k = key.toLowerCase()
  const own = entries.find((e) => e.pattern === k)
  if (own) return own.max === 0 ? own : undefined
  return entries.find((e) => e.max === 0 && coversKey(e.pattern, k))
}

/** the entry that blocks a model key, and the level it is set at: the machine's entries first (its total holds every space,
 *  so no space entry lifts a 0 set there), then a space's own */
export function blockIn(machine: MaxEntry[], own: MaxEntry[], key: string): { entry: MaxEntry; scope: 'machine' | 'space' } | undefined {
  const m = blockInLevel(machine, key)
  if (m) return { entry: m, scope: 'machine' }
  const s = blockInLevel(own, key)
  return s ? { entry: s, scope: 'space' } : undefined
}

/** whether a cap pattern covers a model key: a model entry its whole key, a provider entry every model of that provider
 *  (the engine's covers, choose.ts, in the caps' own shared file so a screen can read it too) */
export const coversKey = (pattern: string, key: string) => {
  const k = key.toLowerCase()
  return pattern.includes('/') ? k === pattern : providerOfKey(k) === pattern
}

/** where a block is set, in words, and as the cap editors name its level: `at` names the writing place */
export interface BlockWhere {
  scope: 'all' | 'machine' | 'space'
  /** the level as its row names it: Everywhere, this machine's name, or the space's */
  at: string
  /** the space's key when the entry is a space's */
  space?: string
}

/** the mark a blocked step carries (BlockedCap): the entry that blocks it, where it is set, and whether a broader one does
 *  — a model given its own entry at that level then lifts the block. `key`: the model's own key; `level`: the entries of
 *  the level the block was found at, which say whether it has one of its own there */
export function blockedMark(entry: MaxEntry, where: BlockWhere, key: string, level: MaxEntry[]): BlockedCap {
  const k = key.toLowerCase()
  return {
    pattern: entry.pattern,
    level: where.at,
    scope: where.scope,
    ...(where.scope === 'space' && where.space ? { space: where.space } : {}),
    ...(entry.pattern !== k && !level.some((e) => e.pattern === k) ? { broader: true as const } : {}),
  }
}

/** a block in words, for the control's own line: "pi.spark = 0, set at this machine" */
export const blockWords = (entry: MaxEntry, at: string) => `${patternWords(entry.pattern)} = 0, set at ${at}`

/** the caps level a block is set at, in words and as a write names it: `atAll` is where this machine sets no caps of its own,
 *  so what holds it is Everywhere's (a write there, never a machine copy of it) */
export function blockWhere(scope: 'machine' | 'space', atAll: boolean, at: string, space?: string): BlockWhere {
  return { scope: scope === 'space' ? 'space' : atAll ? 'all' : 'machine', at: scope === 'space' ? at : atAll ? 'Everywhere' : 'this machine', ...(space ? { space } : {}) }
}

/** the level a block is set at, a write in words, and whether a broader entry does it: what a group of held tasks, or a
 *  sheet, says of one (the same reading a chain step's mark makes, modelsMatrix) */
export function unblockOfEntry(
  settings: { maxAtOnce(space?: string): MaxEntry[]; pick(key: string, level: 'machine'): { from: string } },
  spaceName: string,
  space: string,
  key: string,
): UnblockInfo | undefined {
  const machine = settings.maxAtOnce()
  const own = space ? settings.maxAtOnce(space) : []
  const hit = blockIn(machine, own, key)
  if (!hit) return undefined
  const atAll = hit.scope === 'machine' && settings.pick('models.maxAtOnce', 'machine').from === 'all'
  return unblockInfo(hit.entry, blockWhere(hit.scope, atAll, spaceName, hit.scope === 'space' ? space : undefined), key, hit.scope === 'space' ? own : machine)
}

/** what a screen's Unblock writes: the key it writes at the level the block is set at (the model's own, which then holds
 *  over a broader 0), and what blocks it in words. `level`: the entries of that level, which say whether the key has one of
 *  its own there (`broader`: it does not, and a broader entry — its provider's — is what blocks it) */
export function unblockInfo(entry: MaxEntry, where: BlockWhere, key: string, level: MaxEntry[]): UnblockInfo {
  const k = key.toLowerCase()
  return {
    blocked: blockWords(entry, where.at),
    key: k,
    scope: where.scope,
    at: where.at,
    ...(where.scope === 'space' && where.space ? { space: where.space } : {}),
    ...(entry.pattern !== k && !level.some((e) => e.pattern === k) ? { broader: true as const } : {}),
  }
}

/** the entry that caps a model key: its own model entry when there is one, else its provider's; none when neither */
export function capFor(entries: MaxEntry[], key: string): MaxEntry | undefined {
  const k = key.toLowerCase()
  return entries.find((e) => e.pattern === k) ?? entries.find((e) => e.pattern === providerOfKey(k) && !e.pattern.includes('/'))
}

/** the words of a blocked cap (0 allowed): the one a row has, or the sub-limit a space sets; what runs on it still runs */
export const BLOCKED = 'blocked · 0 allowed'
/** the words of a model that is not on its CLI's list of available models (`<cli>.models`): it is blocked like a 0, and said so */
export const UNAVAILABLE = 'not on the available models list'
/** the words of a model whose CLI offers no model at all (its `<cli>.models` is none): blocked like a 0, and said so, after
 *  "every model it may use is" */
export const NO_MODELS = 'on a CLI that offers no model'

/** a space's sub-limit under a row, in words: its name, what of its runs count under it now, and its cap (`lyvora-app: 1 of 2 at once`);
 *  blocked (0): `lyvora-app: blocked · 0 allowed` */
export const spaceCapWords = (s: SummarySpaceCap) => `${s.name}: ${s.max === 0 ? BLOCKED : `${s.now} of ${s.max} at once`}`

/** a row's cap in words: what runs now, its own cap, or the provider's that holds it, and what waits for it. `blocked`: the
 *  cap is 0, so the row is blocked (BLOCKED) and whatever still runs on it goes on */
export function atOnceWords(a: SummaryAtOnce): { words: string; title: string; blocked: boolean } {
  const where = (from: 'all' | 'machine') => (from === 'machine' ? 'this machine' : 'Everywhere')
  const held = a.held ? ` · ${a.held} held` : ''
  if (a.own?.max === 0)
    return {
      words: `${BLOCKED}${a.now ? ` · ${a.now} still running` : ''}${held}`,
      title: `Blocked: ${patternWords(a.own.pattern)}=0, set ${where(a.own.from)}. Nothing new starts on it; what runs now goes on. Click to change.`,
      blocked: true,
    }
  if (a.own) return { words: `${a.now} of ${a.own.max} at once${held}`, title: `Its cap: ${patternWords(a.own.pattern)}=${a.own.max}, set ${where(a.own.from)}. Click to change.`, blocked: false }
  if (a.via?.max === 0)
    return {
      words: `${BLOCKED} (by ${a.via.pattern})${a.now ? ` · ${a.now} still running` : ''}${held}`,
      title: `Blocked by ${patternWords(a.via.pattern)}=0, set ${where(a.via.from)}. Nothing new starts on it; what runs now goes on. Click to set its own.`,
      blocked: true,
    }
  if (a.via)
    return { words: `${a.now} at once · no cap of its own${held}`, title: `Held by ${patternWords(a.via.pattern)}=${a.via.max}, set ${where(a.via.from)}. Click to set its own.`, blocked: false }
  return { words: `${a.now} at once · no cap${held}`, title: 'No cap for this row. Click to set one.', blocked: false }
}

/** the names that are already the new form: the single-account CLIs (claude, codex, agy), and pi's own rows for a model with no
 *  provider part (pi/unknown), which no old setting ever named */
const SINGLE_ACCOUNT = ['claude', 'codex', 'agy', 'pi']

/** whether a pattern is in the harness form (`pi.spark`, `claude/claude-opus-5-5`) or names a single-account CLI */
export const isHarnessPattern = (pattern: string) => {
  const provider = providerOfKey(pattern)
  return provider.includes('.') || SINGLE_ACCOUNT.includes(provider) || provider.startsWith('claude-')
}

/** the harness·provider patterns an old provider name (`anthropic`, `openai`, `opencode`, `spark`) stands for: its single-account
 *  CLI when it has one, and each of pi and OpenCode whose model list (offers) has a model of that provider; with neither, pi's */
export function harnessTargets(provider: string, offers: (provider: string) => string[]): string[] {
  const out: string[] = []
  if (provider === 'anthropic') out.push('claude')
  if (provider === 'openai') out.push('codex')
  if (provider === 'opencode') out.push('opencode.opencode')
  for (const harness of offers(provider)) out.push(`${harness}.${provider}`)
  return [...new Set(out.length ? out : [`pi.${provider}`])]
}

/**
 * The entries of a setting's text with each old provider name (`anthropic=2`, `spark=4`, `anthropic/claude-opus-5-5=2`) written
 * in the harness form it stands for (harnessTargets), the same max each. A pattern already in the harness form stays as it is,
 * and wins over a converted one of the same name; an entry no target is free for is dropped (it was given twice).
 */
export function toHarnessPatterns(entries: MaxEntry[], offers: (provider: string) => string[] = () => []): MaxEntry[] {
  const taken = new Set(entries.filter((e) => isHarnessPattern(e.pattern)).map((e) => e.pattern))
  const out: MaxEntry[] = []
  for (const e of entries) {
    if (isHarnessPattern(e.pattern)) {
      out.push(e)
      continue
    }
    const slash = e.pattern.indexOf('/')
    const model = slash < 0 ? '' : e.pattern.slice(slash)
    for (const target of harnessTargets(providerOfKey(e.pattern), offers)) {
      const pattern = `${target}${model}`
      if (taken.has(pattern)) continue
      taken.add(pattern)
      out.push({ pattern, max: e.max })
    }
  }
  return out
}
