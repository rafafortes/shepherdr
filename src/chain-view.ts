// Settings → Models, what the chains of a level say and how their settings are written. Pure: no screen, no server. A
// cell reads a role's chain as the matrix gives it (steps, each with the keys its level sets); an editor lists the slots of a
// role and writes the keys of one slot (its CLI, model and effort); rows that set nothing fold into one line.
import type { ChainRole, MatrixChain, MatrixRow, MatrixSlot, MatrixStep, MatrixValue, ModelsMatrix, SettingRow } from '@shared/types.ts'

/** a CLI's name when it is off: a backup that doesn't run */
export const OFF = 'off'
export type Plain = ModelsMatrix['plain'][number]
/** what an editor changes: one slot of a role (its CLI, model and effort), or one plain column */
export type Target = { slot: MatrixSlot } | { plain: Plain }
/** one setting key written, its value (null: reset to what the level above gives) */
export type Write = [key: string, value: string | null]

/** a step in plain words: "Codex · GPT-6-Sol · high" (no model where the CLI takes its own default) */
export const stepWords = (st: MatrixStep) => [st.cli, st.model, st.effort].filter(Boolean).join(' · ')

/** a whole chain in plain words, for a screen reader or a tooltip: its steps in order */
export const chainWords = (chain: MatrixChain) => chain.steps.map(stepWords).join(', then ')

/** why a step cannot start, in words */
export function markWords(mark: NonNullable<MatrixStep['mark']>) {
  if (mark.why === 'unavailable') return 'not available'
  if (mark.why === 'blocked') return 'blocked'
  // at its level's quota switch point: new starts leave it (the share, said as an estimate where it is one), until the window refills
  if (mark.why === 'quota') return `quota ${mark.share ?? '?'}%${mark.estimate ? ' (estimate)' : ''}${mark.until ? ` until ${mark.until}` : ''}`
  return mark.until ? `out until ${mark.until}` : 'out'
}

/** the longer words of a quota mark, for its title: the window, the share, the switch point */
export const quotaMarkTitle = (mark: NonNullable<MatrixStep['mark']>) =>
  mark.why === 'quota'
    ? `${mark.estimate ? 'Estimate: ' : ''}${mark.window ?? ''} window at ${mark.share ?? '?'}%, switch point ${mark.at ?? '?'}%${mark.until ? `, refills ${mark.until}` : ''}`
    : undefined

/** where a value comes from, in words */
export const fromWord = (m: ModelsMatrix, from: MatrixValue['from']) => (from === 'all' ? 'Everywhere' : from === 'machine' ? m.machine.name : from === 'space' ? 'this space' : 'default')
export const kindWords = (row: MatrixRow) => (row.kind === 'all' ? 'every machine' : row.kind === 'machine' ? 'this machine' : 'space')

/** the level above a row, the one its chain is compared with: the machine for a space, Everywhere for the machine */
export const aboveOf = (m: ModelsMatrix, row: MatrixRow) => (row.kind === 'space' ? m.machine.name : 'Everywhere')

/** what a cell says once about where the keys its level does not set come from: the levels they are read from, in the order
 *  of the table (this machine, Everywhere, then Shepherdr's defaults); nothing where the level sets all of them */
