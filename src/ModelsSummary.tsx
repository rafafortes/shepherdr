// Settings → Models → Summary (models-summary.ts): the warnings first (each with its fix in words, and
// a button into the cell that changes it where a setting does; Hide keeps it away for this browser session), then where
// the work runs per provider and per model: what is configured and what runs and waits now, the tokens and calls of the
// last 5 h, 24 h and 7 d (pi's cost is an estimate), the run-outs and whether it is out now, the share of the tokens of
// a day and of a week, and the quota: each window with its bar, when it refills, where its figure came from and how old it
// is, a failed read's reason, and the hint that asks for a key (QuotaView). A phone shows one card per provider. What a CLI's list of
// available models leaves out is not listed among them: it is behind that CLI's closed line, unless something runs on it (then it
// is listed, marked), and a provider none of whose models is available is not listed (shared/off-list.ts).
import clsx from 'clsx'
import { Fragment, useState, type ReactNode } from 'react'
import type {
  LimitSwitch,
  ModelsSummary as Summary,
  QuotaFigure,
  QuotaRead,
  QuotaWindow,
  SummaryConfigured,
  SummaryNow,
  SummaryProvider,
  SummaryRow,
  SummaryRunOuts,
  SummarySpaceUsage,
  SummaryUsage,
  SummaryWarning,
} from '@shared/types.ts'
import { useClock } from './clock.ts'
import { openPage, setModelsTab } from './settings-parts.tsx'
import { hideWarning, shownWarnings, useHidden } from './summary-warnings.ts'
import { ageWords, refillMoment, shareOf, tokens, windowLive, windowWords } from '../shared/quota-words.ts'
import { harnessGroups, inHarness } from '../shared/harness.ts'
import { fullyOff, leftOut, shownModels } from '../shared/off-list.ts'
import { CapCell, type CapsText } from './CapCell.tsx'
import { UnblockMark } from './Unblock.tsx'
import LeftOut from './LeftOut.tsx'
import { Ghost, Small } from './ui.tsx'

const percent = (x: number) => `${Math.round(x * 100)}%`
const when = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** what a row is configured as, in words, with the roles and the spaces it counts in as a tooltip */
export function configuredWords(c: SummaryConfigured) {
  const slots = c.primary + c.backup
  if (!slots) return { words: '—', title: 'Not configured in any space' }
  const roles = Object.entries(c.roles)
    .map(([r, n]) => `${r} ${n}`)
    .join(' · ')
  const spaces = Object.entries(c.spaces)
    .map(([s, n]) => `${s} ${n}`)
    .join(' · ')
  return {
    words: `${plural(c.primary, 'primary', 'primary')}${c.backup ? `, ${c.backup} ${c.backup === 1 ? 'backup' : 'backups'}` : ''}`,
    title: `Roles: ${roles}. Spaces: ${spaces}.`,
  }
}

/** what runs and waits on a row now, in words */
export function nowWords(n: SummaryNow): string {
  const parts = [n.agents ? `${n.agents} live${n.working ? `, ${n.working} working` : ''}` : '', n.starts ? `${n.starts} to start` : '', n.reviews ? `${n.reviews} to review` : ''].filter(Boolean)
  return parts.join(' · ') || '—'
}

/** the run-outs of a row, in words: how many in the week, the last one, and whether it is out now (an idle row, with
 *  nothing in use, says a dash for the count) */
export function runWords(r: SummaryRunOuts, idle = false) {
  const count = r.count7d ? plural(r.count7d, 'run-out in 7 d', 'run-outs in 7 d') : idle ? '—' : 'none in 7 d'
  const last = r.last ? `last ${when(r.last.at)}${r.last.reset ? `, ${r.last.reset}` : ''}` : ''
  const out = r.out ? (r.until !== undefined ? `Out until ${when(r.until)}` : 'Out now') : ''
  return { count, last, out }
}

/** the provider's name in the Settings section that reads its quota (Refresh quotas says what it reads) */
const READING: Record<string, string> = { claude: 'Claude Code', 'pi.commandcode': inHarness('pi', 'Command Code') }
export const readingWords = (started: string[]) => `Reading ${started.map((p) => READING[p] ?? p).join(' and ')}…`

/** Settings → Secrets (Everywhere's page): where a quota's key is added, opened from the hint that asks for it */
const openSecrets = () => openPage('Secrets', 'all')

