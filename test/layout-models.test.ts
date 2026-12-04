// Settings → Models: every level's agent settings in one table. Its rows (the spaces that set nothing fold into one line) and
// columns (one per role, its whole chain in the cell, then Max tasks and Merge train), a chain that is strong where its row
// sets a value and faint where it inherits one, the editor that opens from a cell and writes at the row's level (asking
// about the waiting tasks), "Add a backup", "Reset to inherited", the bulk actions (every space, or Everywhere with the spaces
// reset; copy a space's models), the plain columns, and the phone's cards.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { rolePairs } from '../server/live/settings.ts'
import { layout, pickLimit, settled } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}

/** the Models page on a desktop, opened from Settings */
async function openModels(page: Page) {
  await page.goto(url())
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Models', exact: true }).click()
  // the page is a lazy chunk: its tabs are there before settled() is asked, or it answers for the screen before the page
  await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
  await settled(page)
  return settings
}
/** the button that opens a row's role editor ("Edit gtm · Tasks"), or a plain column's cell ("gtm · Max tasks: 2") */
const cell = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^(Edit )?${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(:|$)`) }).first()
/** the open chain editor, and a plain cell's popover */
const editor = (page: Page) => page.getByRole('dialog', { name: 'Edit this chain' })
const popover = (page: Page) => page.getByRole('dialog', { name: 'Edit this setting' })
/** the question about the waiting tasks, when it is asked */
const askedWaiting = (page: Page) => page.getByRole('alertdialog', { name: 'Apply to the tasks already created?' })
/** until what it checks holds (a write goes through the server, a moment after the key is pressed) */
async function waitFor(ok: () => boolean, ms = 5000) {
  const end = Date.now() + ms
  while (!ok() && Date.now() < end) await Bun.sleep(50)
  expect(ok()).toBe(true)
}
/** the question about the waiting tasks, which the change just made asks: Only new tasks (it is asked once the change is
 *  through, so it is waited for), and it closes */
async function answerOnlyNew(page: Page) {
  // one question per kind a change reached (the task agent's, a backup's); a backup's with nothing to apply says Done
  await askedWaiting(page)
    .waitFor({ timeout: 1500 })
    .catch(() => undefined)
  for (let i = 0; i < 3 && (await askedWaiting(page).count()); i++) {
    const ask = askedWaiting(page)
    const leave = ask.getByRole('button', { name: 'Only new tasks', exact: true })
    await ((await leave.count()) ? leave : ask.getByRole('button', { name: 'Done', exact: true })).click()
    await page.waitForTimeout(200)
  }
}
/** a press outside the open editor closes it (Escape would close Settings with it) */
const closeEditor = (page: Page) => page.getByRole('region', { name: 'Settings' }).getByRole('heading', { name: 'Models', exact: true }).first().click()
/** the store of this machine (vm-str) and its spaces' keys */
const vm = () => world.stores['vm-str']
/** a key as one level reads it (its value, and where it comes from) */
const pick = (key: string, space?: string) => vm().pick(key, space ? { space } : 'all')
/** the agent Everywhere gives the Tasks' primary (the CLI's name, as Settings writes it) */
const everywhereAgent = () => pick('task.agent').value
const ROLES = ['task', 'coordinator', 'reviewer', 'advisor'] as const
const CHAIN_KEYS = ROLES.flatMap((role) => rolePairs(role).flatMap((p) => [p.cli, p.model, p.effort]))

/** the demo's Settings and tasks back as this file found them: its own values are the machine's effort (high) and gtm's
 *  Codex and two tasks at once; nothing else is set */
async function reset() {
  const store = world.stores['vm-str']
  for (const space of ['gtm', 'herdr-projects']) for (const k of [...CHAIN_KEYS, 'space.maxTasks', 'merge.train']) store.set(k, null, { space })
  for (const k of [...CHAIN_KEYS, 'space.maxTasks']) store.set(k, null, 'all')
  for (const k of CHAIN_KEYS) store.set(k, null, 'machine')
  store.set('task.effort', 'high', 'machine')
  store.set('task.agent', 'Codex', { space: 'gtm' })
  store.set('space.maxTasks', '2', { space: 'gtm' })
  world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
  world.emit('snapshot')
}
/** a change of the demo's Settings reaches the open page */
async function emit() {
  world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
  world.emit('snapshot')
}

describe.skipIf(!browser)('Settings → Models on a desktop', () => {
  test('the table lists Everywhere, this machine and the spaces that set something; one column per role, then Max tasks and Merge train', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      expect(await settings.getByRole('heading', { name: 'Models', exact: true }).count()).toBeGreaterThan(0)
      const table = settings.getByRole('table', { name: 'Models by level', exact: true })
      // herdr-projects sets nothing: it is one line under the rows
      expect(await table.locator('tbody th[scope="row"] span.truncate').allTextContents()).toEqual(['Everywhere', 'vm-str', 'gtm'])
      expect(await table.getByRole('button', { name: /^1 space follows/ }).textContent()).toBe('1 space follows vm-str and Everywhere: herdr-projects')
      expect(await table.locator('thead th').allTextContents()).toEqual(['Level', 'Tasks', 'Coordinators', 'Reviewer', 'Advisor', 'Max tasks', 'Merge train'])
      // a chain is one cell: its steps in order, a key its row sets strong and one it inherits faint
      const steps = page.locator('[data-cell="p:vm-str:gtm|task"] [data-step]')
      expect(await steps.allTextContents()).toEqual(['Codex · high', 'Codex'])
      // a chain is an ordered list, its number (1 is the primary) in the margin so a wrapped step is told from the next
      const chain = page.getByRole('list', { name: 'gtm · Tasks', exact: true })
      expect(await chain.evaluate((el) => [el.tagName, getComputedStyle(el).listStyleType, getComputedStyle(el).paddingLeft])).toEqual(['OL', 'decimal', '20px'])
      expect(await chain.getByRole('listitem').count()).toBe(2)
      const parts = steps.first().locator(':scope > span')
      const weights = await parts.evaluateAll((els) => els.map((el) => getComputedStyle(el).fontWeight))
      // gtm sets the CLI itself; the effort comes from this machine
      expect(weights[0]).toBe('500')
      expect(weights.at(-1)).toBe('400')
      // where the rest comes from is said once, under the chain
      const gtm = table.locator('tbody tr').nth(2)
      expect(await gtm.locator('td').first().textContent()).toContain('rest from vm-str')
      // nothing is wider than the page, the table included
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
      expect(await table.evaluate((el) => el.scrollWidth <= (el.parentElement?.clientWidth ?? 0))).toBe(true)
    } finally {
      await page.close()
    }
  })

  test('the spaces that set nothing fold into one line, which opens them as rows of their own; each is editable', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      const table = settings.getByRole('table', { name: 'Models by level', exact: true })
      const fold = table.getByRole('button', { name: /^1 space follows/ })
      expect(await fold.getAttribute('aria-expanded')).toBe('false')
      await fold.click()
      expect(await fold.getAttribute('aria-expanded')).toBe('true')
      expect(await table.locator('tbody th[scope="row"] span.truncate').allTextContents()).toEqual(['Everywhere', 'vm-str', 'gtm', 'herdr-projects'])
      // its chain is all faint: it reads the levels above
      const first = page.locator('[data-cell="p:vm-str:herdr-projects|task"] [data-step="task.0"]')
      expect(await first.textContent()).toBe('Claude Code · high')
      expect(await first.locator(':scope > span').evaluateAll((els) => els.map((el) => getComputedStyle(el).fontWeight))).toEqual(['400', '400', '400'])
      // and still editable: a change gives it a chain of its own, and it leaves the fold
      await cell(page, 'herdr-projects · Tasks').click()
      await editor(page).getByRole('button', { name: 'Primary effort: High', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Low', exact: true }).click()
      await waitFor(() => vm().get('task.effort', 'herdr-projects') === 'low')
      await answerOnlyNew(page)
      // it set something, so nothing is left to fold: the line goes and the row stays
      await table.getByRole('button', { name: /follow/ }).waitFor({ state: 'detached' })
      expect(await table.locator('tbody th[scope="row"] span.truncate').allTextContents()).toEqual(['Everywhere', 'vm-str', 'gtm', 'herdr-projects'])
      // a reset that leaves it with nothing keeps its editor open, and the row in view until the editor is closed
      await editor(page).getByRole('button', { name: 'Reset to inherited', exact: true }).click()
      await editor(page).getByRole('button', { name: 'Primary effort: High', exact: true }).waitFor()
      await answerOnlyNew(page)
      expect(await editor(page).count()).toBe(1)
      await closeEditor(page)
      await editor(page).waitFor({ state: 'detached' })
      expect(await table.getByRole('button', { name: /^1 space follows/ }).count()).toBe(1)
    } finally {
      await reset()
      await page.close()
    }
  })

  test("a chain's cell opens its editor; a change writes it at the row level, and Reset to inherited takes the whole chain back", async () => {
    await reset()
    const everywhere = pick('task.agent').value
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      await cell(page, 'gtm · Tasks').click()
      const pop = editor(page)
      await pop.waitFor()
      expect(await pop.textContent()).toContain('gtm · Tasks')
      // an entry's three controls: Agent, Model and Effort
      await pop.getByRole('button', { name: 'Primary agent: Codex', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Pi', exact: true }).click()
      await pop.getByRole('button', { name: 'Primary agent: Pi', exact: true }).waitFor()
      // written at gtm's own level, not Everywhere's
      expect(vm().get('task.agent', 'gtm')).toBe('pi')
      expect(pick('task.agent').value).toBe(everywhere)
      // the question about the waiting tasks is answered, and the editor waits (a press in a dialog leaves it open)
      await answerOnlyNew(page)
      await pop.waitFor()
      // Reset to inherited: back to what the levels above give, and gtm no longer sets any key of the chain
      await pop.getByRole('button', { name: 'Reset to inherited', exact: true }).click()
      await pop.getByRole('button', { name: `Primary agent: ${everywhere}`, exact: true }).waitFor()
      expect(vm().pick('task.agent', { space: 'gtm' }).from).not.toBe('space')
      expect(vm().get('task.agent', 'gtm')).toBe(everywhere)
      expect(await pop.getByRole('button', { name: 'Reset to inherited', exact: true }).count()).toBe(0)
      // the whole chain was written, so the backup's question comes too: nothing of the waiting tasks to apply, it says Done
      await askedWaiting(page).waitFor()
      await answerOnlyNew(page)
      await closeEditor(page)
      await pop.waitFor({ state: 'detached' })
      // gtm still sets its two tasks at once, so it stays a row of its own
      expect(await settings.getByRole('table', { name: 'Models by level', exact: true }).locator('tbody th[scope="row"] span.truncate').allTextContents()).toEqual(['Everywhere', 'vm-str', 'gtm'])
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a chain that is the very one its level above gives says so, and offers the reset', async () => {
    await reset()
    // gtm sets the CLI Everywhere would give anyway: the same chain, set here
    vm().set('task.agent', everywhereAgent(), { space: 'gtm' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const gtm = page.locator('[data-cell="p:vm-str:gtm|task"]').locator('xpath=..')
      await gtm.getByText('Same as vm-str.').waitFor()
      await gtm.getByRole('button', { name: 'Reset gtm · Tasks to inherited', exact: true }).click()
      await waitFor(() => vm().pick('task.agent', { space: 'gtm' }).from !== 'space')
      await gtm.getByText('Same as vm-str.').waitFor({ state: 'detached' })
      await answerOnlyNew(page)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a task agent changed in a space asks about the waiting tasks once: Apply moves them; a model after it is written at the space', async () => {
    await reset()
    const tasks = structuredClone(world.tasks)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      await settings.getByRole('button', { name: /^1 space follows/ }).click()
      await cell(page, 'herdr-projects · Tasks').click()
      const pop = editor(page)
      await pop.getByRole('button', { name: 'Primary agent: Claude Code', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Pi', exact: true }).click()
      const ask = askedWaiting(page)
      await ask.waitFor()
      const text = (await ask.textContent()) ?? ''
      expect(text).toContain('2 waiting tasks of herdr-projects (queued, To do, scheduled) start on pi (high) when their turn comes.')
      expect(text).toContain('Running tasks keep their agent.')
      await ask.getByRole('button', { name: 'Apply to 2 tasks', exact: true }).click()
      await ask.getByText('Applied to 2 waiting tasks.').waitFor()
      await ask.getByRole('button', { name: 'Done', exact: true }).click()
      await ask.waitFor({ state: 'detached' })
      expect(world.tasks.filter((t) => ['HP-203', 'HP-204'].includes(t.id)).map((t) => t.agent?.cli)).toEqual(['pi', 'pi'])
      // the model of the same row is a change too (its own question, not a second one for the same tasks)
      // pi lists no models until it is asked, so its model is a box: any id goes
      const model = pop.getByRole('textbox', { name: 'Primary model', exact: true })
      await model.fill('opencode-go/deepseek-v4.1-flash')
      await model.press('Enter')
      await waitFor(() => vm().get('task.model', 'herdr-projects') === 'opencode-go/deepseek-v4.1-flash')
      // the demo compares a waiting task's CLI only, so a model alone asks nothing here (a live machine asks, by the model too)
      expect(await askedWaiting(page).count()).toBe(0)
    } finally {
      world.tasks = tasks
      await reset()
      await page.close()
    }
  })

  test('a CLI change takes a model the new CLI lacks back to default; an effort change is written at the row', async () => {
    await reset()
    vm().set('task.agent', 'Claude Code', { space: 'gtm' })
    vm().set('task.model', 'Opus 5.5', { space: 'gtm' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      await cell(page, 'gtm · Tasks').click()
      const pop = editor(page)
      await pop.getByRole('button', { name: 'Primary agent: Claude Code', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).click()
      // Opus 5.5 is no Codex model: the model goes back to default with the CLI, in the same change
      await waitFor(() => vm().get('task.model', 'gtm') === 'default')
      expect(vm().get('task.agent', 'gtm')).toBe('Codex')
      await answerOnlyNew(page)
      // the effort it inherits from this machine is high
      await pop.getByRole('button', { name: 'Primary effort: High', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Low', exact: true }).click()
      await waitFor(() => vm().get('task.effort', 'gtm') === 'low')
      await answerOnlyNew(page)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a value refused is said in its popover, and nothing is written', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      await cell(page, 'gtm · Max tasks').click()
      await popover(page).getByRole('radio', { name: 'Limit', exact: true }).check()
      const box = popover(page).getByRole('textbox', { name: 'Limit, from 1 to 200' })
      await box.fill('500')
      await box.press('Enter')
      await popover(page).getByRole('status').filter({ hasText: 'Write a number from 0 to 200' }).waitFor()
      expect(vm().get('space.maxTasks', 'gtm')).toBe('2')
      await page.keyboard.press('Escape')
    } finally {
      await reset()
      await page.close()
    }
  })

  test('Add a backup adds the next one on the CLI of the one before it, and goes once the chain is full', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      // Everywhere has Backup 1 (Codex by default): the next is Backup 2, on Codex too
      await cell(page, 'Everywhere · Tasks').click()
      await editor(page).getByRole('button', { name: 'Add a backup', exact: true }).click()
      await editor(page).getByRole('button', { name: 'Backup 2 agent: Codex', exact: true }).waitFor()
      // adding a backup is a change of the chain: its question (nothing of the waiting tasks to apply) says Done
      await answerOnlyNew(page)
      expect(pick('task.fallback2').value).toBe('Codex')
      // the chain's cell lists it now, once the frame of the write has landed
      await page.locator('[data-cell="all|task"] [data-step]').nth(2).waitFor()
      expect(await page.locator('[data-cell="all|task"] [data-step]').count()).toBe(3)
      await closeEditor(page)
      await editor(page).waitFor({ state: 'detached' })
      // a chain with a primary and ten backups has no room: no button
      for (const k of ['reviewer.fallback', ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `reviewer.fallback${n}`)]) vm().set(k, 'Codex', 'all')
      await emit()
      // the frame with the full chain lands after emit() returns: the cell lists its eleven entries before the editor is opened
      // on it, or the editor opens on the chain of the frame before and the count below reads one entry
      await page.locator('[data-cell="all|reviewer"] [data-step]').nth(10).waitFor()
      await cell(page, 'Everywhere · Reviewer').click()
      await editor(page)
        .getByRole('list', { name: /chain$/ })
        .waitFor()
      await editor(page).getByRole('listitem').nth(10).waitFor()
      expect(await editor(page).getByRole('listitem').count()).toBe(11)
      expect(await editor(page).getByRole('button', { name: 'Add a backup', exact: true }).count()).toBe(0)
      await page.keyboard.press('Escape')
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a bulk set that is refused stays open and says why, in every space it failed in', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      await cell(page, 'Everywhere · Tasks').click()
      await page.getByRole('button', { name: 'Chain actions for Everywhere · Tasks · Primary', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Set for every space…', exact: true }).click()
      const dlg = page.getByRole('alertdialog', { name: 'Set Tasks · Primary for every space' })
      await dlg.getByRole('button', { name: 'Agent: Claude Code', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Pi', exact: true }).click()
      // pi lists no models: the model is a box, and a model id can't carry a "!"
      const model = dlg.getByRole('textbox', { name: 'Model', exact: true })
      await model.fill('bad!')
      await model.press('Enter')
      await dlg.getByRole('button', { name: 'Set for 2 spaces', exact: true }).click()
      await dlg.getByRole('status').filter({ hasText: 'Write a model id' }).waitFor()
      expect(await dlg.textContent()).toContain('gtm: Write a model id')
      expect(await dlg.textContent()).toContain('herdr-projects: Write a model id')
      expect(vm().pick('task.model', { space: 'gtm' }).from).not.toBe('space')
      // Cancel closes it; the question about the one change that went through follows it
      await dlg.getByRole('button', { name: 'Cancel', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
      await answerOnlyNew(page)
    } finally {
      await reset()
      await page.close()
    }
  })

  test("Set for every space, each space's own: written at each space; Everywhere and reset: the spaces and this machine lose their own", async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const dlg = page.getByRole('alertdialog', { name: 'Set Tasks · Primary for every space' })
      const open = async () => {
        await cell(page, 'Everywhere · Tasks').click()
        await page.getByRole('button', { name: 'Chain actions for Everywhere · Tasks · Primary', exact: true }).click()
        await page.getByRole('menuitem', { name: 'Set for every space…', exact: true }).click()
      }
      await open()
      await dlg.waitFor()
      await dlg.getByRole('button', { name: 'Agent: Claude Code', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).click()
      await dlg.getByRole('button', { name: 'Set for 2 spaces', exact: true }).click()
      // the dialog closes once written; the waiting tasks are asked about after it
      await dlg.waitFor({ state: 'detached' })
      expect(vm().pick('task.agent', { space: 'gtm' })).toEqual({ value: 'Codex', from: 'space' })
      expect(vm().pick('task.agent', { space: 'herdr-projects' })).toEqual({ value: 'Codex', from: 'space' })
      expect(pick('task.agent').from).toBe('default')
      await answerOnlyNew(page)
      await askedWaiting(page).waitFor({ state: 'detached' })

      // again, Everywhere and reset: Pi for every space, the spaces' own values reset
      await open()
      const again = page.getByRole('alertdialog', { name: 'Set Tasks · Primary for every space' })
      await again.getByRole('radio', { name: /Everywhere, and reset the spaces/ }).check()
      await again.getByRole('button', { name: 'Agent: Claude Code', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Pi', exact: true }).click()
      await again.getByRole('button', { name: 'Set for 2 spaces', exact: true }).click()
      await again.waitFor({ state: 'detached' })
      expect(pick('task.agent').value).toBe('pi')
      expect(vm().pick('task.agent', { space: 'gtm' }).from).not.toBe('space')
      expect(vm().pick('task.agent', { space: 'herdr-projects' }).from).not.toBe('space')
      await answerOnlyNew(page)
    } finally {
      await reset()
      await page.close()
    }
  })

  test("Copy this space's models to…: the chosen spaces get its values, each slot of every role", async () => {
    await reset()
    // gtm sets its primary, its effort and a backup of two roles: each is one slot the copy must carry
    vm().set('task.agent', 'pi', { space: 'gtm' })
    vm().set('task.effort', 'low', { space: 'gtm' })
    vm().set('task.fallback', 'Codex', { space: 'gtm' })
    vm().set('reviewer.fallback', 'pi', { space: 'gtm' })
    await emit()
    expect([vm().get('task.fallback', 'gtm'), vm().get('reviewer.fallback', 'gtm')]).toEqual(['Codex', 'pi'])
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      await settings.getByRole('button', { name: 'More for gtm' }).click()
      await page.getByRole('menuitem', { name: "Copy this space's models to…", exact: true }).click()
      const dlg = page.getByRole('alertdialog', { name: "Copy gtm's models to…" })
      await dlg.waitFor()
      expect(await dlg.getByRole('checkbox', { name: 'herdr-projects' }).isChecked()).toBe(true)
      await dlg.getByRole('button', { name: 'Copy to 1 space', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
      expect(vm().pick('task.agent', { space: 'herdr-projects' })).toEqual({ value: 'pi', from: 'space' })
      expect(vm().get('task.effort', 'herdr-projects')).toBe('low')
      // every slot of every role (each CLI, model and effort, backups too) reads at herdr-projects what it reads at gtm
      for (const k of CHAIN_KEYS) expect([k, vm().get(k, 'herdr-projects')]).toEqual([k, vm().get(k, 'gtm')])
      expect(vm().get('task.fallback', 'herdr-projects')).toBe('Codex')
      await answerOnlyNew(page)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('the plain columns: a space sets its Max tasks in its popover, a number', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      await cell(page, 'gtm · Max tasks').click()
      const pop = popover(page)
      await pop.waitFor()
      await pickLimit(pop, '4')
      await waitFor(() => vm().pick('space.maxTasks', { space: 'gtm' }).value === '4')
      expect(vm().pick('space.maxTasks', { space: 'gtm' })).toEqual({ value: '4', from: 'space' })
      await page.keyboard.press('Escape')
    } finally {
      await reset()
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Settings → Models on a phone', () => {
  test('one card per level that sets something, its roles with their whole chain; a line opens its editor under it; nothing wider than the screen', async () => {
    await reset()
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Models', exact: true }).tap()
      await settled(page)
      // one card per level: the page's own section and the cards are told apart by their rows' headings; herdr-projects is the fold
      const cards = page.locator('section[aria-label]:not([aria-label="Summary"]):has(> div > h3)')
      expect(await cards.evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')))).toEqual(['Everywhere', 'vm-str', 'gtm'])
      const fold = page.locator('section[aria-label="Spaces that set nothing"]').getByRole('button', { name: /^1 space follows/ })
      expect(await fold.textContent()).toBe('1 space follows vm-str and Everywhere: herdr-projects')
      const gtm = page.locator('section[aria-label="gtm"]')
      expect(await gtm.getByRole('heading', { level: 4 }).allTextContents()).toEqual(['Tasks', 'Coordinators', 'Reviewer', 'Advisor'])
      // the Tasks' line is its whole chain: gtm's primary runs Codex
      const chain = gtm.getByRole('list', { name: 'gtm · Tasks', exact: true })
      expect(await chain.getByRole('listitem').count()).toBe(2)
      expect(await chain.evaluate((el) => [el.tagName, getComputedStyle(el).listStyleType])).toEqual(['OL', 'decimal'])
      await gtm.getByRole('button', { name: 'Edit gtm · Tasks', exact: true }).tap()
      // a phone's editor opens under its line, in the card
      await gtm.getByRole('button', { name: 'Primary agent: Codex', exact: true }).tap()
      await page.getByRole('menuitemradio', { name: 'Pi', exact: true }).tap()
      await gtm.getByRole('button', { name: 'Primary agent: Pi', exact: true }).waitFor()
      expect(vm().get('task.agent', 'gtm')).toBe('pi')
      if (await askedWaiting(page).count()) await askedWaiting(page).getByRole('button', { name: 'Only new tasks', exact: true }).tap()
      // the fold opens the space as a card of its own
      await fold.tap()
      await page.locator('section[aria-label="herdr-projects"]').waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await reset()
      await page.close()
    }
  })
})
