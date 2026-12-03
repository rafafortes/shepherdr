// A role's chain on the Settings pages that have its Backups (Agents, How tasks work), at the level the page edits: the same chain
// cell and the same chain editor as Settings → Models → Routing (useChains.tsx), so there is one editor, with Remove,
// wherever a chain is changed. The page keeps the role's own Agent, Model and Effort rows; the backups are this. The levels are
// this machine's: another machine's table is on that machine, so a page at one of its levels keeps its rows (Settings.tsx).
import type { MatrixRole, ModelsMatrix } from '@shared/types.ts'
import { useChains, useMatrix } from './useChains.tsx'
import { Small } from './ui.tsx'

export default function ChainBlock({ level, role, phone }: { level: string; role: MatrixRole; phone: boolean }) {
  const { m, setM, failed } = useMatrix(level)
  if (!m) return <Small className="py-2">{failed || 'Reading the chain…'}</Small>
  const row = m.rows.find((r) => r.id === level)
  return row ? <Block m={m} setM={setM} row={row} role={role} phone={phone} /> : null
}

function Block({ m, setM, row, role, phone }: { m: ModelsMatrix; setM: (m: ModelsMatrix) => void; row: ModelsMatrix['rows'][number]; role: MatrixRole; phone: boolean }) {
  const { chainCell, chainError, dialogs } = useChains(m, setM, phone)
  const title = m.slots.find((x) => x.role === role)?.title ?? ''
  return (
    <div className={phone ? 'py-1' : 'flex flex-col gap-1 py-1'}>
      <Small className="text-pretty">The whole chain, the Primary first and its backups after it. Open it to change an entry, move, insert, remove or add one, or reset the chain.</Small>
      {chainError ? (
        <Small role="status" className="text-pretty text-need-fg!">
          {chainError}
        </Small>
      ) : null}
      {chainCell(row, role, title)}
      {dialogs}
    </div>
  )
}
