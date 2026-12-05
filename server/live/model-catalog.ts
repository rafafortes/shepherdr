// The models each CLI lists, remembered by when they were first and last seen. A provider releases a model free for a short
// time, and nothing kept that would tell the operator it came and went. observe() takes each CLI's list as it is read and
// returns what changed: a model that appeared, one gone (two reads in a row without it: one short or partial list ends no
// model), one back, one that turned free or paid. The first read of a CLI is its baseline, never news. Keys are the model
// keys the caps use (modelKey). Kept in model-catalog.json in Shepherdr's home; a world of its own (the demo's) keeps it in memory.
import { freeOf, type ModelMeta } from '../../shared/model-catalog.ts'
import { home, readJson, writeJson } from '../store.ts'
import type { Model } from './models.ts'
import { modelKey } from './usage-ledger.ts'

const DAY = 86_400_000
/** a model gone for longer than this is dropped: back after that, it is news again */
const GONE_KEEP = 60 * DAY
/** the reads in a row without a model before it is gone */
const MISSES = 2

export interface CatalogEntry {
  /** the model key (modelKey): the caps' key of the model */
  key: string
  /** the CLI it is listed by: claude, codex, pi, opencode, agy */
  kind: string
  /** what the CLI takes */
  id: string
  label: string
  /** when it was first and last in a list */
  firstSeen: number
  lastSeen: number
  /** reads in a row without it, since its last sighting */
  misses?: number
  /** when it was taken to be gone */
  gone?: number
  /** why it is free, as freeOf says it now */
  free?: 'cost' | 'name'
  meta?: ModelMeta
}

export interface CatalogEvent {
  type: 'appeared' | 'gone' | 'back' | 'free' | 'paid'
  entry: CatalogEntry
}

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

  private save() {
    if (this.dir) writeJson('model-catalog.json', this.file, this.dir)
  }
}
