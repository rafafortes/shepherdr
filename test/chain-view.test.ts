// Settings → Models, the words and rules the screen draws chains with (src/chain-view.ts), on tables the server reads: what a
// step and a chain say, where the rest of a chain comes from, which entries an editor lists, which spaces fold, and the
// writes one control's change makes.
import { describe, expect, test } from 'bun:test'
import {
  aboveOf,
  chainWords,
  controlsOf,
  foldOf,
  foldWords,
  fromWord,
  isOn,
  keysOf,
  kindWords,
  listedSlots,
  markWords,
  resetOf,
  setsAnything,
  sourceOf,
  stepWords,
  withValues,
  writesOf,
} from '../src/chain-view.ts'
import { modelsMatrix } from '../server/live/models-matrix.ts'
import { Settings } from '../server/live/settings.ts'
import type { MatrixRow, MatrixStep, ModelsMatrix } from '../shared/types.ts'

const fresh = (seed: Partial<{ everywhere: Record<string, string>; machine: Record<string, string>; spaces: Record<string, Record<string, string>> }> = {}) =>
  new Settings({ everywhere: {}, machine: {}, spaces: {}, ...seed })
const SPACES = [
  { key: 'gtm', name: 'gtm' },
  { key: 'docs', name: 'Docs site' },
]
const table = (s: Settings): ModelsMatrix => modelsMatrix(s, { host: 'box', name: 'box' }, SPACES)
const rowOf = (m: ModelsMatrix, id: string): MatrixRow => {
  const found = m.rows.find((r) => r.id === id)
  if (!found) throw new Error(`no row ${id}`)
  return found
}
const slot = (m: ModelsMatrix, id: string) => {
  const found = m.slots.find((x) => x.id === id)
  if (!found) throw new Error(`no slot ${id}`)
  return found
}

describe('what a step and a chain say', () => {
  test('a step is its CLI, model and effort in words, a chain its steps in order, a mark why one cannot start', () => {
    const step = (cli: string, model: string, effort: string): MatrixStep => ({ slot: 'task.0', cli, model, effort, key: 'codex/unknown', set: { cli: true, model: true, effort: true } })
    expect(stepWords(step('Codex', 'GPT-6-Sol', 'high'))).toBe('Codex · GPT-6-Sol · high')
    expect(stepWords(step('Codex', '', ''))).toBe('Codex')
    expect(chainWords({ steps: [step('Claude Code', '', 'high'), step('Codex', '', '')], from: 'all' })).toBe('Claude Code · high, then Codex')
    expect(markWords({ why: 'unavailable' })).toBe('not available')
    expect(markWords({ why: 'blocked' })).toBe('blocked')
    expect(markWords({ why: 'out', until: 'Today 21:00' })).toBe('out until Today 21:00')
    expect(markWords({ why: 'out' })).toBe('out')
  })

  test('where a value comes from, and the level above a row', () => {
    const m = table(fresh())
    expect(fromWord(m, 'all')).toBe('Everywhere')
    expect(fromWord(m, 'machine')).toBe('box')
    expect(fromWord(m, 'space')).toBe('this space')
    expect(fromWord(m, 'default')).toBe('default')
    expect(kindWords(rowOf(m, 'all'))).toBe('every machine')
    expect(kindWords(rowOf(m, 'm:box'))).toBe('this machine')
    expect(kindWords(rowOf(m, 'p:box:gtm'))).toBe('space')
    expect(aboveOf(m, rowOf(m, 'm:box'))).toBe('Everywhere')
    expect(aboveOf(m, rowOf(m, 'p:box:gtm'))).toBe('box')
  })
})

