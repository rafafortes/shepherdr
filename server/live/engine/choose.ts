// Which harness a role's agent starts on, by the caps (models.maxAtOnce) and by what is out now: the first of its chain
// (its primary, then its backups in order) that is not out and has room under every entry that applies to it. Pure: the
// engine (tasks, coordinators' starts and takeovers) and the advisor and reviewer runs (steps to come) call it with what
// runs now and the settings they read; nothing here reads a setting or a file.
//
// The quota switch (quota-switch.ts) comes last: an entry that would start, but whose provider has a usable reading with a window
// at or past the space's threshold, is skipped as `quota` for a new start. When nothing else can start, the first such entry
// starts anyway (the default: the threshold alone never stalls a task) or every one waits for its window to refill (`wait`).
//
// Two scopes count, and both must have room. The machine's entries (models.maxAtOnce as this machine has it) count every
// run on this machine. The space's entries (the same setting read at that space: its own value, else the machine's) count
// the runs of that space only, so a space's sub-limit sits inside the machine's total and can never raise it. Each scope
// has a model entry (`claude/claude-opus-5-5=2`) and a provider entry (`pi.spark=4`), and a model's runs count toward both
// of its entries; a model entry wins nothing, it adds its own limit.
import { BLOCKED, blockIn, coversKey, NO_MODELS, providerOfKey, type MaxEntry, UNAVAILABLE } from '../../../shared/model-caps.ts'
import { patternWords } from '../../../shared/harness.ts'
import { type KeptEntry, keptLevelWords, mayRun } from '../../../shared/kept-models.ts'
import type { PriorityLevel, RaisedLevel } from '../../../shared/priority.ts'
import type { QuotaHold, SwitchLast } from '../quota-switch.ts'

/** a role that runs an agent on this machine: a task's, a coordinator's, and the headless runs (leases) of the advisor and
 *  the reviewer, which hold a slot while they run */
export type CapRole = 'task' | 'coordinator' | 'reviewer' | 'advisor'

/** one run on this machine now: the model key it runs on (keyOf: kind/model), its space, its role, and what names it (a
 *  task's id, a lease's id) */
export interface Run {
  key: string
  space: string
  role: CapRole
  id?: string
}

/** one harness of a chain, primary first: its model key, and `out` when its provider is out now (until when, if known);
 *  `model`: only this model is held out, not its provider (a model a passing error was handed over from, return.ts) */
export interface Option<H> {
  harness: H
  key: string
  out?: { until?: string; model?: true }
  /** its provider's usage is at or past the space's threshold (quota-switch.ts): a new start goes on to the next entry */
  quota?: QuotaHold
  /** the words of its model for a row (`Claude Code · Haiku 5.5`), when the chain has them (chainOptions) */
  label?: string
  /** the human picked this model for this task (Start with…, task add by the human): models.minPriority does not apply to it */
  allow?: true
}

/** a harness that cannot start now and why: out (its provider), full under the entry named (of the machine or of the
 *  space, which counts its runs and its limit), at the quota switch point (`quota`: its provider's usage is at or past the
 *  space's threshold, until its window refills), or blocked: the entry named is 0, or the model is not on its CLI's list of
 *  available models (`unavailable`), or its CLI offers no model at all (`noModels`, also `unavailable`), so nothing starts on
 *  it, now or after a wait (it is never waited for) */
export interface Blocked<H> {
  harness: H
  why: 'full' | 'out' | 'blocked' | 'quota'
  /** the provider, when out or at the switch point; the entry's pattern, when full or blocked; the model's key, when it is
   *  not on the list; the CLI, when it offers no model */
  name: string
  cap?: { scope: 'machine' | 'space'; space?: string; count: number; max: number }
  until?: string
  unavailable?: true
  /** unavailable because its CLI's list is none: the whole CLI offers no model, its own default included */
  noModels?: true
  quota?: QuotaHold
  /** blocked by models.minPriority: a model kept for a priority the task is below (`level`): the level, the entry that keeps
   *  it and its words. Blocked like a 0 for this task alone, so it is never waited for */
  kept?: { level: RaisedLevel; pattern: string; label: string }
}

