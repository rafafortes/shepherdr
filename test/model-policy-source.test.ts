// The model policy on the live source and in the demo: the four actions answer the view and each write's answer, an admit
// applied changes the tasks' chain the settings give and undo puts it back, and the demo's own policy lists its free model
// and round-trips an apply and an undo. Every CLI is read through a fake read, never a real CLI.
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Model } from '../server/live/models.ts'
import type { ModelPolicyView } from '../shared/model-policy.ts'
import { POLICY_KEY } from '../shared/model-policy.ts'
import { tmp } from './tmp.ts'

const home = tmp('model-policy-source')
process.env.SHEPHERDR_HOME = home
process.env.HERDR_SOCKET_PATH = join(home, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN

const { LiveSource } = await import('../server/live/source.ts')
const { DemoWorld } = await import('../server/demo/world.ts')
const { DEMO_HOST } = await import('../server/demo/data.ts')

const src = new LiveSource()
afterAll(() => src.stop())

const DAY = 86_400_000
const NOW = Date.now()
const FREE = { cost: { input: 0, output: 0 } }

const m = (id: string, meta?: Model['meta']): Model => ({ id, label: id, efforts: [], ...(meta ? { meta } : {}) })
/** a fake read: the list each CLI is given, and nothing (a failed read) for a CLI that is not */
const reading = (lists: Partial<Record<string, Model[]>>) => async (kind: string) => {
  const models = lists[kind]
  return models ? { models, efforts: [] as string[] } : undefined
}

/** the model keys the tasks' chain runs on this machine, in order, the off positions left out */
const chainKeys = (s: { chainAt(role: 'task', l: 'machine'): { cli: string; model: string }[] }) =>
  s
    .chainAt('task', 'machine')
    .filter((e) => e.cli !== 'off')
    .map((e) => e.model)

describe('the model policy on the live source', () => {
  test('off until suggest: the view proposes nothing, and a write is answered with the view it leaves', async () => {
    const v = (await src.act({ type: 'model-policy' })) as ModelPolicyView
    expect(v).toMatchObject({ mode: 'off', proposals: [], notes: [], dismissed: 0, applied: [] })
    const answer = (await src.act({ type: 'model-policy-apply', id: 'admit:opencode.opencode/x' })) as { ok: boolean; error?: string; policy: ModelPolicyView }
    expect(answer).toMatchObject({ ok: false, error: 'The model policy is off.', policy: { mode: 'off' } })
  })

  test('suggest: a free model a CLI lists after its baseline is proposed, and applying it changes the chain; undo puts it back', async () => {
    expect(src.settings.set(POLICY_KEY, 'suggest', 'all').ok).toBe(true)
    await src.refreshCatalog(NOW - 3 * DAY, reading({ opencode: [m('opencode/minimax-free', FREE)] }))
    await src.refreshCatalog(NOW - DAY, reading({ opencode: [m('opencode/minimax-free', FREE), m('opencode/nova-free', FREE)] }))
    const id = 'admit:opencode.opencode/nova-free'
    const v = (await src.act({ type: 'model-policy' })) as ModelPolicyView
    expect(v.mode).toBe('suggest')
    expect(v.proposals.map((p) => p.id)).toContain(id)
    expect(chainKeys(src.settings)).not.toContain('opencode/nova-free')

    const applied = (await src.act({ type: 'model-policy-apply', id })) as { ok: boolean; error?: string; policy: ModelPolicyView }
    expect(applied.ok).toBe(true)
    expect(chainKeys(src.settings)).toContain('opencode/nova-free')
    expect(applied.policy.applied.map((a) => a.id)).toEqual([id])

    const undone = (await src.act({ type: 'model-policy-undo', id })) as { ok: boolean; policy: ModelPolicyView }
    expect(undone.ok).toBe(true)
    expect(chainKeys(src.settings)).not.toContain('opencode/nova-free')
    expect(undone.policy.applied[0]?.undone).toEqual(expect.any(Number))
  })

  test('a dismissed proposal is answered as dismissed; an id that is no proposal is refused with the reason', async () => {
    const id = 'admit:opencode.opencode/minimax-free'
    expect(((await src.act({ type: 'model-policy' })) as ModelPolicyView).proposals.map((p) => p.id)).toContain(id)
    expect(await src.act({ type: 'model-policy-dismiss', id })).toMatchObject({ ok: true, policy: { dismissed: 1 } })
    expect(((await src.act({ type: 'model-policy' })) as ModelPolicyView).proposals.map((p) => p.id)).not.toContain(id)
    expect(await src.act({ type: 'model-policy-dismiss', id: 'admit:opencode.opencode/none' })).toMatchObject({
      ok: false,
      error: 'There is no such proposal now: look at the plan again.',
    })
  })
})

describe("the demo's model policy", () => {
  test('lists its free model as an admit, and an apply then an undo put its chain back', async () => {
    const demo = new DemoWorld()
    const id = 'admit:opencode.opencode/demo-nova-free'
    const v = (await demo.act({ type: 'model-policy' })) as ModelPolicyView
    expect(v.mode).toBe('suggest')
    expect(v.proposals.map((p) => p.id)).toContain(id)
    const before = chainKeys(demo.stores[DEMO_HOST])

    expect(await demo.act({ type: 'model-policy-apply', id })).toMatchObject({ ok: true, policy: { applied: [expect.objectContaining({ id })] } })
    expect(chainKeys(demo.stores[DEMO_HOST])).toContain('opencode/demo-nova-free')
    expect(await demo.act({ type: 'model-policy-undo', id })).toMatchObject({ ok: true })
    expect(chainKeys(demo.stores[DEMO_HOST])).toEqual(before)
  })
})
