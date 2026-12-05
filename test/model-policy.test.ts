// The model policy (server/live/model-policy.ts): each rule of the planner on a chain of its own, with the exact id, title, why
// and chain it proposes; the cases that must propose nothing; the order of the kinds; that each proposal starts from the chain
// as given; one realistic chain holding every kind; and one case per CLI kind. Every chain is built from the same small
// builders on a fixed clock.
import { describe, expect, test } from 'bun:test'
import type { ModelEvidence } from '../server/live/model-evidence.ts'
import { type ChainSlot, planGroups, planModels, type PolicyModel, type PolicyRules, POLICY_RULES, testCounts, testQueue } from '../server/live/model-policy.ts'
import { type ChainEntry, parseAdmit, POLICY_ADMIT_DEFAULT, type PolicyGroup } from '../shared/model-policy.ts'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-05T12:00:00Z')

// model keys: the CLI's kind is the key's first word (before a dot or a slash), the model is the rest
const TOP = 'claude/claude-opus-5-5'
const LOCAL = 'pi.spark/qwen-a'
const MID = 'opencode.opencode-go/deepseek'
const MID2 = 'opencode.opencode-go/kimi'
const UNTIERED = 'codex/gpt-6-sol'
const AGY = 'agy/gemini-4-neon'
const FREE = 'opencode.opencode/hy4-flash-free'
const FREE2 = 'opencode.opencode/two-free'
const GEM = 'opencode.opencode/gem-free'
const FLINT = 'pi.commandcode/flint'

/** a model as the planner reads it: listed, allowed, with no cap of its own, no provider cap, no looks, not blocked, and passed its test
 *  (a free model is offered only when it passed or ran here, so the builder's default is a pass; a test says otherwise with its own
 *  test: undefined, 'fail', ...), unless over says otherwise */
function model(key: string, over: Partial<PolicyModel> = {}): PolicyModel {
  const cut = key.search(/[./]/)
  const kind = key.slice(0, cut)
  const name = key.slice(cut + 1)
  return {
    key,
    cli: kind,
    model: name,
    kind,
    label: name.split('/').pop() ?? name,
    listed: true,
    allowed: true,
    cap: null,
    providerCap: null,
    blocked: false,
    samples: 0,
    fullShare: null,
    test: 'pass',
    ...over,
  }
}

/** a model's evidence: nothing run, unless over says otherwise */
function ev(over: Partial<ModelEvidence> = {}): ModelEvidence {
  return { key: 'x', model: 'x', ran: 0, owned: 0, merged: 0, left: 0, rounds: null, mergeRate: null, mergeLow: null, leftRate: null, leftHigh: null, lastAt: null, ...over }
}

/** a chain position running the model of the key, or an off position for null */
function slot(key: string | null): ChainSlot {
  if (key === null) return { entry: { cli: 'off', model: 'default', effort: 'default' }, on: false }
  const m = model(key)
  return { entry: { cli: m.cli, model: m.model, effort: 'default' }, on: true, key }
}

/** the entry a position of the key holds: the words its model is named by, with the default effort */
const entryOf = (key: string | null): ChainEntry => slot(key).entry

const plan = (chain: ChainSlot[], models: PolicyModel[], rules: PolicyRules = POLICY_RULES) => planModels({ now: NOW, chain, models, rules })

describe('planModels: nothing to propose', () => {
  test('no model, an empty chain or a chain with no on position is an empty plan', () => {
    expect(plan([slot(LOCAL)], [])).toEqual({ proposals: [], notes: [] })
    expect(plan([], [model(LOCAL)])).toEqual({ proposals: [], notes: [] })
    expect(plan([slot(null), slot(null)], [model(LOCAL)])).toEqual({ proposals: [], notes: [] })
  })

  test('an on position whose model is unknown, or that has no key, is left alone', () => {
    const keyless: ChainSlot = { entry: entryOf(MID), on: true }
    expect(plan([slot('pi.spark/ghost'), keyless, slot(MID)], [model(MID, { tier: 'mid' })])).toEqual({ proposals: [], notes: [] })
  })

  test('a model the chain runs and nothing says of is kept as it is', () => {
    expect(plan([slot(FREE), slot(MID), slot(null)], [model(FREE, { tier: 'free' }), model(MID, { tier: 'mid' })])).toEqual({ proposals: [], notes: [] })
  })
})

describe('retire: a model that left its CLI list is taken out', () => {
  test('it is removed, the later positions move up, and the why says how long ago it left', () => {
    const p = plan([slot(LOCAL), slot(MID)], [model(LOCAL, { tier: 'local', listed: false, gone: NOW - 3 * DAY }), model(MID, { tier: 'mid' })])
    expect(p).toEqual({
      proposals: [
        {
          id: `retire:${LOCAL}`,
          kind: 'retire',
          key: LOCAL,
          title: "Take qwen-a out of the tasks' chain",
          why: ["It left its CLI's list 3 days ago."],
          chain: [entryOf(MID), entryOf(null)],
        },
      ],
      notes: [],
    })
  })

  test('the words for when it left: today, 1 day ago, and no why when the day is unknown', () => {
    const why = (gone?: number) => plan([slot(LOCAL), slot(MID)], [model(LOCAL, { tier: 'local', listed: false, gone }), model(MID, { tier: 'mid' })]).proposals[0]?.why
    expect(why(NOW - 1000)).toEqual(["It left its CLI's list today."])
    expect(why(NOW - DAY)).toEqual(["It left its CLI's list 1 day ago."])
    expect(why(undefined)).toEqual(["It is not in its CLI's list."])
  })

  test('an off position in the middle is closed up: the chain keeps its length and ends with off', () => {
    const p = plan([slot(LOCAL), slot(null), slot(MID)], [model(LOCAL, { tier: 'local', listed: false, gone: NOW - 3 * DAY }), model(MID, { tier: 'mid' })])
    expect(p.proposals.map((x) => x.id)).toEqual([`retire:${LOCAL}`])
    expect(p.proposals[0]?.chain).toEqual([entryOf(MID), entryOf(null), entryOf(null)])
  })

  test('the only position it runs is kept', () => {
    expect(plan([slot(LOCAL), slot(null)], [model(LOCAL, { tier: 'local', listed: false, gone: NOW })])).toEqual({ proposals: [], notes: [] })
  })
})

describe('reserve: a top-tier model is kept for review and coordination', () => {
  test('it is taken out of the tasks chain, with the reason of the rule', () => {
    const p = plan([slot(TOP), slot(MID)], [model(TOP, { tier: 'top' }), model(MID, { tier: 'mid' })])
    expect(p).toEqual({
      proposals: [
        {
          id: `reserve:${TOP}`,
          kind: 'reserve',
          key: TOP,
          title: 'Keep claude-opus-5-5 for review and coordination',
          why: ["It is a top-tier model, and the tasks' chain spends it on work a cheaper model does."],
          chain: [entryOf(MID), entryOf(null)],
        },
      ],
      notes: [],
    })
  })

  test('the only position it runs is kept, and a model that is also out of its list is only retired', () => {
    expect(plan([slot(TOP), slot(null)], [model(TOP, { tier: 'top' })]).proposals).toEqual([])
    const p = plan([slot(TOP), slot(MID)], [model(TOP, { tier: 'top', listed: false, gone: NOW - DAY }), model(MID, { tier: 'mid' })])
    expect(p.proposals.map((x) => x.kind)).toEqual(['retire'])
    expect(p.proposals[0]?.chain).toEqual([entryOf(MID), entryOf(null)])
  })
})

describe('demote: a model taken off for a fault of its own moves to the end', () => {
  test('it moves to the last on position, and the why gives the share and its lower bound', () => {
    const p = plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid', evidence: ev({ ran: 10, left: 4 }) }), model(MID2, { tier: 'mid' })])
    expect(p).toEqual({
      proposals: [
        {
          id: `demote:${MID}`,
          kind: 'demote',
          key: MID,
          title: "Move deepseek to the end of the tasks' chain",
          why: ['It was taken off 4 of 10 tasks for a fault of its own (40 %; at least 17 % at 95 % confidence).'],
          chain: [entryOf(MID2), entryOf(MID)],
        },
      ],
      notes: [],
    })
  })

  test('not on too few tasks, nor on a share whose lower bound is not high enough', () => {
    const few = plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid', evidence: ev({ ran: 7, left: 4 }) }), model(MID2, { tier: 'mid' })])
    const low = plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid', evidence: ev({ ran: 10, left: 1 }) }), model(MID2, { tier: 'mid' })])
    expect(few.proposals).toEqual([])
    expect(low.proposals).toEqual([])
  })

  test('the rules say how many tasks a model needs', () => {
    const p = plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid', evidence: ev({ ran: 7, left: 4 }) }), model(MID2, { tier: 'mid' })], { ...POLICY_RULES, minRan: 5 })
    expect(p.proposals.map((x) => x.kind)).toEqual(['demote'])
  })

  test('the last on position is never demoted, nor is a model that is retired or reserved', () => {
    const bad = ev({ ran: 10, left: 4 })
    expect(plan([slot(MID2), slot(MID)], [model(MID, { tier: 'mid', evidence: bad }), model(MID2, { tier: 'mid' })]).proposals).toEqual([])
    const retired = plan([slot(LOCAL), slot(MID)], [model(LOCAL, { tier: 'local', listed: false, gone: NOW, evidence: bad }), model(MID, { tier: 'mid' })])
    expect(retired.proposals.map((x) => x.kind)).toEqual(['retire'])
    const reserved = plan([slot(TOP), slot(MID)], [model(TOP, { tier: 'top', evidence: bad }), model(MID, { tier: 'mid' })])
    expect(reserved.proposals.map((x) => x.kind)).toEqual(['reserve'])
  })
})

