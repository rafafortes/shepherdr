// Settings → Agents and How tasks work: a role's backups are its chain, one cell under its own rows in a sub-block of its own (a
// rule down its left, desktop and phone), opened into the same chain editor as Models → Routing, at the level the page edits;
// the way back is a group of its own, last on the page. Another machine's levels keep the rows (its table is on that machine).
import { describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
import { layout, settled } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}

/** the rows of a part of the page in order, by their labels (a row's dt; the add button's words): a row whose CLI is off
 *  has its Model and Effort as plain words, not buttons, so its label is what tells them apart */
const rowNames = (loc: Locator) =>
  loc.locator('dt, button[data-add-backup]').evaluateAll((els) => els.map((e) => (e.tagName === 'DT' ? (e.firstChild?.textContent ?? '') : (e.textContent?.trim() ?? ''))))
/** the headings of the page's content (not the list beside it), in order */
const headingsOf = (settings: Locator) => groupOf(settings, 'Tasks').locator('..').locator('h3, h4').allTextContents()
/** a role's group (its heading and everything under it) on the Settings page */
const groupOf = (settings: Locator, name: string) => settings.getByRole('heading', { name, exact: true, level: 3 }).locator('..')
/** the chain sub-block inside a role's group (its backups, the old block, where a level keeps the rows) */
const chainOf = (group: Locator) => group.getByRole('group', { name: 'Chain', exact: true })
const backupsOf = (group: Locator) => group.getByRole('group', { name: 'Backups', exact: true })
/** the open chain editor */
const editor = (page: Page) => page.getByRole('dialog', { name: 'Edit this chain' })
/** the question about the waiting tasks, which a chain write asks: left for the next start (or Done, where nothing waits) */
async function answer(page: Page) {
  const ask = page.getByRole('alertdialog', { name: 'Apply to the tasks already created?' })
  await ask.waitFor({ timeout: 1500 }).catch(() => undefined)
  for (let i = 0; i < 3 && (await ask.count()); i++) {
    const leave = ask.getByRole('button', { name: 'Only new tasks', exact: true })
    await ((await leave.count()) ? leave : ask.getByRole('button', { name: 'Done', exact: true })).click()
    await page.waitForTimeout(200)
  }
}

