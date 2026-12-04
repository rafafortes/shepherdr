// Settings → Models → Available models (models-available.ts): which models each CLI offers on this machine. One line per CLI
// ("Claude Code · 3 of 4 available"), closed; a CLI opens to a search box, All and None, and a checkbox per model over its
// whole list (offered and left out), grouped by provider where its ids carry one. A model some slot, cap or run still names
// is marked, and can be unchecked all the same. A change writes the CLI's `<cli>.models` at this machine through the same
// setting action Settings uses: the checked models as a list, `all` when every one is, and `none` when nothing is checked (the
// CLI then offers no model at all, its own default included, and the open CLI says so and what still names it). "Move blocked
// models here" turns the models with a 0 in the caps (and a CLI blocked whole) into models left out of their lists, or a CLI
// set to none, after a preview, and only when asked.
import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import type { AvailableCli, AvailableModel, AvailableMove, ModelsAvailable } from '@shared/types.ts'
import { countWords, listText } from '@shared/available-models.ts'
import { act, useSnap } from './kernel.ts'
import { Dialog } from './rowmenu.tsx'
import { openPage, Refused } from './settings-parts.tsx'
import { DownIcon, Ghost, NextIcon, Primary, Small, ic } from './ui.tsx'
import { UnblockMark } from './Unblock.tsx'

type Result = { ok?: boolean; error?: string; move?: AvailableMove }
const failed = (e: Error): Result => ({ ok: false, error: e.message })

/** the models grouped by provider, in the order the CLI lists them (one group, with no name, where ids carry none) */
function groupsOf(models: AvailableModel[]): { provider?: string; models: AvailableModel[] }[] {
  const out: { provider?: string; models: AvailableModel[] }[] = []
  for (const m of models) {
    const g = out.find((x) => x.provider === m.provider)
    if (g) g.models.push(m)
    else out.push({ provider: m.provider, models: [m] })
  }
  return out
}

/** the Settings page where a CLI's patterns are written as text: OpenCode has a page of its own */
const patternsPage = (c: AvailableCli) => (c.kind === 'opencode' ? 'OpenCode' : 'Available models')

