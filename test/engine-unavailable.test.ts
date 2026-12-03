// A model that is not on its CLI's list of available models (claude.models, codex.models, pi.models, opencode.models,
// agy.models) is blocked like a model at 0 where the engine chooses an agent: a first start, a takeover, a restart by hand,
// a relaunch of a gone agent, a hold that release looks at again, a review round. A task starts on the first model of its
// chain that is available, is held (and named so) when none is, and a run that is working on a model that leaves the list
// keeps running. Each CLI has its own block; the CLI's own older models and pi's models outside its enabledModels are
// never blocked by it.
import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setAccountsForTest } from '../server/live/cli-accounts.ts'
import { opencodeList, parseAgy, SCOPED_CLIS, setModels, setScope } from '../server/live/models.ts'
import { tmp } from './tmp.ts'
import { repo, until, world } from './engine-world.ts'

const m = (id: string, label = id) => ({ id, label, efforts: [] as string[] })

/** every CLI as this file lists it: pi's and OpenCode's and Antigravity's lists are the test's own, Claude Code's and
 *  Codex's the tables */
function lists() {
  setModels('pi', { models: [m('spark/qwen3'), m('spark/qwen3-other'), m('anthropic/claude-opus-5-5')], efforts: ['off', 'low'] })
  setModels('opencode', opencodeList([m('opencode/minimax-m3.1-flash-free'), m('opencode/zen-paid')]))
  setModels('agy', parseAgy(['Fetching models...', 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)', 'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)'].join('\n')))
}

/** pi's own settings folder, as the test has it: no enabledModels unless given */
function piHome(enabled?: string[]) {
  const dir = tmp('engine-unavailable-pi')
  if (enabled) writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledModels: enabled }))
  process.env.PI_CODING_AGENT_DIR = dir
}

/** per CLI: its name in Settings, the model its list keeps and the one it leaves out, the patterns that say so, and another CLI
 *  to be the backup (never itself) */
const CLIS = {
  claude: { name: 'Claude Code', kept: 'claude-opus-5-5', left: 'claude-haiku-5-5', patterns: 'claude-opus-*', other: 'Codex', otherKind: 'codex' },
  codex: { name: 'Codex', kept: 'gpt-6.1-sol', left: 'gpt-6-sol', patterns: 'gpt-6.1-sol', other: 'Claude Code', otherKind: 'claude' },
  pi: { name: 'pi', kept: 'spark/qwen3', left: 'spark/qwen3-other', patterns: 'spark/qwen3', other: 'Codex', otherKind: 'codex' },
  opencode: { name: 'OpenCode', kept: 'opencode/minimax-m3.1-flash-free', left: 'opencode/zen-paid', patterns: '*-free', other: 'Codex', otherKind: 'codex' },
  agy: { name: 'Antigravity', kept: 'gemini-3.8-flash', left: 'gemini-4-hydrogen', patterns: 'gemini-3.8-*', other: 'Codex', otherKind: 'codex' },
} as const
type Kind = keyof typeof CLIS

const NOT_LISTED = 'is not on the available models list'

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
const exclude = (w: ReturnType<typeof world>, kind: Kind) => expect(w.settings.set(`${kind}.models`, CLIS[kind].patterns, 'all').ok).toBe(true)
/** no backup for a test that is about the primary alone */
const noBackup = (w: ReturnType<typeof world>) => expect(w.settings.set('task.fallback', 'off', 'machine').ok).toBe(true)

const kindOf = (w: ReturnType<typeof world>, key: string) => ([...w.started].reverse().find((s) => s.key === key) as { kind?: string } | undefined)?.kind
const startedOn = (w: ReturnType<typeof world>, id: string) => w.started.some((s) => s.key === `${id}/Agent`)
const startsOf = (w: ReturnType<typeof world>, key: string) => w.started.filter((s) => s.key === key).length
const cards = (w: ReturnType<typeof world>, key: string) => w.posted.filter((x) => x.key === key && x.card).map((x) => x.card?.text ?? '')

/** a task on this CLI's model (its own agent), added: it starts or is held as the list says */
const add = (w: ReturnType<typeof world>, p: { name: string }, title: string, kind: Kind, model: string, set?: Record<string, string>) =>
  w.engine.add({ project: p.name, title, desc: `Add ${title}.txt.`, by: 'test', agent: { kind, model }, ...(set ? { set } : {}) })

