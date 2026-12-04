// Settings → Models, the chains as one compact unit: ten backups in all four roles never widen the table or the phone, the
// marks on a step that cannot start (not available, blocked, out until …), "Make this the default…" with its preview of who
// follows and who keeps their own, and "Replace a model…" with its preview of every slot it changes.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { scopePatterns, setScope } from '../server/live/models.ts'
import { rolePairs } from '../server/live/settings.ts'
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
// the demo's vm-str also sets the models of two priorities (Models by priority): a test of Routing's chains starts without them, as the
// Replace a model… dialog lists the models of those chains too (layout-priority-page.test.ts has it with them)
const LEVEL_KEYS = (['task.high', 'task.critical', 'reviewer.high', 'reviewer.critical'] as const).flatMap((role) => rolePairs(role).flatMap((p) => [p.cli, p.model, p.effort]))

/** the demo's Settings back as the Models tests found them: this machine's effort (high), gtm's Codex and two tasks at once */
async function reset() {
  const store = vm()
  for (const space of ['gtm', 'herdr-projects']) for (const k of [...CHAIN_KEYS, 'space.maxTasks']) store.set(k, null, { space })
  for (const k of [...CHAIN_KEYS, 'space.maxTasks']) store.set(k, null, 'all')
  for (const k of [...CHAIN_KEYS, ...LEVEL_KEYS]) store.set(k, null, 'machine')
  store.set('task.effort', 'high', 'machine')
  store.set('task.agent', 'Codex', { space: 'gtm' })
  store.set('space.maxTasks', '2', { space: 'gtm' })
  for (const key of ['claude.models', 'codex.models', 'models.maxAtOnce']) store.set(key, null, 'machine')
  setScope('claude', undefined)
  setScope('codex', undefined)
  await emit()
}
async function emit() {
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

/** a primary and ten backups in every role, at Everywhere, each backup on another CLI with a long model name */
function fillEveryChain() {
  const clis = ['Codex', 'pi', 'OpenCode', 'Antigravity', 'Claude Code']
  const models: Record<string, string> = {
    Codex: 'gpt-6-sol',
    pi: 'opencode-go/deepseek-v4.1-flash',
    OpenCode: 'nvidia/mistralai/mistral-large-4-1t-a52b',
    Antigravity: 'gemini-4-hydrogen',
    'Claude Code': 'claude-sonnet-5-5',
  }
  for (const role of ROLES)
    for (const [i, pair] of rolePairs(role).entries()) {
      // the primary of the advisor is off until it is set
      if (i === 0) vm().set(pair.cli, 'Claude Code', 'all')
      if (i === 0) continue
      const cli = clis[(i - 1) % clis.length] ?? 'Codex'
      vm().set(pair.cli, cli, 'all')
      vm().set(pair.model, models[cli] ?? 'default', 'all')
    }
}

describe.skipIf(!browser)('chains in the table', () => {
  test('ten backups in all four roles: no sideways scroll on a desktop, the table within its box, every chain whole', async () => {
    await reset()
    fillEveryChain()
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      const table = settings.getByRole('table', { name: 'Models by level', exact: true })
      // the table comes in with the page's lazy chunk, after the press that opens it: each chain's last entry is there
      // before the counts are read, or they read a table that is not drawn yet (0 of 6, seen in a full run)
      for (const role of ROLES) await page.locator(`[data-cell="all|${role}"] [data-step]`).nth(10).waitFor()
      for (const role of ROLES) expect(await page.locator(`[data-cell="all|${role}"] [data-step]`).count()).toBe(11)
      // the table is as wide as the box it is in, no cell is wider than its column, and the page does not scroll sideways
      const widths = await table.evaluate((el) => ({
        table: el.scrollWidth,
        box: el.parentElement?.clientWidth ?? 0,
        cells: [...el.querySelectorAll('td')].filter((c) => c.scrollWidth > c.clientWidth + 1).length,
      }))
      expect(widths.table).toBeLessThanOrEqual(widths.box)
      expect(widths.cells).toBe(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('ten backups in all four roles: the phone does not scroll sideways either', async () => {
    await reset()
    fillEveryChain()
    await emit()
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openModels(page, true)
      const everywhere = page.locator('section[aria-label="Everywhere"]')
      // as on the desktop: each chain's last entry is there before the counts are read
      for (const role of ROLES) await everywhere.locator(`[data-cell="all|${role}"] [data-step]`).nth(10).waitFor()
      for (const role of ROLES) expect(await everywhere.locator(`[data-cell="all|${role}"] [data-step]`).count()).toBe(11)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      expect(await everywhere.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a step that cannot start says why: not available, blocked, out until …', async () => {
    await reset()
    // gtm: its Primary on a Claude model, a backup on pi's model whose provider is out in the demo
    vm().set('task.agent', 'Claude Code', { space: 'gtm' })
    vm().set('task.model', 'claude-opus-5-5', { space: 'gtm' })
    vm().set('task.fallback', 'pi', { space: 'gtm' })
    vm().set('backup.model', 'opencode-go/deepseek-v4.1-flash', { space: 'gtm' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const gtm = page.locator('[data-cell="p:vm-str:gtm|task"]')
      expect(await gtm.locator('[data-step="task.0"] [data-mark]').count()).toBe(0)
      expect(await gtm.locator('[data-step="task.1"] [data-mark="out"]').textContent()).toMatch(/^\s*· out until .+/)
      // Opus is left out of this machine's list of Claude models (the demo keeps the list's scope in models.ts): not available
      setScope('claude', ['claude-sonnet-5-5'])
      await emit()
      await gtm.locator('[data-step="task.0"] [data-mark="unavailable"]').waitFor()
      expect(await gtm.locator('[data-step="task.0"] [data-mark]').textContent()).toMatch(/not available/)
      // and with 0 allowed in the caps it is blocked, which says more
      vm().set('models.maxAtOnce', 'claude/claude-opus-5-5=0', 'machine')
      await emit()
      await gtm.locator('[data-step="task.0"] [data-mark="blocked"]').waitFor()
      expect(await gtm.locator('[data-step="task.0"] [data-mark]').textContent()).toMatch(/blocked/)
      // the editor carries the mark on the entry's line too
      await gtm.click()
      await page.getByRole('dialog', { name: 'Edit this chain' }).getByText('blocked', { exact: true }).waitFor()
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a CLI that offers no model: a step on it is marked not available, with no model set too, and the pickers do not offer it for a new choice', async () => {
    await reset()
    // gtm: Primary on Claude Code, Backup 1 on Codex with no model set, Backup 2 on pi; Codex offers no model
    vm().set('task.agent', 'Claude Code', { space: 'gtm' })
    vm().set('task.fallback', 'Codex', { space: 'gtm' })
    vm().set('task.fallback2', 'pi', { space: 'gtm' })
    vm().set('codex.models', 'none', 'machine')
    setScope('codex', scopePatterns('none'))
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const gtm = page.locator('[data-cell="p:vm-str:gtm|task"]')
      await gtm.locator('[data-step="task.1"] [data-mark="unavailable"]').waitFor()
      expect(await gtm.locator('[data-step="task.1"] [data-mark]').textContent()).toMatch(/not available/)
      expect(await gtm.locator('[data-step="task.0"] [data-mark="unavailable"]').count()).toBe(0)
      await gtm.click()
      const pop = page.getByRole('dialog', { name: 'Edit this chain' })
      await pop.getByRole('button', { name: 'Backup 1 agent: Codex', exact: true }).waitFor()
      // the entry that names it keeps it in its own list; the others' lists do not offer it
      await pop.getByRole('button', { name: 'Backup 1 agent: Codex', exact: true }).click()
      expect(await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).count()).toBe(1)
      await page.keyboard.press('Escape')
      await pop.getByRole('button', { name: 'Primary agent: Claude Code', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Pi', exact: true }).waitFor()
      expect(await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).count()).toBe(0)
      expect(await page.getByRole('menuitemradio', { name: 'Antigravity', exact: true }).count()).toBe(1)
      await page.keyboard.press('Escape')
      await pop.getByRole('button', { name: 'Backup 2 agent: Pi', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Claude Code', exact: true }).waitFor()
      expect(await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).count()).toBe(0)
      expect(await page.getByRole('menuitemradio', { name: 'Off', exact: true }).count()).toBe(1)
      await page.keyboard.press('Escape')
    } finally {
      await reset()
      await page.close()
    }
  })

  test('Add a backup starts on the CLI before it unless that offers no model, and Replace a model… does not offer it for the replacement', async () => {
    await reset()
    vm().set('task.agent', 'Claude Code', { space: 'gtm' })
    vm().set('task.fallback', 'Codex', { space: 'gtm' })
    vm().set('task.model', 'claude-opus-5-5', { space: 'gtm' })
    vm().set('codex.models', 'none', 'machine')
    setScope('codex', scopePatterns('none'))
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      await page.locator('[data-cell="p:vm-str:gtm|task"]').click()
      const pop = page.getByRole('dialog', { name: 'Edit this chain' })
      // Backup 1 is Codex, which offers no model: the new Backup 2 starts on the first CLI that does, not on Codex
      await pop.getByRole('button', { name: 'Add a backup', exact: true }).click()
      await pop.getByRole('button', { name: 'Backup 2 agent: Claude Code', exact: true }).waitFor()
      expect(vm().get('task.fallback2', 'gtm')).toBe('Claude Code')
      await answerOnlyNew(page)
      // a press outside the open editor closes it (Escape would close Settings with it)
      await settings.getByRole('heading', { name: 'Models', exact: true }).first().click()
      await pop.waitFor({ state: 'detached' })
      // Replace a model…: the replacement's Agent is not offered Codex
      await settings.getByRole('button', { name: 'Replace a model…', exact: true }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Replace a model' })
      await dialog.getByRole('button', { name: /^Replacement agent: / }).click()
      await page.getByRole('menuitemradio', { name: 'Claude Code', exact: true }).waitFor()
      expect(await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).count()).toBe(0)
      expect(await page.getByRole('menuitemradio', { name: 'Pi', exact: true }).count()).toBe(1)
      await page.keyboard.press('Escape')
    } finally {
      await reset()
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Replace a model…', () => {
  test('lists the models slots set, previews every slot it changes with its level, role and position, then replaces them at their own levels', async () => {
    await reset()
    // gtm's Tasks and herdr-projects' Reviewer both name Codex's GPT-6-Sol
    vm().set('task.model', 'gpt-6-sol', { space: 'gtm' })
    vm().set('reviewer.agent', 'Codex', { space: 'herdr-projects' })
    vm().set('reviewer.model', 'gpt-6-sol', { space: 'herdr-projects' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      await settings.getByRole('button', { name: 'Replace a model…', exact: true }).click()
      const dlg = page.getByRole('alertdialog', { name: 'Replace a model' })
      await dlg.getByRole('button', { name: 'Model to replace: Codex · GPT-6-Sol · 2 slots', exact: true }).waitFor()
      // the preview: every slot that changes, at its level
      const list = dlg.getByRole('list', { name: 'Slots that change' })
      await list.waitFor()
      const lines = await list.getByRole('listitem').allTextContents()
      expect(lines.map((x) => x.split(':')[0]).sort()).toEqual(['gtm · Tasks · Primary', 'herdr-projects · Reviewer · Primary'])
      // what takes its place: another agent, which starts on its own default model
      await dlg.getByRole('button', { name: /^Replacement agent: /, exact: false }).click()
      await page.getByRole('menuitemradio', { name: 'Claude Code', exact: true }).click()
      await dlg.getByRole('button', { name: 'Replacement agent: Claude Code', exact: true }).waitFor()
      await dlg.getByRole('button', { name: 'Replace in 2 slots', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
      expect(vm().pick('task.agent', { space: 'gtm' })).toEqual({ value: 'Claude Code', from: 'space' })
      expect(vm().get('task.model', 'gtm')).toBe('default')
      expect(vm().pick('reviewer.agent', { space: 'herdr-projects' })).toEqual({ value: 'Claude Code', from: 'space' })
      // Everywhere and this machine were not touched
      expect(vm().pick('task.agent', 'all').from).toBe('default')
      await answerOnlyNew(page)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('with no model named by any slot it says so', async () => {
    await reset()
    vm().set('task.agent', null, { space: 'gtm' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      await settings.getByRole('button', { name: 'Replace a model…', exact: true }).click()
      const dlg = page.getByRole('alertdialog', { name: 'Replace a model' })
      await dlg.getByText('No slot sets a model of its own, so there is nothing to replace.').waitFor()
      await dlg.getByRole('button', { name: 'Cancel', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
    } finally {
      await reset()
      await page.close()
    }
  })
})
