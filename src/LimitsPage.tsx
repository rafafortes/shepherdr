// Settings → Models → Limits & usage: every limit of this machine in one place, as a spreadsheet. Rows are Everywhere and this machine (the
// machine's start limits and its alerts), each of its spaces (Max tasks, Merge train, and the sub-limit of each provider or
// model), and each provider with its models under it (the cap, what runs by role, what is held, whether it is out, and
// its quota). A provider nothing uses yet (every provider a CLI offers, with no cap, run or usage) is under Other providers,
// open, so its cap can be set before it is used. What waits now and why is the Queue tab's (QueuePage.tsx); a count of held tasks
// here (a space's `1 held`) opens it. Every cell writes the setting it shows, at its row's level, through the setting action
// (limits-view.ts reads them): nothing new is stored, and the profiles bar above holds them with the models.
// The desktop tables keep their first column and header in view; a phone shows one card per section, space and provider,
// with the same editors. Bulk actions are confirmed first (a column's Set for every space…, a provider's Clear every
// space's sub-limit). Beside each provider's cap its usage: the windows of its quota read, with their share and when they
// refill, or No reading said once where it has none (the Quotas switches that turn a read on are above the table). The models
// with no limit, nothing running and nothing held fold into one line per CLI, a search finds any of them, and the models a cap
// still names that the available list leaves out are under one fold of their own.
import clsx from 'clsx'
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react'
import { BLOCKED as BLOCKED_WORDS, parseMaxAtOnce, withEntry, type MaxEntry } from '@shared/model-caps.ts'
import { fullyOff, leftOut, shownModels } from '@shared/off-list.ts'
import { PLACE_MAX } from '@shared/space-order.ts'
import type {
  LimitCell,
  LimitColumn,
  LimitKnown,
  LimitProvider,
  LimitRow,
  LimitSpaceRow,
  LimitSwitch,
  LimitTable,
  LimitsView,
  QuotaFigure,
  QuotaRead,
  SettingRow,
  SummaryRange,
  SummaryUsage,
  UsagePeriod,
  UsagePeriodKind,
} from '@shared/types.ts'
import { dayName } from '@shared/when.ts'
import { tokens as tokensWords } from '@shared/quota-words.ts'
import { useClock } from './clock.ts'
import { act, useSnap } from './kernel.ts'
import { askWaitingMany } from './apply-waiting.tsx'
import { Anchored, OnTop } from './anchored.tsx'
import { atOnceWords, CAP_KEY, CapCell, CapEditor } from './CapCell.tsx'
import { UnblockMark } from './CapCell.tsx'
import { LimitChoice, limitValue, limitWords } from './LimitChoice.tsx'
import { Pop } from './cell-pop.tsx'
import { Editor, Refused } from './settings-parts.tsx'
import LeftOut from './LeftOut.tsx'
import { HarnessRow, OtherProviders, QuotaView } from './ModelsSummary.tsx'
import { harnessGroups, inHarness, type HarnessGroup } from '../shared/harness.ts'
import QuotaSettings from './QuotaSettings.tsx'
import { setModelsTab, shown } from './settings-parts.tsx'
import { Dialog } from './rowmenu.tsx'
import { TaskButton } from './TaskButton.tsx'
import { Menu, MenuItem, MoreIcon, Primary, Small, Tab, Tabs, field, ic } from './ui.tsx'

/** the + column's choices are kept in this browser: a column added with no entry yet stays until it is removed */
const COLUMNS = 'limits:columns'
/** How long the page waits before it reads the view again after a change. A snapshot arrives with every change of any
 *  task (and one every 30 s at rest), and each read is the whole queue and every table built on the server: one read at
 *  most per this, never one per snapshot, and at once for a write made on this page (SHE-165). */
const LIMITS_EVERY = 2_000
function readColumns(): string[] {
  try {
    return (JSON.parse(localStorage.getItem(COLUMNS) ?? '[]') as unknown[]).filter((x): x is string => typeof x === 'string')
  } catch {
    return []
  }
}
function saveColumns(list: string[]) {
  try {
    localStorage.setItem(COLUMNS, JSON.stringify(list))
  } catch {
    /* a browser with no storage keeps its columns for this page only */
  }
}

/** the page's period is kept in this browser, as its added columns are: a reload lands on the period it was showing */
const PERIOD = 'limits:period'
/** the oldest day the ledger still reaches, 35 days back, from this browser's own clock: the server cuts its window on the
 *  machine's time zone (time.zone), and a day one inside the edge is kept here either way (the server clamps a stored day
 *  it no longer reaches, and says so in its words) */
