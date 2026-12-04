// Settings → Models, the two writes that reach more than one level or slot, each as one atomic write with a preview that is
// the same computation: "Make this the default" (a level's chain of one role written at Everywhere, and every level whose
// own chain is the very same one reset to follow it) and "Replace a model…" (every slot that sets a model takes another
// instead, at its own level). Nothing is stored here: a plan is read from the settings, tried on a copy of them, and only
// `apply` (the caller's setMany of its moves) changes anything. A preview and the apply of the same request agree, because
// the apply plans again from what the settings are at that moment.
import type { ChainDefaultPlan, ChainRole, ModelReplaceNamed, ModelReplacePlan, ModelReplaceSlot } from '../../shared/types.ts'
import { LEVEL_CHAIN_ROLES, LEVEL_KEYS, levelChainOf, levelChainTitle, SAME_AS_NORMAL } from '../../shared/priority-keys.ts'
import { effortsOf, findModel, knowsModels } from './models.ts'
import { matrixLevels, type MatrixLevel, matrixSlots, wordsOf } from './models-matrix.ts'
import { CLI_NAME, isChainRole, kindOf, type Level, roleKeys, rolePairs, type Settings } from './settings.ts'

/** this machine's settings and its table's levels, as the matrix reads them */
export interface ChainSite {
  settings: Settings
  machine: { host: string; name: string }
  spaces: { key: string; name: string }[]
}

/** one write of a plan: a key at a level, set to a value or (null) taken out */
export interface Move {
  key: string
  value: string | null
  level: Level
}

/** the chains "Make this the default" and "Replace a model…" work on: each role's, and each priority level's for the tasks' agents
 *  and their reviewers (Models by priority) */
const ROLES: ChainRole[] = ['task', 'coordinator', 'reviewer', 'advisor', ...LEVEL_CHAIN_ROLES]
const TITLE = (role: ChainRole): string => {
  const level = levelChainOf(role)
  return level ? levelChainTitle(level) : { task: 'Tasks', coordinator: 'Coordinators', reviewer: 'Reviewer', advisor: 'Advisor' }[role as 'task']
}
const kindOfLevel = (l: Level) => (typeof l === 'string' ? l : 'space')

/** the keys whose being set at the home space gives it a row: those of every chain above, a level's too */
const tableKeys = () => [...matrixSlots().flatMap((x) => [x.cli, x.model, x.effort]), ...LEVEL_KEYS]

/** whether a level's chain has none of its own at a level: its agent is not a CLI (Same as Normal), so what it names beyond is
 *  ignored and its tasks run on Normal's chain. A role's own chain always has one */
const followsNormal = (s: Settings, role: ChainRole, l: Level) => !!levelChainOf(role) && !kindOf(s.readAt(rolePairs(role)[0].cli, l).value)

/** the keys of a role's chain that a level sets itself */
const ownKeys = (s: Settings, role: ChainRole, l: Level) => roleKeys(role).filter((key) => s.pick(key, l).from === kindOfLevel(l))
/** a chain as a level reads it, position by position. A level's chain that follows Normal is its primary alone (what it names
 *  beyond is ignored), so two of them are the same chain whatever their stale backups say */
const chainRead = (s: Settings, role: ChainRole, l: Level) => {
  const read = s.chainAt(role, l)
  return followsNormal(s, role, l) ? read.map((e, i) => (i ? { cli: 'off', model: 'default', effort: 'default' } : { ...e, model: 'default', effort: 'default' })) : read
}
/** a chain as a comparison: its entries, position by position */
const chainOf = (s: Settings, role: ChainRole, l: Level) => JSON.stringify(chainRead(s, role, l))
/** a chain's steps that are on, in words */
const chainWords = (entries: { cli: string; model: string; effort: string }[]) => entries.filter((e) => kindOf(e.cli)).map((e) => wordsOf(e.cli, e.model, e.effort))
/** what a level runs for a role, in words: its steps, or Same as Normal where a priority's chain sets none */
const said = (s: Settings, role: ChainRole, l: Level) => (followsNormal(s, role, l) ? [SAME_AS_NORMAL] : chainWords(s.chainAt(role, l)))

