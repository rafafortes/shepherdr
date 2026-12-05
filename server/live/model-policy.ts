// The model policy: the planner that proposes changes to the tasks' chain (a primary and up to ten backups, each a model and
// an effort) from what is known of every model: its CLI's list, its tier, its price or name, its size and the evidence of its
// own finished tasks. It only proposes. The operator applies a proposal or dismisses it, so a rule that is wrong costs a
// click and never a task. Pure: it reads no file and changes nothing; the caller gives it the facts, and every proposal is
// computed against the chain as it was given, so each one can be applied or dismissed on its own.
import type { ChainEntry, Proposal } from '../../shared/model-policy.ts'
import { matchesKey, type Tier } from '../../shared/model-tiers.ts'
import { contextWords } from './model-catalog.ts'
import { type ModelEvidence, wilson } from './model-evidence.ts'

/** one position of the chain with what the planner knows of it: whether the position is on, and the model key it runs (none
 *  for an off position, or one whose model has no key) */
export interface ChainSlot {
  entry: ChainEntry
  on: boolean
  key?: string
}

/** what is known of one model */
export interface PolicyModel {
  key: string
  /** the words a chain entry names it by */
  cli: string
  model: string
  /** its CLI's kind, for its available list */
  kind: string
  label: string
  tier?: Tier
  /** its CLI lists it now; when not, how long ago it left (gone) */
  listed: boolean
  gone?: number
  firstSeen?: number
  free?: 'cost' | 'name'
  context?: number
  /** its CLI's available list covers it */
  allowed: boolean
  /** its own cap entry; null: none */
  cap: number | null
  /** the provider-level cap entry of its provider (every model of it); null: none */
  providerCap: number | null
  /** a cap of 0 the operator wrote keeps it out */
  blocked: boolean
  /** the looks at it over the last seven days (how many times it was checked), and the share of them it was at its cap; null
   *  with no look. A raise needs the model at its cap often enough, not once */
  samples: number
  fullShare: number | null
  evidence?: ModelEvidence
  /** the same model under every key (canonical) */
  evidenceModel?: ModelEvidence
}

/** the rules the planner reads: the tiers in the order a chain should have them, the patterns of the free models it may offer,
 *  the cap a model never run here starts with, the fewest tasks a rate needs, the lowest share it must be taken off at to be
 *  demoted, the most offers in one plan, and the caps: how often a model must sit at its cap to be raised, how little it may
 *  fail to be raised, how much it may fail to be lowered, and the most a raise reaches */
export interface PolicyRules {
  order: Tier[]
  admit: string[]
  trialCap: number
  minRan: number
  leftLow: number
  maxAdmit: number
  /** a raise: the share of the looks at the model that found it at its cap, the fewest looks, and the most its tasks may be taken
   *  off at (at 95 % confidence) */
  raiseFull: number
  raiseSamples: number
  raiseLeftHigh: number
  /** a lower: the least its tasks may be taken off at (at 95 % confidence) */
  lowerLeftLow: number
  /** the most a raise takes a model's cap to */
  maxCap: number
}

export const POLICY_RULES: PolicyRules = {
  order: ['free', 'local', 'mid'],
  admit: ['opencode.opencode/*', 'opencode.opencode-go/*', 'pi.commandcode/*'],
  trialCap: 1,
  minRan: 8,
  leftLow: 0.15,
  maxAdmit: 10,
  raiseFull: 0.3,
  raiseSamples: 30,
  raiseLeftHigh: 0.2,
  lowerLeftLow: 0.1,
  maxCap: 8,
}

export interface PolicyPlan {
  proposals: Proposal[]
  notes: string[]
}

/** a short id for a text: 32-bit FNV-1a in eight lower-case hex digits. A proposal's id is a shell word the operator types after
 *  `shepherdr models plan apply`, so it must be short and free of `>`; the same text gives the same id, another text another one */
