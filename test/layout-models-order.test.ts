// Settings → Models: a chain entry drags by its handle (a mouse, or a held finger) inside the chain's editor, and its menu moves
// it, inserts a new entry above it or removes it, compacting the chain. Every change carries the CLI, model and effort
// together and writes only the row's scope, as one save.
import { describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
import { rolePairs } from '../server/live/settings.ts'
import { layout, settled, until } from './layout.ts'

const { browser, world, url } = await layout()
const vm = () => world.stores['vm-str']
const TASK_KEYS = rolePairs('task').flatMap((p) => [p.cli, p.model, p.effort])
const COORDINATOR_KEYS = rolePairs('coordinator').flatMap((p) => [p.cli, p.model, p.effort])
const CHAIN_KEYS = [...TASK_KEYS, ...COORDINATOR_KEYS]
const ROW = 'p:vm-str:gtm'

/** a mixed chain in gtm, with a value owned by each of the five CLIs Shepherdr supports */
async function mixed() {
  const store = vm()
  for (const level of ['all', 'machine', { space: 'gtm' }] as const) for (const key of CHAIN_KEYS) store.set(key, null, level)
  for (const [key, value] of Object.entries({
    'task.agent': 'Claude Code',
    'task.model': 'claude-opus-5-5',
    'task.effort': 'high',
    'task.fallback': 'Codex',
    'backup.model': 'gpt-6-sol',
    'backup.effort': 'xhigh',
    'task.fallback2': 'pi',
    'task.fallback2Model': 'opencode-go/deepseek-v4.1-flash',
    'task.fallback2Effort': 'medium',
    'task.fallback3': 'OpenCode',
    'task.fallback3Model': 'opencode-go/hungerg-free',
    'task.fallback4': 'Antigravity',
    'task.fallback4Model': 'gemini-4-hydrogen',
  }))
    store.set(key, value, { space: 'gtm' })
  world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
  world.emit('snapshot')
}

/** a change of the demo's Settings reaches the open page */
async function emit() {
  world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
  world.emit('snapshot')
}

async function reset() {
  const store = vm()
  for (const level of ['all', 'machine', { space: 'gtm' }] as const) for (const key of CHAIN_KEYS) store.set(key, null, level)
  store.set('task.effort', 'high', 'machine')
  store.set('task.agent', 'Codex', { space: 'gtm' })
  world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
  world.emit('snapshot')
}

async function openModels(page: Page, phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Models', exact: true }).click()
  // the page is a lazy chunk: its tabs are there before settled() is asked, or it answers for the screen before the page
  await page.getByRole('tablist', { name: 'Models', exact: true }).waitFor()
  await settled(page)
  return settings
}
/** opens a row's role editor from its cell */
async function openChain(page: Page, row: string, role: string, phone = false) {
  const cell = page.locator(`[data-cell="${row}|${role}"]`)
  await cell.scrollIntoViewIfNeeded()
  if (phone) await cell.tap()
  else await cell.click()
  await page.locator(`[data-chain^="${row}|${role}."]`).first().waitFor()
}

/** the entries of a role's chain in the editor, in position order: the CLI each one's Agent control shows */
const order = (page: Page, row = ROW, role = 'task') =>
  page.locator(`[data-chain^="${row}|${role}."]`).evaluateAll((els) =>
    els.map((el) => {
      const agent = el.querySelector('button[aria-haspopup="menu"][aria-label*=" agent: "]')
      return (agent?.getAttribute('aria-label') ?? '').split(': ')[1] ?? ''
    }),
  )
/** the handle of the entry at a position, and the box of its line */
const grip = (page: Page, n: number, row = ROW, role = 'task') => page.locator(`[data-chain="${row}|${role}.${n}"] [data-grip]`)
const line = (page: Page, n: number, row = ROW, role = 'task') => page.locator(`[data-chain="${row}|${role}.${n}"]`)

async function box(loc: Locator) {
  const b = await loc.boundingBox()
  if (!b) throw new Error('The chain entry is not on screen.')
  return b
}
/** a mouse drags the handle of one entry onto the line of another */
async function drag(page: Page, from: Locator, to: Locator) {
  await from.scrollIntoViewIfNeeded()
  const a = await box(from)
  const b = await box(to)
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 })
  await page.mouse.up()
}

