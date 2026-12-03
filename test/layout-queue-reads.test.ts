// Settings → Models → Queue reads the queue apart from Limits & usage and less often than the snapshots come, says why when a read fails,
// and keeps the folds it kept in this browser while the list was part of Limits & usage. The tab itself is in layout-queue-tab.test.ts.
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
/** the Queue tab, opened; its list is a lazy chunk too */
async function openQueue(page: Page) {
  await openModels(page)
  await tab(page, 'Queue').click()
  await page.getByRole('region', { name: 'Waiting now' }).waitFor()
  await settled(page)
}

/** the page counting its own reads of the queue: the action's name in what it sends (SHE-165) */
async function countReads(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { queueReads: number }
    w.queueReads = 0
    const send = window.fetch
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string' && init.body.includes('"queue-view"')) w.queueReads++
      return send(input, init)
    }) as typeof window.fetch
  })
}
const readsOf = (page: Page) => page.evaluate(() => (window as unknown as { queueReads: number }).queueReads)
const clearReads = (page: Page) =>
  page.evaluate(() => {
    ;(window as unknown as { queueReads: number }).queueReads = 0
  })
/** the browser tab hidden, or shown again, as the browser tells the page */
const visible = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((to) => {
    Object.defineProperty(document, 'visibilityState', { value: to, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)

describe.skipIf(!browser)('Settings → Models → Queue reads the queue apart from Limits & usage, and less often than the snapshots come (SHE-165)', () => {
  test('the tab reads queue-view and never limits-view; 20 snapshots in 2 seconds make it read at most twice', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    const asked = new Set<string>()
    page.on('request', (r) => {
      const body = r.method() === 'POST' ? r.postData() : null
      for (const type of ['limits-view', 'queue-view']) if (body?.includes(`"${type}"`)) asked.add(type)
    })
    try {
      await countReads(page)
      await openQueue(page)
      expect(await readsOf(page)).toBeGreaterThanOrEqual(1)
      await clearReads(page)
      for (let i = 0; i < 20; i++) {
        world.emit('snapshot')
        await Bun.sleep(100)
      }
      // a burst of changes is one read that trails them, not twenty
      const sent = await readsOf(page)
      expect(sent).toBeGreaterThanOrEqual(1)
      expect(sent).toBeLessThanOrEqual(2)
      // the Limits & usage view, the costly one, was never asked for
      expect([...asked]).toEqual(['queue-view'])
    } finally {
      await page.close()
    }
  })

  test('a hidden browser tab reads nothing and reads once when it is shown again', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await countReads(page)
      await openQueue(page)
      await visible(page, 'hidden')
      await clearReads(page)
      for (let i = 0; i < 10; i++) {
        world.emit('snapshot')
        await Bun.sleep(60)
      }
      // nothing asks while it is out of sight, however many changes come
      expect(await readsOf(page)).toBe(0)
      await visible(page, 'visible')
      await until(
        () => readsOf(page),
        (n) => n >= 1,
      )
      expect(await readsOf(page)).toBe(1)
      // shown again with nothing changed in between: it reads once, too
      await visible(page, 'hidden')
      await clearReads(page)
      await Bun.sleep(200)
      expect(await readsOf(page)).toBe(0)
      await visible(page, 'visible')
      await until(
        () => readsOf(page),
        (n) => n >= 1,
      )
      expect(await readsOf(page)).toBe(1)
    } finally {
      await page.close()
    }
  })

  test('a change that lands while a read is on its way is read once more after it, and a tab shown again meanwhile waits for that read', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    // the queue's read, held on its way until the test lets it go
    let hold = false
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    await page.route('**/api/action', async (route) => {
      const a = route.request().postDataJSON() as { type?: string }
      if (hold && a.type === 'queue-view') await held
      return route.continue()
    })
    try {
      await countReads(page)
      await openModels(page)
      hold = true
      await tab(page, 'Queue').click()
      await until(
        () => readsOf(page),
        (n) => n >= 1,
      )
      // a change, and the browser tab shown again, while that read is still on its way: neither asks for another
      world.emit('snapshot')
      await visible(page, 'visible')
      await Bun.sleep(300)
      expect(await readsOf(page)).toBe(1)
      hold = false
      release()
      await page.getByRole('region', { name: 'Waiting now' }).waitFor()
      // the change that came meanwhile is read once more, and then no more
      await until(
        () => readsOf(page),
        (n) => n >= 2,
      )
      await Bun.sleep(2_300)
      expect(await readsOf(page)).toBe(2)
    } finally {
      release()
      await page.close()
    }
  })

  test('a read that fails says why, under the list when it was drawn before, and the next read that lands takes the words away', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    // the tab's own reads, refused while the test says so: the screen's error path, which a live server cannot be made to take
    let fails = false
    await page.route('**/api/action', (route) => {
      const a = route.request().postDataJSON() as { type?: string }
      return fails && a.type === 'queue-view' ? route.abort() : route.continue()
    })
    try {
      await openQueue(page)
      const failed = page.getByRole('alert').filter({ hasText: 'Failed to fetch' })
      // a change brings a read, which fails: the list stays, with the reason under it
      fails = true
      world.emit('snapshot')
      await failed.waitFor()
      await page.getByRole('region', { name: 'Waiting now' }).waitFor()
      fails = false
      await visible(page, 'visible')
      await failed.waitFor({ state: 'detached' })
      // a first read that fails leaves the words where the list would be, until a read lands
      await page.getByRole('tab', { name: /^Routing/ }).click()
      fails = true
      await page.getByRole('tab', { name: /^Queue/ }).click()
      await page.getByText('Failed to fetch').waitFor()
      expect(await page.getByRole('region', { name: 'Waiting now' }).count()).toBe(0)
      fails = false
      await visible(page, 'visible')
      await page.getByRole('region', { name: 'Waiting now' }).waitFor()
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('what the Queue tab kept in this browser while the list was part of Limits & usage', () => {
  test('the folds stored as limits:waiting are read where the Queue has none yet, and what is opened now is kept as queue:open, the old key left alone', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await page.goto(url())
      await page.evaluate(() => {
        localStorage.removeItem('queue:open')
        localStorage.setItem('limits:waiting', JSON.stringify({ queued: true }))
      })
      await openQueue(page)
      const section = (name: string) => page.getByRole('region', { name }).getByRole('button', { name, exact: true })
      // the viewer's old fold is still open, and Held for room is open by default
      expect(await section('Queued after other tasks').getAttribute('aria-expanded')).toBe('true')
      expect(await section('Held for room').getAttribute('aria-expanded')).toBe('true')
      expect(await section('Scheduled').getAttribute('aria-expanded')).toBe('false')
      await section('Scheduled').click()
      expect(await page.evaluate(() => JSON.parse(localStorage.getItem('queue:open') ?? 'null'))).toEqual({ queued: true, scheduled: true })
      expect(await page.evaluate(() => localStorage.getItem('limits:waiting'))).toBe('{"queued":true}')
      // a fresh look reads the new key
      await openQueue(page)
      expect(await section('Scheduled').getAttribute('aria-expanded')).toBe('true')
      expect(await section('Queued after other tasks').getAttribute('aria-expanded')).toBe('true')
    } finally {
      await page.evaluate(() => {
        localStorage.removeItem('queue:open')
        localStorage.removeItem('limits:waiting')
      })
      await page.close()
    }
  })
})