export interface ChooseInput<H> {
  /** the space the role runs for (its runs count toward the space's own entries) */
  space: string
  options: Option<H>[]
  runs: Run[]
  /** models.maxAtOnce at this machine: the machine's totals, per provider and per model */
  machine: MaxEntry[]
  /** models.maxAtOnce as read at this space: its own sub-limit inside the machine's */
  own: MaxEntry[]
  /** whether a model key is not on its CLI's list of available models (models.ts excludedKey): such a model is blocked like
   *  a 0, after the caps' own 0 and before out and full. None: every model is available */
  unavailable?: (key: string) => boolean
  /** the priority of the task choosing: with `kept`, a model kept for a higher priority is blocked for it. None for a
   *  coordinator or the advisor, who are outside the rule */
  level?: PriorityLevel
  /** the entry of models.minPriority that keeps a model key, if any (read at the space; keptFor in shared/kept-models.ts) */
  kept?: (key: string) => KeptEntry | undefined
  /** whether a model key's CLI offers no model at all (models.ts noModelsKey: its list is none): such a key is `unavailable` too,
   *  and the words say that the CLI offers no model, not that one model is off the list */
  noModels?: (key: string) => boolean
  /** what happens when nothing can start but entries held by the quota switch alone: the first of them starts (anyway, the
   *  default) or each is waited for (wait). The way back to a primary always waits */
  last?: SwitchLast
}

/** the first harness that can start, with the ones before it that could not; or none can, and why each cannot */
export type Choice<H> = { harness: H; index: number; skipped: Blocked<H>[] } | { wait: Blocked<H>[] }

/** whether a cap pattern covers a model key: a model entry its key, a provider entry every model of that provider
 *  (shared/model-caps.ts's coversKey, which the screen's marks read too) */
export const covers = coversKey

/** the CLI a model key runs in (codex in codex/unknown, pi in pi.spark/qwen…): its provider's part before the dot */
const cliOfKey = (key: string) => {
  const provider = providerOfKey(key.toLowerCase())
  return provider.includes('.') ? provider.slice(0, provider.indexOf('.')) : provider
}

/** the first entry of a list that covers a model key and holds its runs at the entry's number: full when they reach it */
function capIn<H>(list: MaxEntry[], scope: 'machine' | 'space', input: ChooseInput<H>, key: string) {
  for (const e of list) {
    if (!covers(e.pattern, key) || e.max === 0) continue
    const count = input.runs.filter((r) => covers(e.pattern, r.key) && (scope === 'machine' || r.space === input.space)).length
    if (count >= e.max) return { scope, count, max: e.max, pattern: e.pattern }
  }
  return undefined
}

/** the entry that blocks a model key (0 allowed), and its count under it (always none: nothing starts on it) */
function blockedIn<H>(input: ChooseInput<H>, key: string) {
  const hit = blockIn(input.machine, input.own, key)
  if (!hit) return undefined
  const count = input.runs.filter((r) => covers(hit.entry.pattern, r.key) && (hit.scope === 'machine' || r.space === input.space)).length
  return { scope: hit.scope, count, max: 0, pattern: hit.entry.pattern }
}

/** the entries that hold a model key, the blocked ones first: a machine's entry, then a space's own. Blocked (0) beats
 *  full, and full beats having room */
const holdOf = <H>(input: ChooseInput<H>, key: string) => ({
  blocked: blockedIn(input, key),
  full: capIn(input.machine, 'machine', input, key) ?? capIn(input.own, 'space', input, key),
})

/**
 * The decision, in order, for each harness of the chain: a machine's or a space's entry that covers it is 0 → skipped as
 * blocked; it is out now (its provider's run-outs, or the return watch's outage: `out`) → skipped as out; a machine's entry
 * that covers it is full → skipped as full; a space's own entry that covers it is full → skipped as full; else it is the
 * one. None left: the wait lists each one that can free up (full or out); when only blocked ones are left, it lists those
 * (blockedOnly), so the held row can say that nothing will start.
 */
