// The model policy (models.policy): a planner (server/live/model-policy.ts) proposes changes to the tasks' chain, and the
// human applies, dismisses or undoes each proposal (server/live/model-policy-run.ts). This file is what the settings and
// the screen share: the three setting keys and how their text is read, and the words of a proposal, of the chain and of an
// applied change. Pure: it reads no file and changes nothing.
import { TIER_PATTERN, TIERS, type Tier } from './model-tiers.ts'

/** the Settings key of the model policy: off (the default, nothing is proposed) or suggest (proposals, applied by the human only) */
export const POLICY_KEY = 'models.policy'
/** the Settings key of the free models the policy may test and offer: glob patterns on model keys, comma separated */
export const POLICY_ADMIT_KEY = 'models.policy.admit'
/** the Settings key of the tiers of the tasks' chain, in the order the chain should have them */
export const POLICY_ORDER_KEY = 'models.policy.order'
/** the Settings key of testing the free models: off (a model is tested only when the human asks) or on (every free model the admit
 *  patterns name is tested, and offered only when it passes) */
export const POLICY_TEST_KEY = 'models.policy.test'
/** the four keys of the policy: the human's alone to set, since they decide what the tasks' chain may become and which models
 *  are tried on it */
export const POLICY_KEYS = [POLICY_KEY, POLICY_ADMIT_KEY, POLICY_ORDER_KEY, POLICY_TEST_KEY]

/** the values models.policy takes */
export const POLICY_MODES = ['off', 'suggest'] as const
export type PolicyMode = (typeof POLICY_MODES)[number]

/** the values models.policy.test takes */
export const POLICY_TEST_MODES = ['off', 'on'] as const

/** the free models the policy may test and offer when the settings name none: the free ones of OpenCode (its two providers), Command
 *  Code and OpenRouter through pi. Claude Code, Antigravity and the local models are never tested by this default: the operator
 *  places those by hand or by tier, and a pattern added to the setting is what widens it */
export const POLICY_ADMIT_DEFAULT = 'opencode.opencode/*, opencode.opencode-go/*, pi.commandcode/*, pi.openrouter/*'
/** the tiers of the tasks' chain, in the order the policy puts them in */
export const POLICY_ORDER_DEFAULT = 'free, local, mid'

/** the most patterns the admit text holds: a runaway text is refused, as the other lists of the settings are */
const MAX_ADMIT = 50

/** the words for a bad admit text, one line for the refusal and the hint */
export const ADMIT_HINT = 'Write model key patterns, separated by commas: opencode.opencode/*, pi.commandcode/* (* matches any characters), or off.'
/** the words for a bad order text, one line for the refusal and the hint */
export const ORDER_HINT = 'Write the tiers of the tasks chain in order, separated by commas: free, local, mid or top, each one once.'

/**
 * The patterns of the admit text, lowercased, in the order written. Empty and off are none. A pattern has the same characters
 * a tier pattern has, and a pattern given twice is refused, so is an entry past MAX_ADMIT.
 */
export function parseAdmit(text: string): { ok: true; patterns: string[] } | { ok: false; error: string } {
  const raw = text.trim()
  if (!raw || raw.toLowerCase() === 'off') return { ok: true, patterns: [] }
  const patterns: string[] = []
  for (const part of raw.split(',')) {
    const pattern = part.trim().toLowerCase()
    if (!pattern) return { ok: false, error: `An entry is empty. ${ADMIT_HINT}` }
    if (!TIER_PATTERN.test(pattern)) return { ok: false, error: `${part.trim()} is no model pattern. ${ADMIT_HINT}` }
    if (patterns.includes(pattern)) return { ok: false, error: `${pattern} is set twice. ${ADMIT_HINT}` }
    patterns.push(pattern)
  }
  if (patterns.length > MAX_ADMIT) return { ok: false, error: `At most ${MAX_ADMIT} patterns. ${ADMIT_HINT}` }
  return { ok: true, patterns }
}

/** the setting's text for some admit patterns, in the order given: parseAdmit reads it back the same; off for none */
export const formatAdmit = (patterns: string[]): string => (patterns.length ? patterns.join(', ') : 'off')

/**
 * The tiers of the order text, in the order written. At least one is needed (an empty text is refused), each is one of the four
 * tiers and none is given twice: a tier left out of the order is never moved by the policy.
 */
export function parseOrder(text: string): { ok: true; tiers: Tier[] } | { ok: false; error: string } {
  if (!text.trim()) return { ok: false, error: `Write at least one tier. ${ORDER_HINT}` }
  const tiers: Tier[] = []
  for (const part of text.split(',')) {
    const tier = part.trim().toLowerCase()
    if (!tier) return { ok: false, error: `An entry is empty. ${ORDER_HINT}` }
    if (!(TIERS as string[]).includes(tier)) return { ok: false, error: `${part.trim()} is no tier: write free, local, mid or top. ${ORDER_HINT}` }
    if (tiers.includes(tier as Tier)) return { ok: false, error: `${tier} is set twice. ${ORDER_HINT}` }
    tiers.push(tier as Tier)
  }
  return { ok: true, tiers }
}