/** a task on this CLI's model that is started at once and reads its brief */
async function running(w: ReturnType<typeof world>, dir: string, name: string, title: string, kind: Kind, model: string, set?: Record<string, string>) {
  const p = await w.places.add(dir, name)
  const t = add(w, p, title, kind, model, set)
  await until(() => startedOn(w, t.id))
  w.records[`${t.id}/Agent`] = { ...w.records[`${t.id}/Agent`], model } as never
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
  describe(`${kind}.models blocks a model its list leaves out`, () => {
    test('a first start on it takes the first backup that is available, and the chat says why', async () => {
      const w = fresh()
      // Backup 1 on another CLI (a backup on the primary's own CLI follows the primary's model, which the list leaves out)
      expect(w.settings.set('task.fallback', c.other, 'machine').ok).toBe(true)
      exclude(w, kind)
      const dir = repo()
      const s = add(w, await w.places.add(dir, `un-first-${kind}`), 'S1', kind, c.left)
      await until(() => startedOn(w, s.id))
      expect(kindOf(w, `${s.id}/Agent`)).toBe(c.otherKind)
      expect(s.onBackup).toMatchObject({ step: 1, kind: c.otherKind })
      expect(s.held).toBeUndefined()
      expect(cards(w, `${s.id}/Agent`).some((x) => x.startsWith(`Started on ${c.other}: `) && x.endsWith(NOT_LISTED))).toBe(true)
    })

    test('a start on a model the list keeps is the primary, with no card and no mark', async () => {
      const w = fresh()
      exclude(w, kind)
      const dir = repo()
      const s = add(w, await w.places.add(dir, `un-kept-${kind}`), 'K1', kind, c.kept)
      await until(() => startedOn(w, s.id))
      expect(kindOf(w, `${s.id}/Agent`)).toBe(kind)
      expect(s.onBackup).toBeUndefined()
      expect(cards(w, `${s.id}/Agent`).filter((x) => x.startsWith('Started on'))).toEqual([])
    })

    test('with no backup it is held as blocked, named so, never waited for, and starts once the model is on the list', async () => {
      const w = fresh()
      noBackup(w)
      exclude(w, kind)
      const dir = repo()
      const s = add(w, await w.places.add(dir, `un-held-${kind}`), 'H1', kind, c.left)
      expect(s.held?.why).toBe('blocked')
      expect(cards(w, `${s.id}/Agent`)).toContain('waiting: every model it may use is not on the available models list: change its agent or the available models')
      expect(w.engine.holdLine(s)).toBe('Blocked: every model it may use is not on the available models list')
      expect(w.engine.room(s)).toEqual({ why: 'blocked' })
      expect(w.engine.waitingFor(s)).toHaveLength(1)
      w.engine.release()
      w.engine.release()
      expect(s.held?.why).toBe('blocked')
      expect(startedOn(w, s.id)).toBe(false)
      // the list takes it in: release looks at the hold again
      expect(w.settings.set(`${kind}.models`, 'all', 'all').ok).toBe(true)
      w.engine.release()
      await until(() => startedOn(w, s.id))
      expect(s.held).toBeUndefined()
      expect(kindOf(w, `${s.id}/Agent`)).toBe(kind)
    })

    test('a restart by hand onto it is refused before anything stops; a restart onto a model the list keeps goes through', async () => {
      const w = fresh()
      noBackup(w)
      const dir = repo()
      const a = await running(w, dir, `un-restart-${kind}`, 'A1', kind, c.kept)
      exclude(w, kind)
      const err = await w.engine.restart(a.t.id, { kind, model: c.left }).catch((e: Error) => e)
      expect((err as Error).message).toMatch(new RegExp(`^Not restarted: .* ${NOT_LISTED}: change its agent or the available models in Settings → Models\\.$`))
      expect(w.stopped).not.toContain(a.key)
      expect(startsOf(w, a.key)).toBe(1)
      await w.engine.restart(a.t.id, { kind, model: c.kept })
      expect(startsOf(w, a.key)).toBe(2)
    })

    test('an agent that is gone is not started again on it: no failed start, and it starts once the model is on the list', async () => {
      const w = fresh()
      noBackup(w)
      const dir = repo()
      const a = await running(w, dir, `un-resume-${kind}`, 'R1', kind, c.left)
      w.agentIs(a.key, 'gone')
      exclude(w, kind)
      const err = await w.engine.resume(a.t.id).catch((e: Error) => e)
      expect((err as Error).message).toMatch(new RegExp(`^Not started: .* ${NOT_LISTED}: change its agent or the available models in Settings → Models\\.$`))
      expect(startsOf(w, a.key)).toBe(1)
      expect(a.t.trouble).toBeUndefined()
      expect(w.engine.startFailedAt(a.key)).toBeUndefined()
      expect(w.settings.set(`${kind}.models`, 'all', 'all').ok).toBe(true)
      await w.engine.resume(a.t.id)
      expect(startsOf(w, a.key)).toBe(2)
    })

    test("a cut-off task's takeover skips a backup that is off the list and takes the next one that is available", async () => {
      const w = fresh()
      const dir = repo()
      // primary on the model its list keeps; Backup 1 is this CLI on the one it leaves out; Backup 2 is another CLI
      const other = kind === 'claude' ? 'Codex' : 'Claude Code'
      const otherKind = kind === 'claude' ? 'codex' : 'claude'
      const startKind: Kind = kind === 'claude' ? 'codex' : 'claude'
      const startModel = CLIS[startKind].kept
      const a = await running(w, dir, `un-take-${kind}`, 'T1', startKind, startModel, { fallback: c.name, 'backup.model': c.left, 'task.fallback2': other })
      exclude(w, kind)
      await w.engine.cantGoOn(a.t.id, 'out of allowance', false)
      expect(kindOf(w, a.key)).toBe(otherKind)
      expect(a.t.tookOver).toMatchObject({ to: otherKind, step: 2 })
    })

    test('a run on a model that leaves the list keeps running: nothing is stopped, it still counts, and only a new start avoids it', async () => {
      const w = fresh()
      noBackup(w)
      const dir = repo()
      const a = await running(w, dir, `un-run-${kind}`, 'W1', kind, c.left)
      const before = w.started.length
      exclude(w, kind)
      w.engine.release()
      expect(w.stopped).toEqual([])
      expect(w.started.length).toBe(before)
      expect(w.engine.runs().some((r) => r.id === a.t.id)).toBe(true)
      const next = add(w, a.p, 'W2', kind, c.left)
      expect(next.held?.why).toBe('blocked')
    })
  })
}

