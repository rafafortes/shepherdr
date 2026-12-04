// Settings → Models: every level's agent settings in one table, read in one go. Rows are Everywhere, this machine and
// its spaces (the home space only when it sets one of these keys itself); columns are each role's primary and backups
// (task.agent … and task.fallback…, coordinator, reviewer, advisor), then two plain ones (space.maxTasks, merge.train).
// Nothing is stored here: a cell's value is the setting Settings reads at that row's level, and a write goes through the
// same setting action at the row's place. The summary phase reads the same matrix (rows × keys with where each value
// comes from).

import { isSingleAccount } from '../../shared/harness.ts'
import { MIN_PRIORITY_KEY } from '../../shared/kept-models.ts'
import { blockedMark, blockIn, providerOfKey } from '../../shared/model-caps.ts'
import { LEVEL_CHAIN_ROLES, levelChainOf, levelChainTitle } from '../../shared/priority-keys.ts'
import type { ChainRole, MatrixCatalog, MatrixCell, MatrixChain, MatrixRow, MatrixSlot, MatrixStep, MatrixValue, ModelsMatrix } from '../../shared/types.ts'
import { effortsOf, excludedKey, findModel, knowsModels, noModels } from './models.ts'
import { capsTextOf, keyOf, keyWords, providerWords } from './models-summary.ts'
import { placeId } from './places.ts'
import type { QuotaHold } from './quota-switch.ts'
import { fitHarness } from './restart.ts'
import { agentRow, CLI_NAME, kindOf, type Level, type LevelKind, optionsOf, roleKeys, rolePairs, type Settings } from './settings.ts'

/** the roles the table's column groups are, in order */
const ROLES: { role: ChainRole; title: string; chain: ChainRole }[] = [
  { role: 'task', title: 'Tasks', chain: 'task' },
  { role: 'coordinator', title: 'Coordinators', chain: 'coordinator' },
  { role: 'reviewer', title: 'Reviewer', chain: 'reviewer' },
  { role: 'advisor', title: 'Advisor', chain: 'advisor' },
]

/** the groups of Models by priority's table: each level's chain for the tasks' agents and for their reviewers, titled as the
 *  Settings group of its keys (Tasks · High). Apart from ROLES: nothing that reads the table of the roles reads these */
const LEVEL_ROLES_TABLE: { role: ChainRole; title: string; chain: ChainRole }[] = LEVEL_CHAIN_ROLES.flatMap((role) => {
  const level = levelChainOf(role)
  return level ? [{ role, title: levelChainTitle(level), chain: role }] : []
})

/** the plain keys after the roles: one key each, its title on screen. The first two are columns of the table; `aside` is read
 *  with the rest and drawn under it ("When the primary is back", at each level) */
export const PLAIN_COLUMNS: ModelsMatrix['plain'] = [
  { key: 'space.maxTasks', title: 'Max tasks', num: { min: 0, max: 200, off: true, limit: true } },
  { key: 'merge.train', title: 'Merge train', options: optionsOf('merge.train') },
  { key: 'backup.watchReturn', title: 'When the primary is back', options: optionsOf('backup.watchReturn'), aside: true },
]

/**
 * What the Priority tab offers to keep for a priority (models.minPriority): each single-account CLI of the table (`claude-ceo`),
 * each model its CLIs offer (`claude-ceo/claude-haiku-5-5`, `pi.anthropic/claude-haiku-5-5`) and each provider of a multi-provider
 * CLI (`pi.anthropic`), with its words. A pattern in it is one the parser takes (kept-models.ts).
 */
function keepableOf(s: Settings, slots: MatrixSlot[]): { pattern: string; words: string }[] {
  const out = new Map<string, string>()
  for (const x of slots)
    for (const c of x.clis) {
      const kind = kindOf(c)
      if (!kind) continue
      if (isSingleAccount(kind)) out.set(kind, CLI_NAME[kind] ?? kind)
      for (const m of catalogOf(s, kind).models) {
        const key = keyOf(kind, m.id)
        out.set(key, keyWords(key))
        const provider = providerOfKey(key)
        if (provider.includes('.')) out.set(provider, providerWords(provider))
      }
    }
  return [...out].map(([pattern, words]) => ({ pattern, words }))
}

