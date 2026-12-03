// Settings → Models: one page, five tabs. Routing (the default: the profiles bar, Replace a model…, every level's chains in one
// table, and When the primary is back), Available models, Limits & usage (every limit of this machine with what has been used),
// the Queue (what waits now and why) and the Summary. The Summary's tab carries a count where it has warnings, the Queue's where
// tasks are held for room. The tab shown is kept in the Settings screen (models-tabs.ts), so a reload and a step back land on it.
// Routing comes with the page; each other tab's code is brought in when it is opened. A warning's Change… on a chain entry
// shows the Routing tab, which opens that entry's chain.
import clsx from 'clsx'
import { lazy, useEffect, useState, type KeyboardEvent } from 'react'
import type { ModelsSummary as Summary } from '@shared/types.ts'
import { act, useSnap, useUI } from './kernel.ts'
import { type ModelsTab, TABS, tabOf } from './models-tabs.ts'
import RoutingTab, { type Goto } from './RoutingTab.tsx'
import { Lazy, setModelsTab } from './settings-parts.tsx'
import { shownWarnings, useHidden } from './summary-warnings.ts'

const AvailableModels = lazy(() => import('./AvailableModels.tsx'))
const LimitsTab = lazy(() => import('./LimitsPage.tsx'))
const QueueTab = lazy(() => import('./QueuePage.tsx'))
const SummaryTab = lazy(() => import('./SummaryTab.tsx'))

export default function ModelsPage({ phone }: { phone: boolean }) {
  const snap = useSnap()
  const tab = useUI((u) => tabOf(u.settings?.tab))
  // the summary: read with every change (its numbers move as the logs are read and the agents work), for its tab's count too
  const [summary, setSummary] = useState<Summary | null>(null)
  const [target, setTarget] = useState<Goto | null>(null)
  const hidden = useHidden()
  useEffect(() => {
    let live = true
    act({ type: 'models-summary' })
      .then((r) => live && setSummary(r as Summary))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [snap])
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
                // a phone's five tabs share the width, a long name on two lines; a wider screen's keep their own
                phone ? 'h-11 min-w-0 flex-1 justify-center px-1 text-center text-[0.75rem] leading-tight' : 'h-9 shrink-0 px-2.5 text-[0.8125rem] whitespace-nowrap coarse:h-11',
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
                    // on a phone the count sits in the tab's corner: it takes no width from a label that is already on two lines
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
        <TabBody tab={tab} phone={phone} summary={summary} target={target} setTarget={setTarget} />
      </div>
    </div>
  )
}

/** the tab shown: Routing with the page, the others when they are opened */
function TabBody({ tab, phone, summary, target, setTarget }: { tab: ModelsTab; phone: boolean; summary: Summary | null; target: Goto | null; setTarget: (t: Goto | null) => void }) {
  if (tab === 'routing') return <RoutingTab phone={phone} target={target} onTarget={() => setTarget(null)} />
  return (
    <Lazy>
      {tab === 'available' ? (
        <div className={phone ? 'px-4 pb-6' : 'px-6 pb-8'}>
          <AvailableModels phone={phone} />
        </div>
      ) : tab === 'limits' ? (
        <LimitsTab phone={phone} />
      ) : tab === 'queue' ? (
        <QueueTab phone={phone} />
      ) : (
        <SummaryTab
          s={summary}
          phone={phone}
          onGo={(row, slot) => {
            setTarget({ row, slot })
            setModelsTab('routing')
          }}
        />
      )}
    </Lazy>
  )
}
