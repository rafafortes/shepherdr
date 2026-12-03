// Settings → Models, the chains. A role's whole chain is one cell (its steps in order, strong where the level sets a key and
// faint where it inherits it), and its editor opens from the cell: one entry per line, each with its Agent, Model and
// Effort, a handle to drag it and a menu that moves, inserts above, removes. Under the line, the chain's own actions: add a
// backup, reset the whole chain, make it the default. Also here, the line that folds the spaces that set nothing, and the
// two dialogs that write across levels in one save: "Make this the default" and "Replace a model…". chain-view.ts keeps the
// words and the rules; ModelsPage.tsx writes.
import clsx from 'clsx'
import { useEffect, useState, type ReactNode } from 'react'
import type { ChainDefaultResult, MatrixChain, MatrixRole, MatrixRow, MatrixSlot, ModelReplaceResult, ModelsMatrix } from '@shared/types.ts'
import { askWaitingMany } from './apply-waiting.tsx'
import { Pop } from './cell-pop.tsx'
import { aboveOf, controlsOf, foldWords, isOn, keysOf, listedSlots, markWords, quotaMarkTitle, sourceOf, withValues, writesOf, type Target } from './chain-view.ts'
import { press } from './drag.ts'
import { act } from './kernel.ts'
import { Dialog } from './rowmenu.tsx'
import { Control, Pick, Refused, shown } from './settings-parts.tsx'
import { CopyIcon, DeleteIcon, DownIcon, Ghost, GripIcon, Menu, MenuItem, MoreIcon, PlusIcon, Primary, Small, UpIcon, ic } from './ui.tsx'

/** a dragged entry lifts; the line marks the position it will take */
const dragged = 'data-dragging:z-10 data-dragging:bg-bg data-dragging:shadow-menu'
const dropBefore = 'data-[drop-over=before]:shadow-[inset_0_2px_0_var(--focus)]'
const SHORT = ['Agent', 'Model', 'Effort']

/** a part of a step: strong where its level sets it, faint where it reads it from above */
function Part({ on, children }: { on: boolean; children: ReactNode }) {
  return <span className={on ? 'font-medium text-fg' : 'text-fg3'}>{children}</span>
}

/** a chain's steps as an ordered list: a faint number (1 is the primary) hangs in the margin, so a step that wraps is told
 *  from the next one, and its lines wrap inside the cell, so five backups never widen the table */
export function ChainSteps({ chain, label }: { chain: MatrixChain; label: string }) {
  return (
    <ol aria-label={label} className="flex list-decimal flex-col gap-0.5 pl-5 marker:text-[0.75rem] marker:text-fg3 marker:tabular-nums">
      {chain.steps.length ? (
        chain.steps.map((st) => (
          <li key={st.slot} data-step={st.slot} className="wrap-anywhere phone:text-[0.875rem]/5">
            <Part on={st.set.cli}>{st.cli}</Part>
            {st.model ? (
              <>
                <span className="text-fg3"> · </span>
                <Part on={st.set.model}>{st.model}</Part>
              </>
            ) : null}
            {st.effort ? (
              <>
                <span className="text-fg3"> · </span>
                <Part on={st.set.effort}>{st.effort}</Part>
              </>
            ) : null}
            {st.mark ? (
              <span data-mark={st.mark.why} title={quotaMarkTitle(st.mark)} className="text-need-fg">
                {' '}
                · {markWords(st.mark)}
              </span>
            ) : null}
          </li>
        ))
      ) : (
        <li className="list-none text-fg3">off</li>
      )}
    </ol>
  )
}

/** a role's cell for one level: the whole chain on one button that opens its editor, where the rest of it comes from said
 *  once under it, or that it is the same as the level above, with the reset. The editor (children) opens beside it on a
 *  desktop, under it on a phone */
