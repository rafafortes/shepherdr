// A CLI whose list of available models is none (`<cli>.models = none`) offers no model, so Limits & usage and the Summary draw none
// of it: no provider and no model is a row, and what a cap, a slot or usage still says of it is behind that CLI's one closed line
// ("N models not on the available list · Show"), its own cap as one entry, as for a provider none of whose models is available.
// What runs on it, or is held on it, stays a row, marked; the CLI's own default (Codex default) is covered too. At 1440 px and on
// a phone (390 px).
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { scopePatterns, setScope } from '../server/live/models.ts'
import { fullyOff, leftOut } from '../shared/off-list.ts'
import type { LimitsView, ModelsSummary } from '../shared/types.ts'
import { layout, rowLabels, settled } from './layout.ts'
import { piOffers } from './pi-offers.ts'

// pi's catalog is the test's own, as in the other Limits tests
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
  for (const kind of ['claude', 'codex', 'pi', 'agy']) setScope(kind, undefined)
  await set('models.maxAtOnce', null)
})

async function openTab(page: Page, tab: 'Limits & usage' | 'Summary', phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
  await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
  await settled(page)
  await page
    .getByRole('table', { name: 'Providers and models' })
    .or(page.locator('section[aria-label="Claude Code"]'))
    .or(page.getByRole('button', { name: /not on the available list/ }))
    .first()
    .waitFor()
}
const table = (page: Page) => page.getByRole('table', { name: 'Providers and models' })
const line = (page: Page) => page.getByRole('button', { name: /^\d+ (models?|providers?) not on the available list/ })

/** Claude Code's own cap, and one on a model: what is left to say of a CLI that offers no model */
const capped = () => set('models.maxAtOnce', 'claude=3, claude/claude-haiku-5-5=2')
const claudeRow = async () => {
  const claude = (await view()).providers.find((p) => p.provider === 'claude')
  if (!claude) throw new Error('no claude provider')
  return claude
}

describe.skipIf(!browser)('a CLI whose list is none: Limits & usage and the Summary draw none of it', () => {
  test('no provider and no model is a row; the CLI’s one closed line lists what still names it, its own cap as one entry', async () => {
    setScope('claude', scopePatterns('none'))
    await capped()
    const claude = await claudeRow()
    expect(claude).toMatchObject({ noModels: true })
    expect(fullyOff(claude)).toBe(true)
    expect(claude.models.every((m) => m.unavailable)).toBe(true)
    const left = leftOut((await view()).providers, 'claude')
    const models = left.filter((x) => x.m).length
    expect(models).toBeGreaterThan(1)
    // the provider's own cap is one entry more, with no word of a model
    expect(left.filter((x) => !x.m).map((x) => x.p.provider)).toEqual(['claude'])
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openTab(page, 'Limits & usage')
      const rows = await rowLabels(table(page))
      expect(rows).not.toContain('Claude Code')
      for (const m of claude.models) expect(rows).not.toContain(m.label)
      const cli = line(page)
      await cli.waitFor()
      expect(await cli.textContent()).toBe(`${models} models not on the available list · Show`)
      await cli.click()
      const list = page.getByRole('list', { name: 'Not on the available list · Claude Code' })
      await list
        .getByRole('listitem')
        .nth(left.length - 1)
        .waitFor()
      expect(await list.getByRole('listitem').count()).toBe(left.length)
      expect(await list.textContent()).toContain('Claude Code · no model of it is available')
      // both caps are there to change or take away
      expect(await list.getByRole('button', { name: /3 at once/ }).count()).toBe(1)
      expect(await list.getByRole('button', { name: /^Haiku 5\.5: .*2/ }).count()).toBe(1)
      // the + column offers nothing of it: what it still names is marked off
      const known = (await view()).known.filter((k) => k.pattern === 'claude' || k.pattern.startsWith('claude/'))
      expect(known.length).toBeGreaterThan(1)
      expect(known.every((k) => k.off)).toBe(true)
    } finally {
      await page.close()
    }
  })

  test('an agent running on the CLI’s own default keeps that row, marked, and no other model of it is a row', async () => {
    setScope('codex', scopePatterns('none'))
    // HP-202, at work in the demo, runs Codex's own default: no model of it is on offer, and it is still running
    const v = await view()
    const codex = v.providers.find((p) => p.provider === 'codex')
    const own = codex?.models.find((m) => m.label === 'Codex default')
    expect(own).toMatchObject({ unavailable: true })
    expect(own?.now.agents).toBeGreaterThan(0)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openTab(page, 'Limits & usage')
      const row = table(page)
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: /^Codex default/ }) })
      await row.waitFor()
      expect(await row.getByRole('rowheader').textContent()).toBe('Codex default · not on the available list')
      // the other models of Codex are not rows, and the CLI's line does not count the one that runs
      const rows = await rowLabels(table(page))
      for (const m of (codex?.models ?? []).filter((x) => x.label !== 'Codex default')) expect(rows).not.toContain(m.label)
      expect(leftOut(v.providers, 'codex').map((x) => x.m?.label)).not.toContain('Codex default')
    } finally {
      await page.close()
    }
  })

  test('the Summary draws the same, and warns about what names it; a phone’s cards leave it out', async () => {
    setScope('claude', scopePatterns('none'))
    await capped()
    const claude = await claudeRow()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openTab(page, 'Summary')
      await page.getByRole('region', { name: 'Summary' }).waitFor()
      const rows = await rowLabels(table(page))
      expect(rows).not.toContain('Claude Code')
      for (const m of claude.models) expect(rows).not.toContain(m.label)
      await line(page).waitFor()
      // what names it warns, in the Summary's own words
      const summary = (await world.act({ type: 'models-summary' } as never)) as ModelsSummary
      expect(summary.warnings.some((w) => w.id.startsWith('unavailable:') && w.words.includes('Claude Code, which offers no model'))).toBe(true)
    } finally {
      await page.close()
    }
    const phone = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openTab(phone, 'Limits & usage', true)
      const cli = line(phone)
      await cli.scrollIntoViewIfNeeded()
      expect(await phone.locator('section[aria-label="Claude Code"]').count()).toBe(0)
      await cli.tap()
      await phone.getByRole('list', { name: 'Not on the available list · Claude Code' }).waitFor()
      expect(await phone.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await phone.close()
    }
  })
})
