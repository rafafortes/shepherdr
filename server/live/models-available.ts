// Settings → Models → Available models: per CLI, every model its list of available models covers (`<cli>.models`, models.ts)
// and whether each is available, with where the unavailable ones are still named (a slot, a cap, a run) so the screen can mark
// them; and the "Move blocked models here" plan, which turns the `=0` entries a hand-built allowlist left in models.maxAtOnce
// into models left out of their CLI's list. Nothing is stored here: a read of the settings and of the CLIs' lists, with what
// runs now as a parameter, and a plan that only ever runs when the human asks (applyMove).
import { patternOf } from '../../shared/available-models.ts'
import { parseMaxAtOnce, withEntry, type MaxEntry } from '../../shared/model-caps.ts'
import type { AvailableCli, AvailableModel, AvailableMove, MatrixRole, ModelsAvailable } from '../../shared/types.ts'
import { accounts } from './cli-accounts.ts'
import { configuredOf, harnessName, keyOf } from './models-summary.ts'
import { patternsOrAll, rawOf, SCOPED_CLIS, scopeKeyOf, scopeViewOf, type Model, type ScopeView } from './models.ts'
import { placeId } from './places.ts'
import type { Settings } from './settings.ts'
import { harnessOf, providerOf } from './usage-ledger.ts'

const CAPS = 'models.maxAtOnce'
const TITLE: Record<MatrixRole, string> = { task: 'Tasks', coordinator: 'Coordinators', reviewer: 'Reviewer', advisor: 'Advisor' }

export interface AvailableInput {
  settings: Settings
  /** this machine's host (the place a write goes to is built from it) */
  host: string
  /** the places this machine's table lists, as the summary has them */
  spaces: { key: string; name: string }[]
  /** the model keys of the agents running now (keyOf: claude/claude-opus-5-5), one per agent */
  running: string[]
}

/** the entries of models.maxAtOnce a level sets itself, by the level's name in words ('' texts and the levels that set none are none) */
function capLevels(s: Settings, spaces: { key: string; name: string }[]): { words: string; level: 'all' | 'machine' | 'space'; entries: MaxEntry[]; text: string }[] {
  const own = (level: 'all' | 'machine', words: string) => {
    const pick = s.pick(CAPS, level)
    const text = pick.from === level ? pick.value : ''
    const p = parseMaxAtOnce(text)
    return { words, level, entries: p.ok ? p.entries : [], text }
  }
  const spaced = spaces.map((sp) => {
    const pick = s.pick(CAPS, { space: sp.key })
    const p = pick.from === 'space' ? parseMaxAtOnce(pick.value) : undefined
    return { words: sp.name, level: 'space' as const, entries: p?.ok ? p.entries : [], text: pick.from === 'space' ? pick.value : '' }
  })
  return [own('machine', 'this machine'), own('all', 'Everywhere'), ...spaced]
}

/** where a model is named, in words: its slots, its caps, and the agents running on it */
function usedOf(key: string, conf: ReturnType<typeof configuredOf>, caps: ReturnType<typeof capLevels>, running: string[]): string[] {
  const lower = key.toLowerCase()
  const slots = new Map<string, string[]>()
  for (const c of conf.filter((x) => x.key === key)) {
    const slot = `${TITLE[c.role]} · ${c.n === 0 ? 'Primary' : `Backup ${c.n}`}`
    slots.set(slot, [...(slots.get(slot) ?? []), c.space])
  }
  const out = [...slots].map(([slot, where]) => `${slot} (${[...new Set(where)].join(', ')})`)
  for (const level of caps) {
    const e = level.entries.find((x) => x.pattern === lower)
    if (e) out.push(e.max === 0 ? `blocked, 0 allowed (${level.words})` : `cap ${e.max} (${level.words})`)
  }
  const n = running.filter((k) => k.toLowerCase() === lower).length
  if (n) out.push(`${n} running`)
  return out
}

/** the CLIs' lists of available models, each model with whether it is available and where it is still named, and the plan
 *  "Move blocked models here" would carry out */
export function availableView(f: AvailableInput): ModelsAvailable {
  const conf = configuredOf(f.settings, f.spaces)
  const caps = capLevels(f.settings, f.spaces)
  const clis = SCOPED_CLIS.flatMap((kind): AvailableCli[] => {
    const pick = f.settings.pick(scopeKeyOf(kind), 'machine')
    const view = scopeViewOf(kind, patternsOrAll(pick.value))
    if (!view) return []
    const out = new Set(view.excluded.map((m) => m.id))
    const models = view.universe.map(
      (m): AvailableModel => ({
        id: m.id,
        label: m.label,
        ...(m.id.includes('/') ? { provider: m.id.slice(0, m.id.indexOf('/')) } : {}),
        available: !out.has(m.id),
        used: usedOf(keyOf(kind, m.id), conf, caps, f.running),
      }),
    )
    const names = kind === 'claude' ? accounts().map((a) => a.label) : []
    return [
      {
        kind,
        name: harnessName(kind),
        key: scopeKeyOf(kind),
        text: pick.value,
        from: pick.from === 'machine' || pick.from === 'all' ? pick.from : 'default',
        models,
        unmatched: view.unmatched,
        ...(names.length ? { accounts: names } : {}),
      },
    ]
  })
  return { place: placeId.machine(f.host), clis, move: movePlan(f) }
}

/** the model of a CLI's own list that a model key names (case-insensitive, as the caps' patterns are), and where it sits:
 *  in the list the available models pick among, or only among the CLI's older ones and pi's outside its enabledModels */
