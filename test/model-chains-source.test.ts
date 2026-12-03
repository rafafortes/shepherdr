// Settings → Models, the live source's side of the chain writes: the model-chain action's remove and reset, "Make this the
// default" and "Replace a model…" (a preview first, then one write that the engine and the screens learn of), and the
// matrix's marks on a step whose provider is out (the engine's own read).
import { afterAll, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import type { ChainDefaultResult, ModelReplaceResult, ModelsMatrix } from '../shared/types.ts'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('model-chains-source')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
process.env.PI_CODING_AGENT_DIR = tmp('model-chains-source-pi')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')

const src = new LiveSource()
afterAll(() => src.stop())

const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'
async function space(name: string) {
  const dir = tmp('model-chains-repo')
  execSync(REPO, { cwd: dir, shell: '/bin/sh' })
  const p = await src.places.add(dir, name)
  return { name: p.name, place: placeId.space(p.name) }
}
const SAME = { 'task.agent': 'Claude Code', 'task.model': 'claude-opus-5-5', 'task.fallback': 'Codex', 'backup.model': 'gpt-6-sol' }
const setAt = (key: string, value: string | null, place: string) => src.act({ type: 'setting', key, value, place })
const matrix = async () => (await src.act({ type: 'models-matrix' })) as ModelsMatrix
const rowOf = (m: ModelsMatrix, id: string) => {
  const found = m.rows.find((r) => r.id === id)
  if (!found) throw new Error(`no row ${id}`)
  return found
}

describe('the model-chain action: remove and reset', () => {
  test("Remove takes an entry out of a space's chain and compacts it; Reset gives the whole chain back", async () => {
    const gtm = await space('mc-remove')
    for (const [k, v] of Object.entries({ ...SAME, 'task.fallback2': 'pi', 'task.fallback3': 'OpenCode' })) await setAt(k, v, gtm.place)
    expect(await src.act({ type: 'model-chain', role: 'task', place: gtm.place, op: 'remove', at: 1 })).toEqual({ ok: true })
    const steps = rowOf(await matrix(), gtm.place).chains.task.steps
    expect(steps.map((x) => x.cli)).toEqual(['Claude Code', 'pi', 'OpenCode'])
    // a refusal says why and writes nothing
    expect(await src.act({ type: 'model-chain', role: 'task', place: gtm.place, op: 'remove', at: 5 })).toEqual({ ok: false, error: 'That position has no entry to remove.' })
    expect(await src.act({ type: 'model-chain', role: 'task', place: gtm.place, op: 'reset' })).toEqual({ ok: true })
    const after = rowOf(await matrix(), gtm.place)
    expect(after.cells['task.0']?.set).toBe(false)
    expect(after.chains.task.steps.map((x) => x.set.cli)).toEqual([false, false])
  })
})

describe('Make this the default', () => {
  test('previews first and writes nothing; applies as one write that names every place; the engine and the screens learn of it', async () => {
    const a = await space('mc-default-a')
    const b = await space('mc-default-b')
    const c = await space('mc-default-c')
    for (const sp of [a, b]) for (const [k, v] of Object.entries(SAME)) await setAt(k, v, sp.place)
    await setAt('task.model', 'claude-sonnet-5-5', c.place)
    const released: number[] = []
    const release = src.engine.release.bind(src.engine)
    src.engine.release = (() => {
      released.push(1)
      return release()
    }) as never
    try {
      const preview = (await src.act({ type: 'chain-default', role: 'task', place: a.place })) as ChainDefaultResult
      expect(preview.ok).toBe(true)
      expect(preview.plan?.follow.map((x) => x.name)).toEqual([a.name, b.name])
      expect(preview.plan?.chain).toEqual(['Claude Code · Opus 5.5', 'Codex · GPT-6-Sol'])
      expect(src.settings.pick('task.agent', 'all').from).toBe('default')
      expect(released).toEqual([])
      const done = (await src.act({ type: 'chain-default', role: 'task', place: a.place, apply: true })) as ChainDefaultResult
      expect(done.ok).toBe(true)
      expect(src.settings.pick('task.model', 'all')).toEqual({ value: 'claude-opus-5-5', from: 'all' })
      expect(src.settings.pick('task.model', { space: a.name }).from).toBe('all')
      expect(src.settings.pick('task.model', { space: b.name }).from).toBe('all')
      expect(src.settings.pick('task.model', { space: c.name })).toEqual({ value: 'claude-sonnet-5-5', from: 'space' })
      // a task-chain write is looked at by the engine again
      expect(released.length).toBeGreaterThan(0)
      // nothing is left to do, and it says so
      expect(await src.act({ type: 'chain-default', role: 'task', place: a.place })).toMatchObject({ ok: false })
      expect(await src.act({ type: 'chain-default', role: 'task', place: 'all' })).toEqual({ ok: false, error: "This is Everywhere's chain already." })
    } finally {
      src.engine.release = release
      for (const [k] of Object.entries(SAME)) await setAt(k, null, 'all')
    }
  })
})

describe('Make this the default, for the levels chosen', () => {
  test('the machine in between: nothing is read unless it is chosen too; a choice is one write that names every level it resets, and the engine looks again', async () => {
    const a = await space('mc-pick-a')
    const b = await space('mc-pick-b')
    const machine = (await src.act({ type: 'models-matrix' })) as ModelsMatrix
    const mid = machine.machine.id
    await setAt('task.agent', 'Claude Code', mid)
    await setAt('task.model', 'claude-haiku-5-5', mid)
    for (const [k, v] of Object.entries({ ...SAME, 'task.model': 'claude-opus-5-5' })) for (const sp of [a, b]) await setAt(k, v, sp.place)
    await setAt('task.model', 'claude-sonnet-5-5', a.place)
    const released: number[] = []
    const release = src.engine.release.bind(src.engine)
    src.engine.release = (() => {
      released.push(1)
      return release()
    }) as never
    try {
      // as it always was: Everywhere only, every level keeps its own, and the preview says nobody reads the default
      const plain = (await src.act({ type: 'chain-default', role: 'task', place: a.place })) as ChainDefaultResult
      expect(plain.plan?.follow).toEqual([])
      expect(plain.plan?.reads.filter((x) => [mid, a.place, b.place].includes(x.id)).map((x) => x.from)).toEqual(['own', 'own', 'own'])
      // every level that sets a chain is offered, and 'all' checks them all: the preview is the plan the apply writes
      const all = (await src.act({ type: 'chain-default', role: 'task', place: a.place, reset: 'all' })) as ChainDefaultResult
      expect(all.plan?.own.filter((x) => [mid, a.place, b.place].includes(x.id)).map((x) => [x.name, x.reset])).toEqual([
        [machine.machine.name, true],
        [a.name, true],
        [b.name, true],
      ])
      expect(all.plan?.reads.filter((x) => [mid, a.place, b.place].includes(x.id)).map((x) => x.from)).toEqual(['everywhere', 'everywhere', 'everywhere'])
      expect(src.settings.pick('task.agent', 'all').from).toBe('default')
      // the machine kept: the spaces reset read its chain, said before the write
      const spaces = (await src.act({ type: 'chain-default', role: 'task', place: a.place, reset: [a.place, b.place] })) as ChainDefaultResult
      expect(spaces.plan?.reads.filter((x) => [mid, a.place, b.place].includes(x.id)).map((x) => x.from)).toEqual(['own', 'machine', 'machine'])
      expect(released).toEqual([])
      // applied with the ids it was asked about: Everywhere, then each level's own keys, in one write
      const done = (await src.act({ type: 'chain-default', role: 'task', place: a.place, reset: [mid, b.place], apply: true })) as ChainDefaultResult
      expect(done.ok).toBe(true)
      expect(done.plan?.writes.filter((w) => w.place !== 'all').map((w) => w.place)).toContain(mid)
      expect(done.plan?.writes.filter((w) => w.place !== 'all').map((w) => w.place)).toContain(b.place)
      expect(src.settings.pick('task.model', 'machine').from).toBe('all')
      expect(src.settings.pick('task.model', { space: b.name }).from).toBe('all')
      // the source keeps its own, as it was left out
      expect(src.settings.pick('task.model', { space: a.name })).toEqual({ value: 'claude-sonnet-5-5', from: 'space' })
      expect(released.length).toBeGreaterThan(0)
      // an unknown level is refused with nothing written
      expect(await src.act({ type: 'chain-default', role: 'task', place: a.place, reset: ['p:nowhere:nope'], apply: true })).toEqual({ ok: false, error: 'No such level.' })
      // a level left unchecked keeps what it runs now: the source changes its model, and b, which only follows, has the chain
      // it ran written as its own in the same write as the new default
      await setAt('task.model', 'claude-opus-5-5', a.place)
      const kept = (await src.act({ type: 'chain-default', role: 'task', place: a.place, reset: [a.place], keep: [b.place], apply: true })) as ChainDefaultResult
      expect(kept.ok).toBe(true)
      expect(kept.plan?.pinned).toEqual([{ id: b.place, name: b.name }])
      expect(kept.plan?.writes.some((w) => w.place === b.place)).toBe(false)
      expect(src.settings.pick('task.model', 'all').value).toBe('claude-opus-5-5')
      expect(src.settings.pick('task.model', { space: b.name })).toEqual({ value: 'claude-sonnet-5-5', from: 'space' })
      expect(src.settings.pick('task.model', { space: a.name }).from).toBe('all')
      expect(await src.act({ type: 'chain-default', role: 'task', place: a.place, reset: 'all', keep: ['p:nowhere:nope'] })).toEqual({ ok: false, error: 'No such level.' })
    } finally {
      src.engine.release = release
      src.settings.resetChain('task', { space: b.name })
      for (const k of Object.keys(SAME)) await setAt(k, null, 'all')
      for (const k of Object.keys(SAME)) for (const place of [mid, a.place, b.place]) await setAt(k, null, place)
    }
  })
})

describe('Replace a model…', () => {
  test('lists the models slots set, previews every slot it changes, then replaces them in one write', async () => {
    const a = await space('mc-replace-a')
    const b = await space('mc-replace-b')
    await setAt('task.agent', 'Claude Code', a.place)
    await setAt('task.model', 'claude-opus-5-5', a.place)
    await setAt('reviewer.agent', 'Claude Code', b.place)
    await setAt('reviewer.model', 'claude-opus-5-5', b.place)
    const listed = (await src.act({ type: 'models-replace' })) as ModelReplaceResult
    expect(listed.ok).toBe(true)
    expect(listed.named.find((x) => x.model === 'claude-opus-5-5')).toMatchObject({ agent: 'Claude Code', label: 'Claude Code · Opus 5.5', slots: 2 })
    const from = { agent: 'Claude Code', model: 'claude-opus-5-5' }
    const to = { agent: 'Codex', model: 'gpt-6-sol' }
    const preview = (await src.act({ type: 'models-replace', from, to })) as ModelReplaceResult
    expect(preview.plan?.slots.map((x) => [x.level, x.title, x.position])).toEqual([
      [a.name, 'Tasks', 'Primary'],
      [b.name, 'Reviewer', 'Primary'],
    ])
    expect(src.settings.pick('task.agent', { space: a.name }).value).toBe('Claude Code')
    const done = (await src.act({ type: 'models-replace', from, to, apply: true })) as ModelReplaceResult
    expect(done.ok).toBe(true)
    expect(src.settings.pick('task.agent', { space: a.name })).toEqual({ value: 'Codex', from: 'space' })
    expect(src.settings.pick('reviewer.model', { space: b.name })).toEqual({ value: 'gpt-6-sol', from: 'space' })
    // a refusal is said with the models still listed
    const refused = (await src.act({ type: 'models-replace', from: to, to: { agent: 'Codex', model: 'gpt-nope' } })) as ModelReplaceResult
    expect(refused).toMatchObject({ ok: false, error: 'Codex has no model gpt-nope.' })
    expect(refused.named.length).toBeGreaterThan(0)
  })
})

describe("the table's marks come from the engine", () => {
  test('a step whose provider is out says until when, as the engine reads it', async () => {
    const gtm = await space('mc-out')
    await setAt('task.agent', 'Codex', gtm.place)
    await setAt('task.model', 'gpt-6-sol', gtm.place)
    const was = src.engine.outNow
    src.engine.outNow = (key: string) => (key.startsWith('codex/') ? { until: 'Today 21:00' } : undefined)
    try {
      expect(rowOf(await matrix(), gtm.place).chains.task.steps[0]?.mark).toEqual({ why: 'out', until: 'Today 21:00' })
    } finally {
      src.engine.outNow = was
    }
    expect(rowOf(await matrix(), gtm.place).chains.task.steps[0]?.mark).toBeUndefined()
  })
})
