// Settings → Models → Limits & usage → Quota settings: the switch of each provider's quota read, the share at which Shepherdr
// warns, and the quota switch (the share at which a new start leaves a provider, and what happens when no entry can start). One
// closed line that says its state in words (which readings are on, warn at, switch at or off); opened, it holds the Quotas
// section (server settings.ts QUOTAS, each write the same setting action Settings uses, Everywhere, with a refusal under its row)
// and the table of the quota switch at every level (limits view `quota`, drawn by the page's own table), so the usage bars stay in view.
import { useState, type ReactNode } from 'react'
import type { LimitTable, SettingRow } from '@shared/types.ts'
import { act, useSnap } from './kernel.ts'
import { quotaState } from './quota-state.ts'
import { Control, QUOTAS, rowLook } from './settings-parts.tsx'
import { readingWords } from './ModelsSummary.tsx'
import { DownIcon, Ghost, Small } from './ui.tsx'

/** `quota`: the switch's two keys at each level; `children`: that table as the page draws it */
export default function QuotaSettings({ phone, quota, children }: { phone: boolean; quota?: LimitTable; children?: ReactNode }) {
  const snap = useSnap()
  const rows = snap?.settings.find((x) => x.name === QUOTAS)?.rows ?? []
  const [open, setOpen] = useState(false)
  const [refused, setRefused] = useState<Record<string, string>>({})
  // Refresh quotas: what started, or why nothing did (each provider at most once a minute); the reads land on the summary
  const [note, setNote] = useState('')
  const refresh = async () => {
    const r = (await act({ type: 'quota-refresh' }).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; started?: string[]; error?: string }
    setNote(r?.ok ? readingWords(r.started ?? []) : (r?.error ?? "That didn't go through."))
  }
  const set = async (row: SettingRow, value: string) => {
    const r = (await act({ type: 'setting', key: row.key, value, place: 'all' }).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; error?: string }
    setRefused((x) => ({ ...x, [row.key]: r?.ok === false ? (r.error ?? "That didn't go through.") : '' }))
  }
  return (
    <section aria-label="Quota settings" className="flex w-full flex-col gap-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((x) => !x)}
        className="press-dim flex w-full items-start gap-2 rounded-row px-1.5 py-2 text-left hover:bg-hover coarse:min-h-11 phone:min-h-11"
      >
        <span className="shrink-0 font-medium">Quota settings</span>
        <span data-quota-state className="min-w-0 flex-1 text-pretty wrap-anywhere text-fg2">
          {quotaState(rows, quota)}
        </span>
        <DownIcon aria-hidden="true" className={`mt-1 size-4 shrink-0 text-fg3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open ? (
        <div className="flex flex-col gap-3 px-1.5 pb-2">
          <section aria-label="Quotas" className="flex w-full flex-col gap-1">
            <h3 className="font-medium">Quotas</h3>
            <dl className="flex flex-col">
              {rows.map((row) => (
                <div key={row.key} className={rowLook(phone)}>
                  <dt className="flex min-w-0 flex-col">
                    {row.label}
                    {row.hint ? <Small className="text-pretty">{row.hint}</Small> : null}
                    {refused[row.key] ? (
                      <Small role="status" className="text-pretty text-need-fg!">
                        {refused[row.key]}
                      </Small>
                    ) : null}
                  </dt>
                  <dd className="flex min-w-0 justify-end">
                    {/* editing a row takes its refusal away, as Settings does */}
                    <Control row={row} phone={phone} set={(v) => void set(row, v)} edit={() => setRefused((x) => (x[row.key] ? { ...x, [row.key]: '' } : x))} />
                  </dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <Ghost onClick={() => void refresh()} className="text-accent">
                Refresh quotas
              </Ghost>
              {note ? (
                <Small role="status" className="text-pretty">
                  {note}
                </Small>
              ) : null}
            </div>
          </section>
          {quota && children ? (
            <section aria-label="Quota switching" className="flex w-full flex-col gap-2">
              <h3 className="font-medium">Quota switching</h3>
              <Small className="text-pretty">
                {quota.columns[0]?.hint} {quota.columns[1]?.hint} Each level sets its own: a space inherits the machine, and the machine Everywhere.
              </Small>
              {children}
            </section>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
