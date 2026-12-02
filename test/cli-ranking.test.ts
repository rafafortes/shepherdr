// Settings → Models → Ranking's command line and its two sources: `shepherdr models rank`, `shepherdr task rate`, and the
// actions the screen sends (model-ranking, ranking-weights, task-rate). The demo's own world answers them too, and the
// engine leaves a finished task's record when it ends, which is what fills the ranking in the first place.
import { afterAll, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EvalTaskRecord } from '../server/live/eval-ledger.ts'
import { tmp } from './tmp.ts'

const home = tmp('cli-ranking')
process.env.SHEPHERDR_HOME = home
process.env.HERDR_SOCKET_PATH = join(home, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN

const { LiveSource } = await import('../server/live/source.ts')
const { DemoWorld } = await import('../server/demo/world.ts')

const src = new LiveSource()
afterAll(() => src.stop())

const NOW = Date.now()
const DAY = 86_400_000
const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'

async function space(name: string) {
  const dir = tmp('cli-ranking-space')
  execSync(REPO, { cwd: dir, shell: '/bin/sh' })
  return src.places.add(dir, name)
}

const cli = (args: string[], ctx: Record<string, unknown> = {}) => src.cli(args, ctx)

/** a finished task's record, as the evaluation ledger keeps it */
function record(id: string, primaryKey: string, o: Partial<EvalTaskRecord> = {}): EvalTaskRecord {
  return {
    id,
    title: `task ${id}`,
    space: 'gtm',
    created: NOW - 4 * DAY,
    doneAt: NOW - DAY,
    outcome: 'merged',
    primaryKey,
    models: [],
    switched: false,
    reviews: 1,
    rebaseReviews: 0,
    lostReviews: 0,
    reviewsAdded: 0,
    unreviewed: false,
    stalled: false,
    trouble: false,
    gatePassed: 1,
    gateRefused: 0,
    preflightPassed: 1,
    preflightRefused: 0,
    advisorCalls: 0,
    humanTurns: 0,
    reviewerRuns: [],
    ...o,
  }
}

describe('shepherdr models rank', () => {
  test('nothing recorded yet is an empty ranking, not an error', async () => {
    const out = (await cli(['models', 'rank'])).out
    expect(out).toContain('0 models of 0 finished tasks')
    expect(out).toContain('Model')
    expect(out).toContain('weights: delivery 25, quality 30, gate 20, stability 15, efficiency 10')
  })

  test('the table ranks what the ledger holds, and --json prints the whole read', async () => {
    src.evalLedger.recordTask(record('GTM-401', 'claude/claude-opus-5-5', { reviews: 1, activeMs: 30 * 60_000, humanTurns: 1 }))
    src.evalLedger.recordTask(record('GTM-402', 'claude/claude-opus-5-5', { reviews: 2, activeMs: 60 * 60_000, humanTurns: 0 }))
    src.evalLedger.recordTask(record('GTM-403', 'codex/gpt-6-sol', { space: 'herdr-projects', reviews: 4, stalled: true, calls: 4, tokens: 5000 }))
    const out = (await cli(['models', 'rank', '--min', '1'])).out
    expect(out).toContain('2 models of 3 finished tasks (tasks, balanced, all time, clean only):')
    expect(out).toContain('Opus 5.5')
    expect(out).toContain('GPT-6-Sol')
    expect(out).toContain('keep')
    expect(out).not.toContain('low-sample')
    const json = JSON.parse((await cli(['models', 'rank', '--min', '1', '--json'])).out)
    expect(json.query).toMatchObject({ role: 'task', preset: 'balanced', cleanOnly: true, days: null, space: null, minSample: 1 })
    expect(json.rows.map((r: { key: string }) => r.key)).toEqual(['claude/claude-opus-5-5', 'codex/gpt-6-sol'])
    expect(json.rows[0].score).toBeGreaterThan(0)
    expect(json.totalTasks).toBe(3)
  })

  test('its flags narrow the query: window, space, role, preset, --all, --by-effort and the sample floor', async () => {
    const days = (await cli(['models', 'rank', '--days', '7', '--json'])).out
    expect(JSON.parse(days).query.days).toBe(7)
    const one = JSON.parse((await cli(['models', 'rank', '--space', 'gtm', '--json'])).out)
    expect(one.query.space).toBe('gtm')
    expect(one.rows.map((r: { key: string }) => r.key)).toEqual(['claude/claude-opus-5-5'])
    const reviewer = JSON.parse((await cli(['models', 'rank', '--role', 'reviewer', '--json'])).out)
    expect(reviewer.query.role).toBe('reviewer')
    expect(reviewer.rows).toEqual([])
    const preset = JSON.parse((await cli(['models', 'rank', '--preset', 'quality', '--json'])).out)
    expect(preset.weights).toEqual({ delivery: 20, quality: 45, gate: 25, stability: 10, efficiency: 0 })
    const all = JSON.parse((await cli(['models', 'rank', '--all', '--json'])).out)
    expect(all.query.cleanOnly).toBe(false)
    const byEffort = JSON.parse((await cli(['models', 'rank', '--by-effort', '--json'])).out)
    expect(byEffort.query.byEffort).toBe(true)
    // a low row says so in the last column instead of a rank
    const low = (await cli(['models', 'rank', '--min', '9'])).out
    expect(low).toContain('low-sample')
  })

  test('a flag that makes no sense is refused, naming what it takes', async () => {
    for (const [args, words] of [
      [['--preset', 'nope'], '--preset takes balanced, quality, reliability, efficiency, custom, not "nope".'],
      [['--role', 'boss'], '--role takes task or reviewer, not "boss".'],
      [['--days', '-3'], '--days takes a positive number, not "-3".'],
      [['--min', 'many'], '--min takes a positive number, not "many".'],
    ] as const) {
      const r = await cli(['models', 'rank', ...args])
      expect(r.code).not.toBe(0)
      expect(r.out).toContain(words)
    }
  })
})

describe('shepherdr task rate', () => {
  test('a vote goes to the ledger and shows on the task, with its tags and note', async () => {
    const p = await space('rate-space')
    const t = src.engine.add({ project: p.name, title: 'Rate me', by: 'test' })
    expect((await cli(['task', 'rate', t.id, 'up', '--tag', 'tests', '--tag', 'scope,docs', '--note', 'Fine work'])).out.trim()).toBe(`${t.id}'s rating is rated up. Tags: tests, scope, docs.`)
    expect(src.evalLedger.ratingOf(t.id)).toMatchObject({ vote: 'up', tags: ['tests', 'scope', 'docs'], note: 'Fine work' })
    expect(src.engine.view(t).rating).toMatchObject({ vote: 'up' })
    // a second vote replaces it, and clear takes it away
    expect((await cli(['task', 'rate', t.id, 'down'])).out).toContain('is rated down')
    expect(src.evalLedger.ratingOf(t.id)).toMatchObject({ vote: 'down' })
    expect(src.evalLedger.ratingOf(t.id)?.tags).toBeUndefined()
    expect((await cli(['task', 'rate', t.id, 'clear'])).out.trim()).toBe(`${t.id}'s rating is cleared.`)
    expect(src.evalLedger.ratingOf(t.id)).toBeUndefined()
    expect(src.engine.view(t).rating).toBeUndefined()
  })

  test('what it cannot rate says why', async () => {
    const bad = async (args: string[], words: string) => {
      const r = await cli(['task', 'rate', ...args])
      expect(r.code).not.toBe(0)
      expect(r.out).toContain(words)
    }
    await bad([], 'shepherdr task rate <id> <up|down|clear> [--tag TAG] [--note TEXT]')
    await bad(['SHE-1'], 'shepherdr task rate <id> <up|down|clear>')
    await bad(['SHE-1', 'sideways'], 'Rate a task up or down, or clear its rating: not "sideways".')
    await bad(['SHE-404', 'up'], 'No such task.')
  })
})

describe('the actions the screen sends', () => {
  test('model-ranking answers with the rows, and the external benchmark beside them when the human keeps one', async () => {
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, 'benchmark-ranking.csv'), 'model;index;verdict\nclaude-opus-5-5;91,5;Strong\n')
    const ranking = (await src.act({ type: 'model-ranking', minSample: 1 })) as { rows: { key: string; externalScore?: number; externalVerdict?: string }[]; hasExternalBench: boolean }
    expect(ranking.hasExternalBench).toBe(true)
    expect(ranking.rows.find((r) => r.key === 'claude/claude-opus-5-5')).toMatchObject({ externalScore: 91.5, externalVerdict: 'Strong' })
    const query = (await src.act({ type: 'model-ranking', role: 'reviewer' })) as { query: { role: string } }
    expect(query.query.role).toBe('reviewer')
  })

  test("ranking-weights keeps the human's own preset, negative numbers as zero", async () => {
    const r = (await src.act({ type: 'ranking-weights', weights: { delivery: 40, quality: 40, gate: 10, stability: 10, efficiency: -5 } })) as { ok: boolean; weights: Record<string, number> }
    expect(r).toEqual({ ok: true, weights: { delivery: 40, quality: 40, gate: 10, stability: 10, efficiency: 0 } })
    const custom = (await src.act({ type: 'model-ranking', preset: 'custom', minSample: 1 })) as { weights: Record<string, number> }
    expect(custom.weights).toEqual({ delivery: 40, quality: 40, gate: 10, stability: 10, efficiency: 0 })
    // a preset that weighs nothing at all is no preset: its place is taken by the defaults again
    const zero = (await src.act({ type: 'ranking-weights', weights: { delivery: 0, quality: 0, gate: 0, stability: 0, efficiency: 0 } })) as { weights: Record<string, number> }
    expect(zero.weights).toEqual({ delivery: 25, quality: 30, gate: 20, stability: 15, efficiency: 10 })
  })

  test('task-rate takes a task the engine has, and one only the ledger recorded; an unknown id is refused', async () => {
    const r = (await src.act({ type: 'task-rate', id: 'GTM-401', vote: 'down', tags: ['scope'], note: 'Wider than asked' })) as { ok: boolean; rating?: { vote: string } }
    expect(r.ok).toBe(true)
    expect(src.evalLedger.ratingOf('GTM-401')).toMatchObject({ vote: 'down', tags: ['scope'], note: 'Wider than asked' })
    const cleared = (await src.act({ type: 'task-rate', id: 'GTM-401', vote: null })) as { ok: boolean }
    expect(cleared.ok).toBe(true)
    expect(src.evalLedger.ratingOf('GTM-401')).toBeUndefined()
    expect(await src.act({ type: 'task-rate', id: 'SHE-404', vote: 'up' })).toEqual({ ok: false, error: 'No such task.' })
  })
})