describe('where the rest of a chain comes from, said once', () => {
  test('nothing where the row sets all of it; the defaults; the levels it reads, this machine first; the rest where it sets some', () => {
    const s = fresh({
      everywhere: { 'task.agent': 'Codex' },
      machine: { 'task.effort': 'high' },
      spaces: { gtm: { 'task.agent': 'pi', 'task.model': 'm1', 'task.effort': 'low', 'task.fallback': 'off' } },
    })
    const m = table(s)
    // gtm sets every key of its one step (the backup is off): nothing to say
    expect(sourceOf(m, rowOf(m, 'p:box:gtm'), rowOf(m, 'p:box:gtm').chains.task)).toBe('')
    // docs sets none: the CLI from Everywhere, the effort from this machine, the rest are defaults
    expect(sourceOf(m, rowOf(m, 'p:box:docs'), rowOf(m, 'p:box:docs').chains.task)).toBe('from box, Everywhere and defaults')
    // Everywhere sets only the CLI (and the machine's effort is not its own): the rest are defaults
    expect(sourceOf(m, rowOf(m, 'all'), rowOf(m, 'all').chains.task)).toBe('rest are defaults')
    // a table nothing is set in: defaults only
    const none = table(fresh())
    expect(sourceOf(none, rowOf(none, 'all'), rowOf(none, 'all').chains.advisor)).toBe('')
    expect(sourceOf(none, rowOf(none, 'all'), rowOf(none, 'all').chains.task)).toBe('defaults')
    // one that sets a part and reads only defaults for the rest
    const some = table(fresh({ spaces: { gtm: { 'task.agent': 'Codex' } } }))
    expect(sourceOf(some, rowOf(some, 'p:box:gtm'), rowOf(some, 'p:box:gtm').chains.task)).toBe('rest are defaults')
  })
})

describe('the entries an editor lists, and the spaces that fold', () => {
  test('the Primary down to the last backup that is on, an off one between them listed', () => {
    const m = table(fresh({ spaces: { gtm: { 'task.fallback': 'off', 'task.fallback2': 'Codex' } } }))
    expect(listedSlots(m, rowOf(m, 'all'), 'task').map((x) => x.name)).toEqual(['Primary', 'Backup 1'])
    expect(listedSlots(m, rowOf(m, 'p:box:gtm'), 'task').map((x) => x.name)).toEqual(['Primary', 'Backup 1', 'Backup 2'])
    // a role nothing is on in lists its Primary, off
    expect(listedSlots(m, rowOf(m, 'all'), 'advisor').map((x) => x.name)).toEqual(['Primary'])
    expect(isOn(rowOf(m, 'p:box:gtm'), 'task.fallback')).toBe(false)
    expect(isOn(rowOf(m, 'p:box:gtm'), 'task.fallback2')).toBe(true)
    expect(isOn(rowOf(m, 'p:box:gtm'), 'no.such.key')).toBe(false)
  })

  test('the spaces that set nothing fold, with this machine named where it sets something; this machine never folds', () => {
    const quiet = table(fresh())
    expect(foldOf(quiet).folded.map((r) => r.name)).toEqual(['gtm', 'Docs site'])
    expect(foldOf(quiet).above).toBe('Everywhere')
    expect(setsAnything(rowOf(quiet, 'm:box'))).toBe(false)
    const busy = table(fresh({ machine: { 'task.effort': 'high' }, spaces: { gtm: { 'space.maxTasks': '2' } } }))
    expect(foldOf(busy).folded.map((r) => r.name)).toEqual(['Docs site'])
    expect(foldOf(busy).above).toBe('box and Everywhere')
    expect(setsAnything(rowOf(busy, 'p:box:gtm'))).toBe(true)
    expect(foldWords(2, 'Everywhere', ['a', 'b'])).toBe('2 spaces follow Everywhere: a, b')
    expect(foldWords(1, 'box and Everywhere', ['a'])).toBe('1 space follows box and Everywhere: a')
  })
})