export default function AvailableModels({ phone }: { phone: boolean }) {
  const snap = useSnap()
  const [data, setData] = useState<ModelsAvailable | null>(null)
  const [open, setOpen] = useState<string[]>([])
  const [query, setQuery] = useState<Record<string, string>>({})
  // what is shown as ticked until the next read has the write (a click is not waited for)
  const [shown, setShown] = useState<Record<string, Set<string>>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [move, setMove] = useState(false)
  // a model's Unblock wrote a cap: the lists are read again now, not only at the next snapshot
  const [reads, setReads] = useState(0)
  const again = () => setReads((n) => n + 1)
  const [note, setNote] = useState('')
  const writing = useRef(0)
  // every change of Settings is a new snapshot: the lists are read again
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new snapshot asks for the lists again, though the read itself does not use it
  useEffect(() => {
    let live = true
    act({ type: 'models-available' })
      .then((r) => {
        if (!live) return
        setData(r as ModelsAvailable)
        if (!writing.current) setShown({})
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [snap, reads])
  if (!data) return null
  const toggleOpen = (kind: string) => setOpen((o) => (o.includes(kind) ? o.filter((k) => k !== kind) : [...o, kind]))
  const tickedOf = (c: AvailableCli): Set<string> => shown[c.kind] ?? new Set(c.models.filter((m) => m.available).map((m) => m.id))
  /** write a CLI's list as text, and show these models as ticked until the next read has it (none: the CLI offers no model) */
  const write = async (c: AvailableCli, text: string, ticked?: Set<string>) => {
    setErrors((e) => ({ ...e, [c.kind]: '' }))
    if (ticked) setShown((s) => ({ ...s, [c.kind]: ticked }))
    writing.current++
    const r = (await act({ type: 'setting', key: c.key, value: text, place: data.place }).catch(failed)) as Result
    writing.current--
    if (!r?.ok) {
      setErrors((e) => ({ ...e, [c.kind]: r?.error ?? "That didn't go through." }))
      setShown((s) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== c.kind)))
    }
  }
  /** the list written for these ticked models: all of them, what is ticked, or none when nothing is (saved at once) */
  const change = (c: AvailableCli, ticked: Set<string>) => write(c, listText(c.models, ticked), ticked)
  const moveCount = data.move.entries.length
  return (
    <section aria-label="Available models" className="flex w-full flex-col gap-2 pt-2">
      <h3 className="font-medium">Available models</h3>
      <Small className="text-pretty">
        Which models each CLI offers on this machine. A model left out leaves the pickers, the Summary and Limits, and no new agent starts on it; a run on it goes on, and it still shows where it is
        set, runs or has a cap. Check none of a CLI's models and it offers no model at all, its own default included.
        {moveCount ? ` ${moveCount} ${moveCount === 1 ? 'entry' : 'entries'} in Most at once per model or provider ${moveCount === 1 ? 'is' : 'are'} at 0.` : ''}
      </Small>
      {moveCount ? (
        <div>
          <Ghost
            onClick={() => {
              setNote('')
              setMove(true)
            }}
            className="text-accent"
          >
            Move blocked models here…
          </Ghost>
        </div>
      ) : null}
      {note ? (
        <Small role="status" className="text-pretty">
          {note}
        </Small>
      ) : null}
      <ul className="flex flex-col">
        {data.clis.map((c) => (
          <li key={c.kind} className={clsx('flex flex-col not-first:border-t not-first:border-line')}>
            <CliBlock
              c={c}
              phone={phone}
              open={open.includes(c.kind)}
              onToggle={() => toggleOpen(c.kind)}
              ticked={tickedOf(c)}
              onChange={(next) => void change(c, next)}
              onWrite={(text) => void write(c, text)}
              query={query[c.kind] ?? ''}
              onQuery={(q) => setQuery((x) => ({ ...x, [c.kind]: q }))}
              error={errors[c.kind] ?? ''}
              page={() => openPage(patternsPage(c), data.place)}
              onUnblocked={again}
            />
          </li>
        ))}
      </ul>
      {move ? (
        <MoveBlocked
          plan={data.move}
          onClose={() => setMove(false)}
          onMoved={(m) => {
            setMove(false)
            setNote(movedWords(m))
          }}
        />
      ) : null}
    </section>
  )
}

/** one CLI: its line, and when it is open its search, All and None, and its models by provider */
function CliBlock({
  c,
  phone,
  open,
  onToggle,
  ticked,
  onChange,
  onWrite,
  query,
  onQuery,
  error,
  page,
  onUnblocked,
}: {
  c: AvailableCli
  phone: boolean
  open: boolean
  onToggle: () => void
  ticked: Set<string>
  onChange: (next: Set<string>) => void
  /** write the CLI's list as text (a CLI that has listed no models has nothing to tick: it is offered no model, or every one, as text) */
  onWrite: (text: string) => void
  query: string
  onQuery: (q: string) => void
  error: string
  page: () => void
  /** a model's Unblock wrote a cap: the lists are read again */
  onUnblocked: () => void
}) {
  const words = query.trim().toLowerCase()
  const match = (m: AvailableModel) => !words || `${m.label} ${m.id}`.toLowerCase().includes(words)
  const shownModels = c.models.filter(match)
  // nothing ticked: the CLI offers no model (what a click shows before the next read has it)
  const none = c.models.length ? !c.models.some((m) => ticked.has(m.id)) : !!c.none
  const summary = countWords(
    c.models.map((m) => ({ available: ticked.has(m.id) })),
    none,
  )
  const panel = `available-${c.kind}`
  /** tick or untick these models (the search's matches, a provider's) */
  const set = (list: AvailableModel[], on: boolean) => {
    const next = new Set(ticked)
    for (const m of list) {
      if (on) next.add(m.id)
      else next.delete(m.id)
    }
    onChange(next)
  }
  const flip = (m: AvailableModel) => set([m], !ticked.has(m.id))
  return (
    <>
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={onToggle} className="press flex min-h-11 w-full min-w-0 items-center gap-2 text-left">
        {open ? <DownIcon className={clsx(ic, 'text-fg3')} /> : <NextIcon className={clsx(ic, 'text-fg3')} />}
        <span className="min-w-0 shrink-0 font-medium">{c.name}</span>
        <span className="min-w-0 flex-1 truncate text-right text-fg2 tabular-nums">{summary}</span>
      </button>
      {open ? (
        <div id={panel} className="flex flex-col gap-2 pb-3 pl-6">
          {c.models.length ? (
            <>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
                <input
                  type="search"
                  aria-label={`Search ${c.name} models`}
                  placeholder="Search…"
                  autoComplete="off"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => onQuery(e.target.value)}
                  className="min-w-0 flex-1 basis-36 rounded-row bg-well px-2 py-2 outline-none phone:text-[1rem]"
                />
                <Ghost onClick={() => set(shownModels, true)} aria-label={words ? `All ${c.name} models shown` : `All ${c.name} models`}>
                  {words ? 'All shown' : 'All'}
                </Ghost>
                <Ghost onClick={() => set(shownModels, false)} aria-label={words ? `None of the ${c.name} models shown` : `None of the ${c.name} models`}>
                  {words ? 'None shown' : 'None'}
                </Ghost>
              </div>
              {c.unmatched ? (
                <Small className="text-pretty text-need-fg!">
                  {c.key} ({c.text}) matches none of these models, so every one is offered. Check the ones you want, or write patterns that match.
                </Small>
              ) : null}
              {none ? <NoModels c={c} /> : null}
              {error ? <Refused text={error} /> : null}
              {shownModels.length ? (
                groupsOf(shownModels).map((g) => (
                  <Group
                    key={g.provider ?? ''}
                    name={c.name}
                    provider={g.provider}
                    models={g.models}
                    total={c.models.filter((m) => m.provider === g.provider)}
                    ticked={ticked}
                    set={set}
                    flip={flip}
                    phone={phone}
                    onUnblocked={onUnblocked}
                  />
                ))
              ) : (
                <Small>No model matches.</Small>
              )}
              <Small className="text-pretty">
                Written as {c.key}
                {c.from === 'all' ? ' (set Everywhere; saving here sets this machine)' : ''}: {c.text}.{' '}
                <button type="button" onClick={page} className="press-dim rounded-row font-medium text-accent hover:underline">
                  Write patterns
                </button>
                {c.accounts?.length ? ` Also used by ${c.accounts.join(', ')}.` : ''}
              </Small>
            </>
          ) : (
            <>
              <Small className="text-pretty">{c.name} has not listed its models yet.</Small>
              {none ? <NoModels c={c} /> : null}
              {error ? <Refused text={error} /> : null}
              <div>
                <Ghost onClick={() => onWrite(none ? 'all' : 'none')} className="text-accent">
                  {none ? `Offer every ${c.name} model again` : `Offer no ${c.name} model`}
                </Ghost>
              </div>
            </>
          )}
        </div>
      ) : null}
    </>
  )
}

