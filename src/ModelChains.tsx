// Settings → Models, the chains. A role's whole chain is one cell (its steps in order, strong where the level sets a key and
// faint where it inherits it), and its editor opens from the cell: one entry per line, each with its Agent, Model and
// Effort, a handle to drag it and a menu that moves, inserts above, removes. Under the line, the chain's own actions: add a
// backup, reset the whole chain, make it the default. Also here, the line that folds the spaces that set nothing, and the
// two dialogs that write across levels in one save: "Make this the default" and "Replace a model…". chain-view.ts keeps the
// words and the rules; ModelsPage.tsx writes.

import { patternWords } from '@shared/harness.ts'
import { BLOCKED, blockIn, capFor, levelText, type MaxEntry, parseMaxAtOnce } from '@shared/model-caps.ts'
import { levelChainOf } from '@shared/priority-keys.ts'
import type { ChainDefaultPlan, ChainDefaultResult, ChainRole, MatrixChain, MatrixRow, MatrixSlot, ModelReplaceResult, ModelsMatrix, UnblockInfo } from '@shared/types.ts'
import clsx from 'clsx'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { askWaitingMany } from './apply-waiting.tsx'
import { CapEditor, type CapsText } from './CapCell.tsx'
import { Pop } from './cell-pop.tsx'
import { aboveOf, controlsOf, foldWords, followsNormal, isOn, listedSlots, markWords, ownsChain, pickable, quotaMarkTitle, sourceOf, type Target, withValues, writesOf } from './chain-view.ts'
import { press } from './drag.ts'
import { act } from './kernel.ts'
import { Dialog } from './rowmenu.tsx'
import { Control, Pick, Refused, shown } from './settings-parts.tsx'
import { CopyIcon, DeleteIcon, DownIcon, Ghost, GripIcon, ic, Menu, MenuItem, MoreIcon, PlusIcon, Primary, Small, UpIcon } from './ui.tsx'

/** a dragged entry lifts; the line marks the position it will take */
const dragged = 'data-dragging:z-10 data-dragging:bg-bg data-dragging:shadow-menu'
const dropBefore = 'data-[drop-over=before]:shadow-[inset_0_2px_0_var(--focus)]'
const SHORT = ['Agent', 'Model', 'Effort']

/** a part of a step: strong where its level sets it, faint where it reads it from above */
function Part({ on, children }: { on: boolean; children: ReactNode }) {
  return <span className={on ? 'font-medium text-fg' : 'text-fg3'}>{children}</span>
}

/** the label of the cap column and of the phone's cap row, as Limits & usage names the setting */
const CAP_LABEL = 'Max at once'

/** the entries one level's text holds, none when it cannot be read (the server refused it, so none of it is kept) */
const entriesOf = (text: string): MaxEntry[] => {
  const p = parseMaxAtOnce(text)
  return p.ok ? p.entries : []
}

/** one entry's cap at a row, in words. The levels that bind the row: Everywhere's own entries on its row, this machine's
 *  (Everywhere's while it sets none) on the machine's row, and a space's own stacked on them on its spaces — read most
 *  specific first for the value shown; the block reads the machine's first, as models-matrix says on the step's mark. The
 *  entries hold lowercase patterns, as parseMaxAtOnce writes them.
 *
 *  `machineBound` says the shown value is set outside this space's own entry (a machine row never has one): there the
 *  editor opens at "This machine", or its save would write a space sub-limit under the very cap it shows. */