/** the home space's key: its settings are the `~` level (places.ts placeId.home) */
const HOME = '~'

/** the slots of some roles, the primary first and then its backups in turn: the columns of a table, in order */
const slotsOf = (roles: typeof ROLES): MatrixSlot[] =>
  roles.flatMap(({ role, title, chain }) =>
    rolePairs(chain).map((p, n) => ({
      id: `${role}.${n}`,
      role,
      title,
      name: n === 0 ? 'Primary' : `Backup ${n}`,
      n,
      cli: p.cli,
      model: p.model,
      effort: p.effort,
      clis: optionsOf(p.cli) ?? [],
    })),
  )

/** every role's slots, the primary first and then its backups in turn: the columns of the table, in order */
export const matrixSlots = (): MatrixSlot[] => slotsOf(ROLES)

/** every priority level's slots, for the tasks' agents and their reviewers (Models by priority): a level's primary has Same as
 *  Normal among its choices, where a backup has off. Never part of matrixSlots(): profiles, the summary and the Routing table
 *  read that list, and a level's chain is not one of theirs */
export const prioritySlots = (): MatrixSlot[] => slotsOf(LEVEL_ROLES_TABLE)

/** a key's value as its level reads it, where it comes from, and whether it is set at that level itself */
function valueAt(s: Settings, key: string, l: Level, kind: LevelKind): MatrixValue {
  const own = s.pick(key, l)
  const read = s.readAt(key, l)
  return { value: read.value, from: read.from, set: own.from === kind, ...(read.follows ? { follows: read.follows } : {}) }
}

/** a slot's CLI, model and effort in words: "pi · opencode-go/deepseek-v4.1-flash · high", "Codex", "off" */
export function wordsOf(cli: string, model: string, effort: string): string {
  const kind = kindOf(cli)
  if (!kind) return 'off'
  const h = fitHarness({ kind, model, effort })
  const label = h.model ? (findModel(kind, h.model)?.label ?? h.model) : ''
  return [CLI_NAME[kind] ?? kind, label, h.effort].filter(Boolean).join(' · ')
}

/** what one CLI takes, as its Settings rows list it for the task agent's keys (the same words, so a choice fits) */
function catalogOf(s: Settings, kind: string): MatrixCatalog {
  const get = (key: string) => (key === 'task.agent' ? (CLI_NAME[kind] ?? kind) : 'default')
  const picks = (k: string) => s.picksAt(k)
  const model = agentRow({ group: '', label: 'Model', key: 'task.model', value: 'default', text: true }, get, picks)
  const effort = agentRow({ group: '', label: 'Effort', key: 'task.effort', value: 'default' }, get, picks)
  const listed = model.options?.slice(1) ?? []
  return {
    known: knowsModels(kind),
    // its list is none: no model of it is offered, and the editors do not offer the CLI for a new choice
    ...(noModels(kind) ? { none: true as const } : {}),
    models: listed.map((label) => {
      const id = model.ids?.[label] ?? label
      return { label, id, efforts: effortsOf(kind, id) }
    }),
    efforts: (effort.options ?? ['default']).slice(1),
  }
}

/** a level of the table: its place id, the name it shows, its kind and the level Settings reads it at */
export interface MatrixLevel {
  id: string
  name: string
  kind: LevelKind
  level: Level
}

/** the keys of a table's slots, and the plain ones: what a level sets of the table, for the home space's row to be there */
const keysOfSlots = (slots: MatrixSlot[], plain: { key: string }[] = []) => [...new Set([...slots.flatMap((x) => [x.cli, x.model, x.effort]), ...plain.map((p) => p.key)])]

/** the levels of this machine's table, in its order: Everywhere, this machine, then each space (the home space only when it
 *  sets one of the table's keys itself: its settings are the operator's to find in Settings). `keys`: the table's keys, those of
 *  the roles' table when none are given (the priority table's are its own: `prioritySlots`) */
