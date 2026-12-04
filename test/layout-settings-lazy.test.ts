// SHE-112: the Settings shell is in the first-load chunk, the page bodies come on demand. Opening Models goes through
// Suspense: the section list is there before the chunk is asked for, a fallback frame shows while it is fetched, and
// the table (a phone's cards) replaces it once it lands. The tabs of Models other than Routing (Priority and Ranking among them)
// are chunks of their own, asked for when the tab is opened.
import { describe, expect, test } from 'bun:test'
import { layout, settled } from './layout.ts'

const { browser, url } = await layout()

async function opensThroughFallback(phone: boolean) {
  const page = await browser!.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : { viewport: { width: 1280, height: 900 } })
  let release: (() => void) | undefined
  const held = new Promise<void>((r) => (release = r))
  let asked = false
  try {
    // hold the chunk so the fallback stays long enough for the browser to see it
    await page.route('**/ModelsPage-*.js', async (route) => {
      asked = true
      await held
      await route.continue()
    })
    await page.goto(url())
    if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('region', { name: 'Settings' })
    // the shell: the section list comes with the first load, before any page body is asked for
    const models = settings.getByRole('button', { name: 'Models', exact: true })
    expect(await models.count()).toBe(1)
    expect(asked).toBe(false)
    if (phone) await models.tap()
    else await models.click()
    const fallback = settings.getByRole('status').filter({ hasText: 'Loading…' })
    await fallback.waitFor()
    expect(asked).toBe(true)
    release!()
    await settled(page)
    expect(await fallback.count()).toBe(0)
    if (phone) expect(await page.locator('section[aria-label="gtm"]').count()).toBe(1)
    else {
      const table = settings.getByRole('table', { name: 'Models by level', exact: true })
      expect(await table.locator('tbody th[scope="row"] span.truncate').count()).toBeGreaterThan(0)
    }
  } finally {
    release?.()
    await page.close()
  }
}

describe.skipIf(!browser)('Settings loads its page bodies on demand', () => {
  test('on a desktop: the shell opens first, Models shows the fallback while its chunk is held, then the table', async () => {
    await opensThroughFallback(false)
  })
  test('on a phone: the same fallback, then the level cards', async () => {
    await opensThroughFallback(true)
  })
  test("the Models page brings each tab's code when the tab is opened, not with the page", async () => {
    if (!browser) return
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const asked: string[] = []
    try {
      page.on('request', (r) => {
        const chunk = r.url().match(/\/(LimitsPage|QueuePage|SummaryTab|AvailableModels|PriorityPage|RankingPage|ChainBlock)-[^/]*\.js$/)
        if (chunk) asked.push(chunk[1] as string)
      })
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Models', exact: true }).click()
      await settled(page)
      await page.getByRole('table', { name: 'Models by level', exact: true }).waitFor()
      // Routing came with the page: nothing else was asked for
      expect(asked).toEqual([])
      await page.getByRole('tab', { name: /^Limits & usage/ }).click()
      await page.getByRole('region', { name: 'Machine limits' }).waitFor()
      expect(asked).toEqual(['LimitsPage'])
      await page.getByRole('tab', { name: /^Queue/ }).click()
      await page.getByRole('region', { name: 'Waiting now' }).waitFor()
      expect(asked).toEqual(['LimitsPage', 'QueuePage'])
      await page.getByRole('tab', { name: /^Summary/ }).click()
      await page.getByRole('region', { name: 'Summary' }).waitFor()
      expect(asked).toEqual(['LimitsPage', 'QueuePage', 'SummaryTab'])
      await page.getByRole('tab', { name: /^Available models/ }).click()
      await page.getByRole('region', { name: 'Available models' }).waitFor()
      expect(asked).toEqual(['LimitsPage', 'QueuePage', 'SummaryTab', 'AvailableModels'])
      // Priority and Ranking, which were pages of their own, are tabs that come the same way: a table and its words when opened, not with Routing
      await page.getByRole('tab', { name: 'Priority', exact: true }).click()
      await page.locator('[data-priority-page]').getByRole('table', { name: 'Models by priority' }).waitFor()
      expect(asked).toEqual(['LimitsPage', 'QueuePage', 'SummaryTab', 'AvailableModels', 'PriorityPage'])
      await page.getByRole('tab', { name: 'Ranking', exact: true }).click()
      await page.locator('[data-ranking]').getByRole('table', { name: 'Model ranking' }).waitFor()
      expect(asked).toEqual(['LimitsPage', 'QueuePage', 'SummaryTab', 'AvailableModels', 'PriorityPage', 'RankingPage'])
      // a page with chains of its own asks for their editor when it opens, not before
      await settings.getByRole('button', { name: 'Agents', exact: true }).click()
      await page.getByRole('heading', { name: 'Chain', exact: true }).first().waitFor()
      await settled(page)
      expect(asked).toContain('ChainBlock')
    } finally {
      await page.close()
    }
  })
  test('a chunk that fails to load leaves the shell usable and shows a local error', async () => {
    const page = await browser!.newPage({ viewport: { width: 1280, height: 900 } })
    try {
      await page.route('**/ModelsPage-*.js', (route) => route.abort())
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Models', exact: true }).click()
      const error = settings.getByRole('alert')
      await error.waitFor()
      expect(await error.textContent()).toContain("Couldn't load this page")
      // the rest of Settings still answers: one broken page does not take the screen down
      await settings.getByRole('button', { name: 'Agents', exact: true }).click()
      expect(await settings.getByRole('button', { name: 'Agents', exact: true }).getAttribute('aria-current')).toBe('page')
    } finally {
      await page.close()
    }
  })
})