/**
 * "Make this the default": the chain a level reads for one role written at Everywhere, in one write, and every level that
 * sets its own chain for that role and would read the very same one without it reset, so it follows Everywhere again. Which
 * levels can be reset is found by trying: the resets are made on a copy, and a level whose chain would differ afterwards
 * keeps its own (and the ones that read it, in turn, are looked at again). A level that is not reset still reads Everywhere's
 * chain for every key it does not set, so the plan names the ones whose chain changes by it: those that set nothing of it,
 * and those that keep some keys of their own.
 *
 * `reset` says which levels lose their own chain, as the dialog's checkboxes do: a list of level ids is exactly those levels
 * (a level that sets no chain of its own has nothing to remove and is left alone), `'all'` is every level that sets one,
 * and none is the plan's own choice (above). For every level the plan says what it runs now and where its chain comes from
 * afterwards (`reads`), so a default that nothing reads, or that a level in between keeps from the levels under it (a machine
 * that sets a chain, over its spaces), is said before it is written.
 *
 * `keep` names the levels that go on running the chain they run now, as the dialog's unchecked boxes do: where the write
 * would change what such a level reads (it sets no chain of its own, or only some keys of one), the chain it runs now is
 * written as its own, in the same write. A level whose chain the write does not change is left as it is, and one that is
 * reset is not kept. The machine is looked at first: a space under a machine that keeps its chain reads the machine's.
 */
