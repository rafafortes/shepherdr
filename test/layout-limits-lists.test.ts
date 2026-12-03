// Settings → Models, what the lists of available models decide on the screens that list providers and models: the Limits & usage
// table and the Summary draw a model its CLI's list leaves out only behind that CLI's closed line ("N models not on the available
// list · Show"), unless something runs on it (then it is a row, marked); a provider none of whose models is available is not drawn;
// a search finds what is behind a line; the + column does not offer it; and a CLI whose list is all draws every model as before.
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { setScope } from '../server/live/models.ts'
import { leftOut } from '../shared/off-list.ts'
import type { LimitsView } from '../shared/types.ts'
import { layout, rowLabels, settled } from './layout.ts'
import { piOffers } from './pi-offers.ts'

// pi's catalog is the test's own: nvidia and amd-tokenlab, both enabled in pi's settings
const restorePi = piOffers()
afterAll(restorePi)
const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const MACHINE = 'm:vm-str'
const set = (key: string, value: string | null, place = MACHINE) => world.act({ type: 'setting', key, value, place } as never)
const view = async () => (await world.act({ type: 'limits-view' } as never)) as LimitsView
afterEach(async () => {
  setScope('claude', undefined)
  setScope('pi', undefined)
  await set('models.maxAtOnce', null)
  // the working task the busy test gave Claude Code goes back to Codex's
  const task = world.tasks.find((t) => t.id === 'HP-202')
  if (task?.agent) task.agent.cli = 'Codex'
})

async function openTab(page: Page, tab: 'Limits & usage' | 'Summary', phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
  await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
  await settled(page)
  await page.getByRole('table', { name: 'Providers and models' }).or(page.locator('section[aria-label="Claude Code"]')).first().waitFor()
}
const table = (page: Page) => page.getByRole('table', { name: 'Providers and models' })
const line = (page: Page) => page.getByRole('button', { name: /^\d+ (models?|providers?) not on the available list/ })

/** Claude Code's list keeps Sonnet only: the Opus and Haiku models the demo's slots name are left out of it */
const sonnetOnly = () => setScope('claude', ['claude-sonnet-*'])