describe('admit: a free model the CLI lists is offered', () => {
  test('it goes after the last free position, with its why and a trial cap when it has none', () => {
    const p = plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), model(FREE, { tier: 'free', free: 'cost', context: 200_000, firstSeen: NOW - 2 * DAY })])
    expect(p).toEqual({
      proposals: [
        {
          id: `admit:${FREE}`,
          kind: 'admit',
          key: FREE,
          title: 'Try hy4-flash-free, a free model',
          why: ['It is free by its price.', 'It passed its test.', 'Its context is 200k.', 'It was first seen 2 days ago.', 'It never ran here, so it starts with at most 1 at once.'],
          chain: [entryOf(MID), entryOf(FREE)],
          caps: [{ key: FREE, cap: 1 }],
        },
      ],
      notes: [],
    })
  })

  test('the trial cap comes from the rules', () => {
    const p = plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), model(FREE, { tier: 'free', free: 'cost' })], { ...POLICY_RULES, trialCap: 3 })
    expect(p.proposals[0]?.why).toContain('It never ran here, so it starts with at most 3 at once.')
    expect(p.proposals[0]?.caps).toEqual([{ key: FREE, cap: 3 }])
  })

  test('the review rounds of a free model that ran here are said beside its merge share, one decimal, and only when it has some', () => {
    const with_rounds = (rounds: number | null) =>
      plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), model(FREE, { tier: 'free', free: 'cost', evidenceModel: ev({ ran: 18, owned: 18, merged: 18, rounds }) })]).proposals[0]?.why
    expect(with_rounds(4)).toEqual([
      'It is free by its price.',
      'It passed its test.',
      'The same model ran 18 tasks here and merged 100 % of the 18 it did most of.',
      'Its tasks took 4.0 review rounds on average.',
    ])
    expect(with_rounds(2.7)).toContain('Its tasks took 2.7 review rounds on average.')
    expect(with_rounds(null)).toEqual(['It is free by its price.', 'It passed its test.', 'The same model ran 18 tasks here and merged 100 % of the 18 it did most of.'])
  })

  test('a free model that ran here says so and the share it merged; a cap it has and an allowance it lacks are written', () => {
    const models = [model(MID, { tier: 'mid' }), model(FLINT, { tier: 'free', free: 'name', context: 1_000_000, cap: 5, allowed: false, evidenceModel: ev({ ran: 9, owned: 8, merged: 6 }) })]
    const admit = plan([slot(MID), slot(null)], models).proposals[0]
    expect(admit?.why).toEqual(['It is free by its name.', 'It passed its test.', 'Its context is 1M.', 'The same model ran 9 tasks here and merged 75 % of the 8 it did most of.'])
    expect(admit?.caps).toBeUndefined()
    expect(admit?.allow).toEqual([{ kind: 'pi', model: 'commandcode/flint' }])
    expect(admit?.chain).toEqual([entryOf(MID), entryOf(FLINT)])
  })

  test('a model the settings name free, with nothing else known, says only that it never ran here', () => {
    const p = plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), model(FREE, { tier: 'free' })])
    expect(p.proposals[0]?.why).toEqual(['It passed its test.', 'It never ran here, so it starts with at most 1 at once.'])
  })

  test('a context that is no round thousand is written in thousands, with one decimal', () => {
    const p = plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), model(FREE, { tier: 'free', free: 'cost', context: 4096, firstSeen: NOW })])
    expect(p.proposals[0]?.why).toEqual([
      'It is free by its price.',
      'It passed its test.',
      'Its context is 4.1k.',
      'It was first seen today.',
      'It never ran here, so it starts with at most 1 at once.',
    ])
  })

  test('a context of 262144 tokens is 262.1k, never a raw count', () => {
    const p = plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), model(FREE, { tier: 'free', free: 'cost', context: 262_144 })])
    expect(p.proposals[0]?.why).toContain('Its context is 262.1k.')
  })

  test('a single model that is not offered yet is named in the singular', () => {
    const models = [model(FREE, { tier: 'free', free: 'cost', firstSeen: NOW - DAY }), model(FREE2, { tier: 'free', free: 'cost', firstSeen: NOW - 5 * DAY })]
    const p = plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), ...models], { ...POLICY_RULES, maxAdmit: 1 })
    expect(p.proposals.map((x) => x.key)).toEqual([FREE])
    expect(p.notes).toEqual([`1 more free model is not offered yet: ${FREE2}.`])
  })

  test('the newest first sighting comes first, an unknown one last and then by key; a note counts the rest', () => {
    const models = [
      model(MID, { tier: 'mid' }),
      model('opencode.opencode/one-free', { tier: 'free', free: 'cost', firstSeen: NOW - DAY }),
      model(FREE2, { tier: 'free', free: 'cost', firstSeen: NOW - 5 * DAY }),
      model('opencode.opencode/three-free', { tier: 'free', free: 'cost' }),
      model('opencode.opencode/four-free', { tier: 'free', free: 'cost' }),
    ]
    const p = plan([slot(MID), slot(null)], models, { ...POLICY_RULES, maxAdmit: 2 })
    expect(p.proposals.map((x) => x.key)).toEqual(['opencode.opencode/one-free', FREE2])
    expect(p.notes).toEqual(['2 more free models are not offered yet: opencode.opencode/four-free, opencode.opencode/three-free.'])
  })

  test('a note names five keys at most', () => {
    const frees = ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => model(`opencode.opencode/${x}-free`, { tier: 'free', free: 'cost' }))
    const p = plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), ...frees], { ...POLICY_RULES, maxAdmit: 0 })
    expect(p.proposals).toEqual([])
    expect(p.notes).toEqual([
      '6 more free models are not offered yet: opencode.opencode/a-free, opencode.opencode/b-free, opencode.opencode/c-free, opencode.opencode/d-free, opencode.opencode/e-free.',
    ])
  })

  test('a full chain offers nothing and says how many free models wait, in the singular for one', () => {
    const p = plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid' }), model(MID2, { tier: 'mid' }), model(FREE, { tier: 'free', free: 'cost' })])
    expect(p).toEqual({ proposals: [], notes: ["1 free model is not in the tasks' chain, which is full: opencode.opencode/hy4-flash-free."] })
    const two = plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid' }), model(MID2, { tier: 'mid' }), model(FREE, { tier: 'free', free: 'cost' }), model(GEM, { tier: 'free', free: 'name' })])
    expect(two.notes).toEqual([`2 free models are not in the tasks' chain, which is full: ${GEM}, ${FREE}.`])
  })

  test('only a listed, unblocked, free model of a CLI the rules admit, not in the chain already, is offered', () => {
    const models = [
      model(FREE, { tier: 'free', free: 'cost' }),
      model('opencode.opencode/unlisted-free', { tier: 'free', free: 'cost', listed: false }),
      model('opencode.opencode/blocked-free', { tier: 'free', free: 'cost', blocked: true }),
      model('opencode.opencode/priced', { tier: 'mid' }),
      model('pi.spark/local-free', { tier: 'free', free: 'name' }),
    ]
    expect(plan([slot(FREE), slot(null)], models)).toEqual({ proposals: [], notes: [] })
  })

  test('a free model goes after the last free position, not before the primary', () => {
    const models = [model(FREE, { tier: 'free', free: 'cost' }), model(MID, { tier: 'mid' }), model(FREE2, { tier: 'free', free: 'cost' }), model(GEM, { tier: 'free', free: 'name' })]
    const admit = plan([slot(FREE), slot(MID), slot(FREE2), slot(null)], models).proposals.find((x) => x.kind === 'admit')
    expect(admit?.chain).toEqual([entryOf(FREE), entryOf(MID), entryOf(FREE2), entryOf(GEM)])
  })

  test('with no free position it goes at position 1, so an untried model is never the primary', () => {
    const models = [model(MID, { tier: 'mid' }), model(GEM, { tier: 'free', free: 'name' })]
    const after = plan([slot(MID), slot(null)], models).proposals[0]
    expect(after?.chain).toEqual([entryOf(MID), entryOf(GEM)])
    const behindOff = plan([slot(null), slot(MID), slot(null)], models).proposals[0]
    expect(behindOff?.chain).toEqual([entryOf(null), entryOf(MID), entryOf(GEM)])
  })

  // the candidates of the order tests: two proven by their own evidence or the same model's, two unproven of different ages
  const OWN = 'opencode.opencode/own-free'
  const SAME = 'opencode.opencode/same-free'
  const SLOW = 'opencode.opencode/slow-free'
  const NEW = 'opencode.opencode/new-free'
  const OLD = 'opencode.opencode/old-free'
  const ranked = (): PolicyModel[] => [
    model(MID, { tier: 'mid' }),
    model(OWN, { tier: 'free', free: 'cost', evidence: ev({ ran: 6, owned: 6, merged: 6, rounds: 3, mergeRate: 1 }) }),
    model(SAME, { tier: 'free', free: 'cost', evidenceModel: ev({ ran: 9, owned: 9, merged: 7, rounds: 2, mergeRate: 0.8 }) }),
    model(SLOW, { tier: 'free', free: 'cost', evidence: ev({ ran: 6, owned: 5, merged: 3, rounds: 3, mergeRate: 0.5 }) }),
    model(NEW, { tier: 'free', free: 'cost', firstSeen: NOW - DAY }),
    model(OLD, { tier: 'free', free: 'cost', firstSeen: NOW - 2 * DAY }),
  ]

  test('the candidates are offered in the free pool order: proven by rounds, then merge rate, then the unproven newest first', () => {
    const p = plan([slot(MID), slot(null)], ranked())
    expect(p.proposals.map((x) => x.key)).toEqual([SAME, OWN, SLOW, NEW, OLD])
  })

  test('with rules.maxAdmit at 2 the two proven ones are offered and the note names the unproven that come after them', () => {
    const models = ranked().filter((m) => m.key !== SLOW)
    const p = plan([slot(MID), slot(null)], models, { ...POLICY_RULES, maxAdmit: 2 })
    expect(p.proposals.map((x) => x.key)).toEqual([SAME, OWN])
    expect(p.notes).toEqual([`2 more free models are not offered yet: ${NEW}, ${OLD}.`])
  })
})

