// Settings → Models → Limits & usage on a phone: one card per section, space and provider, a value edited under its line, the spaces in
// queue order, in a real browser (layout.ts). What waits is the Queue tab's (layout-queue.test.ts).
import { afterAll, describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
import { setScope } from '../server/live/models.ts'
import { at, layout, settled, until } from './layout.ts'
import { piOffers } from './pi-offers.ts'

// pi lists nvidia and amd-tokenlab, which nothing in the demo uses: they are the providers under Other providers
const restorePi = piOffers()
afterAll(restorePi)
const { browser, world, url } = await layout()

/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
/** the file's tests share one world and one browser: each starts from the demo's own limits, with no column of this browser's */
async function fresh(page: Page) {
  const set = (key: string, value: string | null, place: string) => world.act({ type: 'setting', key, value, place } as never)
  await set('machine.maxTasks', null, 'm:vm-str')
  await set('space.maxTasks', '2', 'p:vm-str:gtm')
  await set('space.maxTasks', null, 'p:vm-str:herdr-projects')
  for (const place of ['all', 'm:vm-str', 'p:vm-str:gtm', 'p:vm-str:herdr-projects']) await set('models.maxAtOnce', null, place)
  await set('space.maxTasks', null, 'all')
  await page.goto(url())
  await page.evaluate(() => localStorage.removeItem('limits:columns'))
}

/** whether the second element comes after the first in the page */
const follows = (first: Locator, second: Locator) => second.elementHandle().then((h) => first.evaluate((el, other) => (el.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, h))

/** the Limits page on a desktop, opened from Settings → How Shepherdr runs */
async function openLimits(page: Page, phone = false) {
  await fresh(page)
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: 'Limits & usage' }).click()
  await settled(page)
}

