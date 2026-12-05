// Settings → Models → Policy: the model policy (models.policy). It proposes changes to the tasks' chain and changes nothing by
// itself. Off, the page says so and still lists what was applied; suggest, it lists the chains by group (a whole chain each, applied
// in one go) above the proposals, each proposal with the chain it leaves and the positions that differ from the chain now marked, and
// the human applies, dismisses or undoes each one. The mode is written where the view says models.policy is read (modeLevel:
// Everywhere, or this machine when it sets the mode itself), so a write always reaches the mode this machine follows. Every answer of
// the policy is the view it leaves, shown as it is. A phone gets the same content in one column.
import { type ChainEntry, type ModelPolicyView, POLICY_KEY, type PolicyApplied, type PolicyGroup, type PolicyMode, type Proposal, type ProposalKind } from '@shared/model-policy.ts'
import type { Action } from '@shared/types.ts'
import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { act, useSnap } from './kernel.ts'
import { Refused } from './settings-parts.tsx'
import { Empty, Ghost, Primary, Small, Tab, Tabs } from './ui.tsx'

/** the words of each kind of proposal, as its chip says them */
const KINDS: Record<ProposalKind, string> = { retire: 'Retire', reserve: 'Reserve', demote: 'Demote', lower: 'Lower', raise: 'Raise', admit: 'Admit', reorder: 'Reorder' }
/** the two modes the page offers, and their words */
const MODES: [PolicyMode, string][] = [
  ['off', 'Off'],
  ['suggest', 'Suggest'],
]
/** the applied changes the page lists, the newest first: an undo reaches further back than this, the list does not */
const APPLIED_SHOWN = 10
/** a card's look: a proposal, a group and an applied change share it */
const CARD = 'flex flex-col gap-1.5 rounded-box bg-bg px-3 py-2.5 shadow-[inset_0_0_0_1px_var(--line)] dark:bg-bubble'
/** a kind's chip */
const CHIP = 'self-start rounded-full bg-sel px-1.5 text-[0.6875rem] leading-4 whitespace-nowrap text-fg'

/** a chain entry in words: its CLI, then its model (a default model is named so, not by its id) */
const entryWords = (e: ChainEntry) => `${e.cli} · ${e.model === 'default' ? 'its default model' : e.model}`
/** whether a position of a proposed chain reads differently from the chain now: its CLI, its model or its effort */
const differs = (was: ChainEntry | undefined, next: ChainEntry) => !was || was.cli !== next.cli || was.model !== next.model || was.effort !== next.effort
/** a moment on the screen, written the way the Limits page writes one */
const when = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
/** the words of a cap a proposal or a group writes: from the number it replaces when it replaces one */
const capWords = (c: { key: string; cap: number; from?: number }) => (c.from === undefined ? `Cap: ${c.key} = ${c.cap}` : `Cap: ${c.key} from ${c.from} to ${c.cap}`)
/** the words of a list a proposal or a group adds a model to */
const allowWords = (a: { kind: string; model: string }) => `Adds ${a.model} to ${a.kind}.models`

/** an on position of a chain: its entry, its place in the chain, and whether it reads differently from the chain now */
interface OnPosition {
  e: ChainEntry
  i: number
  changed: boolean
}
/** the on positions of a chain, in order: an off position holds no model, so it has nothing to name and is not listed */
const onPositions = (chain: ChainEntry[], current: ChainEntry[]): OnPosition[] => chain.flatMap((e, i) => (e.cli === 'off' ? [] : [{ e, i, changed: differs(current[i], e) }]))