export function chainDefault(site: ChainSite, role: ChainRole, from: string, reset?: string[] | 'all', keep?: string[]): { plan: ChainDefaultPlan; moves: Move[] } | { error: string } {
  const s = site.settings
  if (!isChainRole(role)) return { error: 'No such model chain.' }
  const levels = matrixLevels(s, site.machine, site.spaces, from, tableKeys())
  const src = levels.find((l) => l.id === from)
  if (!src) return { error: 'No such level.' }
  if (src.kind === 'all') return { error: "This is Everywhere's chain already." }
  // what a request names is the levels' ids or `all`: any other word is refused, never read as every level
  if (reset !== undefined && reset !== 'all' && !Array.isArray(reset)) return { error: 'No such level.' }
  if (Array.isArray(reset) && reset.some((id) => !levels.some((l) => l.id === id && l.kind !== 'all'))) return { error: 'No such level.' }
  if (keep !== undefined && (!Array.isArray(keep) || keep.some((id) => !levels.some((l) => l.id === id && l.kind !== 'all')))) return { error: 'No such level.' }
  const entries = chainRead(s, role, src.level)
  const written = s.chainWrites(role, entries, 'all')
  const trial = s.copy()
  const tried = trial.setMany(written)
  if (!tried.ok) return { error: tried.error ?? "That chain can't be written." }
  const before = new Map(levels.map((l) => [l.id, chainOf(s, role, l.level)]))
  const candidates = levels.filter((l) => l.kind !== 'all' && ownKeys(s, role, l.level).length > 0)
  /** the settings once `list` has its own chain of the role taken out */
  const without = (list: MatrixLevel[]) => {
    const copy = trial.copy()
    for (const l of list) copy.setMany(ownKeys(trial, role, l.level).map((key) => ({ key, value: null, level: l.level })))
    return copy
  }
  let resetting = Array.isArray(reset) ? candidates.filter((l) => reset.includes(l.id)) : candidates
  let after = without(resetting)
  if (reset === undefined) {
    // the plan's own choice: a level whose chain would differ afterwards keeps its own, and the rounds look again at the rest
    for (let round = 0; round <= candidates.length; round++) {
      const differs = resetting.filter((l) => chainOf(after, role, l.level) !== before.get(l.id))
      if (!differs.length) break
      resetting = resetting.filter((l) => !differs.includes(l))
      after = without(resetting)
    }
  }
  // a level asked to keep what it runs now, whose chain the write would change: that chain is written as its own (the table's
  // order has the machine before its spaces, so a space under a machine that was just kept is found unchanged and left alone)
  const pinned: MatrixLevel[] = []
  const pins: Move[] = []
  for (const l of levels.filter((x) => x.kind !== 'all' && keep?.includes(x.id) && !resetting.includes(x))) {
    if (chainOf(after, role, l.level) === before.get(l.id)) continue
    const own = s.chainWrites(role, chainRead(s, role, l.level), l.level)
    const kept = after.setMany(own)
    if (!kept.ok) return { error: kept.error ?? `${l.name}'s chain can't be written as its own.` }
    pinned.push(l)
    pins.push(...own)
  }
  // a level that is not reset reads the new chain for every key it does not set: when that changes what it reads it is named
  // (with whether it sets some keys itself), and the ones that set their own and read the very same chain still keep it
  const change = levels.filter((l) => l.kind !== 'all' && !resetting.includes(l) && chainOf(after, role, l.level) !== before.get(l.id))
  const keeping = candidates.filter((l) => !resetting.includes(l) && !change.includes(l))
  if (chainOf(after, role, 'all') === before.get('all') && !resetting.length) return { error: 'Nothing to change: Everywhere has this chain already, and no level sets the same one of its own.' }
  const resets: Move[] = resetting.flatMap((l) => ownKeys(s, role, l.level).map((key) => ({ key, value: null, level: l.level })))
  const moves = [...written, ...resets, ...pins]
  const named = (list: MatrixLevel[]) => list.map((l) => ({ id: l.id, name: l.name }))
  const placeOf = (l: Level) => levels.find((x) => x.level === l)?.id ?? 'all'
  // where each level's chain comes from once the write is made: a key of its own among its steps, else one of this machine's
  // (under a space), else Everywhere's. Only the keys of the steps that are on count: an unused backup reads Everywhere's `off`
  const reads = levels
    .filter((l) => l.kind !== 'all')
    .map((l) => {
      const now = chainRead(after, role, l.level)
      const keys = rolePairs(role).flatMap((p, i) => (kindOf(now[i]?.cli ?? '') ? [p.cli, p.model, p.effort] : []))
      const setAt = keys.map((key) => after.pick(key, l.level).from)
      const from = setAt.includes(l.kind === 'machine' ? 'machine' : 'space') ? 'own' : setAt.includes('machine') && l.kind === 'space' ? 'machine' : 'everywhere'
      return { id: l.id, name: l.name, from: from as 'own' | 'machine' | 'everywhere', chain: said(after, role, l.level) }
    })
  return {
    plan: {
      role,
      title: TITLE(role),
      from: src.name,
      chain: said(s, role, src.level),
      follow: named(resetting),
      keep: named(keeping),
      change: change.map((l) => ({ id: l.id, name: l.name, ...(candidates.includes(l) ? { own: true as const } : {}) })),
      own: candidates.map((l) => ({ id: l.id, name: l.name, chain: said(s, role, l.level), reset: resetting.includes(l) })),
      levels: levels.filter((l) => l.kind !== 'all').map((l) => ({ id: l.id, name: l.name, chain: said(s, role, l.level), ...(candidates.includes(l) ? { own: true as const } : {}) })),
      pinned: named(pinned),
      reads,
      // (not a kept level's: its chain is written to stay what it was, so its waiting tasks have nothing to be asked about)
      writes: [...written, ...resets].map((m) => ({ key: m.key, place: placeOf(m.level) })),
    },
    moves,
  }
}

/** a model as compared: its id, `default` for the CLI's own */
const modelId = (kind: string, model: string) => (!model.trim() || model.trim().toLowerCase() === 'default' ? 'default' : (findModel(kind, model)?.id ?? model))

/** one slot as the settings read it at a level: which CLI, model and effort it runs, and whether the level sets its CLI or
 *  its model itself (a slot that only inherits is changed where it is set, not here) */
interface Slot {
  level: MatrixLevel
  role: ChainRole
  n: number
  pair: ReturnType<typeof rolePairs>[number]
  kind: string
  model: string
  id: string
  effort: string
  cliSet: boolean
  owned: boolean
}

function slotsOf(site: ChainSite): Slot[] {
  const s = site.settings
  return matrixLevels(s, site.machine, site.spaces, undefined, tableKeys()).flatMap((level) =>
    // (a priority's chain that follows Normal at a level has no slot there: what it names beyond its agent is ignored)
    ROLES.filter((role) => !followsNormal(s, role, level.level)).flatMap((role) =>
      rolePairs(role).flatMap((pair, n): Slot[] => {
        const kind = kindOf(s.readAt(pair.cli, level.level).value)
        if (!kind) return []
        const model = s.readAt(pair.model, level.level).value
        const set = (key: string) => s.pick(key, level.level).from === kindOfLevel(level.level)
        return [{ level, role, n, pair, kind, model, id: modelId(kind, model), effort: s.readAt(pair.effort, level.level).value, cliSet: set(pair.cli), owned: set(pair.cli) || set(pair.model) }]
      }),
    ),
  )
}

