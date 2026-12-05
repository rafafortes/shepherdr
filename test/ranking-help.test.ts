// The panels the Ranking table's headers open: every column has its words, the score's say the weights in use, and every
// number in the text is one of the marks the formulas read (shared/ranking-marks.ts), so prose cannot drift from them.
import { describe, expect, test } from 'bun:test'
import {
  GATE_GOOD,
  GATE_PART,
  GATE_REVIEW,
  MERGE_GOOD,
  MERGE_REVIEW,
  PREFLIGHT_PART,
  RATINGS_DOWN_WATCH,
  ROUNDS_REVIEW,
  ROUNDS_WATCH,
  RUNOUTS_WATCH,
  SCORE_KEEP,
  SCORE_REVIEW,
  STALL_WATCH,
  TAKEOVER_REVIEW,
  TAKEOVER_WATCH,
  UNREVIEWED_COST,
  VALID_GOOD,
} from '../shared/ranking-marks.ts'
import { columnHelp, RANKING_COLUMNS, weightsWords } from '../shared/ranking-help.ts'

const ctx = { preset: 'balanced', weights: { delivery: 25, quality: 30, gate: 20, stability: 15, efficiency: 10 }, role: 'task', minSample: 5 } as const

/** a mark as the panels write it: 0.9 -> "0.9" and "90%", 75 -> "75" (a percentage only where it is a share) */
const asWritten = (n: number) => [Number.isInteger(n) ? `${n}` : n.toFixed(2).replace(/0$/, ''), ...(n <= 1 ? [`${Math.round(n * 100)}%`] : [])]

describe('the ranking columns help', () => {
  test('every column has a title, a body and what is good, for both roles', () => {
    for (const role of ['task', 'reviewer'] as const) {
      for (const col of RANKING_COLUMNS) {
        const h = columnHelp(col, { ...ctx, role })
        expect(h.title.length).toBeGreaterThan(0)
        expect(h.body.length).toBeGreaterThan(0)
        expect(h.good.length).toBeGreaterThan(0)
      }
    }
  })

  test('the score names its five parts and the weights of the preset in use', () => {
    expect(weightsWords(ctx.weights)).toBe('25/30/20/15/10')
    const text = columnHelp('score', ctx).body.join(' ')
    expect(text).toContain('Balanced preset weighs them 25/30/20/15/10')
    for (const part of ['Delivery', 'Quality', 'Gate', 'Stability', 'Efficiency']) expect(text).toContain(part)
    const custom = columnHelp('score', { ...ctx, preset: 'custom', weights: { delivery: 40, quality: 10, gate: 10, stability: 20, efficiency: 20 } }).body.join(' ')
    expect(custom).toContain('Custom preset weighs them 40/10/10/20/20')
  })

  test('every number in a panel is one of the marks, the weights or the sample size', () => {
    const marks = [
      SCORE_REVIEW,
      SCORE_KEEP,
      ROUNDS_WATCH,
      ROUNDS_REVIEW,
      TAKEOVER_WATCH,
      TAKEOVER_REVIEW,
      STALL_WATCH,
      MERGE_REVIEW,
      MERGE_GOOD,
      GATE_REVIEW,
      GATE_GOOD,
      GATE_PART,
      PREFLIGHT_PART,
      UNREVIEWED_COST,
      RUNOUTS_WATCH,
      RATINGS_DOWN_WATCH,
      VALID_GOOD,
    ]
    // 0 and 100 are the scale of the score, and 1 the place of the best row
    const allowed = new Set<string>(['0', '1', '100', `${ctx.minSample}`, ...Object.values(ctx.weights).map((w) => `${w}`), ...marks.flatMap(asWritten)])
    for (const role of ['task', 'reviewer'] as const) {
      for (const col of RANKING_COLUMNS) {
        const h = columnHelp(col, { ...ctx, role })
        const written = `${h.body.join(' ')} ${h.good}`.match(/\d+(?:\.\d+)?%?/g) ?? []
        const unknown = written.filter((n) => !allowed.has(n))
        expect({ column: col, role, unknown }).toEqual({ column: col, role, unknown: [] })
      }
    }
  })
})
