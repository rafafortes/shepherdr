// Settings → Models, the chains' editing in one place: the matrix read, the editor that is open, a chain's optimistic order
// while a move is written, one whole-chain write at a time, and the dialogs a chain's menu opens (Set for every space…, Make
// this the default…). The Routing tab draws the table with it and the Agents page draws one chain's cell with it, so there is
// one editor, with Remove, everywhere a chain is changed.

import type { ChainOp, ChainRole, MatrixRow, MatrixSlot, MatrixStep, ModelsMatrix } from '@shared/types.ts'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { OnTop } from './anchored.tsx'
import { askWaitingMany } from './apply-waiting.tsx'
import { UnblockMark } from './CapCell.tsx'
import { firstPickable, followsNormal, listedSlots, OFF, type Target, type Write, writesOf } from './chain-view.ts'
import { act, useSnap, writeGen } from './kernel.ts'
import { SetForEverySpace, writeAt } from './ModelBulk.tsx'
import { type ChainApi, ChainCell, ChainEditor, MakeDefault } from './ModelChains.tsx'

/** a chain shown in its new order until the matrix read has caught up */
type PendingOrder = { order: number[]; words: string[]; settled: boolean }

export const chainKey = (row: MatrixRow, role: ChainRole) => `${row.id}|${role}`
/** the id of what an editor edits: a role's chain (all its slots, one editor), or a plain column */
export const idOf = (row: MatrixRow, t: Target) => ('slot' in t ? chainKey(row, t.slot.role) : `${row.id}|${t.plain.key}`)

/** the read of the moment, shared by the chains on one page (the Agents page draws four): one request per snapshot, not each.
 *  It is reused only while nothing has been written since it started (kernel's write count): a write that lands while an
 *  older read is still in flight would otherwise put its values back over the new ones. */
let latest: { snap: unknown; place?: string; priority: boolean; at: number; gen: number; read: Promise<ModelsMatrix> } | null = null
const readMatrix = (snap: unknown, place?: string, priority = false) => {
  const gen = writeGen()
  if (!latest || latest.snap !== snap || latest.place !== place || latest.priority !== priority || latest.gen !== gen || Date.now() - latest.at > 1000)
    latest = { snap, place, priority, at: Date.now(), gen, read: act({ type: 'models-matrix', ...(place ? { place } : {}), ...(priority ? { priority } : {}) }) as Promise<ModelsMatrix> }
  return latest.read
}

/** this machine's table, read again with every change of Settings; `place`: a level whose row is wanted though it sets nothing;
 *  `priority`: the table of Models by priority (each priority's chains) instead of the Routing table's */
export function useMatrix(place?: string, priority = false) {
  const snap = useSnap()
  const [m, setM] = useState<ModelsMatrix | null>(null)
  const [failed, setFailed] = useState('')
  useEffect(() => {
    let live = true
    readMatrix(snap, place, priority)
      .then((r) => live && setM(r))
      .catch((e: Error) => live && setFailed(e.message))
    return () => {
      live = false
    }
  }, [snap, place, priority])
  return { m, setM, failed }
}

/** the editor state of a table's chains: `open` (its id, the entry a warning named, what its last change refused), the
 *  writes, and the cell and dialogs they come with. `m` is the table read now */
