// Settings → Models → Priority, the section Models kept for a priority (src/KeptModels.tsx): it lists what is kept at the row
// chosen (Everywhere, this machine or a space), adds a provider or model at a level, changes a level, removes one, and refuses a
// text that is no pattern. On a desktop and on a phone, in a real browser (layout.ts) on the demo world.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import type { Action } from '../shared/types.ts'
import { layout, settled } from './layout.ts'

const { browser, world, url } = await layout()
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
// the demo's own answers, in place of a refusal the demo never gives
let refuse: ((a: Action) => unknown) | undefined
const act = world.act.bind(world)
world.act = async (a: Action) => refuse?.(a) ?? act(a)

/** Settings → Models → Priority, as the priority-page tests open it */
async function openPage(page: Page, phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: 'Priority', exact: true }).click()
  await page.locator('[data-priority-page]').waitFor()
  await settled(page)
  return settings
}

const section = (page: Page) => page.getByRole('region', { name: 'Models kept for a priority' })
const kept = (page: Page) => section(page).getByRole('list', { name: 'Kept models' })

describe.skipIf(!browser)('Settings → Models → Priority: models kept for a priority', () => {
  test('desktop: lists what is kept at the row chosen, adds one at a level, changes its level and removes it', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openPage(page)
      expect(await section(page).getByRole('heading', { name: 'Kept for a priority' }).count()).toBe(1)
      // nothing is kept at Everywhere in the demo: the section says so, and the row to write at is Everywhere
      expect(await section(page).getByRole('combobox', { name: 'Set for' }).inputValue()).toBeTruthy()
      expect(await kept(page).count()).toBe(0)
      expect(await section(page).textContent()).toContain('Nothing is kept')
      // a model, kept for High and above: written at Everywhere, and listed with its words and its level
      await section(page).getByRole('combobox', { name: 'Model or provider to keep' }).fill('claude/claude-haiku-5-5')
      await section(page).getByRole('button', { name: 'Keep for this level' }).click()
      await settled(page)
      const item = kept(page).getByRole('listitem')
      expect(await item.count()).toBe(1)
      expect(await item.getAttribute('data-kept')).toBe('claude/claude-haiku-5-5')
      expect(await item.getByRole('button', { name: 'high', exact: true }).getAttribute('aria-pressed')).toBe('true')
      // its level moves to Critical, and back out of the list when removed
      await item.getByRole('button', { name: 'critical', exact: true }).click()
      await settled(page)
      expect(await kept(page).getByRole('listitem').getByRole('button', { name: 'critical', exact: true }).getAttribute('aria-pressed')).toBe('true')
      await kept(page)
        .getByRole('listitem')
        .getByRole('button', { name: /^Remove / })
        .click()
      await settled(page)
      expect(await kept(page).count()).toBe(0)
    } finally {
      await page.close()
    }
  })

  test('a text that is no pattern or level is refused where it is typed, and a model kept twice is refused', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openPage(page)
      await section(page).getByRole('combobox', { name: 'Model or provider to keep' }).fill('Haiku 5.5')
      await section(page).getByRole('button', { name: 'Keep for this level' }).click()
      expect(await section(page).getByRole('status').first().textContent()).toContain('is no provider or model')
      await section(page).getByRole('combobox', { name: 'Model or provider to keep' }).fill('pi.anthropic')
      await section(page).getByRole('button', { name: 'Keep for this level' }).click()
      await settled(page)
      await section(page).getByRole('combobox', { name: 'Model or provider to keep' }).fill('pi.anthropic')
      await section(page).getByRole('button', { name: 'Keep for this level' }).click()
      await settled(page)
      expect(await section(page).textContent()).toContain('is kept already')
      // the demo world is shared by the tests of this file: the entry this one keeps is taken out again
      await kept(page)
        .locator('[data-kept="pi.anthropic"]')
        .getByRole('button', { name: /^Remove / })
        .click()
      await settled(page)
    } finally {
      await page.close()
    }
  })

  test('a kept model sitting in Normal’s chain is named in the section, with its chain and slot', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openPage(page)
      // Codex is Normal's backup in the demo: kept for High, the section names the chain and the slot, and the Summary carries it
      await section(page).getByRole('combobox', { name: 'Model or provider to keep' }).fill('codex')
      await section(page).getByRole('button', { name: 'Keep for this level' }).click()
      await settled(page)
      expect(await section(page).getByRole('status').first().textContent()).toContain('is kept for high priority and above, but it is')
      expect(await section(page).getByRole('status').first().textContent()).toContain('in the Normal chain')
      await kept(page)
        .locator('[data-kept="codex"]')
        .getByRole('button', { name: /^Remove / })
        .click()
      await settled(page)
      expect(await kept(page).count()).toBe(0)
    } finally {
      await page.close()
    }
  })

  test('a phone gets the section in one column, with its buttons inside the page', async () => {
    const ctx = await chrome().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    try {
      await openPage(page, true)
      const box = await section(page).boundingBox()
      expect(box).not.toBeNull()
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390)
      await section(page).getByRole('combobox', { name: 'Model or provider to keep' }).fill('pi.anthropic')
      await section(page).getByRole('button', { name: 'Keep for this level' }).click()
      await settled(page)
      expect(await kept(page).getByRole('listitem').count()).toBe(1)
      const btn = await section(page).getByRole('button', { name: 'Keep for this level' }).boundingBox()
      expect((btn?.x ?? 0) + (btn?.width ?? 0)).toBeLessThanOrEqual(390)
    } finally {
      await ctx.close()
    }
  })
})