describe("what a list leaves out is the list's own choice, never the CLI's", () => {
  test("a CLI's older model (outside its menu) is not blocked by claude.models", async () => {
    const w = fresh()
    noBackup(w)
    setModels('claude', { models: [m('claude-opus-5-5', 'Opus 5.5'), m('claude-haiku-5-5', 'Haiku 5.5')], others: [m('claude-opus-4-8', 'Opus 4.8')], efforts: [], default: 'claude-opus-5-5' })
    exclude(w, 'claude')
    const dir = repo()
    const p = await w.places.add(dir, 'un-older')
    const old = add(w, p, 'O1', 'claude', 'claude-opus-4-8')
    await until(() => startedOn(w, old.id))
    expect(old.held).toBeUndefined()
    // while a model its list leaves out is
    const left = add(w, p, 'O2', 'claude', 'claude-haiku-5-5')
    expect(left.held?.why).toBe('blocked')
  })

  test("a pi model outside pi's own enabledModels is not blocked by pi.models; one pi lets through and the list leaves out is", async () => {
    const w = fresh()
    noBackup(w)
    piHome(['spark/*'])
    expect(w.settings.set('pi.models', 'spark/qwen3', 'all').ok).toBe(true)
    const dir = repo()
    const outside = add(w, await w.places.add(dir, 'un-pi-out'), 'P1', 'pi', 'anthropic/claude-opus-5-5')
    await until(() => startedOn(w, outside.id))
    expect(outside.held).toBeUndefined()
    const left = add(w, await w.places.add(dir, 'un-pi-left'), 'P2', 'pi', 'spark/qwen3-other')
    expect(left.held?.why).toBe('blocked')
  })

  test("Claude Code's extra accounts follow claude.models: a model of an account it leaves out is blocked there too", async () => {
    const w = fresh()
    noBackup(w)
    setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: tmp('engine-unavailable-account') }])
    exclude(w, 'claude')
    const dir = repo()
    const p = await w.places.add(dir, 'un-account')
    const t = w.engine.add({ project: p.name, title: 'W1', desc: 'Add W1.txt.', by: 'test', agent: { kind: 'claude-work', model: 'claude-haiku-5-5' } })
    expect(t.held?.why).toBe('blocked')
    const kept = w.engine.add({ project: p.name, title: 'W2', desc: 'Add W2.txt.', by: 'test', agent: { kind: 'claude-work', model: 'claude-opus-5-5' } })
    await until(() => startedOn(w, kept.id))
    expect(kept.held).toBeUndefined()
  })

  test('all, the default, changes nothing: a model is blocked only by a list that leaves it out, and a 0 in the caps is named as it was', async () => {
    const w = fresh()
    noBackup(w)
    const dir = repo()
    const p = await w.places.add(dir, 'un-default')
    const a = add(w, p, 'D1', 'claude', 'claude-haiku-5-5')
    await until(() => startedOn(w, a.id))
    expect(a.held).toBeUndefined()
    expect(w.settings.set('models.maxAtOnce', 'claude/claude-haiku-5-5=0', 'all').ok).toBe(true)
    exclude(w, 'claude')
    const b = add(w, p, 'D2', 'claude', 'claude-haiku-5-5')
    expect(b.held?.why).toBe('blocked')
    // both say it: the cap's words come first, as they did
    expect(w.engine.holdLine(b)).toBe('Blocked: every model it may use is 0 allowed')
  })
})

