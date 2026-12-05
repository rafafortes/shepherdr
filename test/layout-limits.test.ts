// Settings → Models → Limits & usage, the values and caps of a machine, its spaces, providers and models: where a value is edited, the
// three choices, a column's sub-limit, Running now and Other providers, in a real browser (layout.ts).
import { afterAll, describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
import { setScope } from '../server/live/models.ts'
import { at, layout, pickLimit, rowLabels, settled, until } from './layout.ts'
import { piOffers } from './pi-offers.ts'

// pi lists nvidia and amd-tokenlab, which nothing in the demo uses: they are the providers under Other providers
const restorePi = piOffers()
afterAll(restorePi)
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

/** whether the second element comes after the first in the page */
const follows = (first: Locator, second: Locator) =>
  second.elementHandle().then((h) => first.evaluate((el, other) => (el.compareDocumentPosition(other as Node) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0, h))

/** the Limits page on a desktop, opened from Settings → How Shepherdr runs */
async function openLimits(page: Page, phone = false) {
  await fresh(page)
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: 'Limits & usage' }).click()
  await settled(page)
}

describe.skipIf(!browser)('Settings → Models → Limits & usage on a desktop', () => {
  test("a machine's value is set where it is shown, strong, and Reset to inherited takes it back to the level above", async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      // this machine's row, its Max tasks: the demo's default (10), inherited from Everywhere
      const cell = page.getByRole('button', { name: /^vm-str · Max tasks working at once: 10/ })
      await cell.scrollIntoViewIfNeeded()
      await cell.click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      await pickLimit(pop, '6')
      await pop.waitFor({ state: 'detached' })
      // the value is this machine's own now: strong, and the live numbers beside it
      const set = page.getByRole('button', { name: /^vm-str · Max tasks working at once: 6, / })
      await set.waitFor()
      expect(await set.getAttribute('class')).toContain('font-medium')
      await set.click()
      await pop.getByRole('button', { name: 'Reset to inherited', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      await page.getByRole('button', { name: /^vm-str · Max tasks working at once: 10/ }).waitFor()
    } finally {
      await page.close()
    }
  })
  test("a space's Max tasks is its own value: set it at the space, and its line reads its working and held tasks now", async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const cell = page.getByRole('button', { name: /^gtm · Max tasks: 2, / })
      await cell.scrollIntoViewIfNeeded()
      await cell.click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      await pickLimit(pop, '3')
      await pop.waitFor({ state: 'detached' })
      await page.getByRole('button', { name: /^gtm · Max tasks: 3, 0 of 3 working · 1 held/ }).waitFor()
    } finally {
      await page.close()
    }
  })
  test('providers are grouped under their harness: Claude Code and Codex as their own rows, pi and OpenCode with a heading each and their providers under it, OpenCode Go under both', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const table = page.getByRole('table', { name: 'Providers and models' })
      await table.scrollIntoViewIfNeeded()
      const labels = await rowLabels(table)
      // the order: the single-account CLIs, then pi, then OpenCode; each heading row is in brackets
      expect(at(labels, 'Claude Code')).toBeGreaterThanOrEqual(0)
      expect(at(labels, '[pi]')).toBeGreaterThan(at(labels, 'Claude Code'))
      expect(at(labels, 'Spark (local)')).toBeGreaterThan(at(labels, '[pi]'))
      expect(at(labels, '[OpenCode]')).toBeGreaterThan(at(labels, 'Spark (local)'))
      expect(labels.indexOf('OpenCode Go')).toBeLessThan(at(labels, '[OpenCode]'))
      expect(labels.lastIndexOf('OpenCode Go')).toBeGreaterThan(at(labels, '[OpenCode]'))
      // OpenCode Go is a row under each of its two harnesses, each with its own cap and usage
      expect(labels.filter((l) => l === 'OpenCode Go')).toHaveLength(2)
      expect(labels.filter((l) => l === '[pi]' || l === '[OpenCode]')).toHaveLength(2)
    } finally {
      await page.close()
    }
  })
  test('Anthropic API under pi and Claude Code are separate rows, each with its own cap, and the cap editor names the harness', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      await world.act({ type: 'setting', key: 'models.maxAtOnce', value: 'claude=3, pi.anthropic=2', place: 'm:vm-str' } as never)
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
      await page.getByRole('tab', { name: 'Limits & usage' }).click()
      const table = page.getByRole('table', { name: 'Providers and models' })
      await table.scrollIntoViewIfNeeded()
      const labels = await rowLabels(table)
      expect(at(labels, 'Anthropic API')).toBeGreaterThan(at(labels, '[pi]'))
      expect(at(labels, 'Claude Code')).toBeLessThan(at(labels, '[pi]'))
      // two caps, one per row: the subscription's own, and pi's Anthropic API
      await table.getByRole('button', { name: /^Anthropic API: \d+ of 2 at once/ }).waitFor()
      await table.getByRole('button', { name: /^Claude Code: \d+ of 3 at once/ }).waitFor()
      // the editor of the pi row says which harness it is set in
      await table.getByRole('button', { name: /^Anthropic API: \d+ of 2 at once/ }).click()
      await page.getByRole('dialog', { name: 'Edit this setting' }).getByText('Most pi · Anthropic API at once', { exact: true }).waitFor()
    } finally {
      await world.act({ type: 'setting', key: 'models.maxAtOnce', value: null, place: 'm:vm-str' } as never)
      await page.close()
    }
  })
  test("a limit's three choices: this machine's Max tasks at 0 starts no task, reads 0 · starts none in the warning colour, and No cap takes it back", async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const cell = page.getByRole('button', { name: /^vm-str · Max tasks working at once: 10/ })
      await cell.scrollIntoViewIfNeeded()
      await cell.click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      // the three separate choices, and no number box beside No cap or 0
      expect(await pop.getByRole('radio', { name: 'No cap', exact: true }).count()).toBe(1)
      expect(await pop.getByRole('radio', { name: '0 · starts none', exact: true }).count()).toBe(1)
      expect(await pop.getByRole('radio', { name: 'Limit', exact: true }).count()).toBe(1)
      await pop.getByRole('radio', { name: '0 · starts none', exact: true }).check()
      await pop.waitFor({ state: 'detached' })
      // 0 is a value of its own: the cell says so, in the warning colour, not as no cap
      const zero = page.getByRole('button', { name: /^vm-str · Max tasks working at once: 0 · starts none/ })
      await zero.waitFor()
      expect(await zero.getAttribute('class')).toContain('text-need-fg')
      // No cap is unlimited for this machine: the cell reads it faint
      await zero.click()
      await pop.getByRole('radio', { name: 'No cap', exact: true }).check()
      await pop.waitFor({ state: 'detached' })
      const none = page.getByRole('button', { name: /^vm-str · Max tasks working at once: no cap/ })
      await none.waitFor()
      expect(await none.getAttribute('class')).toContain('text-fg3')
    } finally {
      await page.close()
    }
  })
  test("+ column adds a provider; a space's sub-limit under it is set at that space, and reads its runs of the cap", async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      await page.getByRole('button', { name: '+ column', exact: true }).click()
      await page.getByRole('menuitem', { name: /^pi · Spark \(local\) provider$/ }).click()
      // the column's header names the provider outside its group, like the + column's menu did
      await page.getByText('pi · Spark (local) at once', { exact: true }).waitFor()
      // the new column, with each space's sub-limit empty: the machine's total applies there, or none
      const empty = page.getByRole('table', { name: 'Spaces' }).getByRole('button', { name: /^pi · Spark \(local\) in gtm: no sub-limit$/ })
      await empty.scrollIntoViewIfNeeded()
      await empty.click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      await pop.getByRole('radio', { name: 'This space' }).check()
      await pickLimit(pop, '2')
      await pop.getByRole('button', { name: 'Save', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      await page
        .getByRole('table', { name: 'Spaces' })
        .getByRole('button', { name: /^pi · Spark \(local\) in gtm: 0 of 2 at once/ })
        .waitFor()
    } finally {
      await page.close()
    }
  })
  test("a provider's machine total is its cap, set at this machine, and its sub-limits show under it", async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const spark = page
        .getByRole('table', { name: 'Providers and models' })
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: /^Spark \(local\)/ }) })
        .first()
      await spark.scrollIntoViewIfNeeded()
      await spark.getByRole('button', { name: /^Spark \(local\): .* at once/ }).click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      await pickLimit(pop, '4')
      await pop.getByRole('button', { name: 'Save', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      await spark.getByRole('button', { name: /^Spark \(local\): 0 of 4 at once/ }).waitFor()
      // and the same entry is cleared again, back to no cap
      await spark.getByRole('button', { name: /^Spark \(local\): 0 of 4 at once/ }).click()
      await pop.getByRole('radio', { name: 'No cap', exact: true }).check()
      await pop.getByRole('button', { name: 'Save', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      await spark.getByRole('button', { name: /^Spark \(local\): 0 at once · no cap/ }).waitFor()
    } finally {
      await page.close()
    }
  })
  test("a provider set below its model's own limit lowers that model to it, and the editor says so before saving", async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    const Q = 'pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'
    try {
      await openLimits(page)
      await world.act({ type: 'setting', key: 'models.maxAtOnce', value: `${Q}=3`, place: 'm:vm-str' } as never)
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
      await page.getByRole('tab', { name: 'Limits & usage' }).click()
      const table = page.getByRole('table', { name: 'Providers and models' })
      const spark = table
        .getByRole('row')
        .filter({ has: page.getByRole('rowheader', { name: /^Spark \(local\)/ }) })
        .first()
      await spark.scrollIntoViewIfNeeded()
      await spark.getByRole('button', { name: /^Spark \(local\): .* at once/ }).click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      await pickLimit(pop, '2')
      await pop.getByText('Saving lowers pi · spark/qwen3.8-flash-next-mlx4-mtp-tensorfold from 3 to 2 (pi · spark allows 2 at once).').waitFor()
      await pop.getByRole('button', { name: 'Save', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      // the model's own limit is the provider's now
      await table
        .getByRole('button', { name: /: 0 of 2 at once$/ })
        .nth(1)
        .waitFor()
      expect(((await world.act({ type: 'limits-view' } as never)) as { caps: { machine: string } }).caps.machine).toBe(`${Q}=2, pi.spark=2`)
    } finally {
      await page.close()
    }
  })
  test('Running now names the tasks that run on a provider and its models, each id a button that opens it', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const running = page
        .getByRole('table', { name: 'Providers and models' })
        .locator('[data-running]')
        .filter({ hasText: /tasks? / })
        .first()
      await running.scrollIntoViewIfNeeded()
      const ids = running.getByRole('button')
      const n = await ids.count()
      expect(n).toBeGreaterThan(0)
      // the count before the ids is how many there are
      expect(await running.textContent()).toMatch(new RegExp(`^${n} tasks? `))
      const id = (await ids.first().textContent())!
      expect(id).toMatch(/^[A-Z]+-\d+$/)
      await ids.first().click()
      await page.waitForURL(new RegExp(`[?&]task=${id}(&|$)`), { timeout: 10_000 })
    } finally {
      await page.close()
    }
  })
  test('a blocked provider moves to a final part at the bottom: the unblocked provider of a later CLI shows above it', async () => {
    const set = (value: string | null) => world.act({ type: 'setting', key: 'models.maxAtOnce', value, place: 'm:vm-str' } as never)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      // pi's provider sets none at 0 — an unblocked provider of a later CLI; claude's (an earlier one) is blocked
      await set('claude.madeup-beta=0, pi.madeup-alpha=2')
      const main = page.getByRole('table', { name: 'Providers and models' })
      // the page reads the write and re-renders
      await until(
        async () => await rowLabels(main),
        (labels) => labels.includes('Madeup Alpha'),
      )
      const labels = await rowLabels(main)
      // the unblocked provider of the later CLI is in the main part, under its own harness heading
      expect(labels).not.toContain('Claude Code · Madeup Beta')
      // the blocked provider of the earlier CLI is in the final part, named with its CLI, and the part comes last
      const blocked = page.getByRole('table', { name: 'Blocked · 0 allowed' })
      await until(
        async () => await blocked.count(),
        (n) => n === 1,
      )
      await blocked.scrollIntoViewIfNeeded()
      const blockedLabels = await rowLabels(blocked)
      expect(at(blockedLabels, 'Claude Code · Madeup Beta')).toBeGreaterThan(-1)
      expect(blockedLabels).not.toContain('Madeup Alpha')
      expect(await follows(main, blocked)).toBe(true)
    } finally {
      await set(null)
      await page.close()
    }
  })

  test('inside a provider, the models that can run come first and the blocked ones after them', async () => {
    const set = (value: string | null) => world.act({ type: 'setting', key: 'models.maxAtOnce', value, place: 'm:vm-str' } as never)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      await set('pi.madeup-alpha=3, pi.madeup-alpha/madeup-model-1=2, pi.madeup-alpha/madeup-model-2=0')
      const main = page.getByRole('table', { name: 'Providers and models' })
      await until(
        async () => await rowLabels(main),
        (labels) => labels.includes('madeup-model-1') && labels.includes('madeup-model-2'),
      )
      const labels = await rowLabels(main)
      const provider = at(labels, 'Madeup Alpha')
      const unblocked = at(labels, 'madeup-model-1')
      const blocked = at(labels, 'madeup-model-2')
      expect(provider).toBeGreaterThan(-1)
      expect(unblocked).toBeGreaterThan(provider)
      expect(blocked).toBeGreaterThan(unblocked)
      // the blocked model is not in the blocked part: that part lists providers, not models
      const blockedTable = page.getByRole('table', { name: 'Blocked · 0 allowed' })
      expect(await blockedTable.count()).toBe(0)
    } finally {
      await set(null)
      await page.close()
    }
  })

  test('a blocked provider keeps its editor: its cap cell opens the editor of the row, as an unblocked one does', async () => {
    const set = (value: string | null) => world.act({ type: 'setting', key: 'models.maxAtOnce', value, place: 'm:vm-str' } as never)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      await set('pi.madeup-alpha=0')
      const blocked = page.getByRole('table', { name: 'Blocked · 0 allowed' })
      await until(
        async () => await blocked.count(),
        (n) => n === 1,
      )
      const cell = blocked.getByRole('button', { name: /^Madeup Alpha: blocked · 0 allowed/ })
      await cell.waitFor()
      await cell.click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      await pop.waitFor()
      await pop.getByRole('radio', { name: 'Limit', exact: true }).waitFor()
      await pop.getByRole('radio', { name: /Blocked · 0 allowed/ }).waitFor()
      await pop.getByRole('button', { name: 'Cancel', exact: true }).click()
      await page.getByRole('dialog', { name: 'Edit this setting' }).waitFor({ state: 'detached' })
    } finally {
      await set(null)
      await page.close()
    }
  })

  test('the order is frozen while an editor is open, and the row moves to its part when the last one closes', async () => {
    const set = (value: string | null) => world.act({ type: 'setting', key: 'models.maxAtOnce', value, place: 'm:vm-str' } as never)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      await set('pi.madeup-alpha=3')
      const main = page.getByRole('table', { name: 'Providers and models' })
      await until(
        async () => await rowLabels(main),
        (labels) => labels.includes('Madeup Alpha'),
      )
      // the unblocked provider's own cap cell: the editor opens (the freeze is frozen on the rows as they are)
      await main.getByRole('button', { name: /^Madeup Alpha:/ }).click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      await pop.waitFor()
      // a write that blocks the provider lands while the editor is open: the row must not jump — it stays in the main part
      await set('pi.madeup-alpha=0')
      // the page reads the write (the cell says blocked), and the rows do not jump while the editor is open
      await until(
        async () => await main.getByRole('button', { name: /^Madeup Alpha:/ }).textContent(),
        (t) => (t ?? '').toLowerCase().includes('blocked'),
      )
      expect(await page.getByRole('table', { name: 'Blocked · 0 allowed' }).count()).toBe(0)
      // the human closes the editor: the page recomputes, and the row moves to the blocked part
      await pop.getByRole('button', { name: 'Cancel', exact: true }).click()
      await until(
        async () => await page.getByRole('table', { name: 'Blocked · 0 allowed' }).count(),
        (n) => n === 1,
      )
      const blocked = page.getByRole('table', { name: 'Blocked · 0 allowed' })
      expect(await rowLabels(blocked)).toContain('pi · Madeup Alpha')
    } finally {
      await set(null)
      await page.close()
    }
  })
  test('a CLI whose providers are all blocked, with models behind its line, draws its line under the CLI’s heading, not in the blocked part', async () => {
    // Claude Code's list keeps Sonnet only: Opus and Haiku are left out of it (behind its line)
    setScope('claude', ['claude-sonnet-*'])
    const task = world.tasks.find((t) => t.id === 'HP-202')
    if (task?.agent) task.agent.cli = 'Codex'
    const set = (value: string | null) => world.act({ type: 'setting', key: 'models.maxAtOnce', value, place: 'm:vm-str' } as never)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      // the CLI's provider is blocked: it shows only in the blocked part
      await openLimits(page)
      await set('claude=0')
      const blocked = page.getByRole('table', { name: 'Blocked · 0 allowed' })
      await until(
        async () => await blocked.count(),
        (n) => n === 1,
      )
      expect(await rowLabels(blocked)).toContain('Claude Code')
      // the CLI's line for what its list leaves out stays with its CLI’s part above, drawn under the CLI’s heading
      const main = page.getByRole('table', { name: 'Providers and models' })
      const line = main.getByRole('button', { name: /not on the available list/ })
      await until(
        async () => await line.count(),
        (n) => n === 1,
      )
      const heading = main.getByRole('rowheader', { name: 'Claude Code' })
      expect(await heading.count()).toBe(1)
      expect(await follows(heading, line)).toBe(true)
      // and not inside the blocked part
      expect(await blocked.getByRole('button', { name: /not on the available list/ }).count()).toBe(0)
    } finally {
      setScope('claude', undefined)
      if (task?.agent) task.agent.cli = 'Claude Code'
      await set(null)
      await page.close()
    }
  })
  test('a provider nothing uses yet is under Other providers, open here: its cap cell sets its cap before it is used, and then it is in use', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openLimits(page)
      const other = page.getByRole('table', { name: 'Other providers' })
      await other.scrollIntoViewIfNeeded()
      // open by default, and NVIDIA API is in it, not in the table of the providers in use
      await other.getByRole('rowheader', { name: /^NVIDIA API/ }).waitFor()
      expect(
        await page
          .getByRole('table', { name: 'Providers and models' })
          .getByRole('rowheader', { name: /^NVIDIA API/ })
          .count(),
      ).toBe(0)
      await other.getByRole('button', { name: /^NVIDIA API: 0 at once · no cap/ }).click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      await pickLimit(pop, '2')
      await pop.getByRole('button', { name: 'Save', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      // capped now: it is one of the providers in use, with its cap
      await page
        .getByRole('table', { name: 'Providers and models' })
        .getByRole('button', { name: /^NVIDIA API: 0 of 2 at once/ })
        .waitFor()
    } finally {
      await page.close()
    }
  })
})

