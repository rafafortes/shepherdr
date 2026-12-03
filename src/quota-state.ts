// The state of Limits & usage's Quota settings in words, for the closed line that stands for them: which readings are on, the
// share at which Shepherdr warns, and the quota switch (this machine's switch point and what it does when no entry can start; a
// space that sets its own is named). Pure, so the line and its test read the same words.
import type { LimitTable, SettingRow } from '@shared/types.ts'

/** the switch's words from the table of its two keys: `switch off`, `switch at 80%`, `switch at 70%, waits for the refill (gtm 60%)` */
export function switchState(quota: LimitTable | undefined): string {
  const machine = quota?.rows.find((r) => r.kind === 'machine')
  const at = machine?.cells['quota.switchAt']?.row.value ?? 'off'
  // the spaces that set their own switch point, with it
  const own = (quota?.rows ?? []).flatMap((r) => (r.kind === 'space' && r.cells['quota.switchAt']?.set ? [`${r.name} ${r.cells['quota.switchAt'].row.value}`] : []))
  const waits = (machine?.cells['quota.switchLast']?.row.value ?? '').startsWith('wait')
  const base = at.trim().toLowerCase() === 'off' ? 'switch off' : `switch at ${at.trim()}${waits ? ', waits for the refill' : ''}`
  return own.length ? `${base} (${own.join(', ')})` : base
}

/** the closed line: `reads Claude Code, OpenCode Go (estimate) · warn at 80% · switch at 70%` */
export function quotaState(rows: SettingRow[], quota: LimitTable | undefined): string {
  const on = rows.filter((r) => r.key !== 'quota.alertAt' && r.value !== 'off').map((r) => r.label)
  const warn = rows.find((r) => r.key === 'quota.alertAt')
  const alert = !warn || warn.value.trim().toLowerCase() === 'off' ? 'no warning' : `warn at ${warn.value.trim()}`
  return [on.length ? `reads ${on.join(', ')}` : 'no reading on', alert, switchState(quota)].join(' · ')
}