/** a window's usage in words: its tokens, then its calls and pi's cost as an estimate (sub) */
function usageWords(u: SummaryUsage) {
  if (!u.calls) return { main: '—', sub: '' }
  return {
    main: tokens(u.tokens),
    sub: [plural(u.calls, 'call', 'calls'), u.cost !== undefined ? `≈ $${u.cost.toFixed(2)} estimate` : ''].filter(Boolean).join(' · '),
  }
}

/** a provider's share of the tokens in a day and in a week: a thin bar each, and the share in words */
function Shares({ row }: { row: SummaryProvider }) {
  const lines = [
    { k: '24 h', v: row.share.h24 },
    { k: '7 d', v: row.share.d7 },
  ].filter((x): x is { k: string; v: number } => x.v !== undefined)
  if (!lines.length) return null // no tokens in the week: no bar
  return (
    <span className="mt-1 flex flex-col gap-1">
      {lines.map((x) => (
        <span key={x.k} className="flex items-center gap-2 text-[0.75rem] text-fg3 tabular-nums">
          <span className="w-8 shrink-0">{x.k}</span>
          <span role="img" aria-label={`${x.k}: ${percent(x.v)} of the tokens`} className="relative h-1.5 w-20 shrink overflow-hidden rounded-full bg-line2">
            <span className="absolute inset-y-0 left-0 rounded-full bg-accent" style={{ width: `${Math.max(1, Math.round(x.v * 100))}%` }} />
          </span>
          <span>{percent(x.v)}</span>
        </span>
      ))}
    </span>
  )
}

