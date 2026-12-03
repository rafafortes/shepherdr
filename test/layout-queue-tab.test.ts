// Settings → Models → Queue as a tab: the number of tasks held for room on it, the way in from a space's held count on Limits &
// usage, its own read of the queue apart from Limits & usage's and how often it reads, the words when a read fails, and the folds
// it kept in this browser while the list was part of Limits & usage. What the list shows is in layout-queue.test.ts.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { layout, settled, until } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })

/** Settings → Models, on its first tab. The page is a lazy chunk: its tabs are there before settled() is asked */
async function openModels(page: Page) {
  await page.goto(url())
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
  await settled(page)
}
const selected = async (page: Page) =>
  (await page.getByRole('tab').evaluateAll((els) => els.filter((e) => e.getAttribute('aria-selected') === 'true').map((e) => e.textContent?.replace(/\d+$/, '').trim()))).join()

describe.skipIf(!browser)('the Queue tab of Settings → Models', () => {
  test('the Queue says how many tasks are held for room on its tab, and none when nothing is; the count is the list the tab opens', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const count = () => tab(page, 'Queue').locator('span').first().textContent()
      // the demo holds two tasks: the number comes with the summary, the one read the page makes for every change
      const held = Number(await until(count, (t) => Number(t) > 0))
      expect(held).toBe(2)
      expect(await tab(page, 'Queue').getAttribute('aria-description')).toBe('2 held for room')
      await tab(page, 'Queue').click()
      const waiting = page.getByRole('region', { name: 'Waiting now' })
      await waiting.waitFor()
      expect(await waiting.locator('h2 + div').textContent()).toContain(`${held} held for room`)
      // nothing held: no number, and no words for it
      world.waitingEmpty = true
      world.emit('snapshot')
      await until(
        () => tab(page, 'Queue').locator('span').count(),
        (n) => n === 0,
      )
      expect(await tab(page, 'Queue').getAttribute('aria-description')).toBeNull()
    } finally {
      world.waitingEmpty = undefined
      await page.close()
    }
  })

  test('the held part of a space’s line on Limits & usage opens the Queue tab', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      await tab(page, 'Limits & usage').click()
      const spaces = page.getByRole('table', { name: 'Spaces', exact: true })
      await spaces.waitFor()
      // gtm's one held task: its count is a button, the working count beside it stays words
      const held = spaces
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: /^gtm/ }) })
        .getByRole('button', { name: '1 held', exact: true })
      await held.waitFor()
      expect(await held.locator('xpath=..').textContent()).toBe('0 working · 1 held')
      await held.click()
      await page.getByRole('region', { name: 'Waiting now' }).waitFor()
      expect(await selected(page)).toBe('Queue')
      expect(await page.getByRole('region', { name: 'Machine limits' }).count()).toBe(0)
    } finally {
      await page.close()
    }
  })
})
