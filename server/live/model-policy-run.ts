// The model policy's run: the planner (model-policy.ts) given this machine's settings, its model catalog and its finished
// tasks, and the proposals the human applies, dismisses or undoes. Suggest only proposes: with the policy off nothing is
// planned, applied or kept, and an applied proposal is one write of the settings (all of it or none) that keeps an undo point.
// An undo puts back each value the apply replaced, and only where it still reads as the apply left it. Kept in
// model-policy.json in Shepherdr's home; a world of its own (the demo's) keeps it in memory.
import { patternOf } from '../../shared/available-models.ts'
import type { ModelCatalogView } from '../../shared/model-catalog.ts'
import { blockInLevel, CAP_KEY, providerOfKey, withEntry } from '../../shared/model-caps.ts'
import {
  type ChainEntry,
  GROUP_PREFIX,
  type ModelPolicyView,
  type PolicyApplied,
  type PolicyGroup,
  type PolicyLevel,
  type PolicyMode,
  type PolicyTestCounts,
  POLICY_ADMIT_KEY,
  POLICY_KEY,
  POLICY_ORDER_KEY,
  POLICY_TEST_KEY,
  type PolicyWrite,
  type Proposal,
  parseAdmit,
  parseOrder,
  sameChain,
} from '../../shared/model-policy.ts'
import { tierOf } from '../../shared/model-tiers.ts'
import { home, readJson, writeJson } from '../store.ts'
import type { EvalTaskRecord } from './eval-ledger.ts'
import { canonicalModel, type Evidence, modelEvidence } from './model-evidence.ts'
import { type ChainSlot, type PolicyModel, type PolicyRules, planGroups, planModels, POLICY_RULES, testCounts, testQueue } from './model-policy.ts'
import { excludedKey, scopeKeyOf } from './models.ts'
import { isLocal, keyOf } from './models-summary.ts'
import type { TestRecord } from './model-tests.ts'
import { ownAt } from './profiles.ts'
import { CLI_NAME, kindOf, roleKeys, type Settings } from './settings.ts'
import { dayOf } from './usage-ledger.ts'

const DAY = 86_400_000
/** the most applied proposals kept: an undo reaches back through them, the newest last */
const APPLIED_KEEP = 50
/** how long a dismissed proposal stays out of the plan */
export const DISMISS_DAYS = 30
/** how long a proposal the chat was told of is remembered once it has left the plan: a proposal back after that is news again */
const TOLD_DAYS = 30
/** how many applied proposals `shepherdr models plan` lists */
const APPLIED_SHOWN = 5
/** how many titles the card for new proposals names before it says how many more there are */
const NEWS_TITLES = 3
/** how many days of looks at a model's cap the file keeps: a day older than this is dropped when the file is written */
const LOOK_KEEP_DAYS = 14
/** how many days of looks the planner reads for a raise: the last seven, today included */
const LOOK_READ_DAYS = 7

/** the looks at the models with a cap of their own, by model key and by day number (a UTC day, as `Math.floor(now / DAY)`): how
 *  many times each was looked at, and how many of those it was at its cap */
type Looks = Record<string, Record<string, { seen: number; full: number }>>

/** the day number a moment falls in: the key its looks are kept under */
const dayNumber = (t: number): number => Math.floor(t / DAY)

/** a model's looks over the last LOOK_READ_DAYS days: how many there were, and the share of them it was at its cap (null with none).
 *  The looks are kept under the lower-case key a cap pattern has, as a model's key may hold capitals */
function demandOf(looks: Looks, key: string, now: number): { samples: number; fullShare: number | null } {
  const today = dayNumber(now)
  let seen = 0
  let full = 0
  for (const [day, look] of Object.entries(looks[key.toLowerCase()] ?? {})) {
    const age = today - Number(day)
    if (age < 0 || age >= LOOK_READ_DAYS) continue
    seen += look.seen
    full += look.full
  }
  return { samples: seen, fullShare: seen ? full / seen : null }
}

/** the looks without the days older than LOOK_KEEP_DAYS, and without a model none of whose days is left */
function pruned(looks: Looks, today: number): Looks {
  return Object.fromEntries(
    Object.entries(looks).flatMap(([key, days]) => {
      const kept = Object.entries(days).filter(([day]) => today - Number(day) <= LOOK_KEEP_DAYS)
      return kept.length ? [[key, Object.fromEntries(kept)]] : []
    }),
  )
}