/** the page counting its own reads of the view: the action's name in what it sends (SHE-165) */
async function countReads(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { limitsReads: number }
    w.limitsReads = 0
    const send = window.fetch
    window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === 'string' && init.body.includes('"limits-view"')) w.limitsReads++
      return send(input, init)
    }) as typeof window.fetch
  })
}
const readsOf = (page: Page) => page.evaluate(() => (window as unknown as { limitsReads: number }).limitsReads)
const clearReads = (page: Page) => page.evaluate(() => void ((window as unknown as { limitsReads: number }).limitsReads = 0))
/** the tab hidden, or shown again, as the browser tells the page */
const tab = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((to) => {
    Object.defineProperty(document, 'visibilityState', { value: to, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)

describe.skipIf(!browser)('Settings → Models → Limits & usage asks for its view less often (SHE-165)', () => {
  test('20 snapshots in 2 seconds make it read at most twice: one read trails them, never one for each', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await countReads(page)
      await openLimits(page)
      expect(await readsOf(page)).toBeGreaterThanOrEqual(1)
      await clearReads(page)
      for (let i = 0; i < 20; i++) {
        world.emit('snapshot')
        await Bun.sleep(100)
      }
      // the whole view is a build of the server's own thread: a burst of changes is one read, not twenty
      const sent = await readsOf(page)
      expect(sent).toBeGreaterThanOrEqual(1)
      expect(sent).toBeLessThanOrEqual(2)
      await page.getByRole('region', { name: 'Machine limits' }).waitFor()
    } finally {
      await page.close()
    }
  })

  test('a write made on the page shows at once, inside the interval', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await countReads(page)
      await openLimits(page)
      // the read the page just made would answer a change for LIMITS_EVERY: a write made here asks for its own
      await clearReads(page)
      const cell = page.getByRole('button', { name: /^vm-str · Max tasks working at once: 10/ })
      await cell.scrollIntoViewIfNeeded()
      await cell.click()
      const pop = page.getByRole('dialog', { name: 'Edit this setting' })
      await pickLimit(pop, '7')
      await pop.waitFor({ state: 'detached' })
      // shown well inside the interval the next snapshot's read would have waited (the editor's own save brings it in)
      await page.getByRole('button', { name: /^vm-str · Max tasks working at once: 7, / }).waitFor({ timeout: 1_500 })
      expect(await readsOf(page)).toBeGreaterThanOrEqual(1)
      expect(await readsOf(page)).toBeLessThanOrEqual(2)
      const back = page.getByRole('button', { name: /^vm-str · Max tasks working at once: 7, / })
      await back.click()
      await pop.getByRole('button', { name: 'Reset to inherited', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
    } finally {
      await page.close()
    }
  })

  test('a hidden tab reads nothing and reads once when it is shown again', async () => {
    const page = await browser!.newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await countReads(page)
      await openLimits(page)
      await tab(page, 'hidden')
      await clearReads(page)
      for (let i = 0; i < 10; i++) {
        world.emit('snapshot')
        await Bun.sleep(60)
      }
      // nothing asks while it is out of sight, however many changes come
      expect(await readsOf(page)).toBe(0)
      await tab(page, 'visible')
      await until(
        () => readsOf(page),
        (n) => n >= 1,
      )
      expect(await readsOf(page)).toBe(1)
      // shown again with nothing changed in between: it catches up once, too
      await tab(page, 'hidden')
      await clearReads(page)
      await Bun.sleep(200)
      expect(await readsOf(page)).toBe(0)
      await tab(page, 'visible')
      await until(
        () => readsOf(page),
        (n) => n >= 1,
      )
      expect(await readsOf(page)).toBe(1)
    } finally {
      await page.close()
    }
  })
})
