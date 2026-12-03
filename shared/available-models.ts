// Settings → Models → Available models: how the models ticked on the screen are written as a CLI's `<cli>.models` text
// (server/live/models.ts scopePatterns reads it back), and how the counts read. Pure: the screen and the tests share it.

/** a pattern that names one model id: lowercase, and a character a pattern cannot hold becomes the wildcard ? */
export const patternOf = (id: string) => id.toLowerCase().replace(/[^a-z0-9._\-/*?]/g, '?')

/**
 * The text of a list for the models that are ticked: `all` when every model of the CLI is, else the ticked ones' patterns
 * in the CLI's own order (the menus keep the order of the patterns). Nothing when none is ticked: an empty list means every
 * model, so it is never written, and the screen asks for one model at least.
 */
export function listText(models: { id: string }[], ticked: Set<string>): string | undefined {
  const picked = models.filter((m) => ticked.has(m.id))
  if (!picked.length) return undefined
  return picked.length === models.length ? 'all' : picked.map((m) => patternOf(m.id)).join(', ')
}

/** how many of a CLI's models are available, in words: "12 of 39 available", "all 39 available", "no models listed yet" */
export function countWords(models: { available: boolean }[]): string {
  if (!models.length) return 'no models listed yet'
  const on = models.filter((m) => m.available).length
  return on === models.length ? `all ${models.length} available` : `${on} of ${models.length} available`
}
