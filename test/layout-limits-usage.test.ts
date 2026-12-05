// Settings → Models → Limits & usage: each provider's usage sits beside its cap. Per CLI (what has a reading and what has none):
//   Claude Code   its own /usage (quota.claude): windows with their share and refill, the figure kept with its age when a try fails;
//   Codex         none: No reading;
//   pi            Command Code's account read on its Command Code provider (needs a key: the reason and Open Secrets), OpenCode Go's
//                 estimate on its OpenCode Go provider; its local servers (Spark…) have none;
//   OpenCode      OpenCode Go's estimate on its OpenCode Go provider; Zen and the rest have none;
//   Antigravity   none: No reading.
// A provider with none says No reading once, on its own row; its models say nothing.
// The ages are the demo's own: it counts them back from the moment this page asks (server/demo/usage.ts demoQuota), so the
// words are exact here whatever the machine's load and however long ago this file built its world (SHE-220).
import { afterAll, describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
import { parseAgy, setModels } from '../server/live/models.ts'
import { layout, openQuotaSettings, settled } from './layout.ts'

const { browser, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
if (browser) setModels('agy', parseAgy(['Fetching models...', 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)', 'gemini-3.8-flash-high\tGemini 3.8 Flash (High)'].join('\n')))
afterAll(() => setModels('agy', undefined))

async function openLimits(page: Page, phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: /^Limits & usage/ }).click()
  await settled(page)
  // the view is read once the tab is open: its tables are there when the providers' one is
  await page.getByRole('table', { name: 'Providers and models' }).or(page.locator('section[aria-label="Claude Code"]')).first().waitFor()
}
/** the row of a provider in the table: its own, the nth when a name is under two CLIs (OpenCode Go, under pi and OpenCode) */
const row = (page: Page, name: string | RegExp, nth = 0) =>
  page
    .getByRole('table', { name: /^(Providers and models|Other providers)$/ })
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name, exact: typeof name === 'string' }) })
    .nth(nth)
const usage = (r: Locator) => r.getByRole('cell').last()

describe.skipIf(!browser)('the usage beside the caps, on a desktop', () => {
  test('Claude Code has its own /usage: each window with its share and when it refills, and a failed try says so and keeps the figure with its age', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const cell = usage(row(page, 'Claude Code'))
      expect(await cell.getByRole('img', { name: '5 h: 62% used' }).count()).toBe(1)
      expect(await cell.getByRole('img', { name: 'Week: 41% used' }).count()).toBe(1)
      expect(await cell.getByText(/^refills /).count()).toBe(2)
      expect(await cell.getByText("from Claude Code's /usage, read 7 min ago").count()).toBe(1)
      expect(await cell.getByText(/^Last read failed 2 min ago: Claude Code took longer than a minute to answer\. The figure is from 7 min ago\.$/).count()).toBe(1)
      expect(await cell.getByText('No reading').count()).toBe(0)
    } finally {
      await page.close()
    }
  })

  test('Codex has no reading and says so once, on its own row; its models say nothing', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      expect(await usage(row(page, 'Codex')).textContent()).toBe('No reading')
      expect(await usage(row(page, 'Codex default')).textContent()).toBe('—')
      expect(await page.getByRole('table', { name: 'Providers and models' }).getByText('No reading', { exact: true }).count()).toBeGreaterThanOrEqual(3)
    } finally {
      await page.close()
    }
  })

  test('pi: Command Code asks for its key (no reading, and why, with Open Secrets), OpenCode Go has the estimate, a local server has none', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      expect(await usage(row(page, /^Spark \(local\)/)).textContent()).toBe('No reading')
      const key = usage(row(page, 'Command Code'))
      expect(await key.getByText("Add COMMANDCODE_API_KEY in Settings → Secrets to read Command Code's quota.").count()).toBe(1)
      expect(await key.getByText('No reading').count()).toBe(0)
      // OpenCode Go under pi: the estimate, each window tagged, with where it comes from
      const estimate = usage(row(page, 'OpenCode Go', 0))
      expect(await estimate.getByText('estimate', { exact: true }).count()).toBeGreaterThanOrEqual(1)
      expect(await estimate.getByText("estimate from Shepherdr's ledger").count()).toBe(1)
      expect(await estimate.getByText(/^ran out at ~\d+k? tokens/).count()).toBeGreaterThan(0)
      // and Open Secrets goes to the page where the key is added
      await key.getByRole('button', { name: 'Open Secrets', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Add a secret', exact: true }).waitFor()
    } finally {
      await page.close()
    }
  })

  test('OpenCode: its OpenCode Go provider has the same estimate, with its own calls; Zen has no reading', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const go = usage(row(page, 'OpenCode Go', 1))
      expect(await go.getByText("estimate from Shepherdr's ledger").count()).toBe(1)
      expect(await go.getByText('No reading').count()).toBe(0)
      expect(await usage(row(page, 'OpenCode Zen (free)')).textContent()).toBe('No reading')
    } finally {
      await page.close()
    }
  })

  test("Antigravity has no reading, said once, on its provider's row among the providers nothing uses yet", async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const agy = page.getByRole('table', { name: 'Other providers' })
      await agy.scrollIntoViewIfNeeded()
      expect(await usage(row(page, 'Antigravity')).textContent()).toBe('No reading')
      // its models are a line of their own, with no usage either
      await agy.getByRole('button', { name: /^\d+ models? with no limit/ }).click()
      expect(await agy.getByText('No reading', { exact: true }).count()).toBe(1)
    } finally {
      await page.close()
    }
  })

  test('the Quotas switches that turn a read on sit above the table, and the table is as wide as the page', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      await openQuotaSettings(page)
      const quotas = page.getByRole('region', { name: 'Quotas' })
      const table = page.getByRole('table', { name: 'Providers and models' })
      expect(((await quotas.boundingBox())?.y ?? 0) < ((await table.boundingBox())?.y ?? 0)).toBe(true)
      expect(await quotas.getByRole('switch').count()).toBeGreaterThanOrEqual(3)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
      expect(await table.evaluate((el) => el.scrollWidth <= (el.parentElement?.clientWidth ?? 0))).toBe(true)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('the usage beside the caps, on a phone', () => {
  test('a card per provider: Claude Code has its windows, Codex says No reading once, and nothing is wider than the screen', async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openLimits(page, true)
      const claude = page.locator('section[aria-label="Claude Code"]')
      await claude.scrollIntoViewIfNeeded()
      expect(await claude.getByRole('img', { name: '5 h: 62% used' }).count()).toBe(1)
      expect(await claude.getByText("from Claude Code's /usage, read 7 min ago").count()).toBe(1)
      const codex = page.locator('section[aria-label="Codex"]')
      expect(await codex.getByText('No reading', { exact: true }).count()).toBe(1)
      // a model's facts say nothing of usage
      expect(await codex.getByText('Usage', { exact: true }).count()).toBe(1)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await page.close()
    }
  })
})
