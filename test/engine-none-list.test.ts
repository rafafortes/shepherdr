// A CLI whose list of available models is none (claude.models, codex.models, pi.models, opencode.models, agy.models = none)
// offers no model: where the engine chooses an agent (a first start, a takeover, a restart by hand, a relaunch of a gone agent, a
// hold that release looks at again) every entry on it is blocked, the model it names or its own default alike, with words that
// say the CLI offers no model. A task starts on the first entry of its chain on another CLI, is held (and named so) when none
// is, and a run that is working on the CLI keeps running. Each CLI has its own block.
import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setAccountsForTest } from '../server/live/cli-accounts.ts'
import { opencodeList, parseAgy, SCOPED_CLIS, setModels, setScope } from '../server/live/models.ts'
import { tmp } from './tmp.ts'
import { repo, until, world } from './engine-world.ts'

const m = (id: string, label = id) => ({ id, label, efforts: [] as string[] })

/** every CLI as this file lists it: pi's and OpenCode's and Antigravity's lists are the test's own, Claude Code's and Codex's the tables */
function lists() {
  setModels('pi', { models: [m('spark/qwen3'), m('spark/qwen3-other'), m('anthropic/claude-opus-5-5')], efforts: ['off', 'low'] })
  setModels('opencode', opencodeList([m('opencode/minimax-m3.1-flash-free'), m('opencode/zen-paid')]))
  setModels('agy', parseAgy(['Fetching models...', 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)', 'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)'].join('\n')))
}

/** pi's own settings folder, as the test has it: no enabledModels */
function piHome() {
  const dir = tmp('engine-none-pi')
  writeFileSync(join(dir, 'settings.json'), '{}')
  process.env.PI_CODING_AGENT_DIR = dir
}

/** per CLI: its name in Settings, a model of its list, and another CLI to be the backup (never itself) */
const CLIS = {
  claude: { name: 'Claude Code', model: 'claude-opus-5-5', other: 'Codex', otherKind: 'codex' },
  codex: { name: 'Codex', model: 'gpt-6-sol', other: 'Claude Code', otherKind: 'claude' },
  pi: { name: 'pi', model: 'spark/qwen3', other: 'Codex', otherKind: 'codex' },
  opencode: { name: 'OpenCode', model: 'opencode/minimax-m3.1-flash-free', other: 'Codex', otherKind: 'codex' },
  agy: { name: 'Antigravity', model: 'gemini-3.8-flash', other: 'Codex', otherKind: 'codex' },
} as const
type Kind = keyof typeof CLIS

const NO_MODELS = 'on a CLI that offers no model'

/** a fresh world: its spacing off, the CLIs all installed (so the backups are real), no caps, every list at all */
function fresh() {
  lists()
  piHome()
  const w = world()
  w.engine.tasks.splice(0)
  for (const k of ['machine.maxTasks', 'machine.startLoad', 'machine.startMemory', 'machine.startEvery', 'machine.startPressure']) w.settings.set(k, null)
  w.settings.set('machine.startEvery', '0')
  w.settings.set('machine.maxTasks', '10')
  w.engine.installed = () => true
  expect(w.settings.set('models.maxAtOnce', 'off', 'all').ok).toBe(true)
  for (const k of Object.keys(CLIS)) w.settings.set(`${k}.models`, 'all', 'all')
  return w
}
const none = (w: ReturnType<typeof world>, kind: Kind) => expect(w.settings.set(`${kind}.models`, 'none', 'all').ok).toBe(true)
/** no backup for a test that is about the primary alone */
const noBackup = (w: ReturnType<typeof world>) => expect(w.settings.set('task.fallback', 'off', 'machine').ok).toBe(true)

const kindOf = (w: ReturnType<typeof world>, key: string) => ([...w.started].reverse().find((s) => s.key === key) as { kind?: string } | undefined)?.kind
const startedOn = (w: ReturnType<typeof world>, id: string) => w.started.some((s) => s.key === `${id}/Agent`)
const startsOf = (w: ReturnType<typeof world>, key: string) => w.started.filter((s) => s.key === key).length
const cards = (w: ReturnType<typeof world>, key: string) => w.posted.filter((x) => x.key === key && x.card).map((x) => x.card?.text ?? '')

/** a task on this CLI (its own agent), with a model of its list or with none (the CLI's own default), added */
const add = (w: ReturnType<typeof world>, p: { name: string }, title: string, kind: Kind, model?: string, set?: Record<string, string>) =>
  w.engine.add({ project: p.name, title, desc: `Add ${title}.txt.`, by: 'test', agent: model ? { kind, model } : { kind }, ...(set ? { set } : {}) })

/** a task on this CLI that is started at once and reads its brief */
async function running(w: ReturnType<typeof world>, dir: string, name: string, title: string, kind: Kind, model?: string) {
  const p = await w.places.add(dir, name)
  const t = add(w, p, title, kind, model)
  await until(() => startedOn(w, t.id))
  if (model) w.records[`${t.id}/Agent`] = { ...w.records[`${t.id}/Agent`], model } as never
  w.brief(`${t.id}/Agent`)
  return { p, t, key: `${t.id}/Agent` }
}

afterEach(() => {
  for (const kind of SCOPED_CLIS) {
    setScope(kind, undefined)
    setModels(kind, undefined)
  }
  setAccountsForTest(undefined)
  delete process.env.PI_CODING_AGENT_DIR
})

for (const kind of Object.keys(CLIS) as Kind[]) {
  const c = CLIS[kind]
  describe(`${kind}.models = none blocks every start on ${c.name}`, () => {
    for (const [what, model] of [
      ['a model of its list', c.model],
      ['its own default', undefined],
    ] as const) {
      test(`a first start on ${what} takes the first backup on another CLI, and the chat says the CLI offers no model`, async () => {
        const w = fresh()
        expect(w.settings.set('task.fallback', c.other, 'machine').ok).toBe(true)
        none(w, kind)
        const dir = repo()
        const s = add(w, await w.places.add(dir, `none-first-${kind}-${model ? 'model' : 'default'}`), 'S1', kind, model)
        await until(() => startedOn(w, s.id))
        expect(kindOf(w, `${s.id}/Agent`)).toBe(c.otherKind)
        expect(s.onBackup).toMatchObject({ step: 1, kind: c.otherKind })
        expect(s.held).toBeUndefined()
        expect(cards(w, `${s.id}/Agent`)).toContain(`Started on ${c.other}: ${kind} offers no model (its available models list is none)`)
      })
    }

    test('with no backup it is held as blocked, named so, never waited for, and starts once the list takes the CLI in', async () => {
      const w = fresh()
      noBackup(w)
      none(w, kind)
      const dir = repo()
      const s = add(w, await w.places.add(dir, `none-held-${kind}`), 'H1', kind)
      expect(s.held?.why).toBe('blocked')
      expect(cards(w, `${s.id}/Agent`)).toContain(`waiting: every model it may use is ${NO_MODELS}: change its agent or the available models`)
      expect(w.engine.holdLine(s)).toBe(`Blocked: every model it may use is ${NO_MODELS}`)
      expect(w.engine.room(s)).toEqual({ why: 'blocked' })
      w.engine.release()
      w.engine.release()
      expect(s.held?.why).toBe('blocked')
      expect(startedOn(w, s.id)).toBe(false)
      // the list takes it in (any list that keeps a model of it, or all): release looks at the hold again
      expect(w.settings.set(`${kind}.models`, 'all', 'all').ok).toBe(true)
      w.engine.release()
      await until(() => startedOn(w, s.id))
      expect(s.held).toBeUndefined()
      expect(kindOf(w, `${s.id}/Agent`)).toBe(kind)
    })

    test('a restart by hand onto it is refused before anything stops, and a restart onto another CLI goes through', async () => {
      const w = fresh()
      noBackup(w)
      const dir = repo()
      const a = await running(w, dir, `none-restart-${kind}`, 'A1', c.otherKind as Kind, CLIS[c.otherKind as Kind].model)
      none(w, kind)
      const err = await w.engine.restart(a.t.id, { kind }).catch((e: Error) => e)
      expect((err as Error).message).toBe(`Not restarted: ${kind} offers no model (its available models list is none): change its agent or the available models in Settings → Models.`)
      expect(w.stopped).not.toContain(a.key)
      expect(startsOf(w, a.key)).toBe(1)
    })

    test('an agent that is gone is not started again on it: no failed start, and it starts once the list takes the CLI in', async () => {
      const w = fresh()
      noBackup(w)
      const dir = repo()
      const a = await running(w, dir, `none-resume-${kind}`, 'R1', kind, c.model)
      w.agentIs(a.key, 'gone')
      none(w, kind)
      const err = await w.engine.resume(a.t.id).catch((e: Error) => e)
      expect((err as Error).message).toBe(`Not started: ${kind} offers no model (its available models list is none): change its agent or the available models in Settings → Models.`)
      expect(startsOf(w, a.key)).toBe(1)
      expect(a.t.trouble).toBeUndefined()
      expect(w.settings.set(`${kind}.models`, 'all', 'all').ok).toBe(true)
      await w.engine.resume(a.t.id)
      expect(startsOf(w, a.key)).toBe(2)
    })

    test("a cut-off task's takeover skips a backup on it and takes the next one on another CLI", async () => {
      const w = fresh()
      const dir = repo()
      // primary on another CLI; Backup 1 is this one (its own default); Backup 2 is another CLI again
      const startKind = c.otherKind as Kind
      const a = await running(w, dir, `none-take-${kind}`, 'T1', startKind, CLIS[startKind].model)
      expect(w.settings.set('task.fallback', c.name, 'machine').ok).toBe(true)
      expect(w.settings.set('task.fallback2', c.other, 'machine').ok).toBe(true)
      none(w, kind)
      await w.engine.cantGoOn(a.t.id, 'out of allowance', false)
      expect(kindOf(w, a.key)).toBe(c.otherKind)
      expect(a.t.tookOver).toMatchObject({ to: c.otherKind, step: 2 })
    })

    test('a run on it keeps running: nothing is stopped, it still counts, and only a new start avoids it', async () => {
      const w = fresh()
      noBackup(w)
      const dir = repo()
      const a = await running(w, dir, `none-run-${kind}`, 'W1', kind)
      const before = w.started.length
      none(w, kind)
      w.engine.release()
      expect(w.stopped).toEqual([])
      expect(w.started.length).toBe(before)
      expect(w.engine.runs().some((r) => r.id === a.t.id)).toBe(true)
      const next = add(w, a.p, 'W2', kind)
      expect(next.held?.why).toBe('blocked')
    })
  })
}

describe('none is a CLI’s own: the others start as before', () => {
  test('a CLI set to none blocks only itself, and a list that only leaves a model out keeps its own words', async () => {
    const w = fresh()
    noBackup(w)
    none(w, 'codex')
    const dir = repo()
    const p = await w.places.add(dir, 'none-others')
    const ok = add(w, p, 'O1', 'claude', 'claude-opus-5-5')
    await until(() => startedOn(w, ok.id))
    expect(ok.held).toBeUndefined()
    // a list that leaves a model out is the earlier case: its words, not the CLI's
    expect(w.settings.set('codex.models', 'gpt-6.1-sol', 'all').ok).toBe(true)
    const left = add(w, p, 'O2', 'codex', 'gpt-6-sol')
    expect(left.held?.why).toBe('blocked')
    expect(w.engine.holdLine(left)).toBe('Blocked: every model it may use is not on the available models list')
  })
})