function capView(caps: CapsText, row: MatrixRow, pattern: string): { words: string; title: string; key: string; blocked: boolean; empty?: true; machineBound?: boolean } {
  const k = pattern.toLowerCase()
  const machine = entriesOf(levelText('machine', { all: caps.all, machine: caps.machine, space: '' }))
  const own = row.kind === 'space' ? entriesOf(caps.spaces.find((s) => s.place === row.id)?.text ?? '') : []
  const at = (scope: 'machine' | 'space') => (scope === 'space' ? (caps.spaces.find((s) => s.place === row.id)?.name ?? 'this space') : caps.machine.trim() ? 'this machine' : 'Everywhere')
  // blocked: the words only — SHE-215's inline Unblock beside its name stays that model's one way out of the 0, never two
  // competing ones, so the cap cell here is not a control while a 0 binds it
  const block = blockIn(machine, own, k)
  if (block) return { key: k, blocked: true, words: BLOCKED, title: `Blocked: ${patternWords(block.entry.pattern)}=0, set ${at(block.scope)}.` }
  const byOwn = capFor(own, k)
  const wider = capFor(machine, k)
  let found = byOwn ?? wider
  // the editor opens on the entry that binds (the Limits page's CapEditor does the same), not always on the model key: a
  // provider-level entry (`pi.spark=2`) caps every model under it, and changing it there edits where that cap is set, never
  // a model key nothing else holds. With no entry yet the model key itself is the pattern to write.
  if (!found) return { key: k, blocked: false, words: 'no cap', title: 'No cap for this model yet. Click to set one.', empty: true, machineBound: false }
  // a space's own entry sits under the machine's total and both apply to every run there: what binds is the lower of the
  // two, so that is the value shown; the other is said in the title when they differ, never left to be found by guessing
  if (byOwn && wider && wider.max < byOwn.max) found = wider
  const holder = patternWords(found.pattern)
  // the level that entry is set at, and whether it is a space row's binding entry from outside its own: there the editor
  // opens at "This machine", or its save would write a space sub-limit under a cap the cell shows binds from elsewhere
  const where = at(!byOwn || found !== byOwn ? 'machine' : 'space')
  const machineBound = row.kind === 'space' && found !== byOwn
  // the other level's entry, when it also holds this model at another number: "This machine's total (4) also applies."
  const other = found === byOwn ? wider : byOwn
  const also = other && other.max !== found.max ? ` ${patternWords(other.pattern)}=${other.max} at ${at(found === byOwn ? 'machine' : 'space')} also applies.` : ''
  // its own key: the number; a broader entry holding it: said in words, so the value's source shows (`2 · pi · spark`)
  return found.pattern === k
    ? { key: found.pattern, blocked: false, words: `${found.max}`, title: `Its cap: ${holder}=${found.max}, set ${where}.${also} Click to change.`, machineBound }
    : { key: found.pattern, blocked: false, words: `${found.max} · ${holder}`, title: `Held by ${holder}=${found.max}, set ${where}.${also} Click to set its own.`, machineBound }
}

/** one entry's cap cell: the blocked words as text (the row's Unblock is its control), else the value's words as a button
 *  that opens this entry's CapEditor — which the row draws under it, because a popover would be painted under the editor
 *  the cell already has open */
function CapButton({ view, label, open, onToggle }: { view: ReturnType<typeof capView>; label: string; open: boolean; onToggle: () => void }) {
  return view.blocked ? (
    <span data-cap={view.key} data-blocked className="block max-w-full truncate rounded-row px-1.5 py-0.5 text-left tabular-nums font-medium text-need-fg" title={view.title}>
      {view.words}
    </span>
  ) : (
    <button
      type="button"
      data-cap={view.key}
      aria-expanded={open}
      aria-label={`Max at once for ${label}: ${view.words}`}
      title={view.title}
      onClick={onToggle}
      className={`press-dim block max-w-full truncate rounded-row px-1.5 py-0.5 text-left tabular-nums hover:bg-hover aria-expanded:bg-sel${view.empty ? ' text-fg3' : ''}`}
    >
      {view.words}
    </button>
  )
}

/** a chain's steps as an ordered list: a faint number (1 is the primary) hangs in the margin, so a step that wraps is told
 *  from the next one, and its lines wrap inside the cell, so ten backups never widen the table. A step blocked by a 0 in the
 *  caps says so as a control: `unblock`: its Unblock, opened where it shows (the cell's own mark is not a link) */
export function ChainSteps({ chain, label, unblock }: { chain: MatrixChain; label: string; unblock?: (info: UnblockInfo) => ReactNode }) {
  return (
    <ol aria-label={label} className="flex list-decimal flex-col gap-0.5 pl-5 marker:text-[0.75rem] marker:text-fg3 marker:tabular-nums">
      {chain.steps.length ? (
        chain.steps.map((st) => (
          <li key={st.slot} data-step={st.slot} className="wrap-anywhere phone:text-[0.875rem]/5">
            <Part on={st.set.cli}>{st.cli}</Part>
            {st.model ? (
              <>
                <span className="text-fg3"> · </span>
                <Part on={st.set.model}>{st.model}</Part>
              </>
            ) : null}
            {st.effort ? (
              <>
                <span className="text-fg3"> · </span>
                <Part on={st.set.effort}>{st.effort}</Part>
              </>
            ) : null}
            {st.mark?.blocked && unblock ? (
              <span data-mark={st.mark.why} className="text-need-fg">
                {' '}
                · {unblock(st.mark.blocked)}
              </span>
            ) : st.mark ? (
              <span data-mark={st.mark.why} title={quotaMarkTitle(st.mark)} className="text-need-fg">
                {' '}
                · {markWords(st.mark)}
              </span>
            ) : null}
          </li>
        ))
      ) : (
        <li className="list-none text-fg3">off</li>
      )}
    </ol>
  )
}

/** a role's cell for one level: the whole chain on one button that opens its editor, where the rest of it comes from said
 *  once under it, or that it is the same as the level above, with the reset. The editor (children) opens beside it on a
 *  desktop, under it on a phone */
