// Settings → Models → Priority: the models a high or a critical task's agent and its reviewer run on. It says what a priority is and
// where a task gets one, then one table: rows are the same levels as Routing's (Everywhere, this machine and its spaces; the spaces
// that set nothing fold into one line); columns are each priority's chain for the Tasks and for the Reviewer, one cell each, drawn
// and edited by Routing's own cell and editor (useChains.tsx, ModelChains.tsx). A chain is the whole of one priority's primary and
// backups, or it follows Normal: its Agent is Same as Normal, it shows faint, and its tasks run on the chain the Routing tab sets.
// Everything is written at the row's level. The table is read apart from Routing's (`models-matrix` with `priority`), which carries
// none of these keys.
import clsx from 'clsx'
import { useState } from 'react'
import type { MatrixRow, ModelsMatrix, SummaryWarning } from '@shared/types.ts'
import { foldOf, kindWords } from './chain-view.ts'
import { FoldLine } from './ModelChains.tsx'
import { KeptModels } from './KeptModels.tsx'
import { setModelsTab } from './settings-parts.tsx'
import { Small } from './ui.tsx'
import { useChains, useMatrix } from './useChains.tsx'

/** what a priority is and where a task gets one, and where the models of a priority that sets none are set */
function Intro({ phone }: { phone: boolean }) {
  return (
    <p className={clsx('max-w-[720px] text-pretty text-fg2', phone ? 'text-[0.9375rem]' : 'text-[0.8125rem]')}>
      A task has a priority: normal, high or critical. Its coordinator may raise or lower it, and so can you (⋯ → Priority… on the task). Choose here the models a high or critical task and its
      reviewer run on; a priority that sets none runs on Normal's, set on the Routing tab.
    </p>
  )
}

export default function PriorityPage({ phone, warnings = [] }: { phone: boolean; warnings?: SummaryWarning[] }) {
  const { m, setM, failed } = useMatrix(undefined, true)
  if (!m) return <p className={clsx('pt-5 text-fg2', phone ? 'px-4' : 'px-6')}>{failed || 'Reading every level…'}</p>
  return <Priority m={m} setM={setM} phone={phone} warnings={warnings} />
}

function Priority({ m, setM, phone, warnings }: { m: ModelsMatrix; setM: (m: ModelsMatrix) => void; phone: boolean; warnings: SummaryWarning[] }) {
  const { open, setOpen, chainCell, chainError, dialogs } = useChains(m, setM, phone, true)
  // the spaces that set nothing are one line; opened, each is a row of its own
  const [unfolded, setUnfolded] = useState(false)
  const roles = [...new Map(m.slots.map((x) => [x.role, x.title] as const))].map(([role, title]) => ({ role, title }))
  const folds = foldOf(m)
  const foldedIds = new Set(folds.folded.map((r) => r.id))
  // a space that sets nothing folds away, unless its editor is open: a reset that leaves it with nothing must not take the editor with it
  const stay = open?.id.split('|')[0]
  const shownRows = m.rows.filter((r) => !foldedIds.has(r.id) || (!unfolded && r.id === stay))
  const folded = folds.folded.filter((r) => !shownRows.includes(r))
  const fold = (
    <FoldLine
      above={folds.above}
      names={folded.map((r) => r.name)}
      open={unfolded}
      onToggle={() => {
        // folding closes an editor that was open in a row it hides
        if (unfolded && open && foldedIds.has(open.id.split('|')[0])) setOpen(null)
        setUnfolded(!unfolded)
      }}
    />
  )
  const errorLine = chainError ? (
    <Small role="status" className="text-pretty text-need-fg!">
      {chainError}
    </Small>
  ) : null
  const legend = (
    <Small className="text-pretty">
      Strong: set in that row. Faint: inherited. Same as Normal: the priority sets no chain, so its tasks run on the chain of{' '}
      <button type="button" onClick={() => setModelsTab('routing')} className="press-dim rounded-row font-medium text-accent hover:underline">
        Routing
      </button>
      , backups included. Open one and pick an Agent to give it a chain of its own; Reset takes the whole chain back. Replace a model… on Routing covers these chains too.
    </Small>
  )

  if (phone) {
    const card = (row: MatrixRow) => (
      <section key={row.id} aria-label={row.name} className="rounded-box bg-bg shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
        <div className="flex items-center gap-2 px-4 pt-3 pb-1">
          <h3 className="min-w-0 flex-1 truncate font-medium">{row.name}</h3>
          <Small>{kindWords(row)}</Small>
        </div>
        {roles.map(({ role, title }) => (
          <div key={role} className="px-4 pb-1">
            <h4 className="pt-2 pb-1 text-[0.8125rem] text-fg2">{title}</h4>
            {chainCell(row, role, title)}
          </div>
        ))}
      </section>
    )
    return (
      <div data-priority-page className="flex flex-col gap-5 px-4 pt-5 pb-6">
        <Intro phone />
        <KeptModels m={m} setM={setM} phone warnings={warnings} />
        {errorLine}
        {shownRows.map(card)}
        {folded.length ? (
          <section aria-label="Spaces that set nothing" className="rounded-box bg-bg px-2 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
            {fold}
          </section>
        ) : null}
        {unfolded ? folded.map(card) : null}
        {legend}
        {dialogs}
      </div>
    )
  }

  const line = 'border-b border-line'
  const levelRow = (r: MatrixRow) => (
    <tr key={r.id}>
      <th scope="row" className={clsx(line, 'py-2 pr-3 text-left align-top font-normal')}>
        <span className={clsx('block truncate', r.kind === 'space' ? 'text-fg' : 'font-medium')}>{r.name}</span>
        <span className="block text-[0.75rem] text-fg3">{kindWords(r)}</span>
      </th>
      {roles.map(({ role, title }) => (
        <td key={role} className={clsx(line, 'border-l px-2 py-2 align-top')}>
          {chainCell(r, role, title)}
        </td>
      ))}
    </tr>
  )
  return (
    <div data-priority-page className="flex w-full flex-col gap-3 px-6 pt-5 pb-8">
      <Intro phone={false} />
      <KeptModels m={m} setM={setM} phone={false} warnings={warnings} />
      {errorLine}
      {/* fixed columns: a chain's lines wrap inside its cell, so the table is never wider than its page */}
      <table aria-label="Models by priority" className="w-full table-fixed border-separate border-spacing-0 text-[0.8125rem]">
        <colgroup>
          <col className="w-36" />
          {roles.map((x) => (
            <col key={x.role} />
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
          </tr>
        </thead>
        <tbody>
          {shownRows.map(levelRow)}
          {folded.length ? (
            <tr>
              <td colSpan={1 + roles.length} className={line}>
                {fold}
              </td>
            </tr>
          ) : null}
          {unfolded ? folded.map(levelRow) : null}
        </tbody>
      </table>
      {legend}
      {dialogs}
    </div>
  )
}