describe('tools: a model that takes no tools is never offered, and is in no group', () => {
  test('admit skips a free model that takes no tools, and the note of the free models left out does not count it', () => {
    const notools = model(FREE, { tier: 'free', free: 'cost', tools: false })
    const p = plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), notools, model(FREE2, { tier: 'free', free: 'cost' })])
    expect(p.proposals.map((x) => x.key)).toEqual([FREE2])
    expect(plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid' }), model(MID2, { tier: 'mid' }), notools])).toEqual({ proposals: [], notes: [] })
    const capped = plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), notools, model(FREE2, { tier: 'free', free: 'cost' })], { ...POLICY_RULES, maxAdmit: 0 })
    expect(capped.notes).toEqual([`1 more free model is not offered yet: ${FREE2}.`])
  })

  test('a free model that takes no tools is in no group: the free pool is empty and the balanced group keeps the model the chain runs', () => {
    const groups = planGroups({
      now: NOW,
      chain: [slot(MID), slot(null)],
      models: [model(MID, { tier: 'mid' }), model(FREE, { tier: 'free', free: 'cost', tools: false })],
      rules: POLICY_RULES,
    })
    expect(groups.map((g) => g.id)).toEqual(['group:balanced'])
    expect(groups[0]?.chain).toEqual([entryOf(MID), entryOf(null)])
  })

  test('a local or mid model that takes no tools is in no pool, though its chain position keeps it: no group is returned', () => {
    const groups = planGroups({
      now: NOW,
      chain: [slot(TOP), slot(LOCAL)],
      models: [model(TOP, { tier: 'top' }), model(LOCAL, { tier: 'local', cap: 1, tools: false })],
      rules: POLICY_RULES,
    })
    expect(groups).toEqual([])
  })

  test('a chain that runs a model that takes no tools keeps it, and its other proposals are as they are for any model', () => {
    const retired = model(FREE, { tier: 'free', free: 'cost', listed: false, tools: false })
    const p = plan([slot(FREE), slot(MID), slot(null)], [retired, model(MID, { tier: 'mid' }), model(FREE2, { tier: 'free', free: 'cost' })])
    expect(p.proposals.map((x) => [x.kind, x.key])).toEqual([
      ['retire', FREE],
      ['admit', FREE2],
    ])
    expect(p.proposals[0]?.chain).toEqual([entryOf(MID), entryOf(null), entryOf(null)])
    expect(p.proposals[1]?.chain).toEqual([entryOf(FREE), entryOf(FREE2), entryOf(MID)])
  })

  test("POLICY_RULES.admit is the setting's default, pi's OpenRouter models included", () => {
    expect(POLICY_RULES.admit).toEqual(['opencode.opencode/*', 'opencode.opencode-go/*', 'pi.commandcode/*', 'pi.openrouter/*'])
    expect(parseAdmit(POLICY_ADMIT_DEFAULT)).toEqual({ ok: true, patterns: POLICY_RULES.admit })
  })

  test('tools a list does not say (undefined) change nothing, for each CLI kind: only a model that takes none is taken out', () => {
    for (const key of ['claude/claude-free', 'codex/gpt-free', 'pi.commandcode/flint', 'opencode.opencode/hy4-free', 'agy/gemini-free']) {
      const rules = { ...POLICY_RULES, admit: [key] }
      const offered = (tools: boolean | undefined) =>
        plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), model(key, { tier: 'free', free: 'cost', tools })], rules).proposals.map((x) => x.kind)
      expect(offered(undefined)).toEqual(['admit'])
      expect(offered(true)).toEqual(['admit'])
      expect(offered(false)).toEqual([])
    }
  })
})

describe('reorder: the tiers in the order of the rules', () => {
  test('the positions that hold a tier are filled in its sequence, and the move is named', () => {
    const models = [model(MID, { tier: 'mid' }), model(LOCAL, { tier: 'local' }), model(FREE, { tier: 'free' })]
    const p = plan([slot(MID), slot(LOCAL), slot(FREE), slot(null)], models)
    expect(p).toEqual({
      proposals: [
        {
          id: 'reorder:e714697f',
          kind: 'reorder',
          title: "Put the tasks' chain in tier order",
          why: ['The order is free, local, mid.', 'hy4-flash-free (free) moves ahead of qwen-a (local).'],
          chain: [entryOf(FREE), entryOf(LOCAL), entryOf(MID), entryOf(null)],
        },
      ],
      notes: [],
    })
  })

  test('a position with no tier keeps its place, and the tiered ones around it are sorted', () => {
    const models = [model(UNTIERED), model(MID, { tier: 'mid' }), model(FREE, { tier: 'free' })]
    const p = plan([slot(UNTIERED), slot(MID), slot(FREE), slot(null)], models)
    expect(p.proposals.map((x) => x.kind)).toEqual(['reorder'])
    expect(p.proposals[0]?.id).toBe('reorder:f9ef22fc')
    expect(p.proposals[0]?.why).toEqual(['The order is free, local, mid.', 'hy4-flash-free (free) moves ahead of deepseek (mid).'])
    expect(p.proposals[0]?.chain).toEqual([entryOf(UNTIERED), entryOf(FREE), entryOf(MID), entryOf(null)])
  })

  test('the id of a reorder is a short hash of its order: the same order gives the same id, another order another one', () => {
    const models = [model(MID, { tier: 'mid' }), model(LOCAL, { tier: 'local' }), model(FREE, { tier: 'free' }), model(UNTIERED)]
    const id = (chain: ChainSlot[]) => plan(chain, models).proposals.find((x) => x.kind === 'reorder')?.id
    const first = id([slot(MID), slot(LOCAL), slot(FREE), slot(null)])
    expect(first).toMatch(/^reorder:[0-9a-f]{8}$/)
    // the same order in a longer chain, with an off position more, is the same proposal
    expect(id([slot(MID), slot(LOCAL), slot(FREE), slot(null), slot(null)])).toBe(first)
    // an untiered model in front keeps its place, so the order is another one
    const other = id([slot(UNTIERED), slot(MID), slot(FREE), slot(null)])
    expect(other).toMatch(/^reorder:[0-9a-f]{8}$/)
    expect(other).not.toBe(first)
  })

  test('nothing to move, no reorder', () => {
    expect(plan([slot(FREE), slot(MID), slot(null)], [model(FREE, { tier: 'free' }), model(MID, { tier: 'mid' })]).proposals).toEqual([])
    expect(plan([slot(UNTIERED), slot(MID)], [model(UNTIERED), model(MID, { tier: 'mid' })]).proposals).toEqual([])
  })

  test('at most five moves are named', () => {
    const mids = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6'].map((x) => `opencode.opencode-go/${x}`)
    const frees = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6'].map((x) => `opencode.opencode/${x}-free`)
    const models = [...mids.map((k) => model(k, { tier: 'mid' })), ...frees.map((k) => model(k, { tier: 'free' }))]
    const reorder = plan(
      [...mids, ...frees].map((k) => slot(k)),
      models,
    ).proposals.find((x) => x.kind === 'reorder')
    expect(reorder?.why).toHaveLength(6)
    expect(reorder?.why[1]).toBe('f1-free (free) moves ahead of m6 (mid).')
    expect(reorder?.chain).toEqual([...frees, ...mids].map((k) => entryOf(k)))
  })
})