/** the warnings still shown, each with its fix and its button (a Change into the cell, or a Hide for this session) */
function Warnings({ list, go, onSaved }: { list: SummaryWarning[]; go: (row: string, slot: string) => void; onSaved?: () => void }) {
  const shown = shownWarnings(list, useHidden())
  if (!shown.length) return null
  return (
    <section aria-label="Warnings" className="flex flex-col gap-2">
      <h3 className="font-medium">Warnings</h3>
      <ul className="flex flex-col gap-2">
        {shown.map((w) => (
          <li key={w.id} className="flex flex-wrap items-start gap-x-3 gap-y-2 rounded-box bg-bg px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
            <span aria-hidden="true" className={clsx('mt-1.5 size-2 shrink-0 rounded-full', w.level === 'risk' ? 'bg-need' : 'bg-fg3')} />
            <div className="flex min-w-56 flex-1 flex-col gap-0.5">
              <p className={clsx('text-pretty', w.level === 'risk' && 'text-need-fg')}>{w.words}</p>
              {w.fix ? <Small className="text-pretty">{w.fix}</Small> : null}
            </div>
            <div className="flex items-center gap-1.5">
              {w.unblock ? <UnblockMark info={w.unblock} caps={w.unblock.caps} phone={false} words="Unblock" onSaved={onSaved} /> : null}
              {w.go ? (
                <Ghost onClick={() => go(w.go!.row, w.go!.slot)} className="text-accent">
                  Change…
                </Ghost>
              ) : null}
              <Ghost onClick={() => hideWarning(w.id)} aria-label={`Hide for this session: ${w.words}`}>
                Hide
              </Ghost>
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** the summary: the warnings, then the providers and their models. `capOpen`: the cap cell open (its id, cap|<pattern>), which a
 *  warning's Change… opens too */
export default function ModelsSummary({
  s,
  phone,
  go,
  capOpen,
  onCapOpen,
  onSaved,
}: {
  s: Summary
  phone: boolean
  go: (row: string, slot: string) => void
  capOpen: string | null
  onCapOpen: (id: string | null) => void
  /** a warning's Unblock wrote a cap: the summary is read again, not only at the next snapshot */
  onSaved?: () => void
}) {
  const caps: CapsText = s.caps
  const cap = { caps, open: capOpen, onOpen: onCapOpen }
  // the CLIs whose line of models left out of their list is open
  const [leftOpen, setLeftOpen] = useState<string[]>([])
  const left: LeftState = { all: s.providers, open: leftOpen, toggle: (h) => setLeftOpen((o) => (o.includes(h) ? o.filter((x) => x !== h) : [...o, h])), cap }
  // quota ages and refill times tick on the screen's clock, not on a snapshot the heartbeat keeps unchanged
  const now = useClock()
  return (
    <section aria-label="Summary" className="flex w-full flex-col gap-4 pt-2">
      <div className="flex items-center gap-2">
        <h2 className="font-medium">Summary</h2>
        <Ghost onClick={() => setModelsTab('ranking')} className="text-accent">
          View ranking
        </Ghost>
      </div>
      <Warnings list={s.warnings} go={go} onSaved={onSaved} />
      {s.spaces?.length ? <SpaceUsage spaces={s.spaces} /> : null}
      {s.backfilled === undefined ? <Small className="text-pretty">Reading the logs once from their start: the numbers grow until it is done.</Small> : null}
      {s.providers.length ? (
        phone ? (
          <Cards providers={s.providers} now={now} cap={cap} left={left} />
        ) : (
          <Table providers={s.providers} now={now} cap={cap} left={left} />
        )
      ) : (
        <Small className="text-pretty">Nothing configured, run or used yet.</Small>
      )}
      <Small className="text-pretty">
        Usage is read from the logs of this machine's agents, and kept 35 days. Cost is pi's own estimate, not a bill. Quota is each provider's last read, or an estimate, as Quotas says.
      </Small>
    </section>
  )
}

/** what the cap cells share: this machine's and Everywhere's texts, and the one open cell */
interface CapState {
  caps: CapsText
  open: string | null
  onOpen: (id: string | null) => void
}

/** the closed lines of what the lists leave out: every provider, which lines are open, and the cap cells' state */
interface LeftState {
  all: SummaryProvider[]
  open: string[]
  toggle: (harness: string) => void
  cap: CapState
}

/** the harnesses with a provider in use draw their line with it; one whose providers are all under Other providers draws it there */
const leftHere = (left: LeftState, harness: string, idle: boolean) => !idle || !left.all.some((p) => !p.idle && p.harness === harness)

/** a CLI's group is drawn when one of its providers is, or when its line of what the lists leave out is (drawn in this group) */
const groupShown = (left: LeftState, g: { harness: string; list: SummaryProvider[] }, idle: boolean) =>
  g.list.some((p) => !fullyOff(p)) || (leftHere(left, g.harness, idle) && leftOut(left.all, g.harness).length > 0)

/** a CLI's line for what its list leaves out, in its group */
function LeftLine({ left, harness, name, idle, phone, className }: { left: LeftState; harness: string; name: string; idle: boolean; phone: boolean; className?: string }) {
  if (!leftHere(left, harness, idle)) return null
  return (
    <LeftOut
      name={name}
      entries={leftOut(left.all, harness)}
      open={left.open.includes(harness)}
      searching={false}
      onToggle={() => left.toggle(harness)}
      cap={left.cap}
      phone={phone}
      className={className}
    />
  )
}

/** one line per space: what the chats of its tasks, reviewers and coordinator used since they were counted */
function SpaceUsage({ spaces }: { spaces: SummarySpaceUsage[] }) {
  return (
    <section aria-label="Usage by space" className="flex flex-col gap-1">
      <h3 className="font-medium">By space</h3>
      <ul className="flex flex-col gap-1 text-[0.8125rem]">
        {spaces.map((sp) => {
          const words = usageWords(sp)
          return (
            <li key={sp.key} className="flex items-baseline gap-2 text-fg2">
              <span className="min-w-0 truncate">{sp.name}</span>
              <span className="ml-auto shrink-0 tabular-nums">
                {words.main}
                {words.sub ? ` · ${words.sub}` : ''}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** the providers nothing uses yet (no slot, agent, run, run-out in the week, or cap): a group under the table, its models
 *  and their cap cells in it, with no numbers. Closed on the summary; open where the caps are set (Limits) */
export function OtherProviders({ count, open, children }: { count: number; open: boolean; children: ReactNode }) {
  return (
    <details open={open} className="flex flex-col gap-2 pt-3">
      <summary className="cursor-pointer text-fg2 select-none">Other providers ({count})</summary>
      {children}
    </details>
  )
}

/** the table on a desktop: a provider's row, then its models under it; the providers nothing uses yet under Other providers */
function Table({ providers, now, cap, left }: { providers: SummaryProvider[]; now: number; cap: CapState; left: LeftState }) {
  const used = providers.filter((p) => !p.idle)
  const idle = providers.filter((p) => p.idle)
  const idleShown = idle.some((p) => !fullyOff(p)) || harnessGroups(idle).some((g) => groupShown(left, g, true))
  return (
    <div className="max-w-full overflow-x-auto overscroll-contain">
      <Grid label="Providers and models" providers={used} now={now} cap={cap} left={left} />
      {idleShown ? (
        <OtherProviders count={idle.filter((p) => !fullyOff(p)).length} open={false}>
          <Grid label="Other providers" providers={idle} now={now} cap={cap} left={left} idle />
        </OtherProviders>
      ) : null}
    </div>
  )
}

/** one table of providers and their models: the Provider column stays in view when the table is narrower than its content
 *  (a phone-sized window): sticky, opaque */
function Grid({ label, providers, now, cap, left, idle }: { label: string; providers: SummaryProvider[]; now: number; cap: CapState; left: LeftState; idle?: boolean }) {
  const head = ['Provider', 'Quota', 'Run-outs', 'Used', 'Configured, and now']
  return (
    <table aria-label={label} className="w-full table-fixed border-separate border-spacing-0 text-[0.8125rem]">
      <colgroup>
        <col className="w-[22%]" />
        <col className="w-[30%]" />
        <col className="w-[13%]" />
        <col className="w-[16%]" />
        <col className="w-[19%]" />
      </colgroup>
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col" className={clsx('pr-4 pb-2 text-left font-medium text-fg3', h === 'Provider' && 'sticky left-0 z-[1] bg-bg dark:bg-bubble')}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {harnessGroups(providers)
          .filter((g) => groupShown(left, g, !!idle))
          .map((g) => (
            <Fragment key={g.harness}>
              {g.single ? null : <HarnessRow name={g.name} cols={5} />}
              {g.list
                .filter((p) => !fullyOff(p))
                .map((p) => (
                  <Fragment key={p.provider}>
                    <Line
                      name={p.name}
                      harness={p.harnessName}
                      local={p.local}
                      row={p}
                      quota={p.quota}
                      read={p.quotaRead}
                      now={now}
                      shares={<Shares row={p} />}
                      bold
                      depth={g.single ? 0 : 1}
                      cap={{ ...cap, pattern: p.provider }}
                      idle={idle}
                    />
                    {shownModels(p.models).map((m) => (
                      <Line key={m.key} name={m.label} title={m.key} row={m} now={now} depth={g.single ? 1 : 2} cap={{ ...cap, pattern: m.key }} idle={idle} off={!!m.unavailable} />
                    ))}
                  </Fragment>
                ))}
              {leftHere(left, g.harness, !!idle) && leftOut(left.all, g.harness).length ? (
                <tr>
                  <td colSpan={5} className={clsx('pb-1', !g.single && 'pl-5')}>
                    <LeftLine left={left} harness={g.harness} name={g.name} idle={!!idle} phone={false} />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
      </tbody>
    </table>
  )
}

/** the three windows of a row's usage, one compact line each ("5 h 237k · 12": tokens, then calls); the words in full,
 *  with pi's cost as an estimate, are the line's tooltip */
function UsedLines({ row }: { row: SummaryRow }) {
  const lines: [string, SummaryUsage][] = [
    ['5 h', row.usage.h5],
    ['24 h', row.usage.h24],
    ['7 d', row.usage.d7],
  ]
  return (
    <ul className="flex flex-col whitespace-nowrap tabular-nums">
      {lines.map(([k, u]) => (
        <li
          key={k}
          className={u.calls ? 'text-fg' : 'text-fg3'}
          title={
            u.calls ? [`${k}: ${tokens(u.tokens)} tokens`, plural(u.calls, 'call', 'calls'), u.cost !== undefined ? `≈ $${u.cost.toFixed(2)} est.` : ''].filter(Boolean).join(' · ') : `${k}: no calls`
          }
        >
          <span className="text-fg3">{k}</span> {u.calls ? `${tokens(u.tokens)} · ${u.calls}` : '—'}
        </li>
      ))}
    </ul>
  )
}

/** the left indent of a row's name by its depth under the harness headings: 0 (a single-account CLI's provider, its own row), 1 (a
 *  provider under a heading, or a model of a single-account CLI), 2 (a model under a heading) */
const INDENT = ['', 'pl-5', 'pl-10']

/** a harness's heading row in a table: its name, across the table's columns */
export function HarnessRow({ name, cols }: { name: string; cols: number }) {
  return (
    <tr>
      <th scope="row" colSpan={cols} className="sticky left-0 z-[1] bg-bg pt-3 pb-1 text-left font-medium text-fg2 dark:bg-bubble">
        {name}
      </th>
    </tr>
  )
}

/** one table row: a provider or a model, its numbers in the columns (`harness`: the provider's harness, for its cap's editor) */
function Line({
  name,
  harness,
  title,
  local,
  row,
  quota,
  read,
  now,
  shares,
  bold,
  depth = 0,
  cap,
  idle,
  off,
}: {
  name: string
  harness?: string
  title?: string
  local?: boolean
  row: SummaryRow
  quota?: QuotaFigure
  read?: QuotaRead
  now: number
  shares?: ReactNode
  bold?: boolean
  depth?: number
  cap: CapState & { pattern: string }
  idle?: boolean
  /** the model's CLI's list of available models leaves it out, and something runs or waits on it */
  off?: boolean
}) {
  const conf = configuredWords(row.configured)
  const runs = runWords(row.runOuts, idle)
  return (
    <tr className={clsx(bold && 'border-t border-line')}>
      <th scope="row" className={clsx('sticky left-0 z-[1] bg-bg py-2 pr-4 text-left align-top font-normal dark:bg-bubble', INDENT[depth])}>
        <span className={clsx('block truncate', bold ? 'font-medium' : 'text-fg2')} title={title ?? name}>
          {name}
          {local ? <span className="ml-1.5 text-fg3">local</span> : null}
          {off ? <span className="text-[0.75rem] text-need-fg"> · not on the available list</span> : null}
        </span>
        {shares}
      </th>
      <td className="py-2 pr-4 align-top text-fg2">
        <QuotaView quota={quota} read={read} now={now} />
      </td>
      <td className="py-2 pr-4 align-top">
        <RunOutWords runs={runs} />
      </td>
      <td className="py-2 pr-4 align-top">
        <UsedLines row={row} />
      </td>
      <td className="py-2 align-top" title={conf.title}>
        <span className="block whitespace-nowrap text-fg2">{conf.words}</span>
        <span className="block truncate text-[0.75rem] text-fg3">{nowWords(row.now)}</span>
        <span className="mt-0.5 block text-[0.75rem]">
          <CapCell name={name} harness={harness} pattern={cap.pattern} atOnce={row.atOnce} caps={cap.caps} phone={false} openId={cap.open} onOpen={cap.onOpen} />
        </span>
      </td>
    </tr>
  )
}

function RunOutWords({ runs }: { runs: ReturnType<typeof runWords> }) {
  return (
    <span className="flex flex-col whitespace-nowrap">
      <span className="text-fg2">{runs.count}</span>
      {runs.last ? <span className="text-[0.75rem] text-fg3">{runs.last}</span> : null}
      {runs.out ? <span className="font-medium text-need-fg">{runs.out}</span> : null}
    </span>
  )
}

/** one window: its name and its share used (or its count against its cap, or what is left), a thin bar, when it refills
 *  (an estimate's window rolls), and an estimate's learned limits: what the window held when the provider ran out */
function WindowLine({ w, estimate, marks }: { w: QuotaWindow; estimate: boolean; marks?: LimitSwitch['marks'] }) {
  const share = shareOf(w)
  const main = windowWords(w)
  // a real refill moment: a placeholder one (0, a window that has not started) is no moment, so no refill is said
  const refillAt = refillMoment(w.resetAt)
  // the quota switch points to mark on the bar: this machine's and each space's own, said where they are read
  const points = (marks ?? []).filter((m) => m.at <= 100)
  const pointWords = points.map((m) => `switch point ${m.at}% (${m.where})`).join(', ')
  return (
    <div className="flex min-w-44 flex-col gap-0.5">
      <span className="flex items-baseline justify-between gap-2 whitespace-nowrap">
        <span className="flex items-center gap-1.5 text-fg">
          {w.name}
          {estimate ? <span className="rounded-full bg-line2 px-1.5 text-[0.6875rem] leading-4 text-fg2">estimate</span> : null}
        </span>
        <span className="tabular-nums text-fg">{main}</span>
      </span>
      {share !== undefined ? (
        <span role="img" aria-label={`${w.name}: ${Math.round(share)}% used${pointWords ? `, ${pointWords}` : ''}`} className="relative block h-1.5 w-full overflow-hidden rounded-full bg-line2">
          <span className={clsx('absolute inset-y-0 left-0 rounded-full', share >= 100 ? 'bg-need' : 'bg-accent')} style={{ width: `${Math.min(100, Math.max(1, Math.round(share)))}%` }} />
          {points.map((m, i) => (
            <span
              key={`${m.at}:${m.where}`}
              data-switch-point={m.at}
              title={`Switch point ${m.at}% · ${m.where}`}
              className={clsx('absolute inset-y-0 w-0.5 -translate-x-1/2 bg-fg', i > 0 && 'opacity-50')}
              style={{ left: `${m.at}%` }}
            />
          ))}
        </span>
      ) : null}
      {refillAt !== undefined ? (
        <span className="text-[0.75rem] text-fg3">refills {when(refillAt)}</span>
      ) : estimate ? (
        <span className="text-[0.75rem] text-fg3">rolling: drains as calls leave the window</span>
      ) : null}
      {w.learned?.slice(0, 3).map((l) => (
        <span key={l.at} className="text-[0.75rem] text-fg3 tabular-nums">
          ran out at ~{tokens(l.tokens)} tokens{l.cost !== undefined ? ` · ≈ $${l.cost.toFixed(2)} est.` : ''} in {w.name} on {when(l.at)}
        </span>
      ))}
    </div>
  )
}

/** a provider's quota: each window that has not refilled, where the figure came from and how old it is, a failed read's
 *  reason (the figure stays the last good one), and a hint with a way to Secrets where the key is what it asks for. A
 *  switch that is off says so; a provider with no read and no figure shows a dash */
export function QuotaView({ quota, read, now, sw }: { quota?: QuotaFigure; read?: QuotaRead; now: number; sw?: LimitSwitch }) {
  const off = read !== undefined && !read.on
  if (!quota && !read?.failed && !read?.hint) return <span className="text-fg3">{off ? 'Off' : '—'}</span>
  // a window that refilled since its figure was read says nothing of now; one that has not started (no refill moment) does
  const windows = (quota?.windows ?? []).filter((w) => windowLive(w, now))
  const source = quota ? (quota.estimate ? quota.source : `${quota.source}, read ${ageWords(quota.at, now)}`) : ''
  return (
    <div className="flex min-w-44 flex-col gap-2">
      {windows.map((w) => (
        <WindowLine key={w.name} w={w} estimate={!!quota?.estimate} marks={sw?.marks} />
      ))}
      {/* where a window is at a switch point, what that level does now: new starts go to backups until it refills */}
      {sw?.words.map((words) => (
        <span key={words} data-switch-state className="text-[0.75rem] text-pretty font-medium text-need-fg">
          {words}
        </span>
      ))}
      {source ? <span className="text-[0.75rem] text-fg3">{source}</span> : null}
      {read?.failed ? (
        <span className="text-[0.75rem] text-pretty text-need-fg">
          Last read failed {ageWords(read.tried ?? now, now)}: {read.failed}
          {quota ? ` The figure is from ${ageWords(quota.at, now)}.` : ''}
        </span>
      ) : null}
      {read?.hint ? (
        <span className="text-[0.75rem] text-pretty text-fg2">
          {read.hint}
          {/Secrets/.test(read.hint) ? (
            <Ghost onClick={openSecrets} className="ml-1.5 text-accent">
              Open Secrets
            </Ghost>
          ) : null}
        </span>
      ) : null}
      {off ? <span className="text-[0.75rem] text-fg3">Read is off: its switch is under Quotas.</span> : null}
    </div>
  )
}

/** the phone: one card per provider, its models under it; the providers nothing uses yet under Other providers */
function Cards({ providers, now, cap, left }: { providers: SummaryProvider[]; now: number; cap: CapState; left: LeftState }) {
  const used = providers.filter((p) => !p.idle)
  const idle = providers.filter((p) => p.idle)
  const idleShown = idle.some((p) => !fullyOff(p)) || harnessGroups(idle).some((g) => groupShown(left, g, true))
  return (
    <>
      <CardList providers={used} now={now} cap={cap} left={left} />
      {idleShown ? (
        <OtherProviders count={idle.filter((p) => !fullyOff(p)).length} open={false}>
          <CardList providers={idle} now={now} cap={cap} left={left} idle />
        </OtherProviders>
      ) : null}
    </>
  )
}

/** the phone's cards, under a heading for each harness that runs several providers (a single-account CLI's card is its own) */
function CardList({ providers, now, cap, left, idle }: { providers: SummaryProvider[]; now: number; cap: CapState; left: LeftState; idle?: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {harnessGroups(providers)
        .filter((g) => groupShown(left, g, !!idle))
        .map((g) => (
          <Fragment key={g.harness}>
            {g.single ? null : <h3 className="px-1 font-medium text-fg2">{g.name}</h3>}
            <ul className="flex flex-col gap-3">
              {g.list
                .filter((p) => !fullyOff(p))
                .map((p) => (
                  <Card key={p.provider} p={p} now={now} cap={cap} idle={idle} />
                ))}
            </ul>
            <LeftLine left={left} harness={g.harness} name={g.name} idle={!!idle} phone />
          </Fragment>
        ))}
    </div>
  )
}

/** one provider's card on the phone: its numbers, its cap, and its models under it */
function Card({ p, now, cap, idle }: { p: SummaryProvider; now: number; cap: CapState; idle?: boolean }) {
  const conf = configuredWords(p.configured)
  const runs = runWords(p.runOuts, idle)
  return (
    <li className="flex flex-col gap-2 rounded-box bg-bg px-4 py-3 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="min-w-0 truncate font-medium">
          {p.name}
          {p.local ? <span className="ml-1.5 font-normal text-fg3">local</span> : null}
        </h4>
        {p.share.h24 !== undefined ? <Small>{percent(p.share.h24)} of today's tokens</Small> : null}
      </div>
      <Shares row={p} />
      <dl className="flex flex-col gap-1.5 text-[0.8125rem] phone:text-[0.9375rem]">
        <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3">
          <dt className="text-fg3">Quota</dt>
          <dd className="min-w-0">
            <QuotaView quota={p.quota} read={p.quotaRead} now={now} />
          </dd>
        </div>
        <Pair k="Run-outs" v={runs.count} sub={[runs.last, runs.out].filter(Boolean).join(' · ')} need={!!runs.out} />
        <Pair k="Last 5 h" v={usageWords(p.usage.h5).main} sub={usageWords(p.usage.h5).sub} />
        <Pair k="Last 24 h" v={usageWords(p.usage.h24).main} sub={usageWords(p.usage.h24).sub} />
        <Pair k="Last 7 d" v={usageWords(p.usage.d7).main} sub={usageWords(p.usage.d7).sub} />
        <Pair k="Configured" v={conf.words} title={conf.title} />
        <Pair k="Now" v={nowWords(p.now)} />
        <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3">
          <dt className="text-fg3">At once</dt>
          <dd className="min-w-0">
            <CapCell name={p.name} harness={p.harnessName} pattern={p.provider} atOnce={p.atOnce} caps={cap.caps} phone openId={cap.open} onOpen={cap.onOpen} />
          </dd>
        </div>
      </dl>
      {shownModels(p.models).length ? (
        <ul className="flex flex-col gap-1.5 border-t border-line pt-2">
          {shownModels(p.models).map((m) => (
            <li key={m.key} className="flex flex-col gap-1 text-[0.8125rem] phone:text-[0.9375rem]">
              <span className="flex items-baseline justify-between gap-3">
                <span className="min-w-0 truncate text-fg2">
                  {m.label}
                  {m.unavailable ? <span className="text-[0.75rem] text-need-fg"> · not on the available list</span> : null}
                </span>
                <span className="shrink-0 text-right tabular-nums">{idle ? '—' : `${tokens(m.usage.d7.tokens)} in 7 d`}</span>
              </span>
              <CapCell name={m.label} pattern={m.key} atOnce={m.atOnce} caps={cap.caps} phone openId={cap.open} onOpen={cap.onOpen} />
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  )
}

function Pair({ k, v, sub, title, need, muted }: { k: string; v: string; sub?: string; title?: string; need?: boolean; muted?: boolean }) {
  return (
    <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3">
      <dt className="text-fg3">{k}</dt>
      <dd className={clsx('min-w-0 tabular-nums', muted ? 'text-fg3' : 'text-fg')} title={title}>
        <span className="block">{v}</span>
        {sub ? <span className={clsx('block text-[0.75rem] text-fg3', need && 'font-medium text-need-fg!')}>{sub}</span> : null}
      </dd>
    </div>
  )
}
