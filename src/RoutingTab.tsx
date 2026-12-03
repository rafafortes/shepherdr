// Settings → Models → Routing: every level's agent settings in one table. Rows are Everywhere, this machine and its spaces (the
// spaces that set nothing fold into one line); columns are each role's whole chain (Tasks, Coordinators, Reviewer, Advisor), one
// cell each, then Max tasks and Merge train. A chain cell lists its steps in order and opens the chain's editor (useChains.tsx
// and ModelChains.tsx: one entry to a line with its CLI, model and effort, drag, move, insert, remove, add, reset, and "Make
// this the default…"); a phone has the same under each level's line. Everything is written at the level of the row, through
// the same setting keys. Beyond a level: "Set for every space…" (from an entry's menu), "Copy this space's models to…" and
// "Replace a model…". Under the table, "When the primary is back" at each level. The table comes from one read (models-matrix.ts).
import clsx from 'clsx'
import { useEffect, useState, type ReactNode } from 'react'
import type { MatrixRow, ModelsMatrix } from '@shared/types.ts'
import { Anchored, OnTop } from './anchored.tsx'
import { Pop } from './cell-pop.tsx'
import { controlsOf, foldOf, kindWords, resetOf, writesOf, type Plain, type Target, type Write } from './chain-view.ts'
import { FoldLine, ReplaceModel } from './ModelChains.tsx'
import { CopyModels } from './ModelBulk.tsx'
import { ProfilesBar } from './Profiles.tsx'
import { Control, Editor, setModelsTab } from './settings-parts.tsx'
import { idOf, useChains, useMatrix } from './useChains.tsx'
import { Ghost, Menu, MenuItem, MoreIcon, Small, ic } from './ui.tsx'

/** a warning's Change…: the row and the entry it names, which the table opens (its row unfolded first) */
export type Goto = { row: string; slot: string }

export default function RoutingTab({ phone, target, onTarget }: { phone: boolean; target: Goto | null; onTarget: () => void }) {
  const { m, setM, failed } = useMatrix()
  if (!m) return <p className={clsx('pt-5 text-fg2', phone ? 'px-4' : 'px-6')}>{failed || 'Reading every level…'}</p>
  return <Routing m={m} setM={setM} phone={phone} target={target} onTarget={onTarget} />
}