function modelOfEntry(kind: string, pattern: string, universe: Model[]): { model?: Model; inList: boolean } {
  const raw = rawOf(kind)
  const all = [...(raw?.models ?? []), ...(raw?.others ?? [])]
  const found = all.find((m) => keyOf(kind, m.id).toLowerCase() === pattern)
  // the model as the list has it (pi's labels carry the provider there), so the labels of a plan agree with the view's
  const listed = found && universe.find((m) => m.id === found.id)
  return found ? { model: listed ?? found, inList: !!listed } : { inList: false }
}

/**
 * What "Move blocked models here" does: each model with a `=0` entry in models.maxAtOnce at this machine or Everywhere
 * becomes unavailable in its CLI's list, and its entry goes; an entry that names a model no CLI lists any more goes too.
 * Left alone: provider entries, every cap above 0, space-level entries, an account's models (the list is its CLI's, not an
 * account's), a model of a CLI whose list is not read yet, and a CLI's older models or pi's outside its enabledModels (not
 * part of the list). A CLI whose every model is at 0 is skipped, so a list is never left empty. When this machine's own caps
 * are all taken out, Everywhere's caps apply here from then on, and the plan says which (`fallback`).
 */
export function movePlan(f: AvailableInput): AvailableMove {
  const levels = capLevels(f.settings, f.spaces).filter((l): l is typeof l & { level: 'all' | 'machine' } => l.level !== 'space')
  const zeros = levels.flatMap((l) => l.entries.filter((e) => e.max === 0).map((e) => ({ ...e, level: l.level })))
  let untouched = 0
  const byKind = new Map<string, { view: ScopeView; items: { entry: (typeof zeros)[number]; model: Model }[] }>()
  const entries: AvailableMove['entries'] = []
  const gone: AvailableMove['entries'] = []
  for (const z of zeros) {
    // a provider's own entry is a decision of its own, not a model's
    if (!z.pattern.includes('/')) {
      untouched++
      continue
    }
    const kind = SCOPED_CLIS.find((k) => k === harnessOf(providerOf(z.pattern)))
    const view = kind ? scopeViewOf(kind, patternsOrAll(f.settings.pick(scopeKeyOf(kind), 'machine').value)) : undefined
    // an account's, or a CLI whose list is not read yet: no telling what it names
    if (!kind || !view?.universe.length) {
      untouched++
      continue
    }
    const hit = modelOfEntry(kind, z.pattern, view.universe)
    if (!hit.model) gone.push({ pattern: z.pattern, level: z.level, kind })
    else if (hit.inList) byKind.set(kind, { view, items: [...(byKind.get(kind)?.items ?? []), { entry: z, model: hit.model }] })
    else untouched++
  }
  const clis: AvailableMove['clis'] = []
  const skipped: AvailableMove['skipped'] = []
  for (const [kind, { view, items }] of byKind) {
    const out = new Set(view.excluded.map((m) => m.id))
    const moving = new Set(items.map((x) => x.model.id))
    const remains = view.universe.filter((m) => !out.has(m.id) && !moving.has(m.id))
    if (!remains.length) {
      untouched += items.length
      skipped.push({ kind, name: harnessName(kind) })
      continue
    }
    // a model that is left out already only loses its entry: the CLI's list, as its patterns have it, is left alone
    const becoming = view.universe.filter((m) => !out.has(m.id) && moving.has(m.id))
    if (becoming.length) {
      const text = remains.length === view.universe.length ? 'all' : remains.map((m) => patternOf(m.id)).join(', ')
      clis.push({ kind, name: harnessName(kind), key: scopeKeyOf(kind), models: becoming.map((m) => ({ id: m.id, label: m.label })), entries: items.length, text })
    }
    for (const x of items) entries.push({ pattern: x.entry.pattern, level: x.entry.level, kind, label: x.model.label })
  }
  const all = [...entries, ...gone]
  // this machine's own caps left empty fall back to Everywhere's: the preview says which then apply here
  const removed = (level: 'all' | 'machine', pattern: string) => all.some((e) => e.level === level && e.pattern === pattern)
  const own = (level: 'all' | 'machine') => levels.find((l) => l.level === level)?.entries ?? []
  const machineEmptied = own('machine').length > 0 && own('machine').every((e) => removed('machine', e.pattern))
  const fallback = machineEmptied
    ? own('all')
        .filter((e) => !removed('all', e.pattern))
        .map((e) => `${e.pattern}=${e.max}`)
    : []
  return { clis, entries: all, skipped, untouched, ...(fallback.length ? { fallback } : {}) }
}

/**
 * Carries the plan out as one write (Settings.setMany: all of it or none): each CLI's list at this machine, and the entries
 * out of the text of the level they are at. A level left with no entry goes back to what the level above gives, as the cap
 * editors do. Returns the keys written, for the follow-up a setting change has.
 */
export function applyMove(s: Settings, plan: AvailableMove): { ok: boolean; error?: string; keys: string[] } {
  const moves: { key: string; value: string | null; level: 'all' | 'machine' }[] = plan.clis.map((c) => ({ key: c.key, value: c.text, level: 'machine' }))
  for (const level of ['all', 'machine'] as const) {
    const mine = plan.entries.filter((e) => e.level === level)
    if (!mine.length) continue
    const pick = s.pick(CAPS, level)
    const text = mine.reduce((t, e) => withEntry(t, e.pattern, undefined), pick.from === level ? pick.value : '')
    moves.push({ key: CAPS, value: text || null, level })
  }
  if (!moves.length) return { ok: true, keys: [] }
  const r = s.setMany(moves)
  return r.ok ? { ok: true, keys: [...new Set(moves.map((m) => m.key))] } : { ok: false, error: r.error, keys: [] }
}
