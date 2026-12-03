// A CLI's closed line for what its list of available models leaves out ("12 models not on the available list · Show") and, open or
// while a search is typed, those models with their caps: the Limits & usage tab and the Summary draw it in the CLI's group, so a cap,
// a slot or usage that still names a model its list leaves out can be found and taken away (shared/off-list.ts says what is in it).
import clsx from 'clsx'
import type { SummaryProvider } from '@shared/types.ts'
import { inHarness } from '../shared/harness.ts'
import type { Left } from '../shared/off-list.ts'
import { CapCell, type CapsText } from './CapCell.tsx'
import { setModelsTab } from './settings-parts.tsx'
import { Ghost, Small } from './ui.tsx'

/** what the cap cells of the entries share: the caps' texts, the cell that is open, and what runs after one is saved */
export interface LeftCaps {
  caps: CapsText
  open: string | null
  onOpen: (id: string | null) => void
  onSaved?: () => void
}

export default function LeftOut({
  name,
  entries,
  open,
  searching,
  onToggle,
  cap,
  phone,
  className,
}: {
  /** the CLI's name, for the list's label */
  name: string
  entries: Left<SummaryProvider>[]
  open: boolean
  /** a search is typed: the matching entries are listed, with no line to open */
  searching: boolean
  onToggle: () => void
  cap: LeftCaps
  phone: boolean
  /** the line's own padding where it sits (a phone's cards) */
  className?: string
}) {
  if (!entries.length) return null
  const models = entries.filter((x) => x.m).length
  const shown = searching || open
  return (
    <div className="flex flex-col gap-1">
      {searching ? null : (
        <button type="button" aria-expanded={open} onClick={onToggle} className={clsx('press-dim rounded-row px-1.5 py-1 text-left text-fg2 hover:bg-hover coarse:min-h-11', className)}>
          {models ? `${models} ${models === 1 ? 'model' : 'models'}` : `${entries.length} ${entries.length === 1 ? 'provider' : 'providers'}`} not on the available list ·{' '}
          <span className="font-medium text-accent">{open ? 'Hide' : 'Show'}</span>
        </button>
      )}
      {shown ? (
        <div className={clsx('flex flex-col gap-2', className ?? 'px-1.5')}>
          <Small className="text-pretty">
            A cap, a slot or usage still names these, but their CLI's list of available models does not offer them (a model the list leaves out starts no new agent). Models blocked with a 0 can be
            moved off the lists from Available models, with Move blocked models here…
          </Small>
          <div>
            <Ghost onClick={() => setModelsTab('available')} className="text-accent">
              Open Available models
            </Ghost>
          </div>
          <ul aria-label={`Not on the available list · ${name}`} className="flex flex-col">
            {entries.map(({ p, m }) => (
              <li key={m?.key ?? p.provider} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line py-1.5">
                <span className="min-w-0 truncate text-fg2" title={m?.key ?? p.provider}>
                  {inHarness(p.harnessName, p.name)}
                  {m ? ` · ${m.label}` : ' · no model of it is available'}
                </span>
                <span className="min-w-40">
                  <CapCell
                    name={m?.label ?? p.name}
                    pattern={m?.key ?? p.provider}
                    atOnce={(m ?? p).atOnce}
                    caps={cap.caps}
                    phone={phone}
                    openId={cap.open}
                    onOpen={cap.onOpen}
                    onSaved={cap.onSaved}
                  />
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
