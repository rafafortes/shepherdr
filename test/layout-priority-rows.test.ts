// A task's priority on the screen where a task is listed: a badge on the row of a task above normal (a normal row is as it was),
// the level in the task's header line, what a raise that its agent has not moved to yet says on the row, and the level on each
// kind of row of the Queue. In a real browser (layout.ts), on the demo world: HP-201 is critical, HP-202 high with a move waiting.
import { describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
import type { LimitsQueue } from '../shared/types.ts'
import { layout, settled } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const HP = 'p:vm-str:herdr-projects'
/** a task of the demo world */
function taskOf(id: string) {
  const t = world.tasks.find((x) => x.id === id)
  if (!t) throw new Error(`no task ${id}`)
  return t
}
/** where a locator is on the screen: it is there, or the test says so */
async function boxOf(loc: Locator) {
  const b = await loc.boundingBox()
  if (!b) throw new Error('not on the screen')
  return b
}
/** the place's Tasks list, or one task's chat (a phone shows one at a time: its list is its Tasks tab) */
const open = (page: Page, task?: string) => page.goto(`${url().split('?')[0]}?place=${encodeURIComponent(HP)}${task ? `&task=${task}` : '&tab=tasks'}`)
const row = (page: Page, id: string, phone = false) => page.locator(phone ? 'li' : 'section[aria-label="Tasks"] li', { hasText: id })

/** the Queue tab, from Settings → Models; its list is a lazy chunk */
async function openQueue(page: Page, phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
  await page.getByRole('tab', { name: /^Queue/ }).click()
  await page.getByRole('region', { name: 'Waiting now' }).waitFor()
  await settled(page)
}

describe.skipIf(!browser)('a task’s priority on its row', () => {
  test('a task above normal has its level on its row; a normal task’s row has no mark; a raise its agent has not moved to says where and when', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await open(page)
      await row(page, 'HP-201').waitFor()
      expect(await row(page, 'HP-201').locator('[data-priority]').allTextContents()).toEqual(['Critical'])
      expect(await row(page, 'HP-201').locator('[data-priority]').getAttribute('data-priority')).toBe('critical')
      expect(await row(page, 'HP-202').locator('[data-priority]').allTextContents()).toEqual(['High'])
      for (const id of ['HP-203', 'HP-204']) expect(await row(page, id).locator('[data-priority]').count()).toBe(0)
      // HP-202 is high since after it started: its row says where it moves and what that waits for, in the engine's words
      const move = row(page, 'HP-202').locator('[data-priority-move]')
      expect(await move.textContent()).toContain("Moves to Claude Code (Opus 5.5, high), its high priority's models, once it is idle: its turn is running.")
      // the row of a task whose agent has nothing waiting says nothing of a move
      expect(await row(page, 'HP-201').locator('[data-priority-move]').count()).toBe(0)
      // the move is over when the agent has moved: the line goes, the badge stays
      const task = taskOf('HP-202')
      const was = task.priorityMove
      task.priorityMove = undefined
      world.emit('snapshot')
      await move.waitFor({ state: 'detached' })
      expect(await row(page, 'HP-202').locator('[data-priority]').allTextContents()).toEqual(['High'])
      task.priorityMove = was
      world.emit('snapshot')
    } finally {
      await page.close()
    }
  }, 30_000)

  test('the header line of a task says its priority after its id; a normal task’s says nothing', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await open(page, 'HP-201')
      const header = page.locator('[data-priority]:visible', { hasText: 'priority' })
      await header.first().waitFor()
      expect(await header.allTextContents()).toEqual(['Critical priority'])
      await open(page, 'HP-202')
      await page.locator('[data-priority="high"]:visible', { hasText: 'High priority' }).first().waitFor()
      await open(page, 'HP-203')
      await page.locator('[data-composer]:visible').last().waitFor()
      expect(await page.locator('[data-priority]:visible').count()).toBe(0)
    } finally {
      await page.close()
    }
  }, 30_000)

  test('in a split view each pane’s header says its task’s priority, with the task’s report line or without it', async () => {
    const page = await chrome().newPage({ viewport: { width: 1920, height: 900 } })
    try {
      await open(page)
      const tasks = page.getByRole('region', { name: 'Tasks', exact: true })
      // HP-201 has no report line, HP-202 has one: the header's words differ, the priority is in both
      await tasks
        .getByRole('button', { name: /HP-201/ })
        .first()
        .click({ modifiers: ['Control'] })
      await page.getByRole('textbox', { name: 'Message HP-201…' }).waitFor()
      await tasks
        .getByRole('button', { name: /HP-202/ })
        .first()
        .click({ modifiers: ['Control'] })
      await page.getByRole('textbox', { name: 'Message HP-202…' }).waitFor()
      const panes = page.locator('[data-pane]')
      expect(await panes.count()).toBe(3)
      const marks = await panes.evaluateAll((els) => els.map((el) => [...el.querySelectorAll('[data-priority]')].map((m) => m.textContent)))
      expect(marks.flat().sort()).toEqual(['Critical priority', 'High priority'])
    } finally {
      await page.close()
    }
  }, 30_000)

  test('on a phone the row has its mark and the header its words, and neither takes a line of the row from the title', async () => {
    const ctx = await chrome().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    try {
      await open(page)
      await row(page, 'HP-201', true).locator('[data-priority="critical"]').waitFor()
      const box = await boxOf(row(page, 'HP-201', true).locator('[data-priority="critical"]'))
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(390)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      await open(page, 'HP-201')
      await page.locator('[data-priority="critical"]:visible', { hasText: 'Critical priority' }).first().waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    } finally {
      await ctx.close()
    }
  }, 30_000)
})

