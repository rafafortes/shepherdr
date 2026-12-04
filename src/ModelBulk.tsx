// Settings → Models, the two bulk writes that reach every space: "Set for every space…" (one slot, each space's own or Everywhere
// with the spaces reset to it) and "Copy this space's models to…". Each is confirmed first and asks about the waiting tasks once.
import { useRef, useState } from 'react'
import type { MatrixRow, MatrixSlot, ModelsMatrix } from '@shared/types.ts'
import { act } from './kernel.ts'
import { askWaitingMany } from './apply-waiting.tsx'
import { controlsOf, keysOf, resetOf, withValues, writesOf, type Target, type Write } from './chain-view.ts'
import { Editor, Refused } from './settings-parts.tsx'
import { Dialog } from './rowmenu.tsx'
import { Primary, Small } from './ui.tsx'

/** writes a row's settings at its place as one write (the settings-at action): every value lands or none does, so a refusal
 *  says why and writes no key; the keys written come back, for the question about the waiting tasks */
export async function writeAt(place: string, writes: Write[]): Promise<{ keys: string[]; error?: string }> {
  if (!writes.length) return { keys: [] }
  const r = (await act({ type: 'settings-at', place, writes: writes.map(([key, value]) => ({ key, value })) }).catch((e: Error) => ({ ok: false, error: e.message }))) as {
    ok?: boolean
    error?: string
  }
  if (!r?.ok) return { keys: [], error: r?.error ?? "That didn't go through." }
  return { keys: writes.map(([key]) => key) }
}

/** Set for every space…: one slot's CLI, model and effort, either at each space's own level, or Everywhere with the spaces
 *  (and this machine) reset to it. Asked once, after the write */
export function SetForEverySpace({ m, slot, phone, onClose }: { m: ModelsMatrix; slot: MatrixSlot; phone: boolean; onClose: () => void }) {
  const everywhere = m.rows[0]
  const machine = m.rows.find((r) => r.kind === 'machine')
  const spaces = m.rows.filter((r) => r.kind === 'space')
  const t: Target = { slot }
  const [draft, setDraft] = useState<MatrixRow>(everywhere)
  const [mode, setMode] = useState<'each' | 'all'>('each')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // what was written, asked about once the dialog is closed (one question, not one over the other)
  const asked = useRef<{ key: string; place: string }[]>([])
  const close = () => {
    if (asked.current.length) void askWaitingMany(asked.current)
    onClose()
  }
  const set = (key: string, value: string) => setDraft((d) => withValues(d, writesOf(m, d, t, key, value)))
  const writes = keysOf(t).map((k): Write => [k, draft.values[k]?.value ?? 'default'])
  const run = async () => {
    setBusy(true)
    setError('')
    const failed: string[] = []
    const through = (place: string, r: { keys: string[]; error?: string }, name: string) => {
      asked.current.push(...r.keys.map((key) => ({ key, place })))
      if (r.error) failed.push(`${name}: ${r.error}`)
    }
    if (mode === 'each') {
      for (const r of spaces) through(r.id, await writeAt(r.id, writes), r.name)
    } else {
      through('all', await writeAt('all', writes), 'Everywhere')
      for (const r of [machine, ...spaces]) {
        if (!r) continue
        const resets = resetOf(r, t)
        if (resets.length) through('all', await writeAt(r.id, resets), r.name)
      }
    }
    setBusy(false)
    if (failed.length) setError(failed.join(' '))
    else close()
  }
  const ask =
    mode === 'each'
      ? `Each of the ${spaces.length} spaces gets this value at its own level, replacing what it sets there. Spaces that inherit it now set it themselves.`
      : `Everywhere gets this value. ${machine?.name ?? 'This machine'} and each of the ${spaces.length} spaces lose their own value for it, so every space reads Everywhere's. What they set there is lost.`
  return (
    <Dialog
      title={`Set ${slot.title} · ${slot.name} for every space`}
      onCancel={close}
      buttons={
        <Primary autoFocus disabled={busy || !spaces.length} onClick={run}>
          {busy ? 'Setting…' : `Set for ${spaces.length} ${spaces.length === 1 ? 'space' : 'spaces'}`}
        </Primary>
      }
    >
      <div className="flex flex-col gap-3">
        <Editor phone={phone} controls={controlsOf(m, draft, t)} reset={false} onSet={set} onReset={() => undefined} />
        <fieldset className="flex flex-col gap-1.5">
          <legend className="sr-only">How to set it</legend>
          <label className="flex items-start gap-2">
            <input type="radio" name="set-mode" checked={mode === 'each'} onChange={() => setMode('each')} className="mt-1" />
            <span>Each space's own: write it at each space, replacing its value.</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name="set-mode" checked={mode === 'all'} onChange={() => setMode('all')} className="mt-1" />
            <span>Everywhere, and reset the spaces (and this machine's) to it.</span>
          </label>
        </fieldset>
        <Small className="text-pretty">{ask}</Small>
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}

/** Copy this space's models to…: the space's own values of every slot, written at each chosen space (where it doesn't
 *  already set the same value); asked once, after the writes */
export function CopyModels({ m, from, targets, onClose }: { m: ModelsMatrix; from: MatrixRow; targets: MatrixRow[]; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>(targets.map((r) => r.id))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const asked = useRef<{ key: string; place: string }[]>([])
  const close = () => {
    if (asked.current.length) void askWaitingMany(asked.current)
    onClose()
  }
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const run = async () => {
    setBusy(true)
    setError('')
    const failed: string[] = []
    for (const r of targets.filter((x) => picked.includes(x.id))) {
      // what the source reads, slot by slot (the primary first), skipping what the target already sets the same way
      const writes = m.slots
        .flatMap((slot) => keysOf({ slot }))
        .map((k): Write => [k, from.values[k]?.value ?? 'default'])
        .filter(([k, v]) => !(r.values[k]?.set && r.values[k]?.value === v))
      const res = await writeAt(r.id, writes)
      asked.current.push(...res.keys.map((key) => ({ key, place: r.id })))
      if (res.error) failed.push(`${r.name}: ${res.error}`)
    }
    setBusy(false)
    if (failed.length) setError(failed.join(' '))
    else close()
  }
  return (
    <Dialog
      title={`Copy ${from.name}'s models to…`}
      onCancel={close}
      buttons={
        <Primary autoFocus disabled={busy || !picked.length} onClick={run}>
          {busy ? 'Copying…' : `Copy to ${picked.length} ${picked.length === 1 ? 'space' : 'spaces'}`}
        </Primary>
      }
    >
      <div className="flex flex-col gap-2.5">
        <p>
          Every slot of its Tasks, Coordinators, Reviewer and Advisor, with their backups, is written at the level of each chosen space (replacing what it sets there). Max tasks and Merge train stay
          as they are.
        </p>
        {targets.length ? (
          <ul className="flex flex-col gap-1">
            {targets.map((r) => (
              <li key={r.id}>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                  {r.name}
                </label>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg2">This is the only space. Add another, then copy to it.</p>
        )}
        {error ? <Refused text={error} /> : null}
      </div>
    </Dialog>
  )
}
