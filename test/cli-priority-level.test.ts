// A task's priority level from the command line: `task priority <id> <normal|high|critical> [--why …]` (a coordinator
// says why, the human is never asked, a task's agent is refused), `task add --priority=<level>` beside the bare
// `--priority` (first in line, as before), `task show` and `task list --json`. polylog-bridge's fields and lines stay.
import { afterAll, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('cli-level')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
process.env.SHEPHERDR_OPENCODE_DB = join(process.env.SHEPHERDR_HOME, 'no-opencode.db')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { Worktrees } = await import('../server/live/engine/worktrees.ts')
const { fakeHerdr } = await import('./fake-herdr.ts')
const { HELP, parseArgs } = await import('../server/live/args.ts')
const { helpVerbs } = await import('../scripts/checks/docs.ts')
const { taskAddArgs } = await import('../server/live/cli-commands.ts')
const { readBrief } = await import('../shared/brief.ts')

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
  const dir = tmp('cli-level-repo')
  run(REPO, dir)
  const p = await src.places.add(dir, name)
  const place = placeId.space(p.name)
  const cli = async (args: string[], chat?: string) => src.cli(args, chat === undefined ? {} : { chat })
  const add = async (title: string, ...more: string[]) => idOf((await cli(['task', 'add', title, '--desc', 'Add a file.', ...more], place)).out)
  return { p, place, cli, add, task: (id: string) => must(src.engine.task(id)) }
}

const engine = src.engine as unknown as { machine?: () => { busy?: string; herdr: boolean } }
const was = engine.machine
engine.machine = () => ({ herdr: false })
afterAll(() => {
  engine.machine = was
})