function shortHash(text: string): string {
  let h = 0x811c9dc5
  for (const byte of new TextEncoder().encode(text)) h = Math.imul(h ^ byte, 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}

/** the entry an empty position holds: the settings' off */
const OFF: ChainEntry = { cli: 'off', model: 'default', effort: 'default' }

const DAY = 86_400_000
/** the most keys a note names, so a long list stays one line */
const NAMED = 5

/** how long ago a moment was, in the words a plan shows: today, 1 day ago or N days ago */
function agoWords(now: number, then: number): string {
  const days = Math.max(0, Math.floor((now - then) / DAY))
  if (days === 0) return 'today'
  return days === 1 ? '1 day ago' : `${days} days ago`
}

/** a share as a whole percentage, the way the plan words it */
const pct = (share: number): number => Math.round(share * 100)

/** a position's name in the words of a plan: its model key, or its entry when the model has no key */
const nameOf = (slot: ChainSlot): string => slot.key ?? `${slot.entry.cli}/${slot.entry.model}`

/** the chain without one position: the on entries that stay, in order, then off entries up to the same length, so the
 *  positions after it move up and the length never changes */
function compacted(chain: ChainSlot[], drop: number): ChainEntry[] {
  const kept = chain.flatMap((s, i) => (s.on && i !== drop ? [s.entry] : []))
  return [...kept, ...Array.from({ length: chain.length - kept.length }, () => ({ ...OFF }))]
}

/** the chain with the entries of some positions put in other positions: values[k] goes to positions[k], and every other
 *  position keeps its entry, so an off position stays where it is */
function placed(chain: ChainSlot[], positions: number[], values: number[]): ChainEntry[] {
  const out = chain.map((s) => s.entry)
  positions.forEach((p, k) => {
    out[p] = chain[values[k]].entry
  })
  return out
}

/** the chain with a new entry where a free model belongs, and the last off position taken out so the length does not change:
 *  right after the last on position that is free, or at position 1 when none is, so an untried model is never the primary */
function admitted(chain: ChainSlot[], m: PolicyModel, tierAt: (i: number) => Tier | undefined): ChainEntry[] {
  const freeOn = chain.flatMap((s, i) => (s.on && tierAt(i) === 'free' ? [i] : []))
  const first = chain.findIndex((s) => s.on)
  const off = chain.findLastIndex((s) => !s.on)
  const at = freeOn.length ? Math.max(...freeOn) + 1 : Math.max(1, first + 1)
  const out = chain.map((s) => s.entry)
  out.splice(at, 0, { cli: m.cli, model: m.model, effort: 'default' })
  out.splice(off + (at <= off ? 1 : 0), 1)
  return out
}

/** the order the free models are offered in: the newest first (unknown last), then by key */
function newestFirst(a: PolicyModel, b: PolicyModel): number {
  const fa = a.firstSeen
  const fb = b.firstSeen
  if (fa !== undefined && fb !== undefined && fa !== fb) return fb - fa
  if (fa !== fb && (fa === undefined || fb === undefined)) return fa === undefined ? 1 : -1
  return Number(a.key > b.key) - Number(a.key < b.key)
}

/** the keys of the first few models, for a note */
const keysOf = (models: PolicyModel[]): string =>
  models
    .slice(0, NAMED)
    .map((m) => m.key)
    .join(', ')

/**
 * The proposals for a chain and what is known of its models, in the order of their kinds: retire, reserve, demote, lower, raise,
 * admit, reorder. The chain's length never changes: a removed position is refilled by the entries after it, and an empty one ends
 * the chain. A plan with no model, no chain or no on position is empty.
 */
export function planModels(input: { now: number; chain: ChainSlot[]; models: PolicyModel[]; rules: PolicyRules }): PolicyPlan {
  const { now, chain, models, rules } = input
  const onSlots = chain.flatMap((s, i) => (s.on ? [i] : []))
  if (!models.length || !onSlots.length) return { proposals: [], notes: [] }
  const byKey = new Map(models.map((m) => [m.key, m]))
  const modelAt = (i: number): PolicyModel | undefined => {
    const key = chain[i].key
    return key === undefined ? undefined : byKey.get(key)
  }
  const tierAt = (i: number): Tier | undefined => modelAt(i)?.tier
  const labelAt = (i: number): string => modelAt(i)?.label ?? nameOf(chain[i])
  const single = onSlots.length === 1
  const lastOn = onSlots[onSlots.length - 1]
  const proposals: Proposal[] = []
  const notes: string[] = []
  const retired = new Set<string>()
  const reserved = new Set<string>()
  const demoted = new Set<string>()

  // a model that left its CLI's list is taken out, unless it is the only one the chain runs. A model in two slots is proposed once,
  // for its first slot: each kind below skips a model an earlier slot already gave it
  for (const i of onSlots) {
    const m = modelAt(i)
    if (!m || m.listed || single || retired.has(m.key)) continue
    retired.add(m.key)
    const why = m.gone === undefined ? "It is not in its CLI's list." : `It left its CLI's list ${agoWords(now, m.gone)}.`
    proposals.push({ id: `retire:${m.key}`, kind: 'retire', key: m.key, title: `Take ${m.label} out of the tasks' chain`, why: [why], chain: compacted(chain, i) })
  }

  // a top-tier model is kept for review and coordination, not spent on work a cheaper model does
  for (const i of onSlots) {
    const m = modelAt(i)
    if (m?.tier !== 'top' || single || retired.has(m.key) || reserved.has(m.key)) continue
    reserved.add(m.key)
    proposals.push({
      id: `reserve:${m.key}`,
      kind: 'reserve',
      key: m.key,
      title: `Keep ${m.label} for review and coordination`,
      why: ["It is a top-tier model, and the tasks' chain spends it on work a cheaper model does."],
      chain: compacted(chain, i),
    })
  }

  // a model taken off for a fault of its own often enough moves to the end, where a task reaches it last
  for (const i of onSlots) {
    const m = modelAt(i)
    const e = m?.evidence
    if (!m || !e || i === lastOn || retired.has(m.key) || reserved.has(m.key) || demoted.has(m.key) || e.ran < rules.minRan) continue
    const w = wilson(e.left, e.ran)
    if (!w || w.low < rules.leftLow) continue
    const others = onSlots.filter((j) => j !== i)
    demoted.add(m.key)
    proposals.push({
      id: `demote:${m.key}`,
      kind: 'demote',
      key: m.key,
      title: `Move ${m.label} to the end of the tasks' chain`,
      why: [`It was taken off ${e.left} of ${e.ran} tasks for a fault of its own (${pct(e.left / e.ran)} %; at least ${pct(w.low)} % at 95 % confidence).`],
      chain: placed(chain, onSlots, [...others, i]),
    })
  }

  // a model taken off for a fault of its own often enough runs fewer at once, so fewer tasks are cut off while it fails. A model in
  // two slots is one model: its cap is proposed once, and every rule about a model reads the model, not the slot
  const lowered = new Set<string>()
  const raised = new Set<string>()
  for (const i of onSlots) {
    const m = modelAt(i)
    const e = m?.evidence
    if (!m || !e || m.cap === null || m.cap < 2 || lowered.has(m.key) || retired.has(m.key) || reserved.has(m.key) || e.ran < rules.minRan) continue
    const w = wilson(e.left, e.ran)
    if (!w || w.low < rules.lowerLeftLow) continue
    lowered.add(m.key)
    const to = Math.max(1, Math.floor(m.cap / 2))
    proposals.push({
      id: `lower:${m.key}`,
      kind: 'lower',
      key: m.key,
      title: `Lower ${m.label}'s cap from ${m.cap} to ${to}`,
      why: [
        `It was taken off ${e.left} of ${e.ran} tasks for a fault of its own (${pct(e.left / e.ran)} %; at least ${pct(w.low)} % at 95 % confidence).`,
        'Fewer at once means fewer tasks cut off while it fails.',
      ],
      chain: chain.map((s) => s.entry),
      caps: [{ key: m.key, cap: to, from: m.cap }],
    })
  }

  // a model that sits at its cap often and fails for its own fault rarely gets room: its cap doubles, up to the rules' most and its
  // provider's total, which a model's own cap may never pass. A local model's cap is its machine's limit, so it is never raised
  for (const i of onSlots) {
    const m = modelAt(i)
    const e = m?.evidence
    if (!m || !e || m.cap === null || m.cap < 1 || m.blocked || m.tier === 'local' || raised.has(m.key) || lowered.has(m.key) || demoted.has(m.key)) continue
    if (retired.has(m.key) || reserved.has(m.key) || m.samples < rules.raiseSamples || m.fullShare === null || m.fullShare < rules.raiseFull || e.ran < rules.minRan) continue
    const w = wilson(e.left, e.ran)
    if (!w || w.high > rules.raiseLeftHigh) continue
    const to = Math.min(m.cap * 2, rules.maxCap, m.providerCap ?? Infinity)
    if (to <= m.cap) continue
    raised.add(m.key)
    const why = [
      `It was at its cap in ${pct(m.fullShare)} % of the last 7 days' checks.`,
      `It ran ${e.ran} tasks and was taken off ${e.left} for a fault of its own (at most ${pct(w.high)} % at 95 % confidence).`,
    ]
    // the provider's total is the reason only when it is below both the doubling and the rules' most
    if (m.providerCap !== null && m.providerCap < Math.min(m.cap * 2, rules.maxCap)) why.push(`Its provider allows ${m.providerCap} at once.`)
    proposals.push({
      id: `raise:${m.key}`,
      kind: 'raise',
      key: m.key,
      title: `Raise ${m.label}'s cap from ${m.cap} to ${to}`,
      why,
      chain: chain.map((s) => s.entry),
      caps: [{ key: m.key, cap: to, from: m.cap }],
    })
  }

  // a free model the CLI lists and the chain does not run yet is offered, when the chain has an off position to put it in
  const inChain = new Set(chain.flatMap((s) => (s.key === undefined ? [] : [s.key])))
  const free = models.filter((m) => m.tier === 'free' && m.listed && !m.blocked && !inChain.has(m.key) && rules.admit.some((p) => matchesKey(p, m.key))).sort(newestFirst)
  if (!chain.some((s) => !s.on)) {
    if (free.length) notes.push(`${free.length} ${free.length === 1 ? 'free model is' : 'free models are'} not in the tasks' chain, which is full: ${keysOf(free)}.`)
  } else {
    for (const m of free.slice(0, rules.maxAdmit)) {
      const why: string[] = []
      if (m.free === 'cost') why.push('It is free by its price.')
      if (m.free === 'name') why.push('It is free by its name.')
      if (m.context !== undefined) why.push(`Its context is ${contextWords(m.context)}.`)
      if (m.firstSeen !== undefined) why.push(`It was first seen ${agoWords(now, m.firstSeen)}.`)
      const ev = m.evidenceModel
      if (ev && ev.owned > 0) {
        why.push(`The same model ran ${ev.ran} tasks here and merged ${pct(ev.merged / ev.owned)} % of the ${ev.owned} it did most of.`)
        // the share alone flatters a model whose tasks took many review rounds, so the rounds are said beside it
        if (ev.rounds !== null) why.push(`Its tasks took ${ev.rounds.toFixed(1)} review rounds on average.`)
      } else why.push(`It never ran here, so it starts with at most ${rules.trialCap} at once.`)
      const proposal: Proposal = { id: `admit:${m.key}`, kind: 'admit', key: m.key, title: `Try ${m.label}, a free model`, why, chain: admitted(chain, m, tierAt) }
      if (m.cap === null) proposal.caps = [{ key: m.key, cap: rules.trialCap }]
      if (!m.allowed) proposal.allow = [{ kind: m.kind, model: m.model }]
      proposals.push(proposal)
    }
    const rest = free.slice(rules.maxAdmit)
    if (rest.length) notes.push(`${rest.length} more ${rest.length === 1 ? 'free model is' : 'free models are'} not offered yet: ${keysOf(rest)}.`)
  }

  // the positions that hold a tier of the order are filled in the order's sequence, stably; every other position keeps its place
  const rankOf = (i: number): number => {
    const tier = tierAt(i)
    return tier === undefined ? -1 : rules.order.indexOf(tier)
  }
  const movers = onSlots.filter((i) => rankOf(i) >= 0)
  const sorted = [...movers].sort((a, b) => rankOf(a) - rankOf(b))
  if (sorted.some((i, k) => i !== movers[k])) {
    // from[p] is the position whose entry ends up at p
    const from = chain.map((_, i) => i)
    movers.forEach((p, k) => {
      from[p] = sorted[k]
    })
    const moves: string[] = []
    const tierWords = (i: number): string => tierAt(i) ?? 'no tier'
    onSlots.forEach((p, rank) => {
      const was = onSlots.indexOf(from[p])
      if (was <= rank) return
      const before = onSlots[was - 1]
      moves.push(`${labelAt(from[p])} (${tierWords(from[p])}) moves ahead of ${labelAt(before)} (${tierWords(before)}).`)
    })
    const newOn = onSlots.map((p) => nameOf(chain[from[p]]))
    proposals.push({
      id: `reorder:${shortHash(newOn.join('>'))}`,
      kind: 'reorder',
      title: "Put the tasks' chain in tier order",
      why: [`The order is ${rules.order.join(', ')}.`, ...moves.slice(0, NAMED)],
      chain: placed(chain, movers, sorted),
    })
  }

  return { proposals, notes }
}
