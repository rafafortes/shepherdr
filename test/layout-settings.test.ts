// Notifications and the content's scope picker: UI regression coverage for SHE-263.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { layout, settled } from './layout.ts'
import { until } from './engine-world.ts'
import { CODEX_WORDS, reviewerLineFor } from './reviewer-line.ts'

const { browser, world, url } = await layout()

/** the question about the waiting tasks that a write to the tasks' chain may ask: left for the next start (or Done, where nothing waits) */
async function leaveWaiting(page: Page) {
  const ask = page.getByRole('alertdialog', { name: 'Apply to the tasks already created?' })
  await ask.waitFor({ timeout: 1500 }).catch(() => undefined)
  for (let i = 0; i < 3 && (await ask.count()); i++) {
    const only = ask.getByRole('button', { name: 'Only new tasks', exact: true })
    await ((await only.count()) ? only : ask.getByRole('button', { name: 'Done', exact: true })).click()
    await page.waitForTimeout(200)
  }
}

describe.skipIf(!browser)('notification settings', () => {
  test('a space edit and reset leave the machine, Everywhere and another home unchanged', async () => {
    const page = await browser!.newPage({ viewport: { width: 1280, height: 900 } })
    const before = world.sections
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Notifications', exact: true }).click()
      const rule = settings.getByRole('group', { name: 'Notify', exact: true })
      const value = (level: string) => world.sections.find((s) => s.level === level && s.name === 'Notify')!.rows[0].value
      const others = ['all', 'm:vm-str', 'p:mac:~'].map(value)
      await rule.getByRole('button', { name: 'Off', exact: true }).click()
      await settings.getByRole('button', { name: 'Reset to Needs me', exact: true }).waitFor()
      expect(value('p:vm-str:~')).toBe('Off')
      expect(['all', 'm:vm-str', 'p:mac:~'].map(value)).toEqual(others)
      expect(await settings.textContent()).toContain('Set here')
      expect(await settings.textContent()).toContain('Inherits Needs me · Everywhere')
      await settings.getByRole('button', { name: 'Add this device', exact: true }).waitFor()
      await settings.getByRole('button', { name: 'Reset to Needs me', exact: true }).click()
      await settings.getByRole('button', { name: 'Reset to Needs me', exact: true }).waitFor({ state: 'detached' })
      expect(value('p:vm-str:~')).toBe('Needs me')
      expect(['all', 'm:vm-str', 'p:mac:~'].map(value)).toEqual(others)
      await settings.getByRole('button', { name: 'Plugins', exact: true }).click()
      expect(await settings.getByRole('button', { name: /^Editing:/ }).count()).toBe(0)
      expect(await settings.textContent()).toContain('Editing:Everywhere')
      await settings.getByRole('button', { name: 'Voice', exact: true }).click()
      expect(await settings.getByRole('button', { name: 'Add this device', exact: true }).count()).toBe(0)
      await settings.getByRole('button', { name: 'How tasks work', exact: true }).click()
      const wording = settings.locator('details').first()
      expect(await wording.getAttribute('open')).toBeNull()
      await wording.locator('summary').click()
      expect(await wording.innerText()).toContain('Adds:')
      expect(await settings.textContent()).toContain('Every new brief ends with')
    } finally {
      world.stores['vm-str'].set('notify', null, { space: '~' })
      world.sections = before
      world.emit('snapshot')
      await page.close()
    }
  })

  test('the alert command is on Notifications at any level, written for the machine (or Everywhere), never a page of its own', async () => {
    const page = await browser!.newPage({ viewport: { width: 1280, height: 900 } })
    const store = world.stores['vm-str']
    const writes: Record<string, string | undefined>[] = []
    page.on('request', (r) => {
      if (r.url().endsWith('/api/action') && r.method() === 'POST') writes.push(r.headers())
    })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      expect(await settings.getByRole('button', { name: 'Alert command', exact: true }).count()).toBe(0)
      await settings.getByRole('button', { name: 'Notifications', exact: true }).click()
      // opened from a space: its machine's command, under its own heading
      await settings.getByText('Alert command · its machine', { exact: true }).waitFor()
      const box = settings.getByRole('textbox', { name: 'Alert command' })
      await box.fill('~/.local/bin/notify-operator')
      await box.press('Enter')
      await until(() => store.get('alerts.command') === '~/.local/bin/notify-operator')
      expect(store.get('alerts.command', '~')).toBe('~/.local/bin/notify-operator')
      // the screen sends the proof it got over its socket on the setting write (SEC-04), not in the JSON body
      expect(writes.some((h) => h['x-shepherdr-capability'] === world.writeCapability)).toBe(true)
      expect(await settings.getByRole('button', { name: /^Tell it after: 10 s/ }).count()).toBe(1)
      // at Everywhere it is Everywhere's own
      await settings.getByRole('button', { name: /^Editing:/ }).click()
      await page.getByRole('menuitemradio', { name: 'Everywhere', exact: true }).click()
      await settings.getByText('Alert command · Everywhere', { exact: true }).waitFor()
      expect(await settings.getByRole('button', { name: 'Alert command', exact: true }).count()).toBe(0)
    } finally {
      store.set('alerts.command', null, 'machine')
      world.emit('snapshot')
      await page.close()
    }
  })

  test('twenty machines and duplicate homes can be searched and picked on a phone', async () => {
    const before = { machines: world.machines, places: world.places, sections: world.sections }
    const template = world.places.find((p) => p.id === 'p:vm-str:~')!
    const machines = Array.from({ length: 20 }, (_, i) => `machine-${i + 1}`)
    world.machines = [...world.machines, ...machines.map((m) => ({ ...world.machines[0], id: `m:${m}`, machine: m, name: m }))]
    world.places = [...world.places, ...machines.map((m) => ({ ...template, id: `p:${m}:~`, machine: m, name: 'home' }))]
    world.sections = [
      ...world.sections,
      ...machines.flatMap((m) => before.sections.filter((s) => s.level === 'm:vm-str' || s.level === template.id).map((s) => ({ ...s, machine: m, level: s.level!.replace('vm-str', m) }))),
    ]
    world.emit('snapshot')
    const page = await browser!.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('button', { name: 'Editing: home · vm-str', exact: true }).click()
      await page.getByRole('searchbox', { name: 'Find scope or value' }).fill('home · machine-20')
      const menu = page.getByRole('menu', { name: 'Choices' })
      expect(await menu.getByRole('menuitemradio').count()).toBe(1)
      await menu.getByRole('menuitemradio', { name: 'home · machine-20', exact: true }).click()
      await page.getByRole('button', { name: 'Editing: home · machine-20', exact: true }).waitFor()
      await page.getByRole('button', { name: 'Notifications', exact: true }).click()
      await settled(page)
      const region = page.getByRole('region', { name: 'Notifications', exact: true })
      await region.getByRole('button', { name: 'Editing: home · machine-20', exact: true }).waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    } finally {
      Object.assign(world, before)
      world.emit('snapshot')
      await page.close()
    }
  })
})

