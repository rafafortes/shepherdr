// Settings → Models is four tabs of one page; the names that were pages of their own still open it: Limits is its Limits & usage
// tab, at whatever level it is asked for.
import { describe, expect, test } from 'bun:test'
import { pageFor, TABS, tabOf } from '../src/models-tabs.ts'

describe('the tabs of the Models page', () => {
  test('five, Routing first and the Queue between Limits & usage and the Summary; a stored name that is none of them is Routing', () => {
    expect(TABS.map((t) => t.id)).toEqual(['routing', 'available', 'limits', 'queue', 'summary'])
    expect(TABS.map((t) => t.name)).toEqual(['Routing', 'Available models', 'Limits & usage', 'Queue', 'Summary'])
    expect(tabOf('limits')).toBe('limits')
    expect(tabOf('queue')).toBe('queue')
    expect(tabOf('summary')).toBe('summary')
    expect(tabOf(undefined)).toBe('routing')
    expect(tabOf('nonsense')).toBe('routing')
  })

  test('Limits is a name for the Limits & usage tab; any other name is itself, with the tab asked for', () => {
    expect(pageFor('Limits')).toEqual({ page: 'Models', tab: 'limits' })
    // a tab asked for with the old name does not win over what the old name means
    expect(pageFor('Limits', 'summary')).toEqual({ page: 'Models', tab: 'limits' })
    expect(pageFor('Models', 'available')).toEqual({ page: 'Models', tab: 'available' })
    // what waits now was part of the Limits & usage tab: the names it was known by open the Queue tab
    for (const name of ['Queue', 'Waiting', 'Waiting now']) expect(pageFor(name)).toEqual({ page: 'Models', tab: 'queue' })
    expect(pageFor('Queue', 'summary')).toEqual({ page: 'Models', tab: 'queue' })
    expect(pageFor('Ranking')).toEqual({ page: 'Ranking' })
    expect(pageFor('Secrets')).toEqual({ page: 'Secrets' })
  })
})