/** what a worker answers: the policy is kept and run on the main machine only */
export const POLICY_ON_MAIN = 'The model policy runs on the main machine.'
const OFF = 'The model policy is off.'
const STALE = 'That proposal no longer holds: the settings or the model lists changed. Look at the plan again.'
const NOT_PLANNED = 'There is no such proposal now: look at the plan again.'
const NOTHING_TO_UNDO = 'Nothing to undo: no applied proposal of that id is left.'
const CHANGED = 'Its settings changed since it was applied: change them by hand.'
const SAME_CHAIN = 'That is the chain now: nothing to apply.'
const NOT_DISMISSED = 'A group is not dismissed: it is one of the chains on offer, and applying nothing leaves the chain as it is.'

/** the test counts of a policy that plans nothing: none of the models is queued */
const NO_TESTS: PolicyTestCounts = { waiting: 0, passed: 0, failed: 0 }

/** the view of a policy that is off, or kept on the main machine: nothing is planned, and the chain is not read */
export const offView = (now: number): ModelPolicyView => ({
  mode: 'off',
  modeLevel: 'all',
  level: 'all',
  chain: [],
  proposals: [],
  notes: [],
  dismissed: 0,
  groups: [],
  applied: [],
  tests: NO_TESTS,
  at: now,
})

interface PolicyFile {
  /** when each dismissed proposal was dismissed, by its id */
  dismissed: Record<string, number>
  applied: PolicyApplied[]
  /** when the chat was told of each proposal, by its id: a proposal is said once while it stays in the plan */
  told: Record<string, number>
  /** how often each model with a cap of its own was at it, by day (sample) */
  load: Looks
}

/** model-policy.json: the dismissed proposals, the applied ones, the proposals the chat was told of and the looks at the caps */
export class PolicyStore {
  f: PolicyFile
  private dir: string | null

  constructor(memory = false) {
    this.dir = memory ? null : home()
    const raw = this.dir ? readJson<Partial<PolicyFile>>('model-policy.json', {}, this.dir) : {}
    this.f = { dismissed: raw.dismissed ?? {}, applied: Array.isArray(raw.applied) ? raw.applied : [], told: raw.told ?? {}, load: raw.load ?? {} }
  }

  save() {
    if (this.dir) writeJson('model-policy.json', this.f, this.dir)
  }
}

/** what the plan reads: this machine's settings, the catalog at the time, the finished tasks, the test results by model key, and the
 *  spaces the settings name */
interface PolicySite {
  settings: Settings
  catalog: ModelCatalogView
  tasks: EvalTaskRecord[]
  tests: Record<string, TestRecord>
  spaces: { key: string; name: string }[]
}

/** the mode the settings give this machine: suggest when it reads so, else off */
const modeOf = (s: Settings): PolicyMode => (s.pick(POLICY_KEY, 'machine').value.trim().toLowerCase() === 'suggest' ? 'suggest' : 'off')

/** whether the server runs the queue of model tests by itself on this machine: the policy in suggest mode (its admit patterns are the
 *  queue) and models.policy.test on. A test the human asks for runs either way */
export const testsOn = (s: Settings): boolean => modeOf(s) === 'suggest' && s.pick(POLICY_TEST_KEY, 'machine').value.trim().toLowerCase() === 'on'

/** the level a key is read and written at: this machine's own when it sets the key, else Everywhere's */
const levelOf = (s: Settings, key: string): PolicyLevel => (s.pick(key, 'machine').from === 'machine' ? 'machine' : 'all')

/** the planner's rules as the settings give them: the tiers in their order, and the free models it may offer (none while the
 *  policy is off, or when the text can't be read) */
function rulesOf(s: Settings): PolicyRules {
  const admit = parseAdmit(s.pick(POLICY_ADMIT_KEY, 'machine').value)
  const order = parseOrder(s.pick(POLICY_ORDER_KEY, 'machine').value)
  return { ...POLICY_RULES, order: order.ok ? order.tiers : POLICY_RULES.order, admit: admit.ok && modeOf(s) === 'suggest' ? admit.patterns : [] }
}

