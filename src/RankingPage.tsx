// Settings → Models → Ranking: how the models that ran finished tasks rank, weighed the way the preset says. Three things feed a
// row: what the tasks delivered (merged or closed), the reviews and the human's ratings, the merge gate, the models'
// reliability and what they used. It says what it holds, then the window, a space, a role and the two filters sit above; a
// desktop sorts by a column and expands a row, a phone shows the same as cards. Nothing is stored here: the ranking is read again
// whenever a filter, a saved preset or the snapshot changes.

import type { ModelRanking, RankingPreset, RankingRole, RankingRow, RankingSignal, RankingWeights } from '@shared/types.ts'
import clsx from 'clsx'
import { Fragment, useEffect, useState } from 'react'
import { tokens } from '../shared/quota-words.ts'
import { act, useSnap } from './kernel.ts'
import { Pick, setModelsTab, shown } from './settings-parts.tsx'
import { DownIcon, Empty, Ghost, ic, Primary, Small, Tab, Tabs } from './ui.tsx'

/** the periods the filters offer, and the days each means (none: every task kept) */
const PERIODS: [string, number | undefined][] = [
  ['7d', 7],
  ['30d', 30],
  ['90d', 90],
  ['All', undefined],
]
/** the five presets, and their words */
const PRESETS: [RankingPreset, string][] = [
  ['balanced', 'Balanced'],
  ['quality', 'Quality'],
  ['reliability', 'Reliability'],
  ['efficiency', 'Efficiency'],
  ['custom', 'Custom'],
]
/** the five parts of a score, as the weights editor and a row's details name them */
const PARTS: [keyof RankingWeights, string][] = [
  ['delivery', 'Delivery'],
  ['quality', 'Quality'],
  ['gate', 'Gate'],
  ['stability', 'Stability'],
  ['efficiency', 'Efficiency'],
]
/** what each signal says, and its look */
const SIGNALS: Record<RankingSignal, [string, string]> = {
  keep: ['Keep', 'bg-sel text-fg'],
  watch: ['Watch', 'bg-hover text-fg2'],
  review: ['Review', 'font-medium text-need-fg'],
  'low-sample': ['Low sample', 'text-fg3'],
}
/** the signals in the order they weigh, for the column that sorts by one */
const ORDER: RankingSignal[] = ['keep', 'watch', 'review', 'low-sample']
/** a chip's look: a status, a signal, a low sample */
const CHIP = 'rounded-full px-1.5 text-[0.6875rem] leading-4 whitespace-nowrap'
/** a table cell's look: its row's rule, its room, and its numbers */
const CELL = 'border-t border-line py-2 pr-4 align-top tabular-nums'
/** the columns a desktop sorts by */
type Sort = 'rank' | 'label' | 'score' | 'tasks' | 'merge' | 'review' | 'gate' | 'stability' | 'time' | 'usage' | 'rating' | 'signal'

/** a share in percent, rounded (a dash when nothing recorded it) */
const pct = (s: number | null) => (s === null ? '—' : `${Math.round(s * 100)}%`)
/** a score to one decimal */
const score = (n: number | null) => (n === null ? '—' : n.toFixed(1))
/** a stretch of time at work in words: 42m, 1h 20m */
const timeWords = (ms: number | null) =>
  ms === null ? '—' : ms < 3_600_000 ? `${Math.round(ms / 60_000)}m` : `${Math.floor(ms / 3_600_000)}h${Math.round((ms % 3_600_000) / 60_000) ? ` ${Math.round((ms % 3_600_000) / 60_000)}m` : ''}`
/** the rounds a task took, and the share a single one was enough for (a task's own role) */
const reviewWords = (row: RankingRow, role: RankingRole) => (row.avgRounds === null ? '—' : `${row.avgRounds.toFixed(1)}${role === 'task' ? ` · ${pct(row.firstPassRate)}` : ''}`)

