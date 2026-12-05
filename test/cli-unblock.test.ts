// The caps stay the human's: `shepherdr set models.maxAtOnce` from a coordinator's chat or a task's agent is refused (the
// setting a screen's Unblock writes), with the words that say whose it is and where it is set; the human at a terminal sets it
// as before. The engine's own precedence for a model given its own entry under a blocked CLI is in choose.test.ts.
import { afterAll, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('cli-unblock')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
process.env.SHEPHERDR_OPENCODE_DB = join(process.env.SHEPHERDR_HOME, 'no-opencode.db')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { Worktrees } = await import('../server/live/engine/worktrees.ts')
const { fakeHerdr } = await import('./fake-herdr.ts')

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

/** a space, and a task in it, whose agent's chat is the one that may not write the caps */
async function space(name: string) {
  const dir = tmp('cli-unblock-repo')
  run(REPO, dir)
  const p = await src.places.add(dir, name)
  const place = placeId.space(p.name)
  const cli = async (args: string[], chat?: string) => src.cli(args, chat === undefined ? {} : { chat })
  const add = async (title: string) => {
    const out = (await cli(['task', 'add', title, '--desc', 'Add a file.'], place)).out
    const id = out.match(/([A-Z]+-\d+)/)?.[1]
    if (!id) throw new Error(`no task id in ${out}`)
    return id
  }
  return { name: p.name, place, cli, add }
}

describe('the caps are the human’s: a coordinator and a task’s agent never write them', () => {
  test("a coordinator's chat is refused the Unblock's write, and told where it is set", async () => {
    const s = await space('unblock')
    const r = await s.cli(['set', 'models.maxAtOnce', 'claude/claude-haiku-5-5=1'], s.place)
    expect(r.code).toBe(1)
    expect(r.out).toContain("models.maxAtOnce is the human's")
    expect(r.out).toContain('Tell the human what you would change and why')
    // nothing was written
    expect(src.settings.get('models.maxAtOnce')).toBe('off')
  })

  test("a task's agent is refused too, and so is the home space's coordinator", async () => {
    const s = await space('unblock-agent')
    const id = await s.add('Plain')
    for (const chat of [`${id}/Agent`, placeId.home()]) {
      const r = await s.cli(['set', 'models.maxAtOnce', 'claude=1'], chat)
      expect(r.code).toBe(1)
      expect(r.out).toContain("is the human's")
    }
    expect(src.settings.get('models.maxAtOnce')).toBe('off')
  })

  test('the human at a terminal writes it at every level (what a screen’s Unblock writes through the setting action)', async () => {
    const s = await space('unblock-human')
    expect((await s.cli(['set', 'models.maxAtOnce', 'claude=0, claude/claude-haiku-5-5=1', '--machine'])).out).toContain('claude/claude-haiku-5-5=1')
    expect(src.settings.pick('models.maxAtOnce', 'machine').value).toBe('claude=0, claude/claude-haiku-5-5=1')
    // and the engine reads the model's own entry over the CLI's 0: Haiku starts there
    expect(src.engine.blockedKey(s.name, 'claude/claude-haiku-5-5')).toBe(false)
    expect(src.engine.blockedKey(s.name, 'claude/claude-opus-5-5')).toBe(true)
    expect((await s.cli(['unset', 'models.maxAtOnce', '--machine'])).out).toContain('is unset')
  })
})