/** the level the tasks' chain is read and written at: this machine's own when it sets any key of the chain itself, so that every
 *  key reads as this machine reads it and a write is not shadowed; Everywhere's otherwise */
const chainLevelOf = (s: Settings): PolicyLevel => (roleKeys('task').some((k) => s.pick(k, 'machine').from === 'machine') ? 'machine' : 'all')

/** the tasks' chain as this machine reads it, and the level it is read from */
function chainOf(s: Settings): { level: PolicyLevel; chain: ChainEntry[] } {
  const level = chainLevelOf(s)
  return { level, chain: s.chainAt('task', level) }
}

/** the chain's positions as the planner reads them: a position whose CLI names a kind is on, and it runs that kind's key */
function slotsOf(chain: ChainEntry[]): ChainSlot[] {
  return chain.map((entry) => {
    const kind = kindOf(entry.cli)
    return kind ? { entry, on: true, key: keyOf(kind, entry.model) } : { entry, on: false }
  })
}

/** the word a chain entry names a kind by: the settings keep a CLI by its name (Claude Code, pi), not by its kind */
const cliWordOf = (kind: string): string => CLI_NAME[kind] ?? kind

/** a chain position's model in words: a CLI's own default is named for its CLI, since `default` alone does not say whose it is */
const modelWordsOf = (cli: string, kind: string, model: string): string => (model.trim().toLowerCase() === 'default' ? `${CLI_NAME[kind] ?? cli}'s default model` : model)

/** a key's evidence, and its model's under every key (the same model served by another provider, or as a free offer) */
const evidenceOf = (key: string, ev: Evidence) => ({ evidence: ev.byKey.get(key), evidenceModel: ev.byModel.get(canonicalModel(key)) })

/** what is known of each model the planner may touch: every model the catalog keeps, then each model a position runs that the
 *  catalog does not hold (an extra account, a model named by hand). Those are listed, since what the catalog does not know is
 *  never retired, and they have no cap of their own */
function modelsOf(site: PolicySite, slots: ChainSlot[], ev: Evidence, looks: Looks, now: number): PolicyModel[] {
  const s = site.settings
  const caps = s.maxAtOnce()
  const tiers = s.tiers()
  const capOf = (key: string) => caps.find((e) => e.pattern === key.toLowerCase())?.max ?? null
  // a provider's entry holds every model of it: only a pattern with no "/" is one
  const providerCapOf = (key: string) => caps.find((e) => !e.pattern.includes('/') && e.pattern === providerOfKey(key.toLowerCase()))?.max ?? null
  // the last result of a model's test, by its lower-case key (the records are kept so)
  const testOf = (key: string) => site.tests[key.toLowerCase()]?.result
  const known = site.catalog.entries.map(
    (row): PolicyModel => ({
      key: row.key,
      cli: cliWordOf(row.kind),
      model: row.id,
      kind: row.kind,
      label: row.label,
      tier: row.tier,
      listed: row.gone === undefined,
      gone: row.gone,
      firstSeen: row.firstSeen,
      free: row.free,
      context: row.meta?.context,
      tools: row.meta?.tools,
      allowed: !excludedKey(row.key),
      cap: capOf(row.key),
      providerCap: providerCapOf(row.key),
      blocked: blockInLevel(caps, row.key) !== undefined,
      ...demandOf(looks, row.key, now),
      ...evidenceOf(row.key, ev),
      test: testOf(row.key),
    }),
  )
  const kept = new Set(known.map((m) => m.key))
  const extra: PolicyModel[] = []
  for (const slot of slots) {
    if (!slot.on || slot.key === undefined || kept.has(slot.key)) continue
    const key = slot.key
    kept.add(key)
    const kind = kindOf(slot.entry.cli) ?? slot.entry.cli
    extra.push({
      key,
      cli: slot.entry.cli,
      model: slot.entry.model,
      kind,
      label: modelWordsOf(slot.entry.cli, kind, slot.entry.model),
      tier: tierOf(key, { local: isLocal(providerOfKey(key)) }, tiers),
      listed: true,
      allowed: true,
      cap: null,
      providerCap: providerCapOf(key),
      blocked: false,
      ...demandOf(looks, key, now),
      ...evidenceOf(key, ev),
      test: testOf(key),
    })
  }
  return [...known, ...extra]
}