/** the setting's text for some tiers, in the order given: parseOrder reads it back the same */
export const formatOrder = (tiers: Tier[]): string => tiers.join(', ')

/** where the policy writes a change: the level the tasks' chain, a cap or a list is read from (Everywhere or this machine) */
export type PolicyLevel = 'all' | 'machine'

/** one position of a chain as the settings keep it: an off position has cli 'off' */
export interface ChainEntry {
  cli: string
  model: string
  effort: string
}

/** the kinds of proposal: a model leaves the chain, is kept for review, moves to the end, its cap is lowered or raised, is admitted,
 *  or the chain is reordered */
export type ProposalKind = 'retire' | 'reserve' | 'demote' | 'lower' | 'raise' | 'admit' | 'reorder'

/** one proposal: the whole chain after it, and the caps and lists it writes with it */
export interface Proposal {
  id: string
  kind: ProposalKind
  /** the model it is about (none for a reorder) */
  key?: string
  title: string
  why: string[]
  /** the whole chain after it, same length as the one planned */
  chain: ChainEntry[]
  /** cap entries to write with it; `from` is the cap it replaces, so the words can say so (none for an admit's new cap) */
  caps?: { key: string; cap: number; from?: number }[]
  /** models to add to their CLI's available list with it */
  allow?: { kind: string; model: string }[]
}

/** the id prefix of a chain group: `group:only-free` or `group:balanced` is what apply takes */
export const GROUP_PREFIX = 'group:'

/** the chain groups the planner offers: only free models, or the free models then the local and mid-tier ones */
export type PolicyGroupId = 'only-free' | 'balanced'

/** one chain group: a whole chain made from the models of one group, shown beside the proposals and applied in one go. Its `same`
 *  says it is the chain now, so there is nothing to apply */
export interface PolicyGroup {
  /** what apply takes: 'group:only-free', 'group:balanced' */
  id: string
  group: PolicyGroupId
  title: string
  /** one sentence saying what the group holds */
  about: string
  /** the whole chain it makes, the same length as the chain now */
  chain: ChainEntry[]
  /** the models it brings in and the ones it takes out, in words */
  adds: string[]
  removes: string[]
  caps?: { key: string; cap: number; from?: number }[]
  allow?: { kind: string; model: string }[]
  notes: string[]
  /** the chain it makes is the chain now, and it writes nothing else */
  same: boolean
}

/** whether two chains hold the same entries in the same positions: a proposal that changes only a cap leaves the chain as it is */
export const sameChain = (a: ChainEntry[], b: ChainEntry[]): boolean => a.length === b.length && a.every((e, i) => e.cli === b[i]?.cli && e.model === b[i]?.model && e.effort === b[i]?.effort)

/** one setting a proposal wrote: the value the level held before it (null: the level set none) and the one it holds after */
export interface PolicyWrite {
  key: string
  level: PolicyLevel
  from: string | null
  to: string | null
}

/** one applied proposal, kept until an undo puts its writes back: undone is when it was undone */
export interface PolicyApplied {
  id: string
  at: number
  title: string
  writes: PolicyWrite[]
  undone?: number
}

/** the model tests as the screen counts them: the free models still to test (never tested, or last no answer or unavailable), the
 *  ones that failed, and the ones that passed. Zero while the policy is off */
export interface PolicyTestCounts {
  waiting: number
  passed: number
  failed: number
}

/** the result of one model test (server/live/model-test.ts): pass, fail, unavailable (the provider says the model is not there) or
 *  no-answer (a limit, a timeout: never a failed test) */
export type TestResult = 'pass' | 'fail' | 'unavailable' | 'no-answer'

/** a model's state in the tests' view: waiting for its first test (or for the next one), or the state of its last test */
export type ModelTestState = 'waiting' | 'passed' | 'failed' | 'unavailable' | 'no-answer'

/** one model in the tests' view: its state, and for a tested one when its test ran, how long it took, why, and how many tests the
 *  model has had */
export interface ModelTestRow {
  key: string
  label: string
  state: ModelTestState
  at?: number
  ms?: number
  why?: string
  tries?: number
}

/** the model tests as `shepherdr models test` and the screens read them: whether the queue runs by itself (the policy in suggest mode
 *  and models.policy.test on), the model under test now, one row for each model, and the counts */
export interface ModelTestsView {
  on: boolean
  running?: string
  rows: ModelTestRow[]
  counts: PolicyTestCounts
  at: number
}

/** the policy as the screen reads it: its mode and the level the mode is read from (where a change of the mode is written), the
 *  tasks' chain it plans and the level that chain is read from, the proposals not dismissed, what the plan says of the models it
 *  could not offer, how many proposals were dismissed, and the applied ones */
export interface ModelPolicyView {
  mode: PolicyMode
  /** where models.policy is read on this machine: this machine when it sets the mode itself, else Everywhere. A write of the mode
   *  at the other level would change nothing, since this machine's own value is the one read */
  modeLevel: PolicyLevel
  level: PolicyLevel
  chain: ChainEntry[]
  proposals: Proposal[]
  notes: string[]
  dismissed: number
  /** the chain groups on offer: none while the policy is off */
  groups: PolicyGroup[]
  applied: PolicyApplied[]
  tests: PolicyTestCounts
  at: number
}
