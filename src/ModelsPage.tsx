// Settings → Models: one page, eight tabs. Routing (the default: the profiles bar, Replace a model…, every level's chains in one
// table, and When the primary is back), Priority (the chains a high or a critical task and its reviewer run on, at every level),
// Available models, Limits & usage (every limit of this machine with what has been used), the Queue (what waits now and why), the
// Summary and Ranking (how the models that ran finished tasks rank), and Policy (the model policy's proposals for the tasks' chain,
// which you apply, dismiss or undo). The Summary's tab carries a count where it has warnings, the Queue's where tasks are held for
// room. The tab shown is kept in the Settings screen (models-tabs.ts), so a reload and a step back land on it. Routing comes with the
// page; each other tab's code is brought in when it is opened. A warning's Change… on a chain entry shows the Routing tab, which opens
// that entry's chain. On a phone the tabs keep one line and a finger's height each and the row scrolls sideways inside itself, the
// tab shown brought into view: eight do not share 390 px.
import clsx from 'clsx'
import { lazy, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ModelsSummary as Summary } from '@shared/types.ts'
import { act, useSnap, useUI } from './kernel.ts'
import { type ModelsTab, TABS, tabOf } from './models-tabs.ts'
import RoutingTab, { type Goto } from './RoutingTab.tsx'
import { Lazy, setModelsTab } from './settings-parts.tsx'
import { shownWarnings, useHidden } from './summary-warnings.ts'

const PriorityTab = lazy(() => import('./PriorityPage.tsx'))
const AvailableModels = lazy(() => import('./AvailableModels.tsx'))
const LimitsTab = lazy(() => import('./LimitsPage.tsx'))
const QueueTab = lazy(() => import('./QueuePage.tsx'))
const SummaryTab = lazy(() => import('./SummaryTab.tsx'))
const RankingTab = lazy(() => import('./RankingPage.tsx'))
const PolicyTab = lazy(() => import('./PolicyPage.tsx'))