/** what the planner reads at a time: this machine's tasks' chain, its models and the rules (the plan and the groups both read it) */
function inputsOf(site: PolicySite, now: number, looks: Looks) {
  const s = site.settings
  const slots = slotsOf(chainOf(s).chain)
  return { now, chain: slots, models: modelsOf(site, slots, modelEvidence(site.tasks, { now }), looks, now), rules: rulesOf(s) }
}

/** the plan of this machine's tasks' chain now: the proposals and the notes the planner makes (none while the policy is off) */
const planOf = (site: PolicySite, now: number, looks: Looks) => planModels(inputsOf(site, now, looks))

/** one value a proposal writes: the key, the value and the level it is written at */
interface Wanted {
  key: string
  value: string
  level: PolicyLevel
}

/** the writes that make a proposal or a group hold: its chain at the level the chain is read from, its cap and its list. Only a value
 *  that reads differently now is written, so an apply never writes what the settings already say */
function writesOf(s: Settings, p: Pick<Proposal, 'chain' | 'caps' | 'allow'>): Wanted[] {
  const chainLevel = chainLevelOf(s)
  const out: Wanted[] = s.chainWrites('task', p.chain, chainLevel).map((w) => ({ key: w.key, value: w.value, level: chainLevel }))
  if (p.caps?.length) {
    const level = levelOf(s, CAP_KEY)
    out.push({ key: CAP_KEY, value: p.caps.reduce((text, c) => withEntry(text, c.key.toLowerCase(), c.cap), s.pick(CAP_KEY, level).value), level })
  }
  // the planner offers a model only where its CLI's list leaves it out, so the pattern is added: a list that says none is replaced
  // by it, any other list gets it appended. An empty or all list covers every model and is left alone
  for (const a of p.allow ?? []) {
    const key = scopeKeyOf(a.kind)
    const level = levelOf(s, key)
    const text = s.pick(key, level).value.trim()
    if (!text || text.toLowerCase() === 'all') continue
    out.push({ key, value: text.toLowerCase() === 'none' ? patternOf(a.model) : `${text}, ${patternOf(a.model)}`, level })
  }
  return out.filter((w) => s.pick(w.key, w.level).value !== w.value)
}

/** the note for the spaces that set a key of the tasks' chain themselves: this plan reads and writes this machine's chain only, so
 *  their chains are not reached. One note names up to five of them; none when no space sets one */
const SPACES_NAMED = 5
function spacesNote(site: PolicySite): string[] {
  const s = site.settings
  const keys = roleKeys('task')
  const named = site.spaces.filter((sp) => keys.some((k) => s.pick(k, { space: sp.key }).from === 'space')).map((sp) => sp.name)
  if (!named.length) return []
  const shown = named.slice(0, SPACES_NAMED)
  const rest = named.length - shown.length
  const names = rest ? [...shown, `${rest} more`] : shown
  const list = names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return [named.length === 1 ? `${list} sets its own tasks' chain, which this plan does not reach.` : `${list} set their own tasks' chain, which this plan does not reach.`]
}

/** the policy: its view, and the apply, dismiss and undo of its proposals. `written` is told each key an apply or an undo wrote */
export class ModelPolicy {
  constructor(
    private store: PolicyStore,
    /** what the plan reads at a time: this machine's settings, the catalog as it is then and the finished tasks */
    private site: (now: number) => PolicySite,
    /** the caller's own follow-up for the keys a write changed (the settings' follow-up, the snapshot) */
    private written: (keys: string[]) => void,
  ) {}

