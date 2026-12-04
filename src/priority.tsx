// A task's priority, set by the human: "Priority…" in its ⋯ menu (the row's and its chat's) opens this dialog. It says the
// priority the task has now and the log of its changes, offers the three priorities with an optional reason, and, where a
// change would move a task that has started onto the new priority's models, says where, what it waits for and what moving it
// at once costs: "Move it now" is off by default. The server decides everything (act priority-info, priority-level): a refused
// move shows the command's own words and changes nothing.
import clsx from 'clsx'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { PRIORITY_LEVELS, type PriorityLevel } from '@shared/priority.ts'
import type { PriorityInfo } from '@shared/types.ts'
import { span } from '@shared/when.ts'
import { act } from './kernel.ts'
import { Dialog } from './rowmenu.tsx'
import { Switch } from './settings-parts.tsx'
import { field, ic, MenuItem, PriorityIcon, Primary, TextBox } from './ui.tsx'

/** a priority's word as the screen says it */
const WORD: Record<PriorityLevel, string> = { normal: 'Normal', high: 'High', critical: 'Critical' }
/** what each priority means for a task, under its choice */
const MEANS: Record<PriorityLevel, string> = {
  normal: "Runs on Settings' own models, in its place in the line.",
  high: "Runs on the models Settings → Models by priority sets for High; where it sets none, on Normal's.",
  critical: 'The same for Critical, and first in line as well.',
}

/** the dialog that is open: the task's agent chat (ID/Agent), and its name */
type Opening = { chat: string; name: string }
let opening: Opening | null = null
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => {
  listeners.add(f)
  return () => void listeners.delete(f)
}

/** open the priority dialog of a task (chat: ID/Agent); name: what it is called */
export function openPriority(chat: string, name: string) {
  opening = { chat, name }
  for (const f of listeners) f()
}

const close = () => {
  opening = null
  for (const f of listeners) f()
}

/** the dialog, while one is open: each anew, its choice fresh */
export function PrioritySheet() {
  const o = useSyncExternalStore(subscribe, () => opening)
  return o ? <Sheet key={o.chat} chat={o.chat} name={o.name} /> : null
}

/** "Priority…" in a task's ⋯ menu */
export function PriorityItem({ chat, name, onPick }: { chat: string; name: string; onPick?: () => void }) {
  return (
    <MenuItem
      icon={<PriorityIcon className={ic} />}
      onClick={() => {
        onPick?.()
        openPriority(chat, name)
      }}
    >
      Priority…
    </MenuItem>
  )
}

/** one change of the log, newest first: when, who, from and to, and the reason */
const logLine = (c: PriorityInfo['log'][number]) => `${span(Date.now() - c.at)} ago · ${c.by}: ${WORD[c.from]} → ${WORD[c.to]}${c.why ? ` · ${c.why}` : ''}`

function Sheet({ chat, name }: Opening) {
  const [info, setInfo] = useState<PriorityInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [level, setLevel] = useState<PriorityLevel>('normal')
  const [why, setWhy] = useState('')
  const [now, setNow] = useState(false)
  const [busy, setBusy] = useState(false)
  // what it did, once it is through: the command's own words
  const [said, setSaid] = useState<string | null>(null)
  useEffect(() => {
    act({ type: 'priority-info', chat })
      .then((r: ({ ok?: boolean; error?: string; waiting?: boolean } & Partial<PriorityInfo>) | undefined) => {
        if (!r?.level) return setError(r?.error || 'Its priority could not be read.')
        setInfo(r as PriorityInfo)
        setLevel(r.level)
      })
      .catch((e: Error) => setError(e.message))
  }, [chat])
  // where this choice would move its agent, and whether that is refused now
  const move = info && level !== 'normal' ? info.moves[level] : undefined
  // the same priority again changes nothing, unless a move it left waiting is taken now
  const same = !!info && level === info.level
  const ready = !!info && (!same || (now && !!move && !move.refused))
  const pick = (l: PriorityLevel) => {
    setLevel(l)
    setNow(false)
    setError(null)
  }
  const go = async () => {
    setBusy(true)
    setError(null)
    const r = await act({ type: 'priority-level', chat, level, ...(why.trim() ? { why: why.trim() } : {}), ...(now && move && !move.refused ? { now: true } : {}) }).catch((e: Error) => ({
      ok: false,
      error: e.message,
      said: undefined,
    }))
    setBusy(false)
    if (r.ok === false) return setError(r.error || 'The priority was not changed.')
    setSaid(r.said || `${name}'s priority is ${WORD[level].toLowerCase()} now.`)
  }
  return (
    <Dialog
      title={`Priority of ${name}`}
      onCancel={close}
      cancel={said ? 'Close' : 'Cancel'}
      buttons={
        said ? null : (
          <Primary autoFocus disabled={!ready || busy} onClick={go}>
            {busy ? 'Setting…' : 'Set priority'}
          </Primary>
        )
      }
    >
      {said ? (
        <p data-priority-said className="text-pretty">
          {said}
        </p>
      ) : info ? (
        <div data-priority-dialog className="flex flex-col gap-3">
          <p className="text-fg">
            It is <span className="font-medium">{WORD[info.level].toLowerCase()}</span> now.
            {info.waiting ? (
              <span data-priority-waiting className="text-fg2">
                {' '}
                {info.waiting}
              </span>
            ) : null}
          </p>
          <fieldset className="flex flex-col gap-1.5">
            <legend className="sr-only">Priority</legend>
            {PRIORITY_LEVELS.map((l) => (
              <label key={l} className="flex items-start gap-2 phone:min-h-11">
                <input type="radio" name="priority-level" checked={level === l} onChange={() => pick(l)} className="mt-1" />
                <span className="min-w-0">
                  <span className="font-medium text-fg">{WORD[l]}</span>
                  <span className="block text-sm text-fg3">{MEANS[l]}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <TextBox
            label="Reason"
            placeholder="Why (optional): it goes in the task's log and its brief"
            value={why}
            onChange={setWhy}
            className={clsx('min-h-10 w-full rounded-row bg-transparent px-3 py-[9px] text-fg placeholder:text-fg3 phone:text-[1rem]', field)}
          />
          {move ? (
            <div data-priority-move className="flex flex-col gap-1.5">
              <p className="text-pretty text-fg">
                {move.cross ? 'Its agent would start a fresh session on ' : 'Its agent would move to '}
                <span className="font-medium">{move.to}</span>, {WORD[level].toLowerCase()}'s models, {move.waits}.
              </p>
              {move.refused ? (
                <p role="alert" data-priority-refused className="text-pretty text-need-fg">
                  {move.refused}
                </p>
              ) : (
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0 text-pretty text-sm text-fg2">
                    <span className="font-medium text-fg">Move it now.</span> It costs: {move.cost.join('; ')}.
                  </span>
                  <Switch label="Move it now" on={now} onChange={setNow} />
                </div>
              )}
            </div>
          ) : null}
          {info.log.length ? (
            <section aria-label="Log" className="flex flex-col gap-0.5 text-sm text-fg3">
              {[...info.log]
                .reverse()
                .slice(0, 5)
                .map((c) => (
                  <span key={`${c.at}:${c.to}`} className="text-pretty">
                    {logLine(c)}
                  </span>
                ))}
            </section>
          ) : null}
          {error ? (
            <p role="alert" className="text-pretty text-need-fg">
              {error}
            </p>
          ) : null}
        </div>
      ) : (
        <p className={clsx(error && 'text-need-fg')}>{error ?? 'Reading its priority…'}</p>
      )}
    </Dialog>
  )
}
