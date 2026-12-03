// Settings → Models: every level's agent settings in one table. Rows are Everywhere, this machine and its spaces (the spaces
// that set nothing fold into one line); columns are each role's whole chain (Tasks, Coordinators, Reviewer, Advisor), one
// cell each, then Max tasks and Merge train. A chain cell lists its steps in order and opens the chain's editor: one entry to
// a line with its CLI, model and effort, drag, move, insert, remove, add, reset, and "Make this the default…". A phone has
// the same under each level's line. Everything is written at the level of the row, through the same setting keys. Beyond
// a level: "Set for every space…" (from an entry's menu), "Copy this space's models to…" and "Replace a model…". The table
// comes from one read (models-matrix.ts).
import clsx from 'clsx'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { ChainOp, MatrixRole, MatrixRow, MatrixSlot, ModelsMatrix, ModelsSummary as Summary } from '@shared/types.ts'
import { act, useSnap } from './kernel.ts'
import { askWaitingMany } from './apply-waiting.tsx'
import { Anchored, OnTop } from './anchored.tsx'
import AvailableModels from './AvailableModels.tsx'
import { type ChainApi, ChainCell, ChainEditor, FoldLine, MakeDefault, ReplaceModel } from './ModelChains.tsx'
import { Pop } from './cell-pop.tsx'
import { OFF, controlsOf, foldOf, keysOf, kindWords, listedSlots, resetOf, withValues, writesOf, type Plain, type Target, type Write } from './chain-view.ts'
import { ProfilesBar } from './Profiles.tsx'
import { Editor, Refused, openPage } from './settings-parts.tsx'
import { Dialog } from './rowmenu.tsx'
import ModelsSummary from './ModelsSummary.tsx'
import QuotaSettings from './QuotaSettings.tsx'
import { Ghost, Menu, MenuItem, MoreIcon, Primary, Small, ic } from './ui.tsx'

/** a chain shown in its new order until the matrix read has caught up */
type PendingOrder = { order: number[]; words: string[]; settled: boolean }

const chainKey = (row: MatrixRow, role: MatrixRole) => `${row.id}|${role}`
/** the id of what an editor edits: a role's chain (all its slots, one editor), or a plain column */
const idOf = (row: MatrixRow, t: Target) => ('slot' in t ? chainKey(row, t.slot.role) : `${row.id}|${t.plain.key}`)

/** writes a row's settings at its place, in order, stopping at the first refusal: the keys that went through, and why it stopped */
async function writeAt(place: string, writes: Write[]): Promise<{ keys: string[]; error?: string }> {
  const keys: string[] = []
  for (const [key, value] of writes) {
    const r = (await act({ type: 'setting', key, value, place }).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; error?: string }
    if (!r?.ok) return { keys, error: r?.error ?? "That didn't go through." }
    keys.push(key)
  }
  return { keys }
}