export function useChains(m: ModelsMatrix, setM: (m: ModelsMatrix) => void, phone: boolean, priority = false) {
  const [open, setOpen] = useState<{ id: string; focus?: string; error?: string } | null>(null)
  const [bulk, setBulk] = useState<MatrixSlot | null>(null)
  const [making, setMaking] = useState<{ row: MatrixRow; role: ChainRole } | null>(null)
  // a chain's optimistic order until the server's matrix has it; one write at a time, and its refusal under the table
  const [orders, setOrders] = useState<Record<string, PendingOrder>>({})
  const [chainError, setChainError] = useState('')
  const writing = useRef(false)
  // once a read has the order that was shown optimistically, the server's own values take over again
  useEffect(() => {
    setOrders((current) => {
      let next = current
      for (const [key, pending] of Object.entries(current)) {
        const [rowId, role] = key.split('|') as [string, ChainRole]
        const cells = m.rows.find((r) => r.id === rowId)?.cells
        if (!pending.settled && !pending.order.every((_, i) => cells?.[`${role}.${i}`]?.words === pending.words[i])) continue
        if (next === current) next = { ...current }
        delete next[key]
      }
      return next
    })
  }, [m])
  const slotsOf = (role: ChainRole) => m.slots.filter((x) => x.role === role)
  const titleOf = (role: ChainRole) => slotsOf(role)[0]?.title ?? ''
  const showOrder = (row: MatrixRow, role: ChainRole, order: number[]) => {
    const all = slotsOf(role)
    const words = order.map((n) => row.cells[all[n].id]?.words ?? '')
    setOrders((o) => ({ ...o, [chainKey(row, role)]: { order, words, settled: false } }))
  }
  /** one whole-chain write at this row's scope; a refusal puts the shown order back */
  const writeChain = async (row: MatrixRow, role: ChainRole, op: ChainOp) => {
    const key = chainKey(row, role)
    if (writing.current || orders[key]) return false
    writing.current = true
    setChainError('')
    const r = (await act({ type: 'model-chain', role, place: row.id, ...op }).catch((e: Error) => ({ ok: false, error: e.message }))) as { ok?: boolean; error?: string }
    writing.current = false
    if (!r?.ok) {
      setOrders((o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key)))
      setChainError(`${row.name} · ${titleOf(role)}: ${r?.error ?? "That didn't go through."}`)
      return false
    }
    if (op.op === 'move') {
      // The server may normalize an entry (Coordinator → Backup 1's explicit CLI-default, for example). Keep the shown
      // order through the write, then let the first matrix read after it take over, whatever words it brings back.
      setOrders((o) => (o[key] ? { ...o, [key]: { ...o[key], settled: true } } : o))
      void act({ type: 'models-matrix', ...(priority ? { priority } : {}) })
        .then((next) => setM(next as ModelsMatrix))
        .catch(() => setOrders((o) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key))))
    }
    void askWaitingMany(slotsOf(role).flatMap((x) => [x.cli, x.model, x.effort].map((k) => ({ key: k, place: row.id }))))
    return true
  }
  const toggle = (id: string) => setOpen(open?.id === id ? null : { id })
  /** an entry's change, or a plain cell's, or its reset: written at its row's place, and asked about the waiting tasks once it is through */
  const apply = async (row: MatrixRow, t: Target, writes: Write[]) => {
    const r = await writeAt(row.id, writes)
    if (r.keys.length) void askWaitingMany(r.keys.map((key) => ({ key, place: row.id })))
    const id = idOf(row, t)
    setOpen((o) => ({ id, focus: o?.id === id ? o.focus : undefined, error: r.error }))
  }
  /** the next backup of a row, starting on the CLI of the one before it (Settings' Add a backup does the same) */
  const add = (row: MatrixRow, role: ChainRole) => {
    // (a priority that follows Normal has no chain to add a backup to)
    if (followsNormal(row, role)) return
    const listed = listedSlots(m, row, role)
    const next = slotsOf(role)[listed.length]
    if (!next) return
    const before = [...listed]
      .reverse()
      .map((x) => row.values[x.cli]?.value ?? OFF)
      .find((v) => v !== OFF)
    // (never onto a CLI that offers no model: a new entry is a new choice)
    void apply(row, { slot: next }, [[next.cli, firstPickable(m, next, before ?? next.clis.find((c) => c !== OFF))]])
  }
  const api: ChainApi = {
    set: (row, slot, key, value) => void apply(row, { slot }, writesOf(m, row, { slot }, key, value)),
    move: (row, role, order, from, to) => {
      if (writing.current || orders[chainKey(row, role)]) return
      showOrder(row, role, order)
      void writeChain(row, role, { op: 'move', from, to })
    },
    insert: (row, role, at) => {
      const slot = slotsOf(role)[at]
      if (slot) void writeChain(row, role, { op: 'insert', at, cli: firstPickable(m, slot, row.values[slot.cli]?.value ?? OFF) })
    },
    remove: (row, role, at) => void writeChain(row, role, { op: 'remove', at }),
    reset: (row, role) => void writeChain(row, role, { op: 'reset' }),
    add,
    everyone: (slot) => {
      setOpen(null)
      setBulk(slot)
    },
    makeDefault: (row, role) => {
      setOpen(null)
      setMaking({ row, role })
    },
  }
  /** a step blocked by a 0 in the caps: its mark is the Unblock, which writes the entry at the level the block is set at
   *  (this machine beside a space's own), then reads the table again so the mark goes at once. `inline`: it opens under the
   *  entry, inside the chain's own editor (a popover would be painted under it) */
  const unblockOf = (info: MatrixStep['mark'] extends undefined ? never : NonNullable<NonNullable<MatrixStep['mark']>['blocked']>, inline = false): ReactNode => (
    // the level the block is set at is the only one that lifts it: a machine entry never lifts a space's own 0
    <UnblockMark info={info} caps={m.caps} phone={phone} inline={inline} onSaved={() => setM({ ...m })} />
  )
  /** a role's cell for a row, with its editor while it is the one open */
  const chainCell = (row: MatrixRow, role: ChainRole, title: string): ReactNode => {
    const id = chainKey(row, role)
    return (
      <ChainCell
        m={m}
        row={row}
        role={role}
        title={title}
        phone={phone}
        open={open?.id === id}
        onOpen={() => toggle(id)}
        onClose={() => setOpen(null)}
        onReset={() => void writeChain(row, role, { op: 'reset' })}
        unblock={(info) => unblockOf(info)}
      >
        <ChainEditor
          m={m}
          row={row}
          role={role}
          phone={phone}
          order={orders[id]?.order}
          focus={open?.focus}
          error={open?.error}
          api={api}
          unblock={(info) => unblockOf(info, true)}
          // read the table again after a cap write, not reuse this one: the server's own snapshot follows the write, and
          // a copy of the old matrix landing last would pin the number that just changed (useChains' move reload does the same)
          onCapsChanged={() =>
            void act({ type: 'models-matrix' })
              .then((next) => setM(next as ModelsMatrix))
              .catch(() => undefined)
          }
        />
      </ChainCell>
    )
  }
  const dialogs = (
    <OnTop>
      {bulk ? <SetForEverySpace m={m} slot={bulk} phone={phone} onClose={() => setBulk(null)} /> : null}
      {making ? <MakeDefault row={making.row} role={making.role} title={titleOf(making.role)} onClose={() => setMaking(null)} /> : null}
    </OnTop>
  )
  return { open, setOpen, toggle, apply, chainCell, chainError, dialogs }
}