export function ChainCell({
  m,
  row,
  role,
  title,
  phone,
  open,
  onOpen,
  onClose,
  onReset,
  unblock,
  children,
}: {
  m: ModelsMatrix
  row: MatrixRow
  role: ChainRole
  title: string
  phone: boolean
  open: boolean
  onOpen: () => void
  onClose: () => void
  onReset: () => void
  /** the Unblock a blocked step shows (its own control, above the cell's opening button) */
  unblock?: (info: UnblockInfo) => ReactNode
  children: ReactNode
}) {
  const chain = row.chains[role] as MatrixChain
  // a priority's chain that sets none: its words are Same as Normal, strong only where this row says it itself
  const normal = followsNormal(row, role)
  const owns = ownsChain(m, row, role)
  // a priority's own chain at a row is taken back with one Reset, the whole chain, to what the level above gives (at Everywhere:
  // Same as Normal); a Routing chain has it only where it is the very chain the level above gives (`same`)
  const reset = !!levelChainOf(role) && owns
  const note = chain.same || normal ? '' : sourceOf(m, row, chain)
  const resetButton = (to: string) => (
    <button type="button" aria-label={`Reset ${row.name} · ${title} to ${to}`} onClick={onReset} className="press-dim rounded-row font-medium text-accent hover:underline">
      Reset
    </button>
  )
  // the list is the cell's words; the button that opens the editor is stretched over it, so the list stays a list
  const button = (
    <div data-cell={`${row.id}|${role}`} className={clsx('relative rounded-row', phone ? 'min-h-11 py-2' : 'px-1.5 py-0.5 hover:bg-hover has-aria-expanded:bg-sel')}>
      {normal ? (
        <span data-normal className={owns ? 'font-medium text-fg' : 'text-fg3'}>
          Same as Normal
        </span>
      ) : (
        <ChainSteps chain={chain} label={`${row.name} · ${title}`} {...(unblock ? { unblock } : {})} />
      )}
      <button type="button" aria-label={`Edit ${row.name} · ${title}`} aria-haspopup="dialog" aria-expanded={open} onClick={onOpen} className="press-dim absolute inset-0 rounded-row" />
    </div>
  )
  const small = clsx('flex flex-wrap items-center gap-x-1.5 text-fg3', phone ? 'pb-1 text-[0.8125rem]' : 'px-1.5 text-[0.75rem]')
  const notes = (
    <>
      {note ? <span className={clsx('block text-fg3 italic', phone ? 'pb-1 text-[0.8125rem]' : 'px-1.5 text-[0.75rem]')}>{note}</span> : null}
      {chain.same ? (
        <span className={small}>
          Same as {aboveOf(m, row)}.{resetButton('inherited')}
        </span>
      ) : reset ? (
        <span className={small}>{resetButton(row.kind === 'all' ? 'Same as Normal' : 'inherited')}</span>
      ) : null}
    </>
  )
  if (phone)
    return (
      <div className="flex flex-col">
        {button}
        {notes}
        {open ? children : null}
      </div>
    )
  return (
    <div className="relative flex flex-col items-start gap-0.5">
      {button}
      {notes}
      {open ? (
        <Pop label="Edit this chain" onClose={onClose}>
          {children}
        </Pop>
      ) : null}
    </div>
  )
}

/** what the editor asks of the page: every write goes through it, so the page can ask about the waiting tasks after it */
export interface ChainApi {
  set: (row: MatrixRow, slot: MatrixSlot, key: string, value: string) => void
  /** the entries in their new order (their slot numbers), and the position one left and the one it took */
  move: (row: MatrixRow, role: ChainRole, order: number[], from: number, to: number) => void
  insert: (row: MatrixRow, role: ChainRole, at: number) => void
  remove: (row: MatrixRow, role: ChainRole, at: number) => void
  reset: (row: MatrixRow, role: ChainRole) => void
  add: (row: MatrixRow, role: ChainRole) => void
  everyone: (slot: MatrixSlot) => void
  makeDefault: (row: MatrixRow, role: ChainRole) => void
}

/** a role's chain as an editor: one entry to a line, Primary first. `order`: the entries (slot numbers) in the order a move is
 *  being written in, shown until the server has it; `focus`: the entry a warning named */