export function choose<H>(input: ChooseInput<H>): Choice<H> {
  const skipped: Blocked<H>[] = []
  // the first entry held only by the quota switch: where it sits in the chain and in `skipped` (what is before it)
  let held: { index: number; at: number } | undefined
  for (const [index, o] of input.options.entries()) {
    const { blocked, full } = holdOf(input, o.key)
    if (blocked) {
      skipped.push({
        harness: o.harness,
        why: 'blocked',
        name: blocked.pattern,
        cap: { scope: blocked.scope, ...(blocked.scope === 'space' ? { space: input.space } : {}), count: blocked.count, max: 0 },
      })
      continue
    }
    if (input.unavailable?.(o.key)) {
      // a CLI that offers no model is named itself (codex), not by the key of the model or default the entry names
      const none = input.noModels?.(o.key)
      skipped.push({ harness: o.harness, why: 'blocked', name: none ? cliOfKey(o.key) : o.key.toLowerCase(), unavailable: true, ...(none ? { noModels: true as const } : {}) })
      continue
    }
    // a model kept for a higher priority than the task's: blocked for this task alone, the chain goes on to its next model
    const level = input.level
    const keep = o.allow || level === undefined ? undefined : input.kept?.(o.key)
    if (keep && level !== undefined && !mayRun(level, keep)) {
      skipped.push({ harness: o.harness, why: 'blocked', name: keep.pattern, kept: { level: keep.level, pattern: keep.pattern, label: o.label ?? patternWords(keep.pattern) } })
      continue
    }
    if (o.out) {
      // a model held out names the model: its provider's other models are as free as they were
      skipped.push({ harness: o.harness, why: 'out', name: o.out.model ? o.key.toLowerCase() : providerOfKey(o.key.toLowerCase()), ...(o.out.until ? { until: o.out.until } : {}) })
      continue
    }
    if (full) {
      skipped.push({ harness: o.harness, why: 'full', name: full.pattern, cap: { scope: full.scope, ...(full.scope === 'space' ? { space: input.space } : {}), count: full.count, max: full.max } })
      continue
    }
    if (o.quota) {
      held ??= { index, at: skipped.length }
      skipped.push({ harness: o.harness, why: 'quota', name: providerOfKey(o.key.toLowerCase()), quota: o.quota, ...(o.quota.until ? { until: o.quota.until } : {}) })
      continue
    }
    return { harness: o.harness, index, skipped }
  }
  // nothing else can start: the first entry held only by the threshold starts, unless the caller waits for the refill
  const first = held && input.last !== 'wait' ? input.options[held.index] : undefined
  if (held && first) return { harness: first.harness, index: held.index, skipped: skipped.slice(0, held.at) }
  // what can free up is waited for; a blocked option never is, so only when every one is blocked does the wait hold them
  const waitable = skipped.filter((b) => b.why !== 'blocked')
  return { wait: waitable.length ? waitable : skipped }
}

/** the entry that leaves a model key the least room now (a machine's or a space's own; the machine's first on a tie), with
 *  how many of its runs count under it: what a list of models shows beside one that has room. None when no entry above 0
 *  covers it (it has no limit) */
export function roomLeft<H>(input: ChooseInput<H>, key: string): { scope: 'machine' | 'space'; count: number; max: number; pattern: string } | undefined {
  let best: { scope: 'machine' | 'space'; count: number; max: number; pattern: string } | undefined
  for (const [scope, list] of [
    ['machine', input.machine],
    ['space', input.own],
  ] as const)
    for (const e of list) {
      if (e.max === 0 || !covers(e.pattern, key)) continue
      const count = input.runs.filter((r) => covers(e.pattern, r.key) && (scope === 'machine' || r.space === input.space)).length
      if (!best || e.max - count < best.max - best.count) best = { scope, count, max: e.max, pattern: e.pattern }
    }
  return best
}

/** a hold's window in words: `5 h window at 86%, switch at 80%`, `OpenCode Go estimate: 5 h window at 86%, switch at 80%` */
export const quotaWords = (q: QuotaHold) => `${q.estimate ? 'estimate: ' : ''}${q.window} window at ${Math.round(q.share)}%, switch at ${Math.round(q.at)}%`

