// The "Unblock" control, and the one write behind it: wherever a model, a CLI or a provider shows as blocked by a cap
// (models.maxAtOnce = 0) — a chain step, a cap row in the Summary or Limits & usage, a step of the restart sheet, a held
// task or a warning — the mark itself opens this, says which entry blocks it and at which level (Everywhere, this machine
// or a space), and offers Unblock with a number from 1 to 200 at the level the block is set at. The write is the cap
// editor's own (CapEditor: withEntry at that level through the setting action), never a second way to write the setting.
import { useState } from 'react'
import { MAX_CAP, withEntry } from '../shared/model-caps.ts'
import type { UnblockInfo } from '../shared/types.ts'
import { CAP_KEY, type CapsText } from './CapCell.tsx'
import { Pop } from './cell-pop.tsx'
import { act } from './kernel.ts'
import { Ghost, Primary, Small } from './ui.tsx'

/** how many agents at once Unblock offers first: one more of the model, never 0 */
export const UNBLOCK_DEFAULT = 1

/** the place a level's write goes to (Everywhere, this machine, a space) */
export function placeOfScope(caps: Pick<CapsText, 'place' | 'spaces'>, scope: UnblockInfo['scope'], space?: string): string {
  if (scope === 'all') return 'all'
  if (scope === 'machine') return caps.place
  return caps.spaces.find((s) => s.key === space)?.place ?? caps.place
}

/** the level's own text a write starts from: its own entries, else — at this machine — Everywhere's (model-caps.ts's
 *  levelText, as the cap editor writes it) */
export function textOfScope(caps: CapsText, scope: UnblockInfo['scope'], space?: string): string {
  if (scope === 'all') return caps.all
  if (scope === 'machine') return caps.machine || caps.all
  return caps.spaces.find((s) => s.key === space)?.text ?? ''
}

/**
 * The number field and the Save that write `info.key` (the model or provider the screen shows) at `info.scope` (the level
 * the blocking entry is set at by default). `pick`: the levels the screen can name — a row of a space offers that space too,
 * a chain offers this machine — as their values and words. `onSaved`: the screen reads its view again.
 */
export function Unblock({
  info,
  caps,
  phone,
  extraScope,
  onClose,
  onSaved,
}: {
  info: UnblockInfo
  caps: CapsText
  phone: boolean
  /** another level the screen can write at, beside the block's own: "a space" for a task's, "this machine" for a chain's */
  extraScope?: { scope: UnblockInfo['scope']; space?: string; at: string }
  onClose: () => void
  onSaved?: () => void
}) {
  const levels: { scope: UnblockInfo['scope']; space?: string; at: string }[] = [{ scope: info.scope, space: info.space, at: info.at }, ...(extraScope ? [extraScope] : [])].filter(
    (x, i, all) => all.findIndex((y) => y.scope === x.scope && y.space === x.space) === i,
  )
  const [at, setAt] = useState(0)
  const level = levels[at] ?? levels[0] ?? { scope: info.scope, at: info.at }
  const [n, setN] = useState(String(UNBLOCK_DEFAULT))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const num = Number(n)
  const valid = Number.isInteger(num) && num >= 1 && num <= MAX_CAP
  const save = async () => {
    if (!valid) return setError(`A whole number from 1 to ${MAX_CAP}.`)
    setBusy(true)
    setError('')
    // the level's own entries with this one set: every other entry stays as it is (the cap editors' own write)
    const text = withEntry(textOfScope(caps, level.scope, level.space), info.key, num)
    const r = (await act({ type: 'setting', key: CAP_KEY, value: text || null, place: placeOfScope(caps, level.scope, level.space) }).catch((e: Error) => ({
      ok: false,
      error: e.message,
    }))) as { ok?: boolean; error?: string }
    setBusy(false)
    if (!r?.ok) return setError(r?.error ?? "That didn't go through.")
    onSaved?.()
    onClose()
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset here would draw its own legend and border over the popover's line
    <div role="group" aria-label={`Unblock ${info.key}`} className={phone ? 'flex flex-col gap-2 pb-2' : 'flex w-72 flex-col gap-2 text-left'}>
      <Small className="text-pretty font-medium">Unblock {info.key}</Small>
      <Small data-blocked-by className="text-pretty">
        {info.blocked}.{info.broader ? ` It holds every model of it; this one gets an entry of its own, which holds over a broader 0.` : ''}
      </Small>
      {levels.length > 1 ? (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="sr-only">Where to set it</legend>
          {levels.map((x, i) => (
            <label key={`${x.scope}:${x.space ?? ''}`} className="flex items-center gap-2">
              <input type="radio" name={`unblock-scope-${info.key}`} checked={at === i} onChange={() => setAt(i)} />
              {x.at}
            </label>
          ))}
        </fieldset>
      ) : null}
      <label className="flex items-center gap-2">
        <span className="text-fg2">Most</span>
        <input
          type="text"
          inputMode="numeric"
          aria-label={`How many ${info.key} at once`}
          value={n}
          onChange={(e) => setN(e.target.value.replace(/[^\d]/g, ''))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void save()
          }}
          className="w-20 rounded-row bg-bg px-2 py-0.5 text-right tabular-nums shadow-[inset_0_0_0_1px_var(--line2)] outline-none focus:shadow-box-focus dark:bg-bubble"
        />
        <span className="text-fg2">at once</span>
      </label>
      {/* this machine sets no caps of its own: a write here makes them, from Everywhere's (the cap editor's own write, and
          what the level above gives stays as it is there) */}
      {level.scope === 'machine' && !caps.machine ? (
        <Small data-override className="text-pretty">
          This machine sets no cap of its own: saving makes its own entries, Everywhere's kept as they are.
        </Small>
      ) : null}
      {error ? (
        <Small role="status" className="text-pretty text-need-fg!">
          {error}
        </Small>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Ghost onClick={onClose}>Cancel</Ghost>
        <Primary disabled={busy || !valid} onClick={() => void save()}>
          {busy ? 'Unblocking…' : 'Unblock'}
        </Primary>
      </div>
    </div>
  )
}

/** the "blocked" mark as a button that opens Unblock (a chain step, a held task's line): a phone shows it under the line */
export function UnblockMark({
  info,
  caps,
  phone,
  extraScope,
  onSaved,
  words = 'blocked',
  inline = false,
}: {
  info: UnblockInfo
  caps: CapsText
  phone: boolean
  extraScope?: { scope: UnblockInfo['scope']; space?: string; at: string }
  onSaved?: () => void
  words?: string
  /** drawn under the mark rather than in a popover: inside another dialog (a chain's editor), where a popover would be
   *  painted under it */
  inline?: boolean
}) {
  const [open, setOpen] = useState(false)
  const body = <Unblock info={info} caps={caps} phone={phone} extraScope={extraScope} onClose={() => setOpen(false)} onSaved={onSaved} />
  return (
    // (above the cell's own opening button, which is stretched over the words of a chain or a row)
    <span className="relative z-10 inline-block min-w-0">
      <button
        type="button"
        data-unblock={info.key}
        title={`${info.blocked}. Click to unblock it.`}
        aria-label={`${words}: ${info.blocked}. Unblock it`}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="press-dim rounded-row font-medium text-need-fg hover:underline"
      >
        {words}
      </button>
      {open ? (
        phone || inline ? (
          <div className="pt-1">{body}</div>
        ) : (
          <Pop onClose={() => setOpen(false)} label={`Unblock ${info.key}`}>
            {body}
          </Pop>
        )
      ) : null}
    </span>
  )
}
