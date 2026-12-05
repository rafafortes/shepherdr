// Settings → Agents: the "Instruction files by model" and "Host rules file by model" rows. Each is a list of model
// (or provider) patterns with a value, edited as a picker + per-entry control, not as free text. The text is written
// through the same parsers/formatters the server reads (shared/context-by-model.ts), never by string concatenation.
import { patternWords } from '@shared/harness.ts'
import { CONTEXT_FILES, formatByModel, parseContextFilesByModel, parseHostRulesByModel, type ByModel, type ContextFiles } from '@shared/context-by-model.ts'
import type { ModelsMatrix, SettingRow } from '@shared/types.ts'
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { act } from './kernel.ts'
import { ModelPatternPicker } from './ModelPatternPicker.tsx'
import { Refused } from './settings-parts.tsx'
import { Small } from './ui.tsx'

const CONTEXT_LABEL: Record<ContextFiles, string> = { all: 'All files', worktree: 'Worktree', project: 'Project' }

type Kind = 'context' | 'rules'

function PathValue({ value, busy, phone, label, onSave }: { value: string; busy: boolean; phone: boolean; label: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  const field = 'min-w-0 rounded-row bg-bg px-2.5 py-1.5 text-[0.8125rem] shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble'
  const commit = () => {
    if (draft !== value) onSave(draft.trim())
  }
  return (
    <div className={clsx('flex min-w-0 items-center gap-1.5', phone ? 'w-full' : 'flex-[2]')}>
      <input
        aria-label={label}
        value={draft}
        disabled={busy}
        placeholder="/home/you/rules.md"
        onChange={(ev) => setDraft(ev.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
        className={clsx(field, 'min-w-0 flex-1')}
      />
      <button
        type="button"
        disabled={busy}
        aria-pressed={value === ''}
        onClick={() => onSave('')}
        title="No host rules file for this model (overrides the plain setting)"
        className={clsx(
          'press-dim shrink-0 rounded-row px-2 py-1 text-[0.75rem]',
          value === '' ? 'font-medium text-accent shadow-[inset_0_0_0_1.5px_var(--accent)]' : 'text-fg2 shadow-[inset_0_0_0_1px_var(--line)]',
        )}
      >
        No file
      </button>
      {value === '' ? <span className="shrink-0 text-[0.6875rem] text-fg3">overrides plain setting</span> : null}
    </div>
  )
}
const kindOf = (key: string): Kind => (key === 'tasks.hostRulesByModel' ? 'rules' : 'context')

function parse(kind: Kind, text: string) {
  return kind === 'context' ? parseContextFilesByModel(text) : parseHostRulesByModel(text)
}

export function ByModelSetting({ row, phone, onSave, onMatrix }: { row: SettingRow; phone: boolean; onSave: (value: string | null) => void | Promise<void>; onMatrix?: () => Promise<unknown> }) {
  const kind = kindOf(row.key)
  const parsed = parse(kind, row.value)
  const entries: ByModel<string>[] = parsed.ok ? (parsed.entries as ByModel<string>[]) : []
  const rowRef = useRef(row)
  rowRef.current = row
  // base list for edits: synced from the saved value, and advanced optimistically so rapid edits don't race
  const base = useRef(entries)
  // biome-ignore lint/correctness/useExhaustiveDependencies: resync only when the saved value changes; entries is derived from row.value
  useEffect(() => {
    base.current = entries
  }, [row.value])
  const [keepable, setKeepable] = useState<{ pattern: string; words: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // raw edit for an unreadable value
  const [raw, setRaw] = useState(row.value)
  const [level, setLevelPick] = useState<ContextFiles>('project')
  // serialize saves so two quick edits both land (each builds on the last saved list)
  const q = useRef(Promise.resolve())

  const onMatrixRef = useRef(onMatrix)
  onMatrixRef.current = onMatrix
  useEffect(() => {
    let on = true
    const load = onMatrixRef.current ?? (() => act({ type: 'models-matrix', priority: true }))
    void load()
      .then((m) => {
        if (on) setKeepable((m as ModelsMatrix)?.keepable ?? [])
      })
      .catch(() => {})
    return () => {
      on = false
    }
  }, [])

  useEffect(() => {
    setRaw(row.value)
    setError('')
  }, [row.value])

  const words = (p: string) => keepable.find((k) => k.pattern === p)?.words ?? patternWords(p)
  const kept = new Set(entries.map((e) => e.pattern))
  const field = 'min-w-0 rounded-row bg-bg px-2.5 py-1.5 text-[0.8125rem] shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble'

  const save = (next: ByModel<string>[]) => {
    setError('')
    q.current = q.current.then(async () => {
      setBusy(true)
      try {
        await onSave(formatByModel(next) || 'off')
      } finally {
        setBusy(false)
      }
    })
    return q.current
  }

  const current = () => base.current
  const add = (pattern: string) => {
    const list = current()
    if (!pattern || list.some((e) => e.pattern === pattern)) return
    return save([...list, { pattern, value: kind === 'context' ? level : '' }])
  }

  const setLevel = (pattern: string, value: string) => save(current().map((e) => (e.pattern === pattern ? { ...e, value } : e)))
  const remove = (pattern: string) => save(current().filter((e) => e.pattern !== pattern))

  // unreadable value: show the error, the raw text, and a way to fix or clear it
  if (!parsed.ok) {
    return (
      <div className="flex w-full flex-col gap-2">
        <Refused text={parsed.error} />
        <Small className="text-pretty">The value saved here could not be read. Fix it, or clear it to inherit.</Small>
        <textarea aria-label={`${row.label} value`} value={raw} onChange={(e) => setRaw(e.target.value)} rows={2} className={clsx(field, 'w-full font-mono text-[0.75rem]')} />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className="press-dim rounded-row px-2.5 py-1 text-[0.8125rem] font-medium text-accent shadow-[inset_0_0_0_1px_var(--line)]"
            onClick={() => {
              const p = parse(kind, raw)
              if (!p.ok) return setError(p.error)
              void save(p.entries as ByModel<string>[])
            }}
          >
            Save
          </button>
          <button type="button" className="press-dim rounded-row px-2.5 py-1 text-[0.8125rem] text-fg2 shadow-[inset_0_0_0_1px_var(--line)]" onClick={() => onSave(null)}>
            Clear
          </button>
        </div>
        {error ? <Refused text={error} /> : null}
      </div>
    )
  }

  return (
    <div data-by-model={row.key} className="flex w-full flex-col gap-2">
      {entries.length ? (
        <ul aria-label={row.label} className="flex flex-col gap-2">
          {entries.map((e) => (
            <li key={e.pattern} data-by-model-entry={e.pattern} className={clsx('flex flex-wrap items-center gap-2', phone ? 'text-[0.9375rem]' : 'text-[0.8125rem]')}>
              <span className="min-w-0 flex-1 truncate">{words(e.pattern)}</span>
              {kind === 'context' ? (
                <select
                  aria-label={`Level for ${words(e.pattern)}`}
                  value={e.value}
                  disabled={busy}
                  onChange={(ev) => setLevel(e.pattern, ev.target.value)}
                  className={clsx(field, phone ? 'w-full' : undefined)}
                >
                  {CONTEXT_FILES.map((lv) => (
                    <option key={lv} value={lv}>
                      {CONTEXT_LABEL[lv]}
                    </option>
                  ))}
                </select>
              ) : (
                <PathValue value={e.value} busy={busy} phone={phone} label={`Host rules file for ${words(e.pattern)}`} onSave={(v) => setLevel(e.pattern, v)} />
              )}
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
        <Small>{kind === 'context' ? 'No model-specific instruction level: each model uses Instruction files.' : 'No model-specific host rules file: each model uses Host rules file.'}</Small>
      )}
      {kind === 'rules' ? <Small>No file means no host rules file for that model, even when Host rules file is set.</Small> : null}
      <div className={clsx('flex flex-wrap items-center gap-2', phone && 'flex-col items-stretch')}>
        {kind === 'context' ? (
          <select aria-label="Level for new entry" value={level} disabled={busy} onChange={(e) => setLevelPick(e.target.value as ContextFiles)} className={clsx(field, phone && 'w-full')}>
            {CONTEXT_FILES.map((lv) => (
              <option key={lv} value={lv}>
                {CONTEXT_LABEL[lv]}
              </option>
            ))}
          </select>
        ) : null}
        <ModelPatternPicker
          keepable={keepable}
          kept={kept}
          busy={busy}
          phone={phone}
          labels={{ cli: `${row.label} CLI`, provider: `${row.label} provider`, model: `${row.label} model` }}
          onPick={add}
        />
      </div>
      {error ? <Refused text={error} /> : null}
    </div>
  )
}