/** when a hold ends in words: ` until Today 14:00` (its window's refill), or until a fresher reading is below the threshold
 *  where the window has no refill time (an estimate's) */
export const untilWords = (q: QuotaHold) => (q.until ? ` until ${q.until}` : ' until a fresher reading is below it')

/** why a wait holds, in the words that follow "every model it may use is": full or out, and at the quota switch point where
 *  one entry of it is held by that */
export const waitWhy = (wait: Blocked<unknown>[]) => (wait.some((b) => b.why === 'quota') ? 'full, out or at its quota switch point' : 'full or out')

/** a capped or out harness in words for a card: `pi · spark is at its limit (4 of 4 at once)`, `pi · commandcode is out
 *  until 17:00`; `shown` names a space the way it shows (a space's own sub-limit says so) */
export function capWords(b: Blocked<unknown>, shown = (s: string) => s) {
  const name = patternWords(b.name)
  if (b.why === 'quota' && b.quota) return `${name} is at its quota switch point (${quotaWords(b.quota)})${untilWords(b.quota)}`
  if (b.why === 'out') return `${name} is out${b.until ? ` until ${b.until}` : ''}`
  if (b.noModels) return `${name} offers no model (its available models list is none)`
  if (b.unavailable) return `${name} is ${UNAVAILABLE}`
  if (b.kept) return `${b.kept.label} is kept for ${keptLevelWords(b.kept.level)}`
  if (b.why === 'blocked') return `${name}${b.cap?.scope === 'space' ? ` in ${shown(b.cap.space ?? '')}` : ''} is blocked (0 allowed)`
  return `${name}${b.cap?.scope === 'space' ? ` in ${shown(b.cap.space ?? '')}` : ''} is at its limit (${b.cap?.count} of ${b.cap?.max} at once)`
}

/** whether a chain's choice can take an agent over now or once a slot is free: one can start, or one is only full. An
 *  entry that is out (its provider's allowance, a model held out for a while) or blocked is no one to wait for: a quick
 *  handover for an error that passes by itself (retry.ts) is only worth it where a backup can really go in */
export const canTakeOver = <H>(c: Choice<H>): boolean => 'harness' in c || c.wait.some((b) => b.why === 'full')

/** whether a choice found nothing to start on and nothing that can free up: every option of the chain is blocked (0
 *  allowed), so it never starts until a limit changes (the wait holds the blocked ones only) */
export const blockedOnly = <H>(c: Choice<H>): boolean => 'wait' in c && allBlocked(c.wait)

/** a wait list where every entry is blocked (0 allowed, or not on the available models list): nothing in it can free up, so
 *  nothing in it is waited for */
export const allBlocked = <H>(wait: Blocked<H>[]): boolean => wait.length > 0 && wait.every((b) => b.why === 'blocked')

/** why every option of a wait is blocked, for a refusal, a card and a row: 0 allowed (as it has always read), not on the
 *  available models list, or either. `is`: the words after "every model it may use is"; `fix` and `at`: what to change, and
 *  where in Settings; `row`: the held row's line */
