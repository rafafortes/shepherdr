// The CLI → provider → model picker for a model pattern: the same cascade KeptModels uses, shared by the by-model
// settings (SHE-213's picker, extracted so there is no third copy). It lists only what the server accepts (keepable)
// and leaves out patterns already picked (kept). Picking a model or "Whole CLI/provider" calls onPick at once.
import { buildKeptPicker } from '@shared/kept-models.ts'
import clsx from 'clsx'
import { useState } from 'react'

export function ModelPatternPicker({
  keepable,
  kept,
  busy,
  phone,
  onPick,
  labels,
}: {
  keepable: { pattern: string; words: string }[]
  kept: Set<string>
  busy?: boolean
  phone: boolean
  onPick: (pattern: string) => void
  /** aria labels for the three selects */
  labels: { cli: string; provider: string; model: string }
}) {
  const [cli, setCli] = useState('')
  const [provider, setProvider] = useState('')
  const [model, setModel] = useState('')
  const picker = buildKeptPicker(keepable)
  const cliOpt = picker.find((c) => c.id === cli)
  const provOpt = cliOpt?.providers?.find((p) => p.pattern === provider)
  const field = 'min-w-0 rounded-row bg-bg px-2.5 py-1.5 text-[0.8125rem] shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble'
  const singleModels = cliOpt?.models ?? []
  const providerModels = provOpt?.models ?? []

  const pick = (p: string) => {
    setModel(p)
    if (p) {
      onPick(p)
      setModel('')
    }
  }

  return (
    <>
      <select
        aria-label={labels.cli}
        value={cli}
        disabled={busy}
        onChange={(e) => {
          setCli(e.target.value)
          setProvider('')
          setModel('')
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
          aria-label={labels.provider}
          value={provider}
          disabled={busy}
          onChange={(e) => {
            setProvider(e.target.value)
            setModel('')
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
        <select aria-label={labels.model} value={model} disabled={busy} onChange={(e) => pick(e.target.value)} className={clsx(field, phone ? 'w-full' : 'min-w-[12rem] flex-1')}>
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
        <select aria-label={labels.model} value={model} disabled={busy} onChange={(e) => pick(e.target.value)} className={clsx(field, phone ? 'w-full' : 'min-w-[12rem] flex-1')}>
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
    </>
  )
}