describe.skipIf(!browser)('Settings → Models → Limits & usage on a phone', () => {
  test('a phone draws one card per section, space and provider, and a value opens its editor under its line', async () => {
    const page = await browser!.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openLimits(page, true)
      await page.getByRole('heading', { name: 'Machine · vm-str', exact: true }).waitFor()
      const space = page.getByRole('region', { name: 'Space gtm' })
      await space.scrollIntoViewIfNeeded()
      await space.getByRole('button', { name: /^gtm · Max tasks: 2, / }).tap()
      await page.getByRole('textbox', { name: 'Limit, from 1 to 200' }).first().waitFor()
      await page.getByRole('region', { name: 'Providers and models' }).scrollIntoViewIfNeeded()
      await page.getByRole('region', { name: 'Claude Code' }).waitFor()
      // the providers nothing uses yet, open under Other providers: a card each
      await page.getByRole('region', { name: 'NVIDIA API' }).waitFor()
    } finally {
      await page.close()
    }
  })
  test('a blocked provider moves to a final part at the bottom: the unblocked provider of a later CLI shows above it', async () => {
    const set = (value: string | null) => world.act({ type: 'setting', key: 'models.maxAtOnce', value, place: 'm:vm-str' } as never)
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openLimits(page, true)
      await set('claude.madeup-beta=0, pi.madeup-alpha=2')
      const unblocked = page.getByRole('heading', { name: 'Madeup Alpha', exact: true })
      await until(
        async () => await unblocked.count(),
        (n) => n === 1,
      )
      const heading = page.getByRole('heading', { name: 'Blocked · 0 allowed' })
      await until(
        async () => await heading.count(),
        (n) => n === 1,
      )
      const blocked = page.getByRole('heading', { name: 'Claude Code · Madeup Beta' })
      await blocked.waitFor()
      // the unblocked provider of the later CLI is above the final part, and the blocked one is under its heading
      expect(await follows(unblocked, heading)).toBe(true)
      expect(await follows(heading, blocked)).toBe(true)
    } finally {
      await set(null)
      await page.close()
    }
  })
  test('a CLI whose providers are all blocked, with models behind its line, draws its line under the CLI’s heading, not in the blocked part', async () => {
    // Claude Code's list keeps Sonnet only: Opus and Haiku are left out of it (behind its line)
    setScope('claude', ['claude-sonnet-*'])
    const set = (value: string | null) => world.act({ type: 'setting', key: 'models.maxAtOnce', value, place: 'm:vm-str' } as never)
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openLimits(page, true)
      await set('claude=0')
      const heading = page.getByRole('heading', { name: 'Claude Code' }).first()
      await heading.waitFor()
      const line = page.getByRole('button', { name: /not on the available list/ })
      await until(
        async () => await line.count(),
        (n) => n === 1,
      )
      // the CLI's line stays with its CLI's part, under the heading, above the blocked part
      expect(await follows(heading, line)).toBe(true)
      const blockedHeading = page.getByRole('heading', { name: 'Blocked · 0 allowed' })
      await blockedHeading.waitFor()
      expect(await follows(line, blockedHeading)).toBe(true)
    } finally {
      setScope('claude', undefined)
      await set(null)
      await page.close()
    }
  })
  test('on a phone each harness heading comes before its provider cards: pi, then its Spark card, then OpenCode', async () => {
    const page = await browser!.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openLimits(page, true)
      const pi = page.getByRole('heading', { name: 'pi', exact: true }).first()
      const spark = page.getByRole('region', { name: 'Spark (local)' })
      const opencode = page.getByRole('heading', { name: 'OpenCode', exact: true })
      await pi.scrollIntoViewIfNeeded()
      await spark.waitFor()
      expect(await follows(pi, spark)).toBe(true)
      expect(await follows(spark, opencode)).toBe(true)
    } finally {
      await page.close()
    }
  })
  test('a phone lists the spaces in queue order and moves one by touch', async () => {
    const set = (key: string, value: string | null, place: string) => world.act({ type: 'setting', key, value, place } as never)
    const page = await browser!.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openLimits(page, true)
      await set('space.priority', '1', 'p:vm-str:gtm')
      await set('space.priority', '2', 'p:vm-str:herdr-projects')
      const gtm = page.getByRole('region', { name: 'Space gtm' })
      await gtm.scrollIntoViewIfNeeded()
      await gtm.getByRole('button', { name: /^gtm · Priority: 1/ }).waitFor()
      const hp = page.getByRole('region', { name: 'Space herdr-projects' })
      await hp.scrollIntoViewIfNeeded()
      await hp.getByRole('button', { name: /^herdr-projects · Priority: 2/ }).waitFor()
      expect(await follows(gtm, hp)).toBe(true)
      // touch: a tap of the ↑ moves it first, renumbers both spaces and re-orders the cards
      await hp.getByRole('button', { name: 'Move herdr-projects up' }).tap()
      await hp.getByRole('button', { name: /^herdr-projects · Priority: 1/ }).waitFor()
      await gtm.getByRole('button', { name: /^gtm · Priority: 2/ }).waitFor()
      expect(await follows(hp, gtm)).toBe(true)
    } finally {
      await set('space.priority', null, 'p:vm-str:gtm')
      await set('space.priority', null, 'p:vm-str:herdr-projects')
      await page.close()
    }
  })
  test("a space's sub-limit line on a phone opens its editor under it, with the number of its runs now", async () => {
    const set = (key: string, value: string | null, place: string) => world.act({ type: 'setting', key, value, place } as never)
    const page = await browser!.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openLimits(page, true)
      // set after the page opened (opening starts from the demo's own limits): the page reads again on the change
      await set('models.maxAtOnce', 'pi.spark=4', 'm:vm-str')
      await set('models.maxAtOnce', 'pi.spark=2', 'p:vm-str:gtm')
      const space = page.getByRole('region', { name: 'Space gtm' })
      await space.scrollIntoViewIfNeeded()
      await space.getByRole('button', { name: /^pi · Spark \(local\) in gtm: 0 of 2 at once/ }).tap()
      await page.getByRole('textbox', { name: 'Limit, from 1 to 200' }).waitFor()
      await page.getByRole('button', { name: 'Cancel', exact: true }).tap()
      await page.getByRole('textbox', { name: 'Limit, from 1 to 200' }).waitFor({ state: 'detached' })
    } finally {
      await set('models.maxAtOnce', null, 'm:vm-str')
      await set('models.maxAtOnce', null, 'p:vm-str:gtm')
      await page.close()
    }
  })
})
