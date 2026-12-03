// What only the human decides about priorities, and what a coordinator can see: the highest priority a coordinator may give a
// task by itself (coordinator.maxPriority, at each value, on `task priority` and `task add --priority=`; lowering always, the
// human never limited), the keys a coordinator's chat and a task's agent may not set or unset (the models of a priority and
// that limit), and how many open tasks wait behind a task (task show, task list --json). polylog-bridge's fields stay.
import { afterAll, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('cli-limit')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
process.env.SHEPHERDR_OPENCODE_DB = join(process.env.SHEPHERDR_HOME, 'no-opencode.db')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { Worktrees } = await import('../server/live/engine/worktrees.ts')
const { fakeHerdr } = await import('./fake-herdr.ts')
const { HELP } = await import('../server/live/args.ts')
const { CATALOG, optionsOf, defaultOf } = await import('../server/live/settings.ts')
const { LEVEL_KEYS, MAX_PRIORITY_KEY, humanOnlyKey } = await import('../shared/priority-keys.ts')
const { maxPriorityOf, priorityRank, PRIORITY_LEVELS } = await import('../shared/priority.ts')

const src = new LiveSource()
src.settings.set('machine.startEvery', '0', 'machine')
const fake = fakeHerdr()
fake.h.createTab = async () => {
  throw new Error('herdr is not here')
}
Object.assign(src.engine, { wt: new Worktrees(fake.h as never) })
afterAll(() => src.stop())

const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'
const run = (cmd: string, cwd: string) => execSync(cmd, { cwd, shell: '/bin/sh', encoding: 'utf8', timeout: 30_000 }).trim()
/** a value the test needs to be there, or it fails saying so (no `!`: the lint ratchet counts them) */
function must<T>(x: T | null | undefined): T {
  if (x === null || x === undefined) throw new Error('expected a value, found none')
  return x
}
const idOf = (out: string) => must(out.match(/([A-Z]+-\d+)/))[1]

/** a space whose tasks all wait, held because herdr does not answer: no agent starts, whatever the machine is doing */
async function space(name: string) {
  const dir = tmp('cli-limit-repo')
  run(REPO, dir)
  const p = await src.places.add(dir, name)
  const place = placeId.space(p.name)
  const cli = async (args: string[], chat?: string) => src.cli(args, chat === undefined ? {} : { chat })
  const add = async (title: string, ...more: string[]) => idOf((await cli(['task', 'add', title, '--desc', 'Add a file.', ...more], place)).out)
  return { p, name: p.name, place, cli, add, task: (id: string) => must(src.engine.task(id)) }
}

const engine = src.engine as unknown as { machine?: () => { busy?: string; herdr: boolean } }
const was = engine.machine
engine.machine = () => ({ herdr: false })
afterAll(() => {
  engine.machine = was
})

const WHY = 'its failure blocks three other tasks'
const LIMITS = ['critical', 'high', 'normal'] as const

describe('coordinator.maxPriority: the setting', () => {
  test('critical by default, a level of three, the human’s to set at Everywhere, a machine or a space, and no word else', () => {
    expect(defaultOf(MAX_PRIORITY_KEY)).toBe('critical')
    expect(optionsOf(MAX_PRIORITY_KEY)).toEqual(['critical', 'high', 'normal'])
    expect(src.settings.get(MAX_PRIORITY_KEY)).toBe('critical')
    for (const at of ['all', 'machine', { space: 'anywhere' }] as const) {
      expect(src.settings.set(MAX_PRIORITY_KEY, 'high', at).ok).toBe(true)
      expect(src.settings.set(MAX_PRIORITY_KEY, null, at).ok).toBe(true)
    }
    expect(src.settings.set(MAX_PRIORITY_KEY, 'urgent', 'all')).toMatchObject({ ok: false, error: expect.stringContaining('Pick one of: critical · high · normal') })
    // it sits with the other coordinator rows of Settings → Agents, and is not one of the models a profile or the matrix carries
    const row = CATALOG.find((s) => s.name === 'Agents')?.rows.find((r) => r.key === MAX_PRIORITY_KEY)
    expect(row).toMatchObject({ group: 'Coordinators', label: 'Highest priority it may set' })
    expect(humanOnlyKey(MAX_PRIORITY_KEY)).toBe(true)
  })

  test('maxPriorityOf reads a level in any case and anything else as the default; priorityRank orders the levels', () => {
    expect(PRIORITY_LEVELS.map(priorityRank)).toEqual([0, 1, 2])
    expect(['Critical', ' high ', 'NORMAL'].map(maxPriorityOf)).toEqual(['critical', 'high', 'normal'])
    expect([undefined, 3, '', 'urgent'].map(maxPriorityOf)).toEqual(['critical', 'critical', 'critical', 'critical'])
  })
})

describe('task priority <id> <level>: a coordinator is held to its limit, the human never', () => {
  for (const limit of LIMITS)
    test(`limit ${limit}: the levels up to it are set, the ones above it are refused with what the limit is, nothing changes`, async () => {
      const s = await space(`lim-set-${limit}`)
      expect(src.settings.set(MAX_PRIORITY_KEY, limit, { space: s.name }).ok).toBe(true)
      const id = await s.add('Plain')
      for (const level of ['high', 'critical'] as const) {
        const logged = s.task(id).priorityLog?.length ?? 0
        const r = await s.cli(['task', 'priority', id, level, '--why', WHY], s.place)
        if (priorityRank(level) <= priorityRank(limit)) {
          expect(r.code).toBe(0)
          expect(s.task(id).priorityLevel).toBe(level)
          await s.cli(['task', 'priority', id, 'normal'])
        } else {
          expect(r.code).toBe(1)
          expect(r.out).toContain(
            `Not set: you may ${limit === 'normal' ? 'raise no task above normal' : `give a task at most ${limit} priority`} by yourself (coordinator.maxPriority), and ${level} is above it.`,
          )
          expect(r.out).toContain(`they can set it themselves (shepherdr task priority <id> ${level}), or raise your limit in Settings → Agents → Highest priority it may set`)
          expect(s.task(id)).not.toHaveProperty('priorityLevel')
          expect(s.task(id).priorityLog?.length ?? 0).toBe(logged)
        }
        // the human at a terminal, with no chat, is never limited, and is never asked why
        const human = await s.cli(['task', 'priority', id, level])
        expect(human.code).toBe(0)
        expect(s.task(id).priorityLevel).toBe(level)
        await s.cli(['task', 'priority', id, 'normal'])
      }
      // normal is always the coordinator's
      expect((await s.cli(['task', 'priority', id, 'normal', '--why', 'done'], s.place)).code).toBe(0)
    })

  test('lowering is always allowed: a task the human raised above the limit may be lowered to a level above it, and to the limit', async () => {
    const s = await space('lim-lower')
    expect(src.settings.set(MAX_PRIORITY_KEY, 'normal', { space: s.name }).ok).toBe(true)
    const id = await s.add('Plain')
    expect((await s.cli(['task', 'priority', id, 'critical'])).code).toBe(0)
    // high is above the limit (normal) but below what the task has: a lowering
    const lowered = await s.cli(['task', 'priority', id, 'high', '--why', 'the blocker is gone'], s.place)
    expect(lowered.code).toBe(0)
    expect(s.task(id).priorityLevel).toBe('high')
    // the same level again is no raise either; a raise back is refused
    expect((await s.cli(['task', 'priority', id, 'high', '--why', 'again'], s.place)).code).toBe(0)
    expect((await s.cli(['task', 'priority', id, 'critical', '--why', 'back up'], s.place)).out).toContain('critical is above it')
    expect((await s.cli(['task', 'priority', id, 'normal', '--why', 'all clear'], s.place)).code).toBe(0)
    expect(s.task(id)).not.toHaveProperty('priorityLevel')
  })

  test('the limit is the coordinator’s own space’s: its space beats its machine, which beats Everywhere; another space is not held by it', async () => {
    const a = await space('lim-own-a')
    const b = await space('lim-own-b')
    const id = await a.add('Plain')
    expect(src.settings.set(MAX_PRIORITY_KEY, 'normal', 'all').ok).toBe(true)
    expect((await a.cli(['task', 'priority', id, 'high', '--why', WHY], a.place)).out).toContain('Not set')
    expect(src.settings.set(MAX_PRIORITY_KEY, 'high', 'machine').ok).toBe(true)
    expect((await a.cli(['task', 'priority', id, 'high', '--why', WHY], a.place)).code).toBe(0)
    expect((await a.cli(['task', 'priority', id, 'critical', '--why', WHY], a.place)).out).toContain('Not set')
    // a space of its own: b is held to normal, a to critical
    expect(src.settings.set(MAX_PRIORITY_KEY, 'normal', { space: b.name }).ok).toBe(true)
    expect(src.settings.set(MAX_PRIORITY_KEY, 'critical', { space: a.name }).ok).toBe(true)
    expect((await a.cli(['task', 'priority', id, 'critical', '--why', WHY], a.place)).code).toBe(0)
    const other = await b.add('Other')
    expect((await b.cli(['task', 'priority', other, 'high', '--why', WHY], b.place)).out).toContain('Not set: you may raise no task above normal')
    for (const at of ['all', 'machine'] as const) src.settings.set(MAX_PRIORITY_KEY, null, at)
  })

  test('the home space’s coordinator reads the limit at its own level too', async () => {
    const s = await space('lim-home')
    const id = await s.add('Plain')
    expect(src.settings.set(MAX_PRIORITY_KEY, 'normal', { space: '~' }).ok).toBe(true)
    const r = await s.cli(['task', 'priority', id, 'high', '--why', WHY], placeId.home())
    expect(r.code).toBe(1)
    expect(r.out).toContain('Not set: you may raise no task above normal')
    expect(src.settings.set(MAX_PRIORITY_KEY, null, { space: '~' }).ok).toBe(true)
    expect((await s.cli(['task', 'priority', id, 'high', '--why', WHY], placeId.home())).code).toBe(0)
  })

  test('the first-in-line mark has no limit, and a task’s own agent is refused as before, whatever the limit', async () => {
    const s = await space('lim-mark')
    expect(src.settings.set(MAX_PRIORITY_KEY, 'normal', { space: s.name }).ok).toBe(true)
    const id = await s.add('Plain')
    expect((await s.cli(['task', 'priority', id], s.place)).code).toBe(0)
    expect(s.task(id).priority).toBe(true)
    expect((await s.cli(['task', 'priority', id, 'off'], s.place)).code).toBe(0)
    const own = await s.cli(['task', 'priority', id, 'high', '--why', WHY], `${id}/Agent`)
    expect(own.out).toContain("A task's agent doesn't set priorities")
  })
})

describe('task add --priority=<level>: the same limit, before anything is added or sent on', () => {
  for (const limit of LIMITS)
    test(`limit ${limit}: a coordinator adds a task at the levels up to it, and is refused above it; the human adds at any`, async () => {
      const s = await space(`lim-add-${limit}`)
      expect(src.settings.set(MAX_PRIORITY_KEY, limit, { space: s.name }).ok).toBe(true)
      const count = () => src.engine.tasks.filter((t) => t.project === s.place).length
      for (const level of ['normal', 'high', 'critical'] as const) {
        const before = count()
        const r = await s.cli(['task', 'add', `At ${level}`, '--desc', 'y', `--priority=${level}`, '--why', WHY], s.place)
        if (priorityRank(level) <= priorityRank(limit)) {
          expect(r.code).toBe(0)
          expect(count()).toBe(before + 1)
        } else {
          expect(r.code).toBe(1)
          expect(r.out).toContain(`and ${level} is above it.`)
          expect(count()).toBe(before)
        }
        const human = await s.cli(['task', 'add', `Human ${level}`, '--desc', 'y', `--priority=${level}`, '--space', s.place])
        expect(human.code).toBe(0)
        expect(count()).toBe(before + (priorityRank(level) <= priorityRank(limit) ? 2 : 1))
      }
    })

  test('the bare --priority is first in line and not a level: a coordinator at limit normal still uses it; --priority=normal is always allowed', async () => {
    const s = await space('lim-add-bare')
    expect(src.settings.set(MAX_PRIORITY_KEY, 'normal', { space: s.name }).ok).toBe(true)
    const bare = await s.cli(['task', 'add', 'Fix main', '--desc', 'y', '--priority'], s.place)
    expect(bare.code).toBe(0)
    expect(s.task(idOf(bare.out)).priority).toBe(true)
    expect((await s.cli(['task', 'add', 'Plain one', '--desc', 'y', '--priority=normal'], s.place)).code).toBe(0)
    // polylog-bridge's own add (only --brief, --space and --set) reads no limit
    expect((await s.cli(['task', 'add', 'From the bridge', '--brief', 'Do it.', '--space', s.place, '--set', 'review.rounds=1'], s.place)).out).toMatch(/^Added [A-Z]+-\d+: From the bridge, held: /)
  })
})

describe('shepherdr set and unset: the models of a priority and the limit are the human’s', () => {
  test('a coordinator’s chat is refused for every key of every priority’s chain, set and unset, and nothing is written', async () => {
    const s = await space('keys-coord')
    const was = JSON.stringify(src.settings.everywhere())
    for (const key of LEVEL_KEYS) {
      for (const verb of ['set', 'unset'] as const) {
        const r = await s.cli(verb === 'set' ? ['set', key, 'default'] : ['unset', key], s.place)
        expect(r.code).toBe(1)
        expect(r.out).toContain(`${key} is the human's: the models a priority runs on are set in Settings → Models by priority`)
      }
    }
    // with a scope flag as well
    expect((await s.cli(['set', 'task.high.agent', 'pi', '--machine'], s.place)).code).toBe(1)
    expect((await s.cli(['set', 'task.high.agent', 'pi', '--space', s.name], s.place)).code).toBe(1)
    expect(JSON.stringify(src.settings.everywhere())).toBe(was)
    expect(src.settings.get('task.high.agent')).toBe('Same as Normal')
  })

  test('the limit too: a coordinator never changes its own, however it asks', async () => {
    const s = await space('keys-limit')
    for (const args of [
      ['set', MAX_PRIORITY_KEY, 'critical'],
      ['set', MAX_PRIORITY_KEY, 'normal', '--space', s.name],
      ['set', MAX_PRIORITY_KEY, 'high', '--machine'],
      ['unset', MAX_PRIORITY_KEY],
    ]) {
      const r = await s.cli(args, s.place)
      expect(r.code).toBe(1)
      expect(r.out).toContain("coordinator.maxPriority is the human's: it is the highest priority a coordinator may set by itself, so no coordinator changes its own limit")
    }
    expect(src.settings.get(MAX_PRIORITY_KEY)).toBe('critical')
  })

  test('a task’s agent is refused the same, and so is the home space’s coordinator', async () => {
    const s = await space('keys-agent')
    const id = await s.add('Plain')
    for (const chat of [`${id}/Agent`, placeId.home()]) {
      for (const key of ['task.critical.model', 'reviewer.high.fallback3Effort', MAX_PRIORITY_KEY]) {
        const r = await s.cli(['set', key, 'high'], chat)
        expect(r.code).toBe(1)
        expect(r.out).toContain("is the human's")
      }
    }
  })

  test('the human at a terminal sets and unsets them, at each level, and a coordinator still sets what it always could', async () => {
    const s = await space('keys-human')
    expect((await s.cli(['set', 'task.high.agent', 'pi'])).out).toContain('task.high.agent = pi')
    expect((await s.cli(['set', 'task.high.model', 'default', '--space', s.name])).code).toBe(0)
    expect((await s.cli(['set', MAX_PRIORITY_KEY, 'high', '--machine'])).out).toContain('coordinator.maxPriority = high')
    expect((await s.cli(['unset', MAX_PRIORITY_KEY, '--machine'])).out).toContain('is unset')
    expect(src.settings.get(MAX_PRIORITY_KEY)).toBe('critical')
    expect((await s.cli(['unset', 'task.high.agent'])).code).toBe(0)
    expect(src.settings.get('task.high.agent')).toBe('Same as Normal')
    // the rest is unchanged: a coordinator's chat sets any other key, the models of Normal's chain among them
    expect((await s.cli(['set', 'task.effort', 'low', '--space', s.name], s.place)).out).toContain('task.effort = low')
    expect((await s.cli(['set', 'review.rounds', '1', '--space', s.name], s.place)).code).toBe(0)
    expect((await s.cli(['unset', 'task.effort', '--space', s.name], s.place)).code).toBe(0)
    expect((await s.cli(['unset', 'review.rounds', '--space', s.name], s.place)).code).toBe(0)
    // a word that is no key is still said so
    expect((await s.cli(['set', 'task.high.nothing', 'x'], s.place)).out).toContain('No setting task.high.nothing')
  })
})

describe('how many tasks wait behind a task', () => {
  test('direct and through others: the number of open tasks that wait for it, in task show and task list --json, only when it is more than zero', async () => {
    const s = await space('behind-count')
    const root = await s.add('Root')
    const a = await s.add('Direct A', '--after', root)
    const b = await s.add('Direct B', '--after', root)
    const c = await s.add('Through A', '--after', a)
    const d = await s.add('Through B and C', '--after', `${b},${c}`)
    const lone = await s.add('Alone')
    // direct (a, b) and through them (c, d, once each): four
    expect(s.task(root).after).toBeUndefined()
    const show = await s.cli(['task', 'show', root])
    expect(show.out).toContain('Blocks: 4 tasks wait for it through --after, directly or through others\n')
    expect(JSON.parse((await s.cli(['task', 'show', root, '--json'])).out).blocks).toBe(4)
    // a middle task counts what is behind it only
    expect(JSON.parse((await s.cli(['task', 'show', a, '--json'])).out).blocks).toBe(2)
    expect(JSON.parse((await s.cli(['task', 'show', b, '--json'])).out).blocks).toBe(1)
    expect((await s.cli(['task', 'show', b])).out).toContain('Blocks: 1 task waits for it through --after')
    // the last of the chain, and one nobody waits for: no line and no key
    for (const id of [d, lone]) {
      expect((await s.cli(['task', 'show', id])).out).not.toContain('Blocks')
      expect(JSON.parse((await s.cli(['task', 'show', id, '--json'])).out)).not.toHaveProperty('blocks')
    }
    const rows = JSON.parse((await s.cli(['task', 'list', '--json', '--space', s.name])).out) as Record<string, unknown>[]
    const of = (id: string) => must(rows.find((r) => r.id === id))
    expect([root, a, b, c, d, lone].map((id) => of(id).blocks)).toEqual([4, 2, 1, 1, undefined, undefined])
    // what a bridge reads is there beside it
    expect(of(root)).toMatchObject({ id: root, title: 'Root', status: expect.any(String) })
    expect(of(root)).toHaveProperty('sub')
    // the text list is as it was
    expect((await s.cli(['task', 'list', '--space', s.name])).out).not.toContain('Blocks')
  })

  test('a task that is done, stopped or archived waits for nothing and is not counted; neither is one that is done itself a blocker', async () => {
    const s = await space('behind-done')
    const root = await s.add('Root')
    const a = await s.add('Waits', '--after', root)
    const b = await s.add('Done soon', '--after', root)
    const c = await s.add('Behind done', '--after', b)
    const d = await s.add('Archived', '--after', root)
    const count = () => src.engine.waitingBehind().get(root)
    expect(count()).toBe(4)
    s.task(b).closed = true
    // b is Done: it no longer waits for root, and c, which only waited through b, goes with it
    expect(count()).toBe(2)
    s.task(a).stopped = true
    expect(count()).toBe(1)
    s.task(d).archived = Date.now() as never
    expect(count()).toBeUndefined()
    // a Done task blocks none
    s.task(root).closed = true
    expect(src.engine.waitingBehind().get(root)).toBeUndefined()
    expect(JSON.parse((await s.cli(['task', 'show', root, '--json'])).out)).not.toHaveProperty('blocks')
    // c waited behind b: while b is Done and c has not been released it still waits for b, which no longer holds anything
    expect(src.engine.waitingBehind().get(b)).toBeUndefined()
    expect(s.task(c).after).toEqual([b])
  })

  test('a repeated wait (a diamond) is counted once, and a reference to another machine’s task holds nothing here', async () => {
    const s = await space('behind-peers')
    const root = await s.add('Root')
    const a = await s.add('Waits', '--after', root)
    // a task that waits for the root and for a task behind it (a diamond) counts once
    const b = await s.add('Diamond', '--after', `${root},${a}`)
    expect(src.engine.waitingBehind().get(root)).toBe(2)
    expect(src.engine.waitingBehind().get(a)).toBe(1)
    // a reference to another machine's task is that machine's, so it blocks nothing here
    s.task(b).after = [`far-away:${root}`, root]
    expect(src.engine.waitingBehind().get(root)).toBe(2)
    s.task(b).after = [`far-away:${root}`]
    expect(src.engine.waitingBehind().get(root)).toBe(1)
  })
})

describe('the help says it', () => {
  test('the limit, the human’s keys and the count are in it', () => {
    expect(HELP).toContain('A coordinator may raise a task only up to')
    expect(HELP).toContain('coordinator.maxPriority (critical unless the human set it lower: Settings')
    expect(HELP).toContain('The models of a priority (task.high.agent, reviewer.critical.model…) and')
    expect(HELP).toContain("agent's shell, set and unset on them are refused.")
    expect(HELP).toContain('Blocks: how many open tasks wait for it through --after')
    expect(HELP).toContain('blocks for a task other tasks wait for through --after')
  })
})
