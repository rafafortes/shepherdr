// "Unblock" where a model shows as blocked (models.maxAtOnce = 0): a chain step says what blocks it and at which level and
// lifts it there, with the cap editors' own write, keeping every other entry; and Available models does the same for a model
// its list offers. A block from a broader entry (a CLI or a provider at 0) says so and gives the model its own entry at that
// level, which the engine then reads over the broader 0.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { rolePairs } from '../server/live/settings.ts'
import { layout, settled } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const MACHINE = 'm:vm-str'
const vm = () => world.stores['vm-str']
const ROLES = ['task', 'coordinator', 'reviewer', 'advisor'] as const
const CHAIN_KEYS = ROLES.flatMap((role) => rolePairs(role).flatMap((p) => [p.cli, p.model, p.effort]))
const LEVEL_KEYS = (['task.high', 'task.critical', 'reviewer.high', 'reviewer.critical'] as const).flatMap((role) => rolePairs(role).flatMap((p) => [p.cli, p.model, p.effort]))

/** the demo's Settings back as these tests found them */
async function reset() {
  const store = vm()
  for (const space of ['gtm', 'herdr-projects']) for (const k of [...CHAIN_KEYS, 'space.maxTasks']) store.set(k, null, { space })
  for (const k of [...CHAIN_KEYS, 'space.maxTasks']) store.set(k, null, 'all')
  for (const k of [...CHAIN_KEYS, ...LEVEL_KEYS]) store.set(k, null, 'machine')
  store.set('task.agent', 'Claude Code', 'machine')
  store.set('models.maxAtOnce', null, 'machine')
  store.set('models.maxAtOnce', null, 'all')
  store.set('claude.models', null, 'machine')
  await emit()
}
async function emit() {
  world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
  world.emit('snapshot')
}
async function openModels(page: Page, tab = /^Routing/) {
  await page.goto(url())
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: tab }).click()
  await settled(page)
  return settings
}
/** the cap at this machine, as the settings have it */
const caps = () => vm().pick('models.maxAtOnce', 'machine').value

