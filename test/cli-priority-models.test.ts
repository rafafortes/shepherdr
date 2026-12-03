// The command line of Models by priority: `task priority <id> on|yes` is the bare form (first in line), a priority change
// says what the task runs on, `task add --priority=<level>` and `task start` check a task's own flags against its
// priority's chain, `shepherdr show` lists a priority's keys only while they say something, and `shepherdr set … --apply-waiting`
// on a priority's key reaches that priority's waiting tasks alone. polylog-bridge's lines stay.
import { afterAll, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('cli-priority-models')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
process.env.SHEPHERDR_OPENCODE_DB = join(process.env.SHEPHERDR_HOME, 'no-opencode.db')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { Worktrees } = await import('../server/live/engine/worktrees.ts')
const { fakeHerdr } = await import('./fake-herdr.ts')
const { levelRunsWords } = await import('../server/live/cli-commands.ts')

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

const engine = src.engine as unknown as { machine?: () => { busy?: string; herdr: boolean } }
const was = engine.machine
engine.machine = () => ({ herdr: false })
afterAll(() => {
  engine.machine = was
})

/** a space whose tasks all wait (herdr does not answer), with critical's chain named for its tasks: pi, and a reviewer on pi */
async function space(name: string) {
  const dir = tmp('cli-priority-models-repo')
  run(REPO, dir)
  const p = await src.places.add(dir, name)
  const place = placeId.space(p.name)
  const cli = async (args: string[], chat?: string) => src.cli(args, chat === undefined ? {} : { chat })
  const add = async (title: string, ...more: string[]) => idOf((await cli(['task', 'add', title, '--desc', 'Add a file.', ...more], place)).out)
  const chain = () => {
    for (const [k, v] of [
      ['task.critical.agent', 'pi'],
      ['reviewer.critical.agent', 'pi'],
    ])
      expect(src.settings.set(k, v, { space: p.name }).ok).toBe(true)
  }
  return { p, place, cli, add, chain, task: (id: string) => must(src.engine.task(id)) }
}

describe('task priority <id> on', () => {
  test('on and yes (in any case) are the bare form: first in line; off still ends it and any other word is refused', async () => {
    const { cli, add, task } = await space('pm-cli-on')
    const id = await add('Plain')
    for (const word of ['on', 'YES']) {
      const r = await cli(['task', 'priority', id, word])
      expect(r.code).toBe(0)
      expect(r.out).toContain(`${id} is first in line: it starts at the next free slot`)
      expect(task(id).priority).toBe(true)
      expect(task(id)).not.toHaveProperty('priorityLevel')
      expect((await cli(['task', 'priority', id, 'off'])).out.trim()).toBe(`${id} is back in line by its age.`)
      expect(task(id).priority).toBeUndefined()
    }
    const odd = await cli(['task', 'priority', id, 'maybe'])
    expect(odd.code).toBe(1)
    expect(odd.out).toContain('not "maybe"')
    expect(task(id).priority).toBeUndefined()
  })
})

describe('what a priority change says the task runs on', () => {
  test('a waiting task: the new priority’s agent and reviewer; the same priority again; back to normal', async () => {
    const { cli, add, chain, task } = await space('pm-cli-says')
    chain()
    const id = await add('Plain')
    const up = await cli(['task', 'priority', id, 'critical'])
    expect(up.out).toContain(`${id}'s priority is critical now (it was normal).`)
    expect(up.out.trim()).toEndWith('It will run on pi and its reviewer will be pi.')
    expect(task(id).agent).toMatchObject({ kind: 'pi' })
    expect((await cli(['task', 'priority', id, 'critical'])).out.trim()).toBe(`${id}'s priority is critical already.`)
    const down = await cli(['task', 'priority', id, 'normal'])
    expect(down.out.trim()).toEndWith('It will run on Claude Code and its reviewer will be Codex.')
    expect(task(id).agent).toMatchObject({ kind: 'claude' })
  })

  test('a task whose agent task add chose says it stays', async () => {
    const { cli, add, chain, task } = await space('pm-cli-chosen')
    chain()
    const id = await add('Chosen', '--agent', 'codex')
    const r = await cli(['task', 'priority', id, 'critical'])
    expect(r.out.trim()).toEndWith('Its agent stays on what task add or Start with… chose (Codex) and its reviewer will be pi.')
    expect(task(id).agent).toMatchObject({ kind: 'codex' })
  })

  test('--now on a task that has started: it stays on what it runs on, and the answer says so', async () => {
    const { cli, add, chain, task, p } = await space('pm-cli-now')
    chain()
    const id = await add('Running')
    // as a start leaves it: a worktree, an agent at work
    const t = task(id)
    t.held = undefined
    t.worktree = tmp('cli-priority-models-wt')
    t.told = 'work'
    const key = `${id}/Agent`
    const status = src.agents.status
    src.agents.records[key] = { key, name: id, kind: 'claude', cwd: t.worktree, workspace: p.name, logs: [], started: Date.now() } as never
    src.agents.status = ((k: string) => (k === key ? 'working' : status.call(src.agents, k))) as never
    try {
      const r = await cli(['task', 'priority', id, 'critical', '--now'])
      expect(r.out.trim()).toEndWith(
        'Its agent stays on what it runs on (Claude Code); its reviewer is pi from its next review round. --now does not move a running agent yet: it stays on what it runs on.',
      )
      expect(task(id).agent).toMatchObject({ kind: 'claude' })
    } finally {
      src.agents.status = status
      delete src.agents.records[key]
    }
  })

  test('the sentence in each case: chosen or not, unbuilt or built, started, with or without a reviewer', () => {
    const pi = { kind: 'pi' }
    const claude = { kind: 'claude' }
    expect(levelRunsWords({ waiting: true, unbuilt: false, agentChosen: false, agent: pi, reviewer: claude })).toBe('It will run on pi and its reviewer will be Claude Code.')
    expect(levelRunsWords({ waiting: true, unbuilt: true, agentChosen: false, agent: pi, reviewer: claude })).toBe('It will run on pi, read again when it starts and its reviewer will be Claude Code.')
    expect(levelRunsWords({ waiting: true, unbuilt: false, agentChosen: true, agent: pi, reviewer: claude })).toBe(
      'Its agent stays on what task add or Start with… chose (pi) and its reviewer will be Claude Code.',
    )
    expect(levelRunsWords({ waiting: true, unbuilt: false, agentChosen: true })).toBe('Its agent stays on what task add or Start with… chose.')
    expect(levelRunsWords({ waiting: true, unbuilt: false, agentChosen: false })).toBe('Its agent is chosen when it starts.')
    expect(levelRunsWords({ waiting: false, unbuilt: false, agentChosen: false, agent: pi, reviewer: claude })).toBe(
      'Its agent stays on what it runs on (pi); its reviewer is Claude Code from its next review round.',
    )
    expect(levelRunsWords({ waiting: false, unbuilt: false, agentChosen: false })).toBe('Its agent stays on what it runs on.')
  })
})

describe('a task’s own flags are checked against its priority’s chain', () => {
  test('task add: an effort only pi takes is accepted at a priority whose chain is pi, and refused for a normal task (Claude Code)', async () => {
    const { cli, add, chain, task, place } = await space('pm-cli-flags')
    chain()
    const refused = await cli(['task', 'add', 'Plain', '--desc', 'y', '--effort', 'minimal'], place)
    expect(refused.code).toBe(1)
    expect(refused.out).toContain('--effort takes default,')
    const crit = await add('Critical', '--priority=critical', '--effort', 'minimal')
    expect(task(crit).agent).toMatchObject({ kind: 'pi', effort: 'minimal' })
    // a priority that follows Normal is checked against Normal's
    const high = await cli(['task', 'add', 'High', '--desc', 'y', '--priority=high', '--effort', 'minimal'], place)
    expect(high.code).toBe(1)
    // the reviewer's effort the same way
    const rv = await cli(['task', 'add', 'Reviewed', '--desc', 'y', '--priority=critical', '--reviewer-effort', 'minimal'], place)
    expect(rv.code).toBe(0)
    expect((await cli(['task', 'add', 'Reviewed too', '--desc', 'y', '--reviewer-effort', 'minimal'], place)).code).toBe(1)
  })

  test('--flags are parsed for the CLI the task will run: its priority’s, where that is another', async () => {
    const { cli, chain, place } = await space('pm-cli-flagsof')
    chain()
    const plain = await cli(['task', 'add', 'Plain', '--desc', 'y', '--flags=--no-such-flag'], place)
    expect(plain.out).toContain('Claude Code has no --no-such-flag flag')
    const crit = await cli(['task', 'add', 'Crit', '--desc', 'y', '--priority=critical', '--flags=--no-such-flag'], place)
    expect(crit.out).toContain('pi has no --no-such-flag flag')
  })

  test('task start checks its effort against the task’s priority too', async () => {
    const { cli, add, chain } = await space('pm-cli-start')
    chain()
    const crit = await add('Critical', '--priority=critical')
    const plain = await add('Plain')
    expect((await cli(['task', 'start', plain, '--effort', 'minimal'])).code).toBe(1)
    const r = await cli(['task', 'start', crit, '--effort', 'minimal'])
    expect(r.code).toBe(0)
    expect(r.out).toContain(`${crit} is first in line`)
  })
})

describe('shepherdr show and shepherdr set', () => {
  test('show lists a priority’s agent while it is Same as Normal, and its whole chain once it names a CLI', async () => {
    const { cli, p } = await space('pm-cli-show')
    const out = (await cli(['show', '--space', p.name])).out
    expect(out).toMatch(/task\.high\.agent\s+Same as Normal/)
    expect(out).toMatch(/reviewer\.critical\.agent\s+Same as Normal/)
    expect(out).not.toContain('task.high.fallback ')
    expect((await cli(['set', 'task.high.agent', 'codex', '--space', p.name])).code).toBe(0)
    const after = (await cli(['show', '--space', p.name])).out
    expect(after).toMatch(/task\.high\.agent\s+Codex/)
    expect(after).toMatch(/task\.high\.fallback\s+off/)
    expect(after).toMatch(/task\.critical\.agent\s+Same as Normal/)
  })

  test('set takes Same as Normal and refuses off on a primary, and the message names the keys --apply-waiting takes', async () => {
    const { cli, p } = await space('pm-cli-set')
    const off = await cli(['set', 'task.high.agent', 'off', '--space', p.name])
    expect(off.code).toBe(1)
    expect(off.out).toContain('Pick Same as Normal or one of')
    expect((await cli(['set', 'task.high.agent', 'Same as Normal', '--space', p.name])).code).toBe(0)
    const odd = await cli(['set', 'task.high.agent', 'codex', '--space', p.name, '--apply-waiting'])
    expect(odd.code).toBe(0)
    const wrong = await cli(['set', 'review.rounds', '2', '--space', p.name, '--apply-waiting'])
    expect(wrong.code).toBe(1)
    expect(wrong.out).toContain('or the same keys of a priority (task.high.model…)')
  })

  test('--apply-waiting on a priority’s key moves that priority’s waiting tasks and leaves the others', async () => {
    const { cli, add, chain, task, p } = await space('pm-cli-apply')
    chain()
    const normal = await add('Normal')
    const crit = await add('Critical', '--priority=critical')
    const high = await add('High', '--priority=high')
    expect([normal, high, crit].map((id) => task(id).agent?.kind)).toEqual(['claude', 'claude', 'pi'])
    const r = await cli(['set', 'task.critical.agent', 'codex', '--space', p.name, '--apply-waiting'])
    expect(r.code).toBe(0)
    expect(r.out).toContain('1 waiting task')
    expect([normal, high, crit].map((id) => task(id).agent?.kind)).toEqual(['claude', 'claude', 'codex'])
    // the reviewer chain of a priority: its waiting tasks only
    const rv = await cli(['set', 'reviewer.critical.agent', 'claude', '--space', p.name, '--apply-waiting'])
    expect(rv.code).toBe(0)
    expect([normal, high, crit].map((id) => task(id).reviewer?.kind)).toEqual(['codex', 'codex', 'claude'])
  })
})
