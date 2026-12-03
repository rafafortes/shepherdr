// What the lists of available models (`<cli>.models`) decide on the Models screens that list providers and their models (the Limits &
// usage tab's table, the Summary, the + column of the Spaces table): a model the list leaves out is not listed by default, and a
// provider none of whose models is available is not either. A model that is left out and still has something to say (a cap, a
// slot, usage this week) is behind one closed line per CLI; one that something runs on, or that holds a task, is always listed,
// marked. A CLI whose list is `all` leaves nothing out, so none of this applies to it. Pure: the server's tests and the screens
// read the same rules.

/** what a listed model says about itself: whether its CLI's list leaves it out, what runs on it and what it holds */
export interface Listed {
  unavailable?: true
  now: { agents: number }
  atOnce: { now: number; held: number }
}

/** whether something runs now on a model its CLI's list leaves out, or a task is held on it: it is listed, marked, whatever the list says */
export const busyOff = (m: Listed): boolean => !!m.unavailable && (m.now.agents > 0 || m.atOnce.now > 0 || m.atOnce.held > 0)

/** the models listed among a provider's rows: those the list keeps, and the ones left out that something runs or waits on */
export const shownModels = <M extends Listed>(models: M[]): M[] => models.filter((m) => !m.unavailable || busyOff(m))

/** the models left out of the list, with nothing running or held on them: the ones behind their CLI's closed line */
export const offModels = <M extends Listed>(models: M[]): M[] => models.filter((m) => m.unavailable && !busyOff(m))

/** a provider the list offers no model of, whose listed models are all left out with nothing running or held on them: it is not
 *  listed (what it says is behind its CLI's closed line). A provider with no models at all, or one the list offers a model of, is
 *  listed as it always was; except one of a CLI whose list is `none` (`noModels`): that CLI offers no model, so a provider of it is
 *  not listed whether it names a model or only has a cap or usage of its own, unless something runs or waits on it */
export const fullyOff = (p: { models: Listed[]; offered: number; noModels?: true }): boolean =>
  (!!p.noModels || (p.offered === 0 && p.models.length > 0)) && p.models.every((m) => m.unavailable && !busyOff(m))

/** a provider as the left-out entries read it: its CLI, its own cap and space caps, its week's usage, and its models */
export interface LeftProvider {
  provider: string
  harness: string
  models: (Listed & { key: string })[]
  offered: number
  noModels?: true
  atOnce: { own?: unknown; spaces?: unknown[] }
  usage: { d7: { calls: number } }
}

/** one entry of a CLI's closed line: a model its list leaves out (with its provider), or, with no `m`, a provider none of whose
 *  models is available that still has a cap or usage of its own */
export interface Left<P extends LeftProvider> {
  p: P
  m?: P['models'][number]
}

/** what a CLI's list of available models leaves out and something still says: its models that nothing runs or waits on (each has a
 *  cap, a slot, usage or a run-out naming it, or the summary would not list it), and each provider none of whose models is
 *  available that has a cap or usage of its own. `keep` narrows them (a search) */
export function leftOut<P extends LeftProvider>(providers: P[], harness: string, keep: (p: P, m?: P['models'][number]) => boolean = () => true): Left<P>[] {
  return providers
    .filter((p) => p.harness === harness)
    .flatMap((p): Left<P>[] => [
      ...offModels(p.models)
        .filter((m) => keep(p, m))
        .map((m) => ({ p, m })),
      ...(fullyOff(p) && (p.atOnce.own || p.atOnce.spaces?.length || p.usage.d7.calls) && keep(p) ? [{ p }] : []),
    ])
}
