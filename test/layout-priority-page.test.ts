// Settings → Models → Priority: the models a high or a critical task's agent and its reviewer run on. One column per priority and
// role, drawn and edited by Routing's own cell and editor; a priority that sets no chain says Same as Normal, faint, with no Reset,
// and one that sets its own shows its steps, strong where the row sets them, with one Reset for the whole chain. In a real browser
// (layout.ts), on the demo world: vm-str sets High and Critical for the tasks' agents, everything else follows Normal.
import { describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
import type { Action } from '../shared/types.ts'
import { layout, settled } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const vm = () => world.stores['vm-str']
// a test's own answer to an action, in place of the world's (a refusal the demo never gives)
let refuse: ((a: Action) => unknown) | undefined
const act = world.act.bind(world)
world.act = async (a: Action) => refuse?.(a) ?? act(a)
const REVIEWER_KEYS = ['agent', 'model', 'effort', 'fallback', 'fallbackModel', 'fallbackEffort'].map((k) => `reviewer.high.${k}`)

/** where a locator is on the screen: it is there, or the test says so */
async function boxOf(loc: Locator) {
  const b = await loc.boundingBox()
  if (!b) throw new Error('not on the screen')
  return b
}
/** Settings → Models → Priority; the tab is a lazy chunk, so it is awaited by its own marker */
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
/** a cell's words: its steps, one per line, or Same as Normal */
const words = async (page: Page, id: string) => (await page.locator(`[data-cell="${id}"]`).textContent()) ?? ''
const faint = (page: Page, id: string) => page.locator(`[data-cell="${id}"] [data-normal]`).evaluate((el) => el.className.includes('text-fg3'))
const resets = (page: Page) => page.getByRole('button', { name: /^Reset / }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))

