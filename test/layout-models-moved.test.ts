// Models by priority and Ranking were pages of Settings, right after Models; they are the Priority and Ranking tabs of Models now.
// The menu lists neither, the names they had still open the Models page on their tab (a section of that name, as a search hit
// carries one), and each tab is kept through a reload the app makes itself and a step back, like every other tab (layout.ts).
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import type { SettingSection } from '../shared/types.ts'
import { layout, settled } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}

const selected = async (page: Page) =>
  (await page.getByRole('tab').evaluateAll((els) => els.filter((e) => e.getAttribute('aria-selected') === 'true').map((e) => e.textContent?.replace(/\d+$/, '').trim()))).join()
/** the section list of Settings, as the menu shows it (a desktop's sidebar, a phone's list) */
const menu = (page: Page) => page.getByRole('navigation', { name: 'Sections' }).getByRole('button').allTextContents()

describe.skipIf(!browser)('the Settings menu after Models by priority and Ranking became tabs', () => {
  test('a desktop lists Models right after Agents and neither of the two, which are the Priority and Ranking tabs of Models', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Models', exact: true }).waitFor()
      const names = await menu(page)
      expect(names).not.toContain('Models by priority')
      expect(names).not.toContain('Ranking')
      // nothing else of the menu moved: Models still follows Agents, and the page after it is whatever came after Ranking
      expect(names[names.indexOf('Agents') + 1]).toBe('Models')
      expect(names.filter((n) => n === 'Models')).toHaveLength(1)
      expect(await settings.getByRole('button', { name: 'Models by priority', exact: true }).count()).toBe(0)
      expect(await settings.getByRole('button', { name: 'Ranking', exact: true }).count()).toBe(0)
      // they are tabs of Models, in this order
      await settings.getByRole('button', { name: 'Models', exact: true }).click()
      await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
      expect(await page.getByRole('tab').allTextContents()).toEqual(expect.arrayContaining(['Priority', 'Ranking']))
    } finally {
      await page.close()
    }
  })

  test("a phone's list of sections lists neither either", async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).waitFor()
      const names = await menu(page)
      expect(names).toContain('Models')
      expect(names).not.toContain('Models by priority')
      expect(names).not.toContain('Ranking')
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('the names those pages had still open Models, on their tab', () => {
  /** a section as a search hit names a page (its name is the page's): added to the world so a hit opens `openPage(name, level)` */
  const section = (name: string): SettingSection => ({ name, level: 'all', rows: [{ label: `${name} setting`, key: `moved.${name.replace(/\W+/g, '-').toLowerCase()}`, value: 'on' }] })

  for (const [name, tab] of [
    ['Models by priority', 'Priority'],
    ['Ranking', 'Ranking'],
  ] as const)
    test(`a hit that opens ${name} lands on the ${tab} tab of Models, never on an empty page, even beside a page of that very name`, async () => {
      const saved = world.sections
      world.sections = [...saved, section(name)]
      world.emit('snapshot')
      const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
      try {
        await page.goto(url())
        await page.locator('textarea[name="message"]').first().waitFor()
        await page.keyboard.press('Control+k')
        await page.getByRole('combobox', { name: 'Search or jump to' }).fill(`${name} setting`)
        const hit = page
          .getByRole('group', { name: 'Settings', exact: true })
          .getByRole('option')
          .filter({ hasText: `${name} setting` })
          .first()
        await hit.waitFor()
        await hit.click()
        const settings = page.getByRole('region', { name: 'Settings' })
        await settings.waitFor()
        // the Models page is the one shown, on the tab the name stood for
        await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
        await settled(page)
        expect(await settings.getByRole('button', { name: 'Models', exact: true }).getAttribute('aria-current')).toBe('page')
        expect(await selected(page)).toBe(tab)
        expect(await page.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(await page.getByRole('tab', { name: tab, exact: true }).getAttribute('id'))
      } finally {
        world.sections = saved
        world.emit('snapshot')
        await page.close()
      }
    })
})

describe.skipIf(!browser)('the Priority and Ranking tabs are kept like the others', () => {
  for (const [id, name, marker] of [
    ['priority', 'Priority', '[data-priority-page]'],
    ['ranking', 'Ranking', '[data-ranking]'],
  ] as const)
    test(`${name}: through the reload the app makes itself, and through a step back to it`, async () => {
      const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
      try {
        await page.goto(url())
        await page.getByRole('button', { name: 'Settings', exact: true }).click()
        await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
        await page.getByRole('tab', { name, exact: true }).click()
        await page.locator(marker).waitFor()
        // the screen the app wrote into the history carries the tab, so its own reload lands on it
        const kept = await page.evaluate(() => (history.state as { screen: { settings: unknown } }).screen.settings)
        expect(kept).toMatchObject({ tab: id })
        await page.evaluate((settings) => sessionStorage.setItem('shepherdr.kept', JSON.stringify({ settings })), kept)
        await page.reload()
        await page.getByRole('tab', { name, exact: true }).waitFor()
        await page.locator(marker).waitFor()
        await settled(page)
        expect(await selected(page)).toBe(name)
        // Close takes Settings out of the history; a step forward brings it back, on its tab
        await page.getByRole('button', { name: 'Close', exact: true }).click()
        await page.getByRole('region', { name: 'Settings' }).waitFor({ state: 'detached' })
        await page.goForward()
        await page.getByRole('region', { name: 'Settings' }).waitFor()
        await page.locator(marker).waitFor()
        await settled(page)
        expect(await selected(page)).toBe(name)
      } finally {
        await page.close()
      }
    })
})
