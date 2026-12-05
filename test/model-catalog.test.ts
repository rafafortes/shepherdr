// The model catalog: which models each CLI lists, by when they were first and last seen, and what changed between two
// reads (appeared, gone, back, free, paid). A fixed clock, and a catalog in memory or in a folder of its own (never the
// operator's Shepherdr home).
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ModelCatalog } from '../server/live/model-catalog.ts'
import type { Model } from '../server/live/models.ts'
import { freeOf, type ModelMeta } from '../shared/model-catalog.ts'
import { tmp } from './tmp.ts'

const at = (iso: string) => Date.parse(iso)
const DAY = 86_400_000
const T0 = at('2026-12-01T10:00:00Z')
const T1 = at('2026-12-01T11:00:00Z')
const T2 = at('2026-12-01T12:00:00Z')
const T3 = at('2026-12-01T13:00:00Z')
const T4 = at('2026-12-01T14:00:00Z')
const FREE: ModelMeta = { cost: { input: 0, output: 0 } }
const PAID: ModelMeta = { cost: { input: 0.5, output: 2 } }

/** a model as a CLI's list has it: its id, its label (the id by default) and what its own list says of it */
const model = (id: string, meta?: ModelMeta, label = id): Model => ({ id, label, efforts: [], ...(meta ? { meta } : {}) })

describe('freeOf: a known price decides, the name only without one', () => {
  test('a model that costs nothing is free by its price; one with any price is paid whatever its name says', () => {
    expect(freeOf('hy4-flash', FREE)).toBe('cost')
    expect(freeOf('big-pickle', { cost: { input: 0, output: 0 }, context: 200000 })).toBe('cost')
    expect(freeOf('hy4-flash-free', { cost: { input: 0.1, output: 0 } })).toBeUndefined()
    expect(freeOf('flint:free', PAID)).toBeUndefined()
  })

  test('without a known price the name decides: -free or :free in any case, and nothing else', () => {
    expect(freeOf('subq-savant-1.4-free')).toBe('name')
    expect(freeOf('nemotron:FREE')).toBe('name')
    expect(freeOf('e-free', { context: 1000 })).toBe('name')
    expect(freeOf('freeze-dried')).toBeUndefined()
    expect(freeOf('glm-5.3-flash')).toBeUndefined()
  })
})