/** what went wrong on a row's tasks, or that nothing did */
function stabilityWords(row: RankingRow) {
  const many = (n: number, one: string, words: string) => `${n} ${n === 1 ? one : words}`
  const parts = [row.stalls ? many(row.stalls, 'stall', 'stalls') : '', row.takeovers ? many(row.takeovers, 'takeover', 'takeovers') : '', row.runOuts ? many(row.runOuts, 'run-out', 'run-outs') : '']
  return parts.filter(Boolean).join(' · ') || 'Clean'
}

/** what a row used, a median: its tokens, then pi's own cost estimate where the model reported one (never a zero) */
const usageWords = (row: RankingRow) => (row.medianTokens === null ? '—' : `${tokens(row.medianTokens)}${row.medianCost ? ` · ≈ $${row.medianCost.toFixed(2)}` : ''}`)

/** the human's ratings of a row's tasks, up and down (a dash when it has none) */
const ratingWords = (row: RankingRow) => [row.ratingsUp ? `+${row.ratingsUp}` : '', row.ratingsDown ? `-${row.ratingsDown}` : ''].filter(Boolean).join(' / ') || '—'

/** a row's identity on the screen: with `byEffort` two rows of one model share its key and differ by effort, so both open alone */
const rowId = (row: RankingRow) => (row.effort ? `${row.key}|${row.effort}` : row.key)

/** an external benchmark's number for a row, when the human keeps one */
const benchWords = (row: RankingRow) => (row.externalScore === undefined ? '—' : `${row.externalScore}${row.externalVerdict ? ` · ${row.externalVerdict}` : ''}`)

/** the value a column sorts by (a dash, no number, goes last) */
function sortValue(row: RankingRow, k: Sort): string | number | null {
  switch (k) {
    case 'label':
      return row.label
    case 'score':
      return row.score
    case 'tasks':
      return row.tasks
    case 'merge':
      return row.mergeRate
    case 'review':
      return row.avgRounds
    case 'gate':
      return row.gatePassRate
    case 'stability':
      return row.stalls + row.takeovers + row.runOuts
    case 'time':
      return row.medianActiveMs
    case 'usage':
      return row.medianTokens
    case 'rating':
      return row.ratingsUp - row.ratingsDown
    case 'signal':
      return ORDER.indexOf(row.signal)
    default:
      return row.rank
  }
}

/** the rows in the picked column's order */
function sorted(rows: RankingRow[], k: Sort, desc: boolean) {
  return [...rows].sort((a, b) => {
    const x = sortValue(a, k)
    const y = sortValue(b, k)
    if (x === null) return 1
    if (y === null) return -1
    const d = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y) : Number(x) - Number(y)
    return desc ? -d : d
  })
}

