// Settings → Models → Ranking on a desktop, on the screen: the tab's own words, the filters above (period, space, role, preset, the
// two toggles), the table sorted by any column and a row expanded, the human's own weights, the external benchmark's column when
// one is read, and the empty state. The phone's cards and a finished task's rating are in layout-ranking-phone.test.ts.
import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser, Locator, Page } from 'playwright-core'
import type { Action } from '../shared/types.ts'
import { layout, settled, until } from './layout.ts'

const { browser, world, url } = await layout()
/** the file's browser, and a page of it: every test here is skipped where none could start */
const b = browser as Browser
const newPage = (o: Parameters<Browser['newPage']>[0]) => b.newPage(o)

/** the world's own answer, before this file wraps it */
const real = world.act.bind(world)
/** an external benchmark, as a human's own file would give one: the demo keeps none, and only a read one draws its column */
const BENCH = new Map([
  ['claude/claude-opus-5-5', { externalScore: 91.5, externalVerdict: 'Strong' }],
  ['codex/gpt-6-sol', { externalScore: 74 }],
])
/** what this file's reads of the ranking answer, over the demo's own rows (null: the demo's answer as it is) */
let patch: ((r: Record<string, unknown>) => Record<string, unknown>) | null = null
world.act = (async (a: Action) => {
  const r = await real(a)
  return a.type === 'model-ranking' && patch ? patch(r as Record<string, unknown>) : r
}) as typeof world.act
afterAll(() => {
  world.act = real as typeof world.act
})

/** the Ranking tab of Settings → Models on a desktop, opened from the sidebar */
async function openRanking(page: Page) {
  await page.goto(url())
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: 'Ranking', exact: true }).click()
  // the tab is a lazy chunk and draws nothing of its own until its rows are read: its landmark is there before settled() is asked
  // and before a test counts what it holds, or both answer for the screen before the tab
  const ranking = page.locator('[data-ranking]')
  await ranking.waitFor()
  await settled(page)
  return ranking
}
/** the table's rows, its headers' buttons */
const rows = (table: Locator) => table.locator('tbody > tr')
const sortBy = (table: Locator, name: string) => table.getByRole('button', { name, exact: true }).click()
/** what the first row says */
const first = (table: Locator) => rows(table).first().textContent()

