// Settings → Models, the chains as one compact unit: ten backups in all four roles never widen the table or the phone, the
// marks on a step that cannot start (not available, blocked, out until …), "Make this the default…" with its preview of who
// follows and who keeps their own, "Replace a model…" with its preview of every slot it changes, and each entry's max-at-once
// cap shown where the models actually apply to it and changed right there (SHE-217).
import { describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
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
  // caps go back to everywhere they are unset, Everywhere included: a test that seeds one there must not leave it for the
  // next (a broad entry at Everywhere reads on every row below it)
  const capLevels: ('all' | 'machine' | { space: string })[] = ['all', 'machine', { space: 'gtm' }, { space: 'herdr-projects' }]
  for (const level of capLevels) store.set('models.maxAtOnce', null, level)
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

describe.skipIf(!browser)('Max at once, in the chain editor', () => {
  const MACHINE = 'm:vm-str'
  /** the cap text a level has, as the settings store holds it */
  const capsAt = (level: 'all' | 'machine') => vm().pick('models.maxAtOnce', level).value
  /** open a row's chain editor from its cell in the table */
  async function openEditor(page: Page, cell: string) {
    await page.locator(cell).click()
    return page.getByRole('dialog', { name: 'Edit this chain' })
  }
  /** wait for a cap cell to read those words: after a save the table may be written and read again by more than one
   *  request, and what is asserted is the content, not how long it took */
  async function showsCap(locator: Locator, words: string, tries = 300) {
    for (let i = 0; i < tries; i++) {
      const text = await locator.textContent().catch(() => null)
      if (text === words) return
      await new Promise((r) => setTimeout(r, 100))
    }
    throw new Error(`the entry never showed ${JSON.stringify(words)}, it still shows ${JSON.stringify(await locator.textContent())}`)
  }

  test('desktop: each entry shows the cap its model sits under, at every row; a press opens the editor Limits & usage has, and a save changes it where it is set', async () => {
    await reset()
    // Tasks on Claude's Opus wherever; Everywhere puts Opus at 7 and holds pi at 2 with a CLI-level entry (no model of its
    // own); gtm's backup names a pi model that has none, so it shows what holds it, and this machine's row its own entry once set
    vm().set('task.model', 'claude-opus-5-5', 'machine')
    vm().set('models.maxAtOnce', 'claude/claude-opus-5-5=7, pi.spark=2', 'all')
    vm().set('task.fallback', 'pi', { space: 'gtm' })
    vm().set('backup.model', 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold', { space: 'gtm' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      // Everywhere's row reads what binds it with no cap of this machine's own yet: Everywhere's value, said as set there
      let editor = await openEditor(page, '[data-cell="all|task"]')
      let cap = editor.locator('[data-chain="all|task.0"] [data-cap]')
      await cap.waitFor()
      expect(await cap.textContent()).toBe('7')
      expect(await cap.getAttribute('aria-label')).toMatch(/Max at once for .*· Tasks · Primary: 7$/)
      expect(await cap.getAttribute('title')).toContain('set Everywhere.')
      // gtm's row: its backup on pi, held by a broader entry — the value's source shows beside it
      await settings.getByRole('heading', { name: 'Models', exact: true }).first().click()
      await editor.waitFor({ state: 'detached' })
      editor = await openEditor(page, '[data-cell="p:vm-str:gtm|task"]')
      cap = editor.locator('[data-chain="p:vm-str:gtm|task.1"] [data-cap]')
      await cap.waitFor()
      expect(await cap.textContent()).toBe('2 · pi · spark')
      expect(await cap.getAttribute('title')).toContain('Held by pi · spark=2, set Everywhere.')
      // this machine's row, once it has an entry of its own: its number, said as set here
      vm().set('models.maxAtOnce', 'claude/claude-opus-5-5=3', 'machine')
      await emit()
      await settings.getByRole('heading', { name: 'Models', exact: true }).first().click()
      await editor.waitFor({ state: 'detached' })
      editor = await openEditor(page, `[data-cell="${MACHINE}|task"]`)
      cap = editor.locator(`[data-chain="${MACHINE}|task.0"] [data-cap]`)
      await cap.waitFor()
      expect(await cap.textContent()).toBe('3')
      // a press opens the same editor Limits & usage has, under the entry: its three choices, at the value in force here
      await cap.click()
      const pop = editor.getByRole('group', { name: 'Most claude/claude-opus-5-5 at once', exact: true })
      await pop.waitFor()
      expect(await pop.getByRole('radio', { name: 'This machine', exact: true }).isChecked()).toBe(true)
      expect(await pop.getByRole('radio', { name: 'Limit', exact: true }).isChecked()).toBe(true)
      // a save writes the same setting in the same place, and the entry shows it at once
      const tb = pop.getByRole('textbox', { name: /^Limit, from 1 to/ })
      await tb.fill('5')
      const save = pop.getByRole('button', { name: 'Save', exact: true })
      await save.click()
      await pop.waitFor({ state: 'detached' })
      expect(capsAt('machine')).toBe('claude/claude-opus-5-5=5')
      await showsCap(cap, '5', 60)
      // Everywhere's own value is untouched by a save at this machine
      expect(capsAt('all')).toBe('claude/claude-opus-5-5=7, pi.spark=2')
    } finally {
      await reset()
      await page.close()
    }
  })

  test('desktop: a model held at 0 says the words and keeps its one way out (the Unblock); an entry on a CLI that offers no model has no cap control', async () => {
    await reset()
    // this machine: Coordinators on Claude's Haiku, blocked by a 0 of its own
    vm().set('coordinator.model', 'claude-haiku-5-5', 'machine')
    vm().set('models.maxAtOnce', 'claude/claude-haiku-5-5=0', 'machine')
    // gtm: a backup on Codex, which offers no model here — an entry with nothing to show a cap for
    vm().set('task.fallback', 'Codex', { space: 'gtm' })
    vm().set('codex.models', 'none', 'machine')
    setScope('codex', scopePatterns('none'))
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page)
      // the blocked entry: the words only — a second way out beside SHE-215's Unblock would compete with it
      let editor = await openEditor(page, `[data-cell="${MACHINE}|coordinator"]`)
      const cap = editor.locator(`[data-chain="${MACHINE}|coordinator.0"] [data-cap]`)
      await cap.waitFor()
      expect(await cap.evaluate((el) => el.tagName)).toBe('SPAN')
      expect(await cap.textContent()).toBe('blocked · 0 allowed')
      expect(await cap.getAttribute('title')).toContain('claude/claude-haiku-5-5=0, set this machine.')
      expect(await editor.locator(`[data-chain="${MACHINE}|coordinator.0"] button[data-cap]`).count()).toBe(0)
      // the entry's one way out is still there: its own Unblock
      await editor.locator(`[data-chain="${MACHINE}|coordinator.0"] [data-unblock]`).waitFor()
      await settings.getByRole('heading', { name: 'Models', exact: true }).first().click()
      await editor.waitFor({ state: 'detached' })
      // gtm's backup on a CLI that offers no model: the column is there, the control is not
      editor = await openEditor(page, '[data-cell="p:vm-str:gtm|task"]')
      expect(await editor.locator('[data-chain="p:vm-str:gtm|task.1"] [data-cap]').count()).toBe(0)
      expect(await editor.getByRole('button', { name: 'Backup 1 agent: Codex', exact: true }).count()).toBe(1)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('desktop: a space row opens its cap editor at that space, and a save writes there', async () => {
    await reset()
    // gtm's backup on pi's spark models, the space holding that model itself at 1; nowhere else sets a cap, so the save
    // below is fitted down to nothing: its number is written as it is typed
    vm().set('task.fallback', 'pi', { space: 'gtm' })
    vm().set('backup.model', 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold', { space: 'gtm' })
    vm().set('models.maxAtOnce', 'pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold=1', { space: 'gtm' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const editor = await openEditor(page, '[data-cell="p:vm-str:gtm|task"]')
      const cap = editor.locator('[data-chain="p:vm-str:gtm|task.1"] [data-cap]')
      await cap.waitFor()
      expect(await cap.textContent()).toBe('1')
      // a press opens the editor at this space's own entry: "This space" is picked, at the number it holds
      await cap.click()
      // the editor's own group carries this name exactly; the choices below it carry one of their own, so the match is on
      // the root and its words alone
      const pop = editor.getByRole('group', { name: `Most pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold at once`, exact: true })
      await pop.waitFor()
      // this radio's label holds a select of the spaces beside its words, so the match is on what it starts with
      expect(await pop.getByRole('radio', { name: 'This space' }).isChecked()).toBe(true)
      // a save writes the same setting in the same place — gtm's own entry, not this machine's
      const tb = pop.getByRole('textbox', { name: /^Limit, from 1 to/ })
      await tb.fill('4')
      await pop.getByRole('button', { name: 'Save', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      expect(vm().pick('models.maxAtOnce', { space: 'gtm' }).value).toBe('pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold=4')
      // and the table shows it, read again after the write (a fetch of its own can land after the save's own refetch)
      await showsCap(cap, '4', 60)
    } finally {
      await reset()
      await page.close()
    }
  })

  test('desktop: a space row whose own entry sits above the machine total shows the lower of the two, and says the other', async () => {
    await reset()
    // Everywhere holds pi's spark at 4; gtm's own backup holds it at 2. Both apply to every run there, so what binds gtm
    // is its lower one — and the table says which, rather than leaving the other to be found by guessing
    vm().set('task.fallback', 'pi', { space: 'gtm' })
    vm().set('backup.model', 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold', { space: 'gtm' })
    vm().set('models.maxAtOnce', 'pi.spark=2', { space: 'gtm' })
    vm().set('models.maxAtOnce', 'pi.spark=4', 'all')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const editor = await openEditor(page, '[data-cell="p:vm-str:gtm|task"]')
      const cap = editor.locator('[data-chain="p:vm-str:gtm|task.1"] [data-cap]')
      await cap.waitFor()
      // the entry that binds is pi's provider-level one, so the words say who holds it
      expect(await cap.textContent()).toBe('2 · pi · spark')
      expect(await cap.getAttribute('title')).toContain('Held by pi · spark=2, set gtm.')
      expect(await cap.getAttribute('title')).toContain('pi · spark=4 at Everywhere also applies.')
      // the editor opens at the space's own entry; changing it writes gtm's entry and leaves Everywhere alone
      await cap.click()
      const pop = editor.getByRole('group', { name: /^Most pi\.spark/ })
      await pop
        .first()
        .waitFor({ timeout: 3000 })
        .catch(() => {})
      // this radio's label holds a select of the spaces beside its words, so the match is on what it starts with
      expect(await pop.getByRole('radio', { name: 'This space' }).isChecked()).toBe(true)
      const tb = pop.getByRole('textbox', { name: /^Limit, from 1 to/ })
      await tb.fill('1')
      await pop.getByRole('button', { name: 'Save', exact: true }).click()
      // what a save leaves behind is the row's own words, not the editor being gone: the matrix reads again after one
      await showsCap(cap, '1 · pi · spark', 60)
      expect(vm().pick('models.maxAtOnce', { space: 'gtm' }).value).toBe('pi.spark=1')
      expect(capsAt('all')).toBe('pi.spark=4')
    } finally {
      await reset()
      await page.close()
    }
  })

  test('desktop: a space row whose machine total binds below its own opens the editor at the machine, not at the space', async () => {
    await reset()
    // Everywhere holds pi's spark at 2; gtm's own backup would hold it at 5. The lower one binds — the machine's — so
    // the editor must open there too: opened at the space, a save would write a sub-limit under the very cap shown
    vm().set('task.fallback', 'pi', { space: 'gtm' })
    vm().set('backup.model', 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold', { space: 'gtm' })
    vm().set('models.maxAtOnce', 'pi.spark=5', { space: 'gtm' })
    vm().set('models.maxAtOnce', 'pi.spark=2', 'all')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const editor = await openEditor(page, '[data-cell="p:vm-str:gtm|task"]')
      const cap = editor.locator('[data-chain="p:vm-str:gtm|task.1"] [data-cap]')
      await showsCap(cap, '2 · pi · spark', 60)
      expect(await cap.getAttribute('title')).toContain('Held by pi · spark=2, set Everywhere.')
      expect(await cap.getAttribute('title')).toContain('pi · spark=5 at gtm also applies.')
      await cap.click()
      const pop = editor.getByRole('group', { name: /^Most pi\.spark/ })
      await pop.first().waitFor({ timeout: 3000 })
      // the editor starts at the machine, not at the space whose entry sits above it
      expect(await pop.getByRole('radio', { name: 'This machine' }).isChecked()).toBe(true)
      const tb = pop.getByRole('textbox', { name: /^Limit, from 1 to/ })
      await tb.fill('3')
      await pop.getByRole('button', { name: 'Save', exact: true }).click()
      // the save writes at the machine (Everywhere's level while it sets none), and gtm's own entry is left alone
      await showsCap(cap, '3 · pi · spark', 60)
      expect(vm().pick('models.maxAtOnce', { space: 'gtm' }).value).toBe('pi.spark=5')
    } finally {
      await reset()
      await page.close()
    }
  })

  test('the phone shows the value beside the entry and opens the same editor under it', async () => {
    await reset()
    vm().set('task.model', 'claude-opus-5-5', 'machine')
    vm().set('models.maxAtOnce', 'claude/claude-opus-5-5=4', 'machine')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await openModels(page, true)
      // on a phone the editor opens under the cell, not in a dialog
      await page.locator(`[data-cell="${MACHINE}|task"]`).click()
      // the entry's line gains a row of its own, with the value on it
      const cap = page.locator(`[data-chain="${MACHINE}|task.0"] dd [data-cap]`)
      await cap.waitFor()
      expect(await cap.textContent()).toBe('4')
      expect(await cap.getAttribute('aria-label')).toMatch(/Max at once for vm-str · Tasks · Primary: 4$/)
      // a press opens the same editor under the entry; nothing scrolls sideways
      await cap.click()
      const pop = page.getByRole('group', { name: 'Most claude/claude-opus-5-5 at once', exact: true })
      await pop.waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      // a save writes the same setting where it is shown from, and the row shows it through
      const tb = pop.getByRole('textbox', { name: /^Limit, from 1 to/ })
      await tb.fill('6')
      await pop.getByRole('button', { name: 'Save', exact: true }).click()
      expect(capsAt('machine')).toBe('claude/claude-opus-5-5=6')
      await showsCap(cap, '6', 60)
    } finally {
      await reset()
      await page.close()
    }
  })
})