describe.skipIf(!browser)('backups as a chain on Settings → Agents', () => {
  /** the demo's chains as this file sets them, and the Settings the others left */
  const setChains = async (values: Record<string, string>) => {
    const store = world.stores['vm-str']
    for (const [k, v] of Object.entries(values)) store.set(k, v)
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
  }
  const KEYS = [
    'task.fallback',
    'task.fallback2',
    'task.fallback2Model',
    'task.fallback3',
    'coordinator.fallback',
    'coordinator.fallback2',
    'advisor.fallback',
    'advisor.fallback2',
    'backup.model',
    'backup.effort',
  ]
  const reset = async () => {
    // Everywhere is written at every machine in the demo: both stores, at every level these tests write at
    for (const store of Object.values(world.stores)) {
      for (const k of KEYS) for (const l of ['all', { space: '~' }, { space: 'gtm' }, { space: 'lilla-varlden' }] as const) store.set(k, null, l)
    }
    world.stores['vm-str'].set('task.agent', 'Codex', { space: 'gtm' })
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
  }
  /** Settings → Agents (or another page) of the demo, at the level picked */
  const open = async (page: Page, name = 'Agents', level?: string) => {
    await page.goto(url())
    await page.getByRole('button', { name: 'Settings', exact: true }).click()
    const settings = page.getByRole('region', { name: 'Settings' })
    if (level) {
      await settings.getByRole('button', { name: /^Editing:/ }).click()
      await page.getByRole('menuitemradio', { name: level, exact: true }).click()
    }
    await settings.getByRole('button', { name, exact: true }).click()
    await settled(page)
    return settings
  }

  test('desktop: Tasks, Coordinators and Advisor each show their chain under their own rows, then the way back, in order', async () => {
    await setChains({ 'task.fallback': 'Codex', 'task.fallback2': 'off', 'coordinator.fallback': 'Claude Code', 'advisor.fallback': 'off' })
    const page = await chrome().newPage({ viewport: { width: 1280, height: 900 } })
    try {
      const settings = await open(page)
      // the headings in order: each role, its Chain sub-heading, then the way back's group
      expect(await headingsOf(settings)).toEqual(['Tasks', 'Chain', 'Coordinators', 'Chain', 'Advisor', 'Chain', 'Back to the primary'])
      // a role's own three rows, then its chain: no Backup rows and no Add a backup button of the page's own
      expect(await rowNames(groupOf(settings, 'Tasks'))).toEqual([
        'Agent',
        'Model',
        'Effort',
        'Claude Code flags',
        'Codex flags',
        'pi flags',
        'OpenCode flags',
        'Antigravity (agy) flags',
        'Instruction files',
        'Instruction files by model',
        'Host rules file',
        'Host rules file by model',
      ])
      expect(await rowNames(groupOf(settings, 'Coordinators'))).toEqual(['Agent', 'Model', 'Effort', 'Highest priority it may set'])
      expect(await rowNames(groupOf(settings, 'Advisor'))).toEqual(['Advisor', 'Model', 'Effort', 'Answers for you after'])
      expect(await settings.getByRole('button', { name: 'Add a backup', exact: true }).count()).toBe(0)
      // each chain is the cell the table has, at the level the page edits (the home space it was opened from): an ordered list,
      // the primary first (the advisor is off: none)
      const items = (name: string) =>
        chainOf(groupOf(settings, name))
          .getByRole('list', { name: `home · ${name}`, exact: true })
          .getByRole('listitem')
      expect(await items('Tasks').allTextContents()).toEqual(['Claude Code · high', 'Codex'])
      expect(await items('Coordinators').allTextContents()).toEqual(['Claude Code', 'Claude Code'])
      expect(await items('Advisor').allTextContents()).toEqual(['off'])
      // the advisor's "Answers for you after" is back at the role's level, and the way back is outside every sub-block
      const after = settings.getByRole('button', { name: /^Answers for you after:/ })
      expect(await after.evaluate((el) => el.closest('[role="group"]'))).toBeNull()
      const back = settings.getByRole('button', { name: /^When the primary is back:/ })
      expect(await back.evaluate((el) => el.closest('[role="group"]'))).toBeNull()
      expect(await rowNames(groupOf(settings, 'Back to the primary'))).toEqual(['When the primary is back'])

      // the sub-block is indented from its role's rows and has a rule down its left (computed, not guessed)
      const roleRows = await groupOf(settings, 'Tasks').locator(':scope > dl').first().boundingBox()
      const sub = chainOf(groupOf(settings, 'Tasks'))
      const inner = await sub.getByRole('list', { name: 'home · Tasks', exact: true }).boundingBox()
      expect((inner?.x ?? 0) - (roleRows?.x ?? 0)).toBeGreaterThanOrEqual(16)
      const rule = await sub.evaluate((el) => ({ width: getComputedStyle(el).borderLeftWidth, style: getComputedStyle(el).borderLeftStyle, color: getComputedStyle(el).borderLeftColor }))
      expect(rule).toEqual({ width: '2px', style: 'solid', color: expect.stringMatching(/(\/ 0\.5\)|,\s*0\.5\))$/) }) // fg3 at half strength, not the 7% line
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280)
    } finally {
      await reset()
      await page.close()
    }
  })

  test("the chain's editor adds, moves and removes entries, with the compaction Remove does, and writes at the page's level", async () => {
    await reset()
    const store = world.stores['vm-str']
    for (const [k, v] of Object.entries({ 'task.fallback': 'Codex', 'task.fallback2': 'pi', 'task.fallback3': 'OpenCode' })) store.set(k, v, { space: 'gtm' })
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
    const page = await chrome().newPage({ viewport: { width: 1280, height: 1000 } })
    try {
      const settings = await open(page, 'Agents', 'gtm · vm-str')
      await settings.getByRole('button', { name: 'Edit gtm · Tasks', exact: true }).click()
      const pop = editor(page)
      await pop.waitFor()
      expect(await pop.getByRole('listitem').count()).toBe(4)
      // Remove takes Backup 1 out, and the later ones move up
      await pop.getByRole('button', { name: 'Chain actions for gtm · Tasks · Backup 1', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Remove', exact: true }).click()
      await answer(page)
      await pop.getByRole('button', { name: 'Backup 1 agent: Pi', exact: true }).waitFor()
      expect([store.get('task.fallback', 'gtm'), store.get('task.fallback2', 'gtm'), store.get('task.fallback3', 'gtm')]).toEqual(['pi', 'OpenCode', 'off'])
      expect(await pop.getByRole('listitem').count()).toBe(3)
      // Add a backup puts the next one on the CLI of the one before it
      await pop.getByRole('button', { name: 'Add a backup', exact: true }).click()
      await pop.getByRole('button', { name: 'Backup 3 agent: OpenCode', exact: true }).waitFor()
      await answer(page)
      expect(store.get('task.fallback3', 'gtm')).toBe('OpenCode')
      // Move up swaps the first backup with the primary: the whole entry goes, CLI, model and effort
      await pop.getByRole('button', { name: 'Chain actions for gtm · Tasks · Backup 1', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Move up', exact: true }).click()
      await answer(page)
      await pop.getByRole('button', { name: 'Primary agent: Pi', exact: true }).waitFor()
      expect(store.get('task.agent', 'gtm')).toBe('pi')
      // Reset to inherited takes the whole chain back to what the levels above give
      await pop.getByRole('button', { name: 'Reset to inherited', exact: true }).click()
      await answer(page)
      await pop.getByRole('button', { name: 'Primary agent: Claude Code', exact: true }).waitFor()
      expect(store.pick('task.agent', { space: 'gtm' }).from).not.toBe('space')
    } finally {
      await reset()
      await page.close()
    }
  }, 40_000)

  test('Add a backup in a space writes only the new CLI key and leaves the inherited chain unpinned', async () => {
    await reset()
    const store = world.stores['vm-str']
    for (const level of ['all', { space: 'gtm' }] as const)
      for (const key of ['task.agent', 'task.model', 'task.effort', 'task.fallback', 'backup.model', 'backup.effort', 'task.fallback2', 'task.fallback2Model', 'task.fallback2Effort'])
        store.set(key, null, level)
    await setChains({
      'task.agent': 'Claude Code',
      'task.model': 'claude-opus-5-5',
      'task.effort': 'high',
      'task.fallback': 'Codex',
      'backup.model': 'gpt-6-sol',
      'backup.effort': 'xhigh',
    })
    const page = await chrome().newPage({ viewport: { width: 1280, height: 900 } })
    try {
      const settings = await open(page, 'Agents', 'gtm · vm-str')
      await settings.getByRole('button', { name: 'Edit gtm · Tasks', exact: true }).click()
      await editor(page).getByRole('button', { name: 'Add a backup', exact: true }).click()
      await editor(page).getByRole('button', { name: 'Backup 2 agent: Codex', exact: true }).waitFor()
      expect(store.pick('task.fallback2', { space: 'gtm' }).from).toBe('space')
      for (const key of ['task.agent', 'task.model', 'task.effort', 'task.fallback', 'backup.model', 'backup.effort']) expect(store.pick(key, { space: 'gtm' }).from).not.toBe('space')
      await answer(page)
    } finally {
      for (const level of ['all', { space: 'gtm' }] as const)
        for (const key of ['task.agent', 'task.model', 'task.effort', 'task.fallback', 'backup.model', 'backup.effort', 'task.fallback2', 'task.fallback2Model', 'task.fallback2Effort'])
          store.set(key, null, level)
      await reset()
      await page.close()
    }
  })

  test("another machine's level keeps the page's rows: its table is on that machine, and the add button writes at its place", async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1280, height: 900 } })
    try {
      const settings = await open(page, 'Agents', 'lilla-varlden · mac')
      const tasks = groupOf(settings, 'Tasks')
      expect(await rowNames(backupsOf(tasks))).toEqual(['Backup', 'Backup model', 'Backup effort', 'Add a backup'])
      expect(await chainOf(tasks).count()).toBe(0)
      await backupsOf(tasks).getByRole('button', { name: 'Add a backup', exact: true }).click()
      await backupsOf(tasks).getByRole('button', { name: 'Backup 2: Codex', exact: true }).waitFor()
      expect(world.stores.mac.pick('task.fallback2', { space: 'lilla-varlden' }).from).toBe('space')
    } finally {
      await reset()
      await page.close()
    }
  })

  test('phone: the chain sits in its sub-block, indented, its editor opens under it, and the way back sits last', async () => {
    await setChains({ 'task.fallback': 'Codex', 'task.fallback2': 'off', 'coordinator.fallback': 'off', 'advisor.fallback': 'off' })
    const page = await chrome().newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Agents', exact: true }).tap()
      await settled(page)
      expect(await headingsOf(settings)).toEqual(['Tasks', 'Chain', 'Coordinators', 'Chain', 'Advisor', 'Chain', 'Back to the primary'])
      // indented: the sub-block starts right of the role's own rows, and nothing is wider than the screen
      const roleCard = await groupOf(settings, 'Tasks').locator(':scope > dl').first().boundingBox()
      const sub = await chainOf(groupOf(settings, 'Tasks')).boundingBox()
      expect((sub?.x ?? 0) - (roleCard?.x ?? 0)).toBeGreaterThanOrEqual(8)
      expect((sub?.x ?? 0) + (sub?.width ?? 0)).toBeLessThanOrEqual(375)
      // the editor opens under the cell, in the sub-block
      await settings.getByRole('button', { name: 'Edit home · Tasks', exact: true }).tap()
      await chainOf(groupOf(settings, 'Tasks')).getByRole('button', { name: 'Primary agent: Claude Code', exact: true }).waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    } finally {
      await reset()
      await page.close()
    }
  })

  test("How tasks work: the Reviewer's chain sits under the Reviewer in the same sub-block", async () => {
    await setChains({})
    const page = await chrome().newPage({ viewport: { width: 1280, height: 900 } })
    try {
      const settings = await open(page, 'How tasks work')
      const reviewer = groupOf(settings, 'Reviewer')
      expect(await rowNames(reviewer)).toEqual(['Agent', 'Model', 'Effort'])
      expect(await chainOf(reviewer).getByRole('list', { name: 'home · Reviewer', exact: true }).getByRole('listitem').count()).toBe(1)
      const roleRows = await reviewer.locator(':scope > dl').first().boundingBox()
      const inner = await chainOf(reviewer).getByRole('list', { name: 'home · Reviewer', exact: true }).boundingBox()
      expect((inner?.x ?? 0) - (roleRows?.x ?? 0)).toBeGreaterThanOrEqual(16)
    } finally {
      await page.close()
    }
  })
})