export default function PolicyPage({ phone }: { phone: boolean }) {
  const snap = useSnap()
  const [view, setView] = useState<ModelPolicyView | null>(null)
  // one answer at a time: while one runs, every proposal, group and undo is off, so two answers never race for the view
  const [busy, setBusy] = useState(false)
  // a refusal, by the key of the card or row it came from (a group's or a proposal's id, an applied change's key)
  const [refused, setRefused] = useState<Record<string, string>>({})
  const [modeRefusal, setModeRefusal] = useState('')
  // every new snapshot asks for the policy again: a setting changed elsewhere, a task that ended and changed the plan
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new snapshot asks for the policy again, though the read itself does not use it
  useEffect(() => {
    let live = true
    act({ type: 'model-policy' })
      .then((r) => live && setView(r as ModelPolicyView))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [snap])
  /** the mode, written at the level the view says models.policy is read from, then the view read again */
  const choose = async (next: PolicyMode) => {
    if (!view) return
    setModeRefusal('')
    const place = view.modeLevel === 'machine' ? `m:${snap?.host}` : 'all'
    const r = (await act({ type: 'setting', key: POLICY_KEY, value: next, place }).catch((e: Error) => ({ ok: false, error: e.message }))) as {
      ok?: boolean
      error?: string
    }
    if (!r?.ok) {
      setModeRefusal(r?.error ?? "That didn't go through.")
      return
    }
    const fresh = (await act({ type: 'model-policy' }).catch(() => undefined)) as ModelPolicyView | undefined
    if (fresh) setView(fresh)
  }
  /** a proposal's or a group's answer, or an undo: the view it leaves is shown when it held, its refusal under the card or row when not */
  const answer = async (key: string, req: Action) => {
    setBusy(true)
    setRefused((x) => ({ ...x, [key]: '' }))
    const r = (await act(req).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; error?: string; policy?: ModelPolicyView }
    setBusy(false)
    if (r?.ok && r.policy) {
      setView(r.policy)
    } else {
      setRefused((x) => ({ ...x, [key]: r?.error ?? "That didn't go through." }))
    }
  }
  if (!view) return <Empty>Reading the policy…</Empty>
  const applied = [...view.applied].reverse().slice(0, APPLIED_SHOWN)
  return (
    <div data-policy className={clsx('flex w-full flex-col gap-4 pt-5', phone ? 'px-4 pb-6' : 'px-6 pb-8')}>
      <p className={clsx('max-w-[720px] text-pretty text-fg2', phone ? 'text-[0.9375rem]' : 'text-[0.8125rem]')}>
        The policy proposes changes to the tasks' chain: free models first, then local and mid-tier ones, top-tier models kept for review and coordination. Nothing changes until you apply a proposal.
      </p>
      <div className="flex flex-col items-start gap-2">
        <Tabs label="Mode">
          {MODES.map(([value, words]) => (
            <Tab key={value} on={view.mode === value} className="phone:min-h-11" onClick={() => void choose(value)}>
              {words}
            </Tab>
          ))}
        </Tabs>
        {modeRefusal ? <Refused text={modeRefusal} /> : null}
      </div>
      {view.mode === 'off' ? (
        <Empty>The model policy is off.</Empty>
      ) : (
        <>
          {view.groups.length ? (
            <section aria-label="Chains by group" className="flex flex-col gap-2">
              <h3 className="font-medium">Chains by group</h3>
              {/* two cards side by side on a desktop; one under the other on a phone, or when the view holds one group */}
              <ul className={clsx('grid gap-2', !phone && view.groups.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
                {view.groups.map((g) => (
                  <GroupCard key={g.id} g={g} current={view.chain} busy={busy} refusal={refused[g.id] ?? ''} onApply={() => void answer(g.id, { type: 'model-policy-apply', id: g.id })} />
                ))}
              </ul>
            </section>
          ) : null}
          <section aria-label="Proposals" className="flex flex-col gap-2">
            <h3 className="font-medium">
              Proposals <span className="tabular-nums text-fg3">{view.proposals.length}</span>
            </h3>
            {view.proposals.length ? (
              <ul className="flex flex-col gap-2">
                {view.proposals.map((p) => (
                  <ProposalCard
                    key={p.id}
                    p={p}
                    current={view.chain}
                    busy={busy}
                    refusal={refused[p.id] ?? ''}
                    onApply={() => void answer(p.id, { type: 'model-policy-apply', id: p.id })}
                    onDismiss={() => void answer(p.id, { type: 'model-policy-dismiss', id: p.id })}
                  />
                ))}
              </ul>
            ) : (
              <Empty>Nothing to propose now.</Empty>
            )}
            {view.dismissed ? <Small>{`${view.dismissed} dismissed`}</Small> : null}
            {view.notes.map((n) => (
              <Small key={n} className="text-pretty">
                {n}
              </Small>
            ))}
          </section>
        </>
      )}
      {applied.length ? (
        <section aria-label="Applied" className="flex flex-col gap-2">
          <h3 className="font-medium">Applied</h3>
          <ul className="flex flex-col gap-2">
            {applied.map((a) => {
              const key = `${a.at}:${a.id}`
              return <AppliedRow key={key} a={a} busy={busy} refusal={refused[key] ?? ''} onUndo={() => void answer(key, { type: 'model-policy-undo', id: a.id })} />
            })}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

/** a chain as a numbered list of its on positions, the ones that differ from the chain now marked: a proposal's chain after and a
 *  group's chain both draw it */
function ChainList({ label, positions }: { label: string; positions: OnPosition[] }) {
  // the position is written as text, since a flex row draws no list marker: the number is hidden from a screen reader, which already
  // numbers an ol's items, so it is not announced twice
  return (
    <ol aria-label={label} className="flex flex-col gap-0.5">
      {positions.map(({ e, i, changed }, n) => (
        <li key={`${i}:${e.cli}:${e.model}`} className="flex items-center gap-2">
          <span aria-hidden="true" className="w-6 shrink-0 text-right tabular-nums text-fg3">{`${n + 1}.`}</span>
          <span>{entryWords(e)}</span>
          {changed ? <span role="img" aria-label="changed" className="size-1.5 shrink-0 rounded-full bg-accent" /> : null}
        </li>
      ))}
    </ol>
  )
}

/** a proposal: its kind, its title, why, the chain it leaves with the positions that change marked, what else it writes, and its two answers */
function ProposalCard({
  p,
  current,
  busy,
  refusal,
  onApply,
  onDismiss,
}: {
  p: Proposal
  /** the chain now, which the proposed one is compared with position by position */
  current: ChainEntry[]
  busy: boolean
  refusal: string
  onApply: () => void
  onDismiss: () => void
}) {
  const after = onPositions(p.chain, current)
  // a model the chain runs now and the proposed chain no longer holds is taken out: a retire or a reserve says which, since the
  // chain after lists only the positions that stay
  const out = current.flatMap((e, i) => (e.cli !== 'off' && !p.chain.some((x) => x.cli === e.cli && x.model === e.model) ? [{ e, i }] : []))
  // a raise or a lower changes a cap, not the chain: when no on position differs and nothing is taken out, the chain after would only
  // repeat the chain now, so it is not drawn
  const chainChanges = after.some((x) => x.changed) || out.length > 0
  return (
    <li className={CARD}>
      <span className={CHIP}>{KINDS[p.kind]}</span>
      <span className="font-medium">{p.title}</span>
      {p.why.map((w) => (
        <Small key={w} className="text-pretty">
          {w}
        </Small>
      ))}
      {out.map(({ e, i }) => (
        <Small key={`${i}:${e.cli}:${e.model}`}>{`Takes out ${entryWords(e)}`}</Small>
      ))}
      {chainChanges ? (
        <>
          <Small>Chain after</Small>
          <ChainList label="Chain after" positions={after} />
        </>
      ) : null}
      {p.caps?.map((c) => (
        <Small key={c.key}>{capWords(c)}</Small>
      ))}
      {p.allow?.map((a) => (
        <Small key={`${a.kind}:${a.model}`}>{allowWords(a)}</Small>
      ))}
      <div className="flex flex-wrap items-center gap-2 pt-1">
        <Primary disabled={busy} onClick={onApply}>
          Apply
        </Primary>
        <Ghost disabled={busy} onClick={onDismiss} className="phone:min-h-11">
          Dismiss
        </Ghost>
      </div>
      {refusal ? <Refused text={refusal} /> : null}
    </li>
  )
}

/** a chain group: its title and what it holds, the chain it makes with the positions that change marked, what it brings in and takes
 *  out, the caps and lists it writes, its notes, and its Apply, or the words that it is the chain now */
function GroupCard({ g, current, busy, refusal, onApply }: { g: PolicyGroup; current: ChainEntry[]; busy: boolean; refusal: string; onApply: () => void }) {
  return (
    <li data-group={g.id} className={CARD}>
      <span className="font-medium">{g.title}</span>
      <Small className="text-pretty">{g.about}</Small>
      <Small>The chain</Small>
      <ChainList label="The chain" positions={onPositions(g.chain, current)} />
      {g.adds.length ? <Small>{`Brings in: ${g.adds.join(', ')}`}</Small> : null}
      {g.removes.length ? <Small>{`Takes out: ${g.removes.join(', ')}`}</Small> : null}
      {g.caps?.map((c) => (
        <Small key={c.key}>{capWords(c)}</Small>
      ))}
      {g.allow?.map((a) => (
        <Small key={`${a.kind}:${a.model}`}>{allowWords(a)}</Small>
      ))}
      {g.notes.map((n) => (
        <Small key={n} className="text-pretty">
          {n}
        </Small>
      ))}
      {g.same ? (
        <Small>This is the chain now.</Small>
      ) : (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Primary disabled={busy} onClick={onApply}>
            Apply
          </Primary>
        </div>
      )}
      {refusal ? <Refused text={refusal} /> : null}
    </li>
  )
}

/** an applied change: its title and when it was applied, and its undo, or the word that it was undone */
function AppliedRow({ a, busy, refusal, onUndo }: { a: PolicyApplied; busy: boolean; refusal: string; onUndo: () => void }) {
  return (
    <li className={CARD}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1 font-medium">{a.title}</span>
        <span className="tabular-nums text-fg3">{when(a.at)}</span>
        {a.undone === undefined ? (
          <Ghost disabled={busy} onClick={onUndo} className="phone:min-h-11">
            Undo
          </Ghost>
        ) : (
          <span className="text-fg3">Undone</span>
        )}
      </div>
      {refusal ? <Refused text={refusal} /> : null}
    </li>
  )
}