  /** the policy as the screen reads it. Off: the chain and the applied proposals only; suggest: the proposals not dismissed too */
  view(now: number): ModelPolicyView {
    const site = this.site(now)
    const s = site.settings
    const { level, chain } = chainOf(s)
    const modeLevel = levelOf(s, POLICY_KEY)
    const applied = this.store.f.applied.map((a) => ({ ...a }))
    if (modeOf(s) === 'off') return { mode: 'off', modeLevel, level, chain, proposals: [], notes: [], dismissed: 0, groups: [], applied, tests: NO_TESTS, at: now }
    const input = inputsOf(site, now, this.store.f.load)
    const plan = planModels(input)
    const hidden = this.hidden(now)
    const proposals = plan.proposals.filter((p) => !hidden.has(p.id))
    return {
      mode: 'suggest',
      modeLevel,
      level,
      chain,
      proposals,
      notes: [...plan.notes, ...spacesNote(site)],
      dismissed: plan.proposals.length - proposals.length,
      groups: planGroups(input),
      applied,
      tests: testCounts(input),
      at: now,
    }
  }

  /** the free models a model test is worth running for now, in the order to run them (model-policy.ts testQueue). Nothing while the
   *  policy is off, since its rules admit no model then. Whether one is due is the test store's to say */
  testCandidates(now: number): PolicyModel[] {
    return testQueue(inputsOf(this.site(now), now, this.store.f.load))
  }

  /** looks at each model with a cap of its own above 0 (models.maxAtOnce): once per call, and a look is counted at the cap when the
   *  runs of that model reach it. The planner raises a cap only for a model that sits at it often, so this is the demand it reads.
   *  Suggest mode only, and the file is written once, when there was a model to look at. A look is a count, never a run's text */
  sample(now: number, running: string[]): void {
    const s = this.site(now).settings
    if (modeOf(s) !== 'suggest') return
    const own = s.maxAtOnce().filter((e) => e.pattern.includes('/') && e.max > 0)
    if (!own.length) return
    const runs = new Map<string, number>()
    for (const key of running) runs.set(key.toLowerCase(), (runs.get(key.toLowerCase()) ?? 0) + 1)
    const today = dayNumber(now)
    const looks = this.store.f.load
    for (const { pattern, max } of own) {
      const days = looks[pattern] ?? {}
      const day = days[String(today)] ?? { seen: 0, full: 0 }
      day.seen++
      if ((runs.get(pattern) ?? 0) >= max) day.full++
      days[String(today)] = day
      looks[pattern] = days
    }
    this.store.f.load = pruned(looks, today)
    this.store.save()
  }

  /** the proposals the chat was not told of yet, not dismissed, marked as told now: the policy's news, said once. A proposal that
   *  left the plan is forgotten after TOLD_DAYS, so it is news again when it comes back. Nothing while the policy is off */
  fresh(now: number): Proposal[] {
    const site = this.site(now)
    if (modeOf(site.settings) === 'off') return []
    const planned = planOf(site, now, this.store.f.load).proposals
    const hidden = this.hidden(now)
    const f = this.store.f
    const news = planned.filter((p) => !hidden.has(p.id) && !Object.hasOwn(f.told, p.id))
    const ids = new Set(planned.map((p) => p.id))
    const told = Object.fromEntries(Object.entries(f.told).filter(([id, at]) => ids.has(id) || now - at < TOLD_DAYS * DAY))
    const forgotten = Object.keys(f.told).length - Object.keys(told).length
    for (const p of news) told[p.id] = now
    f.told = told
    if (news.length || forgotten) this.store.save()
    return news
  }

  /** applies a proposal of the plan, or a chain group (`group:` ids), in suggest mode only: its chain, its cap and its list in one write
   *  of the settings, all of it or none. The values it replaces are kept as an undo point */
  apply(id: string, now: number): { ok: true; applied: PolicyApplied } | { ok: false; error: string } {
    const site = this.site(now)
    const s = site.settings
    if (modeOf(s) === 'off') return { ok: false, error: OFF }
    const hidden = this.hidden(now)
    const input = inputsOf(site, now, this.store.f.load)
    let target: Pick<Proposal, 'title' | 'chain' | 'caps' | 'allow'> | undefined
    if (id.startsWith(GROUP_PREFIX)) {
      const g: PolicyGroup | undefined = planGroups(input).find((x) => x.id === id)
      if (!g) return { ok: false, error: STALE }
      if (g.same) return { ok: false, error: SAME_CHAIN }
      target = { ...g, title: `Tasks' chain: ${g.title}` }
    } else target = planModels(input).proposals.find((x) => x.id === id && !hidden.has(x.id))
    if (!target) return { ok: false, error: STALE }
    const before = writesOf(s, target).map((w) => ({ ...w, from: ownAt(s, w.key, w.level) }))
    const r = s.setMany(before.map(({ key, value, level }) => ({ key, value, level })))
    if (!r.ok) return { ok: false, error: r.error ?? 'Nothing was applied.' }
    const writes: PolicyWrite[] = before.map(({ key, level, from }) => ({ key, level, from, to: ownAt(s, key, level) }))
    const applied: PolicyApplied = { id, at: now, title: target.title, writes }
    this.store.f.applied = [...this.store.f.applied, applied].slice(-APPLIED_KEEP)
    this.store.save()
    this.written([...new Set(writes.map((w) => w.key))])
    return { ok: true, applied }
  }

