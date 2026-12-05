// What a model's list says about its price and size, and whether the model is free. Shared by the server (the catalog of
// models that appear, disappear and turn free) and the screens. Pure: nothing here reads a file or a CLI.

import type { TestResult } from './model-policy.ts'
import type { Tier } from './model-tiers.ts'

/** the facts a CLI's own model list gives about one model. Only OpenCode's and pi's lists carry them: Claude Code's, Codex's
 *  and Antigravity's lists name no price, so their models have no meta. */
export interface ModelMeta {
  /** US dollars per million tokens, input and output */
  cost?: { input: number; output: number }
  /** the context window, in tokens */
  context?: number
  /** the provider's own word for the model's state (alpha, beta, active, deprecated) */
  status?: string
  /** when the model was released, in ms since the epoch */
  released?: number
  /** whether the model takes tools, where a list says so: false is a model no agent can run on. Unknown stays undefined */
  tools?: boolean
}

/** one model the catalog keeps: when it was first and last seen, and what its state is now */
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

/** what a read of a CLI's list changed: a model that appeared, went, came back, turned free or turned paid */
export interface CatalogEvent {
  type: 'appeared' | 'gone' | 'back' | 'free' | 'paid'
  entry: CatalogEntry
}

/** a model the catalog keeps, with its tier when the settings (models.tiers) give it one and the result of its last test when it has one:
 *  what the view hands out */
export type CatalogRow = CatalogEntry & { tier?: Tier; test?: TestResult }

/** the catalog as the screens and the CLI read it: every model kept (sorted by key), each CLI's baseline (the first read's
 *  time, by CLI kind) and the time of the view */
export interface ModelCatalogView {
  entries: CatalogRow[]
  seeded: Record<string, number>
  at: number
}

/**
 * Why a model is free, or undefined when it is not. A known price decides: a model that costs nothing is free, and one
 * with any price is not, whatever its name says (a `-free` model that charges is paid). Only without a known price does
 * the name count: providers mark their free models with a `-free` or `:free` suffix.
 */
export function freeOf(id: string, meta?: ModelMeta): 'cost' | 'name' | undefined {
  if (meta?.cost) return meta.cost.input === 0 && meta.cost.output === 0 ? 'cost' : undefined
  return /(-free|:free)$/i.test(id) ? 'name' : undefined
}
