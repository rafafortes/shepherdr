// Settings → Models → Priority, the section Models kept for a priority (src/KeptModels.tsx): it lists what is kept at the row
// chosen (Everywhere, this machine or a space), adds a model picked from the CLIs this machine offers (no free text) at a level,
// changes a level, removes one, and never offers a model that is already kept. On a desktop and on a phone, in a real browser
// (layout.ts) on the demo world.
import { describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import type { Action } from '../shared/types.ts'
import { layout, settled, until } from './layout.ts'

const { browser, world, url } = await layout()
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
// the demo's own answers, in place of a refusal the demo never gives
let refuse: ((a: Action) => unknown) | undefined
const act = world.act.bind(world)
world.act = async (a: Action) => {
  const r = await (refuse?.(a) ?? act(a))
  // the demo world in tests has no pi/opencode in keepable: add a synthetic pi provider so the provider-pick UI is exercised
  if (a.type === 'models-matrix' && (a as { priority?: boolean }).priority && r && typeof r === 'object') {
    const m = r as { keepable?: { pattern: string; words: string }[] }
    if (m.keepable && !m.keepable.some((k) => k.pattern.startsWith('pi.'))) {
      m.keepable = [
        ...m.keepable,
        { pattern: 'pi.anthropic', words: 'pi · Anthropic API' },
        { pattern: 'pi.anthropic/claude-haiku-5-5', words: 'pi · Anthropic API · Haiku 5.5' },
        { pattern: 'pi.anthropic/claude-opus-5-5', words: 'pi · Anthropic API · Opus 5.5' },
        { pattern: 'pi.anthropic/claude-sonnet-5-5', words: 'pi · Anthropic API · Sonnet 5.5' },
      ]
    }
  }
  return r
}

/** Settings → Models → Priority, as the priority-page tests open it */
async function openPage(page: Page, phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: 'Priority', exact: true }).click()
  await page.locator('[data-priority-page]').waitFor()
  await settled(page)
  return settings
}

const section = (page: Page) => page.getByRole('region', { name: 'Models kept for a priority' })
const kept = (page: Page) => section(page).getByRole('list', { name: 'Kept models' })
/** the option values of a native select */
const values = (page: Page, name: string) =>
  section(page)
    .getByRole('combobox', { name })
    .locator('option')
    .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
/** pick a native select value and let the save settle */
const pick = async (page: Page, name: string, value: string) => {
  const sel = section(page).getByRole('combobox', { name })
  await sel.locator(`option[value="${value}"]`).waitFor({ state: 'attached' })
  await sel.selectOption(value)
  await settled(page)
}

