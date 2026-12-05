// Merge log: the live output of a task's merge run (the gate, or the pre-flight before it), and the last one after it is
// over. Plain text, read only; the tail follows while a run goes on, a button jumps to the end, older lines load on
// demand. Never more than a window at a time: a phone is never handed a whole log.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { definePlugin } from '@client/kernel.ts'
import { Ghost, ic, LogIcon, ReloadIcon, Small } from '@client/ui.tsx'
import type { GateLogView, Task } from '@shared/types.ts'

/** the window the client holds: at most this many lines at a time, growing only when the log grows */
const WINDOW = 100

export function MergeLog({ task }: { task: Task; chatKey: string }) {
  const [lines, setLines] = useState<string[]>([])
  const [total, setTotal] = useState(0)
  const [first, setFirst] = useState(0)
  const [live, setLive] = useState(false)
  const [kind, setKind] = useState<'gate' | 'preflight' | undefined>(undefined)
  const [file, setFile] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  // the tail's own read: the next read that works clears it
  const [error, setError] = useState('')
  // a "Load earlier lines" that failed: a tail read that works says nothing about it, so only a load clears it
  const [moreError, setMoreError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [jump, setJump] = useState(false)
  const held = useRef({ first: 0, lines: [] as string[], log: null as string | null })
  const follow = useRef(true)
  const box = useRef<HTMLDivElement>(null)
  const comp = useRef<{ h: number; top: number } | null>(null)

  const scrollToEnd = useCallback(() => {
    const el = box.current
    // a frame asked for before a scroll-up must not undo it
    if (el && follow.current) el.scrollTop = el.scrollHeight
  }, [])

  const scrollBottom = useCallback(() => {
    follow.current = true
    setJump(false)
    requestAnimationFrame(scrollToEnd)
  }, [scrollToEnd])

  /* fold a fresh tail into the held window: following, the fresh tail replaces it; scrolled up, only the lines past
   * the end we already hold are new */
  const foldTail = useCallback((b: GateLogView) => {
    // the file is never stale here: the name rides on the view, and a new run replaces the held window entirely
    setLive(b.live)
    setKind(b.kind)
    setFile(b.log)
    setTotal(b.total)
    setGone(!b.log)
    if (!b.log) {
      held.current = { first: 0, lines: [], log: null }
      setLines([])
      setFirst(0)
      return
    }
    const held0 = held.current
    if (follow.current || held0.log !== b.log || b.from > held0.first + held0.lines.length) {
      // following, or the held window no longer overlaps the fresh tail (a new run, or a burst that outruns the
      // window): the fresh tail replaces what is held — never a gap between the held lines and the new ones
      held.current = { first: b.from, lines: b.lines, log: b.log }
      setLines(b.lines)
      setFirst(b.from)
      return
    }
    const next = held0.first + held0.lines.length
    const start = Math.max(0, next - b.from)
    const append = b.lines.slice(start)
    if (append.length) {
      const nextLines = [...held0.lines, ...append]
      held.current = { first: held0.first, lines: nextLines, log: b.log }
      setLines(nextLines)
      setFirst(held0.first)
    }
  }, [])

  const refresh = useCallback(async () => {
    try {
      const r = await fetch(`api/merge-log?task=${encodeURIComponent(task.id)}`)
      const b = (await r.json().catch(() => ({}))) as GateLogView & { error?: string }
      if (!r.ok) throw new Error(b.error ?? `It said ${r.status}.`)
      foldTail(b)
      setError('')
      setLoaded(true)
      if (follow.current) requestAnimationFrame(scrollToEnd)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Can’t reach Shepherdr right now.')
    }
  }, [task, foldTail, scrollToEnd])

  useEffect(() => {
    void refresh()
    const t = setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void refresh()
    }, 1000)
    return () => clearInterval(t)
  }, [refresh])

  const onScroll = () => {
    const el = box.current
    if (!el) return
    const atTheEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 8
    follow.current = atTheEnd
    setJump(!atTheEnd)
  }

  /* load the window above the one held: re-read from an index, prepend what is not already there */
  const loadMore = async () => {
    const held0 = held.current
    const from = Math.max(0, held0.first - WINDOW)
    if (from === held0.first || loadingMore) return
    // the older lines are on screen now: the tail does not replace what holds them
    follow.current = false
    setLoadingMore(true)
    // a new load starts clean: the last load's error stays only until the next one
    setMoreError('')
    const el = box.current
    if (el) comp.current = { h: el.scrollHeight, top: el.scrollTop }
    try {
      const r = await fetch(`api/merge-log?task=${encodeURIComponent(task.id)}&from=${from}`)
      const b = (await r.json().catch(() => ({}))) as GateLogView & { error?: string }
      if (!r.ok) throw new Error(b.error ?? `It said ${r.status}.`)
      // the lines below the held window: [b.from, heldFirst) — b.lines covers [b.from, b.from+n)
      const toAdd = Math.max(0, Math.min(b.lines.length, held0.first - b.from))
      const add = b.lines.slice(0, toAdd)
      const nextLines = [...add, ...held0.lines]
      held.current = { first: b.from, lines: nextLines, log: b.log }
      setLines(nextLines)
      setFirst(b.from)
      if (b.total) setTotal(b.total)
    } catch (e) {
      setMoreError(e instanceof Error ? e.message : 'Can’t reach Shepherdr right now.')
    } finally {
      setLoadingMore(false)
    }
  }

  /* keep the view where it was while lines are prepended above it */
  useLayoutEffect(() => {
    const c = comp.current
    if (!c) return
    comp.current = null
    const el = box.current
    if (!el) return
    el.scrollTop = c.top + (el.scrollHeight - c.h)
  })

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-10 shrink-0 items-center gap-2 border-b border-line px-3 phone:min-h-11">
        <LogIcon className="size-4 shrink-0 text-fg2" aria-hidden="true" />
        <span className="text-sm font-medium text-fg">Merge log</span>
        {live ? (
          <span className="flex items-center gap-1.5 text-xs text-fg2" aria-live="off">
            <span className="size-2 rounded-full bg-work motion-safe:animate-pulse" aria-hidden="true" />
            <span>Live</span>
          </span>
        ) : null}
        <span className="ml-auto min-w-0 truncate text-xs text-fg3">
          {kind ? (kind === 'preflight' ? 'Pre-flight' : 'Merge gate') : null}
          {file ? <> · {file}</> : null}
        </span>
      </div>
      <div ref={box} onScroll={onScroll} className="min-h-0 flex-1 overflow-auto bg-well px-3 py-2 phone:px-3">
        {error || moreError ? (
          <div className="flex items-center gap-2 py-2 text-xs text-need-fg" role="alert">
            {error ? <Small>{error}</Small> : null}
            {moreError ? <Small>{moreError}</Small> : null}
            {/* Retry reads the tail again; a failed earlier-lines load is tried again with its own button */}
            {error ? (
              <Ghost onClick={() => refresh()}>
                <ReloadIcon className={ic} />
                Retry
              </Ghost>
            ) : null}
          </div>
        ) : null}
        {!loaded ? (
          <Small>Reading the log…</Small>
        ) : !lines.length ? (
          <Small className="py-1">{live ? 'The run is going — nothing has been printed yet.' : gone ? 'There is no log of this merge.' : 'The log is empty.'}</Small>
        ) : (
          <div
            role="log"
            aria-label="Merge log"
            aria-live="off"
            className="font-mono text-[0.8125rem] leading-5 text-fg2 phone:text-[0.875rem] phone:leading-6"
            style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
          >
            {first > 0 ? (
              <div className="mb-1 flex justify-center">
                <Ghost disabled={loadingMore} onClick={loadMore}>
                  {loadingMore ? 'Loading…' : 'Load earlier lines'}
                </Ghost>
              </div>
            ) : null}
            {lines.map((l, i) => (
              // an empty line still takes a row, so a gate that prints blank lines lines up
              // a log line's identity is its absolute position in the log; content repeats and shifts per poll
              // biome-ignore lint/suspicious/noArrayIndexKey: positional lines, not a collection of identified items
              <div key={first + i} className="whitespace-pre-wrap break-words">
                {l || ' '}
              </div>
            ))}
            <div className="mt-2 text-center text-xs text-fg3">{total > 0 ? `${first + 1}–${first + lines.length} of ${total}` : ''}</div>
          </div>
        )}
      </div>
      {jump ? (
        <button
          type="button"
          onClick={scrollBottom}
          className="press-dim absolute right-3 bottom-3 z-1 inline-flex h-9 items-center gap-1.5 rounded-full bg-fg px-3 text-[0.8125rem] font-medium text-bg shadow-toast coarse:h-10 phone:h-10 phone:px-4 phone:text-sm"
        >
          Jump to the end
        </button>
      ) : null}
    </div>
  )
}

export default definePlugin({
  name: 'merge-log',
  setup(reg) {
    reg.taskPanel.push({ id: 'merge-log', order: 45, label: 'Merge log', Icon: LogIcon, View: MergeLog })
  },
})
