// Settings → Models is eight tabs of one page; the names that were pages of their own still open it: Limits is its Limits & usage
// tab, at whatever level it is asked for, Queue and Waiting its Queue, Models by priority its Priority tab and Ranking its Ranking.
import { describe, expect, test } from 'bun:test'
import { pageFor, TABS, tabOf } from '../src/models-tabs.ts'

describe('the tabs of the Models page', () => {
  test('eight, Routing first with Priority beside it, the Queue between Limits & usage and the Summary, Ranking then Policy last; a stored name that is none of them is Routing', () => {
    expect(TABS.map((t) => t.id)).toEqual(['routing', 'priority', 'available', 'limits', 'queue', 'summary', 'ranking', 'policy'])
    expect(TABS.map((t) => t.name)).toEqual(['Routing', 'Priority', 'Available models', 'Limits & usage', 'Queue', 'Summary', 'Ranking', 'Policy'])
    expect(tabOf('priority')).toBe('priority')
    expect(tabOf('limits')).toBe('limits')
    expect(tabOf('queue')).toBe('queue')
    expect(tabOf('summary')).toBe('summary')
    expect(tabOf('ranking')).toBe('ranking')
    expect(tabOf('policy')).toBe('policy')
    expect(tabOf(undefined)).toBe('routing')
    expect(tabOf('nonsense')).toBe('routing')
  })

  test('Limits is a name for the Limits & usage tab; any other name is itself, with the tab asked for', () => {
    expect(pageFor('Limits')).toEqual({ page: 'Models', tab: 'limits' })
    // a tab asked for with the old name does not win over what the old name means
    expect(pageFor('Limits', 'summary')).toEqual({ page: 'Models', tab: 'limits' })
    expect(pageFor('Models', 'available')).toEqual({ page: 'Models', tab: 'available' })
    // what waits now was part of the Limits & usage tab: the names it was known by open the Queue tab
    for (const name of ['Queue', 'Waiting']) expect(pageFor(name)).toEqual({ page: 'Models', tab: 'queue' })
    expect(pageFor('Queue', 'summary')).toEqual({ page: 'Models', tab: 'queue' })
    expect(pageFor('Secrets')).toEqual({ page: 'Secrets' })
  })

  test('the two pages that became tabs of Models: Models by priority is its Priority tab and Ranking its Ranking tab, whatever tab is asked for with them', () => {
    expect(pageFor('Models by priority')).toEqual({ page: 'Models', tab: 'priority' })
    expect(pageFor('Ranking')).toEqual({ page: 'Models', tab: 'ranking' })
    expect(pageFor('Models by priority', 'routing')).toEqual({ page: 'Models', tab: 'priority' })
    expect(pageFor('Ranking', 'summary')).toEqual({ page: 'Models', tab: 'ranking' })
    // the tabs' own names are not page names: Priority and Ranking's tab are asked for through Models
    expect(pageFor('Models', 'priority')).toEqual({ page: 'Models', tab: 'priority' })
    expect(pageFor('Models', 'ranking')).toEqual({ page: 'Models', tab: 'ranking' })
  })
})