export function ChainEditor({
  m,
  row,
  role,
  phone,
  order,
  focus,
  error,
  api,
  unblock,
  onCapsChanged,
}: {
  m: ModelsMatrix
  row: MatrixRow
  role: ChainRole
  phone: boolean
  order?: number[]
  focus?: string
  error?: string
  api: ChainApi
  /** a blocked entry's Unblock, which the editor's own line shows too (the control there is the mark itself) */
  unblock?: (info: UnblockInfo) => ReactNode
  /** a cap changed in an entry's editor: the page reads its view again, so the value shown goes at once */
  onCapsChanged?: () => void
}) {
  const [menu, setMenu] = useState<number | null>(null)
  // the entry whose cap editor is open (one at a time), keyed by its id: `null` or an entry's id closes it
  const [capOpen, setCapOpen] = useState<string | null>(null)
  const listed = listedSlots(m, row, role)
  const entries = order && order.length === listed.length ? order.map((n) => listed.find((x) => x.n === n) ?? listed[0]) : listed
  const busy = entries !== listed
  const all = m.slots.filter((x) => x.role === role)
  const title = `${row.name} · ${listed[0].title}`
  // a priority that follows Normal has its Agent alone: no backup is added or inserted until it names a CLI
  const follows = followsNormal(row, role)
  const full = follows || all.every((x) => isOn(row, x.cli))
  const on = listed.filter((x) => isOn(row, x.cli)).length
  const owns = ownsChain(m, row, role)
  const ids = entries.map((x) => `${row.id}|${x.id}`)
  useEffect(() => {
    if (focus) document.querySelector(`[data-chain="${CSS.escape(`${row.id}|${focus}`)}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [focus, row.id])
  return (
    // widened so Agent, Model, Effort and Max at once all fit (SHE-217): a phone still gets the sheet's full width
    <div className={clsx('flex flex-col gap-2', phone ? 'pt-1 pb-3' : 'w-[32rem] max-w-[calc(100vw-3rem)] p-1.5')}>
      <Small className="text-pretty font-medium">{title}</Small>
      <ul aria-label={`${title} chain`} aria-busy={busy} className="flex flex-col gap-1">
        {entries.map((entry, p) => {
          const slot = listed[p]
          const name = slot.name
          const t: Target = { slot: entry }
          // (a priority's Agent that is Same as Normal has no model or effort of its own to pick)
          const rows = controlsOf(m, row, t)
            .slice(0, follows ? 1 : 3)
            .map((c, i) => ({ ...c, label: `${name} ${SHORT[i].toLowerCase()}` }))
          const off = !isOn(row, entry.cli)
          const step = row.chains[role]?.steps.find((s) => s.slot === entry.id)
          // the model this entry runs (its cap key), or none: no step (off, or a priority that follows Normal), and no
          // picked model either — the server names it `…/unknown` until one is set, or when its CLI offers no list at all
          const capKey = step && !step.key.endsWith('/unknown') ? step.key : undefined
          const capW = capKey ? capView(m.caps, row, capKey) : undefined
          // the space this row's entries write at (undefined off a space row: the editor opens at this machine)
          const spaceKey = row.kind === 'space' ? m.caps.spaces.find((s) => s.place === row.id)?.key : undefined
          const label = `${row.name} · ${listed[0].title} · ${name}`
          const shift = (to: number) => {
            const next = entries.map((x) => x.n)
            const [one] = next.splice(p, 1)
            next.splice(to, 0, one)
            setMenu(null)
            api.move(row, role, next, p, to)
          }
          return (
            <li
              key={entry.id}
              data-chain={ids[p]}
              aria-current={focus === entry.id ? 'step' : undefined}
              className={clsx('flex flex-col gap-1 rounded-row px-1.5 py-1', dragged, dropBefore, focus === entry.id && 'bg-sel', busy && 'pointer-events-none opacity-60')}
              onPointerDown={
                busy
                  ? undefined
                  : (e) => {
                      if (!(e.target as HTMLElement).closest('[data-grip]')) return
                      press(e, {
                        id: ids[p],
                        siblings: ids,
                        level: 'chain',
                        drop: (next) => {
                          const moved = next.map((x) => Number(x.slice(x.lastIndexOf('.') + 1)))
                          api.move(row, role, moved, p, moved.indexOf(entry.n))
                        },
                      })
                    }
              }
            >
              <div className="flex items-center gap-1.5">
                <span data-grip className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 select-none">
                  <GripIcon aria-hidden="true" className={clsx(ic, 'text-fg3')} />
                  <span className="shrink-0 font-medium">{name}</span>
                  {off ? <span className="text-fg3">off</span> : null}
                  {step?.mark?.blocked && unblock ? (
                    // the mark is the control: the entry's own Unblock, opened here
                    unblock(step.mark.blocked)
                  ) : step?.mark ? (
                    <span title={quotaMarkTitle(step.mark)} className="min-w-0 truncate text-need-fg">
                      {markWords(step.mark)}
                    </span>
                  ) : null}
                </span>
                <span className="relative inline-flex shrink-0">
                  <button
                    type="button"
                    aria-label={`Chain actions for ${label}`}
                    aria-haspopup="menu"
                    aria-expanded={menu === p}
                    onClick={() => setMenu(menu === p ? null : p)}
                    className="press-dim grid size-6 place-items-center rounded-full text-fg3 hover:bg-sel hover:text-fg aria-expanded:bg-sel aria-expanded:text-fg coarse:size-8 phone:size-8"
                  >
                    <MoreIcon className={ic} />
                  </button>
                  {menu === p ? (
                    <Menu label={label} onClose={() => setMenu(null)} className="absolute top-full right-0 z-20 mt-1 min-w-52 text-left">
                      <MenuItem icon={<UpIcon className={ic} />} disabled={p === 0} className="disabled:pointer-events-none disabled:text-fg3" onClick={() => shift(p - 1)}>
                        Move up
                      </MenuItem>
                      <MenuItem icon={<DownIcon className={ic} />} disabled={p === entries.length - 1} className="disabled:pointer-events-none disabled:text-fg3" onClick={() => shift(p + 1)}>
                        Move down
                      </MenuItem>
                      <MenuItem
                        icon={<PlusIcon className={ic} />}
                        disabled={full || off}
                        className="disabled:pointer-events-none disabled:text-fg3"
                        onClick={() => {
                          setMenu(null)
                          api.insert(row, role, p)
                        }}
                      >
                        Insert above
                      </MenuItem>
                      <MenuItem
                        icon={<DeleteIcon className={ic} />}
                        disabled={off || (on < 2 && role !== 'advisor')}
                        className="disabled:pointer-events-none disabled:text-fg3"
                        onClick={() => {
                          setMenu(null)
                          api.remove(row, role, p)
                        }}
                      >
                        Remove
                      </MenuItem>
                      <MenuItem
                        icon={<CopyIcon className={ic} />}
                        onClick={() => {
                          setMenu(null)
                          api.everyone(slot)
                        }}
                      >
                        Set for every space…
                      </MenuItem>
                    </Menu>
                  ) : null}
                </span>
              </div>
              {phone ? (
                <dl className="flex flex-col">
                  {rows.map((c, i) => (
                    <div key={c.key} className="flex min-h-11 items-center justify-between gap-3">
                      <dt className="shrink-0 text-fg2">{SHORT[i]}</dt>
                      <dd className="flex max-w-[65%] min-w-0 justify-end">
                        <Control row={c} phone set={(v) => api.set(row, entry, c.key, v)} edit={() => undefined} />
                      </dd>
                    </div>
                  ))}
                  {capW ? (
                    <div className="flex min-h-11 items-center justify-between gap-3">
                      <dt className="shrink-0 text-fg2">{CAP_LABEL}</dt>
                      <dd className="flex max-w-[65%] min-w-0 justify-end">
                        <CapButton view={capW} label={label} open={capOpen === entry.id} onToggle={() => setCapOpen(capOpen === entry.id ? null : entry.id)} />
                      </dd>
                    </div>
                  ) : null}
                </dl>
              ) : (
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,0.9fr)_auto] gap-x-2">
                  {rows.map((c, i) => (
                    <div key={c.key} className="flex min-w-0 flex-col items-start gap-0.5">
                      <span className="text-[0.75rem] text-fg3">{SHORT[i]}</span>
                      <Control row={c} phone={false} set={(v) => api.set(row, entry, c.key, v)} edit={() => undefined} />
                    </div>
                  ))}
                  <div className="flex min-w-0 flex-col items-start gap-0.5">
                    <span className="text-[0.75rem] text-fg3">{CAP_LABEL}</span>
                    {capW ? <CapButton view={capW} label={label} open={capOpen === entry.id} onToggle={() => setCapOpen(capOpen === entry.id ? null : entry.id)} /> : null}
                  </div>
                </div>
              )}
              {capW && !capW.blocked && capOpen === entry.id ? (
                // the same editor Limits & usage opens (the same three choices, the same write), drawn here because a
                // popover would be painted under this editor's own; its scope selector says where the value is set from.
                // Keyed by the entry it binds, so changing that entry's model while it is open remounts it with the new
                // model's draft rather than saving the old number at the new model. It opens at the level the shown value
                // is set at: a space row whose machine or provider entry binds opens at "This machine" (a save there
                // would otherwise write a space sub-limit under the very cap it shows), and only a space row whose own
                // entry binds opens at that space, as the Limits page's does.
                <div className="pt-1">
                  <CapEditor
                    key={capW.key}
                    name={capW.key}
                    pattern={capW.key}
                    caps={m.caps}
                    phone={phone}
                    space={capW.machineBound ? undefined : spaceKey}
                    onClose={() => setCapOpen(null)}
                    onSaved={onCapsChanged}
                  />
                </div>
              ) : null}
            </li>
          )
        })}
      </ul>
      {error ? <Refused text={error} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        {full ? null : (
          <Ghost onClick={() => api.add(row, role)} className="text-accent">
            Add a backup
          </Ghost>
        )}
        {owns ? (
          <Ghost onClick={() => api.reset(row, role)} className="text-accent">
            {levelChainOf(role) && row.kind === 'all' ? 'Reset to Same as Normal' : 'Reset to inherited'}
          </Ghost>
        ) : null}
        {row.kind === 'all' ? null : (
          <Ghost onClick={() => api.makeDefault(row, role)} className="text-accent">
            Make this the default…
          </Ghost>
        )}
      </div>
    </div>
  )
}

/** the "N spaces follow Everywhere: a, b" line: the spaces that set nothing fold into it, and it opens them as rows */
export function FoldLine({ above, names, open, onToggle, className }: { above: string; names: string[]; open: boolean; onToggle: () => void; className?: string }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className={clsx('press-dim flex w-full items-center gap-2 rounded-row px-1.5 py-2 text-left text-fg2 hover:bg-hover coarse:min-h-11 phone:min-h-11', className)}
    >
      <span className="min-w-0 flex-1 text-pretty wrap-anywhere">{foldWords(names.length, above, names)}</span>
      <DownIcon aria-hidden="true" className={clsx(ic, 'text-fg3 transition-transform', open && 'rotate-180')} />
    </button>
  )
}

/** what a level reads afterwards, in words: Everywhere's chain, the machine's under it, or its own */
function readsWords(r: ChainDefaultPlan['reads'][number], machine: string): string {
  return `${r.from === 'everywhere' ? "Everywhere's" : r.from === 'machine' ? `${machine}'s` : 'its own'} chain`
}

/** what the dialog's boxes ask the server for: the checked levels that set a chain of their own lose it, and the unchecked ones
 *  keep what they run now; before the first plan names the levels, every level that sets one */
export const askedOf = (levels: ChainDefaultPlan['levels'], picked: string[] | null): { reset: string[] | 'all'; keep?: string[] } =>
  picked === null
    ? { reset: 'all' }
    : {
        reset: levels.filter((x) => x.own && picked.includes(x.id)).map((x) => x.id),
        keep: levels.filter((x) => !picked.includes(x.id)).map((x) => x.id),
      }

/** "Make this the default": the chain a level reads for one role, written at Everywhere in one save, with a checkbox per
 *  level (this machine and each space), all checked. A checked level runs the default: the chain of its own, where it sets
 *  one, is removed. An unchecked level goes on running what it runs now: it keeps its own chain, and one that only follows
 *  has the chain it runs now written as its own. The preview is the server's own plan for the boxes as they are; Apply writes
 *  that plan */
export function MakeDefault({ row, role, title, onClose }: { row: MatrixRow; role: ChainRole; title: string; onClose: () => void }) {
  const [res, setRes] = useState<ChainDefaultResult | null>(null)
  // the levels that take the default: none known until the first plan names every level (all of them, checked)
  const [picked, setPicked] = useState<string[] | null>(null)
  const [levels, setLevels] = useState<ChainDefaultPlan['levels']>([])
  // the plan of the first look is for exactly the levels it then checks: it is not asked for again
  const known = useRef(false)
  const [pending, setPending] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // the levels as the first plan named them, for the request built before the next render has them
  const levelsNow = useRef<ChainDefaultPlan['levels']>([])
  useEffect(() => {
    if (known.current) {
      known.current = false
      return
    }
    let live = true
    // the plan shown stays until the next one arrives, so the dialog does not jump with every checkbox; Apply waits for it
    setPending(true)
    act({ type: 'chain-default', role, place: row.id, ...askedOf(levelsNow.current, picked) })
      .then((r) => {
        if (!live) return
        const got = r as ChainDefaultResult
        setRes(got)
        setPending(false)
        if (picked === null && got.plan) {
          known.current = true
          levelsNow.current = got.plan.levels
          setLevels(got.plan.levels)
          setPicked(got.plan.levels.map((x) => x.id))
        }
      })
      .catch((e: Error) => {
        if (!live) return
        setRes({ ok: false, error: e.message })
        setPending(false)
      })
    return () => {
      live = false
    }
  }, [role, row.id, picked])
  const plan = res?.plan
  const flip = (id: string) => setPicked((p) => ((p ?? []).includes(id) ? (p ?? []).filter((x) => x !== id) : [...(p ?? []), id]))
  const machine = plan?.reads.find((r) => r.id.startsWith('m:'))?.name ?? 'this machine'
  // (a level left unchecked that reads the machine's chain keeps what it runs: nothing to warn about)
  const under = plan?.reads.filter((r) => r.from === 'machine' && (picked ?? []).includes(r.id)) ?? []
  const nobody = !!plan && !plan.reads.some((r) => r.from === 'everywhere')
  // the same words can name two steps: each is told apart by how many of them came before it
  const seen = new Map<string, number>()
  const steps = (plan?.chain ?? []).map((words) => {
    const n = (seen.get(words) ?? 0) + 1
    seen.set(words, n)
    return { words, key: `${words}#${n}` }
  })
  const run = async () => {
    setBusy(true)
    setError('')
    const r = (await act({ type: 'chain-default', role, place: row.id, apply: true, ...askedOf(levelsNow.current, picked) }).catch((e: Error) => ({
      ok: false,
      error: e.message,
    }))) as ChainDefaultResult
    setBusy(false)
    if (!r.ok) return setError(r.error ?? "That didn't go through.")
    onClose()
    void askWaitingMany(r.plan?.writes ?? plan?.writes ?? [])
  }
  const count = picked?.length ?? 0
  return (
    <Dialog
      title={`Make ${row.name}'s ${title} chain the default`}
      onCancel={onClose}
      buttons={
        <Primary autoFocus disabled={!plan || pending || busy} onClick={run}>
          {busy ? 'Writing…' : count ? `Make it the default for ${count} ${count === 1 ? 'level' : 'levels'}` : 'Make it the default'}
        </Primary>
      }
    >
      <div className="flex flex-col gap-2.5">
        {!res ? <p>Working out what changes…</p> : null}
        {res && !res.ok ? <Refused text={res.error ?? "That can't be done."} /> : null}
        {plan ? (
          <>
            <p>Everywhere will run {plan.title} on this chain, one write:</p>
            <ol aria-label="The chain" className="flex list-decimal flex-col gap-0.5 pl-5 text-fg">
              {steps.map((x) => (
                <li key={x.key}>{x.words}</li>
              ))}
            </ol>
          </>
        ) : null}
        {levels.length ? (
          <fieldset className="flex flex-col gap-1.5" aria-describedby="default-levels-note">
            <legend className="pb-1 text-pretty" id="default-levels-note">
              Which levels run it. A checked level reads the default, and a {title} chain of its own is removed; unchecked, it keeps the chain it runs now.
            </legend>
            {levels.length > 1 ? (
              <div className="flex gap-3">
                <button type="button" onClick={() => setPicked(levels.map((x) => x.id))} className="press-dim rounded-row font-medium text-accent hover:underline">
                  Select all
                </button>
                <button type="button" onClick={() => setPicked([])} className="press-dim rounded-row font-medium text-accent hover:underline">
                  Select none
                </button>
              </div>
            ) : null}
            <ul aria-label="Levels" className="flex flex-col gap-2">
              {levels.map((o) => {
                const on = (picked ?? []).includes(o.id)
                const read = plan?.reads.find((r) => r.id === o.id)
                // a checked level that reads the machine's chain, not the default, is said in the warning colour
                const viaMachine = on && read?.from === 'machine'
                const pinned = !on && !!plan?.pinned.some((x) => x.id === o.id)
                const runs = o.chain.join(' → ') || 'off'
                return (
                  <li key={o.id} data-level={o.id} className="flex flex-col gap-0.5">
                    <label className="flex min-h-9 items-center gap-2 coarse:min-h-11">
                      <input type="checkbox" checked={on} onChange={() => flip(o.id)} className="size-4 coarse:size-5" />
                      <span className="font-medium text-fg">{o.name}</span>
                    </label>
                    <span className="pl-6 text-[0.8125rem] text-pretty wrap-anywhere text-fg2">
                      {on
                        ? o.own
                          ? `Runs now: ${runs}. Its own chain is removed.`
                          : 'Sets no chain of its own.'
                        : pinned
                          ? `Keeps what it runs now, written as its own chain: ${runs}.`
                          : o.own
                            ? `Keeps its own: ${runs}.`
                            : 'Keeps what it runs now.'}
                      {read ? (
                        <span className={viaMachine ? 'text-need-fg' : undefined}>
                          {' '}
                          {on ? 'Will read' : 'Reads'} {readsWords(read, machine)}
                          {viaMachine ? `, not the default: ${machine} keeps its own` : ''}.
                        </span>
                      ) : null}
                    </span>
                  </li>
                )
              })}
            </ul>
          </fieldset>
        ) : null}
        {plan && nobody ? (
          <p role="alert" className="text-pretty text-need-fg">
            No level will read this default: every level keeps a chain of its own, so only Everywhere changes. Check the levels that should run it.
          </p>
        ) : null}
        {plan && under.length ? (
          <p role="alert" className="text-pretty text-need-fg">
            {under.map((r) => r.name).join(', ')} will read {machine}'s chain, not the new default, because {machine} keeps its own.
          </p>
        ) : null}
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}

/** "Replace a model…": every slot that sets a model itself takes another one instead, at its own level, in one save. Pick the
 *  model to replace among the ones slots name, then what takes its place; the preview lists every slot that changes */
export function ReplaceModel({ m, onClose }: { m: ModelsMatrix; onClose: () => void }) {
  const base = m.slots[0]
  const t: Target = { slot: base }
  const clis = base.clis.filter((c) => pickable(m, c))
  const [named, setNamed] = useState<ModelReplaceResult | null>(null)
  const [from, setFrom] = useState('')
  const [draft, setDraft] = useState<MatrixRow>(() => withValues(m.rows[0], [[base.cli, clis[0] ?? 'default']]))
  const [effort, setEffort] = useState('keep')
  const [res, setRes] = useState<ModelReplaceResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const controls = controlsOf(m, draft, t)
  const levels = controls[2].options ?? []
  const picked = levels.includes(effort) ? effort : 'keep'
  const label = (n: { label: string; slots: number }) => `${n.label} · ${n.slots} ${n.slots === 1 ? 'slot' : 'slots'}`
  const source = named?.named.find((n) => label(n) === from) ?? named?.named[0]
  const [agent, model] = controls.map((c) => c.value)
  const modelId = controls[1].ids?.[model] ?? model
  useEffect(() => {
    let live = true
    act({ type: 'models-replace' })
      .then((r) => live && setNamed(r as ModelReplaceResult))
      .catch((e: Error) => live && setNamed({ ok: false, error: e.message, named: [] }))
    return () => {
      live = false
    }
  }, [])
  // the preview is read again as anything it is made of changes
  useEffect(() => {
    if (!source) return
    let live = true
    setRes(null)
    act({ type: 'models-replace', from: { agent: source.agent, model: source.model }, to: { agent, model: modelId, ...(picked === 'keep' ? {} : { effort: picked }) } })
      .then((r) => live && setRes(r as ModelReplaceResult))
      .catch((e: Error) => live && setRes({ ok: false, error: e.message, named: [] }))
    return () => {
      live = false
    }
  }, [source, agent, modelId, picked])
  const plan = res?.plan
  const set = (key: string, value: string) => setDraft((d) => withValues(d, writesOf(m, d, t, key, value)))
  const run = async () => {
    if (!source) return
    setBusy(true)
    setError('')
    const r = (await act({
      type: 'models-replace',
      from: { agent: source.agent, model: source.model },
      to: { agent, model: modelId, ...(picked === 'keep' ? {} : { effort: picked }) },
      apply: true,
    }).catch((e: Error) => ({ ok: false, error: e.message, named: [] }))) as ModelReplaceResult
    setBusy(false)
    if (!r.ok) return setError(r.error ?? "That didn't go through.")
    onClose()
    void askWaitingMany(r.plan?.writes ?? plan?.writes ?? [])
  }
  return (
    <Dialog
      title="Replace a model"
      onCancel={onClose}
      buttons={
        <Primary autoFocus disabled={!plan || busy} onClick={run}>
          {busy ? 'Replacing…' : plan ? `Replace in ${plan.slots.length} ${plan.slots.length === 1 ? 'slot' : 'slots'}` : 'Replace'}
        </Primary>
      }
    >
      <div className="flex flex-col gap-3">
        {!named ? <p>Reading what slots set…</p> : null}
        {named && !named.named.length ? <p>No slot sets a model of its own, so there is nothing to replace.</p> : null}
        {source && named ? (
          <>
            <div className="flex min-h-9 items-center justify-between gap-3">
              <span className="shrink-0 text-fg2">Replace</span>
              <Pick label="Model to replace" value={label(source)} options={named.named.map(label)} ordered show={(v) => v} onPick={setFrom} />
            </div>
            <p className="text-fg2">with</p>
            <dl className="flex flex-col gap-1.5">
              {controls.slice(0, 2).map((c) => (
                <div key={c.key} className="flex min-h-9 items-center justify-between gap-3">
                  <dt className="shrink-0 text-fg2">{c.label === 'Agent' ? 'Agent' : 'Model'}</dt>
                  <dd className="flex max-w-[65%] min-w-0 justify-end">
                    <Control row={{ ...c, label: `Replacement ${c.label === 'Agent' ? 'agent' : 'model'}` }} phone={false} set={(v) => set(c.key, v)} edit={() => undefined} />
                  </dd>
                </div>
              ))}
              <div className="flex min-h-9 items-center justify-between gap-3">
                <dt className="shrink-0 text-fg2">Effort</dt>
                <dd className="flex max-w-[65%] min-w-0 justify-end">
                  <Pick label="Replacement effort" value={picked} options={['keep', ...levels]} ordered show={(v) => (v === 'keep' ? "Each slot's own" : shown(v))} onPick={setEffort} />
                </dd>
              </div>
            </dl>
            {res && !res.ok ? <Refused text={res.error ?? "That can't be done."} /> : null}
            {plan ? (
              <ul aria-label="Slots that change" className="flex max-h-48 flex-col gap-1 overflow-y-auto overscroll-contain text-[0.8125rem]">
                {plan.slots.map((s) => (
                  <li key={`${s.place}|${s.role}|${s.position}`} className="text-pretty wrap-anywhere">
                    <span className="font-medium text-fg">
                      {s.level} · {s.title} · {s.position}
                    </span>
                    : {s.was} → {s.becomes}
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}