function oldestDay(now = Date.now()): string {
  const d = new Date(now - 35 * 86_400_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
function readPeriod(): UsagePeriod | null {
  try {
    const raw = JSON.parse(localStorage.getItem(PERIOD) ?? 'null') as UsagePeriod | null
    if (!raw || typeof raw !== 'object') return null
    if (typeof raw.kind !== 'string') return null
    // a day or a range the ledger no longer reaches is no period any more: the page opens on all of what it keeps
    const first = oldestDay()
    if ((raw.kind === 'day' || raw.kind === 'range') && !(raw.from && raw.from >= first)) return null
    return raw
  } catch {
    return null
  }
}
function savePeriod(p: UsagePeriod) {
  try {
    localStorage.setItem(PERIOD, JSON.stringify(p))
  } catch {
    /* a browser with no storage keeps its period for this page only */
  }
}

type Caps = LimitsView['caps']
type Result = { ok: boolean; error?: string }

/** one write: the setting at its place, and the question about the waiting tasks it reaches (the server says whether any would change) */
async function write(place: string, key: string, value: string | null, quiet = false): Promise<Result> {
  const r = (await act({ type: 'setting', key, value, place }).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; error?: string }
  if (r?.ok) void askWaitingMany([{ key, place }])
  // the page reads its view again at once: the snapshot this write brings may be behind the read of the moment, and the
  // result of a write made here is never up to LIMITS_EVERY late. A bulk write says `quiet` and asks once at its end
  if (r?.ok && !quiet) asked()
  return r?.ok ? { ok: true } : { ok: false, error: r?.error ?? "That didn't go through." }
}

/** the Limits pages open now, each asked to read the view again: a write made on one shows its result at once */
const openPages = new Set<() => void>()
/** every open page reads its view again now */
const asked = () => {
  for (const ask of openPages) ask()
}

/** where a value comes from, in words */
const fromWord = (from: LimitCell['from'], machine: string) => (from === 'all' ? 'Everywhere' : from === 'machine' ? machine : from === 'space' ? 'this space' : 'default')

/** the entries a space's own cap text holds (none when it is unreadable) */
const entriesOf = (text: string): MaxEntry[] => {
  const p = parseMaxAtOnce(text)
  return p.ok ? p.entries : []
}

/** the spaces the Spaces table lists, with their cap text and place: a bulk write reaches the rows the page shows, no others */
export function inRows(v: LimitsView): Caps['spaces'] {
  const keys = new Set(v.spaces.rows.map((r) => r.key))
  return v.caps.spaces.filter((s) => keys.has(s.key))
}

/** a pattern's name in words: a provider's or a model's, as the catalog and the providers name it, else the pattern itself */
export function nameOf(v: LimitsView, pattern: string): string {
  return v.known.find((k) => k.pattern === pattern)?.name ?? v.providers.find((p) => p.provider === pattern)?.name ?? pattern
}

/** "2 working · 1 held": the held part is a button to the Queue tab, where those tasks wait and why */
function WorkingHeld({ working, held }: { working: number; held: number }) {
  return (
    <>
      {working} working
      {held ? (
        <>
          {' · '}
          <button type="button" onClick={() => setModelsTab('queue')} className="press-dim rounded-row text-accent hover:underline">
            {held} held
          </button>
        </>
      ) : null}
    </>
  )
}

/** each role's words, one and many */
const ROLE_WORDS = { task: ['task', 'tasks'], coordinator: ['coordinator', 'coordinators'], advisor: ['advisor', 'advisor'], reviewer: ['reviewer', 'reviewers'] } as const

/** what runs now on a provider or a model: each role in words ("2 tasks · 1 advisor"), the tasks' ids after their count,
 *  each a button that opens it ("3 tasks POL-313 POL-314 POL-315 · 1 coordinator"), or a dash */
export function RunningNow({ byRole, tasks }: { byRole: LimitProvider['byRole']; tasks?: string[] }) {
  const parts = (Object.keys(ROLE_WORDS) as (keyof typeof ROLE_WORDS)[]).flatMap((r) => {
    const n = byRole[r] ?? 0
    return n ? [{ r, words: `${n} ${n === 1 ? ROLE_WORDS[r][0] : ROLE_WORDS[r][1]}` }] : []
  })
  if (!parts.length) return <>—</>
  return (
    <span data-running>
      {parts.map((p, i) => (
        <span key={p.r}>
          {i ? ' · ' : ''}
          {p.words}
          {p.r === 'task' && tasks?.length ? (
            <>
              {' '}
              {tasks.map((id) => (
                <TaskButton key={id} id={id} />
              ))}
            </>
          ) : null}
        </span>
      ))}
    </span>
  )
}

/** a provider's usage beside its cap: each window of its quota read with its share and when it refills (QuotaView, what the
 *  Summary shows), why there is no read where one is asked for (a key to add, a failed try), and No reading, once, for a
 *  provider with none. A model has no quota of its own: nothing is said for it */
function Usage({ quota, read, now, sw }: { quota?: QuotaFigure; read?: QuotaRead; now: number; sw?: LimitSwitch }) {
  if (!quota && !read?.failed && !read?.hint) return <span className="text-fg3">{read && !read.on ? 'Off' : 'No reading'}</span>
  return <QuotaView quota={quota} read={read} now={now} sw={sw} />
}

/** a cost in dollars, as a cell shows it: nothing at all for a cost nobody recorded (never a $0), `≈ $0` for a call a log
 *  says was free, and `≈ < $0.01` for a known one under a cent (never a $0.00) */
export function costWords(cost: number) {
  if (cost <= 0) return '≈ $0'
  return cost < 0.01 ? '≈ < $0.01' : `≈ $${cost.toFixed(2)}`
}

/** what a row made in the period the page picked, in words: its tokens, then its requests and the CLI's own cost estimate
 *  where its logs gave one. A period with no call of the row is a dash alone */
export function usageCell(u: SummaryUsage) {
  if (!u.calls) return { main: '—', sub: '' }
  return { main: tokensWords(u.tokens), sub: [`${u.calls} ${u.calls === 1 ? 'request' : 'requests'}`, u.cost !== undefined ? costWords(u.cost) : ''].filter(Boolean).join(' · ') }
}

/** one row's requests, tokens and cost in the page's period: the tokens, then its requests and (where a log gave one) the
 *  CLI's own cost estimate. The period's own words are the column's header, above */
function UsageCell({ u }: { u: SummaryUsage }) {
  const w = usageCell(u)
  return (
    <span className="flex flex-col whitespace-nowrap tabular-nums" title={w.sub ? `${w.main} tokens · ${w.sub}` : 'No requests in this period'}>
      <span className={u.calls ? 'text-fg2' : 'text-fg3'}>{w.main}</span>
      {w.sub ? <span className="text-[0.75rem] text-fg3">{w.sub}</span> : null}
    </span>
  )
}

/** whether a model has nothing to show on this page: no cap of its own, none that covers it, no sub-limit in a space, nothing
 *  running or held on it, and it is not out. Such models fold into one line per CLI */
const isQuiet = (m: LimitProvider['models'][number]) => !m.atOnce.own && !m.atOnce.via && !m.atOnce.spaces?.length && !m.atOnce.held && !m.runOuts.out && !Object.values(m.byRole).some((n) => n)

/** a model is blocked when its own cap is 0, or its provider's is (the reading the caps and the Unblock mark take) */
const modelBlocked = (m: LimitProvider['models'][number]) => atOnceWords(m.atOnce).blocked
/** a provider is blocked when its own cap is 0, or every model under it is blocked (a model blocked by its provider's 0
 *  counts). A provider with no model is not: nothing is under it to block. The models judged are the ones the table draws
 *  (the ones the lists keep); a provider of which every model is left out falls back to the models it names */
const providerBlocked = (p: LimitProvider) => {
  if (p.atOnce.own?.max === 0) return true
  const drawn = shownModels(p.models)
  const here = drawn.length ? drawn : p.models
  return here.length > 0 && here.every(modelBlocked)
}
/** a provider's models, the ones that can run first and the blocked ones after them, the rest in their order */
const sortModels = (models: LimitProvider['models']) => [...models.filter((m) => !modelBlocked(m)), ...models.filter((m) => modelBlocked(m))]

/** when a provider is out now, in words: until its known reset, or now */
const outWords = (r: LimitProvider['runOuts']) =>
  r.out ? (r.until !== undefined ? `out until ${new Date(r.until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : 'out now') : '—'

/** one limit's value in its cell: its words (strong where this level sets it, faint where it inherits, with where from), its
 *  live number under them, and its editor (a desktop: a popover; a phone: under the line). A write that is refused keeps the
 *  editor open with the refusal in it; one that goes through closes it */
export function LimitValue({ title, cell, machine, phone }: { title: string; cell: LimitCell; machine: string; phone: boolean }) {
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const put = async (value: string | null) => {
    const r = await write(cell.place, cell.key, value)
    if (r.ok) setOpen(false)
    setError(r.error ?? '')
  }
  // a limit is three choices in words too: no cap (faint), 0 (blocked, in the warning color), or its number
  const lim = cell.row.num?.limit ? limitWords(cell.row.value) : undefined
  const words = lim ? lim.words : shown(cell.row.value)
  const editor = (
    <Editor
      phone={phone}
      title={`${title} · ${cell.set ? 'set at this level' : `from ${fromWord(cell.from, machine)}`}`}
      controls={[cell.row]}
      reset={cell.set}
      error={error || undefined}
      onSet={(_, v) => void put(v)}
      onReset={() => void put(null)}
    />
  )
  const close = () => {
    setOpen(false)
    setError('')
  }
  return (
    <span className="relative block min-w-0">
      <button
        type="button"
        aria-haspopup={phone ? undefined : 'dialog'}
        aria-expanded={open}
        aria-label={`${title}: ${words}${cell.now ? `, ${cell.now}` : ''}`}
        title={`${words}${cell.now ? `, ${cell.now}` : ''}`}
        onClick={() => (open ? close() : setOpen(true))}
        className={clsx(
          'press-dim block max-w-full rounded-row px-1.5 py-0.5 text-left tabular-nums hover:bg-hover aria-expanded:bg-sel',
          lim?.tone === 'zero' ? 'font-medium text-need-fg' : lim?.tone === 'none' || !cell.set ? 'text-fg3' : 'font-medium text-fg',
        )}
      >
        <span className="block truncate">{words}</span>
        {cell.now ? <span className="block truncate text-[0.75rem] font-normal text-fg3">{cell.now}</span> : null}
        {cell.set ? null : <span className="block truncate text-[0.75rem] text-fg3">{fromWord(cell.from, machine)}</span>}
      </button>
      {open ? phone ? <div className="pt-1">{editor}</div> : <Pop onClose={close}>{editor}</Pop> : null}
    </span>
  )
}

/** one value a move writes: the place of a space's Priority cell, and its number now (null: it goes back to by age) */
type Move = { place: string; value: string | null }

/** the number a space's Priority cell holds now, or null when it has none: off, a value no longer readable, one outside the
 *  range Settings keeps (1 to PLACE_MAX), which the queue reads as no place at all (settings.ts spacePriority), or the home
 *  space's, which has no tasks of its own and no place to move (the server refuses a write there) */
function placeOf(row: LimitSpaceRow): number | null {
  const v = row.home ? '' : (row.cells['space.priority']?.row.value.trim() ?? '')
  if (!/^[0-9]+$/.test(v)) return null
  const n = Number(v)
  return n >= 1 && n <= PLACE_MAX ? n : null
}

/**
 * What one arrow does to this machine's numbered spaces, as the values it writes — and nothing when the arrow is off:
 * ↑ on a numbered space swaps its number with the numbered space above it, and ↓ swaps it with the one below; ↓ on the
 * last numbered one clears its number, so it goes back to by age with the others that have none. ↑ on a space with no
 * number puts it last among the numbered ones, in one write, and its ↓ is off (it is already after them all). Only the
 * numbered spaces are touched, and only the values that change; a space with no number keeps none until the human gives
 * it a place.
 *
 * Two spaces may hold the same number (they then go by age, as the setting says), and a swap of two numbers can say
 * nothing there: equal numbers would leave the list as it was, and two different ones let the row jump over the numbers
 * between them. So while any two numbered spaces share a number, a move gives the numbered ones 1, 2, 3, … in their new
 * order instead — the same places in the same order, now each its own, and only the numbers that change are written.
 */
function moveOf(rows: LimitSpaceRow[], at: number, dir: -1 | 1): Move[] | null {
  const row = rows[at]
  if (!row || row.home) return null
  const place = placeAt(row)
  const mine = placeOf(row)
  if (!place) return null
  const numbered = rows.filter((r) => placeOf(r) !== null)
  const numbers = numbered.map((r) => placeOf(r) ?? 0)
  // no number yet: it goes last among the numbered ones (the first one when nothing is numbered), and no lower. Past the
  // range there is no place to give it: the arrow is off rather than refused by the server
  if (mine === null) {
    const next = Math.max(0, ...numbers) + 1
    return dir < 0 && next <= PLACE_MAX ? [{ place, value: String(next) }] : null
  }
  // a tie anywhere among the numbered ones: the numbered spaces are renumbered 1, 2, 3, … in the order the move makes
  if (new Set(numbers).size !== numbers.length) {
    const from = numbered.indexOf(row)
    const to = from + dir
    // ↓ on the last numbered one still clears its number, as it does with no tie: it goes back to by age
    if (to >= numbered.length) return [{ place, value: null }]
    if (to < 0) return null
    const order = numbered.filter((_, i) => i !== from)
    order.splice(to, 0, row)
    return order.flatMap((r, i) => {
      const cell = placeAt(r)
      return cell && placeOf(r) !== i + 1 ? [{ place: cell, value: String(i + 1) }] : []
    })
  }
  // the numbered row above (↑) or below (↓) it in the table: the one the arrow passes, and the first with a number that
  // way (the numbered ones come first, so it is the next row, but a row with no place is stepped over all the same)
  let neighbour: LimitSpaceRow | undefined
  for (let i = at + dir; i >= 0 && i < rows.length; i += dir) {
    const r = rows[i]
    if (r && placeOf(r) !== null) {
      neighbour = r
      break
    }
  }
  const other = neighbour ? placeAt(neighbour) : undefined
  const n = neighbour ? placeOf(neighbour) : null
  if (other && n !== null)
    return [
      { place, value: String(n) },
      { place: other, value: String(mine) },
    ]
  // ↑ with none above it is off; ↓ with none below is the last numbered one, and goes back to by age
  return dir > 0 ? [{ place, value: null }] : null
}

/** where a space's Priority is written: its cell's place (every row of the Spaces table has one) */
const placeAt = (row: LimitSpaceRow) => row.cells['space.priority']?.place

/** a space's Priority in this machine's queue, with the buttons that move it up or down. They are real buttons, so a Tab
 *  and Enter/Space and a finger both work, without adding drag code; a move writes only the numbers it changes, as one
 *  action, and every button is off while one is being written */
function PriorityCell({ row, rows, machine, phone, moving, onMove }: { row: LimitSpaceRow; rows: LimitSpaceRow[]; machine: string; phone: boolean; moving: boolean; onMove: (moves: Move[]) => void }) {
  const at = rows.indexOf(row)
  const up = moveOf(rows, at, -1)
  const down = moveOf(rows, at, 1)
  const button = (dir: -1 | 1, moves: Move[] | null) => (
    <button
      type="button"
      aria-label={`Move ${row.name} ${dir < 0 ? 'up' : 'down'}`}
      disabled={moving || !moves}
      onClick={() => moves && onMove(moves)}
      className="press-dim grid size-9 shrink-0 place-items-center rounded-row text-fg2 hover:bg-hover disabled:opacity-30"
    >
      <span aria-hidden="true">{dir < 0 ? '↑' : '↓'}</span>
    </button>
  )
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="min-w-0 flex-1">
        <LimitValue title={`${row.name} · Priority`} cell={row.cells['space.priority']!} machine={machine} phone={phone} />
      </span>
      {button(-1, up)}
      {button(1, down)}
    </span>
  )
}

/** a space's sub-limit for one pattern: its own entry (strong: its runs now, of its max), or none (faint: the machine's total
 *  applies, or no sub-limit). Either opens the cap editor at this space: a number, or Clear here */
function SpaceCapCell({
  name,
  pattern,
  space,
  caps,
  total,
  phone,
  openId,
  onOpen,
  onSaved,
}: {
  name: string
  pattern: string
  space: LimitSpaceRow
  caps: Caps
  total?: number
  phone: boolean
  openId: string | null
  onOpen: (id: string | null) => void
  onSaved?: () => void
}) {
  // its own id: a provider's cap (CapCell) names the same space's line as cap|<pattern>|<space>, which must not open with this one
  const id = `space-cap|${pattern}|${space.key}`
  const mine = space.caps[pattern]
  const open = openId === id
  const words = mine ? (mine.max === 0 ? BLOCKED_WORDS : `${mine.now} of ${mine.max} at once`) : total ? `machine's total applies (${total} at once)` : 'no sub-limit'
  const editor = <CapEditor name={name} pattern={pattern} caps={caps} phone={phone} space={space.key} onClose={() => onOpen(null)} onSaved={onSaved} />
  return (
    <span className="relative block min-w-0">
      <button
        type="button"
        data-cell={id}
        aria-haspopup={phone ? undefined : 'dialog'}
        aria-expanded={open}
        aria-label={`${name} in ${space.name}: ${words}`}
        onClick={() => onOpen(open ? null : id)}
        className={clsx(
          'press-dim block max-w-full truncate rounded-row px-1.5 py-0.5 text-left tabular-nums hover:bg-hover aria-expanded:bg-sel',
          mine?.max === 0 ? 'font-medium text-need-fg' : mine ? 'font-medium text-fg' : 'text-fg3',
        )}
      >
        {words}
      </button>
      {open ? phone ? <div className="pt-1">{editor}</div> : <Pop onClose={() => onOpen(null)}>{editor}</Pop> : null}
      {mine?.block ? <UnblockMark info={mine.block} caps={caps} phone={phone} onSaved={onSaved} words="Unblock" /> : null}
    </span>
  )
}

/** a machine column's header on the desktop, short; its full wording is the header's title (the phone cards keep the full title) */
const SHORT_HEAD: Record<string, string> = {
  'machine.maxTasks': 'Max tasks',
  'machine.startLoad': 'CPU load',
  'machine.startPressure': 'CPU pressure',
  'machine.startMemoryPressure': 'Memory pressure',
  'machine.startIoPressure': 'I/O pressure',
  'machine.startMemory': 'Memory',
  'machine.startSwap': 'Swap',
  'machine.startEvery': 'Start spacing',
  'machine.alertLoad': 'CPU load',
  'machine.alertMemory': 'Memory',
  'machine.alertDisk': 'Disk',
  'machine.alertHerdr': 'herdr',
}

/** the machine's table (Everywhere and this machine, or the alerts): a column per limit, a row per level. A desktop fits the
 *  Settings width (fixed columns, long words cut with their full text as a title) and keeps the first column and the header
 *  in view; a phone draws a card per level, a line per limit */
function MachineTable({ table, label, machine, phone }: { table: LimitTable; label: string; machine: string; phone: boolean }) {
  if (phone)
    return (
      <div className="flex flex-col gap-3">
        {table.rows.map((row) => (
          <section key={row.id} aria-label={`${label}: ${row.name}`} className="rounded-box bg-bg shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
            <h3 className="px-4 pt-3 pb-1 font-medium">{row.name}</h3>
            <ul className="flex flex-col px-4 pb-2">
              {table.columns.map((c) => (
                <li key={c.key} className="flex flex-col gap-1 border-t border-line py-2 first:border-t-0">
                  <Small className="text-fg2">{c.title}</Small>
                  <LimitValue title={`${row.name} · ${c.title}`} cell={row.cells[c.key]!} machine={machine} phone />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    )
  return (
    <div className="max-w-full overflow-auto overscroll-contain">
      <table aria-label={label} className="w-full table-fixed border-separate border-spacing-0 text-[0.8125rem]">
        <colgroup>
          <col style={{ width: '16%' }} />
          {table.columns.map((c) => (
            <col key={c.key} style={{ width: `${84 / table.columns.length}%` }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="sticky top-0 left-0 z-20 bg-bg pr-4 pb-2 text-left align-bottom font-medium text-fg3">
              Level
            </th>
            {table.columns.map((c: LimitColumn) => (
              <th key={c.key} scope="col" title={c.hint ? `${c.title}. ${c.hint}` : c.title} className="sticky top-0 z-10 bg-bg px-2 pb-2 text-left align-bottom font-medium text-fg3">
                {SHORT_HEAD[c.key] ?? c.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row: LimitRow) => (
            <tr key={row.id}>
              <th scope="row" title={row.name} className={clsx('sticky left-0 z-10 truncate bg-bg pr-4 py-1.5 text-left', row.kind === 'all' ? 'font-normal text-fg2' : 'font-medium')}>
                {row.name}
              </th>
              {table.columns.map((c) => (
                <td key={c.key} className="relative py-1.5 pr-3 align-top">
                  <LimitValue title={`${row.name} · ${c.title}`} cell={row.cells[c.key]!} machine={machine} phone={false} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** a row's ⋯ menu: the same look as the other tables' */
function More({ id, label, menu, setMenu, items }: { id: string; label: string; menu: string | null; setMenu: (m: string | null) => void; items: ReactNode }) {
  return (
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
        <Anchored>
          <Menu label="More" onClose={() => setMenu(null)} className="min-w-56 text-left">
            {items}
          </Menu>
        </Anchored>
      ) : null}
    </span>
  )
}

/** the periods the picker offers above the table: the presets, then the day and the range, which open a date instead */
const PERIOD_PRESETS: [UsagePeriodKind, string][] = [
  ['all', 'Last 35 days'],
  ['d7', 'Last 7 days'],
  ['today', 'Today'],
  ['yesterday', 'Yesterday'],
  ['day', 'A day…'],
  ['range', 'A range…'],
]

/**
 * The period the Requests column sums over, above the table: the presets, a single day picked from a date, or a range from one
 * date to another. A date outside the ledger's window is not offered (each input's min and max are the window's own), and the
 * line under it says how far back the numbers go and what they are: the calls of Shepherdr's own agents on this machine, read
 * from their logs.
 */
function PeriodPicker({ range, picked, phone, onPick }: { range: SummaryRange; picked: UsagePeriod | null; phone: boolean; onPick: (p: UsagePeriod) => void }) {
  // the day and the two ends the inputs hold: the page's own when it picked a day or a range, else the latest day and the window
  const [day, setDay] = useState(range.period.kind === 'day' ? (range.period.from ?? range.last) : range.last)
  const [from, setFrom] = useState(range.period.kind === 'range' ? (range.period.from ?? range.first) : range.first)
  const [to, setTo] = useState(range.period.kind === 'range' ? (range.period.to ?? range.last) : range.last)
  // the page's own pick lights the choice, never a view a read was still bringing back when the pick was made; 35 days and all
  // of what is kept are one choice (the ledger keeps 35 days whatever this says)
  const kind = (picked ?? range.period).kind
  const on = kind === 'd35' ? 'all' : kind
  const pick = (kind: UsagePeriodKind) => {
    if (kind === 'day') onPick({ kind: 'day', from: day })
    else if (kind === 'range') onPick({ kind: 'range', from, to })
    else onPick({ kind })
  }
  const date = clsx(field, 'h-8 min-w-0 rounded-full bg-transparent px-3 text-[0.8125rem] tabular-nums phone:h-11 phone:text-base')
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Tabs label="Period">
          {PERIOD_PRESETS.map(([kind, words]) => (
            <Tab key={kind} on={on === kind} onClick={() => pick(kind)}>
              {words}
            </Tab>
          ))}
        </Tabs>
        {on === 'day' ? (
          <label className="flex items-center gap-1.5 text-[0.8125rem] text-fg2">
            <span className="text-fg3">Day</span>
            <input
              // biome-ignore lint/a11y/noAutofocus: the date is chosen the moment its choice opens the field
              autoFocus
              type="date"
              aria-label="A day"
              value={day}
              min={range.first}
              max={range.last}
              onChange={(e) => {
                const v = e.target.value
                if (!v) return
                setDay(v)
                onPick({ kind: 'day', from: v })
              }}
              className={date}
            />
          </label>
        ) : null}
        {on === 'range' ? (
          <span className={clsx('flex items-center gap-1.5 text-[0.8125rem] text-fg2', phone && 'flex-wrap')}>
            <label className="flex items-center gap-1.5">
              <span className="text-fg3">From</span>
              <input
                type="date"
                aria-label="From"
                value={from}
                min={range.first}
                max={range.last}
                onChange={(e) => {
                  const v = e.target.value
                  if (!v) return
                  // the two ends never cross: a From past the To carries the To with it (and the other way round below)
                  // the later of the two ends (a YYYY-MM-DD day compares as a string)
                  const end = v.localeCompare(to) > 0 ? v : to
                  setFrom(v)
                  setTo(end)
                  onPick({ kind: 'range', from: v, to: end })
                }}
                className={date}
              />
            </label>
            <label className="flex items-center gap-1.5">
              <span className="text-fg3">to</span>
              <input
                type="date"
                aria-label="To"
                value={to}
                min={range.first}
                max={range.last}
                onChange={(e) => {
                  const v = e.target.value
                  if (!v) return
                  const start = v.localeCompare(from) < 0 ? v : from
                  setTo(v)
                  setFrom(start)
                  onPick({ kind: 'range', from: start, to: v })
                }}
                className={date}
              />
            </label>
          </span>
        ) : null}
      </div>
      <Small className="text-pretty" data-period-range={range.words}>
        The ledger keeps 35 days: {dayName(range.first)} to {dayName(range.last)}. Its requests are the calls of Shepherdr's own agents on this machine, read from their logs; the tokens are each
        call's whole use, and the cost is the CLI's own estimate (pi's, and OpenCode's) where a log gives one.
      </Small>
    </div>
  )
}

/** what a bulk dialog changes: a space-level column (Max tasks, Merge train), one pattern's sub-limit in every space, or
 *  clearing one pattern's sub-limits */
type Bulk = { kind: 'column'; key: string; title: string; row: SettingRow } | { kind: 'pattern'; pattern: string; name: string } | { kind: 'clear'; pattern: string; name: string }

/** what the page's reads are doing: the timer of the next one, one on its way, a change since the last read, a write
 *  that asked for a read while one was on its way, when the last read started, and gone once the page closed */
type Reads = { timer: ReturnType<typeof setTimeout> | null; busy: boolean; dirty: boolean; soon: boolean; at: number; gone: boolean; for: unknown; moves: number }

/** Settings → Models → Limits & usage */
export default function LimitsPage({ phone }: { phone: boolean }) {
  const snap = useSnap()
  const [v, setV] = useState<LimitsView | null>(null)
  const [failed, setFailed] = useState('')
  // the cap editor open (its id), a ⋯ menu open, the bulk dialog, and the + column's choices
  const [capOpen, setCapOpen] = useState<string | null>(null)
  const [menu, setMenu] = useState<string | null>(null)
  const [bulk, setBulk] = useState<Bulk | null>(null)
  const [picker, setPicker] = useState(false)
  const [columns, setColumns] = useState<string[]>(readColumns)
  // the search over the providers' models, and the CLIs whose models with no limit are listed (the others are one line)
  const [query, setQuery] = useState('')
  const [listed, setListed] = useState<string[]>([])
  // the CLIs whose line of models left out of their list of available models is open
  const [leftOpen, setLeftOut] = useState<string[]>([])
  // the period the Requests column sums over: this page's own pick, asked of the server with each read (null: whatever the view
  // read first, all of what the ledger keeps)
  const [period, setPeriod] = useState<UsagePeriod | null>(readPeriod)
  const chosen = useRef(period)
  chosen.current = period
  const now = useClock()
  // a move of a space up or down: its values go as one action (server: space-order), the arrows are off while it is
  // written, and a second tap before the page draws again is dropped here, not only by the buttons
  const [moving, setMoving] = useState(false)
  const inFlight = useRef(false)
  const [moveError, setMoveError] = useState('')
  const move = async (moves: Move[]) => {
    if (inFlight.current) return
    inFlight.current = true
    setMoving(true)
    setMoveError('')
    // counted before it is sent: a read that came back from before this move (or from during it) says nothing of the rows
    // it makes, so it leaves the arrows off; only the move's own answer and the read it asks for bring them back
    moved.current++
    const r = (await act({ type: 'space-order', moves }).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; error?: string }
    // written: the arrows stay off until the page has read the rows the write made (the snapshot it brings); refused: no
    // snapshot comes, so they come back now with the reason
    if (!r?.ok) {
      inFlight.current = false
      setMoving(false)
      setMoveError(r?.error ?? "That didn't go through.")
    } else askNow.current()
  }
  // the reads of the view: one at a time, at most one every LIMITS_EVERY while something changed (one trailing read,
  // never a queue of them), at once for a write made here, and none while the tab is hidden: shown again, it reads once
  const reads = useRef<Reads>({ timer: null, busy: false, dirty: false, soon: false, at: 0, gone: false, for: snap, moves: 0 })
  // the snapshot on screen now: one that arrives while a read is on its way makes that read out of date
  const seen = useRef(snap)
  // how many moves this page has written: an answer sent before one of them says nothing of the rows it made
  const moved = useRef(0)
  /** read the view now, unless the tab is hidden (then it is asked for once it is shown again) */
  const go = () => {
    const r = reads.current
    if (r.gone) return
    if (document.visibilityState === 'hidden') {
      r.dirty = true
      return
    }
    r.busy = true
    r.dirty = false
    r.at = Date.now()
    r.for = seen.current
    r.moves = moved.current
    // the period this read asks for: an answer for one the page has left behind (a pick made while it was on its way) says
    // nothing of what the page shows, so it is dropped and the pick's own read brings the view
    const asked = JSON.stringify(chosen.current ?? { kind: 'all' })
    act({ type: 'limits-view', ...(chosen.current ? { period: chosen.current } : {}) })
      .then((next) => {
        // the page is gone, or the period it asked for is one the page has left behind: neither says anything of this screen
        if (r.gone || asked !== JSON.stringify(chosen.current ?? { kind: 'all' })) return
        setV(next as LimitsView)
        setFailed('')
        // a move's write is in: its arrows come back with the rows the write made, never with the ones before it. A read
        // a change overtook says nothing of those rows, so one more read is due instead
        if (r.moves >= moved.current) {
          inFlight.current = false
          setMoving(false)
        }
        // a change that landed while this read was on its way may make what it brought older than the screen
        if (seen.current !== r.for) r.dirty = true
      })
      .catch((e: Error) => !r.gone && setFailed(e.message))
      .finally(() => {
        r.busy = false
        if (r.gone) return
        // a write asked for a read while this one was on its way: it goes at once; a change, at the interval's pace
        if (r.soon) {
          r.soon = false
          go()
        } else if (r.dirty) ask(false)
      })
  }
  /** a change (or this page's own write, `atOnce`): a read now if the last one was a while ago, else one read when its
   *  interval is over, and nothing at all while the tab is hidden */
  const ask = (atOnce: boolean) => {
    const r = reads.current
    if (r.busy) {
      if (atOnce) r.soon = true
      else r.dirty = true
      return
    }
    if (atOnce) {
      if (r.timer) clearTimeout(r.timer)
      r.timer = null
      go()
      return
    }
    r.dirty = true
    if (r.timer || document.visibilityState === 'hidden') return
    r.timer = setTimeout(
      () => {
        r.timer = null
        go()
      },
      Math.max(0, r.at + LIMITS_EVERY - Date.now()),
    )
  }
  const askNow = useRef(() => ask(true))
  askNow.current = () => ask(true)
  /** the period a pick makes: this page keeps it (a reload lands on it) and reads the view for it at once */
  const pickPeriod = (p: UsagePeriod) => {
    setPeriod(p)
    chosen.current = p
    savePeriod(p)
    ask(true)
  }
  // the snapshot on screen when the page opened is what its first read reads
  useEffect(() => {
    const r = reads.current
    r.gone = false
    const mine = () => askNow.current()
    openPages.add(mine)
    ask(true)
    return () => {
      openPages.delete(mine)
      r.gone = true
      if (r.timer) clearTimeout(r.timer)
      r.timer = null
    }
  }, [])
  // a change of Settings is a new snapshot: the page reads again, at most once every LIMITS_EVERY
  useEffect(() => {
    if (seen.current === snap) return
    seen.current = snap
    ask(false)
  }, [snap])
  // a hidden tab asks nothing; shown again, it reads once when something changed while it was away
  useEffect(() => {
    const shownAgain = () => {
      if (document.visibilityState !== 'hidden') ask(true)
    }
    document.addEventListener('visibilitychange', shownAgain)
    return () => document.removeEventListener('visibilitychange', shownAgain)
  }, [])
  // the order of providers and of each provider's models is frozen while the human edits: an editor, a menu or a bulk
  // dialog holds the rows in place, and the moment the last one closes the page recomputes from the snapshot it reads
  const [frozen, setFrozen] = useState<null | { main: string[]; blocked: string[]; models: Record<string, string[]> }>(null)
  const providers = v?.providers
  useEffect(() => {
    if (!providers) return
    const editors = capOpen !== null || menu !== null || bulk !== null
    if (editors) {
      if (!frozen) {
        setFrozen({
          main: providers.filter((p) => !providerBlocked(p)).map((p) => p.provider),
          blocked: providers.filter((p) => providerBlocked(p)).map((p) => p.provider),
          models: Object.fromEntries(providers.map((p) => [p.provider, sortModels(shownModels(p.models)).map((m) => m.key)])),
        })
      }
    } else if (frozen) {
      setFrozen(null)
    }
  }, [capOpen, menu, bulk, providers, frozen])
  if (!v) return <p className="px-6 pt-5 text-fg2">{failed || 'Reading every limit…'}</p>
  // the pattern columns: those the entries name, then those the + column added (this browser's)
  const patterns = [...v.spaces.patterns, ...columns.filter((c) => !v.spaces.patterns.includes(c))]
  const hasSubs = (p: string) => inRows(v).some((s) => entriesOf(s.text).some((e) => e.pattern === p))
  const addColumn = (pattern: string) => {
    setPicker(false)
    const next = [...columns.filter((c) => c !== pattern), pattern]
    setColumns(next)
    saveColumns(next)
  }
  const removeColumn = (pattern: string) => {
    setMenu(null)
    const next = columns.filter((c) => c !== pattern)
    setColumns(next)
    saveColumns(next)
  }
  const spaceColumn = (key: string, title: string, row: SettingRow) => (
    <MenuItem
      onClick={() => {
        setMenu(null)
        setBulk({ kind: 'column', key, title, row })
      }}
    >
      Set for every space…
    </MenuItem>
  )
  const spaceRows = v.spaces.rows
  const machineTotal = (p: string) => v.spaces.totals[p]?.max
  // the providers that can run first (in use, then idle), and the blocked ones — every provider whose own cap is 0, or
  // every model under it blocked — for the final part at the bottom of the section ("Blocked · 0 allowed"), under the
  // providers that can run, across every CLI. The split is frozen while a cap cell, a menu or a bulk dialog is open: a read
  // landing mid-edit must not move a row out from under the human — the split and the orders below are recomputed when the
  // last edit closes
  const f = frozen
  const ranked = (want: string[]) => {
    const rank = new Map(want.map((id, i) => [id, i]))
    return (list: LimitProvider[]) => [...list].sort((a, b) => (rank.get(a.provider) ?? want.length) - (rank.get(b.provider) ?? want.length))
  }
  const main = f
    ? ranked(f.main)(v.providers.filter((p) => f.main.includes(p.provider) || (!f.main.includes(p.provider) && !f.blocked.includes(p.provider) && !providerBlocked(p))))
    : v.providers.filter((p) => !providerBlocked(p))
  const blockedPart = f
    ? ranked(f.blocked)(v.providers.filter((p) => f.blocked.includes(p.provider) || (!f.main.includes(p.provider) && !f.blocked.includes(p.provider) && providerBlocked(p))))
    : v.providers.filter((p) => providerBlocked(p))
  const mainIds = new Set(main.map((p) => p.provider))
  const used = main.filter((p) => !p.idle)
  const idle = main.filter((p) => p.idle)
  /** the models of a provider: the ones that can run first, blocked ones after them; frozen while an editor is open, like
   *  the providers' own order */
  const modelsOf = (p: LimitProvider) => {
    const here = shownModels(p.models)
    const want = f?.models[p.provider]
    if (!want) return sortModels(here)
    const rank = new Map(want.map((key, i) => [key, i]))
    return [...here].sort((a, b) => (rank.get(a.key) ?? want.length) - (rank.get(b.key) ?? want.length))
  }
  // what a provider lists: its models that have something to show, and the quiet ones where their CLI's fold is open or a search
  // finds them. What the lists of available models leave out is not listed (shared/off-list.ts): a model its CLI's list leaves out
  // is behind its CLI's closed line, unless something runs or waits on it (then it is listed, marked), and a provider none of whose
  // models is available is not listed. A search keeps the models whose name, key or provider it matches, the ones behind a line too
  const q = query.trim().toLowerCase()
  const named = (p: LimitProvider) => `${p.name} ${p.harnessName}`.toLowerCase().includes(q)
  const matches = (p: LimitProvider, m: LimitProvider['models'][number]) => named(p) || `${m.label} ${m.key}`.toLowerCase().includes(q)
  const shape = (p: LimitProvider, open: boolean) => {
    const here = modelsOf(p)
    if (q) {
      const found = here.filter((m) => matches(p, m))
      return { models: found, quiet: 0, hit: found.length > 0 || (named(p) && !fullyOff(p)) }
    }
    return { models: open ? here : here.filter((m) => !isQuiet(m)), quiet: here.filter(isQuiet).length, hit: !fullyOff(p) }
  }
  const leftOf = (harness: string) => leftOut(v.providers, harness, (p, m) => (!q ? true : m ? matches(p, m) : named(p)))
  // the harnesses whose providers are all under Other providers draw their line there, the others with their providers in use
  const usedHarnesses = new Set(used.map((p) => p.harness))
  /** one of the main part's groups: a CLI's unblocked providers (the drawn subset and the ones in use), in the view's order */
  type MainGroup = HarnessGroup<LimitProvider> & { visible: LimitProvider[]; usedVisible: LimitProvider[] }
  /** the main part's groups: each CLI of the unblocked providers, in the view's order (a CLI whose providers are all blocked
   *  is not in the main part — its providers show only in the blocked part; its line for what the lists leave out stays here) */
  const mainPos = new Map(main.map((p, i) => [p.provider, i]))
  const byMainPos = (list: LimitProvider[]) => [...list].sort((a, b) => (mainPos.get(a.provider) ?? list.length) - (mainPos.get(b.provider) ?? list.length))
  const mainGroups = harnessGroups(v.providers)
    .map((g) => {
      const visible = byMainPos(g.list.filter((p) => mainIds.has(p.provider)))
      const usedVisible = visible.filter((p) => !p.idle)
      return { ...g, visible, usedVisible }
    })
    .filter(
      (g) =>
        (g.usedVisible.length > 0 && (g.usedVisible.some((p) => shape(p, false).hit) || leftOf(g.harness).length > 0)) ||
        (g.usedVisible.length === 0 && g.visible.length === 0 && leftOf(g.harness).length > 0),
    )

  /** a CLI's line of what the lists leave out is drawn with its unblocked providers (or, for a CLI that shows no unblocked
   *  provider — fully blocked — here, in the main part, above the blocked part) */
  const leftLine = (g: ReturnType<typeof harnessGroups<LimitProvider>>[number], idleGrid: boolean, className?: string) =>
    idleGrid && usedHarnesses.has(g.harness) ? null : (
      <LeftOut
        name={g.name}
        entries={leftOf(g.harness)}
        open={leftOpen.includes(g.harness)}
        searching={!!q}
        onToggle={() => setLeftOut(leftOpen.includes(g.harness) ? leftOpen.filter((h) => h !== g.harness) : [...leftOpen, g.harness])}
        cap={{ caps: v.caps, open: capOpen, onOpen: setCapOpen, onSaved: () => askNow.current() }}
        phone={phone}
        className={className}
      />
    )
  // Other providers: the unblocked providers nothing uses, drawn under Other providers, with their CLIs' lines
  const idleCount = idle.filter((p) => shape(p, false).hit).length
  /** the idle (unblocked) providers, grouped for the Other providers part: providers the ring draws, and the CLIs whose
   *  line of what the lists leave out is drawn there (not with the providers in use) */
  const idleGroups = harnessGroups(idle)
    .map((g) => ({ ...g, visible: g.list, usedVisible: g.list }))
    .filter((g) => g.usedVisible.some((p) => shape(p, false).hit) || (!usedHarnesses.has(g.harness) && leftOf(g.harness).length > 0))
  const idleShown = idleCount > 0 || idleGroups.length > 0
  const providersShown = main.some((p) => shape(p, false).hit) || blockedPart.some((p) => shape(p, false).hit) || [...new Set(v.providers.map((p) => p.harness))].some((h) => leftOf(h).length > 0)
  // the blocked providers that are drawn: those a search finds or that have something to show (a row that is never a row stays hidden)
  const blockedVisible = blockedPart.filter((p) => shape(p, false).hit)
  /** a CLI's line for its models with no limit: how many, and the button that lists them */
  const quietLine = (harness: string, providers: LimitProvider[], className?: string) => {
    const n = providers.reduce((sum, p) => sum + shape(p, false).quiet, 0)
    if (!n || q) return null
    const open = listed.includes(harness)
    return (
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setListed(open ? listed.filter((h) => h !== harness) : [...listed, harness])}
        className={clsx('press-dim rounded-row px-1.5 py-1 text-left text-fg2 hover:bg-hover coarse:min-h-11', className)}
      >
        {n} {n === 1 ? 'model' : 'models'} with no limit · <span className="font-medium text-accent">{open ? 'Hide' : 'Show'}</span>
      </button>
    )
  }
  /** one provider's card on a phone: its name (the CLI's name in front where the row does not sit under its CLI's heading,
   *  e.g. the blocked part), its cap, its facts, and its models — the ones that can run first */
  const providerCard = (p: LimitProvider, label?: string) => {
    const sh = shape(p, listed.includes(p.harness))
    if (!sh.hit) return null
    return (
      <section key={p.provider} aria-label={p.name} className="rounded-box bg-bg shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
        <div className="flex items-center gap-2 px-4 pt-3 pb-1">
          <h3 className="min-w-0 flex-1 truncate font-medium">{label ?? p.name}</h3>
          {p.local ? <Small>local</Small> : null}
        </div>
        <div className="flex flex-col gap-1 px-4 pb-2">
          <Small className="text-fg2">Max at once</Small>
          <CapCell name={p.name} harness={p.harnessName} pattern={p.provider} atOnce={p.atOnce} caps={v.caps} phone openId={capOpen} onOpen={setCapOpen} onSaved={() => askNow.current()} />
          <ProviderFacts
            byRole={p.byRole}
            tasks={p.tasks}
            held={p.atOnce.held}
            runOuts={p.runOuts}
            usage={{ quota: p.quota, read: p.quotaRead, switch: p.switch }}
            used={p.used}
            period={v.range.words}
            now={now}
          />
        </div>
        {sh.models.map((m) => (
          <div key={m.key} className="flex flex-col gap-1 border-t border-line px-4 py-2">
            <span className="truncate text-fg2">
              {m.label}
              {m.unavailable ? <span className="text-[0.75rem] text-need-fg"> · not on the available list</span> : null}
            </span>
            <CapCell name={m.label} pattern={m.key} atOnce={m.atOnce} caps={v.caps} phone openId={capOpen} onOpen={setCapOpen} onSaved={() => askNow.current()} />
            <ProviderFacts byRole={m.byRole} tasks={m.tasks} held={m.atOnce.held} runOuts={m.runOuts} used={m.used} period={v.range.words} now={now} />
          </div>
        ))}
      </section>
    )
  }
  // a phone's cards, under a heading for each harness that runs several providers
  const providerCards = (groups: MainGroup[], idleGrid = false) =>
    groups.map((g) => (
      <Fragment key={g.harness}>
        {g.single && g.usedVisible.length > 0 ? null : <h3 className="px-1 font-medium text-fg2">{g.name}</h3>}
        {g.usedVisible.map((p) => providerCard(p))}
        {quietLine(g.harness, g.usedVisible, 'px-4!')}
        {leftLine(g, idleGrid, 'px-4!')}
      </Fragment>
    ))
  // the desktop table: a heading row for each harness that runs several providers, its providers and their models under it
  const providerGrid = (label: string, groups: MainGroup[], idleGrid = false) => (
    <table aria-label={label} className="w-full table-fixed border-separate border-spacing-0 text-[0.8125rem]">
      <colgroup>
        <col className="w-[20%]" />
        <col className="w-[16%]" />
        <col className="w-[12%]" />
        <col className="w-[6%]" />
        <col className="w-[11%]" />
        <col className="w-[12%]" />
        <col className="w-[23%]" />
      </colgroup>
      <thead>
        <tr>
          <th scope="col" className="sticky top-0 left-0 z-30 bg-bg pr-4 pb-2 text-left align-bottom font-medium text-fg3">
            Provider · model
          </th>
          {['Max at once', 'Running now', 'Held', 'Out now'].map((t) => (
            <th key={t} scope="col" className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium text-fg3">
              {t}
            </th>
          ))}
          <th scope="col" title={`Requests, tokens and the CLI's own cost estimate in ${v.range.words}`} className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium text-fg3">
            Requests · {v.range.words}
          </th>
          <th scope="col" className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium text-fg3">
            Usage
          </th>
        </tr>
      </thead>
      <tbody>
        {groups.map((g) => {
          const line = quietLine(g.harness, g.usedVisible)
          const left = leftLine(g, idleGrid)
          return (
            <Fragment key={g.harness}>
              {g.single && g.usedVisible.length > 0 ? null : <HarnessRow name={g.name} cols={7} />}
              {g.usedVisible.map((p) => {
                const sh = shape(p, listed.includes(g.harness))
                return sh.hit ? (
                  <ProviderRows
                    key={p.provider}
                    p={p}
                    v={v}
                    nested={!g.single}
                    capOpen={capOpen}
                    setCapOpen={setCapOpen}
                    menu={menu}
                    setMenu={setMenu}
                    hasSubs={hasSubs(p.provider)}
                    onClear={() => setBulk({ kind: 'clear', pattern: p.provider, name: inHarness(p.harnessName, p.name) })}
                    onSaved={() => askNow.current()}
                    models={sh.models}
                    now={now}
                  />
                ) : null
              })}
              {line ? (
                <tr>
                  <td colSpan={7} className={clsx('pb-1', !g.single && 'pl-5')}>
                    {line}
                  </td>
                </tr>
              ) : null}
              {left ? (
                <tr>
                  <td colSpan={7} className={clsx('pb-1', !g.single && 'pl-5')}>
                    {left}
                  </td>
                </tr>
              ) : null}
            </Fragment>
          )
        })}
      </tbody>
    </table>
  )
  return (
    <div className={clsx('flex w-full flex-col gap-5', phone ? 'px-4 pb-6 pt-4' : 'px-6 pt-5 pb-8')}>
      <section aria-label="Machine limits" className="flex flex-col gap-2">
        <div className="flex flex-col">
          <h2 className="font-medium">Machine · {v.machine.name}</h2>
          <Small className="text-pretty">
            How many of this machine's tasks work at once, and when it holds new ones. The numbers beside each value are read now. Everywhere is the default for every machine; this machine's own value
            wins.
          </Small>
        </div>
        <MachineTable table={v.machineTable} label="Machine limits" machine={v.machine.name} phone={phone} />
        <details className="flex flex-col gap-2">
          <summary className="cursor-pointer text-fg2 select-none">Alerts: when this machine's coordinator is told</summary>
          <Small className="text-pretty">Its coordinator hears once when a limit stays past it, and again once it is back under. It only tells: what to do about it is the coordinator's call.</Small>
          <MachineTable table={v.alerts} label="Alerts" machine={v.machine.name} phone={phone} />
        </details>
      </section>

      <section aria-label="Spaces" className="flex flex-col gap-2">
        <div className="flex flex-col">
          <h2 className="font-medium">Spaces</h2>
          <Small className="text-pretty">
            Each space's own limits, listed in queue order. Priority puts a space ahead of the others: while it has a task that can start, no later space starts one, so give it a Max tasks cap to
            leave room. Max tasks is a cap inside the machine's. A column is one provider's or model's sub-limit for each space: its own runs, inside the machine's total for that row. An empty cell
            has none of its own.
          </Small>
        </div>
        {phone ? (
          <div className="flex flex-col gap-3">
            {spaceRows.map((row) => (
              <section key={row.id} aria-label={`Space ${row.name}`} className="rounded-box bg-bg shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble">
                <div className="flex items-center gap-2 px-4 pt-3 pb-1">
                  <h3 className="min-w-0 flex-1 truncate font-medium">{row.name}</h3>
                  <Small>
                    <WorkingHeld working={row.working} held={row.held} />
                  </Small>
                </div>
                <ul className="flex flex-col px-4 pb-2">
                  {(
                    [
                      ['space.priority', 'Priority'],
                      ['space.maxTasks', 'Max tasks'],
                      ['merge.train', 'Merge train'],
                    ] as const
                  ).map(([key, title]) => (
                    <li key={key} className="flex flex-col gap-1 border-t border-line py-2">
                      <Small className="text-fg2">{title}</Small>
                      {key === 'space.priority' ? (
                        <PriorityCell row={row} rows={spaceRows} machine={v.machine.name} phone moving={moving} onMove={(next) => void move(next)} />
                      ) : (
                        <LimitValue title={`${row.name} · ${title}`} cell={row.cells[key]!} machine={v.machine.name} phone />
                      )}
                    </li>
                  ))}
                </ul>
                {patterns.length ? (
                  <ul className="flex flex-col px-4 pt-1 pb-2">
                    {patterns.map((p) => (
                      <li key={p} className="flex flex-col gap-1 border-t border-line py-2">
                        <Small className="text-fg2">{nameOf(v, p)} · at once in this space</Small>
                        <SpaceCapCell name={nameOf(v, p)} pattern={p} space={row} caps={v.caps} total={machineTotal(p)} phone openId={capOpen} onOpen={setCapOpen} onSaved={() => askNow.current()} />
                      </li>
                    ))}
                  </ul>
                ) : null}
              </section>
            ))}
          </div>
        ) : (
          <div className="max-h-[min(70vh,44rem)] max-w-full overflow-auto overscroll-contain">
            <table aria-label="Spaces" className="w-max border-separate border-spacing-0 text-[0.8125rem]">
              <thead>
                <tr>
                  <th scope="col" className="sticky top-0 left-0 z-30 min-w-44 bg-bg pr-4 pb-2 text-left align-bottom font-medium text-fg3">
                    Space
                  </th>
                  <th
                    scope="col"
                    title="Lower numbers start first. While the first space has a task that can start, no later space starts one: cap its Max tasks to leave room. A task marked first in line still goes ahead."
                    className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium whitespace-nowrap text-fg3"
                  >
                    Priority
                  </th>
                  <th scope="col" className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium whitespace-nowrap text-fg3">
                    <span className="inline-flex items-center gap-1">
                      Max tasks
                      <More
                        id="col:space.maxTasks"
                        label="More for Max tasks"
                        menu={menu}
                        setMenu={setMenu}
                        items={spaceColumn('space.maxTasks', 'Max tasks', {
                          label: 'Max tasks of this space working at once',
                          key: 'space.maxTasks',
                          value: 'off',
                          num: { min: 0, max: 200, off: true, limit: true },
                        })}
                      />
                    </span>
                  </th>
                  <th scope="col" className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium whitespace-nowrap text-fg3">
                    <span className="inline-flex items-center gap-1">
                      Merge train
                      <More
                        id="col:merge.train"
                        label="More for Merge train"
                        menu={menu}
                        setMenu={setMenu}
                        items={spaceColumn('merge.train', 'Merge train', { label: 'Merge train', key: 'merge.train', value: 'off', options: ['off', '2', '3', '4', '5', '6', '7', '8'] })}
                      />
                    </span>
                  </th>
                  {patterns.map((p) => (
                    <th key={p} scope="col" className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium whitespace-nowrap text-fg3">
                      <span className="inline-flex items-center gap-1">
                        <span title={p}>{nameOf(v, p)} at once</span>
                        <More
                          id={`col:${p}`}
                          label={`More for ${nameOf(v, p)}`}
                          menu={menu}
                          setMenu={setMenu}
                          items={
                            <>
                              <MenuItem
                                onClick={() => {
                                  setMenu(null)
                                  setBulk({ kind: 'pattern', pattern: p, name: nameOf(v, p) })
                                }}
                              >
                                Set for every space…
                              </MenuItem>
                              {hasSubs(p) ? (
                                <MenuItem
                                  onClick={() => {
                                    setMenu(null)
                                    setBulk({ kind: 'clear', pattern: p, name: nameOf(v, p) })
                                  }}
                                >
                                  Clear every space's sub-limit
                                </MenuItem>
                              ) : null}
                              {!v.spaces.patterns.includes(p) ? <MenuItem onClick={() => removeColumn(p)}>Remove this column</MenuItem> : null}
                            </>
                          }
                        />
                      </span>
                    </th>
                  ))}
                  <th scope="col" className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium text-fg3">
                    <span className="relative inline-flex">
                      <button
                        type="button"
                        aria-haspopup="menu"
                        aria-expanded={picker}
                        onClick={() => setPicker(!picker)}
                        className="press-dim rounded-row px-1.5 py-0.5 font-medium whitespace-nowrap text-accent hover:bg-hover"
                      >
                        + column
                      </button>
                      {picker ? (
                        <Anchored>
                          <Menu label="Add a column" onClose={() => setPicker(false)} className="max-h-96 min-w-64 overflow-y-auto text-left">
                            {v.known
                              .filter((k) => !patterns.includes(k.pattern) && !k.off)
                              .map((k: LimitKnown) => (
                                <MenuItem key={k.pattern} hint={k.kind === 'provider' ? 'provider' : 'model'} onClick={() => addColumn(k.pattern)}>
                                  {k.name}
                                </MenuItem>
                              ))}
                          </Menu>
                        </Anchored>
                      ) : null}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {spaceRows.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className="sticky left-0 z-10 bg-bg pr-4 py-1.5 text-left align-top font-normal">
                      <span className="block max-w-56 truncate text-fg">{row.name}</span>
                      <span className="block text-[0.75rem] text-fg3">
                        <WorkingHeld working={row.working} held={row.held} />
                      </span>
                    </th>
                    <td className="relative py-1.5 pr-3 align-top">
                      <PriorityCell row={row} rows={spaceRows} machine={v.machine.name} phone={false} moving={moving} onMove={(next) => void move(next)} />
                    </td>
                    {(['space.maxTasks', 'merge.train'] as const).map((key) => (
                      <td key={key} className="relative py-1.5 pr-3 align-top">
                        <LimitValue title={`${row.name} · ${key === 'space.maxTasks' ? 'Max tasks' : 'Merge train'}`} cell={row.cells[key]!} machine={v.machine.name} phone={false} />
                      </td>
                    ))}
                    {patterns.map((p) => (
                      <td key={p} className="relative py-1.5 pr-3 align-top">
                        <SpaceCapCell
                          name={nameOf(v, p)}
                          pattern={p}
                          space={row}
                          caps={v.caps}
                          total={machineTotal(p)}
                          phone={false}
                          openId={capOpen}
                          onOpen={setCapOpen}
                          onSaved={() => askNow.current()}
                        />
                      </td>
                    ))}
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {moveError || failed ? (
          <Small role="alert" className="text-need-fg">
            {moveError || failed}
          </Small>
        ) : null}
        <Small className="text-pretty">A space with no number goes by age, after the numbered ones.</Small>
        <Small className="text-pretty">
          Strong: set at that space. Faint: inherited, or none. A sub-limit is written at its space; the machine's total is written at this machine or Everywhere, in the table of the providers below.
        </Small>
      </section>

      <section aria-label="Providers and models" className="flex flex-col gap-2">
        <div className="flex flex-col">
          <h2 className="font-medium">Providers and models</h2>
          <Small className="text-pretty">
            Every provider with a cap, an agent, a run or usage, and its models under it; the others a CLI offers are under Other providers, where a cap can be set before they are used. What a CLI's
            list of available models leaves out is not listed: it is behind that CLI's own line, unless something runs on it. Max at once is the machine's total for the row, set at this machine or
            Everywhere (the sub-limits of the spaces show under it). Usage is each provider's quota as it was read, or an estimate; the run-outs and the rest of what was used are in the{' '}
            <button type="button" onClick={() => setModelsTab('summary')} className="press-dim rounded-row font-medium text-accent hover:underline">
              Summary
            </button>
            .
          </Small>
        </div>
        <PeriodPicker range={v.range} picked={period} phone={phone} onPick={pickPeriod} />
        <QuotaSettings phone={phone} quota={v.quota}>
          <MachineTable table={v.quota} label="Quota switch" machine={v.machine.name} phone={phone} />
        </QuotaSettings>
        <input
          type="search"
          aria-label="Search models"
          placeholder="Search models and providers"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className={clsx(field, 'h-8 w-full max-w-md rounded-full bg-transparent px-3 text-[0.8125rem] phone:h-11 phone:text-base')}
        />
        {q && !providersShown ? <Small className="text-pretty">No provider or model matches “{query.trim()}”.</Small> : null}
        {phone ? (
          <div className="flex flex-col gap-3">
            {providerCards(mainGroups)}
            {idleShown ? (
              <OtherProviders count={idleCount} open>
                <div className="flex flex-col gap-3">{providerCards(idleGroups, true)}</div>
              </OtherProviders>
            ) : null}
            {blockedVisible.length ? (
              <div className="flex flex-col gap-3">
                <h3 className="px-1 font-medium text-fg2">Blocked · 0 allowed</h3>
                {blockedVisible.map((p) => providerCard(p, inHarness(p.harnessName, p.name)))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="max-h-[min(70vh,44rem)] max-w-full overflow-auto overscroll-contain">
            {providerGrid('Providers and models', mainGroups)}
            {idleShown ? (
              <OtherProviders count={idleCount} open>
                {providerGrid('Other providers', idleGroups, true)}
              </OtherProviders>
            ) : null}
            {blockedVisible.length ? (
              <div className="flex flex-col gap-2">
                <h3 id="blocked-part" className="px-1 text-[0.8125rem] font-medium text-fg2">
                  Blocked · 0 allowed
                </h3>
                <table aria-labelledby="blocked-part" className="w-full table-fixed border-separate border-spacing-0 text-[0.8125rem]">
                  <colgroup>
                    <col className="w-[20%]" />
                    <col className="w-[16%]" />
                    <col className="w-[12%]" />
                    <col className="w-[6%]" />
                    <col className="w-[11%]" />
                    <col className="w-[12%]" />
                    <col className="w-[23%]" />
                  </colgroup>
                  <thead>
                    <tr>
                      <th scope="col" className="sticky top-0 left-0 z-30 bg-bg pr-4 pb-2 text-left align-bottom font-medium text-fg3">
                        Provider · model
                      </th>
                      {['Max at once', 'Running now', 'Held', 'Out now'].map((t) => (
                        <th key={t} scope="col" className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium text-fg3">
                          {t}
                        </th>
                      ))}
                      <th
                        scope="col"
                        title={`Requests, tokens and the CLI's own cost estimate in ${v.range.words}`}
                        className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium text-fg3"
                      >
                        Requests · {v.range.words}
                      </th>
                      <th scope="col" className="sticky top-0 z-20 bg-bg px-2 pb-2 text-left align-bottom font-medium text-fg3">
                        Usage
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {blockedVisible.map((p) => {
                      const sh = shape(p, false)
                      return (
                        <ProviderRows
                          key={p.provider}
                          p={p}
                          v={v}
                          nested={false}
                          capOpen={capOpen}
                          setCapOpen={setCapOpen}
                          menu={menu}
                          setMenu={setMenu}
                          hasSubs={hasSubs(p.provider)}
                          onClear={() => setBulk({ kind: 'clear', pattern: p.provider, name: inHarness(p.harnessName, p.name) })}
                          onSaved={() => askNow.current()}
                          models={sh.models}
                          now={now}
                          label={inHarness(p.harnessName, p.name)}
                        />
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        )}
        <Small className="text-pretty">
          Local servers (spark, radeon, avell, dell) have no quota. A cap counts this machine's agents only: a request from another app on the same server is not seen.
        </Small>
      </section>

      <OnTop>
        {bulk?.kind === 'column' ? <SetForSpaces bulk={bulk} rows={spaceRows} caps={v.caps} phone={phone} onClose={() => setBulk(null)} /> : null}
        {bulk?.kind === 'pattern' ? <SetPatternForSpaces pattern={bulk.pattern} name={bulk.name} spaces={inRows(v)} onClose={() => setBulk(null)} /> : null}
        {bulk?.kind === 'clear' ? <ClearSubLimits pattern={bulk.pattern} name={bulk.name} spaces={inRows(v)} onClose={() => setBulk(null)} /> : null}
      </OnTop>
    </div>
  )
}

/** a provider's or a model's facts beside its cap: what runs by role, what is held, whether it is out, and (a provider's) its usage */
function ProviderFacts({
  byRole,
  tasks,
  held,
  runOuts,
  usage,
  used,
  period,
  now,
}: {
  byRole: LimitProvider['byRole']
  tasks?: string[]
  held: number
  runOuts: LimitProvider['runOuts']
  usage?: { quota?: QuotaFigure; read?: QuotaRead; switch?: LimitSwitch }
  /** what the row made in the page's period: its requests, tokens and (where a log gave one) the CLI's own cost estimate */
  used?: SummaryUsage
  /** that period in words, for the line's label */
  period?: string
  now: number
}) {
  const u = used ? usageCell(used) : undefined
  return (
    <dl className="flex flex-col gap-0.5 text-fg2">
      <div className="flex gap-2">
        <dt className="text-fg3">Running now</dt>
        <dd className="tabular-nums">
          <RunningNow byRole={byRole} tasks={tasks} />
        </dd>
      </div>
      <div className="flex gap-2">
        <dt className="text-fg3">Held</dt>
        <dd className="tabular-nums">{held || '—'}</dd>
      </div>
      <div className="flex gap-2">
        <dt className="text-fg3">Out now</dt>
        <dd>{outWords(runOuts)}</dd>
      </div>
      {usage ? (
        <div className="flex gap-2">
          <dt className="text-fg3">Usage</dt>
          <dd className="min-w-0">
            <Usage quota={usage.quota} read={usage.read} now={now} sw={usage.switch} />
          </dd>
        </div>
      ) : null}
      {u ? (
        <div className="flex gap-2">
          <dt className="text-fg3">Requests · {period}</dt>
          <dd className="min-w-0 tabular-nums">
            <span className="block">{u.main}</span>
            {u.sub ? <span className="block text-[0.75rem] text-fg3">{u.sub}</span> : null}
          </dd>
        </div>
      ) : null}
    </dl>
  )
}

/** a provider's row and its models' rows, as the desktop table draws them: the cap (its row's ⋯ clears the spaces' sub-limits),
 *  what runs by role, what is held, whether it is out, and its quota (a provider's only; a details link to Models) */
function ProviderRows({
  p,
  v,
  nested,
  capOpen,
  setCapOpen,
  menu,
  setMenu,
  hasSubs,
  onClear,
  onSaved,
  models,
  now,
  label,
}: {
  p: LimitProvider
  v: LimitsView
  nested: boolean
  capOpen: string | null
  setCapOpen: (id: string | null) => void
  menu: string | null
  setMenu: (m: string | null) => void
  hasSubs: boolean
  onClear: () => void
  onSaved?: () => void
  /** the models listed under the provider: those that show, and the quiet ones where their fold is open */
  models: LimitProvider['models']
  now: number
  /** the row's name in words: the provider's, or the provider named with its CLI (the blocked part, where no harness heading is) */
  label?: string
}) {
  const name = label ?? p.name
  const cells = (
    name: string,
    pattern: string,
    atOnce: LimitProvider['atOnce'],
    byRole: LimitProvider['byRole'],
    tasks: string[] | undefined,
    runOuts: LimitProvider['runOuts'],
    held: number,
    used: SummaryUsage,
    usage?: { quota?: QuotaFigure; read?: QuotaRead; switch?: LimitSwitch },
    clear?: boolean,
    harness?: string,
  ) => (
    <>
      <td className="relative py-1.5 pr-3 align-top">
        <span className="flex items-start gap-1">
          <span className="min-w-0 flex-1">
            <CapCell name={name} harness={harness} pattern={pattern} atOnce={atOnce} caps={v.caps} phone={false} openId={capOpen} onOpen={setCapOpen} onSaved={onSaved} />
          </span>
          {clear ? (
            <More
              id={`prov:${pattern}`}
              label={`More for ${name}`}
              menu={menu}
              setMenu={setMenu}
              items={
                <MenuItem
                  onClick={() => {
                    setMenu(null)
                    onClear()
                  }}
                >
                  Clear every space's sub-limit
                </MenuItem>
              }
            />
          ) : null}
        </span>
      </td>
      <td className="py-1.5 pr-3 align-top text-fg2 tabular-nums">
        <RunningNow byRole={byRole} tasks={tasks} />
      </td>
      <td className="py-1.5 pr-3 align-top text-fg2 tabular-nums">{held || '—'}</td>
      <td className="py-1.5 pr-3 align-top text-fg2">{outWords(runOuts)}</td>
      <td className="py-1.5 pr-3 align-top">
        <UsageCell u={used} />
      </td>
      <td className="py-1.5 pr-3 align-top text-fg2 tabular-nums">{usage ? <Usage quota={usage.quota} read={usage.read} now={now} sw={usage.switch} /> : '—'}</td>
    </>
  )
  return (
    <>
      <tr>
        <th scope="row" className={clsx('sticky left-0 z-10 bg-bg pr-4 py-1.5 text-left align-top font-normal', nested && 'pl-5')}>
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="truncate font-medium text-fg" title={name}>
              {name}
            </span>
            {p.local ? <span className="shrink-0 text-[0.75rem] text-fg3">local</span> : null}
          </span>
        </th>
        {cells(p.name, p.provider, p.atOnce, p.byRole, p.tasks, p.runOuts, p.atOnce.held, p.used, { quota: p.quota, read: p.quotaRead, switch: p.switch }, hasSubs, p.harnessName)}
      </tr>
      {models.map((m) => (
        <tr key={m.key}>
          <th scope="row" className={clsx('sticky left-0 z-10 bg-bg py-1 pr-4 text-left align-top font-normal', nested ? 'pl-10' : 'pl-6')}>
            <span className="block truncate text-fg2" title={m.key}>
              {m.label}
              {m.unavailable ? <span className="text-[0.75rem] text-need-fg"> · not on the available list</span> : null}
            </span>
          </th>
          {cells(m.label, m.key, m.atOnce, m.byRole, m.tasks, m.runOuts, m.atOnce.held, m.used)}
        </tr>
      ))}
    </>
  )
}

/** Set for every space…, for Max tasks or Merge train: each space's own, or Everywhere with the spaces reset to it. Asked
 *  once the writes are through (the waiting-tasks question) */
function SetForSpaces({ bulk, rows, caps, phone, onClose }: { bulk: Extract<Bulk, { kind: 'column' }>; rows: LimitSpaceRow[]; caps: Caps; phone: boolean; onClose: () => void }) {
  const [draft, setDraft] = useState(bulk.row.value)
  const [mode, setMode] = useState<'each' | 'all'>('each')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async () => {
    setBusy(true)
    setError('')
    const failed: string[] = []
    if (mode === 'each') {
      for (const r of rows) {
        const res = await write(caps.spaces.find((s) => s.key === r.key)?.place ?? r.id, bulk.key, draft, true)
        if (!res.ok) failed.push(`${r.name}: ${res.error}`)
      }
    } else {
      const res = await write('all', bulk.key, draft, true)
      if (!res.ok) failed.push(`Everywhere: ${res.error}`)
      else for (const r of rows) await write(r.id, bulk.key, null, true)
    }
    // one read for the whole bulk, not one for each setting it wrote
    asked()
    setBusy(false)
    if (failed.length) setError(failed.join(' '))
    else onClose()
  }
  return (
    <Dialog
      title={`Set ${bulk.title} for every space`}
      onCancel={onClose}
      buttons={
        <Primary autoFocus disabled={busy || !rows.length} onClick={run}>
          {busy ? 'Setting…' : `Set for ${rows.length} ${rows.length === 1 ? 'space' : 'spaces'}`}
        </Primary>
      }
    >
      <div className="flex flex-col gap-3">
        <Editor phone={phone} controls={[{ ...bulk.row, value: draft }]} reset={false} onSet={(_, x) => setDraft(x)} onReset={() => undefined} />
        <fieldset className="flex flex-col gap-1.5">
          <legend className="sr-only">How to set it</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="limit-mode" checked={mode === 'each'} onChange={() => setMode('each')} className="mt-1" />
            <span>Each space's own: written at each space, replacing its value.</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="limit-mode" checked={mode === 'all'} onChange={() => setMode('all')} className="mt-1" />
            <span>Everywhere, and reset the spaces to it: each space loses its own value, so every space reads Everywhere's.</span>
          </label>
        </fieldset>
        <Small className="text-pretty">
          {mode === 'each' ? 'Each space gets this value at its own level.' : 'Everywhere gets this value. Each space and this machine lose their own, and what they set there is lost.'}
        </Small>
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}

/** Set for every space…, for one provider's or model's sub-limit: the same number at each space, inside the machine's total;
 *  the spaces' other entries stay as they are */
function SetPatternForSpaces({ pattern, name, spaces, onClose }: { pattern: string; name: string; spaces: Caps['spaces']; onClose: () => void }) {
  // the three choices (LimitChoice): no cap takes the entry out of each space, blocked (0) or a number sets it
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ok = draft !== '' && (draft === 'off' || limitValue('limit', draft, 200) !== '' || draft === '0')
  const run = async () => {
    setBusy(true)
    setError('')
    const failed: string[] = []
    const max = draft === 'off' ? undefined : Number(draft)
    for (const s of spaces) {
      const r = await write(s.place, CAP_KEY, withEntry(s.text, pattern, max) || null, true)
      if (!r.ok) failed.push(`${s.name}: ${r.error}`)
    }
    asked()
    setBusy(false)
    if (failed.length) setError(failed.join(' '))
    else onClose()
  }
  return (
    <Dialog
      title={`${name} at once: every space`}
      onCancel={onClose}
      buttons={
        <Primary autoFocus disabled={busy || !ok || !spaces.length} onClick={run}>
          {busy ? 'Setting…' : `Set for ${spaces.length} ${spaces.length === 1 ? 'space' : 'spaces'}`}
        </Primary>
      }
    >
      <div className="flex flex-col gap-3">
        <LimitChoice label={`Most ${name} at once in each space`} value={draft} max={200} zero="Blocked · 0 allowed" onChange={(v) => setDraft(v)} />
        <Small className="text-pretty">
          Each space's sub-limit for {name} becomes this choice: no cap takes its own out, blocked (0) starts none of {name} there, a number caps it inside the machine's total. Its other entries stay
          as they are.
        </Small>
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}

/** Clear every space's sub-limit: a provider's or a model's entry taken out of each space's own text (the machine's total stays) */
function ClearSubLimits({ pattern, name, spaces, onClose }: { pattern: string; name: string; spaces: Caps['spaces']; onClose: () => void }) {
  const hit = spaces.filter((s) => entriesOf(s.text).some((e) => e.pattern === pattern))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async () => {
    setBusy(true)
    setError('')
    const failed: string[] = []
    for (const s of hit) {
      const r = await write(s.place, CAP_KEY, withEntry(s.text, pattern, undefined) || null, true)
      if (!r.ok) failed.push(`${s.name}: ${r.error}`)
    }
    asked()
    setBusy(false)
    if (failed.length) setError(failed.join(' '))
    else onClose()
  }
  return (
    <Dialog
      title={`Clear ${name}'s sub-limit in every space`}
      onCancel={onClose}
      buttons={
        <Primary autoFocus disabled={busy || !hit.length} onClick={run}>
          {busy ? 'Clearing…' : `Clear in ${hit.length} ${hit.length === 1 ? 'space' : 'spaces'}`}
        </Primary>
      }
    >
      <div className="flex flex-col gap-2">
        <p>
          {hit.map((s) => s.name).join(', ')} {hit.length === 1 ? 'has' : 'have'} a sub-limit of its own for {name}. Each goes back to the machine's total for it, when there is one.
        </p>
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}
