// Settings → Models, the server's side: the table read in one go (rows are levels, columns are each role's slots), each
// value with where it comes from, the backups' chains, the words of a cell, and the demo's read of the same table.
import { describe, expect, test } from 'bun:test'
import { modelsMatrix, matrixSlots, wordsOf } from '../server/live/models-matrix.ts'
import { Settings } from '../server/live/settings.ts'
import { DemoWorld } from '../server/demo/world.ts'
import { setModels, setScope } from '../server/live/models.ts'
import type { ModelsMatrix } from '../shared/types.ts'

const HOST = 'box'
const fresh = (seed: Partial<{ everywhere: Record<string, string>; machine: Record<string, string>; spaces: Record<string, Record<string, string>> }> = {}) =>
  new Settings({ everywhere: {}, machine: {}, spaces: {}, ...seed })
const SPACES = [
  { key: 'gtm', name: 'gtm' },
  { key: 'docs', name: 'Docs site' },
]
const matrix = (s: Settings, spaces = SPACES) => modelsMatrix(s, { host: HOST, name: 'box' }, spaces)
const row = (m: ModelsMatrix, id: string) => m.rows.find((r) => r.id === id)!

describe('the models matrix: slots and rows', () => {
  test('each role has its primary and ten backups, in the keys Settings writes them to', () => {
    const slots = matrixSlots()
    expect(slots.map((x) => x.id)).toEqual(['task', 'coordinator', 'reviewer', 'advisor'].flatMap((r) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `${r}.${n}`)))
    const task = slots.filter((x) => x.role === 'task')
    expect(task.map((x) => x.name)).toEqual(['Primary', ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `Backup ${n}`)])
    expect(task[0]).toMatchObject({ title: 'Tasks', cli: 'task.agent', model: 'task.model', effort: 'task.effort', n: 0 })
    expect(task[1]).toMatchObject({ cli: 'task.fallback', model: 'backup.model', effort: 'backup.effort', clis: ['off', 'Claude Code', 'Codex', 'pi', 'OpenCode', 'Antigravity'] })
    expect(task[2]).toMatchObject({ cli: 'task.fallback2', model: 'task.fallback2Model', effort: 'task.fallback2Effort' })
    expect(slots.find((x) => x.id === 'coordinator.1')).toMatchObject({ cli: 'coordinator.fallback', model: 'coordinator.fallbackModel' })
    expect(slots.find((x) => x.id === 'reviewer.0')).toMatchObject({ cli: 'reviewer.agent', clis: ['Codex', 'Claude Code', 'pi', 'OpenCode', 'Antigravity'] })
    expect(slots.find((x) => x.id === 'advisor.0')!.clis).toEqual(['off', 'Codex', 'Claude Code', 'pi', 'OpenCode', 'Antigravity'])
  })

  test('rows are Everywhere, this machine and each space; the home space only when it sets one of these keys', () => {
    const m = matrix(fresh())
    expect(m.machine).toEqual({ id: `m:${HOST}`, name: 'box' })
    expect(m.rows.map((r) => [r.id, r.name, r.kind])).toEqual([
      ['all', 'Everywhere', 'all'],
      [`m:${HOST}`, 'box', 'machine'],
      [`p:${HOST}:gtm`, 'gtm', 'space'],
      [`p:${HOST}:docs`, 'Docs site', 'space'],
    ])
    expect(m.plain).toEqual([
      { key: 'space.maxTasks', title: 'Max tasks', num: { min: 0, max: 200, off: true, limit: true } },
      { key: 'merge.train', title: 'Merge train', options: ['off', '2', '3', '4', '5', '6', '7', '8'] },
      // read with the table and drawn under it: "When the primary is back", at each level
      { key: 'backup.watchReturn', title: 'When the primary is back', options: ['go back', 'tell me', 'off'], aside: true },
    ])
    // each level reads it as it does a column: its value, and where that comes from
    const back = fresh({ everywhere: { 'backup.watchReturn': 'tell me' }, spaces: { gtm: { 'backup.watchReturn': 'off' } } })
    expect(row(matrix(back), `p:${HOST}:gtm`).values['backup.watchReturn']).toEqual({ value: 'off', from: 'space', set: true })
    expect(row(matrix(back), `p:${HOST}:docs`).values['backup.watchReturn']).toEqual({ value: 'tell me', from: 'all', set: false })
    // a screen that edits the home space (a Settings page) asks for its row, though it sets nothing
    const asked = modelsMatrix(fresh(), { host: HOST, name: 'box' }, [{ key: '~', name: 'home' }, ...SPACES], { include: `p:${HOST}:~` })
    expect(asked.rows.map((r) => r.id)).toContain(`p:${HOST}:~`)
    expect(modelsMatrix(fresh(), { host: HOST, name: 'box' }, [{ key: '~', name: 'home' }, ...SPACES]).rows.map((r) => r.id)).not.toContain(`p:${HOST}:~`)
    // the home space sets one of them: its row comes, named as the sidebar names it
    const home = matrix(fresh({ spaces: { '~': { 'space.maxTasks': '2' } } }), [{ key: '~', name: 'home' }, ...SPACES])
    expect(home.rows.map((r) => r.id)).toContain(`p:${HOST}:~`)
    expect(row(home, `p:${HOST}:~`).name).toBe('home')
  })

  test('every value says where it comes from: its own level strong, one above it faint, the default last', () => {
    const s = fresh({
      everywhere: { 'task.agent': 'Codex', 'task.model': 'gpt-6-sol', 'merge.train': '3' },
      machine: { 'task.effort': 'high', 'space.maxTasks': '4' },
      spaces: { gtm: { 'task.model': 'Opus 5.5', 'space.maxTasks': '1' } },
    })
    const m = matrix(s)
    const all = row(m, 'all').values
    expect(all['task.agent']).toEqual({ value: 'Codex', from: 'all', set: true })
    expect(all['task.effort']).toEqual({ value: 'default', from: 'default', set: false })
    const machine = row(m, `m:${HOST}`).values
    expect(machine['task.agent']).toEqual({ value: 'Codex', from: 'all', set: false })
    expect(machine['task.effort']).toEqual({ value: 'high', from: 'machine', set: true })
    expect(machine['space.maxTasks']).toEqual({ value: '4', from: 'machine', set: true })
    const gtm = row(m, `p:${HOST}:gtm`).values
    expect(gtm['task.model']).toEqual({ value: 'Opus 5.5', from: 'space', set: true })
    expect(gtm['task.effort']).toEqual({ value: 'high', from: 'machine', set: false })
    expect(gtm['merge.train']).toEqual({ value: '3', from: 'all', set: false })
    // a space with nothing of its own reads what the levels above it set
    const docs = row(m, `p:${HOST}:docs`).values
    expect(docs['task.agent']).toEqual({ value: 'Codex', from: 'all', set: false })
    expect(docs['space.maxTasks']).toEqual({ value: '4', from: 'machine', set: false })
  })

  test('a cell says in words what its slot runs on, and whether any of its keys is set in that row', () => {
    const s = fresh({ everywhere: { 'task.agent': 'pi', 'task.model': 'opencode-go/deepseek-v4.1-flash', 'task.effort': 'high' }, spaces: { gtm: { 'task.effort': 'low' } } })
    const m = matrix(s)
    expect(row(m, 'all').cells['task.0']).toEqual({ words: 'pi · opencode-go/deepseek-v4.1-flash · high', set: true, from: 'all' })
    expect(row(m, `p:${HOST}:gtm`).cells['task.0']).toEqual({ words: 'pi · opencode-go/deepseek-v4.1-flash · low', set: true, from: 'all' })
    expect(row(m, `p:${HOST}:docs`).cells['task.0']).toEqual({ words: 'pi · opencode-go/deepseek-v4.1-flash · high', set: false, from: 'all' })
    // Backup 1 is Codex by default, Backup 2 off: off reads "off" and is not set anywhere
    expect(row(m, 'all').cells['task.1']).toEqual({ words: 'Codex', set: false, from: 'default' })
    expect(row(m, 'all').cells['task.2']).toEqual({ words: 'off', set: false, from: 'default' })
  })

  test('a backup chain: an off in a space takes that backup out there only, the next one stays as Everywhere set it', () => {
    const s = fresh({ everywhere: { 'task.fallback2': 'pi', 'task.fallback2Model': 'opencode-go/deepseek-v4.1-flash' }, spaces: { gtm: { 'task.fallback': 'off' } } })
    const m = matrix(s)
    expect(row(m, `p:${HOST}:gtm`).cells['task.1']).toEqual({ words: 'off', set: true, from: 'space' })
    expect(row(m, `p:${HOST}:gtm`).cells['task.2']).toEqual({ words: 'pi · opencode-go/deepseek-v4.1-flash', set: false, from: 'all' })
    expect(row(m, 'all').cells['task.2']!.words).toBe('pi · opencode-go/deepseek-v4.1-flash')
    expect(row(m, `m:${HOST}`).values['task.fallback2']).toEqual({ value: 'pi', from: 'all', set: false })
  })

  test("the coordinators' backup model reads the tasks' backup's while it is at default, and says so", () => {
    const s = fresh({ everywhere: { 'backup.model': 'opencode-go/deepseek-v4.1-flash', 'coordinator.fallback': 'pi' } })
    const m = matrix(s)
    const cell = row(m, 'all').values['coordinator.fallbackModel']!
    expect(cell).toEqual({ value: 'opencode-go/deepseek-v4.1-flash', from: 'all', set: false, follows: 'backup.model' })
    // set in Everywhere itself, the row that sets it: strong
    expect(row(m, 'all').cells['coordinator.1']).toEqual({ words: 'pi · opencode-go/deepseek-v4.1-flash', set: true, from: 'all' })
    expect(row(m, `p:${HOST}:gtm`).cells['coordinator.1']).toEqual({ words: 'pi · opencode-go/deepseek-v4.1-flash', set: false, from: 'all' })
  })

  test('the model labels and CLI names the screen compares against its lists', () => {
    setModels('claude', undefined)
    const m = matrix(fresh({ everywhere: { 'task.agent': 'claude', 'task.model': 'claude-opus-5-5', 'reviewer.agent': 'pi' } }))
    expect(row(m, 'all').values['task.agent']!.value).toBe('Claude Code')
    expect(row(m, 'all').values['task.model']!.value).toBe('Opus 5.5')
    expect(row(m, 'all').cells['task.0']!.words).toBe('Claude Code · Opus 5.5')
    // a value that is no model the CLI has stays as written
    expect(row(m, 'all').values['reviewer.model']!.value).toBe('default')
    const odd = matrix(fresh({ everywhere: { 'task.agent': 'Codex', 'task.model': 'gpt-old' } }))
    expect(row(odd, 'all').values['task.model']!.value).toBe('gpt-old')
  })
})