describe('a review round obeys the list', () => {
  /** a task whose reviewer is Codex on gpt-6-sol (set before the task is added: it keeps the reviewer it was added with) */
  async function reviewed(name: string, backup?: string) {
    const w = fresh()
    expect(w.settings.set('reviewer.agent', 'Codex', 'all').ok).toBe(true)
    expect(w.settings.set('reviewer.model', 'gpt-6-sol', 'all').ok).toBe(true)
    if (backup) expect(w.settings.set('reviewer.fallback', backup, 'all').ok).toBe(true)
    const s = await running(w, repo(), name, name, 'claude', 'claude-opus-5-5')
    expect(w.settings.set('codex.models', 'gpt-6.1-sol', 'all').ok).toBe(true)
    return { w, s }
  }

  test('every reviewer off the list: no round counted, nothing waits, and the words say the list, not a limit', async () => {
    const { w, s } = await reviewed('un-review')
    const r = await w.engine.reviewRound(s.t.id)
    expect('wait' in r).toBe(true)
    expect(w.engine.reviewWaitWords(s.t.id, (r as { wait: never }).wait)).toBe(
      `No reviewer may run: every reviewer ${s.t.id} may use is not on the available models list. No round is counted, and nothing waits: say in your summary that this review did not run because of the limits and the available models, and report without it.`,
    )
    expect(s.t.reviews ?? 0).toBe(0)
    expect(s.t.reviewWait).toBeUndefined()
    expect(w.engine.reviewWaits()).toEqual([])
  })

  test('the primary reviewer off the list goes to the backup reviewer, counted, and the words say why', async () => {
    const { w, s } = await reviewed('un-review-backup', 'pi')
    const r = await w.engine.reviewRound(s.t.id)
    if ('wait' in r) throw new Error('expected a round')
    expect(r).toMatchObject({ round: 1, n: 1, why: { why: 'blocked', unavailable: true } })
    expect(w.engine.reviewWords(s.t.id, r)).toContain(`${NOT_LISTED})`)
    expect(s.t.reviews).toBe(1)
    w.engine.reviewDone(s.t.id)
  })
})

describe('a go and a switch obey the list too', () => {
  test('a go that went in to an agent that is gone does not start it on a model the list leaves out', async () => {
    const w = fresh()
    noBackup(w)
    const dir = repo()
    const a = await running(w, dir, 'un-go', 'G1', 'claude', 'claude-haiku-5-5')
    w.agentIs(a.key, 'gone')
    exclude(w, 'claude')
    ;(a.t as { going?: string }).going = 'Go: start the work.'
    w.engine.resumeQueue()
    await Bun.sleep(50)
    expect(startsOf(w, a.key)).toBe(1)
  })

  test('launchHold names a model off the list for an agent that would start on it, and none for one that runs or is on a model it keeps', async () => {
    const w = fresh()
    noBackup(w)
    const dir = repo()
    const a = await running(w, dir, 'un-hold', 'L1', 'claude', 'claude-haiku-5-5')
    exclude(w, 'claude')
    // it runs: nothing is looked at
    expect(w.engine.launchHold(a.t)).toBeUndefined()
    w.agentIs(a.key, 'gone')
    expect(w.engine.launchHold(a.t)).toMatchObject([{ why: 'blocked', unavailable: true }])
    w.records[a.key] = { ...w.records[a.key], model: 'claude-opus-5-5' } as never
    expect(w.engine.launchHold(a.t)).toBeUndefined()
  })
})
