// Settings → Models → Ranking's engine: the rows a ranking is made of, over the finished tasks the evaluation ledger keeps.
// Every row comes from numbers something recorded, so these tests build records the way the ledger does and check what the
// weights, the filters, the roles, the signals and the external benchmark make of them.
import { describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EvalTaskRecord } from '../server/live/eval-ledger.ts'
import { computeModelRanking, RANKING_PRESETS, type RankingInput, readExternalBenchmark } from '../server/live/model-ranking.ts'
import { RANKING_COLUMNS } from '../shared/ranking-help.ts'
import { Settings } from '../server/live/settings.ts'
import type { RankingWeights } from '../shared/types.ts'
import { tmp } from './tmp.ts'

const NOW = 1_760_000_000_000
const DAY = 86_400_000
const WEIGHTS: RankingWeights = { delivery: 25, quality: 30, gate: 20, stability: 15, efficiency: 10 }
const SPACES = [
  { key: '~', name: 'home' },
  { key: 'gtm', name: 'gtm' },
  { key: 'herdr-projects', name: 'Herdr Projects' },
  { key: 'lilla-varlden', name: 'lilla-varlden' },
]

/** a finished task's record, as the ledger keeps it, with what a test needs changed */
function task(key: string, id: string, o: Partial<EvalTaskRecord> = {}): EvalTaskRecord {
  return {
    id,
    title: `task ${id}`,
    space: 'gtm',
    created: NOW - 4 * DAY,
    started: NOW - 3 * DAY,
    reportedAt: NOW - 2 * DAY,
    doneAt: NOW - DAY,
    outcome: 'merged',
    primaryKey: key,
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

/** a settings store of its own: the test home is fresh, so one level's values never reach the next test */
function settings(seed?: (s: Settings) => void) {
  process.env.SHEPHERDR_HOME = tmp('ranking-home')
  const s = new Settings()
  seed?.(s)
  return s
}

function input(tasks: EvalTaskRecord[], o: Partial<RankingInput> = {}): RankingInput {
  return {
    now: NOW,
    tasks,
    customWeights: { ...WEIGHTS },
    runOuts: [],
    settings: settings(),
    host: 'box',
    spaces: SPACES,
    ...o,
  }
}

function rowOf(r: ReturnType<typeof computeModelRanking>, key: string) {
  const row = r.rows.find((x) => x.key === key)
  if (!row) throw new Error(`no row for ${key}`)
  return row
}

/** the quality sub-score of a model whose finished tasks are the records given, each with what it changes */
function qualityOf(key: string, records: Partial<EvalTaskRecord>[]) {
  return rowOf(computeModelRanking(input(records.map((o, i) => task(key, `T-${i}`, o)))), key).subScores.quality
}

describe('the rows of a ranking', () => {
  test('the five CLIs get a row each, with their names, their numbers and their rank', () => {
    const claude = ['claude/claude-opus-5-5', ['C-1', 'C-2', 'C-3', 'C-4', 'C-5']] as const
    const tasks: EvalTaskRecord[] = [
      ...claude[1].map((id, i) => task(claude[0], id, { reviews: 1 + (i % 2), humanTurns: i, wallMs: (60 + i) * 60_000, activeMs: (30 + i) * 60_000 })),
      ...['X-1', 'X-2', 'X-3', 'X-4', 'X-5'].map((id, i) => task('codex/gpt-6-sol', id, { space: i % 2 ? 'gtm' : 'herdr-projects', reviews: 2, activeMs: 45 * 60_000 })),
      ...['P-1', 'P-2', 'P-3', 'P-4', 'P-5'].map((id, i) =>
        task('pi.spark/qwen3.8-flash-next', id, { space: 'lilla-varlden', humanTurns: 3, activeMs: 90 * 60_000, tokens: 90_000, calls: 12, cost: 0.02 + i * 0.001 }),
      ),
      ...['O-1', 'O-2', 'O-3', 'O-4', 'O-5'].map((id) => task('opencode.opencode-go/deepseek-v4.1-flash', id, { space: 'herdr-projects', humanTurns: 1, tokens: 70_000, calls: 9, cost: 0.01 })),
      ...['A-1', 'A-2', 'A-3', 'A-4', 'A-5'].map((id) => task('agy/gemini-3.8-flash', id, { space: 'gtm', reviews: 3, humanTurns: 2, wallMs: 120 * 60_000 })),
    ]
    const ranking = computeModelRanking(
      input(tasks, {
        runOuts: [{ at: NOW - 2 * DAY, key: 'claude/claude-opus-5-5', chat: 'C-1/Agent', role: 'task', reason: 'Out of credit', words: 'credit' }],
        externalBench: new Map([
          ['codex/gpt-6-sol', { score: 71.2, verdict: 'Solid' }],
          ['opencode-go/deepseek-v4.1-flash', { score: 66 }],
        ]),
      }),
    )
    expect(ranking.rows).toHaveLength(5)
    expect(ranking.query).toEqual({ role: 'task', preset: 'balanced', cleanOnly: true, byEffort: false, minSample: 5, days: null, space: null })
    expect(ranking.weights).toEqual(RANKING_PRESETS.balanced)
    expect(ranking.customWeights).toEqual(WEIGHTS)
    expect(ranking.totalTasks).toBe(25)
    const claudeRow = rowOf(ranking, 'claude/claude-opus-5-5')
    expect(claudeRow).toMatchObject({ provider: 'claude', providerName: 'Claude Code', harness: 'claude', harnessName: 'Claude Code', local: false, tasks: 5, merged: 5, mergeRate: 1 })
    expect(claudeRow.label).not.toBe('')
    expect(claudeRow.label).not.toContain('/')
    expect(claudeRow.medianActiveMs).toBe(32 * 60_000)
    expect(claudeRow.timeSource).toBe('active')
    expect(claudeRow.medianTokens).toBeNull()
    expect(claudeRow.medianCost).toBeNull()
    expect(claudeRow.runOuts).toBe(1)
    expect(claudeRow.runOutsPer10).toBe(2)
    // a provider of pi's or OpenCode's row, and its own model name
    expect(rowOf(ranking, 'pi.spark/qwen3.8-flash-next')).toMatchObject({
      provider: 'pi.spark',
      providerName: 'Spark (local)',
      harness: 'pi',
      harnessName: 'pi',
      local: true,
      medianTokens: 90_000,
      medianCalls: 12,
    })
    expect(rowOf(ranking, 'pi.spark/qwen3.8-flash-next').medianCost).toBe(0.022)
    expect(rowOf(ranking, 'agy/gemini-3.8-flash')).toMatchObject({ harnessName: 'Antigravity', avgRounds: 3, medianActiveMs: 120 * 60_000, timeSource: 'wall' })
    expect(rowOf(ranking, 'opencode.opencode-go/deepseek-v4.1-flash')).toMatchObject({ harnessName: 'OpenCode', providerName: 'OpenCode Go' })
    // the external benchmark is shown beside the recorded numbers, found by a key without its harness
    expect(ranking.hasExternalBench).toBe(true)
    expect(rowOf(ranking, 'codex/gpt-6-sol')).toMatchObject({ externalScore: 71.2, externalVerdict: 'Solid' })
    expect(rowOf(ranking, 'opencode.opencode-go/deepseek-v4.1-flash').externalScore).toBe(66)
    expect(rowOf(ranking, 'claude/claude-opus-5-5').externalScore).toBeUndefined()
    // every row that can be ranked has one, first to last
    expect(ranking.rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5])
    // its spaces, biggest first, with the names the sidebar gives them
    expect(claudeRow.spaces).toEqual([
      { space: 'gtm', spaceName: 'gtm', tasks: 5, merged: 5, avgRounds: expect.any(Number), firstPassRate: expect.any(Number), gatePassRate: 1, medianActiveMs: 32 * 60_000 },
    ])
    expect(rowOf(ranking, 'codex/gpt-6-sol').spaces.map((s) => s.space)).toEqual(['herdr-projects', 'gtm'])
    // the newest tasks behind the row, with the human's rating when there is one
    expect(claudeRow.recent).toHaveLength(5)
    expect(claudeRow.recent[0]).toMatchObject({ id: expect.any(String), spaceName: 'gtm', outcome: 'merged', at: expect.any(Number), activeMs: expect.any(Number), switched: false })
    expect(ranking.spaces.map((s) => s.key)).toEqual(['gtm', 'herdr-projects', 'lilla-varlden'])
  })

  test('a mixed task is left out of the numbers, and the takeover stays on the model that fell off', () => {
    const key = 'claude/claude-opus-5-5'
    const tasks = [
      task(key, 'C-1'),
      task(key, 'C-2'),
      task(key, 'C-3'),
      task(key, 'C-4', { switched: true, tookOverFrom: key, tookOverWhy: 'Out of credit', outcome: 'closed', reviews: 4 }),
      task(key, 'C-5', { switched: true, tookOverFrom: key, outcome: 'closed' }),
    ]
    // the clean numbers leave the two mixed ones out, but their takeovers count against the model that fell off
    const clean = rowOf(computeModelRanking(input(tasks, { query: { minSample: 1 } })), key)
    expect(clean).toMatchObject({ tasks: 3, merged: 3, takeovers: 2 })
    expect(clean.takeoverRate).toBe(0.4)
    expect(clean.signal).toBe('review')
    expect(clean.reasons).toContain('taken over on 40% of its tasks')
    // --all counts them in, and the rate keeps the same denominator
    const all = rowOf(computeModelRanking(input(tasks, { query: { cleanOnly: false, minSample: 1 } })), key)
    expect(all).toMatchObject({ tasks: 5, takeovers: 2 })
    expect(all.takeoverRate).toBe(0.4)
    // a backup start is a takeover of the model that started it too, and the rescuer keeps its clean numbers
    const rescued = [
      task(key, 'C-6', { switched: true, tookOverFrom: key }),
      task('pi.spark/qwen3.8-flash-next', 'P-1', { switched: true, onBackup: true }),
      task('pi.spark/qwen3.8-flash-next', 'P-2'),
      task('pi.spark/qwen3.8-flash-next', 'P-3'),
      task('pi.spark/qwen3.8-flash-next', 'P-4'),
      task('pi.spark/qwen3.8-flash-next', 'P-5'),
    ]
    const r = computeModelRanking(input(rescued, { query: { minSample: 1 } }))
    expect(rowOf(r, key)).toMatchObject({ tasks: 0, takeovers: 1 })
    expect(rowOf(r, key).takeoverRate).toBe(1)
    expect(rowOf(r, 'pi.spark/qwen3.8-flash-next')).toMatchObject({ tasks: 4, takeovers: 1 })
    expect(rowOf(r, 'pi.spark/qwen3.8-flash-next').takeoverRate).toBe(0.2)
  })

  test('one row per model and effort when asked, and the settings slot a click edits otherwise', () => {
    const s = settings((x) => {
      x.set('task.agent', 'claude')
      x.set('task.model', 'claude-opus-5-5')
      x.set('task.fallback', 'codex')
      x.set('backup.model', 'gpt-6-sol')
    })
    const tasks = [
      task('claude/claude-opus-5-5', 'C-1', { primaryEffort: 'high', activeMs: 60_000 }),
      task('claude/claude-opus-5-5', 'C-2', { primaryEffort: 'high', activeMs: 60_000 }),
      task('claude/claude-opus-5-5', 'C-3', { primaryEffort: 'low', activeMs: 30_000 }),
      task('claude/claude-opus-5-5', 'C-4', { primaryEffort: 'low', activeMs: 30_000 }),
      task('codex/gpt-6-sol', 'X-1', { activeMs: 90_000 }),
      task('codex/gpt-6-sol', 'X-2', { activeMs: 90_000 }),
    ]
    const byModel = computeModelRanking(input(tasks, { settings: s }))
    const claudeRow = rowOf(byModel, 'claude/claude-opus-5-5')
    expect(claudeRow.tasks).toBe(4)
    expect(claudeRow.configured).toBe('primary')
    expect(claudeRow.editTarget).toEqual({ row: 'p:box:gtm', slot: 'task:0' })
    expect(rowOf(byModel, 'codex/gpt-6-sol').configured).toBe('backup')
    expect(rowOf(byModel, 'codex/gpt-6-sol').editTarget).toEqual({ row: 'p:box:gtm', slot: 'task:1' })
    // one row a model and effort, with the effort in its label and no slot to edit
    const byEffort = computeModelRanking(input(tasks, { settings: s, query: { byEffort: true } }))
    expect(byEffort.rows.map((r) => [r.key, r.effort, r.tasks, r.label]).sort((a, b) => String(a[3]).localeCompare(String(b[3])))).toEqual([
      ['codex/gpt-6-sol', undefined, 2, 'GPT-6-Sol'],
      ['claude/claude-opus-5-5', 'high', 2, 'Opus 5.5 (high)'],
      ['claude/claude-opus-5-5', 'low', 2, 'Opus 5.5 (low)'],
    ])
    expect(byEffort.rows.every((r) => r.editTarget === undefined)).toBe(true)
    // a model Settings put nowhere, and a space that is the home one: the machine's row
    const home = computeModelRanking(input([task('agy/gemini-3.8-flash', 'A-1', { space: '~' }), task('agy/gemini-3.8-flash', 'A-2', { space: '~' })], { settings: s }))
    expect(rowOf(home, 'agy/gemini-3.8-flash')).toMatchObject({ configured: 'inactive' })
    expect(rowOf(home, 'agy/gemini-3.8-flash').editTarget).toBeUndefined()
    const cards = settings((x) => {
      x.set('task.agent', 'claude')
      x.set('task.model', 'claude-opus-5-5', { space: '~' })
    })
    const atHome = computeModelRanking(input([task('claude/claude-opus-5-5', 'C-9', { space: '~' })], { settings: cards, spaces: [{ key: '~', name: 'home' }] }))
    expect(rowOf(atHome, 'claude/claude-opus-5-5').editTarget).toEqual({ row: 'm:box', slot: 'task:0' })
  })

  test('a low sample keeps its numbers and loses its rank, after the rows that can be ranked', () => {
    const tasks = [...['C-1', 'C-2', 'C-3', 'C-4', 'C-5', 'C-6'].map((id) => task('claude/claude-opus-5-5', id)), ...['X-1', 'X-2'].map((id) => task('codex/gpt-6-sol', id))]
    const ranking = computeModelRanking(input(tasks, { query: { minSample: 5 } }))
    expect(ranking.rows.map((r) => [r.key, r.rank, r.lowSample, r.signal])).toEqual([
      ['claude/claude-opus-5-5', 1, false, expect.any(String)],
      ['codex/gpt-6-sol', null, true, 'low-sample'],
    ])
    expect(rowOf(ranking, 'codex/gpt-6-sol').reasons).toEqual(['Low sample (2 of 5 min)'])
    expect(rowOf(ranking, 'codex/gpt-6-sol').tasks).toBe(2)
    // a floor of zero (or no sense at all) is the default five, and one task's row is low
    const dflt = computeModelRanking(input([task('codex/gpt-6-sol', 'X-1')], { query: { minSample: 0 } }))
    expect(rowOf(dflt, 'codex/gpt-6-sol').lowSample).toBe(true)
    expect(rowOf(dflt, 'codex/gpt-6-sol').reasons).toEqual(['Low sample (1 of 5 min)'])
  })

  test('the window and the space filter narrow what counts, and the spaces list says where it came from', () => {
    const tasks = [
      task('claude/claude-opus-5-5', 'C-1', { space: 'gtm' }),
      task('claude/claude-opus-5-5', 'C-2', { space: 'herdr-projects' }),
      task('codex/gpt-6-sol', 'X-1', { space: 'gtm', doneAt: NOW - 40 * DAY }),
      task('agy/gemini-3.8-flash', 'A-1', { space: 'nowhere' }),
    ]
    const ranking = computeModelRanking(input(tasks, { query: { days: 30 } }))
    expect(ranking.query.days).toBe(30)
    expect(ranking.totalTasks).toBe(3)
    expect(ranking.spaces).toEqual([
      { key: 'gtm', name: 'gtm' },
      { key: 'herdr-projects', name: 'Herdr Projects' },
      { key: 'nowhere', name: 'nowhere' },
    ])
    expect(ranking.rows.some((r) => r.key === 'codex/gpt-6-sol')).toBe(false)
    // one space's tasks only; a space the sidebar has no name for is named by its key
    const one = computeModelRanking(input(tasks, { query: { space: 'gtm', days: 30 } }))
    expect(one.query.space).toBe('gtm')
    expect(one.totalTasks).toBe(1)
    expect(rowOf(one, 'claude/claude-opus-5-5').spaces).toEqual([{ space: 'gtm', spaceName: 'gtm', tasks: 1, merged: 1, avgRounds: 1, firstPassRate: 1, gatePassRate: 1, medianActiveMs: null }])
    expect(rowOf(one, 'claude/claude-opus-5-5').recent[0]).toMatchObject({ spaceName: 'gtm' })
    const unnamed = computeModelRanking(input(tasks))
    expect(rowOf(unnamed, 'agy/gemini-3.8-flash').spaces[0]).toMatchObject({ space: 'nowhere', spaceName: 'nowhere' })
    // days that make no sense (none, zero, negative, not a number) mean every task kept
    for (const days of [0, -3, Number.NaN]) {
      const all = computeModelRanking(input(tasks, { query: { days } }))
      expect(all.query.days).toBeNull()
      expect(all.totalTasks).toBe(4)
    }
  })

  test('the presets weigh the parts their own way, the custom one is the human’s, and an override wins part by part', () => {
    expect(RANKING_PRESETS.quality).toEqual({ delivery: 20, quality: 45, gate: 25, stability: 10, efficiency: 0 })
    expect(RANKING_PRESETS.reliability).toEqual({ delivery: 25, quality: 15, gate: 15, stability: 40, efficiency: 5 })
    expect(RANKING_PRESETS.efficiency).toEqual({ delivery: 20, quality: 20, gate: 10, stability: 10, efficiency: 40 })
    const tasks = ['C-1', 'C-2', 'C-3', 'C-4', 'C-5'].map((id) => task('claude/claude-opus-5-5', id, { activeMs: 60_000, humanTurns: 1 }))
    for (const preset of ['quality', 'reliability', 'efficiency'] as const) {
      const r = computeModelRanking(input(tasks, { query: { preset } }))
      expect(r.query.preset).toBe(preset)
      expect(r.weights).toEqual(RANKING_PRESETS[preset])
      expect(r.rows[0]?.score).not.toBeNull()
    }
    const custom = { delivery: 40, quality: 0, gate: 0, stability: 60, efficiency: 0 }
    const made = computeModelRanking(input(tasks, { customWeights: custom, query: { preset: 'custom' } }))
    expect(made.weights).toEqual(custom)
    // the screen's own sliders override the preset, and a negative or nonsensical part is left as the preset had it
    const overridden = computeModelRanking(input(tasks, { query: { weights: { delivery: 100, quality: -5, gate: Number.NaN, stability: 1 } } }))
    expect(overridden.weights).toEqual({ delivery: 100, quality: 30, gate: 20, stability: 1, efficiency: 10 })
    // a preset nothing knows (a caller's mistake) is the balanced one
    const unknown = computeModelRanking(input(tasks, { query: { preset: 'nope' as never } }))
    expect(unknown.weights).toEqual(RANKING_PRESETS.balanced)
    // weights that leave every part out have no score to weigh: null, never zero
    const zero = computeModelRanking(input(tasks, { query: { weights: { delivery: 0, quality: 0, gate: 0, stability: 0, efficiency: 0 } } }))
    expect(zero.rows[0]?.score).toBeNull()
    expect(zero.rows[0]?.rank).toBe(1)
    // a custom preset whose only weights are zeroed by the screen still has the human's own preset beside it
    expect(zero.customWeights).toEqual(WEIGHTS)
  })

  test('each part of the score is null when nothing recorded can say it, and the score weighs only what is there', () => {
    // a task no review round saw (a closed one) has no review numbers, and its gate runs are known
    const closed = computeModelRanking(input([task('claude/claude-opus-5-5', 'C-1', { outcome: 'closed', reviews: 0, gatePassed: 0, gateRefused: 1, preflightPassed: 0, preflightRefused: 0 })]))
    const row = rowOf(closed, 'claude/claude-opus-5-5')
    expect(row.subScores.quality).toBeNull()
    expect(row.subScores.delivery).toBe(0)
    expect(row.subScores.gate).toBe(0)
    expect(row.mergeRate).toBe(0)
    expect(row.avgRounds).toBeNull()
    expect(row.firstPassRate).toBeNull()
    expect(row.extraRoundsRate).toBeNull()
    // the human's ratings alone can say quality when no round was recorded
    const rated = computeModelRanking(input([task('claude/claude-opus-5-5', 'C-2', { reviews: 0, rating: { vote: 'up', at: NOW } })]))
    expect(rowOf(rated, 'claude/claude-opus-5-5').subScores.quality).toBe(100)
    expect(rowOf(rated, 'claude/claude-opus-5-5').ratingsUp).toBe(1)
    expect(rowOf(rated, 'claude/claude-opus-5-5').ratingTags).toEqual({})
    // the pre-flight alone counts when the gate did not run, and the gate alone when no pre-flight did
    const preflightOnly = computeModelRanking(input([task('claude/claude-opus-5-5', 'C-3', { gatePassed: 0, gateRefused: 0 })]))
    expect(rowOf(preflightOnly, 'claude/claude-opus-5-5').subScores.gate).toBe(100)
    const neither = computeModelRanking(input([task('claude/claude-opus-5-5', 'C-4', { gatePassed: 0, gateRefused: 0, preflightPassed: 0, preflightRefused: 0 })]))
    expect(rowOf(neither, 'claude/claude-opus-5-5').subScores.gate).toBeNull()
    // the human's turns alone are the best efficiency there is when nothing else was recorded
    expect(rowOf(neither, 'claude/claude-opus-5-5').subScores.efficiency).toBe(100)
    expect(rowOf(neither, 'claude/claude-opus-5-5').score).not.toBeNull()
  })

  test('the review part of the quality is out of 100: the first pass, the rounds and the extra rounds on one scale', () => {
    // every reviewed task merged after one round: the first pass is 1, 50 points, and one round is a rounds score of 100, half of it 50
    expect(qualityOf('claude/claude-opus-5-5', [{ reviews: 1 }, { reviews: 1 }, { reviews: 1 }])).toBe(100)
    // two tasks at one round (a first pass of 0.5, 25 points) and two at three rounds: an average of 2, a rounds score of (4 - 2) / 3 * 100 = 66.7, half of it 33.3; 25 + 33.3 = 58.3
    expect(qualityOf('codex/gpt-6-sol', [{ reviews: 1 }, { reviews: 1 }, { reviews: 3 }, { reviews: 3 }])).toBe(58.3)
    // an average of four rounds leaves the rounds half at 0: one task at one round (25 points) and one at seven, an average of 4
    expect(qualityOf('pi.spark/qwen3.8-flash-next', [{ reviews: 1 }, { reviews: 7 }])).toBe(25)
    // five rounds a task is no rounds score at all, and the quality never goes below 0
    expect(qualityOf('agy/gemini-3.8-flash', [{ reviews: 5 }, { reviews: 5 }])).toBe(0)
    // every reviewed task got one more round from its coordinator: two rounds (33.3 from the rounds half), less 30 points, 3.3
    expect(
      qualityOf('opencode.opencode-go/deepseek-v4.1-flash', [
        { reviews: 2, reviewsAdded: 1 },
        { reviews: 2, reviewsAdded: 1 },
      ]),
    ).toBe(3.3)
    // two models with different review histories: 100 and 33.3 (the rounds half saturated the clamp, so both read 100 before the fix)
    expect(qualityOf('claude/claude-opus-5-5', [{ reviews: 1 }, { reviews: 1 }, { reviews: 1 }])).toBe(100)
    expect(qualityOf('codex/gpt-6-sol', [{ reviews: 2 }, { reviews: 2 }, { reviews: 2 }])).toBe(33.3)
  })

  test('the human’s ratings blend in at 20% from three of them, and alone when no task had a review round', () => {
    const up = { vote: 'up' as const, at: NOW }
    const down = { vote: 'down' as const, at: NOW }
    // three ratings: 80% of the review part (one round: 100) and 20% of the up votes (2 of 3: 66.7), 80 + 13.3 = 93.3
    expect(
      qualityOf('claude/claude-opus-5-5', [
        { reviews: 1, rating: up },
        { reviews: 1, rating: up },
        { reviews: 1, rating: down },
      ]),
    ).toBe(93.3)
    // two ratings are too few to blend: the review part alone, 100 at one round
    expect(
      qualityOf('codex/gpt-6-sol', [
        { reviews: 1, rating: up },
        { reviews: 1, rating: down },
      ]),
    ).toBe(100)
    // three down votes on tasks at two rounds: 80% of 33.3 and none of the up votes, 26.7
    expect(
      qualityOf('agy/gemini-3.8-flash', [
        { reviews: 2, rating: down },
        { reviews: 2, rating: down },
        { reviews: 2, rating: down },
      ]),
    ).toBe(26.7)
    // no reviewed task: the quality is the share of up votes, 2 of 3 ratings, 66.7
    expect(
      qualityOf('pi.spark/qwen3.8-flash-next', [
        { reviews: 0, rating: up },
        { reviews: 0, rating: up },
        { reviews: 0, rating: down },
      ]),
    ).toBe(66.7)
  })

  test('the medians of time, tokens, calls, cost and ratings, and the rounds a task needed', () => {
    const tasks = [
      task('claude/claude-opus-5-5', 'C-1', { activeMs: 10 * 60_000, reviews: 1, humanTurns: 0, rating: { vote: 'up', tags: ['tests'], at: NOW } }),
      task('claude/claude-opus-5-5', 'C-2', { activeMs: 20 * 60_000, reviews: 2, humanTurns: 2, rating: { vote: 'down', tags: ['scope', 'tests'], at: NOW } }),
      task('claude/claude-opus-5-5', 'C-3', { activeMs: 90 * 60_000, reviews: 3, humanTurns: 4, rating: { vote: 'up', at: NOW } }),
      task('claude/claude-opus-5-5', 'C-4', { activeMs: 120 * 60_000, reviews: 4, humanTurns: 1, calls: 10, tokens: 1000 }),
      task('claude/claude-opus-5-5', 'C-5', { activeMs: 150 * 60_000, reviews: 3, reviewsAdded: 1, humanTurns: 3, calls: 30, tokens: 3000, cost: 0.3 }),
    ]
    const row = rowOf(computeModelRanking(input(tasks)), 'claude/claude-opus-5-5')
    // the median of an odd list is its middle, and of an even one the mean of its two
    expect(row.medianActiveMs).toBe(90 * 60_000)
    expect(row.timeSource).toBe('active')
    expect(row.medianHumanTurns).toBe(2)
    expect(row.medianTokens).toBe(2000)
    expect(row.medianCalls).toBe(20)
    expect(row.medianCost).toBe(0.3)
    expect(row.avgRounds).toBe(13 / 5)
    expect(row.roundDist).toEqual([1, 1, 2, 1])
    expect(row.firstPassRate).toBe(0.2)
    expect(row.extraRoundsRate).toBe(0.2)
    expect(row.ratingsUp).toBe(2)
    expect(row.ratingsDown).toBe(1)
    expect(row.ratingTags).toEqual({ tests: 2, scope: 1 })
    // only the wall time known: the median is of that, and it says so
    const wall = computeModelRanking(input([task('codex/gpt-6-sol', 'X-1', { wallMs: 60_000 }), task('codex/gpt-6-sol', 'X-2', { wallMs: 120_000 })]))
    expect(rowOf(wall, 'codex/gpt-6-sol')).toMatchObject({ medianActiveMs: 90_000, timeSource: 'wall' })
    // neither known: no time at all, and the row says so
    const none = computeModelRanking(input([task('pi.spark/qwen3.8-flash-next', 'P-1')]))
    expect(rowOf(none, 'pi.spark/qwen3.8-flash-next')).toMatchObject({ medianActiveMs: null, timeSource: 'none' })
  })

  test('the signals and the reasons they give, in the order review comes before watch', () => {
    const fine = computeModelRanking(input(['C-1', 'C-2', 'C-3', 'C-4', 'C-5'].map((id) => task('claude/claude-opus-5-5', id, { activeMs: 30 * 60_000, humanTurns: 1 }))))
    expect(rowOf(fine, 'claude/claude-opus-5-5').signal).toBe('keep')
    expect(rowOf(fine, 'claude/claude-opus-5-5').reasons).toEqual(['Consistent across delivery, review and stability'])
    // a stalled task and two rounds a task: watch, and the numbers that made it
    const watch = computeModelRanking(input(['C-1', 'C-2', 'C-3', 'C-4', 'C-5'].map((id, i) => task('claude/claude-opus-5-5', id, { stalled: i < 2, reviews: 3, activeMs: 30 * 60_000 }))))
    expect(rowOf(watch, 'claude/claude-opus-5-5').signal).toBe('watch')
    expect(rowOf(watch, 'claude/claude-opus-5-5').reasons).toContain('stalled on 40% of its tasks')
    expect(rowOf(watch, 'claude/claude-opus-5-5').reasons).toContain('3 review rounds a task')
    // a low score, a takeover, a refusal by the gate and a low delivery each say review
    const bad = computeModelRanking(
      input(
        [
          task('codex/gpt-6-sol', 'X-1', { outcome: 'closed', switched: true, tookOverFrom: 'codex/gpt-6-sol', gateRefused: 1, preflightRefused: 1, reviews: 4 }),
          task('codex/gpt-6-sol', 'X-2', { switched: true, tookOverFrom: 'codex/gpt-6-sol', reviews: 4, gateRefused: 1, preflightRefused: 1 }),
          task('codex/gpt-6-sol', 'X-3', { outcome: 'closed', reviews: 4, gateRefused: 1, preflightRefused: 1 }),
          ...['X-4', 'X-5'].map((id) => task('codex/gpt-6-sol', id, { reviews: 4, gateRefused: 1, preflightRefused: 1 })),
        ],
        { query: { minSample: 1 } },
      ),
    )
    const x = rowOf(bad, 'codex/gpt-6-sol')
    expect(x.signal).toBe('review')
    expect(x.reasons).toContain('taken over on 40% of its tasks')
    expect(x.reasons).toContain('delivered 67% of its tasks')
    expect(x.reasons).toContain('4 review rounds a task')
    expect(x.reasons).toContain('the gate refused 50% of its runs')
    // the human's down votes alone can make a row a watch
    const disliked = computeModelRanking(input(['A-1', 'A-2', 'A-3', 'A-4', 'A-5'].map((id) => task('agy/gemini-3.8-flash', id, { rating: { vote: 'down', at: NOW }, activeMs: 30 * 60_000 }))))
    expect(rowOf(disliked, 'agy/gemini-3.8-flash').reasons).toContain("5 of the human's ratings down")
    // a run-out per task at the watch share
    const runOut = computeModelRanking(
      input(
        ['O-1', 'O-2', 'O-3', 'O-4', 'O-5'].map((id) => task('opencode.opencode-go/deepseek-v4.1-flash', id, { activeMs: 30 * 60_000 })),
        {
          runOuts: ['O-1', 'O-2', 'O-3', 'O-4', 'O-5'].map((chat) => ({
            at: NOW - DAY,
            key: 'opencode.opencode-go/deepseek-v4.1-flash',
            chat: `${chat}/Agent`,
            role: 'task' as const,
            reason: 'Out',
            words: 'out',
          })),
        },
      ),
    )
    expect(rowOf(runOut, 'opencode.opencode-go/deepseek-v4.1-flash').reasons).toContain('10 run-outs per 10 tasks')
  })

  test('the reviewer role ranks who reviewed the rounds, and the rounds given back', () => {
    const tasks = [
      task('claude/claude-opus-5-5', 'C-1', {
        reviews: 2,
        reviewerRuns: [
          { key: 'codex/gpt-6-sol', round: 1, at: NOW - 2 * DAY },
          { key: 'codex/gpt-6-sol', round: 2, at: NOW - DAY, lost: true },
        ],
      }),
      task('claude/claude-opus-5-5', 'C-2', { reviewerRuns: [{ key: 'codex/gpt-6-sol', round: 1, at: NOW - DAY }] }),
      task('claude/claude-opus-5-5', 'C-3', { switched: true, reviewerRuns: [{ key: 'codex/gpt-6-sol', round: 1, at: NOW - DAY }] }),
      task('claude/claude-opus-5-5', 'C-4', { reviewerRuns: [{ key: 'pi.spark/qwen3.8-flash-next', effort: 'high', round: 1, at: NOW - DAY, lost: true }] }),
    ]
    const ranking = computeModelRanking(
      input(tasks, {
        query: { role: 'reviewer', minSample: 2 },
        runOuts: [{ at: NOW - DAY, key: 'codex/gpt-6-sol', chat: 'C-1/Reviewer', role: 'reviewer', reason: 'Out', words: 'out' }],
        externalBench: new Map([['codex/gpt-6-sol', { score: 80 }]]),
        settings: settings((s) => {
          s.set('reviewer.agent', 'codex')
          s.set('reviewer.model', 'gpt-6-sol')
        }),
      }),
    )
    expect(ranking.query.role).toBe('reviewer')
    expect(ranking.rows).toHaveLength(2)
    const codex = rowOf(ranking, 'codex/gpt-6-sol')
    expect(codex).toMatchObject({ tasks: 2, merged: 2, closed: 1, mergeRate: 2 / 3, reviewedTasks: 2, runOuts: 1, externalScore: 80 })
    expect(codex.avgRounds).toBe(1.5)
    expect(codex.subScores).toEqual({ delivery: 66.7, quality: null, gate: null, stability: 26.7, efficiency: null })
    expect(codex.configured).toBe('primary')
    expect(codex.editTarget).toEqual({ row: 'p:box:gtm', slot: 'reviewer:0' })
    expect(codex.recent).toHaveLength(2)
    expect(codex.spaces).toHaveLength(1)
    // the reviewer that got its one round back is a low sample, after the row that can be ranked
    const pi = rowOf(ranking, 'pi.spark/qwen3.8-flash-next')
    expect(pi).toMatchObject({ tasks: 1, merged: 0, closed: 1, mergeRate: 0, lowSample: true, rank: null })
    expect(pi.reasons).toEqual(['Low sample (1 of 2 min)'])
    expect(pi.signal).toBe('low-sample')
    // with cleanOnly off, the mixed task's rounds count too
    const all = computeModelRanking(input(tasks, { query: { role: 'reviewer', cleanOnly: false, minSample: 2 } }))
    expect(rowOf(all, 'codex/gpt-6-sol').tasks).toBe(3)
    // one row a reviewer and effort when asked
    const byEffort = computeModelRanking(input(tasks, { query: { role: 'reviewer', byEffort: true, cleanOnly: false } }))
    expect(byEffort.rows.map((r) => [r.key, r.effort, r.tasks]).sort()).toEqual([
      ['codex/gpt-6-sol', undefined, 3],
      ['pi.spark/qwen3.8-flash-next', 'high', 1],
    ])
    expect(byEffort.rows.find((r) => r.effort === 'high')?.label).toBe('qwen3.8-flash-next (high)')
    expect(byEffort.rows.every((r) => r.editTarget === undefined)).toBe(true)
  })

  test('every rank sorts by score, then tasks, then key', () => {
    // three models with the same numbers but different task counts, and two with the same everything: the key decides
    const tasks = [
      ...['C-1', 'C-2', 'C-3'].map((id) => task('claude/claude-opus-5-5', id, { activeMs: 30 * 60_000 })),
      ...['X-1', 'X-2', 'X-3', 'X-4'].map((id) => task('codex/gpt-6-sol', id, { activeMs: 30 * 60_000 })),
      ...['A-1', 'A-2'].map((id) => task('agy/gemini-3.8-flash', id, { activeMs: 30 * 60_000 })),
      ...['P-1', 'P-2'].map((id) => task('pi.spark/qwen3.8-flash-next', id, { activeMs: 30 * 60_000 })),
    ]
    const ranking = computeModelRanking(input(tasks, { query: { minSample: 1 } }))
    expect(ranking.rows.map((r) => [r.key, r.tasks, r.rank])).toEqual([
      ['codex/gpt-6-sol', 4, 1],
      ['claude/claude-opus-5-5', 3, 2],
      ['agy/gemini-3.8-flash', 2, 3],
      ['pi.spark/qwen3.8-flash-next', 2, 4],
    ])
  })
})

describe('the external benchmark file', () => {
  test('a semicolon file with a decimal comma and a verdict, and a comma file with a thousands comma', () => {
    const dir = tmp('bench-csv')
    const semi = join(dir, 'semi.csv')
    writeFileSync(
      semi,
      ['model;index;verdict', 'opencode-go/deepseek-v4.1-flash;92,932;Strong', ';80;nobody', 'no-index;', 'claude/claude-opus-5-5;88.4;', '"a,b";91;Quoted', '"say ""hi""";70;Doubled'].join('\n'),
    )
    const bench = readExternalBenchmark(semi)
    expect(bench.get('opencode-go/deepseek-v4.1-flash')).toEqual({ score: 92.932, verdict: 'Strong' })
    expect(bench.get('a,b')).toEqual({ score: 91, verdict: 'Quoted' })
    // a doubled quote inside a quoted cell is one quote
    expect(bench.get('say "hi"')).toEqual({ score: 70, verdict: 'Doubled' })
    expect(bench.get('claude/claude-opus-5-5')).toEqual({ score: 88.4 })
    // the keys a harness-prefixed model is looked up under
    expect(bench.get('deepseek-v4.1-flash')).toEqual({ score: 92.932, verdict: 'Strong' })
    const comma = join(dir, 'comma.csv')
    writeFileSync(comma, 'model,index\n"gpt-6-sol","1,234.5"\nagy/gemini-3.8-flash, 77 %\n')
    const other = readExternalBenchmark(comma)
    expect(other.get('gpt-6-sol')).toEqual({ score: 1234.5 })
    expect(other.get('agy/gemini-3.8-flash')).toEqual({ score: 77 })
  })

  test('a missing, empty or unrecognized file is no benchmark at all', () => {
    const dir = tmp('bench-none')
    expect(readExternalBenchmark(join(dir, 'nope.csv')).size).toBe(0)
    const empty = join(dir, 'empty.csv')
    writeFileSync(empty, '\n\n')
    expect(readExternalBenchmark(empty).size).toBe(0)
    const odd = join(dir, 'odd.csv')
    writeFileSync(odd, 'name;score\nclaude/claude-opus-5-5;90\n')
    expect(readExternalBenchmark(odd).size).toBe(0)
  })

  test('what a row shows of it: the number, the verdict when there is one, and none when nothing matched', () => {
    const dir = tmp('bench-row')
    const file = join(dir, 'bench.csv')
    writeFileSync(file, 'model;index;verdict\nclaude-opus-5-5;88;\n')
    const bench = readExternalBenchmark(file)
    const ranking = computeModelRanking(
      input(
        ['C-1', 'C-2'].map((id) => task('claude/claude-opus-5-5', id)),
        { externalBench: bench, query: { minSample: 1 } },
      ),
    )
    expect(ranking.hasExternalBench).toBe(true)
    expect(rowOf(ranking, 'claude/claude-opus-5-5').externalScore).toBe(88)
    expect(rowOf(ranking, 'claude/claude-opus-5-5').externalVerdict).toBeUndefined()
    // a benchmark whose models none of the rows ran is nothing to show
    const none = computeModelRanking(input([task('codex/gpt-6-sol', 'X-1')], { externalBench: bench }))
    expect(none.hasExternalBench).toBe(false)
    expect(rowOf(none, 'codex/gpt-6-sol').externalScore).toBeUndefined()
  })
})

describe('the 1-day window and the active state', () => {
  test('1 day is the last 24 hours from now, and a thin day keeps its rows as low samples', () => {
    const tasks = [
      task('claude/claude-opus-5-5', 'D-1', { doneAt: NOW - 3_600_000 }),
      task('claude/claude-opus-5-5', 'D-2', { doneAt: NOW - 23 * 3_600_000 }),
      task('claude/claude-opus-5-5', 'D-3', { doneAt: NOW - 25 * 3_600_000 }),
      task('codex/gpt-6-sol', 'D-4', { doneAt: NOW - 30 * 3_600_000 }),
    ]
    const day = computeModelRanking(input(tasks, { query: { days: 1 } }))
    expect(day.query.days).toBe(1)
    expect(day.totalTasks).toBe(2)
    expect(day.rows.map((r) => [r.key, r.tasks, r.lowSample, r.rank])).toEqual([['claude/claude-opus-5-5', 2, true, null]])
    expect(day.rows[0]?.score).not.toBeNull()
  })

  test("the role's own chain decides the state, and a level chain only fills in when it does not hold the model", () => {
    const s = settings((x) => {
      x.set('task.agent', 'claude')
      x.set('task.model', 'claude-opus-5-5')
      x.set('task.fallback', 'claude')
      x.set('backup.model', 'claude-sonnet-5-5')
      // the same model is also task.high's primary: its own chain's backup slot is the one a click edits
      x.set('task.high.agent', 'claude')
      x.set('task.high.model', 'claude-sonnet-5-5')
    })
    const ranking = computeModelRanking(input([task('claude/claude-sonnet-5-5', 'M-1'), task('claude/claude-opus-5-5', 'M-2')], { settings: s }))
    const row = rowOf(ranking, 'claude/claude-sonnet-5-5')
    expect(row.configured).toBe('backup')
    expect(row.editTarget).toEqual({ row: 'p:box:gtm', slot: 'task:1' })
  })

  test('a model in a priority level chain, at any level, is configured', () => {
    const s = settings((x) => {
      x.set('task.agent', 'claude')
      x.set('task.model', 'claude-opus-5-5')
      x.set('task.high.agent', 'claude')
      x.set('task.high.model', 'claude-haiku-5-5')
      x.set('task.critical.agent', 'codex')
      x.set('task.critical.model', 'gpt-6-sol')
      x.set('task.critical.fallback', 'claude')
      x.set('task.critical.fallbackModel', 'claude-sonnet-5-5')
      x.set('reviewer.agent', 'claude')
      x.set('reviewer.model', 'claude-sonnet-5-5')
      // a space's own level chain
      x.set('task.high.fallback', 'agy', { space: 'gtm' })
      x.set('task.high.fallbackModel', 'gemini-3.8-flash', { space: 'gtm' })
    })
    const keys = ['claude/claude-haiku-5-5', 'codex/gpt-6-sol', 'claude/claude-sonnet-5-5', 'agy/gemini-3.8-flash', 'claude/claude-opus-5-5', 'pi/other']
    const tasks = keys.map((k, i) => task(k, `L-${i}`))
    const ranking = computeModelRanking(input(tasks, { settings: s }))
    expect(rowOf(ranking, 'claude/claude-haiku-5-5').configured).toBe('primary')
    expect(rowOf(ranking, 'codex/gpt-6-sol').configured).toBe('primary')
    expect(rowOf(ranking, 'claude/claude-sonnet-5-5').configured).toBe('backup')
    expect(rowOf(ranking, 'agy/gemini-3.8-flash').configured).toBe('backup')
    expect(rowOf(ranking, 'claude/claude-opus-5-5').configured).toBe('primary')
    expect(rowOf(ranking, 'pi/other').configured).toBe('inactive')
    // the level chain edits no slot of the role's own rows
    expect(rowOf(ranking, 'claude/claude-haiku-5-5').editTarget).toBeUndefined()
    // the reviewer role reads the reviewer chain and its levels: the task level chains do not count there
    const reviewers = computeModelRanking(
      input([task('claude/claude-haiku-5-5', 'R-1', { reviewerRuns: [{ key: 'claude/claude-sonnet-5-5', lost: false }] as never })], { settings: s, query: { role: 'reviewer' } }),
    )
    expect(reviewers.rows.find((r) => r.key === 'claude/claude-sonnet-5-5')?.configured).toBe('primary')
  })

  test('the words of every column travel with the rows, in the preset and sample in use', () => {
    const ranking = computeModelRanking(input([task('claude/claude-opus-5-5', 'H-1')], { query: { minSample: 3 } }))
    expect(Object.keys(ranking.help).sort()).toEqual([...RANKING_COLUMNS].sort())
    expect(ranking.help.score?.body.join(' ')).toContain('Balanced preset weighs them 25/30/20/15/10')
    expect(ranking.help.rank?.body.join(' ')).toContain('3 tasks')
    expect(ranking.help.signal?.title).toBe('Signal')
  })

  test('a model blocked by a cap of 0 is configured but marked blocked, its provider too', () => {
    const s = settings((x) => {
      x.set('task.agent', 'claude')
      x.set('task.model', 'claude-opus-5-5')
      x.set('models.maxAtOnce', 'claude/claude-opus-5-5=0, codex=0')
    })
    const ranking = computeModelRanking(input([task('claude/claude-opus-5-5', 'B-1'), task('codex/gpt-6-sol', 'B-2'), task('pi/other', 'B-3')], { settings: s }))
    expect(rowOf(ranking, 'claude/claude-opus-5-5')).toMatchObject({ configured: 'primary', blocked: true })
    expect(rowOf(ranking, 'codex/gpt-6-sol').blocked).toBe(true)
    expect(rowOf(ranking, 'pi/other').blocked).toBe(false)
  })
})
