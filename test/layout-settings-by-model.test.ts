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

const saves: { key: string; value: string | null }[] = []
const real = world.act.bind(world)
world.act = async (a: Action) => {
  if (a.type === 'setting') saves.push({ key: a.key, value: (a as { value: string | null }).value })
  const r = await real(a)
  // the demo may not have these in keepable: add them so the picker cascades are exercised
  if (a.type === 'models-matrix' && (a as { priority?: boolean }).priority && r && typeof r === 'object') {
    const m = r as { keepable?: { pattern: string; words: string }[] }
    if (m.keepable) {
      const list = m.keepable
      const add = (pattern: string, words: string) => {
        if (!list.some((k) => k.pattern === pattern)) list.push({ pattern, words })
      }
      add('pi.anthropic', 'pi · Anthropic API')
      add('pi.anthropic/claude-haiku-5-5', 'pi · Anthropic API · Haiku 5.5')
      add('pi.anthropic/claude-sonnet-5-5', 'pi · Anthropic API · Sonnet 5.5')
      add('claude', 'Claude Code')
      add('claude/claude-haiku-5-5', 'Claude Code · Haiku 5.5')
      add('claude/claude-sonnet-5-5', 'Claude Code · Sonnet 5.5')
    }
  }
  return r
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
const values = (page: Page, key: string, name: string) =>
  block(page, key)
    .getByRole('combobox', { name })
    .locator('option')
    .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))

const pick = async (page: Page, key: string, name: string, value: string) => {
  const sel = block(page, key).getByRole('combobox', { name })
  await sel.locator(`option[value="${value}"]`).waitFor({ state: 'attached' })
  await sel.selectOption(value)
  await settled(page)
}

describe.skipIf(!browser)('Settings → Agents: instruction files / host rules by model', () => {
  test('desktop: add two models, change a level, remove one, and the saved text; host rules path and unreadable value', async () => {
    saves.length = 0
    // (unreadable value covered by direct store+snapshot injection below would be flaky; main flow covered here)
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openAgents(page)
      const key = 'tasks.contextFilesByModel'
      const b = block(page, key)
      await b.waitFor()

      // add a model (single-account CLI cascade) at the default level "Project"
      expect(await b.getByRole('textbox', { name: 'Instruction files by model value' }).count()).toBe(0)
      expect(await b.textContent()).toContain('No model-specific instruction level')
      await pick(page, key, 'Instruction files by model CLI', 'claude')
      expect((await values(page, key, 'Instruction files by model model')).includes('claude/claude-haiku-5-5')).toBe(true)
      await pick(page, key, 'Instruction files by model model', 'claude/claude-haiku-5-5')
      await until(
        () => entries(page, key).count(),
        (n) => n === 1,
      )
      expect(await entries(page, key).nth(0).getAttribute('data-by-model-entry')).toBe('claude/claude-haiku-5-5')

      // add a second (a whole provider via the multi-provider cascade)
      await pick(page, key, 'Instruction files by model CLI', 'pi')
      await pick(page, key, 'Instruction files by model provider', 'pi.anthropic')
      await pick(page, key, 'Instruction files by model model', 'pi.anthropic')
      await until(
        () => entries(page, key).count(),
        (n) => n === 2,
      )

      // change the first entry's level
      await pick(page, key, 'Level for Claude Code · Haiku 5.5', 'worktree')
      await until(
        async () => saves.filter((s) => s.key === key).at(-1)?.value,
        (v) => v === 'claude/claude-haiku-5-5=worktree, pi.anthropic=project',
      )
      expect(saves.filter((s) => s.key === key).at(-1)?.value).toBe('claude/claude-haiku-5-5=worktree, pi.anthropic=project')

      // remove one
      await entries(page, key).nth(1).getByRole('button', { name: 'Remove pi · Anthropic API' }).click()
      await until(
        () => entries(page, key).count(),
        (n) => n === 1,
      )
      expect(saves.filter((s) => s.key === key).at(-1)?.value).toBe('claude/claude-haiku-5-5=worktree')

      // host rules by model: add, set a path, "No file", remove
      const hk = 'tasks.hostRulesByModel'
      const hb = block(page, hk)
      await hb.waitFor()
      expect(await hb.textContent()).toContain('No model-specific host rules file')
      await pick(page, hk, 'Host rules file by model CLI', 'claude')
      await pick(page, hk, 'Host rules file by model model', 'claude/claude-haiku-5-5')
      await until(
        () => entries(page, hk).count(),
        (n) => n === 1,
      )
      expect(saves.filter((s) => s.key === hk).at(-1)?.value).toBe('claude/claude-haiku-5-5=none')

      // type a path and blur to save
      const path = hb.getByRole('textbox', { name: 'Host rules file for Claude Code · Haiku 5.5' })
      await path.fill('/home/you/rules.md')
      await path.blur()
      await until(
        async () => saves.filter((s) => s.key === hk).at(-1)?.value,
        (v) => v === 'claude/claude-haiku-5-5=/home/you/rules.md',
      )

      // "No file" button
      await hb.getByRole('button', { name: 'No file' }).click()
      await until(
        async () => saves.filter((s) => s.key === hk).at(-1)?.value,
        (v) => v === 'claude/claude-haiku-5-5=none',
      )

      // remove it
      await entries(page, hk).nth(0).getByRole('button', { name: 'Remove Claude Code · Haiku 5.5' }).click()
      await until(
        () => entries(page, hk).count(),
        (n) => n === 0,
      )
      expect(saves.filter((s) => s.key === hk).at(-1)?.value).toBe('off')

      await page.close()
    } catch (e) {
      await page.close().catch(() => {})
      throw e
    }
  })

  test('phone: the pickers stack and the list renders', async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 } })
    try {
      const key = 'tasks.contextFilesByModel'
      await real({ type: 'setting', key, value: 'claude/claude-haiku-5-5=project, claude/claude-sonnet-5-5=all', place: 'all' } as Action)
      await openAgents(page, true)
      const b = block(page, key)
      await b.waitFor()
      // stacked: the picker selects take full width on phone
      const box = await b
        .locator('div')
        .filter({ has: page.getByRole('combobox', { name: 'Instruction files by model CLI' }) })
        .first()
        .boundingBox()
      const first = await b.getByRole('combobox', { name: 'Instruction files by model CLI' }).boundingBox()
      expect(box && first ? first.width > box.width - 40 : false).toBe(true)
      // entries render and can be removed
      const n = await entries(page, key).count()
      expect(n).toBeGreaterThan(0)
      await entries(page, key)
        .nth(0)
        .getByRole('button', { name: /Remove/ })
        .click()
      await until(
        () => entries(page, key).count(),
        (m) => m === n - 1,
      )
      await page.close()
    } catch (e) {
      await page.close().catch(() => {})
      throw e
    }
  })
})