  /** keeps a proposal of the plan out of the plan for DISMISS_DAYS. A group is never dismissed: it is refused, as it is not a proposal */
  dismiss(id: string, now: number): { ok: boolean; error?: string } {
    if (id.startsWith(GROUP_PREFIX)) return { ok: false, error: NOT_DISMISSED }
    const site = this.site(now)
    const planned = modeOf(site.settings) === 'suggest' && planOf(site, now, this.store.f.load).proposals.some((p) => p.id === id)
    if (!planned) return { ok: false, error: NOT_PLANNED }
    const f = this.store.f
    f.dismissed = { ...Object.fromEntries(Object.entries(f.dismissed).filter(([, at]) => now - at < DISMISS_DAYS * DAY)), [id]: now }
    this.store.save()
    return { ok: true }
  }

  /** puts back what the latest applied proposal of the id replaced, where each value still reads as the apply left it. A value
   *  changed since is not put back: the undo is refused, and says so */
  undo(id: string, now: number): { ok: boolean; error?: string } {
    const rec = [...this.store.f.applied].reverse().find((a) => a.id === id && a.undone === undefined)
    if (!rec) return { ok: false, error: NOTHING_TO_UNDO }
    const s = this.site(now).settings
    if (rec.writes.some((w) => ownAt(s, w.key, w.level) !== w.to)) return { ok: false, error: CHANGED }
    const r = s.setMany(rec.writes.map((w) => ({ key: w.key, value: w.from, level: w.level })))
    if (!r.ok) return { ok: false, error: r.error }
    rec.undone = now
    this.store.save()
    this.written([...new Set(rec.writes.map((w) => w.key))])
    return { ok: true }
  }

  /** the ids dismissed within the last DISMISS_DAYS days */
  private hidden(now: number): Set<string> {
    return new Set(
      Object.entries(this.store.f.dismissed)
        .filter(([, at]) => now - at < DISMISS_DAYS * DAY)
        .map(([id]) => id),
    )
  }
}

/** the answer to one of the three writes the screen makes: whether it held, why not, and the view after it */
export function policyAnswer(
  policy: ModelPolicy,
  a: { type: 'model-policy-apply' | 'model-policy-dismiss' | 'model-policy-undo'; id: string },
  now: number,
): { ok: boolean; error?: string; policy: ModelPolicyView } {
  const r = a.type === 'model-policy-apply' ? policy.apply(a.id, now) : a.type === 'model-policy-dismiss' ? policy.dismiss(a.id, now) : policy.undo(a.id, now)
  return { ok: r.ok, ...(r.ok ? {} : { error: r.error }), policy: policy.view(now) }
}

/** the card the home chat gets when the plan has new proposals: one names its title, more name up to NEWS_TITLES of theirs and how
 *  many more there are */
export function policyNewsWords(proposals: Proposal[]): string {
  const tail = 'Settings → Models → Policy, or shepherdr models plan.'
  if (proposals.length === 1) return `Model policy: 1 new proposal: ${proposals[0].title}. ${tail}`
  const shown = proposals.slice(0, NEWS_TITLES).map((p) => p.title)
  const more = proposals.length - shown.length
  const titles = more ? `${shown.join('; ')} and ${more} more` : shown.join('; ')
  return `Model policy: ${proposals.length} new proposals: ${titles}. ${tail}`
}

const OFF_WORDS = 'The model policy is off. The human turns it on in Settings → Models → Policy, or with shepherdr set models.policy suggest.'

