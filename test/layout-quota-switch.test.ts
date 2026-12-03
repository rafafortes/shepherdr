// The quota switch on the screen (Settings → Models): Limits & usage folds the Quotas switches and the switch's controls into one
// closed Quota settings line that says its state in words; opened, the switch is a table of its two keys with the levels'
// inheritance as the other limits show it. Each usage bar has a mark at the switch point and, where a window is at it, what the
// level does now; a chain cell marks the entry; a held task's words say the window, the switch point and the refill; the Summary
// warns when a role's whole chain is at it. At 1440 and 390 wide, on the demo (its OpenCode Go estimate is its usable reading).
// The demo's ledger follows the wall clock's working hours (server/demo/usage.ts), so that estimate's share moves by a point or
// two with the hour a test runs at: the tests hold its words and that it is over the switch points they set, never its figure.
import { afterAll, describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { layout, openQuotaSettings, settled } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const PLACES = ['all', 'm:vm-str', 'p:vm-str:gtm', 'p:vm-str:herdr-projects']
const set = (key: string, value: string | null, place: string) => world.act({ type: 'setting', key, value, place } as never)
/** the demo's own quota settings: nothing set at any level */
async function reset() {
  for (const place of PLACES) for (const key of ['quota.switchAt', 'quota.switchLast']) await set(key, null, place)
  for (const key of ['task.agent', 'task.model', 'task.fallback']) await set(key, null, 'p:vm-str:gtm')
}
afterAll(reset)

/** Settings → Models at a tab, on a desktop or a phone */
async function open(page: Page, tab: 'Routing' | 'Limits & usage' | 'Summary' = 'Limits & usage', phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
  await settled(page)
}
/** a level's cell of the quota switch table: its button, by the level and the column */
const cell = (page: Page, level: string, column: 'Switch to backups at' | 'If no entry can start') => page.getByRole('button', { name: new RegExp(`^${level} · ${column}: `) })
/** the open editor of a cell: a dialog on a desktop, in place on a phone */
const editor = (page: Page, phone: boolean) => (phone ? page.locator('main, body') : page.getByRole('dialog', { name: 'Edit this setting' }))
/** write a share at a level through its cell */
async function setShare(page: Page, level: string, value: string, phone = false) {
  await cell(page, level, 'Switch to backups at').click()
  const box = editor(page, phone).getByRole('textbox', { name: /^Switch to backups at/ })
  await box.fill(value)
  await box.press('Enter')
}

describe.skipIf(!browser)('Quota settings on a desktop: one closed line with its state, then the switch as a table', () => {
  test('closed by default, saying which readings are on, where it warns and that the switch is off; opening shows the Quotas rows and a row per level', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await open(page)
      const line = page.getByRole('button', { name: /^Quota settings/ })
      expect(await line.getAttribute('aria-expanded')).toBe('false')
      expect(await page.locator('[data-quota-state]').textContent()).toBe('reads Claude Code, Command Code, OpenCode Go (estimate) · warn at 80% · switch off')
      // closed: none of its rows are there, and the usage bars are
      expect(await page.locator('section[aria-label="Quotas"]').count()).toBe(0)
      expect(await page.getByRole('img', { name: /^5 h: 62% used/ }).count()).toBeGreaterThan(0)
      await line.click()
      expect(await line.getAttribute('aria-expanded')).toBe('true')
      const quotas = page.locator('section[aria-label="Quotas"]')
      expect(await quotas.getByRole('switch').count()).toBeGreaterThanOrEqual(3)
      // the switch: a table of its two keys, a row for Everywhere, this machine and each space
      const table = page.getByRole('table', { name: 'Quota switch' })
      expect(await table.getByRole('columnheader').allTextContents()).toEqual(['Level', 'Switch to backups at', 'If no entry can start'])
      expect(await table.getByRole('rowheader').allTextContents()).toEqual(['Everywhere', 'vm-str', 'gtm', 'herdr-projects'])
      // off by default, and "use it anyway": nothing changes until it is set
      await cell(page, 'Everywhere', 'Switch to backups at').waitFor()
      expect(await cell(page, 'Everywhere', 'Switch to backups at').textContent()).toMatch(/off/i)
      expect(await cell(page, 'Everywhere', 'If no entry can start').textContent()).toMatch(/use it anyway/i)
      await line.click()
      expect(await page.locator('section[aria-label="Quotas"]').count()).toBe(0)
    } finally {
      await page.close()
    }
  })

  test('a share is set at Everywhere, this machine and a space: strong where it is set, faint with where it comes from where it follows, Reset to inherited, and the line follows', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await open(page)
      await openQuotaSettings(page)
      await setShare(page, 'Everywhere', '80')
      await cell(page, 'Everywhere', 'Switch to backups at').filter({ hasText: '80%' }).waitFor()
      // this machine and every space follow it, faint, and say where from
      const machine = cell(page, 'vm-str', 'Switch to backups at')
      await machine.filter({ hasText: '80%' }).waitFor()
      expect(await machine.getAttribute('class')).not.toContain('font-medium')
      expect(await machine.textContent()).toContain('Everywhere')
      expect(await page.locator('[data-quota-state]').textContent()).toContain('switch at 80%')
      // a low-priority space leaves a provider sooner: its own value is strong, and the line names the space
      await setShare(page, 'gtm', '60')
      const gtm = cell(page, 'gtm', 'Switch to backups at').filter({ hasText: '60%' })
      await gtm.waitFor()
      expect(await gtm.getAttribute('class')).toContain('font-medium')
      expect(await page.locator('[data-quota-state]').textContent()).toContain('switch at 80% (gtm 60%)')
      // what it does when no entry can start: waiting for the refill, at the machine
      await cell(page, 'vm-str', 'If no entry can start').click()
      await page
        .getByRole('dialog', { name: 'Edit this setting' })
        .getByRole('button', { name: /^If no entry can start/ })
        .click()
      await page.getByRole('menuitemradio', { name: 'wait for the refill' }).click()
      await page.getByRole('button', { name: /^vm-str · If no entry can start: wait for the refill/i }).waitFor()
      expect(await page.locator('[data-quota-state]').textContent()).toContain('switch at 80%, waits for the refill (gtm 60%)')
      // Reset to inherited takes the space back to the level above
      await gtm.click()
      await page.getByRole('dialog', { name: 'Edit this setting' }).getByRole('button', { name: 'Reset to inherited', exact: true }).click()
      await cell(page, 'gtm', 'Switch to backups at').filter({ hasText: '80%' }).waitFor()
      expect(await page.locator('[data-quota-state]').textContent()).toBe('reads Claude Code, Command Code, OpenCode Go (estimate) · warn at 80% · switch at 80%, waits for the refill')
    } finally {
      await reset()
      await page.close()
    }
  })

  test("each usage bar has a mark at the switch point, and where a window is at it the provider says what the level does now (OpenCode Go's estimate, which the demo can read)", async () => {
    await reset()
    await set('quota.switchAt', '60%', 'm:vm-str')
    await set('quota.switchAt', '95%', 'p:vm-str:gtm')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await open(page)
      // Claude Code's bar: the machine's mark, then gtm's own, each titled with its level; the label says them too
      const bar = page.getByRole('img', { name: /^5 h: 62% used, switch point 60% \(vm-str\), switch point 95% \(gtm\)/ }).first()
      await bar.scrollIntoViewIfNeeded()
      expect(await bar.locator('[data-switch-point]').evaluateAll((els) => els.map((e) => [e.getAttribute('data-switch-point'), e.getAttribute('title')]))).toEqual([
        ['60', 'Switch point 60% · vm-str'],
        ['95', 'Switch point 95% · gtm'],
      ])
      // OpenCode Go's estimate is over both: what each level does now, in words, an estimate said so
      const states = await page.locator('[data-switch-state]').allTextContents()
      expect(states.some((t) => /^New starts go to backups until a fresher reading is below it · Week window at \d+% \(estimate\)$/.test(t))).toBe(true)
      expect(states.some((t) => /^gtm: New starts go to backups until a fresher reading is below it · Week window at \d+% \(estimate\)$/.test(t))).toBe(true)
      // Claude Code's last read failed in the demo: its reading cannot hold a start, so it says nothing of the switch
      expect(states.some((t) => t.includes('5 h window at 62%'))).toBe(false)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
    } finally {
      await reset()
      await page.close()
    }
  })

  test("a chain cell marks an entry at its level's switch point, and the Summary warns when a role's whole chain is at it", async () => {
    await reset()
    // gtm's tasks run on OpenCode Go alone, and gtm leaves a provider at 80%
    await set('task.agent', 'OpenCode', 'p:vm-str:gtm')
    await set('task.model', 'opencode-go/glm-5.3-flash', 'p:vm-str:gtm')
    await set('task.fallback', 'off', 'p:vm-str:gtm')
    await set('quota.switchAt', '80%', 'p:vm-str:gtm')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await open(page, 'Routing')
      const mark = page.locator('ol[aria-label="gtm · Tasks"] [data-mark="quota"]')
      await mark.waitFor()
      const text = (await mark.textContent())?.trim() ?? ''
      expect(text).toMatch(/^· quota \d+% \(estimate\)$/)
      expect(await mark.getAttribute('title')).toBe(`Estimate: Week window at ${text.match(/\d+/)?.[0]}%, switch point 80%`)
      // the other levels have no threshold: no mark
      expect(await page.locator('ol[aria-label="Everywhere · Tasks"] [data-mark="quota"]').count()).toBe(0)
      // the Summary warns, with a count on its tab
      await page.getByRole('tab', { name: /^Summary/ }).click()
      await settled(page)
      await page.getByText('Tasks in gtm: every entry of its chain is at its quota switch point').waitFor()
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a task held for the refill waits in a group of its own, and its row says the provider, the window, the switch point and the refill', async () => {
    await reset()
    await set('quota.switchAt', '80%', 'p:vm-str:gtm')
    await set('quota.switchLast', 'wait for the refill', 'p:vm-str:gtm')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await open(page)
      // what waits is the Queue tab's
      await page.getByRole('tab', { name: /^Queue/ }).click()
      const waiting = page.getByRole('region', { name: 'Waiting now' })
      await waiting.getByText('Quota switch point · OpenCode · OpenCode Go').first().waitFor()
      await waiting
        .getByText(/^estimate: Week window at \d+%, switch at 80% until a fresher reading is below it$/)
        .first()
        .waitFor()
      expect(await waiting.getByRole('button', { name: 'GTM-23', exact: true }).count()).toBe(1)
      // its row says the provider, the window, the switch point and the refill, short
      expect(await waiting.getByText(/Waiting: .* at \d+% \(Week, switch 80%\)/).count()).toBeGreaterThan(0)
    } finally {
      await reset()
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Quota settings on a phone (390 wide): the line wraps, the switch is a card per level, nothing is wider than the screen', () => {
  test('the closed line says its state in words, opened it holds the Quotas rows and a card per level whose share is set in place', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await open(page, 'Limits & usage', true)
      const line = page.getByRole('button', { name: /^Quota settings/ })
      await line.scrollIntoViewIfNeeded()
      expect(await page.locator('[data-quota-state]').textContent()).toBe('reads Claude Code, Command Code, OpenCode Go (estimate) · warn at 80% · switch off')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      await line.click()
      await page.locator('section[aria-label="Quotas"]').waitFor()
      const cards = page.locator('section[aria-label^="Quota switch: "]')
      expect(await cards.count()).toBe(4)
      await setShare(page, 'gtm', '60', true)
      await cell(page, 'gtm', 'Switch to backups at').filter({ hasText: '60%' }).waitFor()
      expect(await page.locator('[data-quota-state]').textContent()).toContain('switch off (gtm 60%)')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('the usage bar of a provider has its switch point and the state in words, and a held task keeps its words on the phone', async () => {
    await reset()
    await set('quota.switchAt', '60%', 'm:vm-str')
    await set('quota.switchAt', '80%', 'p:vm-str:gtm')
    await set('quota.switchLast', 'wait for the refill', 'p:vm-str:gtm')
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await open(page, 'Limits & usage', true)
      await page.locator('[data-switch-point="60"]').first().waitFor()
      const state = page.locator('[data-switch-state]').first()
      await state.scrollIntoViewIfNeeded()
      expect(await state.textContent()).toContain('New starts go to backups')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      // the held task's words are on the Queue tab
      await page.getByRole('tab', { name: /^Queue/ }).tap()
      await page.getByRole('region', { name: 'Waiting now' }).waitFor()
      expect(await page.getByText(/Waiting: .* at \d+% \(Week, switch 80%\)/).count()).toBeGreaterThan(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await reset()
      await page.close()
    }
  })
})