/** a change can ask about waiting tasks, once per kind (the task agent's, a backup's): leave them for their next start, or
 *  for a backup change with nothing to apply, say Done */
async function onlyNew(page: Page) {
  await page.waitForTimeout(700)
  const ask = page.getByRole('alertdialog', { name: 'Apply to the tasks already created?' })
  for (let i = 0; i < 3 && (await ask.count()); i++) {
    const leave = ask.getByRole('button', { name: 'Only new tasks', exact: true })
    await ((await leave.count()) ? leave : ask.getByRole('button', { name: 'Done', exact: true })).click()
    await page.waitForTimeout(300)
  }
}

describe.skipIf(!browser)('reordering a model chain', () => {
  test('desktop: a mouse drags an entry by its handle; the menu moves it, inserts above on its CLI and removes it, compacting the chain', async () => {
    if (!browser) return
    await mixed()
    const everywhere = vm().everywhere()
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
    try {
      await openModels(page)
      await openChain(page, ROW, 'task')
      expect(await order(page)).toEqual(['Claude Code', 'Codex', 'Pi', 'OpenCode', 'Antigravity'])

      await drag(page, grip(page, 4), line(page, 0))
      await until(
        () => order(page),
        (xs) => xs[0] === 'Antigravity',
      )
      expect(vm().get('task.agent', 'gtm')).toBe('Antigravity')
      expect(vm().get('task.model', 'gtm')).toBe('gemini-4-hydrogen')
      expect(vm().get('task.fallback', 'gtm')).toBe('Claude Code')
      expect(vm().everywhere()).toEqual(everywhere)
      await onlyNew(page)

      await page.getByRole('button', { name: 'Chain actions for gtm · Tasks · Primary', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Move down', exact: true }).click()
      await until(
        async () => vm().get('task.agent', 'gtm'),
        (v) => v === 'Claude Code',
      )
      expect(vm().get('task.fallback', 'gtm')).toBe('Antigravity')
      await onlyNew(page)

      // Insert above: a new entry on the CLI of the one it was opened from, at its default model, and the rest move down
      await page.getByRole('button', { name: 'Chain actions for gtm · Tasks · Backup 1', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Insert above', exact: true }).click()
      await until(
        () => order(page),
        (xs) => xs.length === 6,
      )
      expect(await order(page)).toEqual(['Claude Code', 'Antigravity', 'Antigravity', 'Codex', 'Pi', 'OpenCode'])
      expect(vm().get('task.fallback', 'gtm')).toBe('Antigravity')
      expect(vm().get('backup.model', 'gtm')).toBe('default')
      expect(vm().get('task.fallback2Model', 'gtm')).toBe('gemini-4-hydrogen')
      expect(vm().everywhere()).toEqual(everywhere)
      await onlyNew(page)
      // a chain with its primary and ten backups has no room to insert another, and no button to add one
      const later = [6, 7, 8, 9, 10].map((n) => `task.fallback${n}`)
      for (const key of later) vm().set(key, 'Codex', { space: 'gtm' })
      await emit()
      await until(
        () => order(page),
        (xs) => xs.length === 11,
      )
      await page.getByRole('button', { name: 'Chain actions for gtm · Tasks · Primary', exact: true }).click()
      expect(await page.getByRole('menuitem', { name: 'Insert above', exact: true }).isDisabled()).toBe(true)
      await page.keyboard.press('Escape')
      expect(await page.getByRole('button', { name: 'Add a backup', exact: true }).count()).toBe(0)
      // back to the six entries the rest of the test moves
      for (const key of later) vm().set(key, 'off', { space: 'gtm' })
      await emit()
      await until(
        () => order(page),
        (xs) => xs.length === 6,
      )

      // a press that is not on a handle moves nothing, in the editor's body
      const before = vm().chainAt('task', { space: 'gtm' })
      const body = await box(line(page, 2).getByText('Effort', { exact: true }))
      await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2)
      await page.mouse.down()
      await page.mouse.move(body.x + body.width / 2, body.y + body.height / 2 - 120, { steps: 6 })
      await page.mouse.up()
      expect(vm().chainAt('task', { space: 'gtm' })).toEqual(before)
      expect(await editor(page).count()).toBe(1)

      // Remove takes the entry out and compacts the chain: the later ones move up, the last position is off
      await page.getByRole('button', { name: 'Chain actions for gtm · Tasks · Backup 1', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Remove', exact: true }).click()
      await until(
        () => order(page),
        (xs) => xs.length === 5,
      )
      expect(await order(page)).toEqual(['Claude Code', 'Antigravity', 'Codex', 'Pi', 'OpenCode'])
      expect(
        vm()
          .chainAt('task', { space: 'gtm' })
          .map((x) => x.cli),
      ).toEqual(['Claude Code', 'Antigravity', 'Codex', 'pi', 'OpenCode', ...Array.from({ length: 6 }, () => 'off')])
      expect(vm().get('task.fallback', 'gtm')).toBe('Antigravity')
      expect(vm().get('backup.model', 'gtm')).toBe('gemini-4-hydrogen')
      expect(vm().everywhere()).toEqual(everywhere)
      await onlyNew(page)

      // a cancelled pointer leaves the chain where it was
      const beforeCancel = await order(page)
      // the press in the body selected some text: a press on selected text would start the browser's own drag
      await page.evaluate(() => getSelection()?.removeAllRanges())
      const handle = grip(page, 2)
      await handle.scrollIntoViewIfNeeded()
      const from = await box(handle)
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
      await page.mouse.down()
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2 + 30)
      expect(await page.evaluate(() => document.documentElement.style.cursor)).toBe('grabbing')
      await line(page, 2).dispatchEvent('pointercancel', { pointerId: 1 })
      expect(await page.evaluate(() => document.documentElement.style.cursor)).toBe('')
      await page.mouse.up()
      expect(await order(page)).toEqual(beforeCancel)
    } finally {
      await page.close()
      await reset()
    }
  }, 40_000)

  test('desktop: a move the server refuses is said under the table and writes nothing; a default entry moved into Backup 1 keeps its own CLI default', async () => {
    if (!browser) return
    await reset()
    const store = vm()
    // coordinators: Claude Code, an off Backup 1, and Codex at Backup 2
    for (const [key, value] of Object.entries({
      'coordinator.agent': 'Claude Code',
      'coordinator.fallback': 'off',
      'coordinator.fallback2': 'Codex',
      'task.fallback': 'Codex',
      'backup.model': 'gpt-6-sol',
      'backup.effort': 'xhigh',
    }))
      store.set(key, value, { space: 'gtm' })
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
    try {
      await openModels(page)
      await openChain(page, ROW, 'coordinator')
      expect(await order(page, ROW, 'coordinator')).toEqual(['Claude Code', 'Off', 'Codex'])
      // an off backup cannot become the Primary: the whole move is refused and the row says why
      const backup = store.get('coordinator.fallback', 'gtm')
      await page.getByRole('button', { name: 'Chain actions for gtm · Coordinators · Backup 1', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Move up', exact: true }).click()
      await page.getByRole('status').filter({ hasText: 'gtm · Coordinators:' }).waitFor()
      expect(store.get('coordinator.fallback', 'gtm')).toBe(backup)

      // Backup 2 moved up into Backup 1 keeps this CLI's own default model and effort, not the tasks' backup's
      await page.getByRole('button', { name: 'Chain actions for gtm · Coordinators · Backup 2', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Move up', exact: true }).click()
      await until(
        async () => store.get('coordinator.fallback', 'gtm'),
        (v) => v === 'Codex',
      )
      expect(store.readAt('coordinator.fallbackModel', { space: 'gtm' }).value).toBe('default')
      expect(store.readAt('coordinator.fallbackEffort', { space: 'gtm' }).value).toBe('default')
      await until(
        () => order(page, ROW, 'coordinator'),
        (xs) => xs.join() === 'Claude Code,Codex',
      )
      // the next change clears the refusal
      expect(await page.getByRole('status').filter({ hasText: 'gtm · Coordinators:' }).count()).toBe(0)
      await onlyNew(page)
    } finally {
      await page.close()
      await reset()
    }
  }, 30_000)

  test('desktop: a stale screen that removes an entry the server no longer has is refused, and says why', async () => {
    if (!browser) return
    await mixed()
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
    try {
      await openModels(page)
      await openChain(page, ROW, 'task')
      // the chain loses its last entry behind the screen's back (no snapshot yet), then Remove is pressed on it
      vm().set('task.fallback4', null, { space: 'gtm' })
      await page.getByRole('button', { name: 'Chain actions for gtm · Tasks · Backup 4', exact: true }).click()
      await page.getByRole('menuitem', { name: 'Remove', exact: true }).click()
      await page.getByRole('status').filter({ hasText: 'gtm · Tasks: That position has no entry to remove.' }).waitFor()
    } finally {
      await page.close()
      await reset()
    }
  }, 30_000)

  test('desktop: a backup moved asks about the waiting tasks too, though only those with backups of their own take it', async () => {
    if (!browser) return
    await mixed()
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
    try {
      await openModels(page)
      await openChain(page, ROW, 'task')
      // Backup 3 onto the place of Backup 2
      await drag(page, grip(page, 3), line(page, 2))
      const ask = page.getByRole('alertdialog', { name: 'Apply to the tasks already created?' })
      await ask.waitFor()
      // the demo's waiting tasks of gtm read Settings' backups at their turn: there is nothing to apply, so the question says Done
      expect(await ask.getByRole('button', { name: 'Done', exact: true }).count()).toBe(1)
      expect(await ask.getByRole('button', { name: 'Only new tasks', exact: true }).count()).toBe(0)
      expect((await ask.textContent()) ?? '').toContain("read Settings' backups at their turn anyway")
      await ask.getByRole('button', { name: 'Done', exact: true }).click()
      await ask.waitFor({ state: 'detached' })
    } finally {
      await page.close()
      await reset()
    }
  }, 30_000)

  test('desktop: a backup change asks the waiting task that keeps backups of its own, and Apply drops them', async () => {
    if (!browser) return
    const HP = 'p:vm-str:herdr-projects'
    // HP-203 waits in herdr-projects with backups of its own (task add --set): a backup change reaches it
    await reset()
    world.ownBackups.add('HP-203')
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 } })
    try {
      const settings = await openModels(page)
      // herdr-projects sets nothing, so it is folded: open the line, then its chain
      await settings.getByRole('button', { name: /^1 space follows/ }).click()
      await openChain(page, HP, 'task')
      // its Backup 1 onto its Primary: the whole chain is written, so the task agent's question comes first
      await drag(page, grip(page, 1, HP), line(page, 0, HP))
      const ask = page.getByRole('alertdialog', { name: 'Apply to the tasks already created?' })
      await ask.waitFor()
      await ask.getByRole('button', { name: 'Only new tasks', exact: true }).click()
      await ask.filter({ hasText: 'has backups of its own from task add' }).waitFor()
      expect((await ask.textContent()) ?? '').toContain('1 waiting task of herdr-projects (queued, To do, scheduled) has backups of its own from task add')
      await ask.getByRole('button', { name: 'Apply to 1 task', exact: true }).click()
      await ask.getByRole('button', { name: 'Done', exact: true }).waitFor()
      expect((await ask.textContent()) ?? '').toContain('Backups applied to 1 waiting task.')
      expect(world.ownBackups.has('HP-203')).toBe(false)
      await ask.getByRole('button', { name: 'Done', exact: true }).click()
      await ask.waitFor({ state: 'detached' })
    } finally {
      world.ownBackups.delete('HP-203')
      for (const key of CHAIN_KEYS) vm().set(key, null, { space: 'herdr-projects' })
      world.emit('snapshot')
      await page.close()
      await reset()
    }
  }, 30_000)

  test('phone: the menu moves, inserts and removes, and a held finger drags a whole entry up the list', async () => {
    if (!browser) return
    await mixed()
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openModels(page, true)
      await openChain(page, ROW, 'task', true)
      expect(await order(page)).toEqual(['Claude Code', 'Codex', 'Pi', 'OpenCode', 'Antigravity'])

      await page.getByRole('button', { name: 'Chain actions for gtm · Tasks · Primary', exact: true }).tap()
      await page.getByRole('menuitem', { name: 'Move down', exact: true }).tap()
      await until(
        async () => vm().get('task.agent', 'gtm'),
        (v) => v === 'Codex',
      )
      await onlyNew(page)

      await page.getByRole('button', { name: 'Chain actions for gtm · Tasks · Backup 1', exact: true }).tap()
      await page.getByRole('menuitem', { name: 'Insert above', exact: true }).tap()
      await until(
        async () => vm().get('task.fallback', 'gtm'),
        (v) => v === 'Claude Code',
      )
      expect(vm().get('backup.model', 'gtm')).toBe('default')
      await onlyNew(page)
      await until(
        () => order(page),
        (xs) => xs.length === 6,
      )

      // Remove the inserted entry again: the chain compacts
      await page.getByRole('button', { name: 'Chain actions for gtm · Tasks · Backup 1', exact: true }).tap()
      await page.getByRole('menuitem', { name: 'Remove', exact: true }).tap()
      await until(
        () => order(page),
        (xs) => xs.length === 5,
      )
      expect(await order(page)).toEqual(['Codex', 'Claude Code', 'Pi', 'OpenCode', 'Antigravity'])
      await onlyNew(page)

      // a held finger on the handle drags the entry up the list
      await grip(page, 2).scrollIntoViewIfNeeded()
      const from = await box(grip(page, 2))
      const to = await box(line(page, 0))
      const cdp = await page.context().newCDPSession(page)
      const x = from.x + from.width / 2
      const y = from.y + from.height / 2
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      await page.waitForTimeout(600)
      for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + ((to.y + to.height / 2 - y) * i) / 8 }] })
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await until(
        async () => vm().get('task.agent', 'gtm'),
        (v) => v === 'Pi' || v === 'pi',
      )
      expect(vm().get('task.fallback', 'gtm')).toBe('Codex')
      await onlyNew(page)

      // a refused move says why under the cards, and writes nothing
      for (const [key, value] of Object.entries({ 'coordinator.agent': 'Claude Code', 'coordinator.fallback': 'off', 'coordinator.fallback2': 'Codex' })) vm().set(key, value, { space: 'gtm' })
      world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
      world.emit('snapshot')
      await page.locator(`[data-cell="${ROW}|task"]`).tap()
      await openChain(page, ROW, 'coordinator', true)
      const backup = vm().get('coordinator.fallback', 'gtm')
      await page.getByRole('button', { name: 'Chain actions for gtm · Coordinators · Backup 1', exact: true }).tap()
      await page.getByRole('menuitem', { name: 'Move up', exact: true }).tap()
      await page.getByRole('status').filter({ hasText: 'gtm · Coordinators:' }).waitFor()
      expect(vm().get('coordinator.fallback', 'gtm')).toBe(backup)
    } finally {
      await page.close()
      await reset()
    }
  }, 40_000)
})

const editor = (page: Page) => page.getByRole('dialog', { name: 'Edit this chain' })
