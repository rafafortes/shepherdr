// Settings → Models → Summary: the summary (ModelsSummary.tsx) as a tab. A warning's Change… on a cap opens that cap's cell
// here, under the summary; one on a chain entry goes to the Routing tab, which opens the entry's chain (the page does that).
import { useState } from 'react'
import type { ModelsSummary as Summary } from '@shared/types.ts'
import ModelsSummary from './ModelsSummary.tsx'

export default function SummaryTab({
  s,
  phone,
  onGo,
  onSaved,
}: {
  s: Summary | null
  phone: boolean
  onGo: (row: string, slot: string) => void
  /** a warning's Unblock wrote a cap: the page reads the summary again now, not at the next snapshot only */
  onSaved?: () => void
}) {
  // the cap cell open (cap|<pattern>, see CapCell), which a warning's Change… opens too
  const [capOpen, setCapOpen] = useState<string | null>(null)
  if (!s) return <p className={phone ? 'px-4 pt-5 text-fg2' : 'px-6 pt-5 text-fg2'}>Reading the summary…</p>
  const go = (row: string, slot: string) => {
    if (row !== 'cap') return onGo(row, slot)
    const id = `cap|${slot}`
    setCapOpen(id)
    requestAnimationFrame(() => document.querySelector(`[data-cell="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center' }))
  }
  return (
    <div className={phone ? 'px-4 pb-6' : 'px-6 pb-8'}>
      <ModelsSummary s={s} phone={phone} go={go} capOpen={capOpen} onCapOpen={setCapOpen} onSaved={onSaved} />
    </div>
  )
}