describe('the controls of an entry and the writes a change makes', () => {
  test("an entry's controls offer what its CLI takes; a CLI without a list takes a box, an off one only shows", () => {
    const m = table(fresh({ spaces: { gtm: { 'task.fallback': 'pi', 'task.fallback2': 'off' } } }))
    const gtm = rowOf(m, 'p:box:gtm')
    const [agent, model, effort] = controlsOf(m, rowOf(m, 'all'), { slot: slot(m, 'task.0') })
    expect([agent?.label, model?.label, effort?.label]).toEqual(['Agent', 'Model', 'Effort'])
    expect(agent?.options).toContain('Codex')
    expect(model?.ordered).toBe(true)
    expect(model?.options?.[0]).toBe('default')
    expect(effort?.options?.[0]).toBe('default')
    // a backup's rows say Backup
    expect(controlsOf(m, gtm, { slot: slot(m, 'task.1') }).map((c) => c.label)).toEqual(['Backup', 'Backup model', 'Backup effort'])
    // pi lists no models until asked: its model is a box
    expect(controlsOf(m, gtm, { slot: slot(m, 'task.1') })[1]?.text).toBe(true)
    // an off entry has nothing to pick
    const off = controlsOf(m, gtm, { slot: slot(m, 'task.2') })
    expect([off[1]?.fixed, off[2]?.fixed]).toEqual([true, true])
    // a plain column is its one control
    const plain = m.plain[0]
    if (!plain) throw new Error('no plain column')
    expect(controlsOf(m, gtm, { plain }).map((c) => c.key)).toEqual(['space.maxTasks'])
  })

  test('a CLI change takes a model or effort the new CLI lacks back to default; a model change an effort it lacks', () => {
    const s = fresh({ spaces: { gtm: { 'task.agent': 'Claude Code', 'task.model': 'claude-opus-5-5', 'task.effort': 'xhigh' } } })
    const m = table(s)
    const gtm = rowOf(m, 'p:box:gtm')
    const t = { slot: slot(m, 'task.0') }
    // Opus 5.5 is no Codex model: the model, and the effort Codex lacks, go back to default with the CLI
    const toCodex = writesOf(m, gtm, t, 'task.agent', 'Codex')
    expect(toCodex[0]).toEqual(['task.agent', 'Codex'])
    expect(toCodex.map(([k]) => k)).toContain('task.model')
    // off takes nothing with it
    expect(writesOf(m, gtm, t, 'task.agent', 'off')).toEqual([['task.agent', 'off']])
    // an effort alone is one write; a plain column's change is its one write
    expect(writesOf(m, gtm, t, 'task.effort', 'low')).toEqual([['task.effort', 'low']])
    // a model change keeps the effort the new model takes and sends one it lacks back to default: GPT-6-Sol takes ultra,
    // GPT-6-Luna does not, GPT-5.6-Sol does
    const codex = table(fresh({ spaces: { gtm: { 'task.agent': 'Codex', 'task.model': 'GPT-6-Sol', 'task.effort': 'ultra' } } }))
    const luna = rowOf(codex, 'p:box:gtm')
    const first = { slot: slot(codex, 'task.0') }
    expect(writesOf(codex, luna, first, 'task.model', 'GPT-6-Luna')).toEqual([
      ['task.model', 'GPT-6-Luna'],
      ['task.effort', 'default'],
    ])
    expect(writesOf(codex, luna, first, 'task.model', 'GPT-5.6-Sol')).toEqual([['task.model', 'GPT-5.6-Sol']])
    const plain = m.plain[0]
    if (!plain) throw new Error('no plain column')
    expect(writesOf(m, gtm, { plain }, 'space.maxTasks', '3')).toEqual([['space.maxTasks', '3']])
    // the keys of an entry, what a row sets of them, and a draft with some values changed
    expect(keysOf(t)).toEqual(['task.agent', 'task.model', 'task.effort'])
    expect(resetOf(gtm, t)).toEqual([
      ['task.agent', null],
      ['task.model', null],
      ['task.effort', null],
    ])
    expect(resetOf(rowOf(m, 'all'), t)).toEqual([])
    const draft = withValues(rowOf(m, 'all'), [
      ['task.agent', 'pi'],
      ['task.effort', null],
    ])
    expect(draft.values['task.agent']?.value).toBe('pi')
    expect(draft.values['task.effort']?.value).toBe('default')
  })
})
