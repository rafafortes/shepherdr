// Settings → Models is one page of five tabs: a real tablist (arrow keys, Home and End), Routing first, each other tab's code
// brought in when it is opened, the tab kept through a reload and a step back, the count of warnings on Summary and of the tasks
// held for room on the Queue, a phone that fits all five; and Routing's "When the primary is back" at each level.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { layout, settled, until } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const vm = () => world.stores['vm-str']

async function openModels(page: Page, phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Models', exact: true }).click()
  // the page is a lazy chunk: its tabs are there before settled() is asked, or it answers for the screen before the page
  await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
  await settled(page)
  return settings
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name: new RegExp(`^${name}`) })
const selected = async (page: Page) =>
  (await page.getByRole('tab').evaluateAll((els) => els.filter((e) => e.getAttribute('aria-selected') === 'true').map((e) => e.textContent?.replace(/\d+$/, '').trim()))).join()

describe.skipIf(!browser)('the tabs of Settings → Models on a desktop', () => {
  test('a real tablist: Routing first and selected, the others in their order, the panel labelled by its tab, one tab in the tab order', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const list = page.getByRole('tablist', { name: 'Models', exact: true })
      expect(await list.getByRole('tab').evaluateAll((els) => els.map((e) => e.textContent?.replace(/\d+$/, '').trim()))).toEqual(['Routing', 'Available models', 'Limits & usage', 'Queue', 'Summary'])
      expect(await selected(page)).toBe('Routing')
      const panel = page.getByRole('tabpanel')
      expect(await panel.getAttribute('aria-labelledby')).toBe(await tab(page, 'Routing').getAttribute('id'))
      expect(await tab(page, 'Routing').getAttribute('aria-controls')).toBe(await panel.getAttribute('id'))
      // only the tab shown is in the tab order: the others are reached by the arrow keys
      expect(await list.getByRole('tab').evaluateAll((els) => els.map((e) => e.getAttribute('tabindex')))).toEqual(['0', '-1', '-1', '-1', '-1'])
      // Routing is what the page opens on: its table, its profiles bar and the way back
      await page.getByRole('table', { name: 'Models by level', exact: true }).waitFor()
      await page.getByRole('region', { name: 'Profiles' }).waitFor()
      await page.getByRole('region', { name: 'When the primary is back' }).waitFor()
    } finally {
      await page.close()
    }
  })

  test('the arrow keys move along the tabs and show the one they land on; Home and End go to the ends; the ends wrap', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      await tab(page, 'Routing').focus()
      await page.keyboard.press('ArrowRight')
      expect(await selected(page)).toBe('Available models')
      expect(await tab(page, 'Available models').evaluate((el) => document.activeElement === el)).toBe(true)
      await page.getByRole('region', { name: 'Available models' }).waitFor()
      await page.keyboard.press('ArrowRight')
      expect(await selected(page)).toBe('Limits & usage')
      // the Queue is the next tab, and its body comes in when it is shown
      await page.keyboard.press('ArrowRight')
      expect(await selected(page)).toBe('Queue')
      await page.getByRole('region', { name: 'Waiting now' }).waitFor()
      await page.keyboard.press('ArrowRight')
      expect(await selected(page)).toBe('Summary')
      await page.keyboard.press('Home')
      expect(await selected(page)).toBe('Routing')
      await page.keyboard.press('End')
      expect(await selected(page)).toBe('Summary')
      await page.getByRole('region', { name: 'Summary' }).waitFor()
      await page.keyboard.press('ArrowRight')
      expect(await selected(page)).toBe('Routing')
      await page.keyboard.press('ArrowLeft')
      expect(await selected(page)).toBe('Summary')
      await page.keyboard.press('Home')
      expect(await selected(page)).toBe('Routing')
      await page.getByRole('table', { name: 'Models by level', exact: true }).waitFor()
      // a key that is none of those leaves the tab where it is
      await page.keyboard.press('a')
      expect(await selected(page)).toBe('Routing')
    } finally {
      await page.close()
    }
  })

  test('the tab shown is kept: through a reload the app makes itself, and through a step back to it; Routing links to Limits & usage', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      // Routing's own words point at the tab that holds the caps
      await settings.getByRole('button', { name: 'Limits & usage', exact: true }).click()
      expect(await selected(page)).toBe('Limits & usage')
      await page.getByRole('region', { name: 'Machine limits' }).waitFor()
      // the app's own reload (for a new build) keeps the screen it wrote into the history, the tab among it: it lands on the same tab
      const kept = await page.evaluate(() => (history.state as { screen: { settings: unknown } }).screen.settings)
      expect(kept).toMatchObject({ tab: 'limits' })
      await page.evaluate((settings) => sessionStorage.setItem('shepherdr.kept', JSON.stringify({ settings })), kept)
      await page.reload()
      await settled(page)
      await tab(page, 'Limits & usage').waitFor()
      expect(await selected(page)).toBe('Limits & usage')
      await page.getByRole('region', { name: 'Machine limits' }).waitFor()
      // Close takes Settings out of the history; a step forward brings it back, on its tab
      await page.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).waitFor({ state: 'detached' })
      await page.goForward()
      await page.getByRole('region', { name: 'Settings' }).waitFor()
      await settled(page)
      expect(await selected(page)).toBe('Limits & usage')
    } finally {
      await page.close()
    }
  })

  test('a tab that fails to load says so inside its panel, and the others still answer', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await page.route('**/LimitsPage-*.js', (route) => route.abort())
      await openModels(page)
      await tab(page, 'Limits & usage').click()
      const panel = page.getByRole('tabpanel')
      await panel.getByRole('alert').waitFor()
      expect(await panel.getByRole('alert').textContent()).toContain("Couldn't load this page")
      // the tablist is whole: another tab opens
      await tab(page, 'Routing').click()
      await page.getByRole('table', { name: 'Models by level', exact: true }).waitFor()
      await tab(page, 'Available models').click()
      await page.getByRole('region', { name: 'Available models' }).waitFor()
    } finally {
      await page.close()
    }
  })

  test('Summary says how many warnings it has on its tab, and the count follows Hide', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const count = () => tab(page, 'Summary').locator('span').first().textContent()
      const first = Number(await until(count, (t) => Number(t) > 0))
      expect(first).toBeGreaterThan(0)
      expect(await tab(page, 'Summary').getAttribute('aria-description')).toBe(`${first} ${first === 1 ? 'warning' : 'warnings'}`)
      await tab(page, 'Summary').click()
      const hide = page.getByRole('region', { name: 'Warnings' }).getByRole('button', { name: /^Hide for this session/ })
      await hide.first().click()
      await until(
        async () => (first === 1 ? await tab(page, 'Summary').locator('span').count() : Number(await count())),
        (n) => n === (first === 1 ? 0 : first - 1),
      )
      // the warnings stay hidden through the session: no badge says more than the Summary shows
      expect(await page.getByRole('region', { name: 'Warnings' }).getByRole('listitem').count()).toBe(first - 1)
    } finally {
      await page.close()
    }
  })

  test('Available models is the tab body, with no fold around it and its CLIs folded one to a line', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      await tab(page, 'Available models').click()
      const section = page.getByRole('region', { name: 'Available models' })
      await section.waitFor()
      expect(await page.getByRole('tabpanel').locator('details').count()).toBe(0)
      expect(await section.getByRole('button', { name: /^Claude Code/ }).getAttribute('aria-expanded')).toBe('false')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('When the primary is back, under the Routing table', () => {
  const reset = async () => {
    for (const store of Object.values(world.stores)) for (const l of ['all', 'machine', { space: 'gtm' }] as const) store.set('backup.watchReturn', null, l)
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
  }
  const button = (page: Page, level: string, value: string) => page.getByRole('button', { name: `${level} · When the primary is back: ${value}`, exact: true })

  test('each level has its own value with where it comes from; a change is written at that level and Reset takes it back', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const section = page.getByRole('region', { name: 'When the primary is back' })
      // its four levels are listed before they are read: allTextContents() reads what is there, and waits for nothing
      await section.locator('li').nth(3).waitFor()
      expect(await section.locator('li').allTextContents()).toEqual([
        expect.stringContaining('Everywhere'),
        expect.stringContaining('vm-str'),
        expect.stringContaining('gtm'),
        expect.stringContaining('herdr-projects'),
      ])
      // nothing is set: every level reads the default, and says so
      expect(await section.getByText('From default').count()).toBe(4)
      await button(page, 'Everywhere', 'Go back').click()
      await page.getByRole('menuitemradio', { name: 'Tell me', exact: true }).click()
      await until(
        async () => vm().pick('backup.watchReturn', 'all').value,
        (v) => v === 'tell me',
      )
      // the levels that set nothing follow it, and name Everywhere
      await button(page, 'gtm', 'Tell me').waitFor()
      expect(await section.getByText('From Everywhere').count()).toBe(3)
      // a space of its own: its value is its own, set here, with a Reset
      await button(page, 'gtm', 'Tell me').click()
      await page.getByRole('menuitemradio', { name: 'Off', exact: true }).click()
      await until(
        async () => vm().pick('backup.watchReturn', { space: 'gtm' }),
        (p) => p.value === 'off' && p.from === 'space',
      )
      expect(vm().pick('backup.watchReturn', 'all').value).toBe('tell me')
      await section.getByRole('button', { name: 'Reset gtm · When the primary is back to inherited', exact: true }).click()
      await button(page, 'gtm', 'Tell me').waitFor()
      expect(vm().pick('backup.watchReturn', { space: 'gtm' }).from).not.toBe('space')
    } finally {
      await reset()
      await page.close()
    }
  })
})

describe.skipIf(!browser)('the tabs of Settings → Models on a phone', () => {
  test('the five tabs fit a 390 px phone with the page still, the counts take no width, each opens its body, and a tap shows it', async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openModels(page, true)
      const list = page.getByRole('tablist', { name: 'Models', exact: true })
      // every tab is on the screen at once, a finger's height each, and the page does not scroll sideways
      expect(await list.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      expect(await list.getByRole('tab').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))).toEqual([44, 44, 44, 44, 44])
      // no tab's words run past its own box, with the counts on Queue and Summary in their corners
      expect(await list.getByRole('tab').evaluateAll((els) => els.map((e) => e.scrollWidth <= e.clientWidth))).toEqual([true, true, true, true, true])
      expect(await tab(page, 'Queue').locator('span').count()).toBe(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      for (const [name, body] of [
        ['Available models', 'Available models'],
        ['Limits & usage', 'Machine limits'],
        ['Queue', 'Waiting now'],
        ['Summary', 'Summary'],
      ] as const) {
        await tab(page, name).tap()
        await page.getByRole('region', { name: body, exact: true }).waitFor()
        expect(await selected(page)).toBe(name)
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      }
    } finally {
      await page.close()
    }
  })
})
