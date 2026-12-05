// Settings → Agents: "Instruction files by model" and "Host rules file by model" as lists (not free text). A model is
// picked from dropdowns (CLI → provider → model / whole), added at once, changed in place, and removed; the saved text
// is what the server parser reads. Both settings, desktop and phone (layout.ts, demo world).
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import type { Action } from '../shared/types.ts'
import { layout, settled, until } from './layout.ts'

const { browser, world, url } = await layout()
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}

let refuse: ((a: Action) => { ok: false; error: string } | undefined) | undefined
const saves: { key: string; value: string | null }[] = []
const real = world.act.bind(world)
world.act = async (a: Action) => {
  if (a.type === 'setting') {
    saves.push({ key: a.key, value: (a as { value: string | null }).value })
    const r = refuse?.(a)
    if (r) return r
  }
  return real(a)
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
      await real({ type: 'setting', key: 'tasks.contextFilesByModel', value: 'off', place: 'all' } as Action)
      await real({ type: 'setting', key: 'tasks.hostRulesByModel', value: 'off', place: 'all' } as Action)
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
      await path.fill('/home/you/rules.md')
      await path.blur()
      await until(
        async () => saves.filter((s) => s.key === hk).at(-1)?.value,
        (v) => v === 'claude/claude-haiku-5-5=/home/you/rules.md',
      )
      await hb.getByRole('button', { name: 'No file' }).click()
      await until(
        async () => saves.filter((s) => s.key === hk).at(-1)?.value,
        (v) => v === 'claude/claude-haiku-5-5=none',
      )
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

  test('phone: the pickers stack and the setting renders', { timeout: 30000 }, async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 } })
    try {
      await real({ type: 'setting', key: 'tasks.contextFilesByModel', value: 'claude/claude-haiku-5-5=project', place: 'all' } as Action)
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
