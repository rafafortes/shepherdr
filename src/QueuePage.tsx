// Settings → Models → Queue: what waits now and why, the whole line of this machine: every task that has not started or waits
// to go on. The ones held for room come first, numbered in the order the engine starts them and grouped by what holds them (the
// machine's slots or load, a space's cap, a model's cap, every model of a space out…), then those queued after other tasks, the
// scheduled ones, the To do ones and the merges in line, the advisor's questions and the review rounds that wait for a reviewer.
// Read only: an id opens its task, and nothing here starts, stops or reorders one. The view is its own read (queue-view), apart
// from Limits & usage's: it needs none of the usage and the providers that read builds, so this tab's read is cheap. What the
// viewer opened in its sections is kept in this browser, as it was when the list was part of Limits & usage.
import clsx from 'clsx'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import type { QueueTask, QueueView, WaitingGroup, WaitingNow, WaitingTask } from '@shared/types.ts'
import { act, useSnap } from './kernel.ts'
import { TaskButton } from './TaskButton.tsx'
import { PriorityBadge, Small } from './ui.tsx'
import { UnblockMark } from './Unblock.tsx'

/** the sections and groups the viewer opened, kept in this browser: Held for room starts open. They were kept as `limits:waiting`
 *  while the list was part of Limits & usage: that is read where this has none yet, so nobody's folds are lost */
const OPEN = 'queue:open'
const OPEN_BEFORE = 'limits:waiting'
const WAIT_CARD = 'rounded-box bg-bg px-3 py-2 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble'
/** how many rows of a group show before its Show all button */
const WAIT_ROWS = 10
/** How long the tab waits before it reads the view again after a change. A snapshot arrives with every change of any task (and one
 *  every 30 s at rest), and each read is the whole queue: one read at most per this, never one per snapshot (SHE-165). */
const QUEUE_EVERY = 2_000

function readOpen(): Record<string, boolean> {
  try {
    // a stored value that is no object (another version, a hand) keeps no section open instead of breaking the page
    const v = JSON.parse(localStorage.getItem(OPEN) ?? localStorage.getItem(OPEN_BEFORE) ?? '{}') as unknown
    return v && typeof v === 'object' ? (v as Record<string, boolean>) : {}
  } catch {
    return {}
  }
}
function saveOpen(o: Record<string, boolean>) {
  try {
    localStorage.setItem(OPEN, JSON.stringify(o))
  } catch {
    /* a browser with no storage keeps its sections open for this page only */
  }
}

/** the count of one kind: "37 held for room", "1 merge waiting" */
const countWords = (n: number, rest: string) => `${n} ${rest}`

/** the view of the queue: read when the tab opens, at most once every QUEUE_EVERY while something changes (one trailing read, never
 *  a queue of them), and none while the browser tab is hidden: shown again, it reads once */
function useQueueView() {
  const snap = useSnap()
  const [view, setView] = useState<QueueView | null>(null)
  const [failed, setFailed] = useState('')
  // the snapshot on screen now: one that arrives while a read is on its way makes that read out of date
  const seen = useRef(snap)
  const ask = useRef<() => void>(() => undefined)
  // what the reads are doing, kept across the effect's runs: the app runs in StrictMode, which opens the tab twice (mount, close, mount),
  // and the read the first one sent is the one the second waits for
  const reads = useRef({ timer: null as ReturnType<typeof setTimeout> | null, busy: false, dirty: false, at: 0, gone: false, for: snap })
  useEffect(() => {
    const r = reads.current
    r.gone = false
    const go = () => {
      if (r.gone) return
      if (document.visibilityState === 'hidden') {
        r.dirty = true
        return
      }
      r.busy = true
      r.dirty = false
      r.at = Date.now()
      r.for = seen.current
      act({ type: 'queue-view' })
        .then((next) => {
          if (r.gone) return
          setView(next as QueueView)
          setFailed('')
          // a change that landed while this read was on its way may make what it brought older than the screen
          if (seen.current !== r.for) r.dirty = true
        })
        .catch((e: Error) => !r.gone && setFailed(e.message))
        .finally(() => {
          r.busy = false
          if (!r.gone && r.dirty) ask.current()
        })
    }
    ask.current = () => {
      if (r.busy) {
        r.dirty = true
        return
      }
      r.dirty = true
      if (r.timer || document.visibilityState === 'hidden') return
      r.timer = setTimeout(
        () => {
          r.timer = null
          go()
        },
        Math.max(0, r.at + QUEUE_EVERY - Date.now()),
      )
    }
    const shownAgain = () => {
      if (document.visibilityState === 'hidden') return
      if (r.timer) clearTimeout(r.timer)
      r.timer = null
      if (!r.busy) go()
      else r.dirty = true
    }
    document.addEventListener('visibilitychange', shownAgain)
    if (!r.busy) go()
    return () => {
      r.gone = true
      if (r.timer) clearTimeout(r.timer)
      r.timer = null
      document.removeEventListener('visibilitychange', shownAgain)
    }
  }, [])
  // a change of any task is a new snapshot: the tab reads again, at most once every QUEUE_EVERY
  useEffect(() => {
    if (seen.current === snap) return
    seen.current = snap
    ask.current()
  }, [snap])
  return { view, failed, again: () => ask.current() }
}