export function matrixLevels(
  s: Settings,
  machine: { host: string; name: string },
  spaces: { key: string; name: string }[],
  include?: string,
  keys: string[] = keysOfSlots(matrixSlots(), PLAIN_COLUMNS),
): MatrixLevel[] {
  const home = spaces.find((sp) => sp.key === HOME)
  // the home space too where it sets one of them, or where a screen asks for its row (a Settings page that edits it)
  const homeSets = !!home && (include === placeId.space(HOME, machine.host) || keys.some((k) => s.pick(k, { space: HOME }).from === 'space'))
  return [
    { id: 'all', name: 'Everywhere', kind: 'all', level: 'all' },
    { id: placeId.machine(machine.host), name: machine.name, kind: 'machine', level: 'machine' },
    ...spaces.filter((sp) => sp.key !== HOME || homeSets).map((sp) => ({ id: placeId.space(sp.key, machine.host), name: sp.name, kind: 'space' as const, level: { space: sp.key } })),
  ]
}

/** what the table reads besides the settings: whether a model key's provider is out now (the engine's own read), until when */
export interface MatrixOpts {
  out?: (key: string) => { until?: string } | undefined
  /** whether a model key's provider is at or past the quota switch point a level reads (the engine's own read): its window
   *  and share, until when */
  quota?: (key: string, level: Level) => QuotaHold | undefined
  /** a level whose row the screen needs though it sets nothing (the home space a Settings page edits), as a place id */
  include?: string
  /** the table of Models by priority: the slots are each priority level's chains for the tasks' agents and their reviewers
   *  (prioritySlots), and it has no plain columns. Read apart from the table of the roles, which carries none of their keys */
  priority?: boolean
}

/** whether the chain a level sets for a role is the very one it would read from the level above (it sets something) */
function sameChain(s: Settings, role: ChainRole, level: Level): boolean {
  if (level === 'all') return false
  const here = (key: string) => s.pick(key, level).from === (typeof level === 'string' ? level : 'space')
  if (!roleKeys(role).some(here)) return false
  return JSON.stringify(s.chainAt(role, level)) === JSON.stringify(s.chainAt(role, level === 'machine' ? 'all' : 'machine'))
}

/**
 * The whole table for this machine: its Everywhere, machine and space rows, as a screen or a summary reads them. `spaces`:
 * this machine's spaces, each with its key (its folder's name, or ~ for home) and the name it shows. `opts.priority` reads the
 * table of Models by priority instead, built the same way from the slots of each priority level's chains.
 */