describe.skipIf(!browser)('chat agent choices', () => {
  test('Agents explains the chat limit and offers only readable agents', async () => {
    const page = await browser!.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Agents', exact: true }).click()
      await settled(page)
      expect(await settings.textContent()).toContain('other installed CLIs cannot show replies here')
      expect(await settings.textContent()).toContain('Headless review is separate')
      for (const group of ['Tasks', 'Coordinators']) {
        await settings
          .getByRole('heading', { name: group, exact: true })
          .locator('..')
          .getByRole('button', { name: /^Agent:/ })
          .click()
        const choices = await page.getByRole('menuitemradio').allTextContents()
        // the one it is on leads the list
        expect(choices.map((v) => v.trim())).toEqual(['Claude Code', 'Codex', 'Pi', 'OpenCode', 'Antigravity'])
        await page.keyboard.press('Escape')
      }
      // each role's backup CLI, in the chain editor under the role's rows: the tasks' backs up unless set, the coordinators' is off
      const chain = (group: string) => settings.getByRole('heading', { name: group, exact: true }).locator('..').getByRole('group', { name: 'Chain', exact: true })
      await settings.getByRole('button', { name: 'Edit home · Tasks', exact: true }).click()
      await chain('Tasks')
        .getByRole('button', { name: /^Backup 1 agent: / })
        .click()
      // the one it is on leads the list
      expect((await page.getByRole('menuitemradio').allTextContents()).map((v) => v.trim())).toEqual(['Codex', 'Off', 'Claude Code', 'Pi', 'OpenCode', 'Antigravity'])
      await page.keyboard.press('Escape')
      // the coordinators' has none yet (its Backup 1 is off): adding one starts it on the CLI of the entry before it
      await settings.getByRole('button', { name: 'Edit home · Coordinators', exact: true }).click()
      await chain('Coordinators').getByRole('button', { name: 'Add a backup', exact: true }).click()
      await chain('Coordinators')
        .getByRole('button', { name: /^Backup 1 agent: / })
        .click()
      expect((await page.getByRole('menuitemradio').allTextContents()).map((v) => v.trim())).toEqual(['Claude Code', 'Off', 'Codex', 'Pi', 'OpenCode', 'Antigravity'])
      await page.keyboard.press('Escape')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('two backups, each with its own model and effort', () => {
  test("the coordinators' backup reads the tasks' Model and Effort until it is set, and Reset to inherited follows them again", async () => {
    const store = world.stores['vm-str']
    store.set('task.fallback', 'Codex')
    store.set('coordinator.fallback', 'Claude Code')
    store.set('backup.model', 'GPT-6-Sol')
    store.set('backup.effort', 'low')
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
    const page = await browser!.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Agents', exact: true }).click()
      await settled(page)
      const chain = (group: string) => settings.getByRole('heading', { name: group, exact: true }).locator('..').getByRole('group', { name: 'Chain', exact: true })
      // the tasks' backup has its own pair; the coordinators' is at default, so it reads the tasks' pair
      await settings.getByRole('button', { name: 'Edit home · Tasks', exact: true }).click()
      await chain('Tasks').getByRole('button', { name: 'Backup 1 model: GPT-6-Sol', exact: true }).waitFor()
      expect(await chain('Tasks').getByRole('button', { name: 'Backup 1 effort: Low', exact: true }).count()).toBe(1)
      await settings.getByRole('button', { name: 'Edit home · Coordinators', exact: true }).click()
      const coordinators = chain('Coordinators')
      await coordinators.getByRole('button', { name: 'Backup 1 model: GPT-6-Sol', exact: true }).waitFor()
      expect(await coordinators.getByRole('button', { name: 'Backup 1 effort: Low', exact: true }).count()).toBe(1)
      expect(store.pick('coordinator.fallbackModel', { space: '~' }).from).not.toBe('space')
      // its own model, from the models its own CLI has
      await coordinators.getByRole('button', { name: 'Backup 1 model: GPT-6-Sol', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Opus 5.5', exact: true }).click()
      await settled(page)
      expect(store.get('coordinator.fallbackModel', '~')).toBe('Opus 5.5')
      // the tasks' pair is its own still
      expect(store.get('backup.model')).toBe('GPT-6-Sol')
      await coordinators.getByRole('button', { name: 'Backup 1 model: Opus 5.5', exact: true }).waitFor()
      await coordinators.getByRole('button', { name: 'Backup 1 effort: Low', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'High', exact: true }).click()
      await settled(page)
      expect(store.get('coordinator.fallbackEffort', '~')).toBe('high')
      // Reset to inherited: the coordinators' pair follows the tasks' again
      await coordinators.getByRole('button', { name: 'Reset to inherited', exact: true }).click()
      await coordinators.getByRole('button', { name: 'Backup 1 model: GPT-6-Sol', exact: true }).waitFor()
      expect(await coordinators.getByRole('button', { name: 'Backup 1 effort: Low', exact: true }).count()).toBe(1)
      expect(store.pick('coordinator.fallbackModel', { space: '~' }).from).not.toBe('space')
      expect(store.pick('coordinator.fallbackEffort', { space: '~' }).from).not.toBe('space')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    } finally {
      for (const k of ['task.fallback', 'coordinator.fallback', 'backup.model', 'backup.effort', 'coordinator.fallbackModel', 'coordinator.fallbackEffort'])
        for (const l of ['all', { space: '~' }] as const) store.set(k, null, l)
      world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
      world.emit('snapshot')
      await page.close()
    }
  })
})

describe.skipIf(!browser)('a chain of backups', () => {
  test("Add a backup adds the next one on the same CLI, in the tasks' chain; Off takes it out; the coordinators' chain adds its first", async () => {
    const store = world.stores['vm-str']
    store.set('task.fallback', 'Codex')
    store.set('coordinator.fallback', 'off')
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
    const page = await browser!.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Agents', exact: true }).click()
      await settled(page)
      const chain = (group: string) => settings.getByRole('heading', { name: group, exact: true }).locator('..').getByRole('group', { name: 'Chain', exact: true })
      const tasks = chain('Tasks')
      // the chain says its Primary and Backup 1 and nothing of the 2nd to 10th while they are off
      const cell = tasks.getByRole('list', { name: 'home · Tasks', exact: true })
      expect(await cell.getByRole('listitem').count()).toBe(2)
      await settings.getByRole('button', { name: 'Edit home · Tasks', exact: true }).click()
      expect(await tasks.textContent()).not.toContain('Backup 2')
      await tasks.getByRole('button', { name: 'Add a backup', exact: true }).click()
      await leaveWaiting(page)
      expect(store.get('task.fallback2', '~')).toBe('Codex')
      // its three controls, and the chain says three
      await tasks.getByRole('button', { name: 'Backup 2 agent: Codex', exact: true }).waitFor()
      expect(await tasks.getByRole('button', { name: /^Backup \d (agent|model|effort):/ }).count()).toBe(6)
      expect(await cell.getByRole('listitem').count()).toBe(3)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      // Off takes it out again, from its own pick: the chain is two again
      await tasks.getByRole('button', { name: 'Backup 2 agent: Codex', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Off', exact: true }).click()
      await leaveWaiting(page)
      expect(store.get('task.fallback2', '~')).toBe('off')
      await tasks.getByRole('button', { name: /^Backup 2 agent:/ }).waitFor({ state: 'detached' })
      expect(await cell.getByRole('listitem').count()).toBe(2)
      // the coordinators' Backup 1 is off: its chain is the Primary alone, and adding puts the first one on the Primary's CLI
      await settings.getByRole('button', { name: 'Edit home · Coordinators', exact: true }).click()
      expect(await chain('Coordinators').getByRole('list', { name: 'home · Coordinators', exact: true }).getByRole('listitem').count()).toBe(1)
      await chain('Coordinators').getByRole('button', { name: 'Add a backup', exact: true }).click()
      await chain('Coordinators').getByRole('button', { name: 'Backup 1 agent: Claude Code', exact: true }).waitFor()
      expect(store.get('coordinator.fallback', '~')).toBe('Claude Code')
    } finally {
      for (const k of ['task.fallback', 'task.fallback2', 'coordinator.fallback']) for (const l of ['all', { space: '~' }] as const) store.set(k, null, l)
      world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
      world.emit('snapshot')
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Task IDs space settings', () => {
  test('shows only for its space, with two fields and a useful refusal', async () => {
    const { taskIdsSection } = await import('../server/live/task-ids.ts')
    const before = world.sections
    const level = 'p:vm-str:gtm'
    world.sections = [...before, taskIdsSection(level, 'vm-str', 'GAME', 100)]
    world.emit('snapshot')
    const page = await browser!.newPage({ viewport: { width: 1280, height: 900 } })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      expect(await settings.getByRole('button', { name: 'Task IDs', exact: true }).count()).toBe(0)
      await settings.getByRole('button', { name: /^Editing:/ }).click()
      await page.getByRole('menuitemradio', { name: /gtm/ }).click()
      await settings.getByRole('button', { name: 'Task IDs', exact: true }).click()
      expect(await settings.getByRole('textbox').count()).toBe(2)
      expect(await settings.getByRole('textbox', { name: 'Prefix', exact: true }).inputValue()).toBe('GAME')
      expect(await settings.textContent()).toContain('Next task: GAME-100')
      expect(await settings.getByRole('button', { name: /^Reset to/ }).count()).toBe(0)
      expect(await settings.textContent()).not.toContain('The rest follows')
      // Exercise the screen's actual save and refusal handling without teaching the demo world live ID allocation.
      const sent: unknown[] = []
      await page.route('**/api/action', async (route) => {
        const action = route.request().postDataJSON()
        if (action.type !== 'setting' || !action.key.startsWith('taskIds.')) return route.continue()
        sent.push(action)
        await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'Use 100 or higher. Earlier numbers are reserved.' }) })
      })
      await settings.getByRole('textbox', { name: 'Next number' }).fill('7')
      await settings.getByRole('textbox', { name: 'Next number' }).press('Tab')
      await settings.getByRole('status').filter({ hasText: 'Use 100 or higher' }).waitFor()
      expect(sent).toEqual([{ type: 'setting', key: 'taskIds.next', value: '7', place: level }])
    } finally {
      world.sections = before
      world.emit('snapshot')
      await page.close()
    }
  })
})

describe.skipIf(!browser)('private instruction settings', () => {
  test('phone editing saves only its role and scope; undo, blank and reset preserve inheritance', async () => {
    const store = world.stores['vm-str']
    const key = 'task.instructions'
    store.set(key, 'Everywhere task rule.')
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
    const page = await browser!.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('button', { name: 'Private instructions', exact: true }).click()
      const panel = page.getByRole('region', { name: 'Private instructions', exact: true })
      await panel.getByRole('button', { name: 'Editing: home · vm-str', exact: true }).waitFor()
      const task = panel.getByRole('textbox', { name: 'Task agents', exact: true })
      expect(await task.inputValue()).toBe('Everywhere task rule.')
      await task.fill('Unsaved rule.')
      await panel.getByRole('button', { name: 'Undo', exact: true }).click()
      expect(await task.inputValue()).toBe('Everywhere task rule.')
      await task.fill('Task-only home rule.\nSecond line.')
      await panel.getByRole('button', { name: 'Save', exact: true }).click()
      await panel.getByRole('button', { name: 'Reset to private rules', exact: true }).waitFor()
      expect(store.get(key, '~')).toBe('Task-only home rule.\nSecond line.')
      expect(store.get(key)).toBe('Everywhere task rule.')
      expect(store.get('coordinator.instructions', '~')).toBe('')
      expect(store.get('reviewer.instructions', '~')).toBe('')
      await task.fill('')
      await panel.getByRole('button', { name: 'Save', exact: true }).click()
      await panel.getByRole('button', { name: 'Save', exact: true }).waitFor({ state: 'detached' })
      expect(store.get(key, '~')).toBe('')
      await panel.getByRole('button', { name: 'Reset to private rules', exact: true }).click()
      await panel.getByRole('button', { name: 'Reset to private rules', exact: true }).waitFor({ state: 'detached' })
      expect(await task.inputValue()).toBe('Everywhere task rule.')
      expect(await panel.textContent()).toContain('When rules take effect')
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    } finally {
      store.set(key, null, { space: '~' })
      store.set(key, null)
      world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
      world.emit('snapshot')
      await page.close()
    }
  })
})

describe.skipIf(!browser)('repository base', () => {
  test('editing the space default keeps existing task targets', async () => {
    const page = await browser!.newPage({ viewport: { width: 1280, height: 900 } })
    const before = world.bases['p:vm-str:gtm']
    try {
      await page.goto(url().replace('vm-str/home', 'vm-str/gtm'))
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Repository', exact: true }).click()
      const input = settings.getByRole('textbox', { name: 'Base branch', exact: true })
      await input.fill('develop')
      await input.press('Tab')
      await settled(page)
      expect(world.bases['p:vm-str:gtm']).toBe('develop')
      expect(world.tasks.find((t) => t.id === 'GTM-15')!.base).toBe('main')
      await settings.getByRole('button', { name: 'Close', exact: true }).click()
      await page.getByRole('button', { name: /Ready GTM-15 Fix webhook/ }).click()
      await page.getByText('Merges into main', { exact: true }).waitFor()
      await page.setViewportSize({ width: 390, height: 844 })
      // a phone draws the task's page and the list's own: only one of them is on screen
      await page.getByText('Merges into main', { exact: true }).filter({ visible: true }).first().waitFor()
    } finally {
      world.bases['p:vm-str:gtm'] = before
      world.emit('snapshot')
      await page.close()
    }
  })
})

describe.skipIf(!browser)('a task agent saved, and the tasks already waiting', () => {
  /** the demo's tasks back as they were, and its Settings for the spaces this file changes */
  const reset = async () => {
    // Everywhere's agent too (the phone test sets it), on both machines
    for (const store of Object.values(world.stores)) store.set('task.agent', null, 'all')
    for (const space of ['herdr-projects', 'lilla-varlden'] as const) {
      world.stores[space === 'lilla-varlden' ? 'mac' : 'vm-str'].set('task.agent', null, { space })
    }
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
  }
  const cli = (id: string) => world.tasks.find((t) => t.id === id)!.agent?.cli

  test("a space's agent asks how many waiting tasks take it: Apply moves them, Only new tasks leaves them, and a change that moves none asks nothing", async () => {
    const tasks = structuredClone(world.tasks)
    const page = await browser!.newPage({ viewport: { width: 1280, height: 900 } })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Editing: home · vm-str', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'herdr-projects · vm-str', exact: true }).click()
      await settings.getByRole('button', { name: 'Editing: herdr-projects · vm-str', exact: true }).waitFor()
      await settings.getByRole('button', { name: 'Agents', exact: true }).click()
      // the Tasks group's Agent row, whatever it reads now
      const agent = settings
        .getByRole('heading', { name: 'Tasks', exact: true })
        .locator('..')
        .getByRole('button', { name: /^Agent: / })
      // this space's two waiting tasks (HP-203 queued, HP-204 To do) would change; HP-202 is at work and keeps its agent
      await agent.click()
      await page.getByRole('menuitemradio', { name: 'Pi', exact: true }).click()
      const ask = page.getByRole('alertdialog')
      await ask.waitFor()
      expect(await ask.getByRole('heading', { name: 'Apply to the tasks already created?' }).count()).toBe(1)
      const text = (await ask.textContent()) ?? ''
      expect(text).toContain('2 waiting tasks of herdr-projects (queued, To do, scheduled) start on pi (high) when their turn comes.')
      expect(text).toContain('Running tasks keep their agent.')
      expect(cli('HP-203')).toBe('Claude Code')
      await ask.getByRole('button', { name: 'Only new tasks', exact: true }).click()
      await ask.waitFor({ state: 'detached' })
      // Only new tasks: the waiting ones keep what they were started with (HP-204 is OpenCode's demo task)
      expect([cli('HP-203'), cli('HP-204'), cli('HP-202')]).toEqual(['Claude Code', 'OpenCode', 'Codex'])
      expect(world.stores['vm-str'].get('task.agent', 'herdr-projects')).toBe('pi')
      // the next change asks again, and Apply moves both
      await agent.click()
      await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).click()
      await ask.getByRole('button', { name: 'Apply to 2 tasks', exact: true }).waitFor()
      await ask.getByRole('button', { name: 'Apply to 2 tasks', exact: true }).click()
      await ask.getByText('Applied to 2 waiting tasks.', { exact: true }).waitFor()
      expect(await ask.getByRole('button', { name: 'Done', exact: true }).count()).toBe(1)
      expect([cli('HP-203'), cli('HP-204'), cli('HP-202')]).toEqual(['Codex', 'Codex', 'Codex'])
      await ask.getByRole('button', { name: 'Done', exact: true }).click()
      await ask.waitFor({ state: 'detached' })
      // a space with nothing waiting: its change asks nothing
      await settings.getByRole('button', { name: 'Editing: herdr-projects · vm-str', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'lilla-varlden · mac', exact: true }).click()
      await settings.getByRole('button', { name: 'Editing: lilla-varlden · mac', exact: true }).waitFor()
      await settings.getByRole('button', { name: 'Agents', exact: true }).click()
      await settings.getByRole('heading', { name: 'Tasks', exact: true }).locator('..').getByRole('button', { name: 'Agent: Claude Code', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Pi', exact: true }).click()
      await settings.getByRole('heading', { name: 'Tasks', exact: true }).locator('..').getByRole('button', { name: 'Agent: Pi', exact: true }).waitFor()
      await settled(page)
      await Bun.sleep(300)
      expect(await page.getByRole('alertdialog').count()).toBe(0)
    } finally {
      world.tasks = tasks
      await reset()
      await page.close()
    }
  })

  test('on a phone the question fits the screen, and Apply on Everywhere moves the tasks of the spaces that follow it', async () => {
    const tasks = structuredClone(world.tasks)
    const page = await browser!.newPage({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      // Everywhere (the page opens on this machine's home space, which has nothing waiting)
      await settings.getByRole('button', { name: 'Editing: home · vm-str', exact: true }).tap()
      await page.getByRole('menuitemradio', { name: 'Everywhere', exact: true }).tap()
      await settings.getByRole('button', { name: 'Agents', exact: true }).tap()
      await settings.getByRole('heading', { name: 'Tasks', exact: true }).locator('..').getByRole('button', { name: 'Agent: Claude Code', exact: true }).tap()
      await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).tap()
      const ask = page.getByRole('alertdialog')
      await ask.waitFor()
      // Everywhere: gtm keeps its own Codex, herdr-projects' two waiting tasks move
      const text = (await ask.textContent()) ?? ''
      expect(text).toContain('2 waiting tasks of herdr-projects (queued, To do, scheduled) start on Codex (high) when their turn comes.')
      expect(text).toContain('gtm keeps its own setting.')
      const box = (await ask.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(375.5)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      await ask.getByRole('button', { name: 'Apply to 2 tasks', exact: true }).tap()
      await ask.getByText('Applied to 2 waiting tasks.', { exact: true }).waitFor()
      expect([cli('HP-203'), cli('HP-204')]).toEqual(['Codex', 'Codex'])
      // gtm keeps its own agent, so its waiting task stays as it was
      expect(cli('GTM-17')).toBe('Claude Code')
    } finally {
      world.tasks = tasks
      await reset()
      await page.close()
    }
  })

  test('Everywhere reaches the waiting tasks of every space that does not set the agent itself: the question names each, and Apply moves them all', async () => {
    const tasks = structuredClone(world.tasks)
    const store = world.stores['vm-str']
    // gtm gives up its own agent for this test (its Codex is put back after it)
    store.set('task.agent', null, { space: 'gtm' })
    const page = await browser!.newPage({ viewport: { width: 1280, height: 900 } })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Editing: home · vm-str', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'Everywhere', exact: true }).click()
      await settings.getByRole('button', { name: 'Editing: Everywhere', exact: true }).waitFor()
      await settings.getByRole('button', { name: 'Agents', exact: true }).click()
      await settings
        .getByRole('heading', { name: 'Tasks', exact: true })
        .locator('..')
        .getByRole('button', { name: /^Agent: / })
        .click()
      await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).click()
      const ask = page.getByRole('alertdialog')
      await ask.waitFor()
      // gtm's GTM-17 (To do) and herdr-projects' two; the order of the spaces is not the point
      const text = (await ask.textContent()) ?? ''
      expect(text).toContain('3 waiting tasks in 2 spaces (queued, To do, scheduled) start on what Settings name for each one when their turn comes')
      expect(text).toContain('gtm on Codex (high)')
      expect(text).toContain('herdr-projects on Codex (high)')
      await ask.getByRole('button', { name: 'Apply to 3 tasks', exact: true }).click()
      await ask.getByText('Applied to 3 waiting tasks.', { exact: true }).waitFor()
      expect([cli('GTM-17'), cli('HP-203'), cli('HP-204')]).toEqual(['Codex', 'Codex', 'Codex'])
    } finally {
      world.tasks = tasks
      store.set('task.agent', 'Codex', { space: 'gtm' })
      await reset()
      await page.close()
    }
  })
})

describe.skipIf(!browser)('a reviewer saved, and the tasks already waiting', () => {
  /** the demo's tasks back as they were, and its Settings for the spaces this file changes */
  const reset = async () => {
    for (const store of Object.values(world.stores)) {
      store.set('reviewer.agent', null, 'all')
      store.set('reviewer.model', null, 'all')
      store.set('advisor.agent', null, 'all')
    }
    world.stores['vm-str'].set('reviewer.model', null, { space: 'herdr-projects' })
    world.stores['vm-str'].set('reviewer.agent', null, { space: 'herdr-projects' })
    world.stores['vm-str'].set('advisor.agent', null, { space: 'herdr-projects' })
    world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
    world.emit('snapshot')
  }
  const desc = (id: string) => world.tasks.find((t) => t.id === id)!.desc ?? ''
  /** the Reviewer line of a demo task's brief */
  const reviewerLine = (id: string) =>
    desc(id)
      .split('\n')
      .find((l) => l.startsWith('- Reviewer: '))
  // the Reviewer line as the brief has it: its words, then the ask (shepherdr review <id>, then --done) for each id
  const plain = (id: string) => reviewerLineFor(CODEX_WORDS, id)

  test("a space's reviewer model asks how many waiting tasks take it: Apply rewrites their brief, Only new tasks leaves them, and an advisor change asks nothing", async () => {
    const tasks = structuredClone(world.tasks)
    const page = await browser!.newPage({ viewport: { width: 1280, height: 900 } })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      const settings = page.getByRole('region', { name: 'Settings' })
      await settings.getByRole('button', { name: 'Editing: home · vm-str', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'herdr-projects · vm-str', exact: true }).click()
      await settings.getByRole('button', { name: 'Editing: herdr-projects · vm-str', exact: true }).waitFor()
      await settings.getByRole('button', { name: 'How tasks work', exact: true }).click()
      // the Reviewer group's Model: the same picker as the task agent's, here on Codex's models
      const reviewer = settings.getByRole('heading', { name: 'Reviewer', exact: true }).locator('..')
      await reviewer.getByRole('button', { name: /^Model: / }).click()
      await page.getByRole('menuitemradio', { name: 'GPT-6-Sol', exact: true }).click()
      const ask = page.getByRole('alertdialog')
      await ask.waitFor()
      expect(await ask.getByRole('heading', { name: 'Apply to the tasks already created?' }).count()).toBe(1)
      const text = (await ask.textContent()) ?? ''
      // this space's two waiting tasks (HP-203 queued, HP-204 To do) are reviewed by the new one when their turn comes,
      // and its two started ones (HP-202 at work, HP-201 waiting on you) from their next round
      expect(text).toContain('2 waiting tasks of herdr-projects (queued, To do, scheduled) are reviewed by Codex (GPT-6-Sol')
      expect(text).toContain('when their turn comes.')
      expect(text).toContain('2 started tasks of herdr-projects (working, waiting on you, ready) are reviewed by Codex (GPT-6-Sol')
      expect(text).toContain('from their next review round.')
      expect(text).not.toContain('keep their reviewer')
      expect(text).not.toContain('start on')
      expect(reviewerLine('HP-203')).toBe(plain('HP-203'))
      await ask.getByRole('button', { name: 'Only new tasks', exact: true }).click()
      await ask.waitFor({ state: 'detached' })
      expect(reviewerLine('HP-203')).toBe(plain('HP-203'))
      expect(world.stores['vm-str'].get('reviewer.model', 'herdr-projects')).toBe('GPT-6-Sol')
      // the next change asks again, and Apply rewrites both waiting briefs, the words above their blocks unchanged
      await reviewer.getByRole('button', { name: /^Model: / }).click()
      await page.getByRole('menuitemradio', { name: 'GPT-6-Astra', exact: true }).click()
      await ask.getByRole('button', { name: 'Apply to 4 tasks', exact: true }).waitFor()
      await ask.getByRole('button', { name: 'Apply to 4 tasks', exact: true }).click()
      await ask.getByText('Reviewer applied to 2 waiting tasks and 2 started tasks.', { exact: true }).waitFor()
      expect(await ask.getByRole('button', { name: 'Done', exact: true }).count()).toBe(1)
      // the picker writes the model as it lists it or by its id: either names the same model
      expect(reviewerLine('HP-203')).toMatch(
        /model gpt-6-astra, its default effort\)\. Each round.*run `shepherdr review HP-203` first: it counts the round.*\(this space's setting\)$|model GPT-6-Astra, its default effort\)\. Each round.*run `shepherdr review HP-203` first: it counts the round.*\(this space's setting\)$/,
      )
      // the same words for each task, and its own id in the ask
      expect(reviewerLine('HP-204')).toBe(reviewerLine('HP-203')!.replaceAll('HP-203', 'HP-204'))
      // only the Reviewer line of each brief moved
      expect(desc('HP-203')).toBe(tasks.find((t) => t.id === 'HP-203')!.desc!.replace(plain('HP-203'), reviewerLine('HP-203')!))
      // the one at work takes it too
      expect(reviewerLine('HP-202')).toBe(reviewerLine('HP-203')!.replaceAll('HP-203', 'HP-202'))
      await ask.getByRole('button', { name: 'Done', exact: true }).click()
      await ask.waitFor({ state: 'detached' })

      // an advisor's agent asks nothing: it applies at once already
      await settings.getByRole('button', { name: 'Agents', exact: true }).click()
      await settings
        .getByRole('heading', { name: 'Advisor', exact: true })
        .locator('..')
        .getByRole('button', { name: /^Advisor: / })
        .click()
      await page.getByRole('menuitemradio', { name: 'Codex', exact: true }).click()
      await settled(page)
      await Bun.sleep(300)
      expect(await page.getByRole('alertdialog').count()).toBe(0)
      expect(world.stores['vm-str'].get('advisor.agent', 'herdr-projects')).toBe('Codex')

      // a space with nothing waiting: its reviewer change asks nothing either
      await settings.getByRole('button', { name: 'Editing: herdr-projects · vm-str', exact: true }).click()
      await page.getByRole('menuitemradio', { name: 'lilla-varlden · mac', exact: true }).click()
      await settings.getByRole('button', { name: 'Editing: lilla-varlden · mac', exact: true }).waitFor()
      await settings.getByRole('button', { name: 'How tasks work', exact: true }).click()
      const other = settings.getByRole('heading', { name: 'Reviewer', exact: true }).locator('..')
      await other.getByRole('button', { name: /^Model: / }).click()
      await page.getByRole('menuitemradio', { name: 'GPT-6-Luna', exact: true }).click()
      await settled(page)
      await Bun.sleep(300)
      expect(await page.getByRole('alertdialog').count()).toBe(0)
    } finally {
      world.tasks = tasks
      await reset()
      await page.close()
    }
  })
})
