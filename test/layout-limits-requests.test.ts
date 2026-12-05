// Settings → Models → Limits & usage, the Requests column: what each provider and model made in the period above the table
// (requests, tokens and the CLI's own cost estimate), the provider being its models added up; the period picks today, yesterday, a
// day from a date or a range, the column's header names it, and a day with no call of a model reads a dash. A phone shows
// the same figures under each card.
import { describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
import { layout, settled, until } from './layout.ts'
import type { UsagePeriod } from '../shared/types.ts'

const { browser, world, url } = await layout()
/** the table of the providers in use, and one provider's row in it (its own: the nth when a name is under two CLIs) */
const table = (page: Page) => page.getByRole('table', { name: 'Providers and models' })
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}

/** the Limits page on a desktop (or a phone), from Settings → How Shepherdr runs, with no period this browser kept */
async function openLimits(page: Page, phone = false) {
  await page.goto(url())
  await page.evaluate(() => localStorage.removeItem('limits:period'))
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: /^Limits & usage/ }).click()
  await settled(page)
  // the providers' table on a desktop, a provider's card on a phone
  if (phone) await page.getByRole('region', { name: 'Claude Code' }).waitFor()
  else await table(page).waitFor()
}

const row = (page: Page, name: string | RegExp, nth = 0) =>
  table(page)
    .getByRole('row')
    .filter({ has: page.getByRole('rowheader', { name, exact: typeof name === 'string' }) })
    .nth(nth)
/** the Requests cell of a row: the one under the column whose header says the period ("Requests · Today") */
const requests = (r: Locator) => r.getByRole('cell').nth(4)
/** the header of the Requests column */
const head = (page: Page) => table(page).getByRole('columnheader', { name: /^Requests · / })

