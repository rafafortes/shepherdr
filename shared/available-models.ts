// Settings → Models → Available models: how the models ticked on the screen are written as a CLI's `<cli>.models` text
// (server/live/models.ts scopePatterns reads it back), and how the counts read. Pure: the screen and the tests share it.

/** a pattern that names one model id: lowercase, and a character a pattern cannot hold becomes the wildcard ? */
export const patternOf = (id: string) => id.toLowerCase().replace(/[^a-z0-9._\-/*?]/g, '?')

/**
 * The text of a list for the models that are ticked: `all` when every model of the CLI is, `none` when none is (the CLI then
 * offers no model: an empty text would mean every model, so it is never written), else the ticked ones' patterns in the CLI's
 * own order (the menus keep the order of the patterns).
 */
export function listText(models: { id: string }[], ticked: Set<string>): string {
  const picked = models.filter((m) => ticked.has(m.id))
  if (!picked.length) return 'none'
  return picked.length === models.length ? 'all' : picked.map((m) => patternOf(m.id)).join(', ')
}

/** how many of a CLI's models are available, in words: "12 of 39 available", "all 39 available", "none of 7 available", "no models
 *  listed yet" (a CLI that offers none and has not listed its models: "none") */
export function countWords(models: { available: boolean }[], none = false): string {
  if (!models.length) return none ? 'none' : 'no models listed yet'
  const on = models.filter((m) => m.available).length
  if (!on) return `none of ${models.length} available`
  return on === models.length ? `all ${models.length} available` : `${on} of ${models.length} available`
}