describe('lower: a model taken off for a fault of its own often runs fewer at once', () => {
  // taken off 5 of 20 tasks: at least 11 % at 95 % confidence, so the cap is lowered when it was 2 or more
  const FAILING = { cap: 4, evidence: ev({ ran: 20, left: 5 }) }
  const lowerOf = (over: Partial<PolicyModel> = {}, rules?: PolicyRules) =>
    plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid', ...FAILING, ...over }), model(MID2, { tier: 'mid' })], rules).proposals

  test('its cap is halved, the why says how often it failed, and the cap it replaces is named', () => {
    expect(lowerOf()).toEqual([
      {
        id: `lower:${MID}`,
        kind: 'lower',
        key: MID,
        title: "Lower deepseek's cap from 4 to 2",
        why: ['It was taken off 5 of 20 tasks for a fault of its own (25 %; at least 11 % at 95 % confidence).', 'Fewer at once means fewer tasks cut off while it fails.'],
        chain: [entryOf(MID), entryOf(MID2)],
        caps: [{ key: MID, cap: 2, from: 4 }],
      },
    ])
  })

  test('the cap halves down, 2 and 3 go to 1, 5 to 2 and 8 to 4, never below one, and a cap of 1 is not lowered', () => {
    const to = (cap: number) => lowerOf({ cap }).find((p) => p.kind === 'lower')?.caps?.[0]?.cap
    expect([2, 3, 5, 8].map(to)).toEqual([1, 1, 2, 4])
    expect(to(1)).toBeUndefined()
  })

  test('not on too few tasks, nor when the lower bound of its share is under the rule', () => {
    expect(lowerOf({ evidence: ev({ ran: 7, left: 5 }) })).toEqual([])
    expect(lowerOf({ evidence: ev({ ran: 20, left: 2 }) })).toEqual([])
    expect(lowerOf({}, { ...POLICY_RULES, minRan: 25 })).toEqual([])
  })

  test('a model that is retired or reserved is not lowered, it is only that proposal', () => {
    const retired = plan([slot(LOCAL), slot(MID)], [model(LOCAL, { tier: 'local', listed: false, gone: NOW, ...FAILING }), model(MID, { tier: 'mid' })])
    expect(retired.proposals.map((x) => x.kind)).toEqual(['retire'])
    const reserved = plan([slot(TOP), slot(MID)], [model(TOP, { tier: 'top', ...FAILING }), model(MID, { tier: 'mid' })])
    expect(reserved.proposals.map((x) => x.kind)).toEqual(['reserve'])
  })
})

describe('raise: a model at its cap often, and taken off rarely, gets room', () => {
  // at its cap in half of its 40 looks, and taken off once in 30 tasks (at most 17 % at 95 % confidence), with a cap of 2
  const AT_CAP = { cap: 2, samples: 40, fullShare: 0.5, evidence: ev({ ran: 30, left: 1 }) }
  const raiseOf = (over: Partial<PolicyModel> = {}, rules?: PolicyRules) =>
    plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid', ...AT_CAP, ...over }), model(MID2, { tier: 'mid' })], rules).proposals

  test('its cap doubles, the why gives the looks and the failures in that order, and the chain stays as it is', () => {
    expect(raiseOf()).toEqual([
      {
        id: `raise:${MID}`,
        kind: 'raise',
        key: MID,
        title: "Raise deepseek's cap from 2 to 4",
        why: ["It was at its cap in 50 % of the last 7 days' checks.", 'It ran 30 tasks and was taken off 1 for a fault of its own (at most 17 % at 95 % confidence).'],
        chain: [entryOf(MID), entryOf(MID2)],
        caps: [{ key: MID, cap: 4, from: 2 }],
      },
    ])
  })

  test("the provider's cap is the ceiling, and then its sentence is the last of the why", () => {
    const p = raiseOf({ providerCap: 3 })[0]
    expect(p?.title).toBe("Raise deepseek's cap from 2 to 3")
    expect(p?.caps).toEqual([{ key: MID, cap: 3, from: 2 }])
    expect(p?.why.at(-1)).toBe('Its provider allows 3 at once.')
    expect(p?.why).toHaveLength(3)
  })

  test("a provider's cap above the doubling does not decide the number, so its sentence is not written", () => {
    const p = raiseOf({ providerCap: 8 })[0]
    expect(p?.caps).toEqual([{ key: MID, cap: 4, from: 2 }])
    expect(p?.why).toHaveLength(2)
  })

  test("a provider's cap at or under the model's own is no room at all", () => {
    expect(raiseOf({ providerCap: 2 })).toEqual([])
    expect(raiseOf({ providerCap: 1 })).toEqual([])
  })

  test('the most a raise reaches is the rules maxCap, and a model at that most gets no proposal', () => {
    expect(raiseOf({ cap: 6 })[0]?.caps).toEqual([{ key: MID, cap: 8, from: 6 }])
    expect(raiseOf({ cap: 3 }, { ...POLICY_RULES, maxCap: 4 })[0]?.caps).toEqual([{ key: MID, cap: 4, from: 3 }])
    expect(raiseOf({ cap: 8 })).toEqual([])
    expect(raiseOf({}, { ...POLICY_RULES, maxCap: 2 })).toEqual([])
  })

  test('a local model is never raised: its cap is its machine limit', () => {
    expect(raiseOf({ tier: 'local' })).toEqual([])
  })

  test('not on too few looks, nor at a share of the looks the rule does not reach', () => {
    expect(raiseOf({ samples: 29 })).toEqual([])
    expect(raiseOf({ samples: 29 }, { ...POLICY_RULES, raiseSamples: 20 })).toHaveLength(1)
    expect(raiseOf({ fullShare: 0.29 })).toEqual([])
    expect(raiseOf({ fullShare: null, samples: 0 })).toEqual([])
  })

  test('not when the upper bound of its failures is over the rule, nor on too few tasks', () => {
    expect(raiseOf({ evidence: ev({ ran: 20, left: 1 }) })).toEqual([])
    expect(raiseOf({ evidence: ev({ ran: 7, left: 0 }) })).toEqual([])
  })

  test('not when it is blocked, nor when it is retired or reserved', () => {
    expect(raiseOf({ blocked: true })).toEqual([])
    const retired = plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid', listed: false, gone: NOW, ...AT_CAP }), model(MID2, { tier: 'mid' })])
    expect(retired.proposals.map((x) => x.kind)).toEqual(['retire'])
    const reserved = plan([slot(TOP), slot(MID)], [model(TOP, { tier: 'top', ...AT_CAP }), model(MID, { tier: 'mid' })])
    expect(reserved.proposals.map((x) => x.kind)).toEqual(['reserve'])
  })

  test('not when a lower or a demote of the same model exists: a share that is both is demoted and lowered, and not raised', () => {
    // 175 of 1000 tasks: at least 15 % (the demote bound) and at most 20 % (the raise bound) at 95 % confidence
    const both = plan([slot(MID), slot(MID2)], [model(MID, { tier: 'mid', ...AT_CAP, evidence: ev({ ran: 1000, left: 175 }) }), model(MID2, { tier: 'mid' })])
    expect(both.proposals.map((x) => x.id)).toEqual([`demote:${MID}`, `lower:${MID}`])
  })

  test('a model in two slots is proposed once', () => {
    const twice = plan([slot(MID), slot(MID2), slot(MID)], [model(MID, { tier: 'mid', ...AT_CAP }), model(MID2, { tier: 'mid' })])
    expect(twice.proposals.map((x) => x.id)).toEqual([`raise:${MID}`])
    const lowerTwice = plan([slot(MID), slot(MID2), slot(MID)], [model(MID, { tier: 'mid', cap: 4, evidence: ev({ ran: 20, left: 5 }) }), model(MID2, { tier: 'mid' })])
    expect(lowerTwice.proposals.map((x) => x.id)).toEqual([`lower:${MID}`])
  })

  // each CLI kind's key shape is raised under its own key, the cap written at that key
  const shapes = ['claude-ceo/claude-haiku-5-5', 'codex/gpt-6-sol', 'pi.commandcode/deepseek/deepseek-v4.1-flash', 'opencode.opencode-go/iceman-contributor-free', 'agy/gemini-4-neon']
  for (const key of shapes)
    test(`${key}: its cap is raised under that key`, () => {
      const p = plan([slot(key), slot(MID)], [model(key, { tier: 'mid', ...AT_CAP }), model(MID, { tier: 'mid' })]).proposals
      expect(p.map((x) => x.id)).toEqual([`raise:${key}`])
      expect(p[0]?.caps).toEqual([{ key, cap: 4, from: 2 }])
    })
})

describe('a model in two slots is proposed once by each kind, and the first slot is the one it changes', () => {
  test('retire: one proposal, and its chain takes the first slot out only', () => {
    const p = plan([slot(LOCAL), slot(LOCAL), slot(MID)], [model(LOCAL, { tier: 'local', listed: false, gone: NOW - DAY }), model(MID, { tier: 'mid' })])
    expect(p.proposals.map((x) => x.id)).toEqual([`retire:${LOCAL}`])
    expect(p.proposals[0]?.chain).toEqual([entryOf(LOCAL), entryOf(MID), entryOf(null)])
  })

  test('reserve: one proposal, and its chain takes the first slot out only', () => {
    const p = plan([slot(TOP), slot(TOP), slot(MID)], [model(TOP, { tier: 'top' }), model(MID, { tier: 'mid' })])
    expect(p.proposals.map((x) => x.id)).toEqual([`reserve:${TOP}`])
    expect(p.proposals[0]?.chain).toEqual([entryOf(TOP), entryOf(MID), entryOf(null)])
  })

  test('demote: one proposal, and its chain moves the first slot to the end only', () => {
    const p = plan([slot(MID), slot(MID), slot(MID2)], [model(MID, { tier: 'mid', evidence: ev({ ran: 10, left: 4 }) }), model(MID2, { tier: 'mid' })])
    expect(p.proposals.map((x) => x.id)).toEqual([`demote:${MID}`])
    expect(p.proposals[0]?.chain).toEqual([entryOf(MID), entryOf(MID2), entryOf(MID)])
  })
})