/** the on positions of a chain, numbered in the order they run: `1. Claude Code its default model, 2. Codex gpt-6` */
function chainWords(chain: ChainEntry[]): string {
  const on = chain.filter((e) => e.cli !== 'off')
  if (!on.length) return 'no position is on.'
  return on.map((e, i) => `${i + 1}. ${e.cli} ${e.model === 'default' ? 'its default model' : e.model}`).join(', ')
}

/** a cap a proposal or a group writes, in words: from the number it replaces when it replaces one */
const capWords = (c: { key: string; cap: number; from?: number }): string => (c.from === undefined ? `Cap: ${c.key} = ${c.cap}` : `Cap: ${c.key} from ${c.from} to ${c.cap}`)

/** a list a proposal or a group adds a model to, in words */
const allowWords = (a: { kind: string; model: string }): string => `Adds ${a.model} to ${scopeKeyOf(a.kind)}.`

/** one proposal as `shepherdr models plan` lists it: its id, its title, its reasons, the chain after it when that changes, and what it
 *  writes; a cap that replaces one says from what */
function proposalWords(p: Proposal, chain: ChainEntry[]): string {
  const lines = [p.id, p.title, ...p.why]
  if (!sameChain(p.chain, chain)) lines.push(`The chain after: ${chainWords(p.chain)}`)
  for (const c of p.caps ?? []) lines.push(capWords(c))
  for (const a of p.allow ?? []) lines.push(allowWords(a))
  return lines.join('\n')
}

/** one chain group as `shepherdr models plan` lists it: its id, its title and what it holds, the chain it makes, what it brings in and
 *  takes out, what it writes, its notes, and whether it is the chain now or how to apply it */
function groupWords(g: PolicyGroup): string {
  const lines = [g.id, `${g.title}: ${g.about}`, `The chain: ${chainWords(g.chain)}`]
  if (g.adds.length) lines.push(`Brings in: ${g.adds.join(', ')}.`)
  if (g.removes.length) lines.push(`Takes out: ${g.removes.join(', ')}.`)
  for (const c of g.caps ?? []) lines.push(capWords(c))
  for (const a of g.allow ?? []) lines.push(allowWords(a))
  lines.push(...g.notes)
  lines.push(g.same ? 'This is the chain now.' : `To apply it: shepherdr models plan apply ${g.id}`)
  return lines.join('\n')
}

/** one applied proposal: its day, title and id, then its undo: the day it was undone, or the command that undoes it */
function appliedWords(a: PolicyApplied, zone: string): string {
  const state = a.undone === undefined ? `shepherdr models plan undo ${a.id}` : `undone ${dayOf(a.undone, zone)}`
  return `${dayOf(a.at, zone)} ${a.title} (${a.id}) · ${state}`
}

/** the policy's view in the words of `shepherdr models plan`: off, or the chain, each proposal with what applying it writes, the
 *  notes, how many are dismissed, and the last applied ones, newest first */
export function planWords(view: ModelPolicyView, zone: string): string {
  const applied = view.applied.length
    ? [
        'Applied:',
        ...view.applied
          .slice(-APPLIED_SHOWN)
          .reverse()
          .map((a) => appliedWords(a, zone)),
      ].join('\n')
    : ''
  if (view.mode === 'off') return [OFF_WORDS, applied].filter(Boolean).join('\n\n')
  const parts = [`Model policy: suggest, on the tasks' chain set ${view.level === 'all' ? 'Everywhere' : 'at this machine'}.\nThe chain now: ${chainWords(view.chain)}`]
  if (!view.proposals.length) parts.push('Nothing to propose now.')
  for (const p of view.proposals) parts.push(proposalWords(p, view.chain))
  if (view.proposals.length) parts.push(`To apply one: shepherdr models plan apply <id> (dismiss <id> hides it for ${DISMISS_DAYS} days).`)
  if (view.groups.length) parts.push(['Chains by group:', ...view.groups.map(groupWords)].join('\n\n'))
  if (view.notes.length) parts.push(view.notes.join('\n'))
  if (view.dismissed) parts.push(`${view.dismissed} dismissed.`)
  if (applied) parts.push(applied)
  return parts.join('\n\n')
}