describe('the record the engine leaves when a task ends', () => {
  test('a closed task keeps what its model was judged on, and its rating shows on the view', async () => {
    const p = await space('closes-space')
    const t = src.engine.add({ project: p.name, title: 'Close with a record', by: 'test' })
    const chat = `${t.id}/Agent`
    // what the feed read of its chat: a call with a cost, a turn's time and the human's messages
    src.evalLedger.observe(chat, 'pi', { kind: 'usage', id: 'u1', at: NOW - DAY, tokens: 400, model: 'spark/qwen3.8-flash-next', cost: 0.004 })
    src.evalLedger.observe(chat, 'pi', { kind: 'turn-start', id: 's1', at: NOW - DAY })
    src.evalLedger.observe(chat, 'pi', { kind: 'turn-end', id: 'e1', at: NOW - DAY + 90_000 })
    src.evalLedger.observe(chat, 'pi', { kind: 'user', id: 'm1', at: NOW - DAY, text: 'do it' })
    src.evalLedger.observe(chat, 'pi', { kind: 'user', id: 'm2', at: NOW - DAY, text: 'and this' })
    // three rounds, one short one taken out of the cap and one given back; the gate refused and then passed its work
    // the model it started on: its own record keeps it, even after the agent's record moved to the one it ended on
    t.agent = { kind: 'claude', model: 'claude-opus-5-5', effort: 'high' }
    t.reviews = 3
    t.rebaseReviews = 1
    t.lostReviews = 1
    t.reviewsAdded = 1
    t.reviewer = { kind: 'codex', model: 'gpt-6-sol', effort: 'high' }
    t.reviewed = [{ round: 1, commit: 'abc1234', reviewer: { kind: 'codex', model: 'gpt-6-sol', effort: 'high' }, at: NOW - 2 * DAY }]
    t.unreviewed = { head: 'abc1234', text: 'unreviewed' }
    t.stalled = { life: NOW - DAY }
    t.tookOver = { from: 'opencode', to: 'pi', why: 'Out of credit', at: NOW - 2 * DAY }
    t.reportedAt = NOW - DAY
    const gate = join(home, 'gates')
    mkdirSync(gate, { recursive: true })
    writeFileSync(
      join(gate, 'ledger.jsonl'),
      `${JSON.stringify({ task: t.id, kind: 'gate', end: 'refused' })}\n${JSON.stringify({ task: t.id, kind: 'gate', end: 'passed' })}\n${JSON.stringify({ task: t.id, kind: 'preflight', end: 'passed' })}\n`,
    )
    // the advisor was asked about one of its questions
    src.advices.set({ chat, question: 'q1', at: NOW - 3 * DAY, state: 'human' })
    await src.engine.close(t.id, 'nothing to merge')
    const rec = src.evalLedger.taskOf(t.id)
    expect(rec).toBeDefined()
    if (!rec) throw new Error('no record')
    expect(rec).toMatchObject({
      id: t.id,
      title: 'Close with a record',
      space: p.name,
      outcome: 'closed',
      primaryKey: 'claude/claude-opus-5-5',
      primaryEffort: 'high',
      switched: true,
      tookOverFrom: 'claude/claude-opus-5-5',
      tookOverWhy: 'Out of credit',
      onBackup: false,
      reviews: 1,
      rebaseReviews: 1,
      lostReviews: 1,
      reviewsAdded: 1,
      unreviewed: true,
      stalled: true,
      gatePassed: 1,
      gateRefused: 1,
      preflightPassed: 1,
      preflightRefused: 0,
      advisorCalls: 1,
      humanTurns: 1,
      activeMs: 90_000,
      tokens: 400,
      calls: 1,
      cost: 0.004,
    })
    expect(rec.models.map((m) => m.key)).toEqual(['pi.spark/qwen3.8-flash-next'])
    // the recorded round, and the given-back one on the reviewer the task named
    expect(rec.reviewerRuns).toEqual([
      { key: 'codex/gpt-6-sol', effort: 'high', round: 1, at: NOW - 2 * DAY },
      { key: 'codex/gpt-6-sol', effort: 'high', round: 3, at: rec.doneAt, lost: true },
    ])
    // a rating given after it ended shows on its row
    await src.act({ type: 'task-rate', id: t.id, vote: 'up', tags: ['tests'] })
    expect(src.evalLedger.taskOf(t.id)?.rating).toMatchObject({ vote: 'up', tags: ['tests'] })
    expect(src.engine.view(t).rating).toMatchObject({ vote: 'up' })
    // ending it again (a second settle) changes nothing
    const before = src.evalLedger.taskOf(t.id)
    await src.engine.close(t.id).catch(() => undefined)
    expect(src.evalLedger.taskOf(t.id)).toBe(before)
  })

  test('a task that never got an agent leaves no record', async () => {
    const p = await space('no-agent-space')
    const t = src.engine.add({ project: p.name, title: 'Scheduled only', by: 'test', at: NOW + DAY })
    await src.engine.close(t.id, 'nothing to merge')
    expect(src.evalLedger.taskOf(t.id)).toBeUndefined()
  })

  test('the backfill of the tasks finished before the ledger reads them once', async () => {
    const p = await space('backfill-space')
    const t = src.engine.add({ project: p.name, title: 'Done before', by: 'test' })
    src.engine.flush()
    // the engine's file as a restart finds it: the task ended before this ledger existed
    const file = join(home, 'tasks.json')
    const data = JSON.parse(readFileSync(file, 'utf8'))
    const saved = data.tasks.find((x: { id: string }) => x.id === t.id)
    Object.assign(saved, { merged: true, doneAt: NOW - 2 * DAY, reportedAt: NOW - DAY })
    writeFileSync(file, JSON.stringify(data))
    // a start of the same home reads them into the ledger
    const again = new LiveSource()
    expect(again.evalLedger.taskOf(t.id)).toBeDefined()
    expect(again.evalLedger.taskOf(t.id)).toMatchObject({ id: t.id, outcome: 'merged', space: p.name })
    again.stop()
  })
})