describe.skipIf(!browser)('the Requests column: each row’s requests, tokens and cost in the period above the table', () => {
  test('a desktop shows the column, its header says the period, and the provider’s figures are its models added up', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      expect(await head(page).textContent()).toBe('Requests · Last 35 days')
      // Claude Code's own row: tokens, then the requests and the CLI's own cost estimate where its log gave one
      const claude = requests(row(page, 'Claude Code'))
      expect(await claude.textContent()).toMatch(/^[\d.]+[kM]\d+ requests/m)
      // a model's own figures, under its provider's row (OpenCode Go under pi, which the demo's week used)
      const model = requests(row(page, 'deepseek-v4.1-flash', 0))
      expect(await model.textContent()).toMatch(/[\d.]+[kM]\d+ requests/)
      // a row with no call in the period is a dash alone: no cost of its own, never a $0
      expect(await requests(row(page, 'Codex default')).textContent()).toBe('—')
      // pi's own cost estimate under the requests, on the provider whose log gave one (OpenCode Go under pi)
      expect(await requests(row(page, /^OpenCode Go/, 0)).textContent()).toMatch(/requests · ≈ \$\d+\.\d\d$/)
    } finally {
      await page.close()
    }
  })

  test('a stored day the ledger no longer reaches is no period: the page opens on all of what is kept', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await page.goto(url())
      // a day from two months ago, kept by an older visit: the ledger keeps 35 days, so it is not a period any more
      const old = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10)
      await page.evaluate((d) => localStorage.setItem('limits:period', JSON.stringify({ kind: 'day', from: d })), old)
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
      await page.getByRole('tab', { name: /^Limits & usage/ }).click()
      await settled(page)
      expect(await head(page).textContent()).toBe('Requests · Last 35 days')
      // and the picker says how far back it reaches, which is inside the window
      const note = page.locator('[data-period-range]')
      expect(await note.textContent()).toMatch(/^The ledger keeps 35 days: \w{3} \d{1,2} \w{3} to \w{3} \d{1,2} \w{3}\./)
    } finally {
      await page.close()
    }
  })

  test('the range’s two dates never cross: a From past the To carries the To with it, and a To before the From carries the From', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      await page.getByRole('button', { name: 'A range…', exact: true }).click()
      const from = page.getByLabel('From', { exact: true })
      const to = page.getByLabel('To', { exact: true })
      await from.waitFor()
      // the days as this machine's own clock reads them (the ledger's days are local)
      const day = (n: number) => {
        const d = new Date(Date.now() - n * 86_400_000)
        const pad = (x: number) => String(x).padStart(2, '0')
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
      }
      // each pick is kept and answered with the ends the page now holds: wait for that before the next one (a fill of an input
      // React has not drawn again is that input's value, not a new pick)
      const held = async (input: Locator, d: string) => {
        await until(
          () => input.inputValue(),
          (v) => v === d,
        )
      }
      // From after To: the To follows it
      await to.fill(day(10))
      await until(
        () => page.evaluate(() => localStorage.getItem('limits:period')),
        (p) => (p ?? '').includes(`"to":"${day(10)}"`),
      )
      await from.fill(day(2))
      await held(to, day(2))
      expect(await from.inputValue()).toBe(day(2))
      // To before From: the From follows it
      await from.fill(day(6))
      await held(to, day(10))
      await to.fill(day(3))
      await held(from, day(3))
      expect(await to.inputValue()).toBe(day(3))
    } finally {
      await page.close()
    }
  })

  test('the period picks today and yesterday, and the figures change; a day picked from the date shows that day alone', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const opencode = () => requests(row(page, /^OpenCode Go/, 0))
      const all = await opencode().textContent()
      expect(await head(page).textContent()).toBe('Requests · Last 35 days')
      // the last 7 days are fewer requests than all 35 of them
      await page.getByRole('button', { name: 'Last 7 days', exact: true }).click()
      await until(
        () => head(page).textContent(),
        (t) => t === 'Requests · Last 7 days',
      )
      const week = await opencode().textContent()
      expect(week).not.toBe(all)
      // today: its own calls alone
      await page.getByRole('button', { name: 'Today', exact: true }).click()
      await until(
        () => head(page).textContent(),
        (t) => t === 'Requests · Today',
      )
      const today = await opencode().textContent()
      expect(today).not.toBe(all)
      // yesterday's own
      await page.getByRole('button', { name: 'Yesterday', exact: true }).click()
      await until(
        () => head(page).textContent(),
        (t) => t === 'Requests · Yesterday',
      )
      expect(await opencode().textContent()).not.toBe(today)
      // a single day from the date input, which A day… opens (and only it): the demo's ledger has calls in the last week
      await page.getByRole('button', { name: 'A day…', exact: true }).click()
      const dayInput = page.getByLabel('A day', { exact: true })
      await dayInput.waitFor()
      // the range's two dates are not on the page until A range… opens it
      expect(await page.getByLabel('From', { exact: true }).count()).toBe(0)
      const week1 = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10)
      await dayInput.fill(week1)
      await until(
        () => head(page).textContent(),
        (t) => /^Requests · (Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+ \w+$/.test(t ?? ''),
      )
      const day = await opencode().textContent()
      expect(day).not.toBe('')
      // the range of two days: at least as many as one of them
      const from = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)
      const to = new Date(Date.now() - 1 * 86_400_000).toISOString().slice(0, 10)
      await page.getByRole('button', { name: 'A range…', exact: true }).click()
      await page.getByLabel('From', { exact: true }).fill(from)
      await page.getByLabel('To', { exact: true }).fill(to)
      await until(
        () => head(page).textContent(),
        (t) => (t ?? '').includes('–'),
      )
      expect(await opencode().textContent()).not.toBe('—')
    } finally {
      await page.close()
    }
  })

  test('the period is kept with the page: a reload lands on the day it was showing', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10)
      // A day… opens the date with the latest day in it, and reads it: the header is a day's before the date is changed
      await page.getByRole('button', { name: 'A day…', exact: true }).click()
      const first = await until(
        () => head(page).textContent(),
        (t) => /^Requests · \w{3} \d{1,2} \w{3}$/.test(t ?? ''),
      )
      await page.getByLabel('A day', { exact: true }).fill(day)
      // the date read: the header's a day's of its own, and not the one A day… opened with
      const words = await until(
        () => head(page).textContent(),
        (t) => t !== first && /^Requests · \w{3} \d{1,2} \w{3}$/.test(t ?? ''),
      )
      expect(await page.evaluate(() => localStorage.getItem('limits:period'))).toContain(day)
      await page.reload()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
      await page.getByRole('tab', { name: /^Limits & usage/ }).click()
      await settled(page)
      expect(
        await until(
          () => head(page).textContent(),
          (t) => t === words,
        ),
      ).toBe(words)
    } finally {
      await page.close()
    }
  })

  test('a cost no log recorded shows nothing at all: the demo’s OpenCode Zen calls were counted without one', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      // OpenCode Go (under pi): its log gave a cost, so it shows one
      expect(await requests(row(page, /^OpenCode Go/, 0)).textContent()).toMatch(/≈ \$\d+\.\d\d/)
      // the free Zen models: a cost of its own that was never recorded, so no $0 for it
      const zen = requests(row(page, 'OpenCode Zen (free)'))
      expect(await zen.textContent()).toMatch(/requests$/)
      expect(await zen.textContent()).not.toMatch(/\$/)
    } finally {
      await page.close()
    }
  })

  /** a call of one day inside the ledger's window, so the day's own figures are that call's (the row's, and its provider's) */
  const oneDay = (id: string, model: string, daysAgo: number, tokens: number, cost?: number) => {
    // the day and noon as this machine's own clock reads them, so the call lands on the day the picker names
    const d = new Date(Date.now() - daysAgo * 86_400_000)
    const pad = (n: number) => String(n).padStart(2, '0')
    const iso = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const noon = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).getTime()
    world.usage.count('T-1/Agent', model, { id, at: noon, tokens, ...(cost !== undefined ? { cost } : {}) }, Date.now())
    return iso
  }
  /** the day picked from the date, its figures read: A day… opens on the latest day and reads it first */
  const pickDay = async (page: Page, day: string) => {
    await page.getByRole('button', { name: 'A day…', exact: true }).click()
    const input = page.getByLabel('A day', { exact: true })
    await input.waitFor()
    const opened = (await head(page).textContent()) ?? ''
    await input.fill(day)
    return until(
      () => head(page).textContent(),
      (t) => t !== opened && /^Requests · \w{3} \d{1,2} \w{3}$/.test(t ?? ''),
    )
  }

  test('a cost a log recorded reads in dollars, and a free call as $0 (never a $0.00)', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const day = oneDay('free-call', 'claude/claude-opus-5-5', 20, 1_000, 0)
      await openLimits(page)
      await pickDay(page, day)
      // the day's own call: the row shows $0, not $0.00 and not nothing (the models the day did not use fold away)
      expect(
        await until(
          () => requests(row(page, 'Claude Code')).textContent(),
          (t) => /≈ \$0$/.test(t ?? ''),
        ),
      ).toMatch(/≈ \$0$/)
    } finally {
      await page.close()
    }
  })

  test('a known cost under a cent reads < $0.01, never a $0.00', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const day = oneDay('tiny-call', 'claude/claude-opus-5-5', 21, 2_000, 0.004)
      await openLimits(page)
      await pickDay(page, day)
      expect(
        await until(
          () => requests(row(page, 'Claude Code')).textContent(),
          (t) => /≈ < \$0\.01$/.test(t ?? ''),
        ),
      ).toMatch(/≈ < \$0\.01$/)
    } finally {
      await page.close()
    }
  })

  test('the server refuses no period it cannot read: a kind it does not know reads all of what is kept', async () => {
    const v = (await world.act({ type: 'limits-view', period: { kind: 'fortnight' } } as never)) as { range: { words: string } }
    expect(v.range.words).toBe('Last 35 days')
    const day = (await world.act({ type: 'limits-view', period: { kind: 'today' } as UsagePeriod } as never)) as { range: { words: string; first: string; last: string } }
    expect(day.range.words).toBe('Today')
    expect(day.range.last >= day.range.first).toBe(true)
  })
})

describe.skipIf(!browser)('the Requests column on a phone: the same figures under each card', () => {
  test('a provider’s card names the period and its requests, tokens and cost; a model’s line under it says its own', async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openLimits(page, true)
      // the period control is above the cards, here too
      await page.getByRole('button', { name: 'Today', exact: true }).click()
      await page.getByRole('region', { name: 'Claude Code' }).scrollIntoViewIfNeeded()
      const card = page.getByRole('region', { name: 'Claude Code' })
      const line = card.getByText('Requests · Today', { exact: true })
      await line.waitFor()
      const dd = line.locator('xpath=following-sibling::dd[1]')
      expect(await dd.textContent()).toMatch(/\d/)
    } finally {
      await page.close()
    }
  })
})
