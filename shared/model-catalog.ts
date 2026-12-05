// What a model's list says about its price and size, and whether the model is free. Shared by the server (the catalog of
// models that appear, disappear and turn free) and the screens. Pure: nothing here reads a file or a CLI.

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