describe.skipIf(!browser)('Settings → Models → Priority', () => {
  test('it says what a priority is, has a column for each priority and role, and draws a chain that follows Normal faint and a chain of its own strong', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openPage(page)
      // it is the Priority tab of Models: the page's own heading is Models', and the tab is the one selected
      await settings.getByRole('heading', { name: 'Models', exact: true }).waitFor()
      expect(await page.getByRole('tab', { name: 'Priority', exact: true }).getAttribute('aria-selected')).toBe('true')
      expect(await page.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe(await page.getByRole('tab', { name: 'Priority', exact: true }).getAttribute('id'))
      // what a priority is and where a task gets one, in a line or two, in the tab itself
      const intro = (await page.locator('[data-priority-page]').textContent()) ?? ''
      expect(intro).toContain('A task has a priority: normal, high or critical.')
      expect(intro).toContain('Its coordinator may raise or lower it, and so can you')
      expect(intro).toContain("a priority that sets none runs on Normal's, set on the Routing tab.")
      const table = page.getByRole('table', { name: 'Models by priority', exact: true })
      expect(await table.getByRole('columnheader').allTextContents()).toEqual(['Level', 'Tasks · High', 'Tasks · Critical', 'Reviewer · High', 'Reviewer · Critical'])
      // Everywhere sets nothing: every cell follows Normal, faint, and has nothing to reset
      for (const role of ['task.high', 'task.critical', 'reviewer.high', 'reviewer.critical']) {
        expect(await words(page, `all|${role}`)).toBe('Same as Normal')
        expect(await faint(page, `all|${role}`)).toBe(true)
      }
      // vm-str sets the tasks' High (a primary and a backup) and Critical (a primary): their steps, and one Reset each
      const high = await page.locator('[data-cell="m:vm-str|task.high"] [data-step]').allTextContents()
      expect(high).toHaveLength(2)
      expect(high[0]).toContain('Claude Code')
      expect(high[0]).toContain('Opus 5.5')
      expect(high[1]).toContain('Codex')
      expect(await page.locator('[data-cell="m:vm-str|task.critical"] [data-step]').count()).toBe(1)
      expect(await words(page, 'm:vm-str|reviewer.high')).toBe('Same as Normal')
      expect(await faint(page, 'm:vm-str|reviewer.high')).toBe(true)
      expect(await resets(page)).toEqual(['Reset vm-str · Tasks · High to inherited', 'Reset vm-str · Tasks · Critical to inherited'])
      // the spaces that set nothing are one line; opened, a space that follows vm-str shows vm-str's chain (inherited), not Same as Normal
      await page.getByRole('button', { name: /2 spaces follow vm-str and Everywhere/ }).click()
      expect(await page.locator('[data-cell="p:vm-str:gtm|task.high"] [data-step]').count()).toBe(2)
      expect(await words(page, 'p:vm-str:gtm|reviewer.critical')).toBe('Same as Normal')
      expect(await resets(page)).toHaveLength(2)
      // the legend's Routing switches the tab, and Routing grows no column for any of it
      await page.locator('[data-priority-page]').getByRole('button', { name: 'Routing', exact: true }).click()
      await page.getByRole('table', { name: 'Models by level', exact: true }).waitFor()
      await settled(page)
      expect(await page.getByRole('tab', { name: 'Routing', exact: true }).getAttribute('aria-selected')).toBe('true')
      expect(await page.locator('[data-priority-page]').count()).toBe(0)
      expect((await page.getByRole('columnheader').allTextContents()).filter((t) => /High|Critical/.test(t))).toEqual([])
    } finally {
      await page.close()
    }
  }, 30_000)

  test('an Agent picked at Everywhere gives a priority a chain of its own, and one Reset takes the whole chain back to Same as Normal', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openPage(page)
      await page.getByRole('button', { name: 'Edit Everywhere · Reviewer · High', exact: true }).click()
      const pop = page.getByRole('dialog', { name: 'Edit this chain' })
      // a priority that follows Normal has an Agent and nothing else to pick
      await pop.getByRole('button', { name: 'Primary agent: Same as Normal', exact: true }).waitFor()
      expect(await pop.getByRole('button', { name: /^Primary (model|effort):/ }).count()).toBe(0)
      expect(await pop.getByRole('button', { name: 'Reset to inherited', exact: true }).count()).toBe(0)
      await pop.getByRole('button', { name: 'Primary agent: Same as Normal', exact: true }).click()
      expect(await page.getByRole('menuitemradio').allTextContents()).toEqual(['Same as Normal', 'Codex', 'Claude Code', 'Pi', 'OpenCode', 'Antigravity'])
      await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).click()
      await pop.getByRole('button', { name: 'Primary agent: Codex', exact: true }).waitFor()
      expect(vm().get('reviewer.high.agent')).toBe('Codex')
      // a backup is added on the same chain, then everything goes with one Reset
      await pop.getByRole('button', { name: 'Add a backup', exact: true }).click()
      await pop.getByRole('button', { name: /^Backup 1 agent: / }).waitFor()
      expect(vm().get('reviewer.high.fallback')).not.toBe('off')
      await pop.getByRole('button', { name: 'Reset to Same as Normal', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('[data-cell="all|reviewer.high"] [data-normal]'))
      expect(vm().get('reviewer.high.agent')).toBe('Same as Normal')
      expect(vm().get('reviewer.high.fallback')).toBe('off')
      expect(await resets(page)).toEqual(['Reset vm-str · Tasks · High to inherited', 'Reset vm-str · Tasks · Critical to inherited'])
    } finally {
      for (const k of REVIEWER_KEYS) vm().set(k, null, 'all')
      await page.close()
    }
  }, 30_000)

  test("a cell's own Reset takes a chain back to what the level above gives", async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      vm().set('reviewer.high.agent', 'Codex', 'all')
      await openPage(page)
      expect(await words(page, 'all|reviewer.high')).toContain('Codex')
      await page.getByRole('button', { name: 'Reset Everywhere · Reviewer · High to Same as Normal', exact: true }).click()
      await page.waitForFunction(() => document.querySelector('[data-cell="all|reviewer.high"] [data-normal]'))
      expect(vm().get('reviewer.high.agent')).toBe('Same as Normal')
    } finally {
      for (const k of REVIEWER_KEYS) vm().set(k, null, 'all')
      await page.close()
    }
  }, 30_000)

  test('Replace a model… on Models lists the models a priority’s chains name, each with its priority, role and position', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Models', exact: true }).click()
      await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
      await settled(page)
      await settings.getByRole('button', { name: 'Replace a model…', exact: true }).click()
      const dlg = page.getByRole('alertdialog', { name: 'Replace a model' })
      // vm-str sets Opus 5.5 for the tasks' High and Critical: one model, two slots, each at the priority it belongs to
      await dlg.getByRole('button', { name: 'Model to replace: Claude Code · Opus 5.5 · 2 slots', exact: true }).waitFor()
      const list = dlg.getByRole('list', { name: 'Slots that change' })
      await list.getByRole('listitem').first().waitFor()
      const lines = await list.getByRole('listitem').allTextContents()
      expect(lines.map((x) => x.split(':')[0]).sort()).toEqual(['vm-str · Tasks · Critical · Primary', 'vm-str · Tasks · High · Primary'])
      await dlg.getByRole('button', { name: 'Cancel', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
    } finally {
      await page.close()
    }
  }, 30_000)

  test('a chain write the server refuses is said under the table, with the row and the priority, and the chain stays', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openPage(page)
      refuse = (a) => (a.type === 'model-chain' ? { ok: false, error: 'Settings could not be written.' } : undefined)
      await page.getByRole('button', { name: 'Reset vm-str · Tasks · High to inherited', exact: true }).click()
      await page.getByRole('status').filter({ hasText: 'vm-str · Tasks · High: Settings could not be written.' }).waitFor()
      expect(await page.locator('[data-cell="m:vm-str|task.high"] [data-step]').count()).toBe(2)
      expect(vm().get('task.high.agent')).toBe('Claude Code')
      // the next write that goes through takes the words away
      refuse = undefined
      await page.getByRole('button', { name: 'Reset vm-str · Tasks · Critical to inherited', exact: true }).click()
      await page.getByRole('status').filter({ hasText: 'Settings could not be written.' }).waitFor({ state: 'detached' })
      expect(vm().get('task.critical.agent')).toBe('Same as Normal')
    } finally {
      refuse = undefined
      for (const [k, v] of [
        ['task.critical.agent', 'Claude Code'],
        ['task.critical.model', 'Opus 5.5'],
        ['task.critical.effort', 'xhigh'],
      ])
        vm().set(k, v, 'machine')
      await page.close()
    }
  }, 30_000)

  test('a phone gets one card per level, each with its four chains, and the page never scrolls sideways', async () => {
    const ctx = await chrome().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    try {
      await openPage(page, true)
      // the section of models kept for a priority (KeptModels.tsx) is not a level's card
      const cards = page.locator('[data-priority-page] section[aria-label]:not([data-kept-models])')
      expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(['Everywhere', 'vm-str', 'Spaces that set nothing'])
      const vmCard = page.getByRole('region', { name: 'vm-str', exact: true })
      expect(await vmCard.getByRole('heading', { level: 4 }).allTextContents()).toEqual(['Tasks · High', 'Tasks · Critical', 'Reviewer · High', 'Reviewer · Critical'])
      expect(await vmCard.locator('[data-step]').count()).toBe(3)
      expect(await vmCard.getByRole('button', { name: /^Reset / }).count()).toBe(2)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      // the editor opens under its line, in the card, and its Agent is the one control a following chain has
      await page.getByRole('button', { name: 'Edit Everywhere · Reviewer · Critical', exact: true }).click()
      const agent = page.getByRole('button', { name: 'Primary agent: Same as Normal', exact: true })
      await agent.waitFor()
      expect(await page.getByRole('button', { name: /^Primary (model|effort):/ }).count()).toBe(0)
      const box = await boxOf(agent)
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(390)
    } finally {
      await ctx.close()
    }
  }, 30_000)
})