export default function ModelsPage({ phone }: { phone: boolean }) {
  const snap = useSnap()
  const [m, setM] = useState<ModelsMatrix | null>(null)
  const [failed, setFailed] = useState('')
  // the summary under the table: read with it (its numbers move as the logs are read and the agents work)
  const [summary, setSummary] = useState<Summary | null>(null)
  // the editor open (its cell's id, the entry a warning named, what its last change refused)
  const [open, setOpen] = useState<{ id: string; focus?: string; error?: string } | null>(null)
  // the summary's cap cell open (cap|<row>, see CapCell), and a ⋯ menu open (a space's), and the dialogs
  const [capOpen, setCapOpen] = useState<string | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [bulk, setBulk] = useState<MatrixSlot | null>(null)
  const [copy, setCopy] = useState<MatrixRow | null>(null)
  const [making, setMaking] = useState<{ row: MatrixRow; role: MatrixRole } | null>(null)
  const [replacing, setReplacing] = useState(false)
  // the spaces that set nothing are one line; opened, each is a row of its own
  const [unfolded, setUnfolded] = useState(false)
  // a chain's optimistic order until the server's matrix has it; one write at a time, and its refusal under the table
  const [orders, setOrders] = useState<Record<string, PendingOrder>>({})
  const [chainError, setChainError] = useState('')
  const writing = useRef(false)
  // every change of Settings is a new snapshot: the table reads again
  useEffect(() => {
    let live = true
    act({ type: 'models-matrix' })
      .then((r) => live && setM(r as ModelsMatrix))
      .catch((e: Error) => live && setFailed(e.message))
    return () => {
      live = false
    }
  }, [snap])
  // once a read has the order that was shown optimistically, the server's own values take over again
  useEffect(() => {
    setOrders((current) => {
      let next = current
      for (const [key, pending] of Object.entries(current)) {
        const [rowId, role] = key.split('|') as [string, MatrixRole]
        const cells = m?.rows.find((r) => r.id === rowId)?.cells
        if (!pending.settled && !pending.order.every((_, i) => cells?.[`${role}.${i}`]?.words === pending.words[i])) continue
        if (next === current) next = { ...current }
        delete next[key]
      }
      return next
    })
  }, [m])
  useEffect(() => {
    let live = true
    act({ type: 'models-summary' })
      .then((r) => live && setSummary(r as Summary))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [snap])
  if (!m) return <p className="px-6 pt-5 text-fg2">{failed || 'Reading every level…'}</p>
  const roles = [...new Map(m.slots.map((x) => [x.role, x.title] as const))].map(([role, title]) => ({ role, title }))
  const spaces = m.rows.filter((r) => r.kind === 'space')
  const folds = foldOf(m)
  const foldedIds = new Set(folds.folded.map((r) => r.id))
  // a space that sets nothing folds away, unless its editor is open: a reset that leaves it with nothing must not take the editor with it
  const stay = open?.id.split('|')[0]
  const shownRows = m.rows.filter((r) => !foldedIds.has(r.id) || (!unfolded && r.id === stay))
  const folded = folds.folded.filter((r) => !shownRows.includes(r))
  const { above } = folds
  const slotsOf = (role: MatrixRole) => m.slots.filter((x) => x.role === role)
  const showOrder = (row: MatrixRow, role: MatrixRole, order: number[]) => {
    const all = slotsOf(role)
    const words = order.map((n) => row.cells[all[n].id]?.words ?? '')
    setOrders((o) => ({ ...o, [chainKey(row, role)]: { order, words, settled: false } }))
  }
  /** one whole-chain write at this row's scope; a refusal puts the shown order back */
  const writeChain = async (row: MatrixRow, role: MatrixRole, op: ChainOp) => {
    const key = chainKey(row, role)
    if (writing.current || orders[key]) return false
    writing.current = true
    setChainError('')
    const r = (await act({ type: 'model-chain', role, place: row.id, ...op }).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; error?: string }
    writing.current = false
    if (!r?.ok) {
      setOrders((o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key)))
      setChainError(`${row.name} · ${roles.find((x) => x.role === role)?.title}: ${r?.error ?? "That didn't go through."}`)
      return false
    }
    if (op.op === 'move') {
      // The server may normalize an entry (Coordinator → Backup 1's explicit CLI-default, for example). Keep the shown
      // order through the write, then let the first matrix read after it take over, whatever words it brings back.
      setOrders((o) => (o[key] ? { ...o, [key]: { ...o[key], settled: true } } : o))
      void act({ type: 'models-matrix' })
        .then((next) => setM(next as ModelsMatrix))
        .catch(() => setOrders((o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key))))
    }
    void askWaitingMany(slotsOf(role).flatMap((x) => [x.cli, x.model, x.effort].map((k) => ({ key: k, place: row.id }))))
    return true
  }
  const toggle = (id: string) => setOpen(open?.id === id ? null : { id })
  /** a warning's Change: the cell's editor opens (its row unfolded first, if it set nothing) and is brought into view */
  const goTo = (row: string, slot: string) => {
    // a cap of the summary (a warning's Change…) opens its own cell, under the summary
    const role = m.slots.find((x) => x.id === slot)?.role
    const id = row === 'cap' ? `cap|${slot}` : `${row}|${role ?? slot}`
    if (row === 'cap') setCapOpen(id)
    else {
      if (foldedIds.has(row)) setUnfolded(true)
      setOpen({ id, focus: role ? slot : undefined })
    }
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(`[data-cell="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' })))
  }
  /** an entry's change, or a plain cell's, or its reset: written at its row's place, and asked about the waiting tasks once it is through */
  const apply = async (row: MatrixRow, t: Target, writes: Write[]) => {
    const r = await writeAt(row.id, writes)
    if (r.keys.length) void askWaitingMany(r.keys.map((key) => ({ key, place: row.id })))
    const id = idOf(row, t)
    setOpen((o) => ({ id, focus: o?.id === id ? o.focus : undefined, error: r.error }))
  }
  /** the next backup of a row, starting on the CLI of the one before it (Settings' Add a backup does the same) */
  const add = (row: MatrixRow, role: MatrixRole) => {
    const all = slotsOf(role)
    const listed = listedSlots(m, row, role)
    const next = all[listed.length]
    if (!next) return
    const before = [...listed]
      .reverse()
      .map((x) => row.values[x.cli]?.value ?? OFF)
      .find((v) => v !== OFF)
    void apply(row, { slot: next }, [[next.cli, before ?? next.clis.find((c) => c !== OFF) ?? OFF]])
  }
  const api: ChainApi = {
    set: (row, slot, key, value) => void apply(row, { slot }, writesOf(m, row, { slot }, key, value)),
    move: (row, role, order, from, to) => {
      if (writing.current || orders[chainKey(row, role)]) return
      showOrder(row, role, order)
      void writeChain(row, role, { op: 'move', from, to })
    },
    insert: (row, role, at) => {
      const slot = slotsOf(role)[at]
      if (slot) void writeChain(row, role, { op: 'insert', at, cli: row.values[slot.cli]?.value ?? OFF })
    },
    remove: (row, role, at) => void writeChain(row, role, { op: 'remove', at }),
    reset: (row, role) => void writeChain(row, role, { op: 'reset' }),
    add,
    everyone: (slot) => {
      setOpen(null)
      setBulk(slot)
    },
    makeDefault: (row, role) => {
      setOpen(null)
      setMaking({ row, role })
    },
  }
  /** the editor of a role's chain, while it is the one open */
  const chainEditor = (row: MatrixRow, role: MatrixRole) => (
    <ChainEditor m={m} row={row} role={role} phone={phone} order={orders[chainKey(row, role)]?.order} focus={open?.focus} error={open?.error} api={api} />
  )
  const chainCell = (row: MatrixRow, role: MatrixRole, title: string) => {
    const id = chainKey(row, role)
    return (
      <ChainCell
        m={m}
        row={row}
        role={role}
        title={title}
        phone={phone}
        open={open?.id === id}
        onOpen={() => toggle(id)}
        onClose={() => setOpen(null)}
        onReset={() => void writeChain(row, role, { op: 'reset' })}
      >
        {chainEditor(row, role)}
      </ChainCell>
    )
  }
  /** the editor of a plain column's cell, while it is the one open */
  const plainEditor = (row: MatrixRow, p: Plain) => {
    const t: Target = { plain: p }
    if (open?.id !== idOf(row, t)) return null
    return (
      <Editor
        phone={phone}
        title={`${row.name} · ${p.title}`}
        controls={controlsOf(m, row, t)}
        reset={resetOf(row, t).length > 0}
        error={open.error}
        onSet={(key, value) => void apply(row, t, writesOf(m, row, t, key, value))}
        onReset={() => void apply(row, t, resetOf(row, t))}
      />
    )
  }
  /** a ⋯ button and its menu, for a space's row */
  const more = (id: string, label: string, items: ReactNode, end = true) => (
    <span className="relative inline-flex">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={menu === id}
        onClick={() => setMenu(menu === id ? null : id)}
        className="press-dim grid size-6 place-items-center rounded-full text-fg3 hover:bg-sel hover:text-fg aria-expanded:bg-sel aria-expanded:text-fg"
      >
        <MoreIcon className={ic} />
      </button>
      {menu === id ? (
        <Anchored end={end}>
          <Menu label="More" onClose={() => setMenu(null)} className="min-w-56 text-left">
            {items}
          </Menu>
        </Anchored>
      ) : null}
    </span>
  )
  const copyItem = (row: MatrixRow) => (
    <MenuItem
      onClick={() => {
        setMenu(null)
        setCopy(row)
      }}
    >
      Copy this space's models to…
    </MenuItem>
  )
  const plainSet = (row: MatrixRow, p: Plain) => row.values[p.key]?.set ?? false
  const plainWords = (row: MatrixRow, p: Plain) => row.values[p.key]?.value ?? ''
  /** folding closes an editor that was open in a row it hides */
  const fold = () => {
    if (unfolded && open && foldedIds.has(open.id.split('|')[0])) setOpen(null)
    setUnfolded(!unfolded)
  }
  const replaceButton = (
    <Ghost onClick={() => setReplacing(true)} className="text-accent">
      Replace a model…
    </Ghost>
  )
  const dialogs = (
    <OnTop>
      {bulk ? <SetForEverySpace m={m} slot={bulk} phone={phone} onClose={() => setBulk(null)} /> : null}
      {copy ? <CopyModels m={m} from={copy} targets={spaces.filter((r) => r.id !== copy.id)} onClose={() => setCopy(null)} /> : null}
      {making ? <MakeDefault row={making.row} role={making.role} title={roles.find((x) => x.role === making.role)?.title ?? ''} onClose={() => setMaking(null)} /> : null}
      {replacing ? <ReplaceModel m={m} onClose={() => setReplacing(false)} /> : null}
    </OnTop>
  )

  if (phone) {
    const card = (row: MatrixRow) => (
      <section key={row.id} aria-label={row.name} className="rounded-box bg-bg shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
        <div className="flex items-center gap-2 px-4 pt-3 pb-1">
          <h3 className="min-w-0 flex-1 truncate font-medium">{row.name}</h3>
          <Small>{kindWords(row)}</Small>
          {row.kind === 'space' ? more(`row:${row.id}`, `More for ${row.name}`, copyItem(row)) : null}
        </div>
        {roles.map(({ role, title }) => (
          <div key={role} className="px-4 pb-1">
            <h4 className="pt-2 pb-1 text-[0.8125rem] text-fg2">{title}</h4>
            {chainCell(row, role, title)}
          </div>
        ))}
        <ul className="flex flex-col px-4 pt-1 pb-2">
          {m.plain.map((p) => {
            const id = idOf(row, { plain: p })
            return (
              <li key={p.key} className="flex flex-col">
                <button type="button" aria-expanded={open?.id === id} onClick={() => toggle(id)} className="press flex min-h-11 w-full items-center justify-between gap-3 text-left">
                  <span className="text-fg2">{p.title}</span>
                  <span className={clsx(plainSet(row, p) ? 'text-fg' : 'text-fg3')}>{plainWords(row, p)}</span>
                </button>
                {plainEditor(row, p)}
              </li>
            )
          })}
        </ul>
      </section>
    )
    return (
      <div className="flex flex-col gap-5 px-4 pb-6">
        <ProfilesBar phone={phone} />
        <LimitsLink />
        <div>{replaceButton}</div>
        {chainError ? (
          <Small role="status" className="text-pretty text-need-fg!">
            {chainError}
          </Small>
        ) : null}
        {shownRows.map(card)}
        {folded.length ? (
          <section aria-label="Spaces that set nothing" className="rounded-box bg-bg px-2 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
            <FoldLine above={above} names={folded.map((r) => r.name)} open={unfolded} onToggle={fold} />
          </section>
        ) : null}
        {unfolded ? folded.map(card) : null}
        <AvailableModels phone={phone} />
        {summary ? <ModelsSummary s={summary} phone={phone} go={goTo} extra={<QuotaSettings phone={phone} />} capOpen={capOpen} onCapOpen={setCapOpen} /> : null}
        {dialogs}
      </div>
    )
  }

  const line = 'border-b border-line'
  const levelRow = (r: MatrixRow) => (
    <tr key={r.id}>
      <th scope="row" className={clsx(line, 'py-2 pr-3 text-left align-top font-normal')}>
        <span className="inline-flex max-w-full items-center gap-1.5">
          <span className={clsx('truncate', r.kind === 'space' ? 'text-fg' : 'font-medium')}>{r.name}</span>
          {r.kind === 'space' ? more(`row:${r.id}`, `More for ${r.name}`, copyItem(r), false) : null}
        </span>
        <span className="block text-[0.75rem] text-fg3">{kindWords(r)}</span>
      </th>
      {roles.map(({ role, title }) => (
        <td key={role} className={clsx(line, 'border-l px-2 py-2 align-top')}>
          {chainCell(r, role, title)}
        </td>
      ))}
      {m.plain.map((p, i) => {
        const id = idOf(r, { plain: p })
        return (
          <td key={p.key} className={clsx(line, 'relative px-2 py-2 align-top', i === 0 && 'border-l')}>
            <button
              type="button"
              aria-label={`${r.name} · ${p.title}: ${plainWords(r, p)}`}
              aria-haspopup="dialog"
              aria-expanded={open?.id === id}
              onClick={() => toggle(id)}
              className={clsx('press-dim rounded-row px-1.5 py-0.5 text-left tabular-nums hover:bg-hover aria-expanded:bg-sel', plainSet(r, p) ? 'font-medium text-fg' : 'text-fg3')}
            >
              {plainWords(r, p)}
            </button>
            {open?.id === id ? <Pop onClose={() => setOpen(null)}>{plainEditor(r, p)}</Pop> : null}
          </td>
        )
      })}
    </tr>
  )
  return (
    <div className="flex w-full flex-col gap-3 px-6 pt-5 pb-8">
      <ProfilesBar phone={phone} />
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <LimitsLink />
        {replaceButton}
      </div>
      {chainError ? (
        <Small role="status" className="text-pretty text-need-fg!">
          {chainError}
        </Small>
      ) : null}
      {/* fixed columns: a chain's lines wrap inside its cell, so the table is never wider than its page */}
      <table aria-label="Models by level" className="w-full table-fixed border-separate border-spacing-0 text-[0.8125rem]">
        <colgroup>
          <col className="w-36" />
          {roles.map((x) => (
            <col key={x.role} />
          ))}
          {m.plain.map((p) => (
            <col key={p.key} className="w-18" />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className={clsx(line, 'pr-3 pb-2 text-left font-medium text-fg3')}>
              Level
            </th>
            {roles.map((x) => (
              <th key={x.role} scope="col" className={clsx(line, 'border-l px-2 pb-2 text-left font-medium text-fg2')}>
                {x.title}
              </th>
            ))}
            {m.plain.map((p, i) => (
              <th key={p.key} scope="col" className={clsx(line, 'px-2 pb-2 text-left font-medium text-fg3', i === 0 && 'border-l')}>
                {p.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shownRows.map(levelRow)}
          {folded.length ? (
            <tr>
              <td colSpan={1 + roles.length + m.plain.length} className={line}>
                <FoldLine above={above} names={folded.map((r) => r.name)} open={unfolded} onToggle={fold} />
              </td>
            </tr>
          ) : null}
          {unfolded ? folded.map(levelRow) : null}
        </tbody>
      </table>
      <Small className="text-pretty">
        Each chain is one cell, the primary first and its backups after it. Strong: set in that row. Faint: inherited, with where it comes from said once. Open a chain to change it; every change is
        written at its row's level.
      </Small>
      <AvailableModels phone={phone} />
      {summary ? <ModelsSummary s={summary} phone={phone} go={goTo} extra={<QuotaSettings phone={phone} />} capOpen={capOpen} onCapOpen={setCapOpen} /> : null}
      {dialogs}
    </div>
  )
}

/** the way to Settings → Limits: every limit of the machine, its spaces and its providers in one place (its own page) */
function LimitsLink() {
  return (
    <Small className="text-pretty">
      The caps on every space, provider and model, and what waits for them, are in{' '}
      <button type="button" onClick={() => openPage('Limits', 'all')} className="press-dim rounded-row font-medium text-accent hover:underline">
        Limits
      </button>
      .
    </Small>
  )
}

/** Set for every space…: one slot's CLI, model and effort, either at each space's own level, or Everywhere with the spaces
 *  (and this machine) reset to it. Asked once, after the write */
function SetForEverySpace({ m, slot, phone, onClose }: { m: ModelsMatrix; slot: MatrixSlot; phone: boolean; onClose: () => void }) {
  const everywhere = m.rows[0]
  const machine = m.rows.find((r) => r.kind === 'machine')
  const spaces = m.rows.filter((r) => r.kind === 'space')
  const t: Target = { slot }
  const [draft, setDraft] = useState<MatrixRow>(everywhere)
  const [mode, setMode] = useState<'each' | 'all'>('each')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // what was written, asked about once the dialog is closed (one question, not one over the other)
  const asked = useRef<{ key: string; place: string }[]>([])
  const close = () => {
    if (asked.current.length) void askWaitingMany(asked.current)
    onClose()
  }
  const set = (key: string, value: string) => setDraft((d) => withValues(d, writesOf(m, d, t, key, value)))
  const writes = keysOf(t).map((k): Write => [k, draft.values[k]?.value ?? 'default'])
  const run = async () => {
    setBusy(true)
    setError('')
    const failed: string[] = []
    const through = (place: string, r: { keys: string[]; error?: string }, name: string) => {
      asked.current.push(...r.keys.map((key) => ({ key, place })))
      if (r.error) failed.push(`${name}: ${r.error}`)
    }
    if (mode === 'each') {
      for (const r of spaces) through(r.id, await writeAt(r.id, writes), r.name)
    } else {
      through('all', await writeAt('all', writes), 'Everywhere')
      for (const r of [machine, ...spaces]) {
        if (!r) continue
        const resets = resetOf(r, t)
        if (resets.length) through('all', await writeAt(r.id, resets), r.name)
      }
    }
    setBusy(false)
    if (failed.length) setError(failed.join(' '))
    else close()
  }
  const ask =
    mode === 'each'
      ? `Each of the ${spaces.length} spaces gets this value at its own level, replacing what it sets there. Spaces that inherit it now set it themselves.`
      : `Everywhere gets this value. ${machine?.name ?? 'This machine'} and each of the ${spaces.length} spaces lose their own value for it, so every space reads Everywhere's. What they set there is lost.`
  return (
    <Dialog
      title={`Set ${slot.title} · ${slot.name} for every space`}
      onCancel={close}
      buttons={
        <Primary autoFocus disabled={busy || !spaces.length} onClick={run}>
          {busy ? 'Setting…' : `Set for ${spaces.length} ${spaces.length === 1 ? 'space' : 'spaces'}`}
        </Primary>
      }
    >
      <div className="flex flex-col gap-3">
        <Editor phone={phone} controls={controlsOf(m, draft, t)} reset={false} onSet={set} onReset={() => undefined} />
        <fieldset className="flex flex-col gap-1.5">
          <legend className="sr-only">How to set it</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="set-mode" checked={mode === 'each'} onChange={() => setMode('each')} className="mt-1" />
            <span>Each space's own: write it at each space, replacing its value.</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="set-mode" checked={mode === 'all'} onChange={() => setMode('all')} className="mt-1" />
            <span>Everywhere, and reset the spaces (and this machine's) to it.</span>
          </label>
        </fieldset>
        <Small className="text-pretty">{ask}</Small>
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}

/** Copy this space's models to…: the space's own values of every slot, written at each chosen space (where it doesn't
 *  already set the same value); asked once, after the writes */
function CopyModels({ m, from, targets, onClose }: { m: ModelsMatrix; from: MatrixRow; targets: MatrixRow[]; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>(targets.map((r) => r.id))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const asked = useRef<{ key: string; place: string }[]>([])
  const close = () => {
    if (asked.current.length) void askWaitingMany(asked.current)
    onClose()
  }
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const run = async () => {
    setBusy(true)
    setError('')
    const failed: string[] = []
    for (const r of targets.filter((x) => picked.includes(x.id))) {
      // what the source reads, slot by slot (the primary first), skipping what the target already sets the same way
      const writes = m.slots
        .flatMap((slot) => keysOf({ slot }))
        .map((k): Write => [k, from.values[k]?.value ?? 'default'])
        .filter(([k, v]) => !(r.values[k]?.set && r.values[k]?.value === v))
      const res = await writeAt(r.id, writes)
      asked.current.push(...res.keys.map((key) => ({ key, place: r.id })))
      if (res.error) failed.push(`${r.name}: ${res.error}`)
    }
    setBusy(false)
    if (failed.length) setError(failed.join(' '))
    else close()
  }
  return (
    <Dialog
      title={`Copy ${from.name}'s models to…`}
      onCancel={close}
      buttons={
        <Primary autoFocus disabled={busy || !picked.length} onClick={run}>
          {busy ? 'Copying…' : `Copy to ${picked.length} ${picked.length === 1 ? 'space' : 'spaces'}`}
        </Primary>
      }
    >
      <div className="flex flex-col gap-2.5">
        <p>
          Every slot of its Tasks, Coordinators, Reviewer and Advisor, with their backups, is written at the level of each chosen space (replacing what it sets there). Max tasks and Merge train stay
          as they are.
        </p>
        {targets.length ? (
          <ul className="flex flex-col gap-1">
            {targets.map((r) => (
              <li key={r.id}>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                  {r.name}
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg2">This is the only space. Add another, then copy to it.</p>
        )}
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}
