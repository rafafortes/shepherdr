// Settings → Models is one page of four tabs. The tab shown is kept in the Settings screen (ui.settings.tab, set by
// setModelsTab in settings-parts.tsx), so a reload and a step back in the browser land on it, as they do on the page. Names that
// were pages of their own stay names: "Limits" is the Limits & usage tab, at whatever level it is opened.

export const TABS = [
  { id: 'routing', name: 'Routing' },
  { id: 'available', name: 'Available models' },
  { id: 'limits', name: 'Limits & usage' },
  { id: 'summary', name: 'Summary' },
] as const
export type ModelsTab = (typeof TABS)[number]['id']

/** the tab a stored name stands for: Routing when it names none */
export const tabOf = (id: string | undefined): ModelsTab => TABS.find((t) => t.id === id)?.id ?? 'routing'

/** the pages that became tabs: the page a name stands for now, and its tab */
const MOVED: Record<string, { page: string; tab: ModelsTab }> = { Limits: { page: 'Models', tab: 'limits' } }

/** the page a name opens, and the tab of it when the name stands for one: a name that moved is the new page's tab, any other
 *  name is itself (with the tab asked for, if any) */
export function pageFor(name: string, tab?: ModelsTab): { page: string; tab?: ModelsTab } {
  const moved = MOVED[name]
  return moved ?? (tab ? { page: name, tab } : { page: name })
}
