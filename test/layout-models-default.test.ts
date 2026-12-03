// Settings → Models → Routing, "Make this the default…": a level's chain of one role written at Everywhere, with a checkbox for every
// level (this machine and each space, all checked, so they all read the default), what each loses and reads afterwards, a level
// left unchecked that keeps what it runs now (its own chain, or the one it read, written as its own), the warning when a level
// that is kept sits between Everywhere and the others, and the question about the waiting tasks.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { setScope } from '../server/live/models.ts'
import { rolePairs } from '../server/live/settings.ts'
import type { Action } from '../shared/types.ts'
import { layout, settled } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const vm = () => world.stores['vm-str']
const ROLES = ['task', 'coordinator', 'reviewer', 'advisor'] as const
const CHAIN_KEYS = ROLES.flatMap((role) => rolePairs(role).flatMap((p) => [p.cli, p.model, p.effort]))

/** the demo's Settings back as the Models tests found them: this machine's effort (high), gtm's Codex and two tasks at once */
async function reset() {
  const store = vm()
  for (const space of ['gtm', 'herdr-projects']) for (const k of [...CHAIN_KEYS, 'space.maxTasks']) store.set(k, null, { space })
  for (const k of [...CHAIN_KEYS, 'space.maxTasks']) store.set(k, null, 'all')
  for (const k of CHAIN_KEYS) store.set(k, null, 'machine')
  store.set('task.effort', 'high', 'machine')
  store.set('task.agent', 'Codex', { space: 'gtm' })
  store.set('space.maxTasks', '2', { space: 'gtm' })
  for (const key of ['claude.models', 'models.maxAtOnce']) store.set(key, null, 'machine')
  setScope('claude', undefined)
  await emit()
}
async function emit() {
  world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
  world.emit('snapshot')
}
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
/** a press outside the open editor closes it (Escape would close Settings with it) */
const closeEditor = (page: Page) => page.getByRole('region', { name: 'Settings' }).getByRole('heading', { name: 'Models', exact: true }).first().click()
const askedWaiting = (page: Page) => page.getByRole('alertdialog', { name: 'Apply to the tasks already created?' })
async function answerOnlyNew(page: Page) {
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

describe.skipIf(!browser)('Make this the default…', () => {
  /** this machine, gtm and herdr-projects each set a Tasks chain of their own; Everywhere sets none */
  async function everyLevelSetsOne() {
    await reset()
    vm().set('task.agent', 'Claude Code', 'machine')
    vm().set('task.model', 'claude-sonnet-5-5', 'machine')
    for (const space of ['gtm', 'herdr-projects']) {
      vm().set('task.agent', 'Codex', { space })
      vm().set('task.model', 'gpt-6-sol', { space })
    }
    await emit()
  }
  /** the dialog of gtm's Tasks chain, open, with every level it lists drawn */
  async function openDialog(page: Page, levels = 3) {
    await page.locator('[data-cell="p:vm-str:gtm|task"]').click()
    await page.getByRole('dialog', { name: 'Edit this chain' }).getByRole('button', { name: 'Make this the default…', exact: true }).click()
    const dlg = page.getByRole('alertdialog', { name: "Make gtm's Tasks chain the default" })
    await dlg.getByRole('list', { name: 'The chain' }).waitFor()
    await dlg
      .getByRole('checkbox')
      .nth(levels - 1)
      .waitFor()
    return dlg
  }
  const box = (dlg: ReturnType<Page['locator']>, name: string) => dlg.getByRole('checkbox', { name, exact: true })

  test('lists every level that sets a chain, all checked, with what each loses; Apply writes it at Everywhere and removes theirs, and the question covers each level', async () => {
    await everyLevelSetsOne()
    const asked: { key: string; place?: string }[] = []
    const act = world.act.bind(world)
    world.act = async (a: Action) => {
      if (a.type === 'apply-to-waiting') asked.push({ key: a.key, place: a.place })
      return act(a)
    }
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const dlg = await openDialog(page)
      expect(await dlg.getByRole('list', { name: 'The chain' }).getByRole('listitem').allTextContents()).toEqual(['Codex · GPT-6-Sol · high', 'Codex'])
      // the machine, the source and the other space, all checked, each with its chain now and its own removed
      const levels = dlg.getByRole('list', { name: 'Levels', exact: true }).getByRole('listitem')
      expect(await levels.count()).toBe(3)
      for (const name of ['vm-str', 'gtm', 'herdr-projects']) expect(await box(dlg, name).isChecked()).toBe(true)
      const machine = dlg.locator('[data-level="m:vm-str"]')
      const machineText = (await machine.textContent()) ?? ''
      expect(machineText).toContain('Runs now: Claude Code · Sonnet 5.5 · high → Codex.')
      expect(machineText).toContain("Its own chain is removed. Will read Everywhere's chain.")
      expect((await dlg.locator('[data-level="p:vm-str:gtm"]').textContent()) ?? '').toContain('Runs now: Codex · GPT-6-Sol · high → Codex.')
      // nothing is warned about, and the button says what happens
      expect(await dlg.getByRole('alert').count()).toBe(0)
      // nothing is written by the preview
      expect(vm().pick('task.agent', 'all').from).toBe('default')
      await dlg.getByRole('button', { name: 'Make it the default for 3 levels', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
      expect(vm().pick('task.agent', 'all')).toEqual({ value: 'Codex', from: 'all' })
      expect(vm().pick('task.agent', 'machine').from).toBe('all')
      expect(vm().pick('task.model', 'machine').from).toBe('all')
      // the machine's own effort goes with its chain: it was part of what it set
      expect(vm().pick('task.effort', 'machine').from).toBe('all')
      for (const space of ['gtm', 'herdr-projects']) expect(vm().pick('task.agent', { space }).from).toBe('all')
      await answerOnlyNew(page)
      // the question about the waiting tasks reached Everywhere's keys and each level that was reset
      for (const place of ['m:vm-str', 'p:vm-str:gtm', 'p:vm-str:herdr-projects']) expect(asked.some((x) => x.place === place)).toBe(true)
      expect(await page.locator('[data-cell="all|task"] [data-step="task.0"]').textContent()).toContain('Codex')
      await page.locator('[data-cell="all|task"]').click()
      expect(await page.getByRole('dialog', { name: 'Edit this chain' }).getByRole('button', { name: 'Make this the default…', exact: true }).count()).toBe(0)
      await closeEditor(page)
    } finally {
      world.act = act
      await reset()
      await page.close()
    }
  })

  test('unchecking the machine says what the spaces under it will read, Select none and Select all move every box, and a kept machine keeps its chain', async () => {
    await everyLevelSetsOne()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const dlg = await openDialog(page)
      // the machine is kept: gtm and herdr-projects read its chain, not the default, in the warning colour
      await box(dlg, 'vm-str').uncheck()
      const warning = dlg.getByRole('alert').filter({ hasText: "will read vm-str's chain, not the new default" })
      await warning.waitFor()
      expect((await warning.textContent()) ?? '').toBe("gtm, herdr-projects will read vm-str's chain, not the new default, because vm-str keeps its own.")
      expect(await warning.evaluate((el) => el.className)).toContain('text-need-fg')
      // nobody reads Everywhere then, which is said too
      const nobody = dlg.getByRole('alert').filter({ hasText: 'No level will read this default' })
      await nobody.waitFor()
      await dlg.getByRole('button', { name: 'Make it the default for 2 levels', exact: true }).waitFor()
      expect(((await dlg.locator('[data-level="m:vm-str"]').textContent()) ?? '').includes('Keeps its own: Claude Code · Sonnet 5.5 · high → Codex.')).toBe(true)
      expect((await dlg.locator('[data-level="p:vm-str:gtm"]').textContent()) ?? '').toContain("Will read vm-str's chain, not the default: vm-str keeps its own.")
      // Select none: the button no longer names levels, and every box is clear
      await dlg.getByRole('button', { name: 'Select none', exact: true }).click()
      await warning.waitFor({ state: 'detached' })
      for (const name of ['vm-str', 'gtm', 'herdr-projects']) expect(await box(dlg, name).isChecked()).toBe(false)
      await dlg.getByRole('button', { name: 'Make it the default', exact: true }).waitFor()
      // Select all: every box again, and the warning is gone
      await dlg.getByRole('button', { name: 'Select all', exact: true }).click()
      await dlg.getByRole('button', { name: 'Make it the default for 3 levels', exact: true }).waitFor()
      await nobody.waitFor({ state: 'detached' })
      for (const name of ['vm-str', 'gtm', 'herdr-projects']) expect(await box(dlg, name).isChecked()).toBe(true)
      // the machine kept, the two spaces reset: one write, the machine's chain stays and the spaces read it
      await box(dlg, 'vm-str').uncheck()
      await dlg.getByRole('button', { name: 'Make it the default for 2 levels', exact: true }).waitFor()
      await warning.waitFor()
      await dlg.getByRole('button', { name: 'Make it the default for 2 levels', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
      expect(vm().pick('task.agent', 'all')).toEqual({ value: 'Codex', from: 'all' })
      expect(vm().pick('task.agent', 'machine')).toEqual({ value: 'Claude Code', from: 'machine' })
      for (const space of ['gtm', 'herdr-projects']) expect(vm().pick('task.agent', { space })).toEqual({ value: 'Claude Code', from: 'machine' })
      await answerOnlyNew(page)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('on a short screen the dialog stays inside it: its levels scroll, and its title and buttons stay in view', async () => {
    await everyLevelSetsOne()
    const HEIGHT = 520
    const page = await chrome().newPage({ viewport: { width: 1440, height: HEIGHT } })
    try {
      await openModels(page)
      const dlg = await openDialog(page)
      const apply = dlg.getByRole('button', { name: 'Make it the default for 3 levels', exact: true })
      await apply.waitFor()
      // the dialog grows in: it is measured once it stands still
      await settled(page)
      const edges = (el: Element) => {
        const r = el.getBoundingClientRect()
        return { top: r.top, bottom: r.bottom }
      }
      const box = await dlg.evaluate(edges)
      expect(box.top).toBeGreaterThanOrEqual(0)
      expect(box.bottom).toBeLessThanOrEqual(HEIGHT)
      // the title above and the buttons below are in view, whatever the list between them holds
      expect((await dlg.getByRole('heading', { name: "Make gtm's Tasks chain the default" }).evaluate(edges)).top).toBeGreaterThanOrEqual(0)
      expect((await apply.evaluate(edges)).bottom).toBeLessThanOrEqual(HEIGHT)
      expect((await dlg.getByRole('button', { name: 'Cancel', exact: true }).evaluate(edges)).bottom).toBeLessThanOrEqual(HEIGHT)
      // what does not fit scrolls inside the dialog: the last level is out of view until it is scrolled to
      const body = dlg.locator('#confirm-desc')
      const sizes = await body.evaluate((el) => ({ scroll: el.scrollHeight, client: el.clientHeight, bottom: el.getBoundingClientRect().bottom }))
      expect(sizes.scroll).toBeGreaterThan(sizes.client)
      const last = dlg.locator('[data-level="p:vm-str:herdr-projects"]')
      expect((await last.evaluate(edges)).bottom).toBeGreaterThan(sizes.bottom)
      await last.scrollIntoViewIfNeeded()
      expect((await last.evaluate(edges)).bottom).toBeLessThanOrEqual(sizes.bottom + 1)
      // and its box is still pressed where it now is
      await dlg.getByRole('checkbox', { name: 'herdr-projects', exact: true }).click()
      await dlg.getByRole('button', { name: 'Make it the default for 2 levels', exact: true }).waitFor()
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a refusal is said in the dialog while the levels stay listed: nothing to change with nothing checked, and it writes nothing', async () => {
    await reset()
    // with this machine's own effort gone, only gtm sets a chain, and herdr-projects reads Everywhere's chain for every key
    vm().set('task.effort', null, 'machine')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      // herdr-projects sets nothing: it is folded, and its chain is Everywhere's already
      await page.getByRole('button', { name: /^1 space follows/ }).click()
      await page.locator('[data-cell="p:vm-str:herdr-projects|task"]').click()
      await page.getByRole('dialog', { name: 'Edit this chain' }).getByRole('button', { name: 'Make this the default…', exact: true }).click()
      const dlg = page.getByRole('alertdialog', { name: "Make herdr-projects's Tasks chain the default" })
      await dlg.getByRole('checkbox').nth(2).waitFor()
      // every level is listed, checked; gtm's own chain is the one thing the write would remove
      const apply = dlg.getByRole('button', { name: 'Make it the default for 3 levels', exact: true })
      await apply.waitFor()
      expect((await dlg.locator('[data-level="p:vm-str:gtm"]').textContent()) ?? '').toContain('Its own chain is removed.')
      expect((await dlg.locator('[data-level="m:vm-str"]').textContent()) ?? '').toContain("Sets no chain of its own. Will read Everywhere's chain.")
      await box(dlg, 'gtm').uncheck()
      await dlg.getByRole('status').filter({ hasText: 'Nothing to change' }).waitFor()
      expect(await dlg.getByRole('button', { name: 'Make it the default for 2 levels', exact: true }).isDisabled()).toBe(true)
      expect(await box(dlg, 'gtm').isChecked()).toBe(false)
      await dlg.getByRole('button', { name: 'Cancel', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
      expect(vm().pick('task.agent', 'all').from).toBe('default')
      expect(vm().pick('task.agent', { space: 'gtm' }).from).toBe('space')
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a level that sets no chain is listed too: checked it reads the new default, unchecked it keeps what it runs now as its own; a plan that cannot be asked for is said in the dialog', async () => {
    await reset()
    // this machine and gtm each set a Tasks chain; herdr-projects sets none, so it reads this machine's and then the default
    vm().set('task.agent', 'Claude Code', 'machine')
    vm().set('task.model', 'claude-sonnet-5-5', 'machine')
    vm().set('task.model', 'gpt-6-sol', { space: 'gtm' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    // the dialog's own reads, refused while the test says so: the screen's error path, which the demo cannot be made to take
    let fails = false
    await page.route('**/api/action', (route) => {
      const a = route.request().postDataJSON() as { type?: string }
      return fails && a.type === 'chain-default' ? route.abort() : route.continue()
    })
    try {
      await openModels(page)
      await page.getByRole('button', { name: /^1 space follows/ }).waitFor()
      const dlg = await openDialog(page)
      // the machine loses its chain: herdr-projects, which set none, would read the default instead of the machine's
      const follower = dlg.locator('[data-level="p:vm-str:herdr-projects"]')
      expect(await box(dlg, 'herdr-projects').isChecked()).toBe(true)
      expect((await follower.textContent()) ?? '').toContain("Sets no chain of its own. Will read Everywhere's chain.")
      await dlg.getByRole('button', { name: 'Make it the default for 3 levels', exact: true }).waitFor()
      // left unchecked it keeps the chain it runs now, the machine's, which the write gives it as its own
      await box(dlg, 'herdr-projects').uncheck()
      await follower.getByText(/Keeps what it runs now, written as its own chain/).waitFor()
      expect((await follower.textContent()) ?? '').toContain('Keeps what it runs now, written as its own chain: Claude Code · Sonnet 5.5 · high → Codex. Reads its own chain.')
      expect(await dlg.getByRole('alert').count()).toBe(0)
      expect(vm().pick('task.agent', { space: 'herdr-projects' }).from).toBe('machine')
      await dlg.getByRole('button', { name: 'Make it the default for 2 levels', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
      // one write: the default is gtm's chain, the machine follows it, and herdr-projects runs what it ran
      expect(vm().pick('task.agent', 'all')).toEqual({ value: 'Codex', from: 'all' })
      expect(vm().pick('task.agent', 'machine').from).toBe('all')
      expect(vm().pick('task.agent', { space: 'herdr-projects' })).toEqual({ value: 'Claude Code', from: 'space' })
      expect(vm().pick('task.model', { space: 'herdr-projects' })).toEqual({ value: 'claude-sonnet-5-5', from: 'space' })
      expect(vm().pick('task.agent', { space: 'gtm' }).from).toBe('all')
      await answerOnlyNew(page)
      await reset()
      vm().set('task.agent', 'Claude Code', 'machine')
      vm().set('task.model', 'gpt-6-sol', { space: 'gtm' })
      await emit()
      // a plan that cannot be read says so where the plan would be, and nothing can be applied
      fails = true
      await page.locator('[data-cell="p:vm-str:gtm|task"]').click()
      await page.getByRole('dialog', { name: 'Edit this chain' }).getByRole('button', { name: 'Make this the default…', exact: true }).click()
      const broken = page.getByRole('alertdialog', { name: "Make gtm's Tasks chain the default" })
      await broken.getByRole('status').filter({ hasText: 'Failed to fetch' }).waitFor()
      expect(await broken.getByRole('button', { name: 'Make it the default', exact: true }).isDisabled()).toBe(true)
      expect(await broken.getByRole('checkbox').count()).toBe(0)
      await broken.getByRole('button', { name: 'Cancel', exact: true }).click()
      expect(vm().pick('task.agent', 'all').from).toBe('default')
    } finally {
      fails = false
      await reset()
      await page.close()
    }
  })
})