describe.skipIf(!browser)('Unblock, on a chain step', () => {
  test('the mark says what blocks it and at which level; Unblock writes a number there and the mark goes, every other entry kept', async () => {
    await reset()
    // this machine: Claude Code's Opus at 0, and a cap on Spark that must stay
    vm().set('task.agent', 'Claude Code', 'machine')
    vm().set('task.model', 'claude-opus-5-5', 'machine')
    vm().set('models.maxAtOnce', 'claude/claude-opus-5-5=0, pi.spark=3', 'machine')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const cell = page.locator('[data-cell="m:vm-str|task"]')
      const mark = cell.locator('[data-step="task.0"] [data-mark="blocked"] [data-unblock]')
      await mark.waitFor()
      await mark.click()
      const pop = page.getByRole('dialog', { name: 'Unblock claude/claude-opus-5-5' })
      // it says which entry blocks it, and the level it is set at
      expect(await pop.locator('[data-blocked-by]').textContent()).toContain('claude/claude-opus-5-5 = 0, set at this machine')
      // the number field starts at 1: Unblock writes it, keeping the other entry
      expect(await pop.getByRole('textbox', { name: /^Limit, from 1 to/ }).inputValue()).toBe('1')
      await pop.getByRole('button', { name: 'Unblock', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      await mark.waitFor({ state: 'detached' })
      expect(caps().split(', ').sort()).toEqual(['claude/claude-opus-5-5=1', 'pi.spark=3'])
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a block from a broader entry: the control says the CLI is at 0, and the model gets its own entry there, which lifts it', async () => {
    await reset()
    // Claude Code blocked whole at this machine, with its plain profile on Haiku: the case of the brief
    vm().set('coordinator.agent', 'Claude Code', 'machine')
    vm().set('coordinator.model', 'claude-haiku-5-5', 'machine')
    vm().set('models.maxAtOnce', 'claude=0, pi.spark=3', 'machine')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const cell = page.locator('[data-cell="m:vm-str|coordinator"]')
      await cell.locator('[data-step="coordinator.0"] [data-mark="blocked"]').waitFor()
      // the entry itself, in the chain's editor: its own line is the control too, and it says what blocks it
      await cell.click()
      const editor = page.getByRole('dialog', { name: 'Edit this chain' })
      const inside = editor.locator(`[data-chain="${MACHINE}|coordinator.0"] [data-unblock]`)
      await inside.waitFor()
      await inside.click()
      // inside the chain's editor the control opens its own line under the entry (a popover would sit under the editor)
      const pop = editor.getByRole('group', { name: 'Unblock claude/claude-haiku-5-5' })
      const said = (await pop.locator('[data-blocked-by]').textContent()) ?? ''
      expect(said).toContain('claude = 0, set at this machine')
      expect(said).toContain('which holds over a broader 0')
      await pop.getByRole('textbox', { name: /^Limit, from 1 to/ }).fill('2')
      await pop.getByRole('button', { name: 'Unblock', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      // the model's own entry, at that level, beside the CLI's 0: the engine reads it over the broader block
      expect(caps()).toBe('claude=0, pi.spark=3, claude/claude-haiku-5-5=2')
      await cell.locator('[data-step="coordinator.0"] [data-mark]').waitFor({ state: 'detached' })
    } finally {
      await reset()
      await page.close()
    }
  })

  test('a block set at Everywhere says Everywhere, and its Unblock writes there, leaving this machine as it was', async () => {
    await reset()
    // Claude Code blocked whole at Everywhere, its plain profile on Haiku (the operator's case), and nothing of this machine's own
    vm().set('coordinator.agent', 'Claude Code', 'all')
    vm().set('coordinator.model', 'claude-haiku-5-5', 'all')
    vm().set('models.maxAtOnce', 'claude=0', 'all')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      // the Everywhere row's own step: its mark names Everywhere, not this machine
      const everywhere = page.locator('[data-cell="all|coordinator"]')
      await everywhere.locator('[data-step="coordinator.0"] [data-mark="blocked"]').waitFor()
      await everywhere.locator('[data-step="coordinator.0"] [data-unblock]').click()
      const pop = page.getByRole('dialog', { name: 'Unblock claude/claude-haiku-5-5' })
      expect(await pop.locator('[data-blocked-by]').textContent()).toContain('claude = 0, set at Everywhere')
      // one level only: the block's own, said in words, with no choice of where (the cap editor's own three choices stay)
      expect(await pop.getByRole('radio', { name: 'Everywhere' }).count()).toBe(0)
      expect(await pop.getByRole('radio', { name: 'This machine' }).count()).toBe(0)
      expect(await pop.getByText('At Everywhere.', { exact: true }).count()).toBe(1)
      await pop.getByRole('button', { name: 'Unblock', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      // the write lands at Everywhere, and this machine is left with none of its own (no copy of Everywhere's entries)
      expect(vm().pick('models.maxAtOnce', 'all').value).toBe('claude=0, claude/claude-haiku-5-5=1')
      expect(vm().pick('models.maxAtOnce', 'machine').from).toBe('all')
    } finally {
      await reset()
      await page.close()
    }
  })

  test("a space's own block is lifted at that space (the only level that does it), keeping the space's other entries", async () => {
    await reset()
    vm().set('task.agent', 'Codex', { space: 'gtm' })
    vm().set('task.model', 'gpt-6-sol', { space: 'gtm' })
    vm().set('models.maxAtOnce', 'codex/gpt-6-sol=0, codex/gpt-6-sentinel=2', { space: 'gtm' })
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openModels(page)
      const cell = page.locator('[data-cell="p:vm-str:gtm|task"]')
      const mark = cell.locator('[data-step="task.0"] [data-mark="blocked"] [data-unblock]')
      await mark.waitFor()
      await mark.click()
      const pop = page.getByRole('dialog', { name: 'Unblock codex/gpt-6-sol' })
      expect(await pop.locator('[data-blocked-by]').textContent()).toContain('codex/gpt-6-sol = 0, set at gtm')
      // the level the block is set at is the only one offered: a machine entry never lifts a space's own 0
      expect(await pop.getByRole('radio', { name: 'This machine' }).count()).toBe(0)
      expect(await pop.getByText('At gtm.', { exact: true }).count()).toBe(1)
      await pop.getByRole('button', { name: 'Unblock', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      expect(vm().pick('models.maxAtOnce', { space: 'gtm' }).value.split(', ').sort()).toEqual(['codex/gpt-6-sentinel=2', 'codex/gpt-6-sol=1'])
      // this machine's caps were not set here (`off` is none), and the space's own entry is what changed
      expect(caps()).toBe('off')
      // and the step's mark goes at once: the block is lifted on the screen too
      await cell.locator('[data-step="task.0"] [data-mark]').waitFor({ state: 'detached' })
    } finally {
      await reset()
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Unblock, in Available models', () => {
  test('a model a 0 blocks says so where its list shows it, and Unblock sets it there', async () => {
    await reset()
    vm().set('models.maxAtOnce', 'claude/claude-haiku-5-5=0', 'machine')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page, /^Available models/)
      const section = settings.locator('section[aria-label="Available models"]')
      await section
        .getByRole('button', { name: /^Claude Code/ })
        .first()
        .click()
      const line = section.locator('[data-blocked-row="claude/claude-haiku-5-5"]')
      await line.waitFor()
      expect(await line.textContent()).toContain('claude/claude-haiku-5-5 = 0, set at this machine')
      await line.locator('[data-unblock]').click()
      const pop = page.getByRole('dialog', { name: 'Unblock claude/claude-haiku-5-5' })
      await pop.getByRole('textbox', { name: /^Limit, from 1 to/ }).fill('1')
      await pop.getByRole('button', { name: 'Unblock', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      await line.waitFor({ state: 'detached' })
      expect(caps()).toBe('claude/claude-haiku-5-5=1')
    } finally {
      await reset()
      await page.close()
    }
  })

  test('on a phone the control opens under the model and the page does not scroll sideways', async () => {
    await reset()
    vm().set('models.maxAtOnce', 'claude/claude-haiku-5-5=0', 'machine')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Models', exact: true }).click()
      await page.getByRole('tab', { name: /^Available models/ }).click()
      await settled(page)
      const section = page.locator('section[aria-label="Available models"]')
      await section
        .getByRole('button', { name: /^Claude Code/ })
        .first()
        .click()
      const line = section.locator('[data-blocked-row="claude/claude-haiku-5-5"]')
      await line.waitFor()
      await line.locator('[data-unblock]').tap()
      const box = page.getByRole('group', { name: 'Unblock claude/claude-haiku-5-5' })
      await box.waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      await box.getByRole('textbox', { name: /^Limit, from 1 to/ }).fill('3')
      await box.getByRole('button', { name: 'Unblock', exact: true }).tap()
      await box.waitFor({ state: 'detached' })
      expect(caps()).toBe('claude/claude-haiku-5-5=3')
    } finally {
      await reset()
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Unblock: the cap editor itself, and what it leaves alone', () => {
  test('it opens the cap editor at the level the block is set at, with 1; Cancel writes nothing', async () => {
    await reset()
    vm().set('models.maxAtOnce', 'claude/claude-haiku-5-5=0', 'machine')
    await emit()
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const settings = await openModels(page, /^Available models/)
      const section = settings.locator('section[aria-label="Available models"]')
      await section
        .getByRole('button', { name: /^Claude Code/ })
        .first()
        .click()
      const line = section.locator('[data-blocked-row="claude/claude-haiku-5-5"]')
      await line.waitFor()
      await line.locator('[data-unblock]').click()
      const pop = page.getByRole('dialog', { name: 'Unblock claude/claude-haiku-5-5' })
      // it is the cap editor itself: the three choices are there (No cap, Blocked · 0 allowed, Limit), the number starts at 1
      expect(await pop.getByRole('radio', { name: 'No cap', exact: true }).count()).toBe(1)
      expect(await pop.getByRole('radio', { name: 'Blocked · 0 allowed', exact: true }).count()).toBe(1)
      expect(await pop.getByRole('radio', { name: 'Limit', exact: true }).isChecked()).toBe(true)
      expect(await pop.getByRole('textbox', { name: /^Limit, from 1 to/ }).inputValue()).toBe('1')
      // Cancel writes nothing: the block stays where it was
      await pop.getByRole('button', { name: 'Cancel', exact: true }).click()
      await pop.waitFor({ state: 'detached' })
      expect(caps()).toBe('claude/claude-haiku-5-5=0')
      await line.waitFor()
      // opened again and saved: the same write the cap editor makes, with its own Save (which reads Unblock here)
      await line.locator('[data-unblock]').click()
      const again = page.getByRole('dialog', { name: 'Unblock claude/claude-haiku-5-5' })
      await again.getByRole('textbox', { name: /^Limit, from 1 to/ }).fill('2')
      await again.getByRole('textbox', { name: /^Limit, from 1 to/ }).press('Enter')
      await again.getByRole('button', { name: 'Unblock', exact: true }).click()
      await again.waitFor({ state: 'detached' })
      expect(caps()).toBe('claude/claude-haiku-5-5=2')
    } finally {
      await reset()
      await page.close()
    }
  })
})