describe.skipIf(!browser)('Limits & usage: what the lists leave out is behind its CLI’s line', () => {
  test('a model the list leaves out is no row; its CLI’s line counts it, lists it with its cap when opened, and a search for it lists it with no line to open', async () => {
    sonnetOnly()
    await set('models.maxAtOnce', 'claude/claude-haiku-5-5=2')
    const v = await view()
    const claude = v.providers.find((p) => p.provider === 'claude')
    const left = (claude?.models ?? []).filter((m) => m.unavailable)
    expect(left.length).toBeGreaterThanOrEqual(2)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openTab(page, 'Limits & usage')
      const rows = await rowLabels(table(page))
      for (const m of left) expect(rows).not.toContain(m.label)
      const cli = line(page)
      await cli.waitFor()
      expect(await cli.count()).toBe(1)
      expect(await cli.textContent()).toBe(`${left.length} models not on the available list · Show`)
      await cli.click()
      const list = page.getByRole('list', { name: 'Not on the available list · Claude Code' })
      expect(await list.getByRole('listitem').count()).toBe(left.length)
      // the cap that names Haiku is there to change or take away
      expect(await list.getByRole('button', { name: /^Haiku 5\.5: .*2/ }).count()).toBe(1)
      await cli.click()
      await list.waitFor({ state: 'detached' })
      // a search for a model behind the line lists it, with its cap, and no line to open
      await page.getByRole('searchbox', { name: 'Search models' }).fill('haiku')
      await list.waitFor()
      expect(await line(page).count()).toBe(0)
      expect(await list.getByRole('listitem').count()).toBe(1)
      expect(await list.getByRole('button', { name: /^Haiku 5\.5: .*2/ }).count()).toBe(1)
      // nothing else matches: no Opus row stays, and the table itself has no row for Haiku
      expect(await rowLabels(table(page))).not.toContain('Haiku 5.5')
    } finally {
      await page.close()
    }
  })

  test('something running on a model the list leaves out keeps it a row, marked, and it is not behind the line', async () => {
    sonnetOnly()
    // HP-202, at work in the demo, runs Claude Code's default model, Opus 5.5, which the list leaves out
    const task = world.tasks.find((t) => t.id === 'HP-202')
    if (task?.agent) task.agent.cli = 'Claude Code'
    const v = await view()
    const opus = v.providers.find((p) => p.provider === 'claude')?.models.find((m) => m.key === 'claude/claude-opus-5-5')
    expect(opus).toMatchObject({ unavailable: true })
    expect(opus?.atOnce.now).toBeGreaterThan(0)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openTab(page, 'Limits & usage')
      const row = table(page)
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: /^Opus 5\.5/ }) })
      await row.waitFor()
      expect(await row.getByRole('rowheader').textContent()).toBe('Opus 5.5 · not on the available list')
      expect(await row.getByText('not on the available list').evaluate((el) => el.className)).toContain('text-need-fg')
      // Haiku is behind the line, and Opus is not counted there
      const left = (v.providers.find((p) => p.provider === 'claude')?.models ?? []).filter((m) => m.unavailable && m.key !== 'claude/claude-opus-5-5')
      expect(await line(page).textContent()).toBe(`${left.length} ${left.length === 1 ? 'model' : 'models'} not on the available list · Show`)
    } finally {
      await page.close()
    }
  })

  test('a provider none of whose models is available is not drawn, and what a cap or usage says of it is behind its CLI’s line', async () => {
    // pi keeps AMD TokenLab's models only: NVIDIA's one is left out, and nothing else of that provider is on offer
    setScope('pi', ['amd-tokenlab/*'])
    await set('models.maxAtOnce', `pi.nvidia/mistralai/mistral-large-4-1t-a52b=2, pi.nvidia=3`)
    const nvidia = (await view()).providers.find((p) => p.provider === 'pi.nvidia')
    expect(nvidia).toMatchObject({ offered: 0 })
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openTab(page, 'Limits & usage')
      // no row for pi's provider, in use or among the Other providers (OpenCode's own NVIDIA API, whose list is all, keeps its row)
      const others = (await view()).providers.filter((p) => p.name === 'NVIDIA API' && p.provider !== 'pi.nvidia').length
      expect(
        await page
          .getByRole('table', { name: /^(Providers and models|Other providers)$/ })
          .getByRole('rowheader', { name: /^NVIDIA API/ })
          .count(),
      ).toBe(others)
      const pi = line(page)
      await pi.waitFor()
      // pi's list keeps AMD TokenLab alone, so every other pi model the demo names (its providers, slots and usage) is behind the line
      // too: the line counts models, and the provider's own cap is one entry more in the list, with no word of a model
      const left = leftOut((await view()).providers, 'pi')
      const models = left.filter((x) => x.m).length
      expect(models).toBeGreaterThan(1)
      expect(await pi.textContent()).toBe(`${models} models not on the available list · Show`)
      await pi.click()
      const list = page.getByRole('list', { name: 'Not on the available list · pi' })
      const items = await list.getByRole('listitem').allTextContents()
      expect(items.length).toBe(left.length)
      expect(items.filter((t) => t.includes('NVIDIA API'))).toEqual([
        expect.stringContaining('pi · NVIDIA API · mistralai/mistral-large-4-1t-a52b'),
        expect.stringContaining('pi · NVIDIA API · no model of it is available'),
      ])
      // both caps are there to change or take away
      expect(await list.getByRole('button', { name: /3 at once/ }).count()).toBe(1)
      // a search that names the provider finds it there too, and only it
      await page.getByRole('searchbox', { name: 'Search models' }).fill('nvidia')
      await line(page).waitFor({ state: 'detached' })
      await list.waitFor()
      await list.getByRole('listitem').nth(1).waitFor()
      expect(await list.getByRole('listitem').count()).toBe(2)
    } finally {
      await page.close()
    }
  })

  test('with the list at all nothing is behind a line, nothing is marked, and every model is drawn as before', async () => {
    setScope('claude', undefined)
    await set('models.maxAtOnce', 'claude/claude-haiku-5-5=2')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openTab(page, 'Limits & usage')
      expect(await line(page).count()).toBe(0)
      expect(await page.getByText('not on the available list').count()).toBe(0)
      // Haiku has a cap, so it is a row
      expect(await rowLabels(table(page))).toContain('Haiku 5.5')
    } finally {
      await page.close()
    }
  })

  test('the + column offers what the lists keep and not what they leave out; a column that names one keeps its words', async () => {
    sonnetOnly()
    await set('models.maxAtOnce', 'claude/claude-haiku-5-5=2')
    const known = (await view()).known
    const left = known.filter((k) => k.off)
    const kept = known.filter((k) => !k.off && k.kind === 'model' && k.pattern.startsWith('claude/'))
    expect(left.map((k) => k.pattern)).toContain('claude/claude-haiku-5-5')
    expect(kept.map((k) => k.pattern)).toContain('claude/claude-sonnet-5-5')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openTab(page, 'Limits & usage')
      // the cap on Haiku made it a column of the Spaces table, named as it always was
      const spaces = page.getByRole('table', { name: 'Spaces', exact: true })
      await spaces.getByRole('columnheader', { name: /Haiku 5\.5 at once/ }).waitFor()
      await page.getByRole('button', { name: '+ column', exact: true }).click()
      const menu = page.getByRole('menu', { name: 'Add a column' })
      await menu.waitFor()
      const offered = await menu.getByRole('menuitem').allTextContents()
      for (const k of kept) if (!k.pattern.includes('haiku')) expect(offered.some((t) => t.startsWith(k.name))).toBe(true)
      // the models the list leaves out are not offered (their names are the entries' own)
      for (const k of left) expect(offered.some((t) => t.startsWith(k.name))).toBe(false)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Summary: the same rule', () => {
  test('a model the list leaves out is no row but behind its CLI’s line, and one that runs is a row, marked', async () => {
    sonnetOnly()
    await set('models.maxAtOnce', 'claude/claude-haiku-5-5=2')
    const task = world.tasks.find((t) => t.id === 'HP-202')
    if (task?.agent) task.agent.cli = 'Claude Code'
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
      await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
      await page.getByRole('tab', { name: /^Summary/ }).click()
      await page.getByRole('region', { name: 'Summary' }).waitFor()
      await settled(page)
      const summary = page.getByRole('table', { name: 'Providers and models' })
      await summary.waitFor()
      const rows = await rowLabels(summary)
      // Opus runs: a row with its mark; Haiku has only a cap: it is not a row
      expect(rows).toContain('Opus 5.5')
      expect(rows).not.toContain('Haiku 5.5')
      expect(await summary.getByText('not on the available list').count()).toBeGreaterThanOrEqual(1)
      const cli = line(page)
      await cli.waitFor()
      await cli.click()
      const list = page.getByRole('list', { name: 'Not on the available list · Claude Code' })
      expect(await list.textContent()).toContain('Haiku 5.5')
      expect(await list.getByRole('button', { name: /^Haiku 5\.5: .*2/ }).count()).toBe(1)
    } finally {
      await page.close()
    }
  })

  test('a phone draws the same: the mark on a model that runs, the line under the CLI’s cards, and nothing wider than the screen', async () => {
    sonnetOnly()
    await set('models.maxAtOnce', 'claude/claude-haiku-5-5=2')
    const task = world.tasks.find((t) => t.id === 'HP-202')
    if (task?.agent) task.agent.cli = 'Claude Code'
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openTab(page, 'Limits & usage', true)
      const card = page.locator('section[aria-label="Claude Code"]')
      await card.getByText('not on the available list').first().waitFor()
      const cli = line(page)
      await cli.scrollIntoViewIfNeeded()
      await cli.tap()
      await page.getByRole('list', { name: 'Not on the available list · Claude Code' }).waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await page.close()
    }
  })
})
