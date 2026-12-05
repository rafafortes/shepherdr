// Settings → Models → Available models: per CLI, every model its list of available models covers (`<cli>.models`, models.ts)
// and whether each is available, with where the unavailable ones are still named (a slot, a cap, a run) so the screen can mark
// them; and the "Move blocked models here" plan, which turns the `=0` entries a hand-built allowlist left in models.maxAtOnce
// into models left out of their CLI's list. Nothing is stored here: a read of the settings and of the CLIs' lists, with what
// runs now as a parameter, and a plan that only ever runs when the human asks (applyMove).
import { patternOf } from '../../shared/available-models.ts'
import { SINGLE_ACCOUNT } from '../../shared/harness.ts'
import { blockIn, type MaxEntry, parseMaxAtOnce, unblockInfo, withEntry } from '../../shared/model-caps.ts'
import type { AvailableCli, AvailableModel, AvailableMove, MatrixRole, ModelsAvailable } from '../../shared/types.ts'
import { accounts, baseKind } from './cli-accounts.ts'
import { type Model, patternsOrAll, rawOf, SCOPED_CLIS, type ScopeView, scopeKeyOf, scopeViewOf } from './models.ts'
import { capsTextOf, configuredOf, harnessName, keyOf } from './models-summary.ts'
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

/** the slots of the table that a model key matches, in words, each with the spaces it is read at: "Tasks · Primary (home, app)" */
function slotsNaming(conf: ReturnType<typeof configuredOf>, matches: (key: string) => boolean): string[] {
  const slots = new Map<string, string[]>()
  for (const c of conf.filter((x) => matches(x.key))) {
    const slot = `${TITLE[c.role]} · ${c.n === 0 ? 'Primary' : `Backup ${c.n}`}`
    slots.set(slot, [...(slots.get(slot) ?? []), c.space])
  }
  return [...slots].map(([slot, where]) => `${slot} (${[...new Set(where)].join(', ')})`)
}

/** where a CLI that offers no model is still named, in words: its slots (the entries of the chains at each space, whether they name
 *  a model of it or its own default) and the agents running on it now. Nothing when nothing names it */
function pointingAt(kind: string, conf: ReturnType<typeof configuredOf>, running: string[]): string[] {
  const mine = (key: string) => baseKind(harnessOf(providerOf(key))) === kind
  const n = running.filter(mine).length
  return [...slotsNaming(conf, mine), ...(n ? [`${n} running`] : [])]
}

/** a 0 in the caps that blocks a model here (this machine's entries, else Everywhere's), and where it is set: what its
 *  Unblock writes */
function blockOf(f: AvailableInput, key: string): AvailableModel['block'] {
  const pick = f.settings.pick(CAPS, 'machine')
  const parsed = parseMaxAtOnce(pick.value)
  const entries = parsed.ok ? parsed.entries : []
  const hit = blockIn(entries, [], key)
  if (!hit) return undefined
  const atAll = pick.from === 'all'
  return {
    ...unblockInfo(hit.entry, { scope: atAll ? 'all' : 'machine', at: atAll ? 'Everywhere' : 'this machine' }, key, entries),
    caps: capsTextOf(f.settings, f.spaces, f.host),
  }
}

/** where a model is named, in words: its slots, its caps, and the agents running on it */
function usedOf(key: string, conf: ReturnType<typeof configuredOf>, caps: ReturnType<typeof capLevels>, running: string[]): string[] {
  const lower = key.toLowerCase()
  const out = slotsNaming(conf, (k) => k === key)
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
    const models = view.universe.map((m): AvailableModel => {
      const key = keyOf(kind, m.id)
      const block = blockOf(f, key)
      return {
        id: m.id,
        label: m.label,
        ...(m.id.includes('/') ? { provider: m.id.slice(0, m.id.indexOf('/')) } : {}),
        available: !out.has(m.id),
        used: usedOf(key, conf, caps, f.running),
        ...(block ? { block } : {}),
      }
    })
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
        ...(view.none ? { none: true as const } : {}),
        pointing: pointingAt(kind, conf, f.running),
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
 * A CLI blocked whole is written as its list set to `none` (it offers no model, its own default included) and its entries
 * go: a CLI's own entry at 0 (`codex=0`, `claude=0`, `agy=0`: the entry of a CLI that is one provider) or every one of its
 * models at 0. Before `none` existed neither could be written as a list: the first was left alone and the second skipped.
 * Claude Code's extra accounts follow its list, and none would block them too: where it has accounts it is left as it is,
 * and the plan says so (`skipped`).
 * Left alone: every other provider's entry (one of pi's or OpenCode's several, an account's own), every cap above 0,
 * space-level entries, an account's models (the list is its CLI's, not an account's), a model of a CLI whose list is not
 * read yet, and a CLI's older models or pi's outside its enabledModels (not part of the list). When this machine's own caps
 * are all taken out, Everywhere's caps apply here from then on, and the plan says which (`fallback`).
 */