export function ChainCell({
  m,
  row,
  role,
  title,
  phone,
  open,
  onOpen,
  onClose,
  onReset,
  children,
}: {
  m: ModelsMatrix
  row: MatrixRow
  role: MatrixRole
  title: string
  phone: boolean
  open: boolean
  onOpen: () => void
  onClose: () => void
  onReset: () => void
  children: ReactNode
}) {
  const chain = row.chains[role]
  const note = chain.same ? '' : sourceOf(m, row, chain)
  // the list is the cell's words; the button that opens the editor is stretched over it, so the list stays a list
  const button = (
    <div data-cell={`${row.id}|${role}`} className={clsx('relative rounded-row', phone ? 'min-h-11 py-2' : 'px-1.5 py-0.5 hover:bg-hover has-aria-expanded:bg-sel')}>
      <ChainSteps chain={chain} label={`${row.name} · ${title}`} />
      <button type="button" aria-label={`Edit ${row.name} · ${title}`} aria-haspopup="dialog" aria-expanded={open} onClick={onOpen} className="press-dim absolute inset-0 rounded-row" />
    </div>
  )
  const notes = (
    <>
      {note ? <span className={clsx('block text-fg3 italic', phone ? 'pb-1 text-[0.8125rem]' : 'px-1.5 text-[0.75rem]')}>{note}</span> : null}
      {chain.same ? (
        <span className={clsx('flex flex-wrap items-center gap-x-1.5 text-fg3', phone ? 'pb-1 text-[0.8125rem]' : 'px-1.5 text-[0.75rem]')}>
          Same as {aboveOf(m, row)}.
          <button type="button" aria-label={`Reset ${row.name} · ${title} to inherited`} onClick={onReset} className="press-dim rounded-row font-medium text-accent hover:underline">
            Reset
          </button>
        </span>
      ) : null}
    </>
  )
  if (phone)
    return (
      <div className="flex flex-col">
        {button}
        {notes}
        {open ? children : null}
      </div>
    )
  return (
    <div className="relative flex flex-col items-start gap-0.5">
      {button}
      {notes}
      {open ? (
        <Pop label="Edit this chain" onClose={onClose}>
          {children}
        </Pop>
      ) : null}
    </div>
  )
}

/** what the editor asks of the page: every write goes through it, so the page can ask about the waiting tasks after it */
export interface ChainApi {
  set: (row: MatrixRow, slot: MatrixSlot, key: string, value: string) => void
  /** the entries in their new order (their slot numbers), and the position one left and the one it took */
  move: (row: MatrixRow, role: MatrixRole, order: number[], from: number, to: number) => void
  insert: (row: MatrixRow, role: MatrixRole, at: number) => void
  remove: (row: MatrixRow, role: MatrixRole, at: number) => void
  reset: (row: MatrixRow, role: MatrixRole) => void
  add: (row: MatrixRow, role: MatrixRole) => void
  everyone: (slot: MatrixSlot) => void
  makeDefault: (row: MatrixRow, role: MatrixRole) => void
}

/** a role's chain as an editor: one entry to a line, Primary first. `order`: the entries (slot numbers) in the order a move is
 *  being written in, shown until the server has it; `focus`: the entry a warning named */
