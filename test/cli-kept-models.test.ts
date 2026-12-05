// models.minPriority at the commands (cli-commands.ts): a coordinator's task add that names a model kept for a level above the
// task's is refused with the reason (a coordinator gives a task no priority of its own), the human's task add runs on it with a
// warning that says so, and the setting itself is the human's: a coordinator's chat never sets it, and a bad text is refused.
import { afterAll, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('cli-kept')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
process.env.SHEPHERDR_OPENCODE_DB = join(process.env.SHEPHERDR_HOME, 'no-opencode.db')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { Worktrees } = await import('../server/live/engine/worktrees.ts')
const { fakeHerdr } = await import('./fake-herdr.ts')
const { MIN_PRIORITY_KEY } = await import('../shared/kept-models.ts')
const { humanOnlyKey, OPENROUTER_LIST_KEY } = await import('../shared/priority-keys.ts')
const { TIERS_DEFAULT, TIERS_KEY } = await import('../shared/model-tiers.ts')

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
const SPARK = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'

/** a space with a coordinator's place, and the commands run from it or from the human's terminal */
async function space(name: string) {
  const dir = tmp('cli-kept-repo')
  run(REPO, dir)
  const p = await src.places.add(dir, name)
  const place = placeId.space(p.name)
  const cli = async (args: string[], chat?: string) => src.cli(args, chat === undefined ? {} : { chat })
  return { p, place, cli }
}

describe('models.minPriority: the setting', () => {
  test('reads its text at each level and refuses a bad one, with the words of the rule', () => {
    expect(src.settings.set('models.minPriority', 'pi.anthropic=normal', 'all')).toMatchObject({ ok: false, error: expect.stringContaining('needs a level, high or critical') })
    expect(src.settings.set(MIN_PRIORITY_KEY, 'claude=high, claude=critical', 'all')).toMatchObject({ ok: false, error: expect.stringContaining('is set twice') })
    expect(src.settings.set(MIN_PRIORITY_KEY, 'Claude/Claude-Haiku-5-5=High', 'all').ok).toBe(true)
    expect(src.settings.get(MIN_PRIORITY_KEY)).toBe('claude/claude-haiku-5-5=high')
    expect(src.settings.set(MIN_PRIORITY_KEY, 'pi.anthropic=critical', 'machine').ok).toBe(true)
    expect(src.settings.set(MIN_PRIORITY_KEY, 'off', 'all').ok).toBe(true)
    expect(src.settings.set(MIN_PRIORITY_KEY, null, 'machine').ok).toBe(true)
    expect(src.settings.get(MIN_PRIORITY_KEY)).toBe('off')
  })

  test('the human’s to set: a coordinator’s chat never sets or unsets it', async () => {
    expect(humanOnlyKey(MIN_PRIORITY_KEY)).toBe(true)
    const s = await space('kept-setting')
    const r = await s.cli(['set', MIN_PRIORITY_KEY, 'claude=high'], s.place).catch((e: Error) => ({ out: e.message, code: 1 }))
    expect(r.code).not.toBe(0)
    expect(r.out).toMatch(/coordinator|human|Settings/)
    expect(src.settings.get(MIN_PRIORITY_KEY)).toBe('off')
  })

  test('the tiers are the human’s to set too: a coordinator’s chat never sets them', async () => {
    expect(humanOnlyKey(TIERS_KEY)).toBe(true)
    const s = await space('tiers-setting')
    const r = await s.cli(['set', TIERS_KEY, 'pi=local'], s.place).catch((e: Error) => ({ out: e.message, code: 1 }))
    expect(r.code).not.toBe(0)
    expect(r.out).toMatch(/coordinator|human|Settings/)
    expect(src.settings.get(TIERS_KEY)).toBe(TIERS_DEFAULT)
  })

  test("the OpenRouter list for pi is the human's to set too: a coordinator's chat never turns it on", async () => {
    expect(humanOnlyKey(OPENROUTER_LIST_KEY)).toBe(true)
    const s = await space('openrouter-setting')
    const r = await s.cli(['set', OPENROUTER_LIST_KEY, 'on'], s.place).catch((e: Error) => ({ out: e.message, code: 1 }))
    expect(r.code).not.toBe(0)
    expect(r.out).toMatch(/coordinator|human|Settings/)
    expect(src.settings.get(OPENROUTER_LIST_KEY)).toBe('off')
  })
})

describe('models.minPriority: a task add that names a kept model', () => {
  test('a coordinator naming a kept model for a normal task is refused, with the reason and nothing added', async () => {
    expect(src.settings.set(MIN_PRIORITY_KEY, `pi.spark=high`, 'all').ok).toBe(true)
    const s = await space('kept-refuse')
    const before = src.engine.tasks.length
    const r = await s.cli(['task', 'add', 'Refused', '--desc', 'Add a file.', '--agent', 'pi', '--model', SPARK], s.place).catch((e: Error) => ({ out: e.message, code: 1 }))
    expect(r.code).not.toBe(0)
    expect(r.out).toContain('Not added:')
    expect(r.out).toContain('is kept for high priority and above')
    expect(src.engine.tasks.length).toBe(before)
  })

  test('the human’s task add runs on the kept model, and says so in its answer', async () => {
    const s = await space('kept-human-add')
    const r = await s.cli(['task', 'add', 'Human', '--desc', 'Add a file.', '--space', s.p.name, '--agent', 'pi', '--model', SPARK], undefined)
    expect(r.out).toContain('is kept for high priority and above: this task runs on it anyway, as you chose.')
    expect(src.engine.tasks.some((t) => t.title === 'Human')).toBe(true)
  })

  test('a coordinator’s own agent is fine when only a backup of Settings is kept: the backup is skipped, and the answer says so', async () => {
    expect(src.settings.set(MIN_PRIORITY_KEY, 'codex=high', 'all').ok).toBe(true)
    const s = await space('kept-backup-add')
    const r = await s.cli(['task', 'add', 'Backup', '--desc', 'Add a file.', '--agent', 'pi', '--model', SPARK], s.place).catch((e: Error) => ({ out: e.message, code: 1 }))
    expect(r.out).not.toContain('Not added:')
    expect(r.out).toContain('is kept for high priority and above')
    expect(r.out).toContain('skips it, as the rule says')
    expect(src.settings.set(MIN_PRIORITY_KEY, 'pi.spark=high', 'all').ok).toBe(true)
  })

  test('a coordinator naming a kept model for a high task is not refused by the rule (its own limit still applies)', async () => {
    const s = await space('kept-high-add')
    const r = await s.cli(['task', 'add', 'Hi', '--desc', 'Add a file.', '--priority=high', '--agent', 'pi', '--model', SPARK], s.place).catch((e: Error) => ({ out: e.message, code: 1 }))
    expect(r.out).not.toContain('Not added:')
  })
})
