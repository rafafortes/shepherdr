// The evidence a model policy reads: which model did the work of a finished task, and what the finished tasks say of each
// model. Settings → Models → Ranking (model-ranking.ts) credits a whole task to the model it started on. That suits a list a
// human reads, and it is wrong for a decision a machine makes: a task often ran two to five models, the one it started on
// did a small share of its tokens, and a model is blamed when its task only started elsewhere because the model was full.
// This reads the same records (eval-ledger.ts) and credits each task to its owner, the model that did most of it. A takeover
// is blamed on the model it was taken off for a fault of its own, and only where that model ran in the task: a live record
// shows that by a slice of it, since a task that started on a backup because its primary was full never ran on the primary.
// Every rate comes with its 95 % Wilson bound, so a rate on a few tasks says how little it knows. Nothing is stored: every
// number is a count of the records it is given.
import type { EvalModelSlice, EvalTaskRecord } from './eval-ledger.ts'
import { runOutOf } from './retry.ts'
import { harnessOf, modelOf, providerOf, providerPart } from './usage-ledger.ts'

/** the window a query reads when it names no days: two weeks of finished tasks */
const WINDOW_DAYS = 14
const DAY = 86_400_000
/** z of a 95 % interval */
const Z = 1.96
/** the harnesses whose model keys name a provider (pi.spark/x): a bare pi/x or opencode/x may be one of their models */
const PROVIDER_HARNESSES = ['pi', 'opencode']
/** a sign-out is the account's state, not the model's, so a takeover for it is not blamed on the model */
const SIGNED_OUT = /^signed out/i

/** one model's numbers over the window: the tasks it ran in, the ones it did most of the work of, and the takeovers it is
 *  blamed for */
export interface ModelEvidence {
  /** the model key, or the canonical model name in byModel */
  key: string
  /** the canonical model name (canonicalModel) */
  model: string
  /** finished tasks in the window it ran in at all */
  ran: number
  /** finished tasks it did most of the work of */
  owned: number
  /** owned tasks that merged */
  merged: number
  /** tasks it was taken off for a fault of its own */
  left: number
  /** mean review rounds of its owned tasks that had a review (reviews > 0); null with none */
  rounds: number | null
  /** merged / owned, and the lower end of its 95 % Wilson interval; null when owned is 0 */
  mergeRate: number | null
  mergeLow: number | null
  /** left / ran, and the upper end of its 95 % Wilson interval; null when ran is 0 */
  leftRate: number | null
  leftHigh: number | null
  /** the latest doneAt of a task it ran in; null with none */
  lastAt: number | null
}

export interface EvidenceQuery {
  now: number
  days?: number
  space?: string
}

export interface Evidence {
  byKey: Map<string, ModelEvidence>
  byModel: Map<string, ModelEvidence>
}

/** one model's counts while the records are read: sums, so a canonical model's numbers are the sums of its keys' */
interface Tally {
  ran: number
  owned: number
  merged: number
  left: number
  /** the review rounds of its owned tasks that had any, summed, and how many tasks those are */
  roundsSum: number
  roundsN: number
  lastAt: number | null
}

/** what one finished record says, under the names its keys were given: the models it ran (each once), the one that owns it
 *  and the one it was taken off for a fault */
interface Part {
  ran: string[]
  owner: string | null
  left: string | null
  merged: boolean
  reviews: number
  doneAt: number
}

const emptyTally = (): Tally => ({ ran: 0, owned: 0, merged: 0, left: 0, roundsSum: 0, roundsN: 0, lastAt: null })

/** a ratio of two counts, or null with nothing to divide by */
const ratio = (part: number, n: number): number | null => (n > 0 ? part / n : null)
const clamp01 = (x: number) => Math.min(1, Math.max(0, x))

/**
 * The 95 % Wilson score interval of a share: successes out of n. It is honest where a plain share is not: 2 merged of 2 gets
 * a lower end well below 1, not a certain 100 %. Both ends are clamped to 0..1; null with no trial.
 */
export function wilson(successes: number, n: number): { low: number; high: number } | null {
  if (n <= 0) return null
  const p = successes / n
  const z2 = Z * Z
  const denominator = 1 + z2 / n
  const center = (p + z2 / (2 * n)) / denominator
  const half = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denominator
  return { low: clamp01(center - half), high: clamp01(center + half) }
}

/**
 * The model a key runs, whatever harness, account, provider or vendor folder serves it and whether it is the free offer, so
 * that one model's runs under several keys are counted together: the last "/" segment, lower-cased, with one trailing
 * ":free" or "-free" taken off. A key with no "/" has no harness part to drop, so it is only lower-cased.
 */
export function canonicalModel(key: string): string {
  const lower = key.toLowerCase()
  if (!lower.includes('/')) return lower
  return lower.slice(lower.lastIndexOf('/') + 1).replace(/:free$|-free$/, '')
}

/** whether a takeover's reason is the model's own fault, the only kind that counts against it: a plan's run-out (its allowance
 *  or credit, which the account runs out of and not the model) and a sign-out (the account's state) are not */
const isFault = (why: string | undefined) => !!why && !runOutOf(why) && !SIGNED_OUT.test(why)

/** whether slice a did more of a task than slice b: more tokens, then more time at work, then the later last moment */
const moreWork = (a: EvalModelSlice, b: EvalModelSlice) => (a.tokens - b.tokens || a.activeMs - b.activeMs || a.lastAt - b.lastAt) > 0

/** the slice that did the most of a task's work; the first of a tie that is still a tie */
const ownerOf = (models: EvalModelSlice[]) => models.reduce((best, m) => (moreWork(m, best) ? m : best))

