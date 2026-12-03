// Settings → Models → Limits & usage, kept short: the models with no limit, nothing running and nothing held fold into one line
// per CLI ("2 models with no limit · Show"), a search finds any model or provider, and a model a cap still names that the
// available list leaves out goes behind a closed line of its own in its CLI's group ("1 model not on the available list · Show")
// that points at Available models (what the lists leave out in every case: layout-limits-lists.test.ts).
import { afterEach, describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { setScope } from '../server/live/models.ts'
import { layout, rowLabels, settled, until } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const MACHINE = 'm:vm-str'
const caps = (value: string | null) => world.act({ type: 'setting', key: 'models.maxAtOnce', value, place: MACHINE })
afterEach(async () => {
  setScope('claude', undefined)
  await caps(null)
})

async function openLimits(page: Page, phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: /^Limits & usage/ }).click()
  await settled(page)
  await page.getByRole('searchbox', { name: 'Search models' }).waitFor()
  await page.getByRole('table', { name: 'Providers and models' }).or(page.locator('section[aria-label="Claude Code"]')).first().waitFor()
}
const providers = (page: Page) => page.getByRole('table', { name: 'Providers and models' })
const lines = (page: Page) => page.getByRole('button', { name: /^\d+ models? with no limit/ })

describe.skipIf(!browser)('the models with no limit, on a desktop', () => {
  test('one line per CLI says how many, Show lists them under their providers, and Hide folds them again', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const table = providers(page)
      // a line for each CLI that has such models, each closed
      const texts = await lines(page).allTextContents()
      expect(texts.length).toBeGreaterThanOrEqual(3)
      for (const t of texts) expect(t).toMatch(/^\d+ models? with no limit · Show$/)
      expect(await lines(page).evaluateAll((els) => els.map((e) => e.getAttribute('aria-expanded')))).toEqual(texts.map(() => 'false'))
      const before = await rowLabels(table)
      const claude = Number(texts[0]?.match(/^(\d+)/)?.[1])
      await lines(page).first().click()
      await until(
        async () => (await rowLabels(table)).length,
        (n) => n === before.length + claude,
      )
      expect(await lines(page).first().textContent()).toMatch(/ · Hide$/)
      expect(await lines(page).first().getAttribute('aria-expanded')).toBe('true')
      await lines(page).first().click()
      await until(
        async () => (await rowLabels(table)).length,
        (n) => n === before.length,
      )
      expect(await rowLabels(table)).toEqual(before)
    } finally {
      await page.close()
    }
  })

  test("a model with a cap of its own is not folded: it keeps its row, and its CLI's line goes once it has no such model left", async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const before = await lines(page).count()
      expect(await rowLabels(providers(page))).not.toContain('GPT-6-Sol')
      // Codex has one model with no limit (GPT-6-Sol) and one with a task on it: a cap on the first gives it something to show
      await caps('codex/gpt-6-sol=2')
      await until(
        async () => lines(page).count(),
        (n) => n === before - 1,
      )
      expect(await rowLabels(providers(page))).toContain('GPT-6-Sol')
      await providers(page)
        .getByRole('button', { name: /^GPT-6-Sol: \d+ of 2 at once/ })
        .waitFor()
    } finally {
      await page.close()
    }
  })

  test('a search keeps the models and providers it matches, shows quiet models without a fold, and says when nothing matches', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const table = providers(page)
      const search = page.getByRole('searchbox', { name: 'Search models' })
      const all = await rowLabels(table)
      await search.fill('deepseek')
      await until(
        async () => (await rowLabels(table)).length,
        (n) => n < all.length,
      )
      const found = await rowLabels(table)
      expect(found).toContain('deepseek-v4.1-flash')
      // the quiet models it found are listed, the folds are not in the way, and the providers it does not match are gone
      expect(await lines(page).count()).toBe(0)
      expect(found).not.toContain('Codex')
      // a provider's name finds the provider with its models
      await search.fill('codex')
      await until(
        async () => (await rowLabels(table)).includes('Codex'),
        (ok) => ok,
      )
      expect(await rowLabels(table)).not.toContain('Claude Code')
      // nothing matches: it says so
      await search.fill('zzzz-no-such-model')
      await page.getByText('No provider or model matches “zzzz-no-such-model”.').waitFor()
      // cleared, the page is as it was
      await search.fill('')
      await until(
        async () => rowLabels(table),
        (l) => l.length === all.length,
      )
    } finally {
      await page.close()
    }
  })

  test("a model a cap still names that the available list leaves out is behind its CLI's line, Not on the available list, that points at Available models", async () => {
    // Claude Code offers only its Opus models, and a cap still names Haiku
    setScope('claude', ['claude-opus-*'])
    await caps('claude/claude-haiku-5-5=2')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const line = page.getByRole('button', { name: /^\d+ models? not on the available list/ })
      await line.waitFor()
      expect(await line.textContent()).toBe('1 model not on the available list · Show')
      expect(await line.getAttribute('aria-expanded')).toBe('false')
      // it is not among the providers' own rows, and nothing else of the page is in a fold of its own for it
      expect(await rowLabels(providers(page))).not.toContain('Haiku 5.5')
      expect(
        await page
          .locator('details')
          .filter({ hasText: /^Not on the available list/ })
          .count(),
      ).toBe(0)
      await line.click()
      expect(await line.textContent()).toBe('1 model not on the available list · Hide')
      const list = page.getByRole('list', { name: 'Not on the available list · Claude Code' })
      expect(await list.getByRole('listitem').count()).toBe(1)
      expect(await list.textContent()).toContain('Haiku 5.5')
      // its cap is still there to change or take away
      expect(await list.getByRole('button', { name: /^Haiku 5\.5: .*2/ }).count()).toBe(1)
      // the words point at Move blocked models here…, which is on Available models
      const words =
        (await page
          .getByText(/Move blocked models here…/)
          .first()
          .textContent()) ?? ''
      expect(words).toContain('Move blocked models here…')
      await page.getByRole('button', { name: 'Open Available models', exact: true }).click()
      await page.getByRole('region', { name: 'Available models' }).waitFor()
      expect(await page.getByRole('tab', { name: /^Available models/ }).getAttribute('aria-selected')).toBe('true')
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('the models with no limit, on a phone', () => {
  test('a line under each CLI, the search and the fold fit a 390 px phone', async () => {
    setScope('claude', ['claude-opus-*'])
    await caps('claude/claude-haiku-5-5=2')
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openLimits(page, true)
      const first = lines(page).first()
      await first.scrollIntoViewIfNeeded()
      const text = (await first.textContent()) ?? ''
      expect(text).toMatch(/^\d+ models? with no limit · Show$/)
      const card = page.locator('section[aria-label="Claude Code"]')
      const before = await card.locator('div.border-t').count()
      await first.tap()
      await until(
        async () => card.locator('div.border-t').count(),
        (n) => n > before,
      )
      // the line of what the list leaves out is under the CLI's cards, and a search that matches it lists it with its cap
      const left = page.getByRole('button', { name: /^1 model not on the available list/ })
      await left.scrollIntoViewIfNeeded()
      expect(await left.textContent()).toBe('1 model not on the available list · Show')
      await page.getByRole('searchbox', { name: 'Search models' }).fill('haiku')
      await page.getByRole('list', { name: 'Not on the available list · Claude Code' }).waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await page.close()
    }
  })
})
