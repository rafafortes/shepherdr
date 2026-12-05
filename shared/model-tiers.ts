// Model tiers (models.tiers): each model is free, local, mid or top, so the operator can read which models suit a task and
// which are kept for review and coordination. A text of entries in the same shape as models.maxAtOnce's, `pattern=tier`,
// where a pattern is matched against the whole model key and a `*` matches any run of characters, `/` included. Pure: it
// only says which tier a model has. Nothing decides by a tier yet; the catalog shows it (shepherdr models catalog).

/** the Settings key of the model tiers */
export const TIERS_KEY = 'models.tiers'

/** a model's tier: free (a price of 0, or a -free name), local (this machine's own model server), mid and top (by the price of
 *  its output). The order is the order of the words the operator reads */
export type Tier = 'free' | 'local' | 'mid' | 'top'
export const TIERS: Tier[] = ['free', 'local', 'mid', 'top']

/** one entry: a pattern for model keys, and the tier of the models it matches */
export interface TierEntry {
  pattern: string
  tier: Tier
}

/** the most entries the text holds: a runaway text is refused, as the caps' text is */
const MAX_TIER_ENTRIES = 100

/** a pattern: letters, digits and . _ - / : and the * that matches any run, all lowercase once read (the model policy's admit
 *  patterns follow the same rule) */
export const TIER_PATTERN = /^[a-z0-9._/:*-]+$/

/** the tiers a model has when the settings name none. Claude Code's list names no price, so its models' tiers are written
 *  here. claude* also matches an extra account, such as claude-ceo/claude-haiku-5-5 */
export const TIERS_DEFAULT = 'claude*/*haiku*=mid, claude*/*opus*=top, claude*/*fable*=top, claude*/*sonnet*=top'

/** the words for a bad value, one line for the refusal and the hint */
export const TIERS_HINT =
  'Write pattern=tier, separated by commas: claude*/*haiku*=mid, opencode.opencode-go/*=mid, pi.spark/*=local (a tier is free, local, mid or top; * matches any characters), or off.'

/** the most output price, in dollars per million tokens, that a priced model may have and still be mid; above it, top */
export const MID_MAX_OUTPUT = 6

/** the entries a setting's text holds, or why it can't be read. Empty and off are no entries. A pattern is lowercased; a tier
 *  is one of TIERS; a pattern given twice is refused, and so is an entry past MAX_TIER_ENTRIES */
export function parseTiers(text: string): { ok: true; entries: TierEntry[] } | { ok: false; error: string } {
  const raw = text.trim()
  if (!raw || raw.toLowerCase() === 'off') return { ok: true, entries: [] }
  const entries: TierEntry[] = []
  for (const part of raw.split(',')) {
    const bit = part.trim()
    if (!bit) return { ok: false, error: `An entry is empty. ${TIERS_HINT}` }
    const eq = bit.indexOf('=')
    if (eq < 0) return { ok: false, error: `${bit} has no tier: write pattern=tier. ${TIERS_HINT}` }
    const pattern = bit.slice(0, eq).trim().toLowerCase()
    const tier = bit
      .slice(eq + 1)
      .trim()
      .toLowerCase()
    if (!TIER_PATTERN.test(pattern)) return { ok: false, error: `${bit.slice(0, eq).trim() || bit} is no model pattern. ${TIERS_HINT}` }
    if (!(TIERS as string[]).includes(tier)) return { ok: false, error: `${pattern} needs a tier, free, local, mid or top, not "${tier || 'nothing'}". ${TIERS_HINT}` }
    if (entries.some((e) => e.pattern === pattern)) return { ok: false, error: `${pattern} is set twice. ${TIERS_HINT}` }
    entries.push({ pattern, tier: tier as Tier })
  }
  if (entries.length > MAX_TIER_ENTRIES) return { ok: false, error: `At most ${MAX_TIER_ENTRIES} entries. ${TIERS_HINT}` }
  return { ok: true, entries }
}

/** the setting's text for some entries, in the order given: parseTiers reads it back the same; off for none */
export const formatTiers = (entries: TierEntry[]): string => (entries.length ? entries.map((e) => `${e.pattern}=${e.tier}`).join(', ') : 'off')

/** whether a pattern matches a whole model key, in any case: each * is any run of characters, the other characters are themselves */
export const matchesKey = (pattern: string, key: string): boolean =>
  new RegExp(
    `^${pattern
      .split('*')
      .map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`,
    'i',
  ).test(key)

/** a model's tier from its facts, by the first rule that holds: an entry of the settings whose pattern matches the whole key
 *  (the first one written), then local (this machine's own model server), then free (by its price or its name), then a known
 *  price (mid up to MID_MAX_OUTPUT of output, top above it). A model none of them gives has no tier, and is never ranked by one */
export function tierOf(key: string, facts: { free?: 'cost' | 'name'; cost?: { input: number; output: number }; local?: boolean }, entries: TierEntry[]): Tier | undefined {
  const entry = entries.find((e) => matchesKey(e.pattern, key))
  if (entry) return entry.tier
  if (facts.local) return 'local'
  if (facts.free) return 'free'
  if (facts.cost) return facts.cost.output <= MID_MAX_OUTPUT ? 'mid' : 'top'
  return undefined
}