describe('ModelCatalog: what each read changed', () => {
  test('an empty list changes nothing: a failed read ends no model and is no baseline either', () => {
    const c = new ModelCatalog(true)
    expect(c.observe('claude', [], T0)).toEqual([])
    expect(c.entries()).toEqual([])
    // the first real read after it is still the baseline: no news
    expect(c.observe('claude', [model('claude-opus-5-5')], T1)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')).toMatchObject({ firstSeen: T1, lastSeen: T1 })
  })

  test('the first read of a CLI records every model it lists as a baseline, with no events', () => {
    const c = new ModelCatalog(true)
    expect(c.observe('claude', [model('claude-opus-5-5', undefined, 'Opus 5.5'), model('claude-sonnet-5-5')], T0)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')).toEqual({ key: 'claude/claude-opus-5-5', kind: 'claude', id: 'claude-opus-5-5', label: 'Opus 5.5', firstSeen: T0, lastSeen: T0 })
    expect(c.entry('claude/claude-sonnet-5-5')).toMatchObject({ firstSeen: T0, lastSeen: T0 })
  })

  test('a model unknown to a later read appears, once', () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T0)
    const events = c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5'), model('claude-haiku-5-5')], T1)
    expect(events).toEqual([{ type: 'appeared', entry: expect.objectContaining({ key: 'claude/claude-haiku-5-5', firstSeen: T1, lastSeen: T1 }) }])
    expect(c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5'), model('claude-haiku-5-5')], T2)).toEqual([])
  })

  test('a listed model moves its last sighting on and takes its label and meta as they are now; a miss before it is cleared', () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-opus-5-5', undefined, 'Opus 5.5'), model('claude-sonnet-5-5')], T0)
    expect(c.observe('claude', [model('claude-opus-5-5', undefined, 'Opus 5.5 (new)')], T1)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')).toMatchObject({ label: 'Opus 5.5 (new)', firstSeen: T0, lastSeen: T1 })
    // one read without opus: a miss; a read with it again clears the miss, so the next miss is the first again
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T2)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')?.misses).toBe(1)
    expect(c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T3)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')?.misses).toBeUndefined()
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T4)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')?.gone).toBeUndefined()
  })

  test('a model left out of two reads in a row is gone; one short read ends nothing, and another CLI is not counted', () => {
    const c = new ModelCatalog(true)
    c.observe('codex', [model('gpt-6-sol')], T0)
    c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T0)
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T1)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')).toMatchObject({ misses: 1 })
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T2)).toEqual([{ type: 'gone', entry: expect.objectContaining({ key: 'claude/claude-opus-5-5', gone: T2 }) }])
    // gone is said once
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T3)).toEqual([])
    expect(c.entry('codex/gpt-6-sol')?.gone).toBeUndefined()
  })

  test('a gone model that is listed again is back, once; a model that turns free or paid is news too', () => {
    const c = new ModelCatalog(true)
    c.observe('opencode', [model('opencode/hy4-flash-free', FREE), model('opencode/hy4', PAID)], T0)
    expect(c.entry('opencode.opencode/hy4-flash-free')?.free).toBe('cost')
    // hy4 turns free; hy4-flash-free is left out (a miss)
    expect(c.observe('opencode', [model('opencode/hy4', FREE)], T1)).toEqual([{ type: 'free', entry: expect.objectContaining({ key: 'opencode.opencode/hy4' }) }])
    // hy4 is paid again; hy4-flash-free's second miss takes it to be gone
    expect(c.observe('opencode', [model('opencode/hy4', PAID)], T2)).toEqual([
      { type: 'paid', entry: expect.objectContaining({ key: 'opencode.opencode/hy4' }) },
      { type: 'gone', entry: expect.objectContaining({ key: 'opencode.opencode/hy4-flash-free', gone: T2 }) },
    ])
    // back, and as free as it was: only back
    expect(c.observe('opencode', [model('opencode/hy4-flash-free', FREE), model('opencode/hy4', PAID)], T3)).toEqual([
      { type: 'back', entry: expect.objectContaining({ key: 'opencode.opencode/hy4-flash-free', lastSeen: T3 }) },
    ])
    expect(c.entry('opencode.opencode/hy4-flash-free')?.gone).toBeUndefined()
  })

  test('a gone model is dropped after 60 days; one gone for less stays', () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T0)
    c.observe('claude', [model('claude-sonnet-5-5')], T1)
    c.observe('claude', [model('claude-sonnet-5-5')], T2)
    expect(c.entry('claude/claude-opus-5-5')?.gone).toBe(T2)
    c.observe('claude', [model('claude-sonnet-5-5')], T2 + 59 * DAY)
    expect(c.entry('claude/claude-opus-5-5')).toBeDefined()
    c.observe('claude', [model('claude-sonnet-5-5')], T2 + 61 * DAY)
    expect(c.entry('claude/claude-opus-5-5')).toBeUndefined()
  })

  test('entries are kept sorted by key, and what is handed out is a copy', () => {
    const c = new ModelCatalog(true)
    c.observe('codex', [model('gpt-6-sol', undefined, 'GPT-6-Sol')], T0)
    c.observe('claude', [model('claude-opus-5-5')], T0)
    expect(c.entries().map((e) => e.key)).toEqual(['claude/claude-opus-5-5', 'codex/gpt-6-sol'])
    c.entries()[1].label = 'changed'
    expect(c.entry('codex/gpt-6-sol')?.label).toBe('GPT-6-Sol')
    expect(c.entry('nope/none')).toBeUndefined()
  })

  test("each CLI's models have their caps key: claude, codex, pi, opencode and agy", () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-sonnet-5-5')], T0)
    c.observe('codex', [model('gpt-6-sol')], T0)
    c.observe('pi', [model('commandcode/recursive/flint-v1.1:free')], T0)
    c.observe('opencode', [model('opencode/hy4-flash-free')], T0)
    c.observe('agy', [model('gemini-4-neon')], T0)
    expect(c.entries().map((e) => e.key)).toEqual(['agy/gemini-4-neon', 'claude/claude-sonnet-5-5', 'codex/gpt-6-sol', 'opencode.opencode/hy4-flash-free', 'pi.commandcode/recursive/flint-v1.1:free'])
    expect(c.entry('pi.commandcode/recursive/flint-v1.1:free')).toMatchObject({ kind: 'pi', id: 'commandcode/recursive/flint-v1.1:free', free: 'name' })
  })

  test('a new catalog on the same folder reads back what the first one wrote, seeded CLIs included', () => {
    const dir = tmp('model-catalog-folder')
    const first = new ModelCatalog(false, dir)
    first.observe('opencode', [model('opencode/hy4-flash-free', FREE)], T0)
    expect(first.observe('opencode', [model('opencode/hy4-flash-free', FREE), model('opencode/new-one')], T1)).toHaveLength(1)
    expect(existsSync(join(dir, 'model-catalog.json'))).toBe(true)
    const second = new ModelCatalog(false, dir)
    expect(second.entries()).toEqual(first.entries())
    // seeded: a model that is new to the second catalog is news, not a baseline
    expect(second.observe('opencode', [model('opencode/hy4-flash-free', FREE), model('opencode/another')], T2)).toEqual([
      { type: 'appeared', entry: expect.objectContaining({ key: 'opencode.opencode/another', firstSeen: T2 }) },
    ])
    expect(new ModelCatalog(false, dir).entry('opencode.opencode/hy4-flash-free')).toMatchObject({ firstSeen: T0, lastSeen: T2, free: 'cost' })
  })

  test('a memory catalog writes no file, even with a folder given', () => {
    const dir = tmp('model-catalog-memory')
    const c = new ModelCatalog(true, dir)
    c.observe('claude', [model('claude-opus-5-5')], T0)
    c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T1)
    expect(c.entries()).toHaveLength(2)
    expect(existsSync(join(dir, 'model-catalog.json'))).toBe(false)
  })
})
