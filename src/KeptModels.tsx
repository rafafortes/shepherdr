// Settings → Models → Priority: the models kept for a priority (models.minPriority), the section above the table. It reads the
// setting of each row (Everywhere, this machine and each space: the row picks where a change is written), lists what is kept
// with its level, and lets it be changed, added to and removed, on a phone too. It warns where a kept model sits in a chain a
// lower level follows (the Summary's warnings with the `kept:` id), naming the chain and the slot. The text is written with the
// same parser the server reads it with (shared/kept-models.ts).
import { patternWords } from '@shared/harness.ts'
import { buildKeptPicker, formatMinPriority, type KeptEntry, MIN_PRIORITY_KEY, parseMinPriority } from '@shared/kept-models.ts'
import type { MatrixRow, ModelsMatrix, SummaryWarning } from '@shared/types.ts'
import clsx from 'clsx'
import { useState } from 'react'
import { act } from './kernel.ts'
import { Refused } from './settings-parts.tsx'
import { Small } from './ui.tsx'

/** the row a change is written at by default: Everywhere (the first row of the table) */
const defaultRow = (m: ModelsMatrix) => m.rows.find((r) => r.kind === 'all') ?? m.rows[0]

/** a row's words for a level: where its value comes from, in short */
const fromWords = (row: MatrixRow, m: ModelsMatrix) => {
  const v = row.values[MIN_PRIORITY_KEY]
  if (!v || v.set || row.kind === 'all') return ''
  return row.kind === 'machine' ? '· inherited from Everywhere' : `· inherited from ${m.machine.name}`
}