describe("the demo's world answers the same actions", () => {
  const demo = new DemoWorld()

  test('its rows span the five CLIs, and the two done tasks of the demo keep their ratings', async () => {
    const ranking = (await demo.act({ type: 'model-ranking', minSample: 1 })) as {
      rows: { key: string; harnessName: string; tasks: number; externalScore?: number }[]
      hasExternalBench: boolean
      totalTasks: number
    }
    expect(ranking.hasExternalBench).toBe(false)
    expect(ranking.totalTasks).toBe(32)
    expect(new Set(ranking.rows.map((r) => r.harnessName))).toEqual(new Set(['Claude Code', 'Codex', 'pi', 'OpenCode', 'Antigravity']))
    expect(ranking.rows.every((r) => r.tasks > 0)).toBe(true)
    expect(ranking.rows.some((r) => r.externalScore !== undefined)).toBe(false)
    // the demo's own done tasks carry the rating of their record
    const gtm12 = demo.snapshot().tasks.find((t) => t.id === 'GTM-12')
    expect(gtm12?.rating).toMatchObject({ vote: 'up' })
  })

  test('its own preset and a rating are kept in memory', async () => {
    const r = (await demo.act({ type: 'ranking-weights', weights: { delivery: 10, quality: 10, gate: 10, stability: 60, efficiency: 10 } })) as { ok: boolean; weights: Record<string, number> }
    expect(r.ok).toBe(true)
    const custom = (await demo.act({ type: 'model-ranking', preset: 'custom' })) as { weights: Record<string, number> }
    expect(custom.weights.stability).toBe(60)
    // a task of the demo's list that had no record yet takes a rating the snapshot shows
    const rated = (await demo.act({ type: 'task-rate', id: 'GTM-15', vote: 'down', tags: ['scope'], note: 'Not yet' })) as { ok: boolean }
    expect(rated.ok).toBe(true)
    expect(demo.snapshot().tasks.find((t) => t.id === 'GTM-15')?.rating).toMatchObject({ vote: 'down', note: 'Not yet' })
    expect(((await demo.act({ type: 'task-rate', id: 'GTM-15', vote: null })) as { ok: boolean }).ok).toBe(true)
    expect(demo.snapshot().tasks.find((t) => t.id === 'GTM-15')?.rating).toBeUndefined()
  })

  test('an id the demo does not have is refused', async () => {
    expect(await demo.act({ type: 'task-rate', id: 'NOPE-1', vote: 'up' })).toEqual({ ok: false, error: 'No such task.' })
  })
})