describe('every kind in one plan, in the order of the kinds', () => {
  // a local model that left its list (retire), a top one (reserve), a mid one taken off often and at its cap (demote, lower), another
  // mid one at its cap and rarely taken off (raise), a free model after them (reorder), and a free model the chain does not run (admit)
  const BIG = 'opencode.opencode-go/big'
  const chain = [slot(LOCAL), slot(TOP), slot(BIG), slot(MID), slot(FREE), slot(null)]
  const models = [
    model(LOCAL, { tier: 'local', listed: false, gone: NOW - DAY }),
    model(TOP, { tier: 'top' }),
    model(BIG, { tier: 'mid', cap: 2, evidence: ev({ ran: 1000, left: 175 }) }),
    model(MID, { tier: 'mid', cap: 2, samples: 40, fullShare: 0.5, evidence: ev({ ran: 30, left: 1 }) }),
    model(FREE, { tier: 'free', free: 'cost' }),
    model(GEM, { tier: 'free', free: 'name' }),
  ]

  test('retire, reserve, demote, lower, raise, admit and reorder, each once', () => {
    expect(plan(chain, models).proposals.map((x) => x.kind)).toEqual(['retire', 'reserve', 'demote', 'lower', 'raise', 'admit', 'reorder'])
  })

  test('a raise or a lower leaves the chain as given, and writes one cap', () => {
    const given = chain.map((s) => s.entry)
    const p = plan(chain, models).proposals
    expect(p.find((x) => x.kind === 'raise')?.chain).toEqual(given)
    expect(p.find((x) => x.kind === 'lower')?.chain).toEqual(given)
    expect(p.find((x) => x.kind === 'raise')?.caps).toEqual([{ key: MID, cap: 4, from: 2 }])
  })
})

describe('the plan as a whole', () => {
  // a seven-position chain: a free model, a mid one that is out of its list, a local one that is worth moving to the end, an
  // untiered one, a top one and a mid one; the last is off. Every kind comes out of it, in the order of the kinds.
  const chain = [slot(FREE), slot(MID), slot(LOCAL), slot(UNTIERED), slot(TOP), slot(FLINT), slot(null)]
  const models = [
    model(FREE, { tier: 'free', free: 'cost' }),
    model(MID, { tier: 'mid', listed: false, gone: NOW - 3 * DAY }),
    model(LOCAL, { tier: 'local', evidence: ev({ ran: 10, left: 4 }) }),
    model(UNTIERED),
    model(TOP, { tier: 'top' }),
    model(FLINT, { tier: 'mid' }),
    model(GEM, { tier: 'free', free: 'name', context: 128_000, firstSeen: NOW - DAY, evidenceModel: ev({ ran: 4, owned: 3, merged: 2 }) }),
  ]
  const p = plan(chain, models)

  test('proposes retire, reserve, demote, admit and reorder, in that order of kinds', () => {
    expect(p.proposals.map((x) => x.id)).toEqual([`retire:${MID}`, `reserve:${TOP}`, `demote:${LOCAL}`, `admit:${GEM}`, 'reorder:0c5cd79c'])
    expect(p.notes).toEqual([])
  })

  test('every proposal keeps the length of the chain, and its chain is computed from the chain as given', () => {
    expect(p.proposals.map((x) => x.chain)).toEqual([
      [entryOf(FREE), entryOf(LOCAL), entryOf(UNTIERED), entryOf(TOP), entryOf(FLINT), entryOf(null), entryOf(null)],
      [entryOf(FREE), entryOf(MID), entryOf(LOCAL), entryOf(UNTIERED), entryOf(FLINT), entryOf(null), entryOf(null)],
      [entryOf(FREE), entryOf(MID), entryOf(UNTIERED), entryOf(TOP), entryOf(FLINT), entryOf(LOCAL), entryOf(null)],
      [entryOf(FREE), entryOf(GEM), entryOf(MID), entryOf(LOCAL), entryOf(UNTIERED), entryOf(TOP), entryOf(FLINT)],
      [entryOf(FREE), entryOf(LOCAL), entryOf(MID), entryOf(UNTIERED), entryOf(TOP), entryOf(FLINT), entryOf(null)],
    ])
  })

  test('the reasons and titles of each proposal', () => {
    expect(p.proposals.map((x) => x.title)).toEqual([
      "Take deepseek out of the tasks' chain",
      'Keep claude-opus-5-5 for review and coordination',
      "Move qwen-a to the end of the tasks' chain",
      'Try gem-free, a free model',
      "Put the tasks' chain in tier order",
    ])
    expect(p.proposals.map((x) => x.why)).toEqual([
      ["It left its CLI's list 3 days ago."],
      ["It is a top-tier model, and the tasks' chain spends it on work a cheaper model does."],
      ['It was taken off 4 of 10 tasks for a fault of its own (40 %; at least 17 % at 95 % confidence).'],
      ['It is free by its name.', 'It passed its test.', 'Its context is 128k.', 'It was first seen 1 day ago.', 'The same model ran 4 tasks here and merged 67 % of the 3 it did most of.'],
      ['The order is free, local, mid.', 'qwen-a (local) moves ahead of deepseek (mid).'],
    ])
    expect(p.proposals[3]?.caps).toEqual([{ key: GEM, cap: 1 }])
  })

  test('a retire and an admit in one plan each start from the chain as given', () => {
    const two = plan([slot(UNTIERED), slot(MID), slot(null)], [model(UNTIERED, { listed: false, gone: NOW - 3 * DAY }), model(MID, { tier: 'mid' }), model(GEM, { tier: 'free', free: 'name' })])
    expect(two.proposals.map((x) => x.kind)).toEqual(['retire', 'admit'])
    expect(two.proposals[0]?.chain).toEqual([entryOf(MID), entryOf(null), entryOf(null)])
    expect(two.proposals[1]?.chain).toEqual([entryOf(UNTIERED), entryOf(GEM), entryOf(MID)])
  })
})

describe('each CLI kind is handled by its tier and its list', () => {
  test('claude: a top model is kept for review', () => {
    const p = plan([slot(TOP), slot(LOCAL), slot(null)], [model(TOP, { tier: 'top' }), model(LOCAL, { tier: 'local' })])
    expect(p.proposals.map((x) => x.kind)).toEqual(['reserve'])
    expect(p.proposals[0]?.chain).toEqual([entryOf(LOCAL), entryOf(null), entryOf(null)])
  })

  test('codex: an untiered model keeps its position while the tiers around it are sorted', () => {
    const p = plan([slot(UNTIERED), slot(MID), slot(FREE), slot(null)], [model(UNTIERED), model(MID, { tier: 'mid' }), model(FREE, { tier: 'free' })])
    expect(p.proposals.map((x) => x.kind)).toEqual(['reorder'])
    expect(p.proposals[0]?.chain[0]).toEqual(entryOf(UNTIERED))
  })

  test('agy: an untiered model that left its list is retired, and no tier moves it', () => {
    const p = plan([slot(AGY), slot(LOCAL)], [model(AGY, { listed: false }), model(LOCAL, { tier: 'local' })])
    expect(p.proposals).toEqual([
      { id: `retire:${AGY}`, kind: 'retire', key: AGY, title: "Take gemini-4-neon out of the tasks' chain", why: ["It is not in its CLI's list."], chain: [entryOf(LOCAL), entryOf(null)] },
    ])
  })

  test('pi: a local model is moved ahead of a mid one', () => {
    const p = plan([slot(MID), slot(LOCAL), slot(null)], [model(MID, { tier: 'mid' }), model(LOCAL, { tier: 'local' })])
    expect(p.proposals.map((x) => x.kind)).toEqual(['reorder'])
    expect(p.proposals[0]?.chain).toEqual([entryOf(LOCAL), entryOf(MID), entryOf(null)])
  })

  test('opencode: a free model is the place a new free model goes after', () => {
    const p = plan([slot(FREE), slot(MID), slot(null)], [model(FREE, { tier: 'free' }), model(MID, { tier: 'mid' }), model(GEM, { tier: 'free', free: 'name' })])
    expect(p.proposals.map((x) => x.kind)).toEqual(['admit'])
    expect(p.proposals[0]?.chain).toEqual([entryOf(FREE), entryOf(GEM), entryOf(MID)])
  })
})