function Routing({ m, setM, phone, target, onTarget }: { m: ModelsMatrix; setM: (m: ModelsMatrix) => void; phone: boolean; target: Goto | null; onTarget: () => void }) {
  const { open, setOpen, toggle, apply, chainCell, chainError, dialogs: chainDialogs } = useChains(m, setM, phone)
  const [menu, setMenu] = useState<string | null>(null)
  const [copy, setCopy] = useState<MatrixRow | null>(null)
  const [replacing, setReplacing] = useState(false)
  // the spaces that set nothing are one line; opened, each is a row of its own
  const [unfolded, setUnfolded] = useState(false)
  const roles = [...new Map(m.slots.map((x) => [x.role, x.title] as const))].map(([role, title]) => ({ role, title }))
  const columns = m.plain.filter((p) => !p.aside)
  const spaces = m.rows.filter((r) => r.kind === 'space')
  const folds = foldOf(m)
  const foldedIds = new Set(folds.folded.map((r) => r.id))
  // a space that sets nothing folds away, unless its editor is open: a reset that leaves it with nothing must not take the editor with it
  const stay = open?.id.split('|')[0]
  const shownRows = m.rows.filter((r) => !foldedIds.has(r.id) || (!unfolded && r.id === stay))
  const folded = folds.folded.filter((r) => !shownRows.includes(r))
  const { above } = folds
  // a warning's Change: the cell's editor opens (its row unfolded first, if it set nothing) and is brought into view
  useEffect(() => {
    if (!target) return
    const role = m.slots.find((x) => x.id === target.slot)?.role
    const id = `${target.row}|${role ?? target.slot}`
    if (foldedIds.has(target.row)) setUnfolded(true)
    setOpen({ id, focus: role ? target.slot : undefined })
    requestAnimationFrame(() => requestAnimationFrame(() => document.querySelector(`[data-cell="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' })))
    onTarget()
  }, [target, m, foldedIds, setOpen, onTarget])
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
    <>
      {chainDialogs}
      <OnTop>
        {copy ? <CopyModels m={m} from={copy} targets={spaces.filter((r) => r.id !== copy.id)} onClose={() => setCopy(null)} /> : null}
        {replacing ? <ReplaceModel m={m} onClose={() => setReplacing(false)} /> : null}
      </OnTop>
    </>
  )
  const errorLine = chainError ? (
    <Small role="status" className="text-pretty text-need-fg!">
      {chainError}
    </Small>
  ) : null
  const back = <WatchReturn m={m} phone={phone} apply={apply} />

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
          {columns.map((p) => {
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
        {errorLine}
        {shownRows.map(card)}
        {folded.length ? (
          <section aria-label="Spaces that set nothing" className="rounded-box bg-bg px-2 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
            <FoldLine above={above} names={folded.map((r) => r.name)} open={unfolded} onToggle={fold} />
          </section>
        ) : null}
        {unfolded ? folded.map(card) : null}
        {back}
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
      {columns.map((p, i) => {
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
      {errorLine}
      {/* fixed columns: a chain's lines wrap inside its cell, so the table is never wider than its page */}
      <table aria-label="Models by level" className="w-full table-fixed border-separate border-spacing-0 text-[0.8125rem]">
        <colgroup>
          <col className="w-36" />
          {roles.map((x) => (
            <col key={x.role} />
          ))}
          {columns.map((p) => (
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
            {columns.map((p, i) => (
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
              <td colSpan={1 + roles.length + columns.length} className={line}>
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
      {back}
      {dialogs}
    </div>
  )
}

/** the way to Limits & usage: every limit of the machine, its spaces and its providers, and what they have used */
function LimitsLink() {
  return (
    <Small className="text-pretty">
      The caps on every space, provider and model, what waits for them and what they have used are in{' '}
      <button type="button" onClick={() => setModelsTab('limits')} className="press-dim rounded-row font-medium text-accent hover:underline">
        Limits &amp; usage
      </button>
      .
    </Small>
  )
}

/** "When the primary is back" (backup.watchReturn) at each level: it applies to every backup of every chain above. Each row is
 *  its level's value, with where it comes from where the level follows; a change is written at that level, and Reset takes
 *  it back to what the level above gives */
function WatchReturn({ m, phone, apply }: { m: ModelsMatrix; phone: boolean; apply: (row: MatrixRow, t: Target, writes: Write[]) => Promise<void> }) {
  const p = m.plain.find((x) => x.aside)
  if (!p) return null
  const t: Target = { plain: p }
  const fromWord = (row: MatrixRow) => {
    const from = row.values[p.key]?.from
    return from === 'all' ? 'Everywhere' : from === 'machine' ? m.machine.name : 'default'
  }
  return (
    <section aria-label={p.title} className="flex flex-col gap-1">
      <h2 className="font-medium">{p.title}</h2>
      <Small className="text-pretty">
        Applies to every backup above. Asks the primary model now and then whether it answers again. Go back: each agent still on a backup starts again on it once idle, never mid-turn. Tell me: only
        says so in their chats. Off: never asks.
      </Small>
      <ul className="flex flex-col">
        {m.rows.map((row) => {
          const set = row.values[p.key]?.set ?? false
          const control = controlsOf(m, row, t)[0]
          return (
            <li key={row.id} className={clsx('flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-line py-1.5', phone && 'min-h-11')}>
              <span className="flex min-w-0 flex-col">
                <span className={clsx('truncate', row.kind === 'space' ? 'text-fg' : 'font-medium')}>{row.name}</span>
                <span className="text-[0.75rem] text-fg3">{set ? 'Set here' : `From ${fromWord(row)}`}</span>
              </span>
              <span className="flex items-center gap-2">
                {set ? (
                  <Ghost onClick={() => void apply(row, t, resetOf(row, t))} aria-label={`Reset ${row.name} · ${p.title} to inherited`} className="text-accent">
                    Reset
                  </Ghost>
                ) : null}
                {control ? (
                  <Control row={{ ...control, label: `${row.name} · ${p.title}` }} phone={phone} set={(v) => void apply(row, t, writesOf(m, row, t, p.key, v))} edit={() => undefined} />
                ) : null}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