export function movePlan(f: AvailableInput): AvailableMove {
  const levels = capLevels(f.settings, f.spaces).filter((l): l is typeof l & { level: 'all' | 'machine' } => l.level !== 'space')
  const zeros = levels.flatMap((l) => l.entries.filter((e) => e.max === 0).map((e) => ({ ...e, level: l.level })))
  type Zero = (typeof zeros)[number]
  let untouched = 0
  const viewOf = (kind: string) => scopeViewOf(kind, patternsOrAll(f.settings.pick(scopeKeyOf(kind), 'machine').value))
  // per CLI: its models with an entry at 0 (in its list), and the entries of its own (`codex=0`)
  const byKind = new Map<string, { view: ScopeView; items: { entry: Zero; model: Model }[]; own: Zero[] }>()
  const slot = (kind: string, view: ScopeView) => {
    const had = byKind.get(kind)
    if (had) return had
    const made = { view, items: [], own: [] }
    byKind.set(kind, made)
    return made
  }
  const entries: AvailableMove['entries'] = []
  const gone: AvailableMove['entries'] = []
  const accountNames = accounts().map((a) => a.label)
  const skipped: AvailableMove['skipped'] = []
  /** Claude Code left as it is where its list would become none and its accounts follow it: said once */
  const leave = (kind: string) => {
    if (!skipped.some((s) => s.kind === kind)) skipped.push({ kind, name: harnessName(kind), accounts: accountNames })
  }
  for (const z of zeros) {
    if (!z.pattern.includes('/')) {
      // a CLI's own entry (codex=0) blocks all of it, as a list set to none does; any other provider's is a decision of its own
      const own = SINGLE_ACCOUNT.find((k) => k === z.pattern)
      const view = own ? viewOf(own) : undefined
      if (!own || !view) untouched++
      else if (own === 'claude' && accountNames.length) {
        untouched++
        leave(own)
      } else slot(own, view).own.push(z)
      continue
    }
    const kind = SCOPED_CLIS.find((k) => k === harnessOf(providerOf(z.pattern)))
    const view = kind ? viewOf(kind) : undefined
    // an account's, or a CLI whose list is not read yet: no telling what it names
    if (!kind || !view?.universe.length) {
      untouched++
      continue
    }
    const hit = modelOfEntry(kind, z.pattern, view.universe)
    if (!hit.model) gone.push({ pattern: z.pattern, level: z.level, kind })
    else if (hit.inList) slot(kind, view).items.push({ entry: z, model: hit.model })
    else untouched++
  }
  const clis: AvailableMove['clis'] = []
  for (const [kind, { view, items, own }] of byKind) {
    const out = new Set(view.excluded.map((m) => m.id))
    const moving = new Set(items.map((x) => x.model.id))
    const remains = view.universe.filter((m) => !out.has(m.id) && !moving.has(m.id))
    // blocked whole: the CLI's own entry, or every model of it at 0 (or left out already): its list becomes none
    if (own.length || !remains.length) {
      if (kind === 'claude' && accountNames.length) {
        untouched += items.length + own.length
        leave(kind)
        continue
      }
      // (a list that is none already only loses the entries)
      if (!view.none)
        clis.push({
          kind,
          name: harnessName(kind),
          key: scopeKeyOf(kind),
          models: view.universe.filter((m) => !out.has(m.id)).map((m) => ({ id: m.id, label: m.label })),
          entries: items.length + own.length,
          text: 'none',
        })
      for (const x of items) entries.push({ pattern: x.entry.pattern, level: x.entry.level, kind, label: x.model.label })
      for (const x of own) entries.push({ pattern: x.pattern, level: x.level, kind, label: `${harnessName(kind)} (every model)`, whole: true })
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