export function modelsMatrix(s: Settings, machine: { host: string; name: string }, spaces: { key: string; name: string }[], opts: MatrixOpts = {}): ModelsMatrix {
  const priority = !!opts.priority
  const slots = priority ? prioritySlots() : matrixSlots()
  const roles = priority ? LEVEL_ROLES_TABLE : ROLES
  const plain = priority ? [] : PLAIN_COLUMNS
  // the priority table carries the models kept for a priority (models.minPriority) in every row: its Settings value and where it is set
  const keys = [...keysOfSlots(slots, plain), ...(priority ? [MIN_PRIORITY_KEY] : [])]
  const levels = matrixLevels(s, machine, spaces, opts.include, keys)
  const rows: MatrixRow[] = levels.map(({ id, name, kind, level }) => {
    const values = Object.fromEntries(keys.map((k) => [k, valueAt(s, k, level, kind)]))
    // a model shows its label, a CLI its name: what the screen's words and the options speak
    for (const x of slots) {
      const cli = values[x.cli]!
      const kind = kindOf(cli.value)
      const model = values[x.model]!
      cli.value = kind ? (CLI_NAME[kind] ?? kind) : cli.value
      model.value = findModel(kind ?? '', model.value)?.label ?? model.value
    }
    const cells = Object.fromEntries(
      slots.map((x): [string, MatrixCell] => [
        x.id,
        {
          words: wordsOf(values[x.cli]!.value, values[x.model]!.value, values[x.effort]!.value),
          set: [x.cli, x.model, x.effort].some((k) => values[k]!.set),
          from: values[x.cli]!.from,
        },
      ]),
    )
    // what each role's chain is, step by step: the steps that are on, which keys the row sets, and what cannot start now
    const val = (key: string): MatrixValue => values[key] ?? { value: 'default', from: 'default', set: false }
    // what blocks a step at this row: this machine's entries and the row's own space's, as the choice that starts a task here
    // reads them (choose.ts); Everywhere, the base of them all, reads this machine's. `atAll`: this machine sets no caps of
    // its own, so what holds the row is Everywhere's, and that is the level its Unblock writes (not a machine copy of it)
    const caps = level === 'all' ? { machine: s.maxAtOnce(), own: [] } : { machine: s.maxAtOnce(), own: typeof level === 'object' ? s.maxAtOnce(level.space) : [] }
    const atAll = s.pick('models.maxAtOnce', 'machine').from === 'all'
    const blockedAt = (key: string) => blockIn(caps.machine, caps.own, key)
    const chains = Object.fromEntries(
      roles.map(({ role }): [ChainRole, MatrixChain] => {
        const steps: MatrixStep[] = []
        // a priority level whose agent is not a CLI (Same as Normal) sets no chain: its backups are ignored, as the engine reads it
        const primary = slots.find((y) => y.role === role && y.n === 0)
        const follows = priority && !!primary && !kindOf(val(primary.cli).value)
        for (const x of follows ? [] : slots.filter((y) => y.role === role)) {
          const cli = val(x.cli)
          const kind = kindOf(cli.value)
          if (!kind) continue
          const h = fitHarness({ kind, model: val(x.model).value, effort: val(x.effort).value })
          const key = keyOf(kind, h.model)
          const hold = opts.quota?.(key, level)
          const block = blockedAt(key)
          const why = block ? ('blocked' as const) : excludedKey(key) ? ('unavailable' as const) : opts.out?.(key) ? ('out' as const) : hold ? ('quota' as const) : undefined
          const until = why === 'out' ? opts.out?.(key)?.until : why === 'quota' ? hold?.until : undefined
          steps.push({
            slot: x.id,
            cli: CLI_NAME[kind] ?? kind,
            model: h.model ? (findModel(kind, h.model)?.label ?? h.model) : '',
            effort: h.effort ?? '',
            key,
            set: { cli: cli.set, model: val(x.model).set, effort: val(x.effort).set },
            ...(why
              ? {
                  mark: {
                    why,
                    ...(until ? { until } : {}),
                    ...(block
                      ? {
                          blocked: blockedMark(
                            block.entry,
                            {
                              scope: block.scope === 'space' ? 'space' : atAll ? 'all' : 'machine',
                              at: block.scope === 'space' && typeof level === 'object' ? name : atAll ? 'Everywhere' : 'this machine',
                              ...(typeof level === 'object' ? { space: level.space } : {}),
                            },
                            key,
                            caps[block.scope === 'space' ? 'own' : 'machine'],
                          ),
                        }
                      : {}),
                    ...(why === 'quota' && hold ? { share: Math.round(hold.share), window: hold.window, at: Math.round(hold.at), ...(hold.estimate ? { estimate: true as const } : {}) } : {}),
                  },
                }
              : {}),
          })
        }
        const inherited = slots
          .filter((y) => y.role === role && steps.some((st) => st.slot === y.id))
          .flatMap((y) => [y.cli, y.model, y.effort])
          .filter((k) => !val(k).set)
        const first = inherited[0]
        const from = first ? val(first).from : kind
        return [role, { steps, from, ...(follows ? { normal: true as const } : sameChain(s, role, level) ? { same: true as const } : {}) }]
      }),
    ) as MatrixRow['chains']
    return { id, name, kind, values, cells, chains }
  })
  const catalog: Record<string, MatrixCatalog> = {}
  // keyed by the CLI's name, as a cell's value and the choices of its row are
  for (const x of slots)
    for (const c of x.clis) {
      const kind = kindOf(c)
      if (kind && !catalog[CLI_NAME[kind] ?? kind]) catalog[CLI_NAME[kind] ?? kind] = catalogOf(s, kind)
    }
  return {
    machine: { id: placeId.machine(machine.host), name: machine.name },
    slots,
    plain,
    rows,
    catalog,
    caps: capsTextOf(s, spaces, machine.host),
    ...(priority ? { keepable: keepableOf(s, slots) } : {}),
  }
}
