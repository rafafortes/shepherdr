// The evaluation ledger: what a model's finished tasks say about it. The live half, filled from the events of a chat's log
// (every event once, all five CLIs), the finished records with the human's ratings, the human's own weights, and the backfill
// that turns the tasks finished before this file existed into records from the engine's and the gate ledger's own numbers.
import { describe, expect, jest, spyOn, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { type BackfillInput, type BackfillTask, type ChatEvalActivity, DEFAULT_CUSTOM_WEIGHTS, EVAL_VERSION, EvalLedger, type EvalTaskRecord, MAX_TURN_MS } from '../server/live/eval-ledger.ts'
import type { LogEvent } from '../server/live/readers/types.ts'
import { SAVE_AFTER_MIN } from '../server/live/usage-ledger.ts'
import * as store from '../server/store.ts'
import { tmp } from './tmp.ts'

const NOW = Date.now()

const usage = (id: string, at: number, tokens: number, model?: string, cost?: number): LogEvent => ({
  kind: 'usage',
  id,
  at,
  tokens,
  ...(model ? { model } : {}),
  ...(cost !== undefined ? { cost } : {}),
})
const runtime = (id: string, at: number, model?: string, effort?: string): LogEvent => ({
  kind: 'runtime',
  id,
  at,
  file: '/log.jsonl',
  runtime: { ...(model ? { model } : {}), ...(effort ? { effort } : {}), source: 'session', at },
})
const user = (id: string, at: number): LogEvent => ({ kind: 'user', id, at, text: 'do it' })
const turnStart = (id: string, at: number): LogEvent => ({ kind: 'turn-start', id, at })
const turnEnd = (id: string, at: number): LogEvent => ({ kind: 'turn-end', id, at })
const error = (id: string, at: number): LogEvent => ({ kind: 'error', id, at, text: 'Out of credit' })

const record = (id: string, extra: Partial<EvalTaskRecord> = {}): EvalTaskRecord => ({
  id,
  title: `task ${id}`,
  space: 'proj',
  created: NOW - 3 * 86_400_000,
  doneAt: NOW - 86_400_000,
  outcome: 'merged',
  primaryKey: 'claude/claude-opus-5-5',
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
  ...extra,
})

/** a chat's live numbers: one the tests just observed has them, and the empty shape stands in where nothing was read */
const activityOf = (l: EvalLedger, chat: string) => l.chatActivity(chat) ?? { models: [], activeMs: 0, humanTurns: 0, tokens: 0, calls: 0 }
/** a finished task's record: every task read this way was recorded just before */
const done = (l: EvalLedger, id: string) => l.taskOf(id) ?? record(id)

describe('the events of a chat, read from the logs of all five CLIs', () => {
  test('a call counts its tokens and calls on its own model, and only a CLI that gives a cost adds one', () => {
    const l = new EvalLedger(tmp('eval-usage'), true)
    // one call of each CLI: the model key is the harness's form (agy's effort is taken out of its id)
    l.observe('C/Agent', 'claude', usage('c1', NOW, 10, 'claude-opus-5-5'))
    l.observe('X/Agent', 'codex', usage('x1', NOW, 20, 'gpt-6-sol'))
    l.observe('P/Agent', 'pi', usage('p1', NOW, 30, 'opencode-go/deepseek-v4.1-flash', 0.001))
    l.observe('O/Agent', 'opencode', usage('o1', NOW, 40, 'opencode/minimax-m3', 0.002))
    l.observe('A/Agent', 'agy', usage('a1', NOW, 50, 'gemini-3.8-flash-high'))
    const of = (chat: string) => l.chatActivity(chat) as ChatEvalActivity
    expect(of('C/Agent').models).toEqual([{ key: 'claude/claude-opus-5-5', tokens: 10, calls: 1, activeMs: 0, errors: 0, firstAt: NOW, lastAt: NOW }])
    expect(of('X/Agent').models[0].key).toBe('codex/gpt-6-sol')
    expect(of('P/Agent').models[0]).toMatchObject({ key: 'pi.opencode-go/deepseek-v4.1-flash', tokens: 30, calls: 1, cost: 0.001 })
    expect(of('O/Agent').models[0]).toMatchObject({ key: 'opencode.opencode/minimax-m3', cost: 0.002 })
    expect(of('A/Agent').models[0].key).toBe('agy/gemini-3.8-flash')
    // the sums over the chat's models: the one with no cost gives no cost at all
    expect(of('C/Agent')).toMatchObject({ tokens: 10, calls: 1, activeMs: 0 })
    expect(of('C/Agent').cost).toBeUndefined()
    expect(of('P/Agent')).toMatchObject({ tokens: 30, calls: 1, cost: 0.001 })
    // a model the log does not name is the CLI's unknown
    l.observe('P/Agent', 'pi', usage('p2', NOW, 5))
    expect(of('P/Agent').models.map((m) => m.key)).toContain('pi/unknown')
    // the same event read again (a resumed session copies it) counts once
    l.observe('P/Agent', 'pi', usage('p1', NOW, 30, 'opencode-go/deepseek-v4.1-flash', 0.001))
    expect(of('P/Agent').models.find((m) => m.key === 'pi.opencode-go/deepseek-v4.1-flash')).toMatchObject({ tokens: 30, calls: 1, cost: 0.001 })
    // a chat nothing was read of has no activity
    expect(l.chatActivity('nobody/Agent')).toBeUndefined()
  })

  test('a turn adds its time to the model it ran on, clamped at two hours; a model switch splits the chat', () => {
    const l = new EvalLedger(tmp('eval-turns'), true)
    const at = (n: number) => NOW + n
    l.observe('T/Agent', 'claude', runtime('r1', at(0), 'claude-opus-5-5', 'high'))
    // a turn with no start (an abandoned end) and one that ends before it started count nothing
    l.observe('T/Agent', 'claude', turnEnd('e0', at(1000)))
    l.observe('T/Agent', 'claude', turnStart('s0', at(10_000)))
    l.observe('T/Agent', 'claude', turnEnd('e0b', at(9000)))
    l.observe('T/Agent', 'claude', usage('u1', at(20_000), 100, 'claude-opus-5-5'))
    l.observe('T/Agent', 'claude', turnStart('s1', at(20_000)))
    l.observe('T/Agent', 'claude', turnEnd('e1', at(80_000)))
    expect(activityOf(l, 'T/Agent').models[0]).toMatchObject({ key: 'claude/claude-opus-5-5', effort: 'high', activeMs: 60_000, lastAt: at(80_000) })
    // a switch to another model: its turn's time goes to it, clamped to MAX_TURN_MS however long it was left open
    l.observe('T/Agent', 'claude', runtime('r2', at(90_000), 'claude-sonnet-4-5'))
    l.observe('T/Agent', 'claude', turnStart('s2', at(100_000)))
    l.observe('T/Agent', 'claude', turnEnd('e2', at(100_000 + 3 * MAX_TURN_MS)))
    const a: ChatEvalActivity = activityOf(l, 'T/Agent')
    expect(a.models.map((m) => m.key)).toEqual(['claude/claude-opus-5-5', 'claude/claude-sonnet-4-5'])
    expect(a.models[1]).toMatchObject({ activeMs: MAX_TURN_MS, tokens: 0, calls: 0, lastAt: at(100_000 + 3 * MAX_TURN_MS) })
    expect(a.activeMs).toBe(60_000 + MAX_TURN_MS)
    // a turn with no model named yet goes to the CLI's own model, and an error too
    const m = new EvalLedger(tmp('eval-nomodel'), true)
    m.observe('N/Agent', 'claude', turnStart('s', NOW))
    m.observe('N/Agent', 'claude', turnEnd('e', NOW + 5000))
    m.observe('N/Agent', 'claude', error('x', NOW + 6000))
    expect((m.chatActivity('N/Agent') as ChatEvalActivity).models).toEqual([{ key: 'claude/unknown', tokens: 0, calls: 0, activeMs: 5000, errors: 1, firstAt: NOW, lastAt: NOW + 5000 }])
  })

  test('the human turns are all the messages but the brief; an event that is neither counts nothing', () => {
    const l = new EvalLedger(tmp('eval-human'), true)
    l.observe('H/Agent', 'pi', usage('u1', NOW, 5))
    expect(activityOf(l, 'H/Agent').humanTurns).toBe(0)
    l.observe('H/Agent', 'pi', user('m1', NOW))
    l.observe('H/Agent', 'pi', user('m2', NOW))
    l.observe('H/Agent', 'pi', user('m3', NOW))
    l.observe('H/Agent', 'pi', { kind: 'peer', id: 'peer1', at: NOW, text: 'from another agent' })
    l.observe('H/Agent', 'pi', { kind: 'agent', id: 'reply1', at: NOW, text: 'done' })
    l.observe('H/Agent', 'pi', { kind: 'session', id: 'session1', at: NOW, sessionId: 's' })
    const a = activityOf(l, 'H/Agent')
    expect(a.humanTurns).toBe(2)
    // a call whose time is older than the slice's first one still moves the slice's first moment back
    l.observe('H/Agent', 'pi', usage('u0', NOW - 5000, 1))
    expect(activityOf(l, 'H/Agent').models[0]).toMatchObject({ firstAt: NOW - 5000, lastAt: NOW })
  })

  test('the dedupe set is bounded: the oldest half goes, and later events still count', () => {
    const l = new EvalLedger(tmp('eval-seen'), true)
    for (let i = 0; i < 2000; i++) l.observe('B/Agent', 'pi', user(`m${i}`, NOW + i))
    expect(activityOf(l, 'B/Agent').humanTurns).toBe(1999)
    l.observe('B/Agent', 'pi', user('m0', NOW))
    expect(activityOf(l, 'B/Agent').humanTurns).toBe(2000)
  })
})

describe('the chats that go away', () => {
  test('a chat whose agent is gone is dropped; one still recorded stays', () => {
    const l = new EvalLedger(tmp('eval-drop'), true)
    l.observe('A/Agent', 'pi', usage('a1', NOW, 1))
    l.observe('B/Agent', 'pi', usage('b1', NOW, 1))
    l.dropChats(new Set(['A/Agent', 'B/Agent']))
    expect(l.chatActivity('A/Agent')).toBeDefined()
    l.dropChats(new Set(['A/Agent']))
    expect(l.chatActivity('B/Agent')).toBeUndefined()
    expect(l.chatActivity('A/Agent')).toBeDefined()
  })
})

describe('finished records and the human rating them', () => {
  test('a record keeps the rating it already had, and its live chat accumulator is dropped', () => {
    const l = new EvalLedger(tmp('eval-record'), true)
    l.observe('T-1/Agent', 'claude', usage('u', NOW, 5, 'claude-opus-5-5'))
    l.rateTask('T-1', { vote: 'up', tags: ['tests'], at: NOW })
    l.recordTask(record('T-1'))
    expect(done(l, 'T-1').rating).toEqual({ vote: 'up', tags: ['tests'], at: NOW })
    expect(l.chatActivity('T-1/Agent')).toBeUndefined()
    expect(l.ratingOf('T-1')).toEqual({ vote: 'up', tags: ['tests'], at: NOW })
    // a later record that says nothing of the rating keeps it; one that gives a rating replaces it
    l.recordTask({ ...record('T-1'), title: 'renamed' })
    expect(l.taskOf('T-1')).toMatchObject({ title: 'renamed', rating: { vote: 'up' } })
    l.recordTask(record('T-1', { rating: { vote: 'down', at: NOW + 1 } }))
    expect(done(l, 'T-1').rating).toEqual({ vote: 'down', at: NOW + 1 })
    // a record with a rating no map had keeps that one, and the map entry is gone
    expect(l.allTasks().map((t) => t.id)).toEqual(['T-1'])
    expect(l.taskOf('T-2')).toBeUndefined()
    // a record rated nowhere keeps no rating at all, and one can be given to it later
    l.recordTask(record('T-2'))
    expect(done(l, 'T-2').rating).toBeUndefined()
    expect(l.rateTask('T-2', { vote: 'up', at: NOW + 2 })).toEqual({ vote: 'up', at: NOW + 2 })
    expect(done(l, 'T-2').rating).toEqual({ vote: 'up', at: NOW + 2 })
    expect(l.rateTask('T-2', { vote: 'down', at: NOW + 3 })).toEqual({ vote: 'down', at: NOW + 3 })
    expect(done(l, 'T-2').rating).toEqual({ vote: 'down', at: NOW + 3 })
  })

  test('a rating is sanitized: tags trimmed, lower case, unique and at most 8; the note trimmed and short', () => {
    const l = new EvalLedger(tmp('eval-rate'), true)
    const tags = [' Tests ', 'tests', 'Scope', '', '   ', 'a', 'b', 'c', 'd', 'e', 'f', 'g']
    const note = `  ${'x'.repeat(400)}  `
    const up = l.rateTask('T-9', { vote: 'up', tags, note, at: Number.NaN })
    expect(up?.vote).toBe('up')
    expect(up?.tags).toEqual(['tests', 'scope', 'a', 'b', 'c', 'd', 'e', 'f'])
    expect((up?.note ?? '').length).toBe(280)
    expect(up?.at).toBeGreaterThan(0)
    // a rating on a task with no record yet is kept for it, and a blank note leaves none
    expect(l.ratingOf('T-9')).toEqual(up)
    expect(l.rateTask('T-8', { vote: 'down', note: '   ', at: NOW })).toEqual({ vote: 'down', at: NOW })
    expect(l.ratingOf('T-8')).toEqual({ vote: 'down', at: NOW })
    // clearing it on a recorded task and on one that has only a rating
    l.recordTask(record('T-9'))
    expect(l.rateTask('T-9', null)).toBeUndefined()
    expect(l.ratingOf('T-9')).toBeUndefined()
    expect(done(l, 'T-9').rating).toBeUndefined()
    expect(l.rateTask('T-8', null)).toBeUndefined()
    expect(l.ratingOf('T-8')).toBeUndefined()
    expect(l.rateTask('never-seen', null)).toBeUndefined()
  })
})

describe("the human's own weights", () => {
  test('they start at the defaults, take a preset of their own, clamp what makes no sense and keep it', () => {
    const dir = tmp('eval-weights')
    const l = new EvalLedger(dir)
    expect(l.customWeights()).toEqual(DEFAULT_CUSTOM_WEIGHTS)
    const set = l.setCustomWeights({ delivery: 60, quality: -5, gate: Number.NaN, stability: 0, efficiency: 40 })
    expect(set).toEqual({ delivery: 60, quality: 0, gate: 0, stability: 0, efficiency: 40 })
    expect(l.customWeights()).toEqual(set)
    // a preset that weighs nothing at all is no preset: the defaults come back
    expect(l.setCustomWeights({ delivery: 0, quality: 0, gate: 0, stability: 0, efficiency: 0 })).toEqual(DEFAULT_CUSTOM_WEIGHTS)
    // kept across a restart
    l.setCustomWeights({ delivery: 50, quality: 50, gate: 0, stability: 0, efficiency: 0 })
    l.flush()
    expect(new EvalLedger(dir).customWeights()).toEqual({ delivery: 50, quality: 50, gate: 0, stability: 0, efficiency: 0 })
    // a ledger in memory keeps it in memory only
    const m = new EvalLedger(tmp('eval-weights-mem'), true)
    m.setCustomWeights({ delivery: 1, quality: 1, gate: 1, stability: 1, efficiency: 1 })
    expect(m.customWeights()).toEqual({ delivery: 1, quality: 1, gate: 1, stability: 1, efficiency: 1 })
  })
})

describe('the backfill of the tasks that finished before the ledger existed', () => {
  const task = (id: string, extra: Partial<BackfillTask> = {}): BackfillTask => ({
    id,
    title: `task ${id}`,
    space: 'proj',
    created: NOW - 5 * 86_400_000,
    merged: true,
    ...extra,
  })

  const input = (tasks: BackfillTask[], over: Partial<BackfillInput> = {}): BackfillInput => ({
    tasks,
    agents: {
      'T-M/Agent': { kind: 'pi', model: 'spark/qwen3.8-flash-next', effort: 'low', started: NOW - 4 * 86_400_000 },
      'T-C/Agent': { kind: 'claude', model: 'claude-opus-5-5' },
    },
    gates: [],
    chatUsage: () => ({ tokens: 0, calls: 0 }),
    adviceChats: {},
    ...over,
  })

  test('it turns merged and closed tasks into records, joining the gates, the reviews, the usage and the agent start', () => {
    const l = new EvalLedger(tmp('eval-backfill'), true)
    // the live numbers the feed read before the backfill, and a rating given before its record existed
    l.observe('T-M/Agent', 'pi', user('m1', NOW - 4 * 86_400_000))
    l.observe('T-M/Agent', 'pi', user('m2', NOW - 4 * 86_400_000))
    l.observe('T-M/Agent', 'pi', user('m3', NOW - 4 * 86_400_000))
    l.observe('T-M/Agent', 'pi', turnStart('s', NOW - 4 * 86_400_000))
    l.observe('T-M/Agent', 'pi', usage('u', NOW - 4 * 86_400_000, 100, 'spark/qwen3.8-flash-next', 0.01))
    l.observe('T-M/Agent', 'pi', turnEnd('e', NOW - 4 * 86_400_000 + 90_000))
    l.rateTask('T-M', { vote: 'up', tags: ['tests'], at: NOW - 2 * 86_400_000 })
    const tasks = [
      // merged, with every number of a full record
      task('T-M', {
        reportedAt: NOW - 86_400_000,
        reviews: 3,
        rebaseReviews: 1,
        lostReviews: 1,
        reviewsAdded: 1,
        reviewed: [
          { round: 1, at: NOW - 3 * 86_400_000, reviewer: { kind: 'codex', model: 'gpt-6-sol', effort: 'medium' } },
          { round: 2, at: NOW - 2 * 86_400_000, reviewer: { kind: 'claude', model: 'claude-sonnet-4-5' } },
        ],
        reviewer: { kind: 'agy', model: 'gemini-3.8-flash-high' },
        unreviewed: true,
        stalled: true,
        trouble: 'start failed',
        tookOver: { from: 'opencode', why: 'out of allowance' },
      }),
      // closed with nothing to merge, and no reported time: its creation is when it ended
      task('T-C', { merged: false, closed: true, doneAt: NOW - 2 * 86_400_000 }),
      // still on its way: no record
      task('T-A', { merged: false, closed: false }),
      // no agent any more: nothing to say which model ran it
      task('T-G'),
    ]
    const gates = [
      { task: 'T-M', kind: 'gate' as const, end: 'passed' },
      { task: 'T-M', kind: 'gate' as const, end: 'moved' },
      { task: 'T-M', kind: 'gate' as const, end: 'refused' },
      { task: 'other', members: ['T-M'], kind: 'gate' as const, end: 'refused' },
      { task: 'T-M', kind: 'gate' as const, end: 'passed' },
      { task: 'T-M', kind: 'preflight' as const, end: 'passed' },
      { task: 'other', members: ['T-M'], kind: 'preflight' as const, end: 'refused' },
      { task: 'T-M', kind: 'preflight' as const, end: 'stopped' },
      { task: 'T-C', kind: 'gate' as const, end: 'passed' },
    ]
    const added = l.backfill(
      input(tasks, {
        gates,
        chatUsage: (chat) => (chat === 'T-M/Agent' ? { tokens: 500, calls: 4, cost: 0.05 } : { tokens: 0, calls: 0 }),
        adviceChats: { 'T-M/Agent': 2 },
      }),
    )
    expect(added).toBe(2)
    const m = done(l, 'T-M')
    expect(m).toMatchObject({
      title: 'task T-M',
      space: 'proj',
      created: NOW - 5 * 86_400_000,
      started: NOW - 4 * 86_400_000,
      reportedAt: NOW - 86_400_000,
      doneAt: NOW - 86_400_000,
      outcome: 'merged',
      primaryKey: 'pi.spark/qwen3.8-flash-next',
      primaryEffort: 'low',
      switched: true,
      tookOverFrom: 'pi.spark/qwen3.8-flash-next',
      tookOverWhy: 'out of allowance',
      onBackup: false,
      reviews: 1,
      rebaseReviews: 1,
      lostReviews: 1,
      reviewsAdded: 1,
      unreviewed: true,
      stalled: true,
      trouble: true,
      gatePassed: 2,
      gateRefused: 2,
      preflightPassed: 1,
      preflightRefused: 1,
      advisorCalls: 2,
      humanTurns: 2,
      activeMs: 90_000,
      wallMs: 3 * 86_400_000,
      // the live chat read before the backfill is the finer number: its 100 tokens, not usage.json's 500
      tokens: 100,
      calls: 1,
      cost: 0.01,
      rating: { vote: 'up' },
    })
    expect(m.reviewerRuns).toEqual([
      { key: 'codex/gpt-6-sol', effort: 'medium', round: 1, at: NOW - 3 * 86_400_000 },
      { key: 'claude/claude-sonnet-4-5', round: 2, at: NOW - 2 * 86_400_000 },
      { key: 'agy/gemini-3.8-flash', round: 3, at: NOW - 86_400_000, lost: true },
    ])
    expect(m.models.map((x) => x.key)).toEqual(['pi.spark/qwen3.8-flash-next'])
    const c = done(l, 'T-C')
    expect(c).toMatchObject({ outcome: 'closed', created: NOW - 5 * 86_400_000, doneAt: NOW - 2 * 86_400_000, reviews: 0, humanTurns: 0, reviewerRuns: [] })
    expect(c.activeMs).toBeUndefined()
    expect(c.wallMs).toBeUndefined()
    expect(c.cost).toBeUndefined()
    expect(c.rating).toBeUndefined()
    // a second pass adds nothing: the records are already there
    expect(l.backfill(input(tasks, { gates }))).toBe(0)
  })

  test('a task keeps the model it started on when its agent record moved to another, and when it was pruned', () => {
    const l = new EvalLedger(tmp('eval-backfill-attribution'), true)
    // the task started on one model, its agent's record ended on another after a restart: it switched, and the model
    // that started it is the one its numbers belong to
    const tasks = [
      task('T-R', { agent: { kind: 'opencode', model: 'opencode-go/deepseek-v4.1-flash', effort: 'low' } }),
      task('T-P', { agent: { kind: 'claude', model: 'claude-opus-5-5', effort: 'high' } }),
      task('T-T', { agent: { kind: 'agy', model: 'gemini-3.8-flash-high' }, tookOver: { from: 'agy', why: 'out of credit' } }),
    ]
    expect(
      l.backfill(
        input(tasks, {
          agents: {
            'T-R/Agent': { kind: 'pi', model: 'spark/qwen3.8-flash-next', effort: 'medium', started: NOW - 4 * 86_400_000 },
            'T-T/Agent': { kind: 'opencode', model: 'opencode/minimax-m3', effort: 'high', started: NOW - 4 * 86_400_000 },
          },
        }),
      ),
    ).toBe(3)
    // its own model starts the row, its effort from the record that lacks one, and the moved-to model makes it switched
    expect(l.taskOf('T-R')).toMatchObject({ primaryKey: 'opencode.opencode-go/deepseek-v4.1-flash', primaryEffort: 'low', switched: true, onBackup: false })
    expect(l.taskOf('T-R')?.tookOverFrom).toBeUndefined()
    expect(l.taskOf('T-P')?.primaryKey).toBe('claude/claude-opus-5-5')
    // its agent's record is gone: the task's own model is still known, and nothing says when it started
    expect(l.taskOf('T-P')).toMatchObject({ primaryKey: 'claude/claude-opus-5-5', primaryEffort: 'high', switched: false })
    expect(l.taskOf('T-P')?.started).toBeUndefined()
    // a takeover names the model that fell off, not the CLI and never the rescuer
    expect(l.taskOf('T-T')).toMatchObject({ primaryKey: 'agy/gemini-3.8-flash', switched: true, tookOverFrom: 'agy/gemini-3.8-flash', tookOverWhy: 'out of credit' })
  })

  test('usage that was pruned leaves no numbers at all, and the live chat wins over the rolling totals', () => {
    const l = new EvalLedger(tmp('eval-backfill-usage'), true)
    // a chat the feed read: its own numbers are the ones to keep
    l.observe('T-L/Agent', 'pi', usage('u1', NOW - 4 * 86_400_000, 30, 'spark/qwen3.8-flash-next', 0.002))
    const added = l.backfill(
      input([task('T-L'), task('T-U'), task('T-Z')], {
        agents: {
          'T-L/Agent': { kind: 'pi', model: 'spark/qwen3.8-flash-next', started: NOW - 4 * 86_400_000 },
          'T-U/Agent': { kind: 'codex', model: 'gpt-6-sol' },
          'T-Z/Agent': { kind: 'claude', model: 'claude-sonnet-4-5' },
        },
        chatUsage: (chat) => (chat === 'T-U/Agent' ? { tokens: 900, calls: 6, cost: 0.09 } : { tokens: 0, calls: 0 }),
      }),
    )
    expect(added).toBe(3)
    expect(l.taskOf('T-L')).toMatchObject({ tokens: 30, calls: 1, cost: 0.002 })
    expect(l.taskOf('T-U')).toMatchObject({ tokens: 900, calls: 6, cost: 0.09 })
    // usage.json pruned this chat after KEEP_USAGE: no tokens, calls or cost, never a zero that would skew a median
    expect(l.taskOf('T-Z')?.tokens).toBeUndefined()
    expect(l.taskOf('T-Z')?.calls).toBeUndefined()
    expect(l.taskOf('T-Z')?.cost).toBeUndefined()
  })

  test('a lost review with no reviewer named leaves no reviewer run; a reported time before the start gives no wall time', () => {
    const l = new EvalLedger(tmp('eval-backfill-edge'), true)
    const tasks = [task('T-M', { lostReviews: 2, reportedAt: NOW - 10 * 86_400_000 }), task('T-C', { merged: false, closed: true, reportedAt: NOW - 86_400_000 })]
    expect(l.backfill(input(tasks, { agents: { 'T-M/Agent': { kind: 'pi', model: 'x', started: NOW - 86_400_000 } } }))).toBe(1)
    const m = done(l, 'T-M')
    expect(m.reviewerRuns).toEqual([])
    // reported before the agent started (`started` is not even known here): no wall time at all
    expect(m.wallMs).toBeUndefined()
    expect(m.humanTurns).toBe(0)
    expect(l.taskOf('T-C')).toBeUndefined()
  })
})

describe("the gate ledger's lines", () => {
  test('a missing folder reads as none; both files are read; a malformed or unknown line is skipped', () => {
    const l = new EvalLedger(tmp('eval-gates'), true)
    expect(l.readGateLedger(join(tmp('eval-gates-none'), 'gates'))).toEqual([])
    const dir = tmp('eval-gates-files')
    writeFileSync(
      join(dir, 'ledger.jsonl.1'),
      [
        JSON.stringify({ task: 'T-1', kind: 'gate', end: 'passed' }),
        '',
        '{not json',
        JSON.stringify(['not', 'an', 'object']),
        JSON.stringify({ kind: 'gate', end: 'passed' }),
        JSON.stringify({ task: 'T-2', kind: 'other', end: 'passed' }),
        JSON.stringify({ task: 'T-3', kind: 'gate' }),
      ].join('\n'),
    )
    writeFileSync(
      join(dir, 'ledger.jsonl'),
      `${JSON.stringify({ task: 'T-2', members: ['T-1', 7], kind: 'preflight', end: 'refused', seconds: 1 })}\n${JSON.stringify({ task: 'T-4', kind: 'gate', end: 'moved' })}\n`,
    )
    expect(l.readGateLedger(dir)).toEqual([
      { task: 'T-1', kind: 'gate', end: 'passed' },
      { task: 'T-2', kind: 'preflight', end: 'refused', members: ['T-1'] },
      { task: 'T-4', kind: 'gate', end: 'moved' },
    ])
    // a line that exists but cannot be read (a folder named as the ledger) is skipped too
    const broken = tmp('eval-gates-dir')
    mkdirSync(join(broken, 'ledger.jsonl'))
    expect(l.readGateLedger(broken)).toEqual([])
  })
})

describe('model-eval.json on disk', () => {
  test('a change waits for its save, grows its window under a trickle, writes nothing from memory, and stop writes now', () => {
    jest.useFakeTimers({ now: 0 })
    const at: number[] = []
    const spy = spyOn(store, 'writeJson').mockImplementation((name: string) => {
      if (name === 'model-eval.json') at.push(Date.now())
    })
    try {
      // a flush with nothing changed writes nothing
      new EvalLedger(tmp('eval-save-idle')).flush()
      expect(at).toEqual([])
      const l = new EvalLedger(tmp('eval-save-rate'))
      const event = (i: number) => l.observe('A/Agent', 'pi', user(`e${i}`, Date.now()))
      event(0) // t=0: a 5 s timer, nothing on disk yet
      expect(at).toEqual([])
      jest.advanceTimersByTime(SAVE_AFTER_MIN) // t=5 s: the write
      expect(at).toEqual([SAVE_AFTER_MIN])
      // a trickle: one event right after the write, another mid-window; the write comes where the window ends, and the
      // delay grows because events kept arriving through it
      event(1)
      jest.advanceTimersByTime(1000) // t=6 s
      event(2)
      jest.advanceTimersByTime(SAVE_AFTER_MIN - 1000) // t=10 s: the second write
      expect(at).toEqual([SAVE_AFTER_MIN, 2 * SAVE_AFTER_MIN])
      // a quiet spell: the next one-off change is durable at the short delay again
      jest.advanceTimersByTime(200_000)
      event(3)
      jest.advanceTimersByTime(SAVE_AFTER_MIN)
      expect(at.length).toBe(3)
      expect(at[2]).toBe(Date.now())
      // a memory ledger writes nothing, however long it runs
      const m = new EvalLedger(tmp('eval-save-mem'), true)
      m.observe('B/Agent', 'pi', user('x', 1))
      jest.advanceTimersByTime(10 * SAVE_AFTER_MIN)
      m.flush()
      m.stop()
      expect(at.length).toBe(3)
      l.stop()
      spy.mockRestore()
    } finally {
      jest.useRealTimers()
    }
  })

  test('what it counts, rates and records survives a restart, and a recorded task leaves no live chat behind', () => {
    const dir = tmp('eval-persist')
    const l = new EvalLedger(dir)
    l.observe('T-P/Agent', 'pi', usage('u1', NOW, 25, 'spark/qwen3.8-flash-next', 0.02))
    l.observe('T-P/Agent', 'pi', user('m1', NOW))
    l.rateTask('T-P', { vote: 'down', tags: ['Scope'], note: ' widened ', at: NOW })
    l.recordTask(record('T-P', { primaryKey: 'pi.spark/qwen3.8-flash-next' }))
    l.rateTask('T-Q', { vote: 'up', at: NOW })
    l.setCustomWeights({ delivery: 1, quality: 2, gate: 3, stability: 4, efficiency: 5 })
    l.flush()
    const onDisk = JSON.parse(readFileSync(join(dir, 'model-eval.json'), 'utf8'))
    expect(onDisk.version).toBe(EVAL_VERSION)
    expect(onDisk.chats['T-P/Agent']).toBeUndefined()
    expect(existsSync(join(dir, 'model-eval.json'))).toBe(true)
    const again = new EvalLedger(dir)
    expect(done(again, 'T-P').rating).toEqual({ vote: 'down', tags: ['scope'], note: 'widened', at: NOW })
    expect(again.ratingOf('T-Q')).toEqual({ vote: 'up', at: NOW })
    expect(again.customWeights()).toEqual({ delivery: 1, quality: 2, gate: 3, stability: 4, efficiency: 5 })
    // the live numbers of a chat are kept too
    const liveDir = tmp('eval-persist-live')
    const live = new EvalLedger(liveDir)
    live.observe('L/Agent', 'claude', usage('u2', NOW, 7, 'claude-opus-5-5'))
    live.stop()
    expect(new EvalLedger(liveDir).chatActivity('L/Agent')).toMatchObject({ tokens: 7, calls: 1 })
  })
})