export function blockedWords(wait: Blocked<unknown>[]): { is: string; fix: string; at: string; row: string } {
  const gone = wait.some((b) => b.unavailable)
  const zero = wait.some((b) => !b.unavailable && !b.kept)
  // a model kept for a higher priority than the task's: the words name the models (capWords), as the row of a task that
  // is kept from every model it may use says (`Haiku 5.5 is kept for high priority and above`)
  if (wait.every((b) => b.kept))
    return {
      is: 'kept for a higher priority',
      fix: 'raise the task, or change the models kept',
      at: ' in Settings → Models → Priority',
      row: wait.map((b) => capWords(b as Blocked<unknown>)).join('; '),
    }
  if (wait.some((b) => b.kept)) {
    const parts = [zero ? '0 allowed' : '', gone ? 'unavailable' : '', 'kept for a higher priority'].filter(Boolean).join(', or ')
    return { is: `blocked (${parts})`, fix: 'change its agent, a limit, the models kept, or raise the task', at: ' in Settings', row: `Blocked: every model it may use is ${parts}` }
  }
  // what the unavailable ones are: off their CLI's list, on a CLI that offers no model at all, or both
  const none = wait.some((b) => b.noModels)
  const off = none ? (wait.some((b) => b.unavailable && !b.noModels) ? `${UNAVAILABLE} or ${NO_MODELS}` : NO_MODELS) : UNAVAILABLE
  if (gone && zero)
    return {
      is: `blocked (0 allowed, or ${off})`,
      fix: 'change its agent, a limit or the available models',
      at: ' in Settings → Models → Limits & usage',
      row: `Blocked: every model it may use is 0 allowed or ${off}`,
    }
  if (gone) return { is: off, fix: 'change its agent or the available models', at: ' in Settings → Models', row: `Blocked: every model it may use is ${off}` }
  return { is: 'blocked (0 allowed)', fix: 'change its agent or a limit', at: ' in Settings → Models → Limits & usage', row: 'Blocked: every model it may use is 0 allowed' }
}

/** a wait in words, for a card: `Codex (default) (4 of 4 at once), pi · spark/qwen… (out until 17:00)`. `words` names each
 *  harness as the chain lists it, never by its model key (a Codex default key reads openai/unknown); `shown` names a space
 *  the way it shows (a space's own sub-limit says so) */
export function waitWords<H>(wait: Blocked<H>[], o: { words?: (h: H) => string; shown?: (space: string) => string } = {}): string {
  const words = o.words ?? ((h: H) => String(h))
  const shown = o.shown ?? ((s: string) => s)
  return wait
    .map((b) => {
      if (b.why === 'quota' && b.quota) return `${words(b.harness)} (${quotaWords(b.quota)}${untilWords(b.quota)})`
      if (b.why === 'out') return `${words(b.harness)} (out${b.until ? ` until ${b.until}` : ''})`
      if (b.unavailable) return `${words(b.harness)} (${b.noModels ? 'its CLI offers no model' : UNAVAILABLE})`
      if (b.kept) return `${words(b.harness)} (kept for ${keptLevelWords(b.kept.level)})`
      const c = b.cap!
      const where = c.scope === 'space' ? ` in ${shown(c.space!)}` : ''
      if (b.why === 'blocked') return `${words(b.harness)}${where} (${BLOCKED})`
      return `${words(b.harness)}${where} (${c.count} of ${c.max} at once)`
    })
    .join(', ')
}

/** a wait in short, for a row that must fit one line: the provider and how many of it run, or that it is out
 *  (`spark 4/4 · commandcode out`), a space's own sub-limit with its space's name (`spark 1/1 in app`); the full chain is
 *  the title of the row (waitWords) */
export function waitShort<H>(wait: Blocked<H>[], shown: (space: string) => string = (s) => s): string {
  // a model's own entry names the model (its provider is the row's); a provider's entry names the provider
  const name = (b: Blocked<H>) => (b.name.includes('/') ? b.name.slice(b.name.indexOf('/') + 1) : patternWords(b.name))
  return wait
    .map((b) => {
      if (b.why === 'quota' && b.quota) {
        const q = b.quota
        return `${patternWords(b.name)} at ${Math.round(q.share)}% (${q.window}, switch ${Math.round(q.at)}%)${q.until ? ` until ${q.until.replace(/^Today /, '')}` : ''}`
      }
      if (b.why === 'out') return `${name(b)} out`
      if (b.unavailable) return `${name(b)} not available`
      const c = b.cap!
      if (b.kept) return `${name(b)} kept for ${b.kept.level}`
      if (b.why === 'blocked') return `${name(b)} blocked${c.scope === 'space' ? ` in ${shown(c.space!)}` : ''}`
      return `${name(b)} ${c.count}/${c.max}${c.scope === 'space' ? ` in ${shown(c.space!)}` : ''}`
    })
    .join(' · ')
}
