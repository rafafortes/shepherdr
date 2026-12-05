// The models each CLI lists, remembered by when they were first and last seen. A provider releases a model free for a short
// time, and nothing kept that would tell the operator it came and went. observe() takes each CLI's list as it is read and
// returns what changed: a model that appeared, one gone (two reads in a row without it: one short or partial list ends no
// model), one back, one that turned free or paid. The first read of a CLI is its baseline, never news. Keys are the model
// keys the caps use (modelKey). Kept in model-catalog.json in Shepherdr's home; a world of its own (the demo's) keeps it in memory.
import { type CatalogEntry, type CatalogEvent, freeOf, type ModelCatalogView } from '../../shared/model-catalog.ts'
import { home, readJson, writeJson } from '../store.ts'
import type { Model } from './models.ts'
import { dayOf, modelKey } from './usage-ledger.ts'

const DAY = 86_400_000
/** a model gone for longer than this is dropped: back after that, it is news again */
const GONE_KEEP = 60 * DAY
/** the reads in a row without a model before it is gone */
const MISSES = 2

interface CatalogFile {
  /** when each CLI was first read: its baseline */
  seeded: Record<string, number>
  entries: Record<string, CatalogEntry>
}

export class ModelCatalog {
  private file: CatalogFile
  private dir: string | null

  constructor(memory = false, dir = home()) {
    this.dir = memory ? null : dir
    const raw = this.dir ? readJson<Partial<CatalogFile>>('model-catalog.json', {}, this.dir) : {}
    this.file = { seeded: raw.seeded ?? {}, entries: raw.entries ?? {} }
  }

  /** a CLI's list as it was read now: what changed since its last read. An empty list changes nothing (a failed read) */
  observe(kind: string, models: Model[], now: number): CatalogEvent[] {
    if (!models.length) return []
    const entries = this.file.entries
    // the first read of a CLI is its baseline: what it lists is recorded, and nothing in it is news
    const baseline = !Object.hasOwn(this.file.seeded, kind)
    if (baseline) this.file.seeded[kind] = now
    const events: CatalogEvent[] = []
    const news = (type: CatalogEvent['type'], entry: CatalogEntry) => {
      if (!baseline) events.push({ type, entry: { ...entry } })
    }
    const listed = new Set<string>()
    for (const m of models) {
      const key = modelKey(kind, m.id)
      const free = freeOf(m.id, m.meta)
      listed.add(key)
      const e = entries[key]
      if (!e) {
        entries[key] = { key, kind, id: m.id, label: m.label, firstSeen: now, lastSeen: now, ...(free ? { free } : {}), ...(m.meta ? { meta: m.meta } : {}) }
        news('appeared', entries[key])
        continue
      }
      const wasGone = e.gone !== undefined
      const wasFree = e.free
      delete e.gone
      delete e.misses
      e.lastSeen = now
      e.label = m.label
      if (m.meta) e.meta = m.meta
      else delete e.meta
      if (free) e.free = free
      else delete e.free
      if (wasGone) news('back', e)
      if (!wasFree && free) news('free', e)
      if (wasFree && !free) news('paid', e)
    }
    // a model of this CLI that this read did not list counts a miss; the second in a row takes it to be gone
    for (const e of Object.values(entries)) {
      if (e.kind !== kind || listed.has(e.key) || e.gone !== undefined) continue
      e.misses = (e.misses ?? 0) + 1
      if (e.misses >= MISSES) {
        e.gone = now
        news('gone', e)
      }
    }
    for (const [key, e] of Object.entries(entries)) if (e.gone !== undefined && now - e.gone > GONE_KEEP) delete entries[key]
    this.save()
    return events
  }

  /** every model kept, sorted by key */
  entries(): CatalogEntry[] {
    return Object.values(this.file.entries)
      .map((e) => ({ ...e }))
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  }

  entry(key: string): CatalogEntry | undefined {
    return Object.hasOwn(this.file.entries, key) ? { ...this.file.entries[key] } : undefined
  }

  /** the catalog as the screens and the CLI read it, at a time: every model kept, and each CLI's baseline */
  view(now: number): ModelCatalogView {
    return { entries: this.entries(), seeded: { ...this.file.seeded }, at: now }
  }

  private save() {
    if (this.dir) writeJson('model-catalog.json', this.file, this.dir)
  }
}

/** what `shepherdr models catalog` narrows the catalog to: only the free ones, only those first seen in the last newDays
 *  days (and after their CLI's baseline), only the gone ones. Nothing set: the models not gone */
export interface CatalogOpts {
  free?: boolean
  newDays?: number
  gone?: boolean
}

/** a context window in tokens, as the table shows it: 1M, 200k, 4096 */
const contextWords = (n?: number) => (n === undefined ? '-' : n >= 1_000_000 ? `${Math.round(n / 100_000) / 10}M` : n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(n))
/** a model's price per million tokens, input and output, or a dash when its list names none */
const priceWords = (cost?: { input: number; output: number }) => (cost ? `$${cost.input}/$${cost.output} per M` : '-')
/** why a model is free, in the table's words */
const freeWords = (free?: 'cost' | 'name') => (free === 'cost' ? 'free (price)' : free === 'name' ? 'free (name)' : '')

/**
 * `shepherdr models catalog`: one line a model, with its key, whether it is free and by what, its price and context, and
 * the days it was first and last seen (and gone). A model first seen in a CLI's own baseline is never new. The times are
 * days in the settings' zone; a view with nothing to show says so in a sentence.
 */
export function catalogTable(view: ModelCatalogView, opts: CatalogOpts, zone: string): string {
  if (!view.entries.length) return 'No model is kept yet: no CLI has listed one. The lists are read every ten minutes on the main machine, or now with --refresh.'
  const fresh = (e: CatalogEntry) => e.firstSeen >= view.at - (opts.newDays ?? 0) * DAY && e.firstSeen > (view.seeded[e.kind] ?? Number.POSITIVE_INFINITY)
  const shown = view.entries.filter((e) => (opts.gone ? e.gone !== undefined : e.gone === undefined) && (!opts.free || e.free !== undefined) && (opts.newDays === undefined || fresh(e)))
  const flags = [opts.free && '--free', opts.newDays !== undefined && `--new ${opts.newDays}`, opts.gone && '--gone'].filter(Boolean).join(' ')
  if (!shown.length) return `No model matches ${flags || 'what is listed now (not gone)'}.`
  const columns = ['Model', 'Free', 'Price', 'Context', 'First seen', 'Last seen', '']
  const rows = shown.map((e) => [
    e.key,
    freeWords(e.free),
    priceWords(e.meta?.cost),
    contextWords(e.meta?.context),
    dayOf(e.firstSeen, zone),
    dayOf(e.lastSeen, zone),
    e.gone !== undefined ? `gone ${dayOf(e.gone, zone)}` : '',
  ])
  const widths = columns.map((c, i) => Math.max(c.length, ...rows.map((row) => row[i]?.length ?? 0)))
  const line = (cells: string[]) =>
    cells
      .map((c, i) => c.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd()
  const head = `${shown.length} model${shown.length === 1 ? '' : 's'} ${opts.gone ? 'gone' : 'not gone'}${opts.free ? ', free' : ''}${opts.newDays !== undefined ? `, first seen in the last ${opts.newDays} days` : ''}:`
  return [head, line(columns), ...rows.map((row) => line(row))].join('\n')
}