/** Settings → Models → Queue */
export default function QueuePage({ phone }: { phone: boolean }) {
  const { view, failed, again } = useQueueView()
  if (!view) return <p className="px-6 pt-5 text-fg2">{failed || 'Reading the queue…'}</p>
  return (
    <div className={clsx('flex w-full flex-col gap-5', phone ? 'px-4 pb-6 pt-4' : 'px-6 pt-5 pb-8')}>
      <Waiting w={view.waiting} phone={phone} onSaved={again} />
      {failed ? (
        <Small role="alert" className="text-need-fg">
          {failed}
        </Small>
      ) : null}
    </div>
  )
}

/** the Waiting now list: every task that has not started or waits to go on, in the order it will go, and why. Held tasks
 *  are numbered in the engine's own start order; the rest are queued after other tasks, scheduled, waiting for a go or
 *  waiting to merge. The advisor's questions and the review rounds wait too. Read only: an id opens its task. */
function Waiting({ w, phone, onSaved }: { w: WaitingNow; phone: boolean; onSaved?: () => void }) {
  const [open, setOpen] = useState<Record<string, boolean>>(readOpen)
  const shown = (id: string, byDefault: boolean) => open[id] ?? byDefault
  const toggle = (id: string, byDefault: boolean) =>
    setOpen((prev) => {
      const next = { ...prev, [id]: !(prev[id] ?? byDefault) }
      saveOpen(next)
      return next
    })
  const queued = w.queued.reduce((n, g) => n + g.tasks.length, 0)
  const counts = [
    ...(w.held ? [countWords(w.held, 'held for room')] : []),
    ...(queued ? [countWords(queued, 'queued after other tasks')] : []),
    ...(w.scheduled.length ? [countWords(w.scheduled.length, 'scheduled')] : []),
    ...(w.todo.length ? [countWords(w.todo.length, 'waiting for a go')] : []),
    ...(w.merges.length ? [countWords(w.merges.length, w.merges.length === 1 ? 'merge waiting' : 'merges waiting')] : []),
  ]
  const none = !counts.length && !w.advisor.length && !w.reviews.length
  return (
    <section aria-label="Waiting now" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 className="font-medium">Waiting now</h2>
        <Small>{counts.length ? counts.join(' · ') : 'Nothing is held for room'}</Small>
      </div>
      {none ? <Small className="text-pretty">Every limit has room now: nothing waits for a slot, a load or a cap.</Small> : null}
      {w.spaceLines.some((s) => s.working || s.held || s.queued) ? (
        <ul className="flex flex-col gap-0.5">
          {w.spaceLines
            .filter((s) => s.working || s.held || s.queued)
            .map((s) => (
              <li key={s.name} className="text-fg2 text-pretty">
                <span className="font-medium">{s.name}:</span>{' '}
                {[s.working ? `${s.working} working` : '', s.held ? `${s.held} held` : '', s.queued ? `${s.queued} queued` : ''].filter(Boolean).join(', ')}
              </li>
            ))}
        </ul>
      ) : null}
      {counts.length ? (
        <Fragment>
          <WaitSection id="held" title="Held for room" byDefault open={shown} toggle={toggle}>
            {w.groups.length ? (
              <ul className={clsx('grid gap-2', phone ? '' : 'md:grid-cols-2')}>
                {w.groups.map((g) => (
                  <WaitGroup key={g.id} g={g} numbered open={shown} toggle={toggle} onSaved={onSaved} />
                ))}
              </ul>
            ) : (
              <Small className="text-pretty">Nothing here now.</Small>
            )}
          </WaitSection>
          <WaitSection id="queued" title="Queued after other tasks" open={shown} toggle={toggle}>
            {w.behindYou.tasks ? (
              <Small className="text-pretty">
                {w.behindYou.tasks} {w.behindYou.tasks === 1 ? 'task waits' : 'tasks wait'} behind {w.behindYou.roots.length} {w.behindYou.roots.length === 1 ? 'task that needs' : 'tasks that need'}{' '}
                you:{' '}
                {w.behindYou.roots.map((id, i) => (
                  <Fragment key={id}>
                    <TaskButton id={id} />
                    {i < w.behindYou.roots.length - 1 ? ', ' : ''}
                  </Fragment>
                ))}
              </Small>
            ) : null}
            {w.queued.length ? (
              <ul className={clsx('grid gap-2', phone ? '' : 'md:grid-cols-2')}>
                {w.queued.map((g) => (
                  <WaitGroup key={g.id} g={g} open={shown} toggle={toggle} />
                ))}
              </ul>
            ) : (
              <Small className="text-pretty">Nothing here now.</Small>
            )}
          </WaitSection>
          <WaitSection id="scheduled" title="Scheduled" open={shown} toggle={toggle}>
            <WaitList id="scheduled" title="Starting soonest first" tasks={w.scheduled} phone={phone} open={shown} toggle={toggle} />
          </WaitSection>
          <WaitSection id="todo" title="Waiting for a go" open={shown} toggle={toggle}>
            <WaitList id="todo" title="To do" tasks={w.todo} phone={phone} open={shown} toggle={toggle} />
          </WaitSection>
          <WaitSection id="merges" title="Merges waiting" open={shown} toggle={toggle}>
            <WaitList id="merges" title="In line to merge" tasks={w.merges} phone={phone} open={shown} toggle={toggle} />
          </WaitSection>
        </Fragment>
      ) : null}
      {w.advisor.length || w.reviews.length ? (
        <ul className={clsx('grid gap-2', phone ? '' : 'md:grid-cols-2')}>
          {w.advisor.length ? (
            <li className={WAIT_CARD}>
              <span className="font-medium">Questions waiting for the advisor</span>
              <ul className="flex flex-col gap-0.5 pt-1">
                {w.advisor.map((a) => (
                  <li key={a.chat} className="text-pretty text-fg2">
                    {a.task ? <TaskButton id={a.task} /> : null}
                    {a.words}
                  </li>
                ))}
              </ul>
            </li>
          ) : null}
          {w.reviews.length ? (
            <li className={WAIT_CARD}>
              <span className="font-medium">Review rounds waiting for a reviewer</span>
              <ul className="flex flex-col gap-0.5 pt-1">
                {w.reviews.map((r) => (
                  <li key={r.task} className="text-pretty text-fg2">
                    <TaskButton id={r.task} />
                    {r.words}
                  </li>
                ))}
              </ul>
            </li>
          ) : null}
        </ul>
      ) : null}
    </section>
  )
}