describe('task priority <id> <level>', () => {
  test('the human sets a level with no reason: the answer, the log and the same level again', async () => {
    const { cli, add, task } = await space('lvl-human')
    const id = await add('Plain')
    const high = await cli(['task', 'priority', id, 'high'])
    expect(high.code).toBe(0)
    // a task that has not started says what it will run on: Settings name no chain for the level, so it is Normal's
    expect(high.out.trim()).toBe(`${id}'s priority is high now (it was normal). It will run on Claude Code and its reviewer will be Codex.`)
    expect(task(id).priorityLevel).toBe('high')
    expect(task(id).priorityLog).toEqual([{ at: expect.any(Number), by: 'the human', from: 'normal', to: 'high' }])
    // the level is a key of its own: the older mark is untouched, and a level is written in any case
    expect(task(id).priority).toBeUndefined()
    expect((await cli(['task', 'priority', id, 'HIGH'])).out.trim()).toBe(`${id}'s priority is high already.`)
    expect((await cli(['task', 'priority', id, 'normal'])).out.trim()).toStartWith(`${id}'s priority is normal now (it was high).`)
    expect(task(id)).not.toHaveProperty('priorityLevel')
    expect((await cli(['task', 'priority', id, 'normal'])).out.trim()).toBe(`${id}'s priority is normal already.`)
  })

  test('critical says it is first in line as well, and what still holds it; lowering it says where it goes back to', async () => {
    const { cli, add, task } = await space('lvl-critical')
    const after = await add('First')
    const id = await add('Second', '--after', after)
    const crit = (await cli(['task', 'priority', id, 'critical'])).out.trim()
    expect(crit).toStartWith(`${id}'s priority is critical now (it was normal). Critical is first in line as well: it starts at the next free slot, past the machine's load`)
    expect(crit).toContain(`once ${after} is done. It will run on Claude Code`)
    expect((await cli(['task', 'priority', id, 'high'])).out.trim()).toStartWith(`${id}'s priority is high now (it was critical). It is back in line by its age. It will run on`)
    // marked first in line too: the level never takes the mark away
    await cli(['task', 'priority', id])
    await cli(['task', 'priority', id, 'critical'])
    expect((await cli(['task', 'priority', id, 'normal'])).out).toContain(`It stays first in line, as it was marked: shepherdr task priority ${id} off puts it back in line by its age.`)
    expect(task(id)).toMatchObject({ priority: true })
    // off ends the mark; on a critical task the level keeps it first in line, and says so
    await cli(['task', 'priority', id, 'critical'])
    expect((await cli(['task', 'priority', id, 'off'])).out.trim()).toBe(
      `${id} is no longer marked first in line, but it is critical, which is first in line as well: shepherdr task priority ${id} high (or normal) puts it back in line by its age.`,
    )
    expect(task(id)).toMatchObject({ priorityLevel: 'critical' })
    expect(task(id).priority).toBeUndefined()
  })

  test('the bare form and off are what they were; a word that is no level and no off is refused, not taken for first in line', async () => {
    const { cli, add, task } = await space('lvl-bare')
    const id = await add('Plain')
    expect((await cli(['task', 'priority', id])).out).toContain(`${id} is first in line: it starts at the next free slot, past the machine's load, pressure and spacing`)
    expect(task(id).priority).toBe(true)
    expect(task(id)).not.toHaveProperty('priorityLog')
    expect((await cli(['task', 'priority', id, 'off'])).out.trim()).toBe(`${id} is back in line by its age.`)
    for (const word of ['No', 'none']) expect((await cli(['task', 'priority', id, word])).out.trim()).toBe(`${id} is back in line by its age.`)
    const odd = await cli(['task', 'priority', id, 'urgent'])
    expect(odd.code).toBe(1)
    expect(odd.out).toContain('shepherdr task priority <id> [off], or shepherdr task priority <id> <normal|high|critical> [--why "<the reason>"]: not "urgent"')
    expect(task(id).priority).toBeUndefined()
    // a Done task is refused, as it is for the mark
    task(id).closed = true
    expect((await cli(['task', 'priority', id, 'high'])).out).toContain(`${id} is Done already`)
    expect((await cli(['task', 'priority', 'NOPE-1', 'high'])).out).toContain('No task NOPE-1')
  })

  test('a coordinator must say why, with --why: refused without it, and its name and reason are in the log; the bare form needs none', async () => {
    const { cli, add, task, place } = await space('lvl-coord')
    const id = await add('Plain')
    for (const args of [
      ['task', 'priority', id, 'high'],
      ['task', 'priority', id, 'high', '--why='],
      ['task', 'priority', id, 'high', '--why', '  '],
    ]) {
      const r = await cli(args, place)
      expect(r.code).toBe(1)
      expect(r.out).toContain(`Say why: shepherdr task priority ${id} high --why "<the reason>"`)
    }
    // --why with no words after it
    const bare = await cli(['task', 'priority', id, 'high', '--why'], place)
    expect(bare.code).toBe(1)
    expect(bare.out).toContain('--why needs the reason, in words')
    expect(task(id)).not.toHaveProperty('priorityLevel')
    const ok = await cli(['task', 'priority', id, 'critical', '--why', 'main is red and three tasks wait'], place)
    expect(ok.code).toBe(0)
    expect(task(id).priorityLog).toEqual([{ at: expect.any(Number), by: 'lvl-coord coordinator', from: 'normal', to: 'critical', why: 'main is red and three tasks wait' }])
    // the human may give a reason too, and is never asked
    await cli(['task', 'priority', id, 'high', '--why', 'it can wait a little'])
    expect(task(id).priorityLog?.at(-1)).toMatchObject({ by: 'the human', to: 'high', why: 'it can wait a little' })
    // the mark, bare or off, is a coordinator's with no reason
    expect((await cli(['task', 'priority', id], place)).code).toBe(0)
    expect((await cli(['task', 'priority', id, 'off'], place)).code).toBe(0)
  })

  test("a task's own agent is refused, for every form", async () => {
    const { cli, add, task } = await space('lvl-agent')
    const id = await add('Plain')
    const own = `${id}/Agent`
    for (const args of [
      ['task', 'priority', id],
      ['task', 'priority', id, 'off'],
      ['task', 'priority', id, 'critical', '--why', 'it said so'],
    ]) {
      const r = await cli(args, own)
      expect(r.code).toBe(1)
      expect(r.out).toContain("A task's agent doesn't set priorities")
    }
    const added = await cli(['task', 'add', 'Spawn', '--desc', 'Add a file.', '--priority=critical'], own)
    expect(added.code).toBe(1)
    expect(added.out).toContain("A task's agent doesn't set priorities")
    expect(task(id).priority).toBeUndefined()
    expect(task(id)).not.toHaveProperty('priorityLevel')
  })

  test('--now parses wherever it stands and moves nothing yet: the answer says so, and nothing is stored for it', async () => {
    const { cli, add, task } = await space('lvl-now')
    const id = await add('Plain')
    const r = await cli(['task', 'priority', id, 'high', '--now'])
    expect(r.out.trim()).toBe(`${id}'s priority is high now (it was normal). It will run on Claude Code and its reviewer will be Codex. --now has no running agent to move: it has not started.`)
    // before the level, a bare --now does not eat it as its value
    expect((await cli(['task', 'priority', id, '--now', 'critical'])).out).toContain(`${id}'s priority is critical now (it was high).`)
    expect(Object.keys(task(id)).filter((k) => /now/i.test(k))).toEqual([])
    expect(parseArgs(['task', 'priority', id, '--now', 'high']).flags.has('now')).toBe(true)
  })
})