export function ChainEditor({
  m,
  row,
  role,
  phone,
  order,
  focus,
  error,
  api,
}: {
  m: ModelsMatrix
  row: MatrixRow
  role: MatrixRole
  phone: boolean
  order?: number[]
  focus?: string
  error?: string
  api: ChainApi
}) {
  const [menu, setMenu] = useState<number | null>(null)
  const listed = listedSlots(m, row, role)
  const entries = order && order.length === listed.length ? order.map((n) => listed.find((x) => x.n === n) ?? listed[0]) : listed
  const busy = entries !== listed
  const all = m.slots.filter((x) => x.role === role)
  const title = `${row.name} · ${listed[0].title}`
  const full = all.every((x) => isOn(row, x.cli))
  const on = listed.filter((x) => isOn(row, x.cli)).length
  const owns = all.some((x) => keysOf({ slot: x }).some((k) => row.values[k]?.set))
  const ids = entries.map((x) => `${row.id}|${x.id}`)
  useEffect(() => {
    if (focus) document.querySelector(`[data-chain="${CSS.escape(`${row.id}|${focus}`)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [focus, row.id])
  return (
    <div className={clsx('flex flex-col gap-2', phone ? 'pt-1 pb-3' : 'w-[26rem] max-w-[calc(100vw-3rem)] p-1.5')}>
      <Small className="text-pretty font-medium">{title}</Small>
      <ul aria-label={`${title} chain`} aria-busy={busy} className="flex flex-col gap-1">
        {entries.map((entry, p) => {
          const slot = listed[p]
          const name = slot.name
          const t: Target = { slot: entry }
          const rows = controlsOf(m, row, t).map((c, i) => ({ ...c, label: `${name} ${SHORT[i].toLowerCase()}` }))
          const off = !isOn(row, entry.cli)
          const step = row.chains[role].steps.find((s) => s.slot === entry.id)
          const label = `${row.name} · ${listed[0].title} · ${name}`
          const shift = (to: number) => {
            const next = entries.map((x) => x.n)
            const [one] = next.splice(p, 1)
            next.splice(to, 0, one)
            setMenu(null)
            api.move(row, role, next, p, to)
          }
          return (
            <li
              key={entry.id}
              data-chain={ids[p]}
              aria-current={focus === entry.id ? 'step' : undefined}
              className={clsx('flex flex-col gap-1 rounded-row px-1.5 py-1', dragged, dropBefore, focus === entry.id && 'bg-sel', busy && 'pointer-events-none opacity-60')}
              onPointerDown={
                busy
                  ? undefined
                  : (e) => {
                      if (!(e.target as HTMLElement).closest('[data-grip]')) return
                      press(e, {
                        id: ids[p],
                        siblings: ids,
                        level: 'chain',
                        drop: (next) => {
                          const moved = next.map((x) => Number(x.slice(x.lastIndexOf('.') + 1)))
                          api.move(row, role, moved, p, moved.indexOf(entry.n))
                        },
                      })
                    }
              }
            >
              <div className="flex items-center gap-1.5">
                <span data-grip className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 select-none">
                  <GripIcon aria-hidden="true" className={clsx(ic, 'text-fg3')} />
                  <span className="shrink-0 font-medium">{name}</span>
                  {off ? <span className="text-fg3">off</span> : null}
                  {step?.mark ? (
                    <span title={quotaMarkTitle(step.mark)} className="min-w-0 truncate text-need-fg">
                      {markWords(step.mark)}
                    </span>
                  ) : null}
                </span>
                <span className="relative inline-flex shrink-0">
                  <button
                    type="button"
                    aria-label={`Chain actions for ${label}`}
                    aria-haspopup="menu"
                    aria-expanded={menu === p}
                    onClick={() => setMenu(menu === p ? null : p)}
                    className="press-dim grid size-6 place-items-center rounded-full text-fg3 hover:bg-sel hover:text-fg aria-expanded:bg-sel aria-expanded:text-fg coarse:size-8 phone:size-8"
                  >
                    <MoreIcon className={ic} />
                  </button>
                  {menu === p ? (
                    <Menu label={label} onClose={() => setMenu(null)} className="absolute top-full right-0 z-20 mt-1 min-w-52 text-left">
                      <MenuItem icon={<UpIcon className={ic} />} disabled={p === 0} className="disabled:pointer-events-none disabled:text-fg3" onClick={() => shift(p - 1)}>
                        Move up
                      </MenuItem>
                      <MenuItem icon={<DownIcon className={ic} />} disabled={p === entries.length - 1} className="disabled:pointer-events-none disabled:text-fg3" onClick={() => shift(p + 1)}>
                        Move down
                      </MenuItem>
                      <MenuItem
                        icon={<PlusIcon className={ic} />}
                        disabled={full || off}
                        className="disabled:pointer-events-none disabled:text-fg3"
                        onClick={() => {
                          setMenu(null)
                          api.insert(row, role, p)
                        }}
                      >
                        Insert above
                      </MenuItem>
                      <MenuItem
                        icon={<DeleteIcon className={ic} />}
                        disabled={off || (on < 2 && role !== 'advisor')}
                        className="disabled:pointer-events-none disabled:text-fg3"
                        onClick={() => {
                          setMenu(null)
                          api.remove(row, role, p)
                        }}
                      >
                        Remove
                      </MenuItem>
                      <MenuItem
                        icon={<CopyIcon className={ic} />}
                        onClick={() => {
                          setMenu(null)
                          api.everyone(slot)
                        }}
                      >
                        Set for every space…
                      </MenuItem>
                    </Menu>
                  ) : null}
                </span>
              </div>
              {phone ? (
                <dl className="flex flex-col">
                  {rows.map((c, i) => (
                    <div key={c.key} className="flex min-h-11 items-center justify-between gap-3">
                      <dt className="shrink-0 text-fg2">{SHORT[i]}</dt>
                      <dd className="flex max-w-[65%] min-w-0 justify-end">
                        <Control row={c} phone set={(v) => api.set(row, entry, c.key, v)} edit={() => undefined} />
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,0.9fr)] gap-x-2">
                  {rows.map((c, i) => (
                    <div key={c.key} className="flex min-w-0 flex-col items-start gap-0.5">
                      <span className="text-[0.75rem] text-fg3">{SHORT[i]}</span>
                      <Control row={c} phone={false} set={(v) => api.set(row, entry, c.key, v)} edit={() => undefined} />
                    </div>
                  ))}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      {error ? <Refused text={error} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        {full ? null : (
          <Ghost onClick={() => api.add(row, role)} className="text-accent">
            Add a backup
          </Ghost>
        )}
        {owns ? (
          <Ghost onClick={() => api.reset(row, role)} className="text-accent">
            Reset to inherited
          </Ghost>
        ) : null}
        {row.kind === 'all' ? null : (
          <Ghost onClick={() => api.makeDefault(row, role)} className="text-accent">
            Make this the default…
          </Ghost>
        )}
      </div>
    </div>
  )
}

/** the "N spaces follow Everywhere: a, b" line: the spaces that set nothing fold into it, and it opens them as rows */
export function FoldLine({ above, names, open, onToggle, className }: { above: string; names: string[]; open: boolean; onToggle: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className={clsx('press-dim flex w-full items-center gap-2 rounded-row px-1.5 py-2 text-left text-fg2 hover:bg-hover coarse:min-h-11 phone:min-h-11', className)}
    >
      <span className="min-w-0 flex-1 text-pretty wrap-anywhere">{foldWords(names.length, above, names)}</span>
      <DownIcon aria-hidden="true" className={clsx(ic, 'text-fg3 transition-transform', open && 'rotate-180')} />
    </button>
  )
}

/** a line of levels in a preview: the sentence, then their names */
function Levels({ words, list }: { words: string; list: { name: string; own?: true }[] }) {
  if (!list.length) return null
  return (
    <p className="text-pretty">
      {words} <span className="font-medium text-fg">{list.map((x) => (x.own ? `${x.name} (sets some keys of its own)` : x.name)).join(', ')}</span>.
    </p>
  )
}

/** "Make this the default": the chain a level reads for one role, written at Everywhere in one save, and every level whose
 *  own chain is the very same one reset to follow it. The preview is the server's own plan; Apply writes it */
export function MakeDefault({ row, role, title, onClose }: { row: MatrixRow; role: MatrixRole; title: string; onClose: () => void }) {
  const [res, setRes] = useState<ChainDefaultResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let live = true
    act({ type: 'chain-default', role, place: row.id })
      .then((r) => live && setRes(r as ChainDefaultResult))
      .catch((e: Error) => live && setRes({ ok: false, error: e.message }))
    return () => {
      live = false
    }
  }, [role, row.id])
  const plan = res?.plan
  // the same words can name two steps: each is told apart by how many of them came before it
  const seen = new Map<string, number>()
  const steps = (plan?.chain ?? []).map((words) => {
    const n = (seen.get(words) ?? 0) + 1
    seen.set(words, n)
    return { words, key: `${words}#${n}` }
  })
  const run = async () => {
    setBusy(true)
    setError('')
    const r = (await act({ type: 'chain-default', role, place: row.id, apply: true }).catch((e: Error) => ({ ok: false, error: e.message }))) as ChainDefaultResult
    setBusy(false)
    if (!r.ok) return setError(r.error ?? "That didn't go through.")
    onClose()
    void askWaitingMany(r.plan?.writes ?? plan?.writes ?? [])
  }
  return (
    <Dialog
      title={`Make ${row.name}'s ${title} chain the default`}
      onCancel={onClose}
      buttons={
        <Primary autoFocus disabled={!plan || busy} onClick={run}>
          {busy ? 'Writing…' : 'Make it the default'}
        </Primary>
      }
    >
      <div className="flex flex-col gap-2.5">
        {!res ? <p>Working out what changes…</p> : null}
        {res && !res.ok ? <Refused text={res.error ?? "That can't be done."} /> : null}
        {plan ? (
          <>
            <p>Everywhere will run {plan.title} on this chain, one write:</p>
            <ol aria-label="The chain" className="flex list-decimal flex-col gap-0.5 pl-5 text-fg">
              {steps.map((x) => (
                <li key={x.key}>{x.words}</li>
              ))}
            </ol>
            <Levels words="Follow Everywhere from then on, their own copy of this chain removed:" list={plan.follow} />
            <Levels words="Read this chain too, as Everywhere's:" list={plan.change} />
            <Levels words="Keep a chain of their own that differs:" list={plan.keep} />
          </>
        ) : null}
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}

/** "Replace a model…": every slot that sets a model itself takes another one instead, at its own level, in one save. Pick the
 *  model to replace among the ones slots name, then what takes its place; the preview lists every slot that changes */
export function ReplaceModel({ m, onClose }: { m: ModelsMatrix; onClose: () => void }) {
  const base = m.slots[0]
  const t: Target = { slot: base }
  const clis = base.clis.filter((c) => c !== 'off')
  const [named, setNamed] = useState<ModelReplaceResult | null>(null)
  const [from, setFrom] = useState('')
  const [draft, setDraft] = useState<MatrixRow>(() => withValues(m.rows[0], [[base.cli, clis[0] ?? 'default']]))
  const [effort, setEffort] = useState('keep')
  const [res, setRes] = useState<ModelReplaceResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controls = controlsOf(m, draft, t)
  const levels = controls[2].options ?? []
  const picked = levels.includes(effort) ? effort : 'keep'
  const label = (n: { label: string; slots: number }) => `${n.label} · ${n.slots} ${n.slots === 1 ? 'slot' : 'slots'}`
  const source = named?.named.find((n) => label(n) === from) ?? named?.named[0]
  const [agent, model] = controls.map((c) => c.value)
  const modelId = controls[1].ids?.[model] ?? model
  useEffect(() => {
    let live = true
    act({ type: 'models-replace' })
      .then((r) => live && setNamed(r as ModelReplaceResult))
      .catch((e: Error) => live && setNamed({ ok: false, error: e.message, named: [] }))
    return () => {
      live = false
    }
  }, [])
  // the preview is read again as anything it is made of changes
  useEffect(() => {
    if (!source) return
    let live = true
    setRes(null)
    act({ type: 'models-replace', from: { agent: source.agent, model: source.model }, to: { agent, model: modelId, ...(picked === 'keep' ? {} : { effort: picked }) } })
      .then((r) => live && setRes(r as ModelReplaceResult))
      .catch((e: Error) => live && setRes({ ok: false, error: e.message, named: [] }))
    return () => {
      live = false
    }
  }, [source, agent, modelId, picked])
  const plan = res?.plan
  const set = (key: string, value: string) => setDraft((d) => withValues(d, writesOf(m, d, t, key, value)))
  const run = async () => {
    if (!source) return
    setBusy(true)
    setError('')
    const r = (await act({
      type: 'models-replace',
      from: { agent: source.agent, model: source.model },
      to: { agent, model: modelId, ...(picked === 'keep' ? {} : { effort: picked }) },
      apply: true,
    }).catch((e: Error) => ({ ok: false, error: e.message, named: [] }))) as ModelReplaceResult
    setBusy(false)
    if (!r.ok) return setError(r.error ?? "That didn't go through.")
    onClose()
    void askWaitingMany(r.plan?.writes ?? plan?.writes ?? [])
  }
  return (
    <Dialog
      title="Replace a model"
      onCancel={onClose}
      buttons={
        <Primary autoFocus disabled={!plan || busy} onClick={run}>
          {busy ? 'Replacing…' : plan ? `Replace in ${plan.slots.length} ${plan.slots.length === 1 ? 'slot' : 'slots'}` : 'Replace'}
        </Primary>
      }
    >
      <div className="flex flex-col gap-3">
        {!named ? <p>Reading what slots set…</p> : null}
        {named && !named.named.length ? <p>No slot sets a model of its own, so there is nothing to replace.</p> : null}
        {source && named ? (
          <>
            <div className="flex min-h-9 items-center justify-between gap-3">
              <span className="shrink-0 text-fg2">Replace</span>
              <Pick label="Model to replace" value={label(source)} options={named.named.map(label)} ordered show={(v) => v} onPick={setFrom} />
            </div>
            <p className="text-fg2">with</p>
            <dl className="flex flex-col gap-1.5">
              {controls.slice(0, 2).map((c) => (
                <div key={c.key} className="flex min-h-9 items-center justify-between gap-3">
                  <dt className="shrink-0 text-fg2">{c.label === 'Agent' ? 'Agent' : 'Model'}</dt>
                  <dd className="flex max-w-[65%] min-w-0 justify-end">
                    <Control row={{ ...c, label: `Replacement ${c.label === 'Agent' ? 'agent' : 'model'}` }} phone={false} set={(v) => set(c.key, v)} edit={() => undefined} />
                  </dd>
                </div>
              ))}
              <div className="flex min-h-9 items-center justify-between gap-3">
                <dt className="shrink-0 text-fg2">Effort</dt>
                <dd className="flex max-w-[65%] min-w-0 justify-end">
                  <Pick label="Replacement effort" value={picked} options={['keep', ...levels]} ordered show={(v) => (v === 'keep' ? "Each slot's own" : shown(v))} onPick={setEffort} />
                </dd>
              </div>
            </dl>
            {res && !res.ok ? <Refused text={res.error ?? "That can't be done."} /> : null}
            {plan ? (
              <ul aria-label="Slots that change" className="flex max-h-48 flex-col gap-1 overflow-y-auto overscroll-contain text-[0.8125rem]">
                {plan.slots.map((s) => (
                  <li key={`${s.place}|${s.role}|${s.position}`} className="text-pretty wrap-anywhere">
                    <span className="font-medium text-fg">
                      {s.level} · {s.title} · {s.position}
                    </span>
                    : {s.was} → {s.becomes}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}