/** one collapsible section of Waiting now: Held for room starts open, the rest closed; what the viewer opened is kept.
 *  Its title is a heading and the button inside it (a button holds no heading: assistive technology would lose it), and
 *  the button says whether it is open and which region it controls */
function WaitSection({
  id,
  title,
  byDefault = false,
  open,
  toggle,
  children,
}: {
  id: string
  title: string
  byDefault?: boolean
  open: (id: string, byDefault: boolean) => boolean
  toggle: (id: string, byDefault: boolean) => void
  children: ReactNode
}) {
  const isOpen = open(id, byDefault)
  const content = `waiting-${id}`
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h3 className="font-medium">
        <button
          type="button"
          aria-expanded={isOpen}
          aria-controls={content}
          onClick={() => toggle(id, byDefault)}
          className="press-dim flex w-full items-center justify-between gap-2 rounded-row py-0.5 text-left hover:bg-hover"
        >
          {title}
          <span aria-hidden="true" className="text-fg3">
            {isOpen ? '−' : '+'}
          </span>
        </button>
      </h3>
      <div id={content} className={isOpen ? 'flex flex-col gap-2' : 'hidden'}>
        {isOpen ? children : null}
      </div>
    </section>
  )
}

/** one group in Waiting now: its count and at most its first rows, with Show all N for the rest */
function WaitGroup({
  g,
  numbered = false,
  open,
  toggle,
  onSaved,
}: {
  g: WaitingGroup
  numbered?: boolean
  open: (id: string, byDefault: boolean) => boolean
  toggle: (id: string, byDefault: boolean) => void
  /** the tab reads its view again (an Unblock wrote a cap) */
  onSaved?: () => void
}) {
  const id = `group:${g.id}`
  const all = open(id, false)
  const rows = all ? g.tasks : g.tasks.slice(0, WAIT_ROWS)
  return (
    <li data-group={g.id} className={WAIT_CARD}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="font-medium">
          {g.title} <span className="tabular-nums text-fg2">· {g.tasks.length}</span>
        </span>
        {g.limit ? <Small className="text-pretty">{g.limit}</Small> : null}
        {/* every task of the group is held by the same 0 in the caps: it can be lifted here, at the level it is set at */}
        {g.unblock ? <UnblockMark info={g.unblock} caps={g.unblock.caps} phone={false} words="Unblock" onSaved={onSaved} /> : null}
      </div>
      <ul className="flex flex-col gap-0.5 pt-1">
        {rows.map((t: WaitingTask) => (
          <li key={t.id} className="flex min-w-0 flex-wrap gap-x-2 text-fg2">
            {numbered ? <span className="tabular-nums text-fg3">{(t.order ?? 0) + 1}.</span> : null}
            <TaskButton id={t.id} />
            {t.level ? <PriorityBadge level={t.level} className="self-center" /> : null}
            <span className="min-w-0 text-pretty">
              {t.space} · {t.words}
              {t.need ? <span className="text-need-fg">{t.words === `After ${t.need.id}` ? `, which ${t.need.words}` : ` · ${t.need.id} ${t.need.words}`}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {g.tasks.length > WAIT_ROWS ? (
        <button type="button" onClick={() => toggle(id, false)} className="press-dim mt-1 rounded-row font-medium text-accent hover:underline">
          {all ? 'Show less' : `Show all ${g.tasks.length}`}
        </button>
      ) : null}
    </li>
  )
}

/** the flat kinds of Waiting now (scheduled, To do, merges): one group card, with its count and its first rows */
function WaitList({
  id,
  title,
  tasks,
  phone,
  open,
  toggle,
}: {
  id: string
  title: string
  tasks: QueueTask[]
  phone: boolean
  open: (id: string, byDefault: boolean) => boolean
  toggle: (id: string, byDefault: boolean) => void
}) {
  if (!tasks.length) return <Small className="text-pretty">Nothing here now.</Small>
  const key = `group:${id}`
  const all = open(key, false)
  const rows = all ? tasks : tasks.slice(0, WAIT_ROWS)
  return (
    <ul className={clsx('grid gap-2', phone ? '' : 'md:grid-cols-2')}>
      <li data-group={`list:${id}`} className={WAIT_CARD}>
        <span className="font-medium">
          {title} <span className="tabular-nums text-fg2">· {tasks.length}</span>
        </span>
        <ul className="flex flex-col gap-0.5 pt-1">
          {rows.map((t) => (
            <li key={t.id} className="flex min-w-0 flex-wrap gap-x-2 text-fg2">
              <TaskButton id={t.id} />
              {t.level ? <PriorityBadge level={t.level} className="self-center" /> : null}
              <span className="min-w-0 text-pretty">
                {t.spaceName} · {t.words}
              </span>
            </li>
          ))}
        </ul>
        {tasks.length > WAIT_ROWS ? (
          <button type="button" onClick={() => toggle(key, false)} className="press-dim mt-1 rounded-row font-medium text-accent hover:underline">
            {all ? 'Show less' : `Show all ${tasks.length}`}
          </button>
        ) : null}
      </li>
    </ul>
  )
}
