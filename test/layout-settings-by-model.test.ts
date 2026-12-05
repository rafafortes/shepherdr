// Settings → Agents: "Instruction files by model" and "Host rules file by model" as lists (not free text). A model is
// picked from dropdowns (CLI → provider → model / whole), added at once, changed in place, and removed; the saved text
// is what the server parser reads. Both settings, desktop and phone (layout.ts, demo world).
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import * as D from '../server/demo/data.ts'
import type { Action } from '../shared/types.ts'
import { layout, settled, until } from './layout.ts'

const { browser, world, url } = await layout()
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}

let refuse: ((a: Action) => { ok: false; error: string } | undefined) | undefined
// a save that fails where the world itself cannot answer (the demo never does this, the real one can)
let broken = false
const saves: { key: string; value: string | null }[] = []
const real = world.act.bind(world)
const pi = ['pi.radeon', 'pi.radeon/qwen4-35b-a3b-ud-iq2-xxs'] as const
world.act = async (a: Action) => {
  if (a.type === 'setting') {
    saves.push({ key: a.key, value: (a as { value: string | null }).value })
    if (broken) throw new Error('The connection dropped.')
    const r = refuse?.(a)
    if (r) return r
  }
  const r = await real(a)
  // the demo's matrix has no multi-provider CLI in it: add a pi provider (and one of its models) so the provider menus are
  // exercised, as test/layout-priority-kept.test.ts does for its own picker
  if (a.type === 'models-matrix' && (a as { priority?: boolean }).priority && r && typeof r === 'object') {
    const m = r as { keepable?: { pattern: string; words: string }[] }
    if (m.keepable && !m.keepable.some((k) => k.pattern.startsWith('pi.')))
      m.keepable = [...m.keepable, { pattern: pi[0], words: 'pi · Radeon (local)' }, { pattern: pi[1], words: 'pi · Radeon (local) · qwen4-35b-a3b-ud-iq2-xxs' }]
  }
  return r
}

/** the settings.json the human edited by hand, as the server reads it at start: written where this page's row is set (the home
 *  space of the demo's place), then the sections are rebuilt and a snapshot sent, as a change of a setting does */
const HOME = '~'
const spaces = () => (world.stores[D.DEMO_HOST] as unknown as { d: { spaces: Record<string, Record<string, string> | undefined> } }).d.spaces
const stored = (key: string, value: string) => {
  const space = spaces()[HOME] ?? {}
  spaces()[HOME] = space
  space[key] = value
  world.sections = D.settings(world.stores)
  world.emit('snapshot')
}
const unstored = (key: string) => {
  const space = spaces()[HOME]
  if (space) delete space[key]
  world.sections = D.settings(world.stores)
  world.emit('snapshot')
}

async function openAgents(page: Page, phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Agents', exact: true }).click()
  await settled(page)
  return settings
}

const block = (page: Page, key: string) => page.locator(`[data-by-model="${key}"]`)
const entries = (page: Page, key: string) => block(page, key).locator('[data-by-model-entry]')

const pick = async (page: Page, key: string, name: string, value: string) => {
  const sel = block(page, key).getByRole('combobox', { name })
  await sel.locator(`option[value="${value}"]`).waitFor({ state: 'attached', timeout: 15000 })
  await sel.selectOption(value)
  await settled(page)
}

