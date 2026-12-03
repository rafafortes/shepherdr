// Settings → Models, the chains as one compact unit: five backups in all four roles never widen the table or the phone, the
// marks on a step that cannot start (not available, blocked, out until …), "Make this the default…" with its preview of who
// follows and who keeps their own, and "Replace a model…" with its preview of every slot it changes.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { setScope } from '../server/live/models.ts'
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

/** a primary and five backups in every role, at Everywhere, each backup on another CLI with a long model name */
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
      const cli = clis[i - 1] ?? 'Codex'
      vm().set(pair.cli, cli, 'all')
      vm().set(pair.model, models[cli] ?? 'default', 'all')
    }
}

describe.skipIf(!browser)('chains in the table', () => {
  test('five backups in all four roles: no sideways scroll on a desktop, the table within its box, every chain whole', async () => {
    await reset()
    fillEveryChain()
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      const table = settings.getByRole('table', { name: 'Models by level', exact: true })
      // the table comes in with the page's lazy chunk, after the press that opens it: each chain's last entry is there
      // before the counts are read, or they read a table that is not drawn yet (0 of 6, seen in a full run)
      for (const role of ROLES) await page.locator(`[data-cell="all|${role}"] [data-step]`).nth(5).waitFor()
      for (const role of ROLES) expect(await page.locator(`[data-cell="all|${role}"] [data-step]`).count()).toBe(6)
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

  test('five backups in all four roles: the phone does not scroll sideways either', async () => {
    await reset()
    fillEveryChain()
    await emit()
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openModels(page, true)
      const everywhere = page.locator('section[aria-label="Everywhere"]')
      // as on the desktop: each chain's last entry is there before the counts are read
      for (const role of ROLES) await everywhere.locator(`[data-cell="all|${role}"] [data-step]`).nth(5).waitFor()
      for (const role of ROLES) expect(await everywhere.locator(`[data-cell="all|${role}"] [data-step]`).count()).toBe(6)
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
})

describe.skipIf(!browser)('Make this the default…', () => {
  test('previews who follows Everywhere and who keeps their own, then writes it once at Everywhere and resets the ones that follow', async () => {
    await reset()
    // herdr-projects runs the very chain gtm does; vm-str sets only an effort of its own
    vm().set('task.agent', 'Codex', { space: 'herdr-projects' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      await page.locator('[data-cell="p:vm-str:gtm|task"]').click()
      const pop = page.getByRole('dialog', { name: 'Edit this chain' })
      await pop.getByRole('button', { name: 'Make this the default…', exact: true }).click()
      const dlg = page.getByRole('alertdialog', { name: "Make gtm's Tasks chain the default" })
      await dlg.getByRole('list', { name: 'The chain' }).waitFor()
      const text = (await dlg.textContent()) ?? ''
      expect(await dlg.getByRole('listitem').allTextContents()).toEqual(['Codex · high', 'Codex'])
      expect(text).toContain('Follow Everywhere from then on, their own copy of this chain removed: gtm, herdr-projects.')
      expect(text).toContain("Read this chain too, as Everywhere's: vm-str (sets some keys of its own).")
      // nothing is written by the preview
      expect(vm().pick('task.agent', 'all').from).toBe('default')
      await dlg.getByRole('button', { name: 'Make it the default', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
      expect(vm().pick('task.agent', 'all')).toEqual({ value: 'Codex', from: 'all' })
      expect(vm().pick('task.agent', { space: 'gtm' }).from).toBe('all')
      expect(vm().pick('task.agent', { space: 'herdr-projects' }).from).toBe('all')
      // the machine's own effort stays where it was
      expect(vm().pick('task.effort', 'machine').value).toBe('high')
      await answerOnlyNew(page)
      // Everywhere's own cell reads it, strong; and its editor has no "Make this the default"
      expect(await page.locator('[data-cell="all|task"] [data-step="task.0"]').textContent()).toContain('Codex')
      await page.locator('[data-cell="all|task"]').click()
      expect(await page.getByRole('dialog', { name: 'Edit this chain' }).getByRole('button', { name: 'Make this the default…', exact: true }).count()).toBe(0)
      await closeEditor(page)
      expect(await settings.getByRole('table', { name: 'Models by level', exact: true }).count()).toBe(1)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a refusal is said in the dialog: nothing to change, and it writes nothing', async () => {
    await reset()
    // with this machine's own effort gone, herdr-projects reads Everywhere's chain for every key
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
      await dlg.getByRole('status').waitFor()
      expect(await dlg.getByRole('button', { name: 'Make it the default', exact: true }).isDisabled()).toBe(true)
      await dlg.getByRole('button', { name: 'Cancel', exact: true }).click()
      await dlg.waitFor({ state: 'detached' })
      expect(vm().pick('task.agent', 'all').from).toBe('default')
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