/** the agents and models some slot sets itself, most used first: what "Replace a model…" offers to replace. An agent is a
 *  CLI's name, a model its id (`default` for the CLI's own) */
export function namedModels(site: ChainSite): ModelReplaceNamed[] {
  const found = new Map<string, ModelReplaceNamed>()
  for (const x of slotsOf(site).filter((y) => y.owned)) {
    const key = `${x.kind}|${x.id}`
    const label = x.id === 'default' ? `${CLI_NAME[x.kind] ?? x.kind} (its own default model)` : `${CLI_NAME[x.kind] ?? x.kind} · ${findModel(x.kind, x.id)?.label ?? x.id}`
    const had = found.get(key)
    found.set(key, { agent: CLI_NAME[x.kind] ?? x.kind, model: x.id, label, slots: (had?.slots ?? 0) + 1 })
  }
  return [...found.values()].sort((a, b) => b.slots - a.slots || a.label.localeCompare(b.label))
}

/**
 * "Replace a model…": every slot that sets the agent and model `from` itself takes `to` instead, written at its own level in
 * one write: its CLI when it differs (or the level sets it), its model, and its effort, which stays when the new CLI and model
 * take that level and is the CLI's own otherwise (or is `to.effort`, when one is given). The plan is tried on a copy first, so
 * a value Settings refuses is said here and nothing is written.
 */
export function replaceModel(
  site: ChainSite,
  from: { agent: string; model: string },
  to: { agent: string; model: string; effort?: string },
): { plan: ModelReplacePlan; moves: Move[] } | { error: string } {
  const s = site.settings
  const fk = kindOf(from.agent)
  const tk = kindOf(to.agent)
  if (!fk) return { error: 'Choose the model to replace.' }
  if (!tk) return { error: 'Choose an agent for the replacement.' }
  const fid = modelId(fk, from.model)
  const tid = modelId(tk, to.model)
  if (tid !== 'default' && knowsModels(tk) && !findModel(tk, to.model)) return { error: `${CLI_NAME[tk] ?? tk} has no model ${to.model}.` }
  if (fk === tk && fid === tid && !to.effort) return { error: 'Choose something else to replace it with.' }
  const moves: Move[] = []
  const writes: { key: string; place: string }[] = []
  const slots: ModelReplaceSlot[] = []
  for (const x of slotsOf(site).filter((y) => y.owned && y.kind === fk && y.id === fid)) {
    const l = x.level.level
    const set = (key: string) => s.pick(key, l).from === kindOfLevel(l)
    const levels = effortsOf(tk, tid === 'default' ? undefined : tid)
    const effort = to.effort ?? (x.effort.trim().toLowerCase() === 'default' ? 'default' : levels.includes(x.effort) ? x.effort : 'default')
    const entry = { cli: CLI_NAME[tk] ?? tk, model: tid, effort }
    const only = new Set<'cli' | 'model' | 'effort'>(['model'])
    if (x.kind !== tk || x.cliSet) only.add('cli')
    if (effort !== x.effort || set(x.pair.effort)) only.add('effort')
    const made = s.pairWrites(x.pair, entry, l, only)
    moves.push(...made)
    writes.push(...made.map((m) => ({ key: m.key, place: x.level.id })))
    slots.push({
      place: x.level.id,
      level: x.level.name,
      role: x.role,
      title: TITLE(x.role),
      position: x.n === 0 ? 'Primary' : `Backup ${x.n}`,
      was: wordsOf(CLI_NAME[x.kind] ?? x.kind, x.model, x.effort),
      becomes: wordsOf(entry.cli, entry.model, entry.effort),
    })
  }
  if (!slots.length) return { error: 'No slot sets that model itself: there is nothing to replace.' }
  const tried = s.copy().setMany(moves)
  if (!tried.ok) return { error: tried.error ?? "That replacement can't be written." }
  return { plan: { slots, writes }, moves }
}