export function KeptModels({ m, setM, phone, warnings }: { m: ModelsMatrix; setM: (m: ModelsMatrix) => void; phone: boolean; warnings: SummaryWarning[] }) {
  const [rowId, setRowId] = useState<string | undefined>(undefined)
  const row = m.rows.find((r) => r.id === rowId) ?? defaultRow(m)
  const text = row?.values[MIN_PRIORITY_KEY]?.value ?? 'off'
  const parsed = parseMinPriority(text)
  const entries: KeptEntry[] = parsed.ok ? parsed.entries : []
  const [cli, setCli] = useState('')
  const [provider, setProvider] = useState('')
  const [model, setModel] = useState('')
  const [level, setLevel] = useState<'high' | 'critical'>('high')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const words = (p: string) => m.keepable?.find((k) => k.pattern === p)?.words ?? patternWords(p)
  const picker = buildKeptPicker(m.keepable ?? [])
  const kept = new Set(entries.map((e) => e.pattern))
  const cliOpt = picker.find((c) => c.id === cli)
  const provOpt = cliOpt?.providers?.find((p) => p.pattern === provider)

  /** writes the row's text: the entries given, kept as the parser reads them ("off" when none) */
  const write = async (next: KeptEntry[]) => {
    if (!row) return
    setBusy(true)
    setError('')
    const value = formatMinPriority(next) || 'off'
    const r = (await act({ type: 'setting', key: MIN_PRIORITY_KEY, value, place: row.id }).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; error?: string }
    if (r?.ok) {
      const fresh = (await act({ type: 'models-matrix', priority: true }).catch(() => undefined)) as ModelsMatrix | undefined
      if (fresh) setM(fresh)
      setModel('')
    } else {
      setError(r?.error ?? "That didn't go through.")
      setModel('')
    }
    setBusy(false)
  }

  const add = (pattern: string) => {
    if (!pattern) return
    // coverage-exempt: already-kept options are filtered out of the selects, so this guard can't be reached from the UI
    if (kept.has(pattern)) return setError(`${words(pattern)} is kept already: change its level in its row.`)
    void write([...entries, { pattern, level }])
  }

  const pickModel = (p: string) => {
    setModel(p)
    if (p) add(p)
  }

  const setLevelOf = (p: string, lv: 'high' | 'critical') => void write(entries.map((e) => (e.pattern === p ? { ...e, level: lv } : e)))
  const remove = (p: string) => void write(entries.filter((e) => e.pattern !== p))
  const shown = warnings.filter((w) => w.id.startsWith('kept:'))
  const field = 'min-w-0 rounded-row bg-bg px-2.5 py-1.5 text-[0.8125rem] shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble'
  // the final choice for a single-account CLI: a model, or the whole CLI
  const singleModels = cliOpt?.models ?? []
  // the final choice for a multi-provider CLI: a model of the chosen provider, or the whole provider
  const providerModels = provOpt?.models ?? []

  return (
    <section aria-label="Models kept for a priority" data-kept-models className="flex flex-col gap-3 rounded-box bg-bg p-4 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
      <div className="flex flex-col gap-1">
        <h3 className="font-medium">Kept for a priority</h3>
        <Small className="text-pretty">
          A model kept for High or Critical runs only the tasks at or above that level. A lower task skips it to its next backup, and a task whose every model is kept waits and says why. You can still
          start it by hand (Start with…), with a warning. Coordinators are outside this rule.
        </Small>
      </div>
      <label className="flex flex-wrap items-center gap-2 text-[0.8125rem] text-fg2">
        <span>Set for</span>
        <select aria-label="Set for" value={row?.id ?? ''} onChange={(e) => setRowId(e.target.value)} className={clsx(field, 'min-w-[12rem]')}>
          {m.rows.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        {row ? <Small>{fromWords(row, m)}</Small> : null}
      </label>
      {entries.length ? (
        <ul aria-label="Kept models" className="flex flex-col gap-2">
          {entries.map((e) => (
            <li key={e.pattern} data-kept={e.pattern} className={clsx('flex flex-wrap items-center gap-2', phone ? 'text-[0.9375rem]' : 'text-[0.8125rem]')}>
              <span className="min-w-0 flex-1 truncate">{words(e.pattern)}</span>
              <fieldset aria-label={`Level of ${words(e.pattern)}`} className="flex gap-1">
                {(['high', 'critical'] as const).map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    disabled={busy}
                    aria-pressed={e.level === lv}
                    onClick={() => setLevelOf(e.pattern, lv)}
                    className={clsx(
                      'press-dim rounded-row px-2 py-0.5 capitalize',
                      e.level === lv ? 'font-medium text-accent shadow-[inset_0_0_0_1.5px_var(--accent)]' : 'text-fg2 shadow-[inset_0_0_0_1px_var(--line)]',
                    )}
                  >
                    {lv}
                  </button>
                ))}
              </fieldset>
              <button
                type="button"
                disabled={busy}
                onClick={() => remove(e.pattern)}
                aria-label={`Remove ${words(e.pattern)}`}
                className="press-dim rounded-row px-2 py-0.5 text-fg2 hover:text-need-fg"
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <Small>Nothing is kept{row ? ` ${fromWords(row, m) ? 'here' : 'at this level'}` : ''}: every model runs on any task it is picked for.</Small>
      )}
      <div className={clsx('flex flex-wrap items-center gap-2', phone && 'flex-col items-stretch')}>
        <select aria-label="Keep for level" value={level} disabled={busy} onChange={(e) => setLevel(e.target.value as 'high' | 'critical')} className={clsx(field, phone && 'w-full')}>
          <option value="high">High and above</option>
          <option value="critical">Critical only</option>
        </select>
        <select
          aria-label="CLI to keep"
          value={cli}
          disabled={busy}
          onChange={(e) => {
            setCli(e.target.value)
            setProvider('')
            setModel('')
            setError('')
          }}
          className={clsx(field, phone ? 'w-full' : 'min-w-[10rem]')}
        >
          <option value="">Pick a CLI…</option>
          {picker.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
        {cliOpt?.providers ? (
          <select
            aria-label="Provider to keep"
            value={provider}
            disabled={busy}
            onChange={(e) => {
              setProvider(e.target.value)
              setModel('')
              setError('')
            }}
            className={clsx(field, phone ? 'w-full' : 'min-w-[10rem]')}
          >
            <option value="">Pick a provider…</option>
            {cliOpt.providers.map((p) => (
              <option key={p.pattern} value={p.pattern}>
                {p.label}
              </option>
            ))}
          </select>
        ) : null}
        {cliOpt && !cliOpt.providers ? (
          <select aria-label="Model to keep" value={model} disabled={busy} onChange={(e) => pickModel(e.target.value)} className={clsx(field, phone ? 'w-full' : 'min-w-[12rem] flex-1')}>
            <option value="">Pick a model…</option>
            {cliOpt.whole && !kept.has(cliOpt.whole) ? <option value={cliOpt.whole}>Whole CLI</option> : null}
            {singleModels
              .filter((o) => !kept.has(o.pattern))
              .map((o) => (
                <option key={o.pattern} value={o.pattern}>
                  {o.label}
                </option>
              ))}
          </select>
        ) : null}
        {provOpt ? (
          <select aria-label="Model to keep" value={model} disabled={busy} onChange={(e) => pickModel(e.target.value)} className={clsx(field, phone ? 'w-full' : 'min-w-[12rem] flex-1')}>
            <option value="">Pick a model…</option>
            {!kept.has(provOpt.pattern) ? <option value={provOpt.pattern}>Whole provider</option> : null}
            {providerModels
              .filter((o) => !kept.has(o.pattern))
              .map((o) => (
                <option key={o.pattern} value={o.pattern}>
                  {o.label}
                </option>
              ))}
          </select>
        ) : null}
      </div>
      {error ? <Refused text={error} /> : null}
      {shown.map((w) => (
        <Small key={w.id} role="status" className="text-pretty text-need-fg!">
          {w.words}
          {w.fix ? ` ${w.fix}` : ''}
        </Small>
      ))}
    </section>
  )
}
