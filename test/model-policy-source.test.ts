// The model policy on the live source and in the demo: the four actions answer the view and each write's answer, an admit
// applied changes the tasks' chain the settings give and undo puts it back, a new proposal is one card in the home chat,
// `shepherdr models plan` reads the plan and applies, dismisses or undoes a proposal (never from an agent's chat), and the
// demo's own policy lists its free model and round-trips an apply and an undo. Every CLI is read through a fake read, never a
// real CLI.
import { afterAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXERCISE_VERSION } from '../server/live/model-test.ts'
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
const { ModelCatalog } = await import('../server/live/model-catalog.ts')
const { placeId } = await import('../server/live/places.ts')

const src = new LiveSource()
afterAll(() => src.stop())

const DAY = 86_400_000
const NOW = Date.now()
// the live source runs no model test yet (nothing records one), so the free models this file offers are seeded as passed, as a
// test that ran would leave them: each is offered as it was before the test gate
const PASSED = { at: NOW - DAY, result: 'pass' as const, why: '13 of 13 cases', ms: 20_000, exercise: EXERCISE_VERSION, tries: 1 }
for (const key of ['opencode.opencode/minimax-free', 'opencode.opencode/nova-free', 'opencode.opencode/lumen-free']) src.tests.seed(key, PASSED)
const FREE = { cost: { input: 0, output: 0 } }
const GROUP_ONLY = 'group:only-free'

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
    expect(v).toMatchObject({ mode: 'off', proposals: [], notes: [], dismissed: 0, groups: [], applied: [] })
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

  test('a chain group is on the view, and the same action applies it in one write; undo puts the chain back', async () => {
    const before = chainKeys(src.settings)
    const v = (await src.act({ type: 'model-policy' })) as ModelPolicyView
    expect(v.groups.map((g) => g.id)).toContain(GROUP_ONLY)
    const applied = (await src.act({ type: 'model-policy-apply', id: GROUP_ONLY })) as { ok: boolean; policy: ModelPolicyView }
    expect(applied.ok).toBe(true)
    expect(applied.policy.applied.at(-1)).toMatchObject({ id: GROUP_ONLY, title: "Tasks' chain: Only frees" })
    expect(chainKeys(src.settings)).toContain('opencode/minimax-free')
    expect(await src.act({ type: 'model-policy-undo', id: GROUP_ONLY })).toMatchObject({ ok: true })
    expect(chainKeys(src.settings)).toEqual(before)
  })
})

