// Settings → Models → Queue: the Waiting now sections (each a level 3 heading around its button), the tasks that need you as buttons that
// open them, and a phone with 300 waiting tasks, in a real browser (layout.ts). What the list holds is in layout-queue.test.ts.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import type { LimitsQueue } from '../shared/types.ts'
import { layout, settled } from './layout.ts'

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

/** 300 waiting tasks: 200 in one queued group (for Show all), the rest in the other kinds */
function bigQueue(): LimitsQueue {
  const task = (id: string, space: string, words: string) => ({ id, space, spaceName: space, words })
  return {
    queued: Array.from({ length: 200 }, (_, i) => task(`QP-${i}`, 'herdr-projects', `After QP-${i}-x`)),
    scheduled: Array.from({ length: 50 }, (_, i) => task(`SP-${i}`, 'gtm', 'Starts Tomorrow 9:00')),
    todo: Array.from({ length: 30 }, (_, i) => task(`TP-${i}`, 'gtm', 'Added 1h ago')),
    merges: Array.from({ length: 20 }, (_, i) => task(`MP-${i}`, 'gtm', "Waiting for other's merge")),
  }
}

/** the Queue tab, opened from Settings → How Shepherdr runs → Models. Its list is a lazy chunk: the list is there before settled() is asked */
async function openQueue(page: Page, phone = false) {
  await fresh(page)
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
  await page.getByRole('tab', { name: /^Queue/ }).click()
  await page.getByRole('region', { name: 'Waiting now' }).waitFor()
  await settled(page)
}

describe.skipIf(!browser)('Settings → Models → Queue: the Waiting now sections and their buttons', () => {
  test('each section is a level 3 heading around its button, which says whether it is open and what it controls', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openQueue(page)
      const waiting = page.getByRole('region', { name: 'Waiting now' })
      // the heading holds the button (a button holding the heading would lose it to a screen reader)
      const heading = waiting.getByRole('heading', { level: 3, name: 'Held for room', exact: true })
      await heading.waitFor()
      const button = heading.getByRole('button', { name: 'Held for room', exact: true })
      expect(await button.getAttribute('aria-expanded')).toBe('true')
      const controlled = (await button.getAttribute('aria-controls')) ?? ''
      expect(controlled).toBeTruthy()
      expect(await page.locator(`#${controlled}`).count()).toBe(1)
      expect(await page.locator(`#${controlled} li[data-group]`).count()).toBeGreaterThan(0)
      // closed: it says so, the region it names is still there and empty, and the heading is still a heading
      await button.click()
      expect(await button.getAttribute('aria-expanded')).toBe('false')
      expect(await page.locator(`#${controlled} li[data-group]`).count()).toBe(0)
      await waiting.getByRole('heading', { level: 3, name: 'Held for room', exact: true }).waitFor()
      await button.click()
      expect(await button.getAttribute('aria-expanded')).toBe('true')
      // every section of it is one, in order (a heading's name is what a screen reader reads: the sign is not in it)
      expect(await waiting.getByRole('heading', { level: 3 }).count()).toBe(5)
      for (const name of ['Held for room', 'Queued after other tasks', 'Scheduled', 'Waiting for a go', 'Merges waiting']) await waiting.getByRole('heading', { level: 3, name, exact: true }).waitFor()
    } finally {
      await page.close()
    }
  })

  test('the tasks that need you are buttons that open them, one after another and never run together', async () => {
    world.queueOverride = {
      queued: [
        { id: 'HP-205', space: 'herdr-projects', spaceName: 'herdr-projects', words: 'After HP-202', need: { id: 'HP-201', words: 'waits for your reply' } },
        { id: 'HP-206', space: 'herdr-projects', spaceName: 'herdr-projects', words: 'After HP-205', need: { id: 'HP-202', words: 'waits for your reply' } },
      ],
      scheduled: [],
      todo: [],
      merges: [],
    }
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openQueue(page)
      const section = page.getByRole('region', { name: 'Queued after other tasks' })
      await section.getByRole('button', { name: 'Queued after other tasks', exact: true }).click()
      const line = section.getByText(/tasks wait behind 2 tasks that need you:/).first()
      await line.waitFor()
      // the count stays words, and the ids are the rows' own buttons, kept apart as a sentence keeps them
      expect((await line.textContent())?.trim()).toBe('2 tasks wait behind 2 tasks that need you: HP-201, HP-202')
      const ids = line.getByRole('button', { name: /^[A-Z]+-\d+$/ })
      expect(await ids.count()).toBe(2)
      await ids.nth(1).click()
      await page.waitForURL(/[?&]task=HP-202(&|$)/, { timeout: 10_000 })
    } finally {
      world.queueOverride = undefined
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Settings → Models → Queue on a phone', () => {
  test('a phone shows one card per group, the count line, and Show all 200 with 300 waiting tasks', async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    world.queueOverride = bigQueue()
    try {
      const t0 = Date.now()
      await openQueue(page, true)
      await page.getByRole('region', { name: 'Queued after other tasks' }).getByRole('button', { name: 'Queued after other tasks' }).tap()
      const group = page.locator('li[data-group="queued:herdr-projects"]')
      await group.waitFor()
      const render = Date.now() - t0
      console.log(`SHE-162 phone, 300 waiting tasks: rendered in ${render}ms`)
      expect(render).toBeLessThan(15_000)
      const waiting = page.getByRole('region', { name: 'Waiting now' })
      expect(await waiting.locator('h2 + div').textContent()).toContain('200 queued after other tasks')
      expect(await group.locator('ul > li').count()).toBe(10)
      await group.getByRole('button', { name: 'Show all 200' }).tap()
      expect(await group.locator('ul > li').count()).toBe(200)
      // each other section opens to its own cards
      for (const [name, text] of [
        ['Scheduled', 'Starts'],
        ['Waiting for a go', 'Added'],
        ['Merges waiting', 'Waiting for other'],
      ] as const) {
        const sec = page.getByRole('region', { name })
        await sec.getByRole('button', { name }).tap()
        await sec.getByText(text, { exact: false }).first().waitFor()
      }
    } finally {
      world.queueOverride = undefined
      await page.close()
    }
  })
})