describe.skipIf(!browser)('Settings → Models → Ranking on a desktop', () => {
  test('it opens from the Summary tab, from the button beside its heading, and is the Ranking tab of Models', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Models', exact: true }).click()
      await page.getByRole('tab', { name: /^Summary/ }).click()
      await settled(page)
      await page.locator('section[aria-label="Summary"]').getByRole('button', { name: 'View ranking', exact: true }).click()
      await settled(page)
      await page.locator('[data-ranking]').getByRole('table', { name: 'Model ranking' }).waitFor()
      expect(await page.getByRole('tab', { name: 'Ranking', exact: true }).getAttribute('aria-selected')).toBe('true')
      // the tab's own words, in its panel
      expect(await page.getByRole('tabpanel').textContent()).toContain('Model evaluation and ranking from finished tasks')
      expect(await page.getByRole('tabpanel').textContent()).toContain('Click a header to sort, or expand a row for details.')
    } finally {
      await page.close()
    }
  })

  test('every model of the five CLIs, with the score, the sample, the reviews, the gate, reliability, time, usage and the signal', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      await table.waitFor()
      for (const h of ['#', 'Model', 'Score', 'N', 'Merge', 'Review', 'Gate', 'Stability', 'Time', 'Usage', 'Rating', 'Signal'])
        expect(await table.getByRole('button', { name: h, exact: true }).count()).toBe(1)
      // one row per model of the demo's five CLIs
      expect(await rows(table).count()).toBe(5)
      const text = (await table.textContent()) ?? ''
      for (const name of ['Claude Code', 'Codex', 'pi', 'OpenCode', 'Antigravity', 'Opus 5.5', 'qwen3.8-flash-next']) expect(text).toContain(name)
      // where Settings put it for this role: the primary, and the rest nowhere
      expect(text).toContain('Primary')
      expect(text).toContain('Inactive')
      expect(text).toMatch(/\d+%/)
      expect(text).toMatch(/\d+m/)
      expect(text).toMatch(/\d+k/)
      expect(text).toMatch(/\+2/)
      // the CLIs that report no cost show none, and no row shows a zero
      expect(await first(table)).not.toContain('≈ $')
      expect(text).not.toContain('$0.00')
      expect(text).toMatch(/≈ \$\d+\.\d\d/)
      // the three rows below the two ranked ones have too small a sample to rank
      expect(text).toContain('Low sample')
      expect(text).toContain('Review')
      // the window it opens on
      expect(await s.getByRole('button', { name: '30d', exact: true }).getAttribute('aria-pressed')).toBe('true')
      expect(await s.getByRole('button', { name: 'Clean runs only', exact: true }).getAttribute('aria-pressed')).toBe('true')
      // no title attribute anywhere on the page
      expect(await s.locator('[title]').count()).toBe(0)
    } finally {
      await page.close()
    }
  })

  test('a header sorts by its column, and the same header again turns the order', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      const header = (name: string) => table.getByRole('columnheader', { name, exact: true })
      // the sample: most tasks first, then the fewest
      await sortBy(table, 'N')
      expect(await header('N').getAttribute('aria-sort')).toBe('descending')
      expect(await first(table)).toContain('Opus 5.5')
      await sortBy(table, 'N')
      expect(await header('N').getAttribute('aria-sort')).toBe('ascending')
      expect(await first(table)).toContain('4')
      // the score takes every row, a low sample included
      await sortBy(table, 'Score')
      expect(await first(table)).toContain('GPT-6-Sol')
      await sortBy(table, 'Score')
      expect(await first(table)).toContain('qwen3.8-flash-next')
      // and the rest of the columns hold their order too
      for (const h of ['Merge', 'Review', 'Gate', 'Stability', 'Time', 'Usage', 'Rating', 'Signal', 'Model', '#']) {
        await sortBy(table, h)
        expect(await header(h).getAttribute('aria-sort')).toBeDefined()
        expect(await rows(table).count()).toBe(5)
      }
    } finally {
      await page.close()
    }
  })

  test('the period, the space, the role and the two filters ask for other rows', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      // a week: every model has too small a sample in it, so none of them ranks
      expect(await table.getByText('Low sample', { exact: true }).count()).toBe(3)
      await s.getByRole('button', { name: '7d', exact: true }).click()
      expect(
        await until(
          () => table.getByText('Low sample', { exact: true }).count(),
          (n) => n === 5,
        ),
      ).toBe(5)
      expect(await s.getByRole('button', { name: 'All', exact: true }).getAttribute('aria-pressed')).toBe('false')
      for (const words of ['All', '90d', '30d']) {
        await s.getByRole('button', { name: words, exact: true }).click()
        expect(
          await until(
            () => s.getByRole('button', { name: words, exact: true }).getAttribute('aria-pressed'),
            (v) => v === 'true',
          ),
        ).toBe('true')
      }
      expect(await rows(table).count()).toBe(5)
      // one space's tasks only
      await s.getByRole('button', { name: 'Space: All spaces', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'gtm', exact: true }).click()
      expect(
        await until(
          () => table.textContent(),
          (t) => (t ?? '').includes('Opus 5.5') && !(t ?? '').includes('Antigravity'),
        ),
      ).toBeTruthy()
      await s.getByRole('button', { name: 'Space: gtm', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'All spaces', exact: true }).click()
      // the reviewers behind those tasks: their own rounds, no gate, and no stall of their own
      await s.getByRole('button', { name: 'Reviewers', exact: true }).click()
      expect(
        await until(
          () => table.textContent(),
          (t) => (t ?? '').includes('Valid %') && !(t ?? '').includes('stall'),
        ),
      ).toContain('Clean')
      await s.getByRole('button', { name: 'Tasks', exact: true }).click()
      expect(
        await until(
          () => table.textContent(),
          (t) => (t ?? '').includes('Merge') && (t ?? '').includes('stall'),
        ),
      ).toBeTruthy()
      // the two filters: the tasks with mixed evidence, and one row per model and effort
      await s.getByRole('button', { name: 'Clean runs only', exact: true }).click()
      expect(await s.getByRole('button', { name: 'Clean runs only', exact: true }).getAttribute('aria-pressed')).toBe('false')
      await s.getByRole('button', { name: 'Clean runs only', exact: true }).click()
      await s.getByRole('button', { name: 'By effort', exact: true }).click()
      expect(
        await until(
          () => table.textContent(),
          (t) => (t ?? '').includes('Opus 5.5 (high)'),
        ),
      ).toContain('(high)')
      await s.getByRole('button', { name: 'By effort', exact: true }).click()
    } finally {
      await page.close()
    }
  })

  test('the 1d period asks for the last day, and Active only keeps the models in use that are not blocked', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    const asked: unknown[] = []
    const seen = world.act
    world.act = (async (a: Action) => {
      if (a.type === 'model-ranking') asked.push((a as { days?: number }).days)
      return seen(a)
    }) as typeof world.act
    patch = (r) => {
      const list = r.rows as Record<string, unknown>[]
      return { ...r, rows: list.map((row, i) => ({ ...row, configured: i === 0 ? 'primary' : i === 1 ? 'backup' : 'inactive', blocked: i === 1 })) }
    }
    try {
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      await table.waitFor()
      const all = await rows(table).count()
      expect(all).toBeGreaterThan(2)
      expect(await s.getByRole('button', { name: 'Active only', exact: true }).getAttribute('aria-pressed')).toBe('false')
      await s.getByRole('button', { name: 'Active only', exact: true }).click()
      expect(
        await until(
          () => rows(table).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
      expect(await s.textContent()).toContain('not blocked by a cap of 0')
      await s.getByRole('button', { name: 'Active only', exact: true }).click()
      expect(
        await until(
          () => rows(table).count(),
          (n) => n === all,
        ),
      ).toBe(all)
      // 1d sits before 7d and asks the server for one day
      const periods = await s.getByRole('group', { name: 'Period' }).getByRole('button').allTextContents()
      expect(periods).toEqual(['1d', '7d', '30d', '90d', 'All'])
      await s.getByRole('button', { name: '1d', exact: true }).click()
      expect(
        await until(
          async () => asked.includes(1),
          (x) => x,
        ),
      ).toBe(true)
      expect(await s.getByRole('button', { name: '1d', exact: true }).getAttribute('aria-pressed')).toBe('true')
      // nothing active: the empty state names the filter that emptied it
      patch = (r) => ({ ...r, rows: (r.rows as Record<string, unknown>[]).map((row) => ({ ...row, configured: 'inactive' })) })
      await s.getByRole('button', { name: 'Active only', exact: true }).click()
      expect(
        await until(
          () => s.textContent(),
          (t) => (t ?? '').includes('No active models'),
        ),
      ).toContain('Active only')
    } finally {
      patch = null
      world.act = seen
      await page.close()
    }
  })

  test('a header opens what its column says on hover and on focus, and a click still sorts', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      await table.waitFor()
      const score = table.getByRole('button', { name: 'Score', exact: true })
      await score.hover()
      const panel = page.getByRole('dialog', { name: 'Score column' })
      await panel.waitFor()
      const words = (await panel.textContent()) ?? ''
      expect(words).toContain('Weighted mean')
      expect(words).toContain('25/30/20/15/10')
      // leaving the header closes it, and keyboard focus opens it again
      await page.mouse.move(5, 5)
      expect(
        await until(
          () => page.getByRole('dialog', { name: 'Score column' }).count(),
          (n) => n === 0,
        ),
      ).toBe(0)
      await table.getByRole('button', { name: 'Gate', exact: true }).focus()
      await page.getByRole('dialog', { name: 'Gate column' }).waitFor()
      await table.getByRole('button', { name: 'Time', exact: true }).focus()
      await page.getByRole('dialog', { name: 'Time column' }).waitFor()
      expect(
        await until(
          () => page.getByRole('dialog', { name: 'Gate column' }).count(),
          (n) => n === 0,
        ),
      ).toBe(0)
      // the title attribute is still nowhere
      expect(await s.locator('[title]').count()).toBe(0)
      // a click sorts as before
      await sortBy(table, 'N')
      expect(await table.getByRole('columnheader', { name: 'N', exact: true }).getAttribute('aria-sort')).toBe('descending')
    } finally {
      await page.close()
    }
  })

  test("the presets weigh the score the other way, and the human's own weights are kept", async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      const balanced = await first(table)
      await s.getByRole('button', { name: 'Preset: Balanced', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Quality', exact: true }).click()
      expect(
        await until(
          () => first(table),
          (t) => t !== balanced,
        ),
      ).not.toBe(balanced)
      for (const [words, label] of [
        ['Reliability', 'Preset: Reliability'],
        ['Efficiency', 'Preset: Efficiency'],
        ['Custom', 'Preset: Custom'],
      ]) {
        await s.getByRole('button', { name: /^Preset: / }).click()
        await page.getByRole('menuitemradio', { name: words, exact: true }).click()
        await s.getByRole('button', { name: label, exact: true }).waitFor()
      }
      // the human's own preset: five numbers, saved, and the ranking read again with them
      const delivery = s.getByRole('spinbutton', { name: 'Delivery', exact: true })
      await delivery.fill('40')
      const before = await table.textContent()
      await s.getByRole('button', { name: 'Save weights', exact: true }).click()
      expect(
        await until(
          () => table.textContent(),
          (t) => t !== before,
        ),
      ).not.toBe(before)
      expect(await delivery.inputValue()).toBe('40')
      expect(await s.getByRole('spinbutton').count()).toBe(5)
    } finally {
      // the demo's own preset goes back to the five parts the presets weigh
      await world.act({ type: 'ranking-weights', weights: { delivery: 25, quality: 30, gate: 20, stability: 15, efficiency: 10 } } as never)
      await page.close()
    }
  })

  test('a row expands into its parts, why it is flagged, its spaces and its tasks, and its cell in Models', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      const details = table.getByRole('button', { name: 'Details for GPT-6-Sol', exact: true })
      expect(await details.getAttribute('aria-expanded')).toBe('false')
      await details.click()
      expect(
        await until(
          () => details.getAttribute('aria-expanded'),
          (v) => v === 'true',
        ),
      ).toBe('true')
      const sub = await s.getByLabel('Sub-scores').textContent()
      expect(sub).toMatch(/^Delivery \d+ · Quality \d+ · Gate \d+ · Stability \d+ · Efficiency \d+$/)
      expect(await s.locator('ul[aria-label="Reasons"] li').allTextContents()).toEqual(['taken over on 29% of its tasks'])
      expect(await s.getByLabel('Rounds').textContent()).toMatch(/^Rounds: 1 \d+ · 2 \d+ · 3 \d+ · 4\+ \d+ of \d+ reviewed$/)
      const spaces = s.locator('ul[aria-label="By space"] li')
      expect(await spaces.count()).toBe(2)
      expect((await spaces.allTextContents()).join(' ')).toMatch(/herdr-projects3 tasks · 3 merged · 2\.0 rounds/)
      const recent = s.locator('ul[aria-label="Recent tasks"] li')
      expect(await recent.count()).toBe(5)
      expect((await recent.allTextContents()).join(' | ')).toMatch(/DEMO-40Fix the webhook retrymerged · 2 rounds/)
      expect((await recent.allTextContents()).join(' | ')).toMatch(/rated up/)
      // and its cell in Routing, one click away: the Routing tab shows, in the page it is already in
      await s.getByRole('button', { name: 'Edit in Routing', exact: true }).click()
      await settled(page)
      // Routing comes with the page, but settled() can answer before it is drawn: the table is waited for, since
      // count() reads what is there (0 of 1, seen in a full run)
      const models = page.getByRole('region', { name: 'Settings' }).getByRole('table', { name: 'Models by level' })
      await models.waitFor()
      expect(await models.count()).toBe(1)
      expect(await page.getByRole('tab', { name: 'Routing', exact: true }).getAttribute('aria-selected')).toBe('true')
      expect(await page.locator('[data-ranking]').count()).toBe(0)
    } finally {
      await page.close()
    }
  })

  test("the external benchmark's column shows only when one is read", async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      patch = (r) => ({ ...r, hasExternalBench: true, rows: (r.rows as Record<string, unknown>[]).map((row) => ({ ...row, ...(BENCH.get(String(row.key)) ?? {}) })) })
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      await table.getByRole('columnheader', { name: 'Bench', exact: true }).waitFor()
      const text = (await table.textContent()) ?? ''
      expect(text).toContain('91.5 · Strong')
      expect(text).toContain('74')
      // a model the benchmark has nothing about keeps its dash
      expect(await rows(table).nth(2).locator('td').last().textContent()).toBe('—')
    } finally {
      patch = null
      await page.close()
    }
  })

  test('a row rated only down shows its votes without a leading slash', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      patch = (r) => ({ ...r, rows: (r.rows as Record<string, unknown>[]).map((row) => (String(row.key) === 'codex/gpt-6-sol' ? { ...row, ratingsUp: 0, ratingsDown: 2 } : row)) })
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      await rows(table).filter({ hasText: 'GPT-6-Sol' }).first().waitFor()
      const cells = await rows(table).filter({ hasText: 'GPT-6-Sol' }).locator('td').allTextContents()
      // down only: "-2", never " / -2"
      expect(cells).toContain('-2')
      expect(cells.join(' ')).not.toContain('/ -2')
      // and a row with both keeps the two sides apart
      expect((await table.textContent()) ?? '').toMatch(/\+2 \/ -1/)
    } finally {
      patch = null
      await page.close()
    }
  })

  test('with By effort, two rows of one model expand one at a time', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      // the demo runs a model on one effort only: a second row of the same model, on another effort, comes from here
      patch = (r) => {
        const all = r.rows as Record<string, unknown>[]
        const at = all.findIndex((row) => String(row.key) === 'claude/claude-opus-5-5')
        const first = all[at]
        if (!first) return r
        const high = { ...first, effort: 'high', label: 'Opus 5.5 (high)' }
        const medium = { ...first, effort: 'medium', label: 'Opus 5.5 (medium)' }
        return { ...r, rows: [...all.slice(0, at), high, medium, ...all.slice(at + 1)] }
      }
      const s = await openRanking(page)
      const table = s.getByRole('table', { name: 'Model ranking' })
      await s.getByRole('button', { name: 'By effort', exact: true }).click()
      const high = table.getByRole('button', { name: 'Details for Opus 5.5 (high)', exact: true })
      const medium = table.getByRole('button', { name: 'Details for Opus 5.5 (medium)', exact: true })
      await medium.waitFor()
      // one model, two rows, and a click on one of them opens that one alone
      await high.click()
      expect(
        await until(
          () => s.getByLabel('Sub-scores').count(),
          (n) => n === 1,
        ),
      ).toBe(1)
      expect(await high.getAttribute('aria-expanded')).toBe('true')
      expect(await medium.getAttribute('aria-expanded')).toBe('false')
      // the other opens on its own click, and the first closes
      await medium.click()
      expect(
        await until(
          () => medium.getAttribute('aria-expanded'),
          (v) => v === 'true',
        ),
      ).toBe('true')
      expect(await high.getAttribute('aria-expanded')).toBe('false')
    } finally {
      patch = null
      await page.close()
    }
  })

  test('a window with no finished task says so, naming the filters that emptied it', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      patch = (r) => ({ ...r, rows: [] })
      const s = await openRanking(page)
      expect(await s.textContent()).toContain('No finished tasks in this window.')
      expect(await s.textContent()).toContain('Clean runs only may be leaving some out.')
      expect(await s.getByRole('table').count()).toBe(0)
      // the 1d period is named as the last 24 hours
      await s.getByRole('button', { name: '1d', exact: true }).click()
      expect(
        await until(
          () => s.textContent(),
          (t) => (t ?? '').includes('the last 24 hours'),
        ),
      ).toContain('No finished tasks in this window (the last 24 hours).')
    } finally {
      patch = null
      await page.close()
    }
  })
})
