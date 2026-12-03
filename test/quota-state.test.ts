// The words of the Quota settings line (src/quota-state.ts) and of a chain entry held by the quota switch (src/chain-view.ts): the
// readings that are on, where it warns, the switch (off, at a share, waiting for the refill, a space's own), and the mark in a
// chain cell with its title.
import { describe, expect, test } from 'bun:test'
import { markWords, quotaMarkTitle } from '../src/chain-view.ts'
import { quotaState, switchState } from '../src/quota-state.ts'
import type { LimitRow, LimitTable, SettingRow } from '../shared/types.ts'

const row = (key: string, label: string, value: string): SettingRow => ({ key, label, value }) as SettingRow
const ROWS = [
  row('quota.claude', 'Claude Code', 'on'),
  row('quota.commandcode', 'Command Code', 'off'),
  row('quota.opencodeGo', 'OpenCode Go (estimate)', 'on'),
  row('quota.alertAt', 'Warn when a provider is at', '80%'),
]
const cell = (key: string, value: string, set = false) => ({ key, place: 'all', row: row(key, key, value), from: 'default' as const, set })
const level = (kind: LimitRow['kind'], name: string, at: string, last = 'use it anyway', set = false): LimitRow => ({
  id: name,
  name,
  kind,
  cells: { 'quota.switchAt': cell('quota.switchAt', at, set), 'quota.switchLast': cell('quota.switchLast', last) },
})
const table = (...rows: LimitRow[]): LimitTable => ({ columns: [], rows })

describe('the switch in words', () => {
  test('off until a level sets it; at a share once it does; waiting for the refill where that is the mode', () => {
    expect(switchState(undefined)).toBe('switch off')
    expect(switchState(table(level('all', 'Everywhere', 'off'), level('machine', 'vm-str', 'off')))).toBe('switch off')
    expect(switchState(table(level('machine', 'vm-str', '80%')))).toBe('switch at 80%')
    expect(switchState(table(level('machine', 'vm-str', '80%', 'wait for the refill')))).toBe('switch at 80%, waits for the refill')
  })

  test('a space that sets its own is named with its share, whether or not the machine has one', () => {
    expect(switchState(table(level('machine', 'vm-str', '80%'), level('space', 'gtm', '60%', 'use it anyway', true), level('space', 'docs', '80%')))).toBe('switch at 80% (gtm 60%)')
    expect(switchState(table(level('machine', 'vm-str', 'off'), level('space', 'gtm', '60%', 'use it anyway', true), level('space', 'docs', '95%', 'use it anyway', true)))).toBe(
      'switch off (gtm 60%, docs 95%)',
    )
  })
})

describe('the closed line', () => {
  test('the readings that are on, where it warns, and the switch', () => {
    expect(quotaState(ROWS, table(level('machine', 'vm-str', '70%')))).toBe('reads Claude Code, OpenCode Go (estimate) · warn at 80% · switch at 70%')
  })

  test('no reading on, no warning, no table yet', () => {
    expect(quotaState([row('quota.claude', 'Claude Code', 'off'), row('quota.alertAt', 'Warn', 'off')], undefined)).toBe('no reading on · no warning · switch off')
    expect(quotaState([], undefined)).toBe('no reading on · no warning · switch off')
  })
})

describe('a chain entry held by the quota switch', () => {
  test('the mark says its share, an estimate, and when it refills; its title the window and the switch point', () => {
    const mark = { why: 'quota' as const, share: 86, window: '5 h', at: 80, until: 'Today 14:00' }
    expect(markWords(mark)).toBe('quota 86% until Today 14:00')
    expect(quotaMarkTitle(mark)).toBe('5 h window at 86%, switch point 80%, refills Today 14:00')
    const estimate = { why: 'quota' as const, share: 142, window: 'Week', at: 80, estimate: true as const }
    expect(markWords(estimate)).toBe('quota 142% (estimate)')
    expect(quotaMarkTitle(estimate)).toBe('Estimate: Week window at 142%, switch point 80%')
    expect(quotaMarkTitle({ why: 'out', until: '17:00' })).toBeUndefined()
    expect(markWords({ why: 'quota' })).toBe('quota ?%')
  })
})