export function sourceOf(m: ModelsMatrix, row: MatrixRow, chain: MatrixChain): string {
  const sets = chain.steps.flatMap((st) => [st.set.cli, st.set.model, st.set.effort])
  if (!sets.length || sets.every(Boolean)) return ''
  const slots = new Map(m.slots.map((x) => [x.id, x]))
  const read = new Set(
    chain.steps.flatMap((st) => {
      const slot = slots.get(st.slot)
      if (!slot) return []
      return [
        [slot.cli, st.set.cli],
        [slot.model, st.set.model],
        [slot.effort, st.set.effort],
      ].flatMap(([key, own]) => (own || typeof key !== 'string' ? [] : [row.values[key]?.from ?? 'default']))
    }),
  )
  const words = (['machine', 'all', 'default'] as const).filter((f) => read.has(f)).map((f) => (f === 'default' ? 'defaults' : fromWord(m, f)))
  const list = words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`
  const from = list === 'defaults' ? list : `from ${list}`
  return sets.some(Boolean) ? `rest ${list === 'defaults' ? 'are defaults' : from}` : from
}

/** whether a slot's CLI is on in a row (a backup that is off doesn't run) */
export const isOn = (row: MatrixRow, key: string) => (row.values[key]?.value ?? OFF).trim().toLowerCase() !== OFF

/** a priority level's chain that sets none here: its Agent is Same as Normal, and its tasks run on Normal's chain */
export const followsNormal = (row: MatrixRow, role: ChainRole) => !!row.chains[role]?.normal

/** a row sets something of this role's chain itself: one of its slots' keys is set at the row's level */
export const ownsChain = (m: ModelsMatrix, row: MatrixRow, role: ChainRole) => m.slots.some((x) => x.role === role && [x.cli, x.model, x.effort].some((k) => row.values[k]?.set))

/** the slots of a role an editor lists: the Primary down to the last backup that is on (an off one between them shows, off). A
 *  priority that follows Normal lists its Agent alone: its backups are ignored while it does */
export function listedSlots(m: ModelsMatrix, row: MatrixRow, role: ChainRole): MatrixSlot[] {
  const all = m.slots.filter((x) => x.role === role)
  if (followsNormal(row, role)) return all.slice(0, 1)
  const top = all.reduce((h, x) => (x.n > 0 && isOn(row, x.cli) ? x.n : h), 0)
  return all.slice(0, top + 1)
}

/** a row sets something of its own: some key it reads is set at its level */
export const setsAnything = (row: MatrixRow) => Object.values(row.values).some((v) => v.set)

/** the spaces that set nothing of their own (they read the level above for everything), and who they follow: this machine
 *  too where it sets something, Everywhere otherwise. The machine's own row never folds */
export function foldOf(m: ModelsMatrix): { folded: MatrixRow[]; above: string } {
  const machine = m.rows.find((r) => r.kind === 'machine')
  return {
    folded: m.rows.filter((r) => r.kind === 'space' && !setsAnything(r)),
    above: machine && setsAnything(machine) ? `${machine.name} and Everywhere` : 'Everywhere',
  }
}

/** "1 space follows Everywhere: a" */
export const foldWords = (n: number, above: string, names: string[]) => `${n} ${n === 1 ? 'space follows' : 'spaces follow'} ${above}: ${names.join(', ')}`

/** whether a CLI may be picked for a new choice: it is on (not off), and it offers a model (a CLI whose available list is none
 *  does not: it starts nothing, so the pickers leave it out, and the slot that already names it keeps its words) */
export const pickable = (m: ModelsMatrix, cli: string) => cli !== OFF && !m.catalog[cli]?.none

/** the CLI a new entry of a slot starts on: `want` (the CLI of the entry before it, or the one it is inserted above; off stays off)
 *  when it may be picked, else the first of the slot's CLIs that may; off when none can */
export const firstPickable = (m: ModelsMatrix, slot: MatrixSlot, want?: string) => (want && (want === OFF || pickable(m, want)) ? want : (slot.clis.find((c) => pickable(m, c)) ?? OFF))

/** the rows an editor's controls are: a slot's Agent, Model and Effort (a backup's Backup, Backup model, Backup effort), or
 *  a plain column's one control; the model and effort rows offer what the CLI takes, as Settings does */
export function controlsOf(m: ModelsMatrix, row: MatrixRow, t: Target): SettingRow[] {
  if ('plain' in t) return [{ label: t.plain.title, key: t.plain.key, value: row.values[t.plain.key]?.value ?? '', options: t.plain.options, num: t.plain.num }]
  const { slot } = t
  const cli = row.values[slot.cli]?.value ?? OFF
  const cat = cli === OFF ? undefined : m.catalog[cli]
  const [a, b, c] = slot.n === 0 ? ['Agent', 'Model', 'Effort'] : ['Backup', 'Backup model', 'Backup effort']
  const model = row.values[slot.model]?.value ?? 'default'
  const picked = cat?.models.find((x) => x.label === model)
  const levels = picked?.efforts ?? cat?.efforts ?? []
  const modelRow: SettingRow = !cat
    ? { label: b, key: slot.model, value: 'default', fixed: true }
    : !cat.known
      ? { label: b, key: slot.model, value: model, text: true }
      : {
          label: b,
          key: slot.model,
          value: model,
          ordered: true,
          options: ['default', ...cat.models.map((x) => x.label), ...(model === 'default' || picked ? [] : [model])],
          ids: Object.fromEntries(cat.models.map((x) => [x.label, x.id])),
        }
  return [
    // the one the slot names stays in the list (with its words), and so does off: a CLI that offers no model is not offered
    { label: a, key: slot.cli, value: cli, options: slot.clis.filter((c) => c === cli || c === OFF || pickable(m, c)) },
    modelRow,
    cat ? { label: c, key: slot.effort, value: row.values[slot.effort]?.value ?? 'default', options: ['default', ...levels] } : { label: c, key: slot.effort, value: 'default', fixed: true },
  ]
}

/** the writes one control's change makes: a CLI's change also resets a model or an effort the new CLI lacks (a model
 *  change, an effort the model lacks), so the change is never refused for a value the screen itself moved */
export function writesOf(m: ModelsMatrix, row: MatrixRow, t: Target, key: string, value: string): Write[] {
  if ('plain' in t) return [[key, value]]
  const { slot } = t
  const have = (k: string) => row.values[k]?.value ?? 'default'
  if (key === slot.cli) {
    const cat = value === OFF ? undefined : m.catalog[value]
    const writes: Write[] = [[key, value]]
    if (!cat) return writes
    const model = have(slot.model)
    const known = cat.models.find((x) => x.label === model)
    let levels = known?.efforts ?? cat.efforts
    if (cat.known && model !== 'default' && !known) {
      writes.push([slot.model, 'default'])
      levels = cat.efforts
    }
    const effort = have(slot.effort)
    if (effort !== 'default' && !levels.includes(effort)) writes.push([slot.effort, 'default'])
    return writes
  }
  if (key === slot.model) {
    const cat = m.catalog[have(slot.cli)]
    const levels = cat?.models.find((x) => x.label === value)?.efforts ?? cat?.efforts ?? []
    const effort = have(slot.effort)
    return effort !== 'default' && !levels.includes(effort)
      ? [
          [key, value],
          [slot.effort, 'default'],
        ]
      : [[key, value]]
  }
  return [[key, value]]
}

export const keysOf = (t: Target) => ('slot' in t ? [t.slot.cli, t.slot.model, t.slot.effort] : [t.plain.key])

/** the reset of a target's keys set in this row: each goes back to what the level above gives */
export const resetOf = (row: MatrixRow, t: Target): Write[] =>
  keysOf(t)
    .filter((k) => row.values[k]?.set)
    .map((k): Write => [k, null])

/** a row with some values changed: the draft a bulk dialog edits */
export const withValues = (row: MatrixRow, writes: Write[]): MatrixRow => ({
  ...row,
  values: { ...row.values, ...Object.fromEntries(writes.map(([k, v]) => [k, { ...(row.values[k] ?? { from: 'default' as const, set: false }), value: v ?? 'default' }])) },
})