export default function RankingPage({ phone }: { phone: boolean }) {
  const snap = useSnap()
  const [days, setDays] = useState<number | undefined>(30)
  const [space, setSpace] = useState('')
  const [role, setRole] = useState<RankingRole>('task')
  const [preset, setPreset] = useState<RankingPreset>('balanced')
  const [cleanOnly, setCleanOnly] = useState(true)
  const [byEffort, setByEffort] = useState(false)
  // a saved preset asks the ranking again, as a filter does
  const [again, setAgain] = useState(0)
  const [r, setR] = useState<ModelRanking | null>(null)
  const [sort, setSort] = useState<{ k: Sort; desc: boolean }>({ k: 'rank', desc: false })
  const [open, setOpen] = useState('')
  // every filter asks for the rows again, as does a save of the weights and every new snapshot (a rating just given, a
  // task that ended elsewhere); a read that lands after the page has moved on is dropped
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new snapshot and a saved preset ask for the rows again, though the read itself uses neither
  useEffect(() => {
    let live = true
    act({ type: 'model-ranking', days, space: space || undefined, role, preset, cleanOnly, byEffort })
      .then((x) => live && setR(x as ModelRanking))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [snap, days, space, role, preset, cleanOnly, byEffort, again])
  if (!r) return <Empty>Reading the ranking…</Empty>
  const rows = sorted(r.rows, sort.k, sort.desc)
  const by = (k: Sort) => setSort((s) => ({ k, desc: s.k === k ? !s.desc : k !== 'label' }))
  const bench = r.hasExternalBench
  const head: [Sort, string][] = [
    ['rank', '#'],
    ['label', 'Model'],
    ['score', 'Score'],
    ['tasks', 'N'],
    ['merge', role === 'reviewer' ? 'Valid %' : 'Merge'],
    ['review', 'Review'],
    ['gate', 'Gate'],
    ['stability', 'Stability'],
    ['time', 'Time'],
    ['usage', 'Usage'],
    ['rating', 'Rating'],
    ['signal', 'Signal'],
  ]
  const toggle = (key: string) => setOpen(open === key ? '' : key)
  return (
    <div data-ranking className={clsx('flex w-full flex-col gap-3 pt-5', phone ? 'px-4 pb-6' : 'px-6 pb-8')}>
      <p className={clsx('max-w-[720px] text-pretty text-fg2', phone ? 'text-[0.9375rem]' : 'text-[0.8125rem]')}>
        Model evaluation and ranking from finished tasks, reviews, merge gates, reliability and usage. Click a header to sort, or expand a row for details.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Tabs label="Period">
          {PERIODS.map(([words, d]) => (
            <Tab key={words} on={days === d} onClick={() => setDays(d)}>
              {words}
            </Tab>
          ))}
        </Tabs>
        <Pick label="Space" value={space} options={['', ...r.spaces.map((s) => s.key)]} show={(v) => (v ? (r.spaces.find((s) => s.key === v)?.name ?? v) : 'All spaces')} onPick={setSpace} />
        <Tabs label="Role">
          <Tab on={role === 'task'} onClick={() => setRole('task')}>
            Tasks
          </Tab>
          <Tab on={role === 'reviewer'} onClick={() => setRole('reviewer')}>
            Reviewers
          </Tab>
        </Tabs>
        <Pick label="Preset" value={preset} options={PRESETS.map(([k]) => k)} show={(k) => PRESETS.find(([x]) => x === k)?.[1] ?? k} onPick={(k) => setPreset(k as RankingPreset)} />
        <Tab on={cleanOnly} onClick={() => setCleanOnly((v) => !v)}>
          Clean runs only
        </Tab>
        <Tab on={byEffort} onClick={() => setByEffort((v) => !v)}>
          By effort
        </Tab>
      </div>
      {preset === 'custom' ? <Weights base={r.customWeights} onSaved={() => setAgain((n) => n + 1)} /> : null}
      {rows.length ? (
        phone ? (
          <Cards rows={rows} role={role} bench={bench} open={open} toggle={toggle} />
        ) : (
          <Table rows={rows} head={head} sort={sort} by={by} role={role} bench={bench} open={open} toggle={toggle} />
        )
      ) : (
        <Empty>No finished tasks in this window.</Empty>
      )}
    </div>
  )
}

/** the human's own preset: a number per part, and the save that keeps it (model-eval.json) */
function Weights({ base, onSaved }: { base: RankingWeights; onSaved: () => void }) {
  const [w, setW] = useState(base)
  const save = () => {
    void act({ type: 'ranking-weights', weights: w })
      .then((res) => (res as { ok?: boolean })?.ok && onSaved())
      .catch(() => undefined)
  }
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-box bg-bg px-3 py-2 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
      {PARTS.map(([k, name]) => (
        <label key={k} className="flex flex-col gap-0.5 text-[0.75rem] text-fg3">
          {name}
          <input
            type="number"
            min={0}
            max={100}
            step={5}
            value={w[k]}
            onChange={(e) => setW({ ...w, [k]: Number(e.target.value) })}
            className="w-16 rounded-row bg-transparent px-1.5 py-1 text-[0.8125rem] tabular-nums text-fg shadow-[inset_0_0_0_1px_var(--line2)]"
          />
        </label>
      ))}
      <Primary soft onClick={save}>
        Save weights
      </Primary>
    </div>
  )
}