describe.skipIf(!browser)('a task’s priority in the Queue', () => {
  test('a queued task above normal has its level on its row, held and queued, scheduled, to do and merge rows too; the rest have no mark', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    // a held task is the demo's own HP-204; the other kinds are rows of a queue of this test's own
    const held = taskOf('HP-204')
    held.priorityLevel = 'critical'
    const row = (id: string, space: string, words: string, level?: 'high' | 'critical') => ({ id, space, spaceName: space, words, ...(level ? { level } : {}) })
    const queue: LimitsQueue = {
      queued: [row('HP-205', 'herdr-projects', 'After HP-201', 'high'), row('HP-206', 'herdr-projects', 'After HP-205')],
      scheduled: [row('GTM-20', 'gtm', 'Starts Tomorrow 9:00', 'critical')],
      todo: [row('GTM-22', 'gtm', 'Added 2h ago', 'high'), row('GTM-24', 'gtm', 'Added 3h ago')],
      merges: [row('GTM-19', 'gtm', "Waiting for GTM-18's merge", 'high')],
    }
    world.queueOverride = queue
    try {
      await openQueue(page)
      // held for room: the held HP-204 says critical
      const heldBox = page.getByRole('region', { name: 'Held for room' })
      await heldBox
        .locator('li:not(:has(li))', { has: page.getByRole('button', { name: 'HP-204', exact: true }) })
        .locator('[data-priority="critical"]')
        .waitFor()
      expect(
        await heldBox
          .locator('li:not(:has(li))', { has: page.getByRole('button', { name: 'GTM-17', exact: true }) })
          .locator('[data-priority]')
          .count(),
      ).toBe(0)
      // the other kinds, each section opened
      const marks: Record<string, Record<string, string[]>> = {
        'Queued after other tasks': { 'HP-205': ['High'], 'HP-206': [] },
        Scheduled: { 'GTM-20': ['Critical'] },
        'Waiting for a go': { 'GTM-22': ['High'], 'GTM-24': [] },
        'Merges waiting': { 'GTM-19': ['High'] },
      }
      for (const [name, rows] of Object.entries(marks)) {
        const section = page.getByRole('region', { name })
        const button = section.getByRole('button', { name, exact: true })
        if ((await button.getAttribute('aria-expanded')) !== 'true') await button.click()
        for (const [id, words] of Object.entries(rows)) {
          const line = section.locator('li:not(:has(li))', { has: page.getByRole('button', { name: id, exact: true }) })
          await line.first().waitFor()
          expect(await line.locator('[data-priority]').allTextContents()).toEqual(words)
        }
      }
      // the words of the row are the ones it had: the mark is beside them, not in them
      await page.getByRole('region', { name: 'Queued after other tasks' }).getByText('herdr-projects · After HP-201', { exact: true }).waitFor()
    } finally {
      held.priorityLevel = undefined
      world.queueOverride = undefined
      await page.close()
    }
  }, 30_000)
})