/** what a CLI set to offer no model means, and what still names it (its slots, the agents running on it) */
function NoModels({ c }: { c: AvailableCli }) {
  return (
    <div role="status" aria-label={`${c.name} offers no model`} className="flex flex-col gap-1 rounded-row bg-well px-2 py-2">
      <Small className="text-pretty text-fg">
        {c.name} offers no model on this machine, its own default included: no new agent starts on it, and it leaves the pickers, the Summary and Limits & usage. An agent already running on it goes
        on.
      </Small>
      {c.pointing.length ? (
        <Small className="text-pretty text-need-fg!">
          Still named by {c.pointing.join('; ')}. Those entries are skipped, and the next entry of their chain takes their place; the Summary warns about each one.
        </Small>
      ) : (
        <Small className="text-pretty">Nothing names it now.</Small>
      )}
    </div>
  )
}

/** a provider's models (or all of a CLI's, where ids carry no provider), with its own count, All and None */
function Group({
  name,
  provider,
  models,
  total,
  ticked,
  set,
  flip,
  phone,
  onUnblocked,
}: {
  name: string
  provider?: string
  models: AvailableModel[]
  total: AvailableModel[]
  ticked: Set<string>
  set: (list: AvailableModel[], on: boolean) => void
  flip: (m: AvailableModel) => void
  phone: boolean
  /** a model's Unblock wrote a cap: the list is read again, as after any setting */
  onUnblocked: () => void
}) {
  const on = total.filter((m) => ticked.has(m.id)).length
  return (
    <fieldset className="flex min-w-0 flex-col">
      <legend className="sr-only">{provider ? `${name} · ${provider}` : `${name} models`}</legend>
      {provider ? (
        <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-2 gap-y-1 coarse:min-h-11 phone:min-h-11">
          <span className="min-w-0 break-all text-[0.8125rem] font-medium text-fg2">
            {provider}{' '}
            <span className="font-normal text-fg3 tabular-nums">
              {on} of {total.length}
            </span>
          </span>
          <span className="flex items-center gap-1.5">
            <Ghost onClick={() => set(models, true)} aria-label={`All ${provider} models`}>
              All
            </Ghost>
            <Ghost onClick={() => set(models, false)} aria-label={`None of the ${provider} models`}>
              None
            </Ghost>
          </span>
        </div>
      ) : null}
      <ul className="flex flex-col">
        {models.map((m) => (
          <li key={m.id}>
            <label className={clsx('flex items-start gap-3 py-1.5', phone ? 'min-h-11' : 'min-h-8')}>
              <input type="checkbox" checked={ticked.has(m.id)} onChange={() => flip(m)} aria-label={m.label} className="mt-0.5 size-4 shrink-0 coarse:size-5 phone:size-5" />
              <span className="flex min-w-0 flex-col">
                <span className="min-w-0 break-all" title={m.id}>
                  {m.label}
                </span>
                {m.label !== m.id && !m.label.includes(m.id) ? <Small className="break-all">{m.id}</Small> : null}
                {m.used.length ? (
                  <Small className="text-pretty text-fg2" title={m.used.join(' · ')}>
                    {ticked.has(m.id) ? 'In use' : 'Still in use, left out'}: {m.used.join(' · ')}
                  </Small>
                ) : null}
              </span>
            </label>
            {/* a model a 0 in the caps blocks: said here, where its list is, and unblocked from here */}
            {m.block ? (
              <div data-blocked-row={m.block.key} className="flex flex-wrap items-center gap-x-2 pb-1.5 pl-7">
                <Small className="text-pretty">{m.block.blocked}.</Small>
                <UnblockMark info={m.block} caps={m.block.caps} phone={phone} onSaved={onUnblocked} words="Unblock" />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </fieldset>
  )
}

/** what a move did, in one line */
function movedWords(m: AvailableMove): string {
  const none = m.clis.filter((c) => c.text === 'none')
  const listed = m.clis.filter((c) => c.text !== 'none')
  const models = listed.reduce((n, c) => n + c.models.length, 0)
  const parts = [
    ...(listed.length ? [`${models} ${models === 1 ? 'model' : 'models'} left out of ${listed.length === 1 ? 'its list' : 'their lists'}`] : []),
    ...(none.length ? [`${none.map((c) => c.name).join(' and ')} set to offer no model`] : []),
    `${m.entries.length} ${m.entries.length === 1 ? 'entry' : 'entries'} taken out of the caps`,
  ]
  return `Moved: ${parts.join(', ')}.`
}

/** the preview of "Move blocked models here" (the counts per CLI and the entries that go), and the move once confirmed */
function MoveBlocked({ plan, onClose, onMoved }: { plan: AvailableMove; onClose: () => void; onMoved: (m: AvailableMove) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const gone = plan.entries.filter((e) => !e.label)
  const already = plan.entries.filter((e) => e.label && !e.whole && !plan.clis.some((c) => c.kind === e.kind && c.models.some((m) => m.label === e.label)))
  const run = async () => {
    setBusy(true)
    setError('')
    const r = (await act({ type: 'models-move-blocked', apply: true }).catch(failed)) as Result
    setBusy(false)
    if (r?.ok && r.move) onMoved(r.move)
    else setError(r?.error ?? "That didn't go through.")
  }
  return (
    <Dialog
      title="Move blocked models here"
      onCancel={onClose}
      buttons={
        <Primary autoFocus disabled={busy || !plan.entries.length} onClick={run}>
          {busy ? 'Moving…' : 'Move'}
        </Primary>
      }
    >
      <div className="flex max-h-[55vh] flex-col gap-3 overflow-y-auto overscroll-contain">
        <p className="text-pretty">
          A model with a 0 in Most at once per model or provider (this machine's or Everywhere's) becomes unavailable in its CLI's list, and that 0 goes. A 0 on a model no CLI lists any more goes too.
          A CLI blocked whole, by a 0 of its own (Codex) or a 0 on every one of its models, is set to offer no model, its own default included. Nothing else changes: every other provider's entry,
          every cap above 0 and each space's own entries stay, and running agents keep running.
        </p>
        <ul className="flex flex-col gap-2">
          {plan.clis.map((c) => (
            <li key={c.kind} className="flex flex-col">
              <span className="font-medium">
                {c.text === 'none' ? `${c.name} offers no model from then on` : `${c.name}: ${c.models.length} ${c.models.length === 1 ? 'model becomes' : 'models become'} unavailable`}
              </span>
              <details>
                <summary className="cursor-pointer text-fg2 select-none">
                  {c.entries} {c.entries === 1 ? 'entry goes' : 'entries go'}:{' '}
                  {c.text === 'none' ? `${c.models.length} ${c.models.length === 1 ? 'model' : 'models'} become unavailable` : 'the models'}
                </summary>
                <ul className="flex flex-col gap-0.5 pt-1 pl-4">
                  {c.models.map((m) => (
                    <li key={m.id} className="break-all text-fg2">
                      {m.label}
                    </li>
                  ))}
                  {plan.entries
                    .filter((e) => e.kind === c.kind && e.whole)
                    .map((e) => (
                      <li key={`${e.level}:${e.pattern}`} className="break-all text-fg2">
                        {e.pattern} ({e.level === 'all' ? 'Everywhere' : 'this machine'}): the whole CLI
                      </li>
                    ))}
                </ul>
              </details>
            </li>
          ))}
          {already.length ? (
            <li className="text-fg2">
              {already.length} {already.length === 1 ? 'entry names a model' : 'entries name models'} its CLI's list leaves out already: only{' '}
              {already.length === 1 ? 'that entry goes' : 'those entries go'}.
            </li>
          ) : null}
          {gone.length ? (
            <li className="flex flex-col">
              <span className="font-medium">
                {gone.length} {gone.length === 1 ? 'entry names' : 'entries name'} a model no CLI lists any more
              </span>
              <details>
                <summary className="cursor-pointer text-fg2 select-none">The entries</summary>
                <ul className="flex flex-col gap-0.5 pt-1 pl-4">
                  {gone.map((e) => (
                    <li key={`${e.level}:${e.pattern}`} className="break-all text-fg2">
                      {e.pattern} ({e.level === 'all' ? 'Everywhere' : 'this machine'})
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ) : null}
          {plan.skipped.map((c) => (
            <li key={c.kind} className="text-fg2">
              {c.name} is blocked whole, but {c.accounts.join(', ')} follow its list and none would block them too, so it is left as it is.
            </li>
          ))}
          {plan.fallback?.length ? <li className="text-pretty text-need-fg">This machine's own caps are left empty, so Everywhere's apply here from then on: {plan.fallback.join(', ')}.</li> : null}
        </ul>
        <Small className="text-pretty">
          {plan.entries.length} {plan.entries.length === 1 ? 'entry goes' : 'entries go'} in all
          {plan.untouched ? `; ${plan.untouched} other 0 ${plan.untouched === 1 ? 'entry stays' : 'entries stay'}` : ''}.
        </Small>
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}