describe.skipIf(!browser)('Settings → Models → Priority: models kept for a priority', () => {
  test('desktop: pick a CLI and a model and it is kept at once (no button), then change its level and remove it', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openPage(page)
      expect(await section(page).getByRole('heading', { name: 'Kept for a priority' }).count()).toBe(1)
      // nothing is kept at Everywhere in the demo: the section says so, and the row to write at is Everywhere
      expect(await section(page).getByRole('combobox', { name: 'Set for' }).inputValue()).toBeTruthy()
      expect(await kept(page).count()).toBe(0)
      expect(await section(page).textContent()).toContain('Nothing is kept')
      // no free-text box, no separate "Keep for this level" button: the picks are selects
      expect(await section(page).getByRole('textbox', { name: 'Model or provider to keep' }).count()).toBe(0)
      expect(await section(page).getByRole('button', { name: 'Keep for this level' }).count()).toBe(0)
      // a model, picked from the CLI's list: it is added to the list and saved at once (default High and above)
      await pick(page, 'CLI to keep', 'claude')
      expect((await values(page, 'Model to keep')).includes('claude/claude-haiku-5-5')).toBe(true)
      await pick(page, 'Model to keep', 'claude/claude-haiku-5-5')
      await until(
        () => kept(page).getByRole('listitem').count(),
        (n) => n === 1,
      )
      const item = kept(page).getByRole('listitem')
      expect(await item.count()).toBe(1)
      expect(await item.getAttribute('data-kept')).toBe('claude/claude-haiku-5-5')
      expect(await item.getByRole('button', { name: 'high', exact: true }).getAttribute('aria-pressed')).toBe('true')
      // the model is no longer offered (already kept)
      await pick(page, 'CLI to keep', 'claude')
      expect((await values(page, 'Model to keep')).includes('claude/claude-haiku-5-5')).toBe(false)
      // its level moves to Critical, and back out of the list when removed
      await kept(page).getByRole('listitem').getByRole('button', { name: 'critical', exact: true }).click()
      await settled(page)
      // the save is a write, then a read that redraws the list; settled waits for neither, so poll the level
      expect(
        await until(
          () => kept(page).getByRole('listitem').getByRole('button', { name: 'critical', exact: true }).getAttribute('aria-pressed'),
          (v) => v === 'true',
        ),
      ).toBe('true')
      await kept(page)
        .getByRole('listitem')
        .getByRole('button', { name: /^Remove / })
        .click()
      await until(
        () => kept(page).count(),
        (n) => n === 0,
      )
    } finally {
      await page.close()
    }
  })

  test('a multi-provider CLI picks provider then model, and a whole provider can be kept', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openPage(page)
      // pi is a multi-provider CLI: pick its provider, then a model of it — added at once
      await pick(page, 'CLI to keep', 'pi')
      expect((await values(page, 'Provider to keep')).includes('pi.anthropic')).toBe(true)
      await pick(page, 'Provider to keep', 'pi.anthropic')
      await pick(page, 'Model to keep', 'pi.anthropic/claude-haiku-5-5')
      await until(
        () => kept(page).locator('[data-kept="pi.anthropic/claude-haiku-5-5"]').count(),
        (n) => n === 1,
      )
      expect(await kept(page).locator('[data-kept="pi.anthropic/claude-haiku-5-5"]').getAttribute('data-kept')).toBe('pi.anthropic/claude-haiku-5-5')
      // the model is no longer offered (cli/provider stay picked after the save)
      expect((await values(page, 'Model to keep')).includes('pi.anthropic/claude-haiku-5-5')).toBe(false)
      // keep the whole provider too
      await pick(page, 'Model to keep', 'pi.anthropic')
      await until(
        () => kept(page).locator('[data-kept="pi.anthropic"]').count(),
        (n) => n === 1,
      )
      // clean up
      for (const p of ['pi.anthropic/claude-haiku-5-5', 'pi.anthropic']) {
        await kept(page)
          .locator(`[data-kept="${p}"]`)
          .getByRole('button', { name: /^Remove / })
          .click()
        await until(
          () => kept(page).locator(`[data-kept="${p}"]`).count(),
          (n) => n === 0,
        )
      }
    } finally {
      await page.close()
    }
  })

  test('a kept model sitting in Normal’s chain is named in the section, with its chain and slot', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openPage(page)
      // Codex is Normal's backup in the demo: kept for High, the section names the chain and the slot, and the Summary carries it
      await pick(page, 'CLI to keep', 'codex')
      await pick(page, 'Model to keep', 'codex')
      await until(
        () => kept(page).locator('[data-kept="codex"]').count(),
        (n) => n === 1,
      )
      expect(await section(page).getByRole('status').first().textContent()).toContain('is kept for high priority and above, but it is')
      expect(await section(page).getByRole('status').first().textContent()).toContain('in the Normal chain')
      await kept(page)
        .locator('[data-kept="codex"]')
        .getByRole('button', { name: /^Remove / })
        .click()
      await until(
        () => kept(page).count(),
        (n) => n === 0,
      )
    } finally {
      await page.close()
    }
  })

  test('a failed save shows the error and resets the model pick so it can be tried again', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await openPage(page)
      refuse = (a) => (a.type === 'setting' ? { ok: false, error: 'nope' } : undefined)
      await pick(page, 'CLI to keep', 'claude')
      await pick(page, 'Model to keep', 'claude/claude-haiku-5-5')
      await until(
        async () => (await section(page).getByRole('status').count()) > 0,
        (n) => n,
      )
      expect(await section(page).getByRole('status').first().textContent()).toContain('nope')
      expect(await section(page).getByRole('combobox', { name: 'Model to keep' }).inputValue()).toBe('')
      expect(await kept(page).count()).toBe(0)
    } finally {
      refuse = undefined
      await page.close()
    }
  })

  test('a phone gets the section in one column, with its picks inside the page', async () => {
    const ctx = await chrome().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    try {
      await openPage(page, true)
      const box = await section(page).boundingBox()
      expect(box).not.toBeNull()
      expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390)
      await pick(page, 'CLI to keep', 'claude')
      await pick(page, 'Model to keep', 'claude/claude-haiku-5-5')
      await until(
        () => kept(page).getByRole('listitem').count(),
        (n) => n === 1,
      )
      expect(await kept(page).getByRole('listitem').count()).toBe(1)
      // the picks stay inside the page
      for (const name of ['Set for', 'Keep for level', 'CLI to keep']) {
        const b = await section(page).getByRole('combobox', { name }).boundingBox()
        if (b) expect(b.x + b.width).toBeLessThanOrEqual(390)
      }
      // clean up the shared demo world
      await kept(page)
        .locator('[data-kept="claude/claude-haiku-5-5"]')
        .getByRole('button', { name: /^Remove / })
        .click()
      await until(
        () => kept(page).count(),
        (n) => n === 0,
      )
    } finally {
      await ctx.close()
    }
  })
})