describe.skipIf(!browser)('Settings → Agents: instruction files / host rules by model', () => {
  test('desktop: add two models, change a level, remove one, and the saved text; host rules path', { timeout: 30000 }, async () => {
    saves.length = 0
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await real({ type: 'setting', key: 'tasks.contextFilesByModel', value: 'off', place: 'p:vm-str:~' } as Action)
      await real({ type: 'setting', key: 'tasks.hostRulesByModel', value: 'off', place: 'p:vm-str:~' } as Action)
      await openAgents(page)
      const key = 'tasks.contextFilesByModel'
      const b = block(page, key)
      await b.waitFor()
      expect(await b.getByRole('textbox', { name: 'Instruction files by model value' }).count()).toBe(0)
      expect(await b.textContent()).toContain('No model-specific instruction level')

      await pick(page, key, 'Instruction files by model CLI', 'claude')
      await pick(page, key, 'Instruction files by model model', 'claude/claude-haiku-5-5')
      await until(
        () => entries(page, key).count(),
        (n) => n === 1,
      )

      await pick(page, key, 'Instruction files by model CLI', 'claude')
      await pick(page, key, 'Instruction files by model model', 'claude/claude-sonnet-5-5')
      await until(
        () => entries(page, key).count(),
        (n) => n === 2,
      )

      await pick(page, key, 'Level for Claude Code · Haiku 5.5', 'worktree')
      await until(
        async () => saves.filter((s) => s.key === key).at(-1)?.value,
        (v) => v === 'claude/claude-haiku-5-5=worktree, claude/claude-sonnet-5-5=project',
      )

      await entries(page, key).nth(1).getByRole('button', { name: 'Remove Claude Code · Sonnet 5.5' }).click()
      await until(
        () => entries(page, key).count(),
        (n) => n === 1,
      )
      expect(saves.filter((s) => s.key === key).at(-1)?.value).toBe('claude/claude-haiku-5-5=worktree')

      const hk = 'tasks.hostRulesByModel'
      const hb = block(page, hk)
      await hb.waitFor()
      await pick(page, hk, 'Host rules file by model CLI', 'claude')
      await pick(page, hk, 'Host rules file by model model', 'claude/claude-haiku-5-5')
      // draft only: not saved until a path or "No file" is chosen
      await until(
        () => entries(page, hk).count(),
        (n) => n === 1,
      )
      expect(saves.filter((s) => s.key === hk).length).toBe(0)
      expect(await hb.textContent()).toContain('pick a path or No file')

      const path = hb.getByRole('textbox', { name: 'Host rules file for Claude Code · Haiku 5.5' })
      // an empty draft path is no choice yet
      await path.click()
      await path.blur()
      expect(saves.filter((s) => s.key === hk).length).toBe(0)
      await path.fill('/home/you/rules.md')
      await path.press('Enter')
      await until(
        async () => saves.filter((s) => s.key === hk).at(-1)?.value,
        (v) => v === 'claude/claude-haiku-5-5=/home/you/rules.md',
      )
      // a blur that changes nothing writes nothing
      await path.click()
      await path.blur()
      await settled(page)
      expect(saves.filter((s) => s.key === hk).length).toBe(1)
      await hb.getByRole('button', { name: 'No file' }).click()
      await until(
        async () => saves.filter((s) => s.key === hk).at(-1)?.value,
        (v) => v === 'claude/claude-haiku-5-5=none',
      )
      // an empty field on a saved entry is no change either
      await path.click()
      await path.blur()
      await settled(page)
      expect(saves.filter((s) => s.key === hk).at(-1)?.value).toBe('claude/claude-haiku-5-5=none')
      await entries(page, hk).nth(0).getByRole('button', { name: 'Remove Claude Code · Haiku 5.5' }).click()
      await until(
        () => entries(page, hk).count(),
        (n) => n === 0,
      )

      await page.close()
    } catch (e) {
      await page.close().catch(() => {})
      throw e
    }
  })

  test('a saved value the parser cannot read is shown with its reason and can be fixed or cleared', { timeout: 30000 }, async () => {
    saves.length = 0
    const key = 'tasks.contextFilesByModel'
    stored(key, 'pi.spark/inkling-2-mini-tf-v3=bogus')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openAgents(page)
      const b = block(page, key)
      const area = b.getByRole('textbox', { name: 'Instruction files by model value' })
      await area.waitFor()
      expect(await area.inputValue()).toBe('pi.spark/inkling-2-mini-tf-v3=bogus')
      expect(await b.getByRole('status').first().textContent()).toContain('needs all, worktree, project, not "bogus"')
      expect(await b.textContent()).toContain('The value saved here could not be read')

      // a fix the parser still cannot read says why and writes nothing
      await area.fill('nonsense')
      await b.getByRole('button', { name: 'Save', exact: true }).click()
      await until(
        () => b.getByRole('status').count(),
        (n) => n > 1,
      )
      expect(await b.getByRole('status').last().textContent()).toContain('is not pattern=value')
      expect(saves.length).toBe(0)

      // a readable fix is saved as the parser writes it
      await area.fill('pi.spark/inkling-2-mini-tf-v3=worktree')
      await b.getByRole('button', { name: 'Save', exact: true }).click()
      await until(
        async () => saves.at(-1)?.value,
        (v) => v === 'pi.spark/inkling-2-mini-tf-v3=worktree',
      )
      await area.waitFor({ state: 'detached' })
      expect(await entries(page, key).count()).toBe(1)
      expect(await entries(page, key).locator('select').inputValue()).toBe('worktree')

      // and an unreadable value can be cleared to inherit instead
      stored(key, 'nonsense')
      await b.getByRole('textbox', { name: 'Instruction files by model value' }).waitFor()
      saves.length = 0
      await b.getByRole('button', { name: 'Clear', exact: true }).click()
      await until(
        async () => saves.at(-1)?.value,
        (v) => v === null,
      )
      await block(page, key).getByRole('textbox', { name: 'Instruction files by model value' }).waitFor({ state: 'detached' })
      expect(await b.textContent()).toContain('No model-specific instruction level')
    } finally {
      unstored(key)
      await page.close()
    }
  })

  test('a refused or failed save says so and the list stays what the server has', { timeout: 30000 }, async () => {
    saves.length = 0
    const key = 'tasks.contextFilesByModel'
    await real({ type: 'setting', key, value: 'off', place: 'p:vm-str:~' } as Action)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openAgents(page)
      const b = block(page, key)
      await b.waitFor()
      // the answer never comes
      broken = true
      await pick(page, key, 'Instruction files by model CLI', 'claude')
      await pick(page, key, 'Instruction files by model model', 'claude/claude-haiku-5-5')
      await until(
        () => b.getByRole('status').count(),
        (n) => n > 0,
      )
      expect(await b.getByRole('status').first().textContent()).toContain('The connection dropped.')
      expect(await entries(page, key).count()).toBe(0)
      broken = false
      // the world refuses it
      refuse = (a) => (a.type === 'setting' ? { ok: false, error: 'The settings file is read-only.' } : undefined)
      await pick(page, key, 'Instruction files by model model', 'claude/claude-haiku-5-5')
      await until(
        () => b.getByRole('status').count(),
        (n) => n > 0,
      )
      expect(await b.getByRole('status').first().textContent()).toContain('That change did not go through.')
      expect(await entries(page, key).count()).toBe(0)
      // the next try starts from the list the server still has and lands
      refuse = undefined
      await pick(page, key, 'Instruction files by model model', 'claude/claude-haiku-5-5')
      await until(
        () => entries(page, key).count(),
        (n) => n === 1,
      )
      expect(saves.at(-1)?.value).toBe('claude/claude-haiku-5-5=project')
    } finally {
      refuse = undefined
      broken = false
      await page.close()
    }
  })

  test('two quick picks both land: the saves queue behind one another instead of overwriting', { timeout: 30000 }, async () => {
    saves.length = 0
    const key = 'tasks.contextFilesByModel'
    await real({ type: 'setting', key, value: 'off', place: 'p:vm-str:~' } as Action)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openAgents(page)
      const b = block(page, key)
      await b.waitFor()
      // both picked before the first answer comes back
      await pick(page, key, 'Instruction files by model CLI', 'claude')
      await pick(page, key, 'Instruction files by model model', 'claude/claude-haiku-5-5')
      await pick(page, key, 'Instruction files by model model', 'claude/claude-sonnet-5-5')
      await until(
        () => entries(page, key).count(),
        (n) => n === 2,
      )
      expect(saves.filter((s) => s.key === key).at(-1)?.value).toBe('claude/claude-haiku-5-5=project, claude/claude-sonnet-5-5=project')
    } finally {
      await page.close()
    }
  })

  test('a provider is picked from its own menu, whole or by one of its models, and a draft can be removed', { timeout: 30000 }, async () => {
    saves.length = 0
    const key = 'tasks.contextFilesByModel'
    const hk = 'tasks.hostRulesByModel'
    const provider = 'pi.radeon'
    const model = 'pi.radeon/qwen4-35b-a3b-ud-iq2-xxs'
    await real({ type: 'setting', key, value: 'off', place: 'p:vm-str:~' } as Action)
    await real({ type: 'setting', key: hk, value: 'off', place: 'p:vm-str:~' } as Action)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openAgents(page)
      const b = block(page, key)
      await b.waitFor()
      // a CLI with providers offers the provider menu first
      await pick(page, key, 'Instruction files by model CLI', 'pi')
      await pick(page, key, 'Instruction files by model provider', provider)
      await pick(page, key, 'Instruction files by model model', provider)
      await until(
        async () => saves.filter((s) => s.key === key).at(-1)?.value,
        (v) => v === `${provider}=project`,
      )
      // and one of that provider's models, now that the provider is listed
      await pick(page, key, 'Instruction files by model provider', provider)
      await pick(page, key, 'Instruction files by model model', model)
      await until(
        () => entries(page, key).count(),
        (n) => n === 2,
      )
      expect(saves.filter((s) => s.key === key).at(-1)?.value).toBe(`${provider}=project, ${model}=project`)
      // a listed pattern leaves the menus, so it can be neither picked again nor listed twice
      await pick(page, key, 'Instruction files by model provider', provider)
      expect(await block(page, key).getByRole('combobox', { name: 'Instruction files by model model' }).locator(`option[value="${model}"]`).count()).toBe(0)

      // a host-rules entry still waiting for its path is removed without a write
      const hb = block(page, hk)
      await hb.waitFor()
      await pick(page, hk, 'Host rules file by model CLI', 'claude')
      await pick(page, hk, 'Host rules file by model model', 'claude/claude-sonnet-5-5')
      await until(
        () => entries(page, hk).count(),
        (n) => n === 1,
      )
      await entries(page, hk).nth(0).getByRole('button', { name: 'Remove', exact: true }).click()
      await until(
        () => entries(page, hk).count(),
        (n) => n === 0,
      )
      expect(saves.filter((s) => s.key === hk).length).toBe(0)
    } finally {
      await page.close()
    }
  })

  test('phone: the pickers stack and the setting renders', { timeout: 30000 }, async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 } })
    try {
      await real({ type: 'setting', key: 'tasks.contextFilesByModel', value: 'claude/claude-haiku-5-5=project', place: 'p:vm-str:~' } as Action)
      await openAgents(page, true)
      const key = 'tasks.contextFilesByModel'
      const b = block(page, key)
      await b.waitFor()
      const box = await b
        .locator('div')
        .filter({ has: page.getByRole('combobox', { name: 'Instruction files by model CLI' }) })
        .first()
        .boundingBox()
      const first = await b.getByRole('combobox', { name: 'Instruction files by model CLI' }).boundingBox()
      expect(box && first ? first.width > box.width - 40 : false).toBe(true)
      expect(await entries(page, key).count()).toBe(1)
      await page.close()
    } catch (e) {
      await page.close().catch(() => {})
      throw e
    }
  })
})