export default function ModelsPage({ phone }: { phone: boolean }) {
  const snap = useSnap()
  const tab = useUI((u) => tabOf(u.settings?.tab))
  // the summary: read with every change (its numbers move as the logs are read and the agents work), for its tab's count too
  const [summary, setSummary] = useState<Summary | null>(null)
  const [target, setTarget] = useState<Goto | null>(null)
  const hidden = useHidden()
  // the tab shown stays in view where the row scrolls (a phone's): brought to the middle of the row when it is cut off, never
  // moving the page itself
  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = row.current
    const el = document.getElementById(`models-tab-${tab}`)
    if (!box || !el) return
    const b = box.getBoundingClientRect()
    const t = el.getBoundingClientRect()
    if (t.left < b.left || t.right > b.right) box.scrollLeft += t.left - b.left - (b.width - t.width) / 2
  }, [tab])
  // read with every change, and again on `reads`: a warning's own Unblock writes a cap, and the summary must show it at once
  const [reads, setReads] = useState(0)
  useEffect(() => {
    let live = true
    act({ type: 'models-summary' })
      .then((r) => live && setSummary(r as Summary))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [snap, reads])
  const warnings = summary ? shownWarnings(summary.warnings, hidden).length : 0
  // the numbers on the tabs: the warnings the Summary shows, and the tasks held for room (the Queue's list)
  const counts: Partial<Record<ModelsTab, { n: number; words: string }>> = {
    summary: { n: warnings, words: `${warnings} ${warnings === 1 ? 'warning' : 'warnings'}` },
    queue: { n: summary?.held ?? 0, words: `${summary?.held ?? 0} held for room` },
  }
  // the arrow keys move along the tabs and show the one they land on; Home and End go to the first and the last
  const key = (e: KeyboardEvent) => {
    const at = TABS.findIndex((t) => t.id === tab)
    const to = e.key === 'ArrowRight' ? at + 1 : e.key === 'ArrowLeft' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? TABS.length - 1 : null
    if (to === null) return
    e.preventDefault()
    const next = TABS[(to + TABS.length) % TABS.length]
    if (!next) return
    setModelsTab(next.id)
    document.getElementById(`models-tab-${next.id}`)?.focus()
  }
  return (
    <div className="flex w-full flex-col">
      <div
        ref={row}
        role="tablist"
        aria-label="Models"
        onKeyDown={key}
        className={clsx('flex overflow-x-auto overscroll-x-contain border-b border-line [scrollbar-width:none]', phone ? 'px-2' : 'gap-0.5 px-5')}
      >
        {TABS.map((t) => {
          const on = t.id === tab
          const count = counts[t.id]
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`models-tab-${t.id}`}
              aria-selected={on}
              aria-controls="models-panel"
              aria-description={count?.n ? count.words : undefined}
              tabIndex={on ? 0 : -1}
              onClick={() => setModelsTab(t.id)}
              className={clsx(
                'press-dim relative -mb-px flex items-center gap-1.5 border-b-2 focus-visible:rounded-row',
                // every tab keeps its name on one line and its own width, so the row of eight scrolls inside itself on a phone, a finger's height each
                phone ? 'h-11 shrink-0 justify-center px-3 text-[0.8125rem] whitespace-nowrap' : 'h-9 shrink-0 px-2.5 text-[0.8125rem] whitespace-nowrap coarse:h-11',
                on ? 'border-fg font-medium text-fg' : 'border-transparent text-fg2 hover:text-fg',
              )}
            >
              {t.name}
              {count?.n ? (
                <span
                  aria-hidden="true"
                  className={clsx(
                    'rounded-full font-medium tabular-nums',
                    t.id === 'summary' ? 'bg-need text-white' : 'bg-line2 text-fg',
                    // on a phone the count sits in the tab's corner: it takes no width from the label
                    phone ? 'absolute top-0.5 right-0.5 px-1 text-[0.625rem] leading-3' : 'px-1.5 text-[0.6875rem] leading-4',
                  )}
                >
                  {count.n}
                </span>
              ) : null}
            </button>
          )
        })}
      </div>
      <div role="tabpanel" id="models-panel" aria-labelledby={`models-tab-${tab}`}>
        <TabBody tab={tab} phone={phone} summary={summary} target={target} setTarget={setTarget} onSaved={() => setReads((n) => n + 1)} />
      </div>
    </div>
  )
}

/** the tab shown: Routing with the page, the others when they are opened */
function TabBody({
  tab,
  phone,
  summary,
  target,
  setTarget,
  onSaved,
}: {
  tab: ModelsTab
  phone: boolean
  summary: Summary | null
  target: Goto | null
  setTarget: (t: Goto | null) => void
  /** the summary read again now (a warning's Unblock wrote a cap) */
  onSaved: () => void
}) {
  if (tab === 'routing') return <RoutingTab phone={phone} target={target} onTarget={() => setTarget(null)} />
  return (
    <Lazy>
      {tab === 'priority' ? (
        <PriorityTab phone={phone} warnings={summary?.warnings ?? []} />
      ) : tab === 'available' ? (
        <div className={phone ? 'px-4 pb-6' : 'px-6 pb-8'}>
          <AvailableModels phone={phone} />
        </div>
      ) : tab === 'limits' ? (
        <LimitsTab phone={phone} />
      ) : tab === 'queue' ? (
        <QueueTab phone={phone} />
      ) : tab === 'ranking' ? (
        <RankingTab phone={phone} />
      ) : tab === 'policy' ? (
        <PolicyTab phone={phone} />
      ) : (
        <SummaryTab
          s={summary}
          phone={phone}
          onSaved={onSaved}
          onGo={(row, slot) => {
            setTarget({ row, slot })
            setModelsTab('routing')
          }}
        />
      )}
    </Lazy>
  )
}