describe('the policy in the home chat and on `shepherdr models plan`', () => {
  const LUMEN = 'opencode.opencode/lumen-free'
  const LUMEN_ID = `admit:${LUMEN}`
  /** the model id the chain runs, as chainKeys reads it */
  const LUMEN_MODEL = 'opencode/lumen-free'
  const TITLE = 'Try opencode/lumen-free, a free model'
  const TAIL = 'Settings → Models → Policy, or shepherdr models plan.'
  const MINIMAX_ID = 'admit:opencode.opencode/minimax-free'
  const cli = (args: string[], ctx: { chat?: string } = {}) => src.cli(['models', 'plan', ...args], ctx)
  // the cards the policy and the catalog posted to the home chat, each kind from its start
  const cards = (kind: string) =>
    src.chats
      .log(placeId.home())
      .posted.filter((p) => p.id.startsWith(kind))
      .map((p) => p.card?.text)

  test('a new free model in suggest mode is one policy card, once; the catalog says its own card too', async () => {
    expect(src.settings.set(POLICY_KEY, 'suggest', 'all').ok).toBe(true)
    src.catalog = new ModelCatalog(true)
    const minimax = m('opencode/minimax-free', FREE)
    const lumen = m('opencode/lumen-free', FREE)
    // the home chat is open on a screen, so the card is pushed to that screen as well as kept
    src.watch([placeId.home()], [])
    // the baseline: what is listed now is told of, so the new model is the only news
    await src.refreshCatalog(NOW - 3 * DAY, reading({ opencode: [minimax] }))
    const policyBefore = cards('model-policy:').length
    const catalogBefore = cards('model-catalog:').length
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [minimax, lumen] }))
    expect(cards('model-policy:').slice(policyBefore)).toEqual([`Model policy: 1 new proposal: ${TITLE}. ${TAIL}`])
    expect(
      cards('model-catalog:')
        .slice(catalogBefore)
        .some((t) => t?.startsWith('New free model: opencode.opencode/lumen-free')),
    ).toBe(true)
    // a second read of the same list says nothing more about the policy
    await src.refreshCatalog(NOW - DAY, reading({ opencode: [minimax, lumen] }))
    expect(cards('model-policy:')).toHaveLength(policyBefore + 1)
    src.watch([], [])
  })

  test('the plan in words, and --json is the view', async () => {
    const words = await cli([])
    expect(words).toMatchObject({ code: 0 })
    expect(words.out).toContain("Model policy: suggest, on the tasks' chain set Everywhere.")
    expect(words.out).toContain(`${LUMEN_ID}\n${TITLE}\n`)
    expect(words.out).toContain('To apply one: shepherdr models plan apply <id> (dismiss <id> hides it for 30 days).')
    const json = JSON.parse((await cli(['--json'])).out) as ModelPolicyView
    expect(json.mode).toBe('suggest')
    expect(json.proposals.map((p) => p.id)).toContain(LUMEN_ID)
  })

  test("an agent's chat reads the plan, and is refused each write with the human's sentence", async () => {
    const chat = placeId.home()
    const refused = "A proposal of the model policy is the human's to apply, dismiss or undo: tell the human which one and why.\n"
    for (const verb of ['apply', 'dismiss', 'undo']) expect(await cli([verb, LUMEN_ID], { chat })).toEqual({ out: refused, code: 1 })
    expect(await cli([], { chat })).toMatchObject({ code: 0 })
  })

  test('the words a write needs: an id, a known verb, and the error an unknown id gets', async () => {
    expect(await cli(['nope'])).toEqual({ out: 'shepherdr models plan takes apply, dismiss or undo with a proposal\'s id, or nothing; not "nope".\n', code: 1 })
    expect(await cli(['apply'])).toEqual({ out: 'shepherdr models plan apply <id>: the id of a proposal, as the plan shows it.\n', code: 1 })
    expect(await cli(['apply', 'admit:opencode.opencode/none'])).toEqual({
      out: 'That proposal no longer holds: the settings or the model lists changed. Look at the plan again.\n',
      code: 1,
    })
    expect(await cli(['dismiss', 'admit:opencode.opencode/none'])).toEqual({ out: 'There is no such proposal now: look at the plan again.\n', code: 1 })
  })

  test('apply, then undo, then dismiss: each answered in words, and the plan shows what was applied and what is dismissed', async () => {
    expect(chainKeys(src.settings)).not.toContain(LUMEN_MODEL)
    expect(await cli(['apply', LUMEN_ID])).toEqual({ out: `Applied: ${TITLE}.\n`, code: 0 })
    expect(chainKeys(src.settings)).toContain(LUMEN_MODEL)
    expect((await cli([])).out).toContain(`Applied:\n`)
    expect((await cli([])).out).toContain(`(${LUMEN_ID}) · shepherdr models plan undo ${LUMEN_ID}`)

    expect(await cli(['undo', LUMEN_ID])).toEqual({ out: `Undone: ${TITLE}.\n`, code: 0 })
    expect(chainKeys(src.settings)).not.toContain(LUMEN_MODEL)
    expect(await cli(['undo', LUMEN_ID])).toEqual({ out: 'Nothing to undo: no applied proposal of that id is left.\n', code: 1 })

    // the minimax offer was dismissed by the policy tests above, and the lumen one is dismissed here: two hidden
    expect(await cli(['dismiss', LUMEN_ID])).toEqual({ out: `Dismissed ${LUMEN_ID} for 30 days.\n`, code: 0 })
    const out = (await cli([])).out
    expect(out).toContain('2 dismissed.')
    expect(out.split('\n')).not.toContain(LUMEN_ID)
    expect(out.split('\n')).not.toContain(MINIMAX_ID)
  })

  test('a chain group on the command line: applied and undone in words, and a dismiss is refused', async () => {
    const before = chainKeys(src.settings)
    expect(await cli(['apply', GROUP_ONLY])).toEqual({ out: "Applied: Tasks' chain: Only frees.\n", code: 0 })
    expect(chainKeys(src.settings)).toContain(LUMEN_MODEL)
    expect(await cli(['undo', GROUP_ONLY])).toEqual({ out: "Undone: Tasks' chain: Only frees.\n", code: 0 })
    expect(chainKeys(src.settings)).toEqual(before)
    expect(await cli(['dismiss', GROUP_ONLY])).toEqual({
      out: 'A group is not dismissed: it is one of the chains on offer, and applying nothing leaves the chain as it is.\n',
      code: 1,
    })
  })

  test('off: the plan says so, with what was applied, and the chat still reads it', async () => {
    expect(src.settings.set(POLICY_KEY, 'off', 'all').ok).toBe(true)
    expect((await cli([])).out.startsWith('The model policy is off. The human turns it on in Settings → Models → Policy')).toBe(true)
    expect(await cli(['apply', LUMEN_ID])).toEqual({ out: 'The model policy is off.\n', code: 1 })
    expect(src.settings.set(POLICY_KEY, 'suggest', 'all').ok).toBe(true)
  })
})