describe('planGroups: whole chains by group', () => {
  const LOCAL2 = 'pi.spark/qwen-b'
  const F1 = 'opencode.opencode/f1-free'
  const F2 = 'opencode.opencode/f2-free'
  const UNLISTED = 'opencode.opencode/unlisted-free'
  const grouped = (chain: ChainSlot[], models: PolicyModel[], rules: PolicyRules = POLICY_RULES) => planGroups({ now: NOW, chain, models, rules })
  const groupOf = (id: 'only-free' | 'balanced', chain: ChainSlot[], models: PolicyModel[], rules?: PolicyRules): PolicyGroup | undefined => grouped(chain, models, rules).find((g) => g.group === id)
  /** the models a group's chain holds, in its order, the off positions left out; none when the group is not returned */
  const keysIn = (g: PolicyGroup | undefined) => g?.chain.filter((e) => e.cli !== 'off').map((e) => e.model) ?? []
  /** a position with a chain entry and no model key: the words its entry names it by */
  const bare = (entry: ChainEntry): ChainSlot => ({ entry, on: true })
  const MIDS = model(MID, { tier: 'mid' })
  const OPEN_FREE = (name: string, over: Partial<PolicyModel> = {}) => model(`opencode.opencode/${name}-free`, { tier: 'free', free: 'cost', ...over })

  test('nothing to group: no model, no chain or no on position gives no group', () => {
    expect(grouped([slot(MID)], [])).toEqual([])
    expect(grouped([], [model(MID, { tier: 'mid' })])).toEqual([])
    expect(grouped([slot(null), slot(null)], [model(MID, { tier: 'mid' }), model(FREE, { tier: 'free' })])).toEqual([])
  })

  test('a group with no model is not returned: with no free model, Balanced alone is offered, and a top-tier chain has none', () => {
    expect(grouped([slot(TOP), slot(null)], [model(TOP, { tier: 'top' })])).toEqual([])
    const only = grouped([slot(MID), slot(null)], [MIDS, model('pi.spark/x-free', { tier: 'free', free: 'name' })])
    expect(only.map((g) => g.id)).toEqual(['group:balanced'])
  })

  test('the free pool: a model is in it when listed, not blocked, not failing, and on a position or admitted; each other one is left out', () => {
    const chain = [slot(MID), slot(null), slot(null)]
    const pool = (free: PolicyModel) => keysIn(groupOf('only-free', chain, [MIDS, free]))
    expect(pool(model(FREE, { tier: 'free' }))).toEqual(['opencode/hy4-flash-free'])
    expect(pool(model(UNLISTED, { tier: 'free', listed: false }))).toEqual([])
    expect(pool(model(FREE, { tier: 'free', blocked: true }))).toEqual([])
    expect(pool(model(FREE, { tier: 'free', evidence: ev({ ran: 10, left: 5 }) }))).toEqual([])
    expect(pool(model('pi.spark/own-free', { tier: 'free', free: 'name' }))).toEqual([])
    expect(pool(model(FREE, { tier: 'free', cap: 1 }))).toEqual(['opencode/hy4-flash-free'])
    expect(keysIn(groupOf('only-free', [slot('pi.spark/own-free'), slot(null)], [model('pi.spark/own-free', { tier: 'free', free: 'name' })]))).toEqual(['spark/own-free'])
  })

  test('the local and mid pool: only the enabled, listed and not failing models; a top-tier or an untiered one is in no group', () => {
    // the one position runs a top-tier model that is in no group, so the plan has an on position and the pools are read
    const chain = [slot(TOP), slot(null)]
    const local = (key: string, over: Partial<PolicyModel> = {}) => model(key, { tier: 'local', ...over })
    const balanced = (models: PolicyModel[]) => keysIn(groupOf('balanced', chain, [model(TOP, { tier: 'top' }), ...models]))
    expect(balanced([local(LOCAL), MIDS])).toEqual([])
    expect(balanced([local(LOCAL, { cap: 1 }), MIDS])).toEqual(['spark/qwen-a'])
    expect(balanced([local(LOCAL, { cap: 1, evidence: ev({ ran: 10, left: 4 }) }), MIDS])).toEqual([])
    expect(balanced([local(LOCAL, { listed: false, cap: 1 }), MIDS])).toEqual([])
    expect(balanced([local(LOCAL, { blocked: true, cap: 1 }), MIDS])).toEqual([])
    expect(balanced([model(UNTIERED), model(TOP, { tier: 'top', cap: 1 })])).toEqual([])
  })

  test('the free pool order: proven first, then the fewer review rounds, the higher merge rate, the more owned; the unproven ones the chain runs first, then the newest', () => {
    const models = [
      MIDS,
      OPEN_FREE('a', { evidence: ev({ ran: 6, owned: 6, merged: 6, rounds: 3, mergeRate: 1 }) }),
      OPEN_FREE('b', { evidence: ev({ ran: 6, owned: 5, merged: 4, rounds: 2, mergeRate: 0.9 }) }),
      OPEN_FREE('c', { evidence: ev({ ran: 9, owned: 9, merged: 7, rounds: 2, mergeRate: 0.8 }) }),
      OPEN_FREE('d', { evidenceModel: ev({ ran: 9, owned: 9, merged: 9, rounds: null, mergeRate: 1 }) }),
      OPEN_FREE('u1', { firstSeen: NOW - DAY }),
      OPEN_FREE('u2', { firstSeen: NOW - 2 * DAY }),
      OPEN_FREE('u3'),
    ]
    const chain = [slot(MID), ...Array.from({ length: 6 }, () => slot(null))]
    expect(keysIn(groupOf('only-free', chain, models))).toEqual([
      'opencode/b-free',
      'opencode/c-free',
      'opencode/d-free',
      'opencode/a-free',
      'opencode/u1-free',
      'opencode/u2-free',
      'opencode/u3-free',
    ])
  })

  test('the unproven free models: one the chain runs now comes before a newer untried one, in both groups', () => {
    const CH = OPEN_FREE('chain', { firstSeen: NOW - 10 * DAY })
    const NEW = OPEN_FREE('new', { firstSeen: NOW - DAY })
    const chain = [slot(CH.key), slot(null), slot(null)]
    expect(keysIn(groupOf('only-free', chain, [CH, NEW]))).toEqual(['opencode/chain-free', 'opencode/new-free'])
    expect(keysIn(groupOf('balanced', chain, [CH, NEW]))).toEqual(['opencode/chain-free', 'opencode/new-free'])
  })

  test("with more free models than positions, the chain's own unproven model is kept and the newest untried one is the one that does not fit", () => {
    const CH = OPEN_FREE('chain', { firstSeen: NOW - 10 * DAY })
    const NEW = OPEN_FREE('new', { firstSeen: NOW - DAY })
    const OLD = OPEN_FREE('old', { firstSeen: NOW - 5 * DAY })
    const chain = [slot(CH.key)]
    for (const id of ['only-free', 'balanced'] as const) {
      const g = groupOf(id, chain, [CH, NEW, OLD])
      expect(keysIn(g)).toEqual(['opencode/chain-free'])
      expect(g?.notes).toContain(`2 more free models did not fit: ${NEW.key}, ${OLD.key}.`)
    }
  })

  test('Only frees: its chain is the free models then off, what it brings in and takes out, its caps, and its notes', () => {
    const chain = [slot(MID), slot(LOCAL), slot(null), slot(null)]
    const models = [MIDS, model(LOCAL, { tier: 'local' }), OPEN_FREE('f1', { firstSeen: NOW - DAY }), OPEN_FREE('f2', { firstSeen: NOW - 2 * DAY })]
    expect(groupOf('only-free', chain, models)).toEqual({
      id: 'group:only-free',
      group: 'only-free',
      title: 'Only frees',
      about: 'Only free models: the ones their CLIs list now, that are not blocked and do not keep failing.',
      chain: [entryOf(F1), entryOf(F2), entryOf(null), entryOf(null)],
      adds: ['f1-free', 'f2-free'],
      removes: ['deepseek', 'qwen-a'],
      caps: [
        { key: F1, cap: 1 },
        { key: F2, cap: 1 },
      ],
      notes: ['When every free model is out of allowance the tasks wait: this chain has no other model.', 'Its first model has not proven itself here yet.'],
      same: false,
    })
  })

  test('Only frees: more free models than positions are left out, named in the singular for one and at most five keys', () => {
    const frees = (n: number) => Array.from({ length: n }, (_, i) => OPEN_FREE(`f${i + 1}`))
    const notes = (n: number) => groupOf('only-free', [slot(MID)], [MIDS, ...frees(n)])?.notes.at(-1)
    expect(notes(2)).toBe('1 more free model did not fit: opencode.opencode/f2-free.')
    expect(notes(3)).toBe('2 more free models did not fit: opencode.opencode/f2-free, opencode.opencode/f3-free.')
    expect(notes(7)).toBe('6 more free models did not fit: opencode.opencode/f2-free, opencode.opencode/f3-free, opencode.opencode/f4-free, opencode.opencode/f5-free, opencode.opencode/f6-free.')
  })

  test('Balanced: each local and mid model keeps its position, the free models fill what is left, and the chain is in the order of the rules', () => {
    const LOCAL_A = model(LOCAL, { tier: 'local' })
    const LOCAL_B = model(LOCAL2, { tier: 'local' })
    const chain = [slot(LOCAL), slot(MID), slot(LOCAL2), slot(null)]
    const models = [LOCAL_A, MIDS, LOCAL_B, OPEN_FREE('f1'), OPEN_FREE('f2'), OPEN_FREE('f3')]
    const balanced = groupOf('balanced', chain, models)
    expect(balanced?.chain).toEqual([entryOf(F1), entryOf(LOCAL), entryOf(LOCAL2), entryOf(MID)])
    expect(balanced?.notes).toEqual(['2 more free models did not fit: opencode.opencode/f2-free, opencode.opencode/f3-free.'])
    expect(balanced?.adds).toEqual(['f1-free'])
    expect(balanced?.removes).toEqual([])
    expect(balanced?.caps).toEqual([{ key: F1, cap: 1 }])
    expect(keysIn(groupOf('balanced', chain, models, { ...POLICY_RULES, order: ['mid', 'local'] }))).toEqual(['opencode-go/deepseek', 'spark/qwen-a', 'spark/qwen-b', 'opencode/f1-free'])
    expect(keysIn(groupOf('balanced', chain, models, { ...POLICY_RULES, order: ['mid'] }))).toEqual(['opencode-go/deepseek', 'opencode/f1-free', 'spark/qwen-a', 'spark/qwen-b'])
  })

  test('Balanced: a top-tier model and an untiered one are left out and named, and the chain stays in the order of the rules', () => {
    const chain = [slot(TOP), slot(UNTIERED), slot(MID), slot(null)]
    const models = [model(TOP, { tier: 'top' }), model(UNTIERED), MIDS, OPEN_FREE('f1')]
    expect(groupOf('balanced', chain, models)).toEqual({
      id: 'group:balanced',
      group: 'balanced',
      title: 'Balanced',
      about: 'Free models first, then the local and the mid-tier models you already use.',
      chain: [entryOf(F1), entryOf(MID), entryOf(null), entryOf(null)],
      adds: ['f1-free'],
      removes: ['claude-opus-5-5', 'gpt-6-sol'],
      caps: [{ key: F1, cap: 1 }],
      notes: ['Left out, top tier: claude-opus-5-5.', 'Left out, with no tier: gpt-6-sol. Give them a tier in models.tiers to place them.'],
      same: false,
    })
    expect(groupOf('only-free', chain, models)?.notes).toEqual([
      'When every free model is out of allowance the tasks wait: this chain has no other model.',
      'Its first model has not proven itself here yet.',
      'Left out, top tier: claude-opus-5-5.',
    ])
  })

  test('a position with no key is named by its words, and a model in two positions is one entry, one cap and one removal', () => {
    const chain = [bare({ cli: 'codex', model: 'gpt-6-sol', effort: 'default' }), slot(FREE), slot(FREE), slot(MID)]
    const models = [MIDS, model(FREE, { tier: 'free', free: 'cost' })]
    expect(groupOf('only-free', chain, models)).toMatchObject({
      chain: [entryOf(FREE), entryOf(null), entryOf(null), entryOf(null)],
      removes: ['codex gpt-6-sol', 'deepseek'],
      caps: [{ key: FREE, cap: 1 }],
    })
    expect(groupOf('balanced', chain, models)).toMatchObject({
      chain: [entryOf(FREE), entryOf(MID), entryOf(null), entryOf(null)],
      removes: ['codex gpt-6-sol'],
      notes: ['Left out, with no tier: codex gpt-6-sol. Give them a tier in models.tiers to place them.'],
    })
  })

  test('Balanced: a local and mid model beyond the positions is left out, named in the note in the singular and the plural', () => {
    const LOCAL_C = 'pi.spark/qwen-c'
    const chain = [slot(LOCAL), slot(LOCAL2)]
    const local = (key: string) => model(key, { tier: 'local', cap: 1 })
    expect(groupOf('balanced', chain, [local(LOCAL), local(LOCAL2), local(LOCAL_C)])?.notes).toEqual(['1 more local and mid model did not fit: pi.spark/qwen-c.'])
    expect(groupOf('balanced', chain, [local(LOCAL), local(LOCAL2), local(LOCAL_C), local('pi.spark/qwen-d')])?.notes).toEqual([
      '2 more local and mid models did not fit: pi.spark/qwen-c, pi.spark/qwen-d.',
    ])
  })

  test('caps: an unproven model with no cap of its own gets the trial cap; a proven one, or one with a cap, gets none', () => {
    const chain = [slot(MID), slot(null)]
    expect(groupOf('only-free', chain, [MIDS, OPEN_FREE('f1')], { ...POLICY_RULES, trialCap: 3 })?.caps).toEqual([{ key: F1, cap: 3 }])
    expect(groupOf('only-free', chain, [MIDS, OPEN_FREE('f1', { evidence: ev({ owned: 5 }) })])?.caps).toBeUndefined()
    expect(groupOf('only-free', chain, [MIDS, OPEN_FREE('f1', { cap: 2 })])?.caps).toBeUndefined()
  })

  test('Balanced caps only a free model: an unproven local and an unproven mid model with no cap get none, the unproven free one the trial cap', () => {
    const chain = [slot(LOCAL), slot(MID), slot(null)]
    const models = [model(LOCAL, { tier: 'local' }), MIDS, OPEN_FREE('f1')]
    const balanced = groupOf('balanced', chain, models)
    expect(keysIn(balanced)).toEqual(['opencode/f1-free', 'spark/qwen-a', 'opencode-go/deepseek'])
    expect(balanced?.caps).toEqual([{ key: F1, cap: 1 }])
  })

  test('allow: a model its CLI list leaves out is given an allow entry', () => {
    const models = [MIDS, model(FLINT, { tier: 'free', free: 'name', allowed: false })]
    expect(groupOf('only-free', [slot(MID), slot(null)], models)?.allow).toEqual([{ kind: 'pi', model: 'commandcode/flint' }])
  })

  test('same: a group that is the chain now, with no cap and no allow, is the same; one that writes a cap or a list is not', () => {
    const proven = model(FREE, { tier: 'free', free: 'cost', evidence: ev({ ran: 6, owned: 6, merged: 6 }) })
    const chain = [slot(FREE), slot(null)]
    expect(grouped(chain, [proven]).map((g) => g.same)).toEqual([true, true])
    expect(grouped(chain, [model(FREE, { tier: 'free', free: 'cost' })]).map((g) => g.same)).toEqual([false, false])
    // a chain of two free models: the list's allowance decides it, a model its CLI list leaves out makes a list to write
    const pair = [slot(FREE), slot(FLINT)]
    expect(grouped(pair, [proven, model(FLINT, { tier: 'free', free: 'name', cap: 2 })]).map((g) => g.same)).toEqual([true, true])
    expect(grouped(pair, [proven, model(FLINT, { tier: 'free', free: 'name', cap: 2, allowed: false })]).map((g) => g.same)).toEqual([false, false])
  })

  test('the realistic chain of seven: a free, a free, a local that keeps failing, a free, an untiered, a mid, a local', () => {
    const chain = [slot(FREE), slot(FREE2), slot(LOCAL), slot(FLINT), slot(UNTIERED), slot(MID), slot(LOCAL2)]
    const models = [
      model(FREE, { tier: 'free', free: 'cost', evidence: ev({ ran: 6, owned: 6, merged: 5, rounds: 2, mergeRate: 5 / 6 }) }),
      model(FREE2, { tier: 'free', free: 'cost', firstSeen: NOW - 2 * DAY }),
      model(LOCAL, { tier: 'local', evidence: ev({ ran: 10, left: 4 }) }),
      model(FLINT, { tier: 'free', free: 'name', allowed: false }),
      model(UNTIERED),
      model(MID, { tier: 'mid' }),
      model(LOCAL2, { tier: 'local' }),
      model(GEM, { tier: 'free', free: 'name', firstSeen: NOW - DAY }),
    ]
    const [only, balanced] = grouped(chain, models)
    expect(only).toEqual({
      id: 'group:only-free',
      group: 'only-free',
      title: 'Only frees',
      about: 'Only free models: the ones their CLIs list now, that are not blocked and do not keep failing.',
      chain: [entryOf(FREE), entryOf(FREE2), entryOf(FLINT), entryOf(GEM), entryOf(null), entryOf(null), entryOf(null)],
      adds: ['gem-free'],
      removes: ['qwen-a', 'gpt-6-sol', 'deepseek', 'qwen-b'],
      caps: [
        { key: FREE2, cap: 1 },
        { key: FLINT, cap: 1 },
        { key: GEM, cap: 1 },
      ],
      allow: [{ kind: 'pi', model: 'commandcode/flint' }],
      notes: ['When every free model is out of allowance the tasks wait: this chain has no other model.'],
      same: false,
    })
    expect(balanced).toEqual({
      id: 'group:balanced',
      group: 'balanced',
      title: 'Balanced',
      about: 'Free models first, then the local and the mid-tier models you already use.',
      chain: [entryOf(FREE), entryOf(FREE2), entryOf(FLINT), entryOf(GEM), entryOf(LOCAL2), entryOf(MID), entryOf(null)],
      adds: ['gem-free'],
      removes: ['qwen-a', 'gpt-6-sol'],
      caps: [
        { key: FREE2, cap: 1 },
        { key: FLINT, cap: 1 },
        { key: GEM, cap: 1 },
      ],
      allow: [{ kind: 'pi', model: 'commandcode/flint' }],
      notes: ['Left out, with no tier: gpt-6-sol. Give them a tier in models.tiers to place them.'],
      same: false,
    })
  })
})