describe('task add --priority', () => {
  test('the bare flag is first in line and nothing more, and a word after it is the title’s, never a level', async () => {
    const { cli, task, place } = await space('lvl-add-bare')
    const out = (await cli(['task', 'add', 'Fix main', '--desc', 'y', '--priority', 'critical'], place)).out
    expect(out).toStartWith('Added ')
    const t = task(idOf(out))
    expect(t.priority).toBe(true)
    expect(t).not.toHaveProperty('priorityLevel')
    expect(t).not.toHaveProperty('priorityLog')
    expect(t.title).toBe('Fix main')
    expect(out).not.toContain('Its priority is')
  })

  test('=<level> sets the level with who and why, the answer says it, and a coordinator is not forced to say why', async () => {
    const { cli, task, place } = await space('lvl-add-level')
    const high = await cli(['task', 'add', 'High one', '--desc', 'y', '--priority=high', '--why', 'a customer waits'], place)
    expect(high.code).toBe(0)
    expect(high.out).toMatch(/^Added [A-Z]+-\d+: High one, held: /)
    expect(high.out.trim()).toEndWith('Its priority is high.')
    const t = task(idOf(high.out))
    expect([t.priorityLevel, t.priority]).toEqual(['high', undefined])
    expect(t.priorityLog).toEqual([{ at: expect.any(Number), by: 'lvl-add-level coordinator', from: 'normal', to: 'high', why: 'a customer waits' }])
    const crit = await cli(['task', 'add', 'Critical one', '--desc', 'y', '--priority=CRITICAL', '--space', place])
    expect(crit.out.trim()).toEndWith('Its priority is critical, which is first in line as well.')
    expect(task(idOf(crit.out)).priorityLog?.[0]).toMatchObject({ by: 'the human', to: 'critical' })
    expect(task(idOf(crit.out)).priorityLog?.[0]).not.toHaveProperty('why')
    // both together: the mark and the level
    const both = task(idOf((await cli(['task', 'add', 'Both', '--desc', 'y', '--priority', '--priority=high'], place)).out))
    expect([both.priority, both.priorityLevel]).toEqual([true, 'high'])
    // normal is a normal task: nothing written, and the answer says nothing of it
    const normal = await cli(['task', 'add', 'Normal', '--desc', 'y', '--priority=normal'], place)
    expect(normal.out).not.toContain('Its priority is')
    expect(Object.keys(task(idOf(normal.out))).filter((k) => k.startsWith('priority'))).toEqual([])
  })

  test('every way a task waits says its level at the end; a normal task answers as it always did', async () => {
    const { cli, add, place } = await space('lvl-add-ways')
    const first = await add('First')
    const said = (r: { out: string }) => r.out.trim()
    expect(said(await cli(['task', 'add', 'Later', '--desc', 'y', '--later', '--priority=high'], place))).toEndWith('Its priority is high.')
    expect(said(await cli(['task', 'add', 'Queued', '--desc', 'y', '--after', first, '--priority=high'], place))).toEndWith('Its priority is high.')
    expect(said(await cli(['task', 'add', 'Timed', '--desc', 'y', '--in', '6h', '--priority=critical'], place))).toEndWith('Its priority is critical, which is first in line as well.')
    // the words a bridge reads: Added <ID>: …, with only --brief and --space (and --set), a normal task
    const bridge = await cli(['task', 'add', 'From the bridge', '--brief', 'Do it.', '--space', place, '--set', 'review.rounds=1'], place)
    expect(bridge.code).toBe(0)
    expect(bridge.out).toMatch(/^Added [A-Z]+-\d+: From the bridge, held: /)
    expect(bridge.out).not.toContain('priority')
  })

  test('a level that is none, --why with no level, and a --why with no words are refused before anything is added', async () => {
    const { cli, place } = await space('lvl-add-refused')
    const count = () => src.engine.tasks.filter((t) => t.project === place).length
    for (const [args, says] of [
      [['--priority=urgent'], '--priority=urgent is not a priority: normal, high or critical (--priority alone puts the task first in line)'],
      [['--priority='], '--priority= is not a priority'],
      [['--why', 'because'], '--why goes with --priority=high or --priority=critical'],
      [['--priority=high', '--why'], '--why needs a value'],
    ] as const) {
      const r = await cli(['task', 'add', 'Refused', '--desc', 'y', ...args], place)
      expect(r.code).toBe(1)
      expect(r.out).toContain(says)
    }
    expect(count()).toBe(0)
    expect((await cli(['task', 'add', 'Refused', '--desc', 'y', '--bogus', 'x'], place)).out).toContain('--priority, --why, --set')
  })

  test("a task added for another machine's space carries its level as --priority=<level>, so the next word is not left over", () => {
    const parsed = parseArgs(['task', 'add', 'Remote', '--desc', 'y', '--priority=high', '--why', 'it blocks', '--priority', '--space', 'here'])
    expect(taskAddArgs(parsed.words.slice(2), parsed, 'there')).toEqual(['task', 'add', 'Remote', '--desc', 'y', '--priority=high', '--why', 'it blocks', '--space', 'there', '--priority'])
    // what the other machine reads back is the same level, the same reason and the bare mark
    const back = parseArgs(taskAddArgs(parsed.words.slice(2), parsed).slice(2))
    expect([back.opts.priority, back.opts.why, back.flags.has('priority')]).toEqual([['high'], ['it blocks'], true])
  })
})