describe('the models matrix: what each CLI takes', () => {
  test('a catalog per CLI of the table: its models (ids and labels) with the efforts each takes, and its own levels', () => {
    const m = matrix(fresh())
    const codex = m.catalog.Codex!
    expect(codex.known).toBe(true)
    expect(codex.models.map((x) => x.id)).toContain('gpt-6-sol')
    expect(codex.models.find((x) => x.id === 'gpt-6-sol')!.efforts).toContain('high')
    expect(codex.efforts).toEqual(['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].filter((l) => codex.efforts.includes(l)))
    expect(m.catalog['Claude Code']!.models.map((x) => x.label)).toContain('Opus 5.5')
    // pi lists its models only once asked: until then any id goes, and the catalog says so
    expect(m.catalog.pi).toEqual({ known: false, models: [], efforts: expect.arrayContaining(['low', 'high']) })
  })
})

describe('the words of a cell', () => {
  test('CLI, model and effort in words; default and off are left out', () => {
    expect(wordsOf('Codex', 'default', 'default')).toBe('Codex')
    expect(wordsOf('Claude Code', 'default', 'high')).toBe('Claude Code · high')
    expect(wordsOf('pi', 'opencode-go/deepseek-v4.1-flash', 'high')).toBe('pi · opencode-go/deepseek-v4.1-flash · high')
    expect(wordsOf('off', 'opencode-go/deepseek-v4.1-flash', 'high')).toBe('off')
    expect(wordsOf('Codex', 'gpt-6-sol', 'xhigh')).toBe('Codex · GPT-6-Sol · xhigh')
  })
})

describe('the demo world reads the same table', () => {
  test('models-matrix: its machine and spaces, with the demo levels, and a write at a space shows in its row', async () => {
    const world = new DemoWorld()
    const m = (await world.act({ type: 'models-matrix' })) as ModelsMatrix
    expect(m.machine.name).toBe('vm-str')
    expect(m.rows.map((r) => r.id)).toEqual(['all', 'm:vm-str', 'p:vm-str:gtm', 'p:vm-str:herdr-projects'])
    expect(row(m, 'p:vm-str:gtm').values['task.agent']).toEqual({ value: 'Codex', from: 'space', set: true })
    expect(await world.act({ type: 'setting', key: 'task.agent', value: 'pi', place: 'p:vm-str:herdr-projects' })).toMatchObject({ ok: true })
    const after = (await world.act({ type: 'models-matrix' })) as ModelsMatrix
    // its machine's effort (high) still applies: the cell reads the whole of it
    expect(row(after, 'p:vm-str:herdr-projects').cells['task.0']!.words).toBe('pi · high')
    expect(row(after, 'p:vm-str:herdr-projects').values['task.agent']).toEqual({ value: 'pi', from: 'space', set: true })
  })

  test('the chain actions: remove and reset in a space, the default written at Everywhere on every machine, and a model replaced', async () => {
    const world = new DemoWorld()
    const place = 'p:vm-str:gtm'
    const steps = async (id: string) => ((await world.act({ type: 'models-matrix' })) as ModelsMatrix).rows.find((r) => r.id === id)?.chains.task.steps ?? []
    // gtm runs Codex of its own: the chain it has, with Backup 1 as Everywhere's, takes a second entry and loses it again
    expect(await world.act({ type: 'model-chain', role: 'task', place, op: 'insert', at: 1, cli: 'pi' })).toEqual({ ok: true })
    expect((await steps(place)).map((x) => x.cli)).toEqual(['Codex', 'pi', 'Codex'])
    expect(await world.act({ type: 'model-chain', role: 'task', place, op: 'remove', at: 1 })).toEqual({ ok: true })
    expect((await steps(place)).map((x) => x.cli)).toEqual(['Codex', 'Codex'])
    // Make this the default: preview, then Everywhere has it, on every machine the demo has, and gtm follows it
    const preview = (await world.act({ type: 'chain-default', role: 'task', place })) as { ok: boolean; plan?: { follow: { name: string }[] } }
    expect(preview.ok).toBe(true)
    expect(preview.plan?.follow.map((x) => x.name)).toEqual(['gtm'])
    expect(await world.act({ type: 'chain-default', role: 'task', place, apply: true })).toMatchObject({ ok: true })
    for (const store of Object.values(world.stores)) expect(store.pick('task.agent', 'all')).toEqual({ value: 'Codex', from: 'all' })
    expect(world.stores['vm-str']?.pick('task.agent', { space: 'gtm' }).from).toBe('all')
    // Replace a model: Codex's own default is set by Everywhere now; the replacement is written there on every machine
    const named = (await world.act({ type: 'models-replace' })) as { named: { agent: string; model: string }[] }
    expect(named.named).toContainEqual(expect.objectContaining({ agent: 'Codex', model: 'default' }))
    expect(await world.act({ type: 'models-replace', from: { agent: 'Codex', model: 'default' }, to: { agent: 'Claude Code', model: 'claude-opus-5-5' }, apply: true })).toMatchObject({ ok: true })
    for (const store of Object.values(world.stores)) expect(store.pick('task.agent', 'all')).toEqual({ value: 'Claude Code', from: 'all' })
    // a refusal comes back as a result, never as an error
    expect(await world.act({ type: 'chain-default', role: 'task', place: 'all' })).toEqual({ ok: false, error: "This is Everywhere's chain already." })
    expect(await world.act({ type: 'models-replace', from: { agent: 'Codex', model: 'default' }, to: { agent: 'Codex', model: 'default' } })).toMatchObject({ ok: false })
  })
})

describe("the matrix's chains: each role's steps that are on, as a row reads them", () => {
  const chainsOf = (m: ModelsMatrix, id: string, role: 'task' | 'coordinator' | 'reviewer' | 'advisor' = 'task') => row(m, id).chains[role]

  test('the steps are the ones that are on, in order, with their words and which keys the row sets', () => {
    const s = fresh({ everywhere: { 'task.agent': 'pi', 'task.model': 'opencode-go/deepseek-v4.1-flash', 'task.effort': 'high', 'task.fallback2': 'pi' }, spaces: { gtm: { 'task.effort': 'low' } } })
    const m = matrix(s)
    // Backup 1 is Codex by default, Backup 2 is on, Backups 3 to 5 are off and are not steps
    expect(chainsOf(m, 'all').steps).toEqual([
      { slot: 'task.0', cli: 'pi', model: 'opencode-go/deepseek-v4.1-flash', effort: 'high', key: 'pi.opencode-go/deepseek-v4.1-flash', set: { cli: true, model: true, effort: true } },
      { slot: 'task.1', cli: 'Codex', model: '', effort: '', key: 'codex/unknown', set: { cli: false, model: false, effort: false } },
      { slot: 'task.2', cli: 'pi', model: '', effort: '', key: 'pi/unknown', set: { cli: true, model: false, effort: false } },
    ])
    // gtm sets only an effort of its own: the other keys are Everywhere's, and the chain says where they come from
    const gtm = chainsOf(m, `p:${HOST}:gtm`)
    expect(gtm.steps[0]).toEqual({
      slot: 'task.0',
      cli: 'pi',
      model: 'opencode-go/deepseek-v4.1-flash',
      effort: 'low',
      key: 'pi.opencode-go/deepseek-v4.1-flash',
      set: { cli: false, model: false, effort: true },
    })
    expect(gtm.from).toBe('all')
    // Everywhere sets all it has, but not Backup 1 (Codex, by default): its keys come from the default
    expect(chainsOf(m, 'all').from).toBe('default')
    // a space that sets nothing reads Everywhere's chain
    expect(chainsOf(m, `p:${HOST}:docs`).steps.map((x) => x.cli)).toEqual(['pi', 'Codex', 'pi'])
    expect(chainsOf(m, `p:${HOST}:docs`).steps.every((x) => !x.set.cli && !x.set.model && !x.set.effort)).toBe(true)
  })

  test("a role that is off has no steps (the advisor's primary), and a row that sets every key of a chain says where nothing comes from", () => {
    const m = matrix(fresh({ everywhere: { 'advisor.agent': 'off' } }))
    expect(chainsOf(m, 'all', 'advisor').steps).toEqual([])
    const all = Object.fromEntries(
      ['task.agent', 'task.model', 'task.effort', 'task.fallback', 'backup.model', 'backup.effort'].map((k) => [k, k === 'task.agent' ? 'Codex' : k === 'task.fallback' ? 'pi' : 'default']),
    )
    const full = matrix(fresh({ spaces: { gtm: all } }))
    expect(chainsOf(full, `p:${HOST}:gtm`).from).toBe('space')
  })

  test('a step that cannot start says why: a 0 in the caps, a model off the available list, or a provider that is out', () => {
    setModels('claude', undefined)
    setScope('claude', ['claude-sonnet-*'])
    try {
      const s = fresh({
        everywhere: {
          'task.agent': 'Claude Code',
          'task.model': 'claude-opus-5-5',
          'task.fallback': 'Claude Code',
          'backup.model': 'claude-sonnet-5-5',
          'task.fallback2': 'Codex',
          'task.fallback2Model': 'gpt-6-sol',
          'task.fallback3': 'Codex',
          'task.fallback3Model': 'gpt-6-luna',
        },
        machine: { 'models.maxAtOnce': 'codex/gpt-6-sol=0' },
      })
      const m = modelsMatrix(s, { host: HOST, name: 'box' }, SPACES, { out: (key) => (key === 'codex/gpt-6-luna' ? { until: 'Today 17:00' } : undefined) })
      const marks = chainsOf(m, 'all').steps.map((x) => x.mark)
      // Opus is off the list, Sonnet is on it, gpt-6-sol is at 0, gpt-6-luna's provider is out until 17:00. A block names the
      // entry that does it and the level it is set at: Everywhere reads this machine's caps (set there), and the model has
      // an entry of its own there, so nothing broader blocks it
      expect(marks).toEqual([
        { why: 'unavailable' },
        undefined,
        { why: 'blocked', blocked: { blocked: 'codex/gpt-6-sol = 0, set at this machine', key: 'codex/gpt-6-sol', scope: 'machine' } },
        { why: 'out', until: 'Today 17:00' },
      ])
      // the same read of a space: its own sub-limit at 0 blocks there only
      const t = fresh({ everywhere: { 'task.agent': 'Codex', 'task.model': 'gpt-6-sol', 'task.fallback': 'off' }, spaces: { gtm: { 'models.maxAtOnce': 'codex/gpt-6-sol=0' } } })
      const n = matrix(t)
      expect(chainsOf(n, `p:${HOST}:gtm`).steps[0]?.mark).toEqual({
        why: 'blocked',
        blocked: { blocked: 'codex/gpt-6-sol = 0, set at gtm', key: 'codex/gpt-6-sol', scope: 'space', space: 'gtm' },
      })
      expect(chainsOf(n, `p:${HOST}:docs`).steps[0]?.mark).toBeUndefined()
      expect(chainsOf(n, 'all').steps[0]?.mark).toBeUndefined()
    } finally {
      setScope('claude', undefined)
    }
  })

  test('a block set at Everywhere says so (and its Unblock writes there); one set at this machine says this machine', () => {
    // Everywhere: claude=0, and no cap of this machine's own, so that is the level the block is set at
    const all = matrix(fresh({ everywhere: { 'task.agent': 'Claude Code', 'models.maxAtOnce': 'claude=0' } }))
    expect(chainsOf(all, 'all').steps[0]?.mark).toEqual({
      why: 'blocked',
      blocked: { blocked: 'claude = 0, set at Everywhere', key: 'claude/claude-opus-5-5', scope: 'all', broader: true },
    })
    // this machine sets its own: the same block is its own, and the mark says this machine
    const machine = matrix(fresh({ everywhere: { 'task.agent': 'Claude Code' }, machine: { 'models.maxAtOnce': 'claude=0' } }))
    expect(chainsOf(machine, 'all').steps[0]?.mark).toMatchObject({ blocked: { scope: 'machine', broader: true } })
    // a model already given its own entry over the broader 0 is no blocked step at all
    const lifted = matrix(fresh({ everywhere: { 'task.agent': 'Claude Code', 'task.model': 'claude-haiku-5-5', 'models.maxAtOnce': 'claude=0, claude/claude-haiku-5-5=1' } }))
    expect(chainsOf(lifted, 'all').steps[0]?.mark).toBeUndefined()
  })

  test('a row whose own chain is the very one it would inherit says so; one that differs, or sets nothing, does not', () => {
    const chain = { 'task.agent': 'Codex', 'task.model': 'gpt-6-sol' }
    const s = fresh({ everywhere: { ...chain }, machine: { 'task.effort': 'high' }, spaces: { gtm: { ...chain }, docs: { 'task.model': 'gpt-6-luna' }, web: { 'task.effort': 'high' } } })
    const m = matrix(s, [...SPACES, { key: 'web', name: 'web' }])
    // gtm sets the chain Everywhere says (and the machine's effort is not in it: gtm reads effort high from the machine, which differs from its own default? no, it sets none)
    expect(chainsOf(m, `p:${HOST}:docs`).same).toBeUndefined()
    // web sets an effort the machine already says: its chain is the machine's
    expect(chainsOf(m, `p:${HOST}:web`).same).toBe(true)
    // the machine sets an effort that differs from Everywhere's, and Everywhere never repeats anything
    expect(chainsOf(m, `m:${HOST}`).same).toBeUndefined()
    expect(chainsOf(m, 'all').same).toBeUndefined()
    // gtm sets agent and model, which are Everywhere's, but its effort is the machine's: it reads the same chain as above it
    expect(chainsOf(m, `p:${HOST}:gtm`).same).toBe(true)
    // a role the row sets nothing of is never "the same"
    expect(chainsOf(m, `p:${HOST}:web`, 'coordinator').same).toBeUndefined()
  })
})