describe('tests: a free model is offered when it passed its test or ran here, and the notes say what waits', () => {
  const WAIT = 'opencode.opencode/wait-free'
  const WAIT2 = 'opencode.opencode/wait2-free'
  const BAD = 'opencode.opencode/bad-free'
  const BAD2 = 'opencode.opencode/bad2-free'
  /** a free model with no test yet, unless over says otherwise */
  const untested = (key: string, over: Partial<PolicyModel> = {}) => model(key, { tier: 'free', free: 'cost', test: undefined, ...over })
  /** a plan over a chain with one free-less mid model and an off position, so the admit proposals are made */
  const admits = (models: PolicyModel[], rules: PolicyRules = POLICY_RULES) => plan([slot(MID), slot(null)], [model(MID, { tier: 'mid' }), ...models], rules)

  test('a model that passed its test is offered, and its why says so right after the free-by sentence', () => {
    const p = admits([model(FREE, { tier: 'free', free: 'cost' })])
    expect(p.proposals.map((x) => x.key)).toEqual([FREE])
    expect(p.proposals[0]?.why).toEqual(['It is free by its price.', 'It passed its test.', 'It never ran here, so it starts with at most 1 at once.'])
    expect(p.notes).toEqual([])
  })

  test('an untested free model is not offered, and a note counts it as waiting for its test, in the singular and the plural', () => {
    expect(admits([untested(WAIT)])).toEqual({ proposals: [], notes: [`1 free model waits for its test: ${WAIT}.`] })
    expect(admits([untested(WAIT), untested(WAIT2)])).toEqual({ proposals: [], notes: [`2 free models wait for their test: ${WAIT}, ${WAIT2}.`] })
  })

  test('a model whose last test did not answer or was unavailable waits as well, and is not said to have failed', () => {
    expect(admits([untested(WAIT, { test: 'no-answer' })])).toEqual({ proposals: [], notes: [`1 free model waits for its test: ${WAIT}.`] })
    expect(admits([untested(WAIT, { test: 'unavailable' })])).toEqual({ proposals: [], notes: [`1 free model waits for its test: ${WAIT}.`] })
  })

  test('a model that failed its test is not offered, and a note counts it as failed, in the singular and the plural', () => {
    expect(admits([untested(BAD, { test: 'fail' })])).toEqual({ proposals: [], notes: [`1 free model failed its test: ${BAD}.`] })
    expect(admits([untested(BAD, { test: 'fail' }), untested(BAD2, { test: 'fail' })])).toEqual({ proposals: [], notes: [`2 free models failed their test: ${BAD}, ${BAD2}.`] })
  })

  test('the notes come in order: the models not offered, then the waiting, then the failed; five keys at most', () => {
    const passed = [model(FREE, { tier: 'free', free: 'cost', firstSeen: NOW - DAY }), model(FREE2, { tier: 'free', free: 'cost', firstSeen: NOW - 2 * DAY })]
    const p = admits([...passed, untested(WAIT), untested(BAD, { test: 'fail' })], { ...POLICY_RULES, maxAdmit: 1 })
    expect(p.proposals.map((x) => x.key)).toEqual([FREE])
    expect(p.notes).toEqual([`1 more free model is not offered yet: ${FREE2}.`, `1 free model waits for its test: ${WAIT}.`, `1 free model failed its test: ${BAD}.`])
    const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((x) => untested(`opencode.opencode/${x}-free`))
    expect(admits(six).notes).toEqual([
      '6 free models wait for their test: opencode.opencode/a-free, opencode.opencode/b-free, opencode.opencode/c-free, opencode.opencode/d-free, opencode.opencode/e-free.',
    ])
  })

  test('a model with finished tasks here is offered with no test: its tasks qualify it', () => {
    const ran = untested(WAIT, { evidenceModel: ev({ ran: 3, owned: 3, merged: 3, rounds: 1, mergeRate: 1 }) })
    const own = untested(WAIT2, { evidence: ev({ ran: 2, owned: 2, merged: 2 }) })
    const p = admits([ran, own])
    expect(p.proposals.map((x) => x.key)).toEqual([WAIT, WAIT2])
    expect(p.notes).toEqual([])
  })

  test('a model the chain runs stays in the free pool of the groups with no test, and is not a waiting candidate', () => {
    const chain = [slot(WAIT), slot(null)]
    const models = [model(MID, { tier: 'mid' }), untested(WAIT)]
    expect(plan(chain, models).notes).toEqual([])
    expect(
      planGroups({ now: NOW, chain, models, rules: POLICY_RULES })
        .find((g) => g.group === 'only-free')
        ?.chain.map((e) => e.model),
    ).toEqual(['opencode/wait-free', 'default'])
  })

  test('the groups: a free model is in the pool when it passed its test or ran here, or when the chain runs it; an untested or failed one is not', () => {
    const chain = [slot(MID), slot(null), slot(null)]
    const pool = (free: PolicyModel) =>
      planGroups({ now: NOW, chain, models: [model(MID, { tier: 'mid' }), free], rules: POLICY_RULES })
        .find((g) => g.group === 'only-free')
        ?.chain.filter((e) => e.cli !== 'off')
        .map((e) => e.model) ?? []
    expect(pool(untested(WAIT))).toEqual([])
    expect(pool(untested(WAIT, { test: 'no-answer' }))).toEqual([])
    expect(pool(untested(BAD, { test: 'fail' }))).toEqual([])
    expect(pool(untested(WAIT, { test: 'pass' }))).toEqual(['opencode/wait-free'])
    expect(pool(untested(WAIT, { evidence: ev({ ran: 2, owned: 2, merged: 2 }) }))).toEqual(['opencode/wait-free'])
  })

  test('the test queue: the admit candidates with no finished task here, the newest first, the unknown last; a queued model that passed stays in it', () => {
    const Q1 = 'opencode.opencode/q-new-free'
    const Q2 = 'pi.commandcode/q-old-free'
    const Q3 = 'pi.openrouter/q-unknown-free'
    const Q4 = 'opencode.opencode-go/q-pass-free'
    const Q5 = 'opencode.opencode/q-ran-free'
    const Q6 = 'opencode.opencode/q-chain-free'
    const Q7 = 'opencode.opencode/q-blocked-free'
    const Q8 = 'opencode.opencode/q-unlisted-free'
    const Q9 = 'opencode.opencode/q-no-tools-free'
    const Q10 = 'opencode.opencode/q-mid'
    const models = [
      untested(Q1, { firstSeen: NOW - DAY }),
      untested(Q2, { firstSeen: NOW - 5 * DAY, test: 'no-answer' }),
      untested(Q3),
      untested(Q4, { firstSeen: NOW - 2 * DAY, test: 'pass' }),
      untested(Q5, { evidence: ev({ ran: 2, owned: 2, merged: 2 }) }),
      untested(Q6),
      untested(Q7, { blocked: true }),
      untested(Q8, { listed: false }),
      untested(Q9, { tools: false }),
      model(Q10, { tier: 'mid' }),
    ]
    const queue = testQueue({ chain: [slot(Q6), slot(null)], models, rules: POLICY_RULES })
    expect(queue.map((m) => m.key)).toEqual([Q1, Q4, Q2, Q3])
  })

  test('the default admit patterns test only OpenCode, Command Code and OpenRouter: a Claude, an Antigravity or a local model is never a candidate, however free and untested', () => {
    const outside = ['claude/claude-free-x', 'claude-ceo/claude-free-y', 'agy/gemini-free-z', 'pi.spark/local-free', 'pi.radeon/local-free', 'pi.nvidia/nim-free']
    const others = outside.map((key) => untested(key, { free: 'name' }))
    const inside = [untested('opencode.opencode/yes-free'), untested('opencode.opencode-go/yes-go-free'), untested('pi.commandcode/yes-free'), untested('pi.openrouter/yes-free')]
    const chain = [slot(MID), slot(null)]
    expect(testQueue({ chain, models: [model(MID, { tier: 'mid' }), ...others, ...inside], rules: POLICY_RULES }).map((m) => m.key)).toEqual([
      'opencode.opencode-go/yes-go-free',
      'opencode.opencode/yes-free',
      'pi.commandcode/yes-free',
      'pi.openrouter/yes-free',
    ])
    expect(plan(chain, [model(MID, { tier: 'mid' }), ...others])).toEqual({ proposals: [], notes: [] })
  })

  test('the counts: the queue still to test, the failed in it, and the passed models the plan knows', () => {
    const chain = [slot('opencode.opencode/q-chain-free'), slot(null)]
    const models = [
      model('opencode.opencode/q-chain-free', { tier: 'free', free: 'cost', test: 'pass' }),
      untested('opencode.opencode/q-new-free'),
      untested('opencode.opencode/q-no-answer-free', { test: 'no-answer' }),
      untested('opencode.opencode/q-bad-free', { test: 'fail' }),
      untested('opencode.opencode-go/q-pass-free', { test: 'pass' }),
      untested('opencode.opencode/q-ran-free', { evidence: ev({ ran: 2, owned: 2, merged: 2 }) }),
    ]
    expect(testCounts({ chain, models, rules: POLICY_RULES })).toEqual({ waiting: 2, passed: 2, failed: 1 })
  })
})
