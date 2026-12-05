// The panels the Ranking table's headers open: every column has its words, and the score's say the weights in use.
import { describe, expect, test } from 'bun:test'
import { columnHelp, RANKING_COLUMNS, weightsWords } from '../shared/ranking-help.ts'

const ctx = { preset: 'balanced', weights: { delivery: 25, quality: 30, gate: 20, stability: 15, efficiency: 10 }, role: 'task', minSample: 5 } as const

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
})