describe('what task show and task list say', () => {
  test('show prints the level and its log, text and --json; a normal task shows neither', async () => {
    const { cli, add, task, place } = await space('lvl-show')
    const id = await add('Plain')
    const plain = (await cli(['task', 'show', id])).out
    expect(plain).not.toContain('Priority')
    expect(JSON.parse((await cli(['task', 'show', id, '--json'])).out)).not.toHaveProperty('priorityLevel')
    expect(JSON.parse((await cli(['task', 'show', id, '--json'])).out)).not.toHaveProperty('priorityLog')
    await cli(['task', 'priority', id, 'high', '--why', 'a customer waits'], place)
    await cli(['task', 'priority', id, 'critical', '--why', 'main is red'], place)
    await cli(['task', 'priority', id, 'high'])
    const text = (await cli(['task', 'show', id])).out
    expect(text).toContain('Priority: high\n')
    expect(text).toContain('Priority log:\n')
    expect(text).toMatch(/\n {2}(Today|Tomorrow|\w{3} \d+|[A-Z][a-z]{2} \d+) [\d:]+ · lvl-show coordinator · normal → high · a customer waits\n/)
    expect(text).toMatch(/ · lvl-show coordinator · high → critical · main is red\n/)
    expect(text).toMatch(/ · the human · critical → high\n/)
    expect((await cli(['task', 'priority', id, 'critical'])).code).toBe(0)
    expect((await cli(['task', 'show', id])).out).toContain('Priority: critical (first in line as well)\n')
    // the fields a bridge reads, and the new keys beside them
    const json = JSON.parse((await cli(['task', 'show', id, '--json'])).out)
    expect(json).toMatchObject({ id, desc: expect.any(String), status: expect.any(String), priorityLevel: 'critical' })
    expect(json.priorityLog.map((c: { from: string; to: string }) => `${c.from}>${c.to}`)).toEqual(['normal>high', 'high>critical', 'critical>high', 'high>critical'])
    expect(json.priorityLog[0]).toMatchObject({ by: 'lvl-show coordinator', why: 'a customer waits', at: expect.any(Number) })
    // a task that has not started has its brief's Priority line written again at each change, with who set it (and why)
    expect(readBrief(task(id).desc)?.lines.find((l) => l.label === 'Priority')?.text).toStartWith('critical, set by the human')
  })

  test('list --json gains priorityLevel for the tasks that are not normal, and keeps its other fields; the text list is as it was', async () => {
    const { cli, add } = await space('lvl-list')
    const plain = await add('Plain')
    const high = await add('Raised')
    await cli(['task', 'priority', high, 'high'])
    const rows = JSON.parse((await cli(['task', 'list', '--json'])).out) as Record<string, unknown>[]
    const of = (id: string) => must(rows.find((r) => r.id === id))
    expect(of(plain)).not.toHaveProperty('priorityLevel')
    expect(of(high)).toMatchObject({ id: high, title: 'Raised', status: expect.any(String), priorityLevel: 'high' })
    expect(of(high)).toHaveProperty('sub')
    expect(Object.keys(of(plain)).sort()).toEqual(['archived', 'id', 'pinned', 'status', 'sub', 'title'].filter((k) => k in of(plain)).sort())
    const text = (await cli(['task', 'list'])).out
    expect(text).toContain(`${high.padEnd(8)} `)
    expect(text).not.toContain('high priority')
  })
})

describe('the help', () => {
  test('lists the level forms for task add and task priority, and the docs check still knows the verb', () => {
    expect(HELP).toContain('shepherdr task priority <id> <normal|high|critical> [--why "<reason>"]')
    expect(HELP).toContain('[--priority[=high|critical] [--why "<reason>"]]')
    expect(HELP).toContain('shepherdr task priority <id> [off]')
    expect(helpVerbs().commands.get('task priority')).toEqual({ takesArg: true })
    expect(helpVerbs().commands.get('task add')).toEqual({ takesArg: true })
  })
})