describe("the demo's model policy", () => {
  test('lists its free model as an admit, and an apply then an undo put its chain back', async () => {
    const demo = new DemoWorld()
    const id = 'admit:opencode.opencode/demo-nova-free'
    const v = (await demo.act({ type: 'model-policy' })) as ModelPolicyView
    expect(v.mode).toBe('suggest')
    expect(v.proposals.map((p) => p.id)).toContain(id)
    expect(v.groups.map((g) => g.id)).toContain(GROUP_ONLY)
    // the demo's two free OpenCode models passed their seeded tests, and no other free model is queued
    expect(v.tests).toEqual({ waiting: 0, passed: 2, failed: 0 })
    const before = chainKeys(demo.stores[DEMO_HOST])

    expect(await demo.act({ type: 'model-policy-apply', id })).toMatchObject({ ok: true, policy: { applied: [expect.objectContaining({ id })] } })
    expect(chainKeys(demo.stores[DEMO_HOST])).toContain('opencode/demo-nova-free')
    expect(await demo.act({ type: 'model-policy-undo', id })).toMatchObject({ ok: true })
    expect(chainKeys(demo.stores[DEMO_HOST])).toEqual(before)
  })
})

describe('the looks at the caps, taken by each catalog read in suggest mode', () => {
  const KEY = 'opencode.opencode/minimax-free'

  test('a catalog read looks at a model with a cap of its own, and counts it at the cap when a run of it holds the cap', async () => {
    expect(src.settings.set(POLICY_KEY, 'suggest', 'all').ok).toBe(true)
    expect(src.settings.set('models.maxAtOnce', `${KEY}=1`, 'all').ok).toBe(true)
    const real = src.engine.runs
    const day = String(Math.floor(NOW / DAY))
    const looks = () => (JSON.parse(readFileSync(join(home, 'model-policy.json'), 'utf8')) as { load: Record<string, Record<string, unknown>> }).load[KEY]
    try {
      // a run of the model, as the engine lists the runs the caps count: it holds the cap of 1
      src.engine.runs = () => [{ key: KEY, space: '~', role: 'task' as const }]
      await src.refreshCatalog(NOW, reading({ opencode: [m('opencode/minimax-free', FREE)] }))
      expect(looks()).toEqual({ [day]: { seen: 1, full: 1 } })
      // no run: a look, not at the cap
      src.engine.runs = () => []
      await src.refreshCatalog(NOW + 1000, reading({ opencode: [m('opencode/minimax-free', FREE)] }))
      expect(looks()).toEqual({ [day]: { seen: 2, full: 1 } })
    } finally {
      src.engine.runs = real
    }
  })
})