/** a desktop's table: a row per model, its details under it when expanded; a header sorts */
function Table({
  rows,
  head,
  sort,
  by,
  role,
  bench,
  open,
  toggle,
}: {
  rows: RankingRow[]
  head: [Sort, string][]
  sort: { k: Sort; desc: boolean }
  by: (k: Sort) => void
  role: RankingRole
  bench: boolean
  open: string
  toggle: (key: string) => void
}) {
  return (
    <div className="max-w-full overflow-x-auto overscroll-contain">
      <table aria-label="Model ranking" className="w-full border-separate border-spacing-0 text-[0.8125rem]">
        <thead>
          <tr>
            {head.map(([k, words]) => (
              <th
                key={k}
                scope="col"
                aria-sort={sort.k === k ? (sort.desc ? 'descending' : 'ascending') : undefined}
                className="pr-4 pb-2 text-left align-bottom font-medium whitespace-nowrap text-fg3"
              >
                <button type="button" onClick={() => by(k)} className="press-dim rounded-row hover:text-fg">
                  {words}
                </button>
              </th>
            ))}
            {bench ? (
              <th scope="col" className="pr-4 pb-2 text-left align-bottom font-medium text-fg3">
                Bench
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Fragment key={rowId(row)}>
              <tr>
                <td className={CELL}>
                  <button
                    type="button"
                    aria-expanded={open === rowId(row)}
                    aria-label={`Details for ${row.label}`}
                    onClick={() => toggle(rowId(row))}
                    className="press-dim inline-flex items-center gap-1 rounded-row tabular-nums text-fg3 hover:text-fg"
                  >
                    <DownIcon className={clsx(ic, 'transition-transform', open === rowId(row) && 'rotate-180')} />
                    {row.rank ?? '—'}
                  </button>
                </td>
                <th scope="row" className="border-t border-line py-2 pr-4 text-left align-top font-normal">
                  <span className="block font-medium">{row.label}</span>
                  <span className="block text-[0.75rem] text-fg3">
                    {row.providerName} · {row.harnessName}
                  </span>
                  <span className={clsx(CHIP, row.configured === 'primary' ? 'bg-sel text-fg' : 'text-fg3')}>{shown(row.configured)}</span>
                </th>
                <td className={clsx(CELL, 'font-medium')}>{score(row.score)}</td>
                <td className={CELL}>
                  {row.tasks}
                  {row.lowSample ? <span className={clsx(CHIP, 'ml-1 text-fg3')}>low</span> : null}
                </td>
                <td className={CELL}>{pct(row.mergeRate)}</td>
                <td className={CELL}>{reviewWords(row, role)}</td>
                <td className={CELL}>{pct(row.gatePassRate)}</td>
                <td className={clsx(CELL, 'whitespace-nowrap font-normal text-fg2')}>{stabilityWords(row)}</td>
                <td className={clsx(CELL, 'whitespace-nowrap')}>
                  {timeWords(row.medianActiveMs)}
                  {row.timeSource === 'wall' ? ' wall' : ''}
                </td>
                <td className={clsx(CELL, 'whitespace-nowrap')}>{usageWords(row)}</td>
                <td className={clsx(CELL, 'whitespace-nowrap')}>{ratingWords(row)}</td>
                <td className="border-t border-line py-2 align-top">
                  <Signal signal={row.signal} />
                </td>
                {bench ? <td className={CELL}>{benchWords(row)}</td> : null}
              </tr>
              {open === rowId(row) ? (
                <tr>
                  <td colSpan={head.length + (bench ? 1 : 0)} className="pb-3">
                    <RowDetail row={row} />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** a phone's cards: the same numbers, one card per model, its details under it when expanded */
function Cards({ rows, role, bench, open, toggle }: { rows: RankingRow[]; role: RankingRole; bench: boolean; open: string; toggle: (key: string) => void }) {
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => (
        <li key={rowId(row)} className="flex flex-col gap-1.5 rounded-box bg-bg px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
          <div className="flex items-start gap-2">
            <span className="text-[0.8125rem] tabular-nums text-fg3">{row.rank ?? '—'}</span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{row.label}</span>
              <span className="block truncate text-[0.75rem] text-fg3">
                {row.providerName} · {row.harnessName} · {shown(row.configured)}
              </span>
            </span>
            <span className="shrink-0 font-medium tabular-nums">{score(row.score)}</span>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[0.75rem]">
            {facts(row, role, bench).map(([k, v]) => (
              <Fact key={k} k={k} v={v} />
            ))}
          </dl>
          <div className="flex items-center justify-between gap-2">
            <Signal signal={row.signal} />
            <Ghost aria-expanded={open === rowId(row)} aria-label={`Details for ${row.label}`} onClick={() => toggle(rowId(row))}>
              {open === rowId(row) ? 'Hide details' : 'Details'}
            </Ghost>
          </div>
          {open === rowId(row) ? <RowDetail row={row} /> : null}
        </li>
      ))}
    </ul>
  )
}

/** a card's numbers, named: what the table's columns hold */
const facts = (row: RankingRow, role: RankingRole, bench: boolean): [string, string][] => [
  ['N', row.lowSample ? `${row.tasks} low` : `${row.tasks}`],
  [role === 'reviewer' ? 'Valid' : 'Merge', pct(row.mergeRate)],
  ['Review', reviewWords(row, role)],
  ['Gate', pct(row.gatePassRate)],
  ['Stability', stabilityWords(row)],
  ['Time', `${timeWords(row.medianActiveMs)}${row.timeSource === 'wall' ? ' wall' : ''}`],
  ['Usage', usageWords(row)],
  ['Rating', ratingWords(row)],
  ...(bench ? ([['Bench', benchWords(row)]] as [string, string][]) : []),
]

function Fact({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-fg3">{k}</dt>
      <dd className="min-w-0 truncate tabular-nums">{v}</dd>
    </div>
  )
}

/** a part of a score as a row's details show it: a whole number, or a dash when nothing measured it */
const part = (n: number | null) => (n === null ? '—' : `${Math.round(n)}`)

/** what a row suggests, as a chip */
function Signal({ signal }: { signal: RankingSignal }) {
  const [words, look] = SIGNALS[signal]
  return <span className={clsx(CHIP, look)}>{words}</span>
}

/** a row expanded: its five parts, why it is flagged, its rounds, its spaces, its newest tasks, and the way to its cell */
function RowDetail({ row }: { row: RankingRow }) {
  return (
    <div className="flex flex-col gap-2 rounded-box bg-bg px-3 py-2.5 text-[0.8125rem] shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
      <Small aria-label="Sub-scores">{PARTS.map(([k, name]) => `${name} ${part(row.subScores[k])}`).join(' · ')}</Small>
      {row.reasons.length ? (
        <ul aria-label="Reasons" className="flex flex-col gap-0.5 text-fg2">
          {row.reasons.map((x) => (
            <li key={x}>{x}</li>
          ))}
        </ul>
      ) : null}
      {row.reviewedTasks ? (
        <Small aria-label="Rounds">
          Rounds: 1 {row.roundDist[0]} · 2 {row.roundDist[1]} · 3 {row.roundDist[2]} · 4+ {row.roundDist[3]} of {row.reviewedTasks} reviewed
        </Small>
      ) : null}
      {row.spaces.length ? (
        <ul aria-label="By space" className="flex flex-col gap-0.5 text-fg2">
          {row.spaces.map((s) => (
            <li key={s.space} className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{s.spaceName}</span>
              <span className="tabular-nums text-fg3">
                {s.tasks} tasks · {s.merged} merged · {s.avgRounds === null ? '—' : `${s.avgRounds.toFixed(1)} rounds`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {row.recent.length ? (
        <ul aria-label="Recent tasks" className="flex flex-col gap-0.5 text-fg2">
          {row.recent.map((t) => (
            <li key={t.id} className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium tabular-nums">{t.id}</span>
              <span className="min-w-0 flex-1 truncate">{t.title}</span>
              <span className="tabular-nums text-fg3">
                {t.outcome} · {t.rounds} {t.rounds === 1 ? 'round' : 'rounds'}
                {t.rating ? ` · rated ${t.rating.vote}` : ''}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div>
        <Ghost onClick={() => setModelsTab('routing')}>Edit in Routing</Ghost>
      </div>
    </div>
  )
}