/** every model key the records name: the primary, every slice's and the one a takeover left */
function keysOf(records: EvalTaskRecord[]): string[] {
  return records.flatMap((r) => [r.primaryKey, ...r.models.map((m) => m.key), ...(r.tookOverFrom !== undefined ? [r.tookOverFrom] : [])])
}

/** a key's harness, its provider when the harness part names one (pi.spark), and its model name */
function splitKey(key: string): { harness: string; provider: string | undefined; name: string } {
  const provider = providerOf(key)
  return { harness: harnessOf(provider), provider: provider.includes('.') ? providerPart(provider) : undefined, name: modelOf(key) }
}

/**
 * How a key is counted: a bare pi/x or opencode/x (the form a key takes when the model's provider is left out) becomes the
 * one provider key the window names for that model (pi.spark/x), so its slices and its takeovers land on the same row. It
 * takes exactly one provider: with none, or with several, the bare key stays, since a guess would credit the wrong provider.
 */
function aliasesOf(records: EvalTaskRecord[]): (key: string) => string {
  const providers = new Map<string, Set<string>>()
  for (const key of keysOf(records)) {
    const parts = splitKey(key)
    if (!parts.provider || !PROVIDER_HARNESSES.includes(parts.harness)) continue
    const id = `${parts.harness}/${parts.name}`
    const named = providers.get(id) ?? new Set<string>()
    named.add(key)
    providers.set(id, named)
  }
  return (key) => {
    const parts = splitKey(key)
    if (parts.provider !== undefined || !PROVIDER_HARNESSES.includes(parts.harness)) return key
    const named = providers.get(`${parts.harness}/${parts.name}`)
    return named?.size === 1 ? ([...named][0] ?? key) : key
  }
}

/** what one finished record says, its keys named as the aliases name them */
function partOf(rec: EvalTaskRecord, aliased: (key: string) => string): Part {
  const ran = new Set<string>()
  let owner: string | null = null
  if (rec.models.length) {
    for (const slice of rec.models) ran.add(aliased(slice.key))
    owner = aliased(ownerOf(rec.models).key)
  } else {
    // a backfilled record has no slices: its primary ran it and owns it, unless a takeover moved it, and then nobody can say who did the work
    const primary = aliased(rec.primaryKey)
    ran.add(primary)
    if (!rec.switched) owner = primary
  }
  // a takeover for a fault blames the model it was taken off, when that model ran in the record. A live record shows that by a
  // slice of it: a task that started on a backup because its primary was full never ran on the primary, so nobody is blamed
  // there and the primary is not counted as having run. A backfilled record has no slices, so its primary is blamed as it was.
  const from = rec.tookOverFrom !== undefined && isFault(rec.tookOverWhy) ? aliased(rec.tookOverFrom) : null
  const left = from !== null && (rec.models.length === 0 || ran.has(from)) ? from : null
  if (left !== null) ran.add(left)
  return { ran: [...ran], owner, left, merged: rec.outcome === 'merged', reviews: rec.reviews, doneAt: rec.doneAt }
}

function tallyOf(map: Map<string, Tally>, name: string): Tally {
  const found = map.get(name)
  if (found) return found
  const t = emptyTally()
  map.set(name, t)
  return t
}

/** counts one record's part into a map of tallies: each name once per record, so a model with two keys in one task is one run */
function countPart(map: Map<string, Tally>, part: Part, name: (key: string) => string): void {
  for (const n of new Set(part.ran.map(name))) {
    const t = tallyOf(map, n)
    t.ran++
    t.lastAt = Math.max(t.lastAt ?? part.doneAt, part.doneAt)
  }
  if (part.owner !== null) {
    const t = tallyOf(map, name(part.owner))
    t.owned++
    if (part.merged) t.merged++
    if (part.reviews > 0) {
      t.roundsSum += part.reviews
      t.roundsN++
    }
  }
  if (part.left !== null) tallyOf(map, name(part.left)).left++
}

function evidenceOf(key: string, model: string, t: Tally): ModelEvidence {
  const merge = wilson(t.merged, t.owned)
  const left = wilson(t.left, t.ran)
  return {
    key,
    model,
    ran: t.ran,
    owned: t.owned,
    merged: t.merged,
    left: t.left,
    rounds: ratio(t.roundsSum, t.roundsN),
    mergeRate: ratio(t.merged, t.owned),
    mergeLow: merge?.low ?? null,
    leftRate: ratio(t.left, t.ran),
    leftHigh: left?.high ?? null,
    lastAt: t.lastAt,
  }
}

/**
 * The evidence over the finished tasks in the window (the last `days`, 14 by default, and the space when one is named). A
 * task is credited to its owner, the model that did most of it, not to the model it started on: a task often ran several
 * models, and a start on a backup often means the first model was full. A takeover counts only against the model it was
 * taken off for a fault of its own, and in a live record only where a slice shows that model ran.
 */
export function modelEvidence(tasks: EvalTaskRecord[], q: EvidenceQuery): Evidence {
  const since = q.now - (q.days ?? WINDOW_DAYS) * DAY
  const window = tasks.filter((t) => t.doneAt >= since && (q.space === undefined || t.space === q.space))
  const aliased = aliasesOf(window)
  const byKey = new Map<string, Tally>()
  const byModel = new Map<string, Tally>()
  for (const rec of window) {
    const part = partOf(rec, aliased)
    countPart(byKey, part, (key) => key)
    countPart(byModel, part, canonicalModel)
  }
  const keyed = new Map<string, ModelEvidence>()
  for (const [key, t] of byKey) keyed.set(key, evidenceOf(key, canonicalModel(key), t))
  const models = new Map<string, ModelEvidence>()
  for (const [model, t] of byModel) models.set(model, evidenceOf(model, model, t))
  return { byKey: keyed, byModel: models }
}
