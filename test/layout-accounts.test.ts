// Playwright browser tests for configured Claude Code accounts (claude-work) across:
// - Settings -> Agents (Tasks, Coordinators, Reviewer, Advisor, Backups)
// - Settings -> Models -> Limits & usage (Quotas section with its own switch, the providers' table: single-account row right
//   after Claude Code) and Summary (the same row)
// - Restart agent... and Start with... controls
import { afterAll, describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import { setAccountsForTest } from '../server/live/cli-accounts.ts'
import { at, layout, openQuotaSettings, rowLabels, settled } from './layout.ts'

setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: '/tmp/layout-claude-work' }])

const { browser, world, url } = await layout({ everything: true })

afterAll(() => {
  setAccountsForTest(undefined)
})

async function openSettingsPage(page: Page, name: string, tab?: string) {
  await page.goto(url())
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: name, exact: true }).click()
  if (tab) await page.getByRole('tab', { name: new RegExp(`^${tab}`) }).click()
  await settled(page)
  return settings
}

describe.skipIf(!browser)('configured Claude account in the UI', () => {
  test('appears in Settings -> Agents right after Claude Code', async () => {
    const page = await browser?.newPage({ viewport: { width: 1440, height: 900 } })
    if (!page) return
    try {
      const settings = await openSettingsPage(page, 'Agents')
      // Open Tasks -> Agent picker and verify Claude Code (work) sits immediately after Claude Code
      await settings
        .getByRole('button', { name: /^Agent: / })
        .first()
        .click()
      const menuItems = await page.getByRole('menuitemradio').allTextContents()
      const claudeIdx = menuItems.indexOf('Claude Code')
      const workIdx = menuItems.indexOf('Claude Code (work)')
      expect(claudeIdx).toBeGreaterThanOrEqual(0)
      expect(workIdx).toBe(claudeIdx + 1)
      await page.keyboard.press('Escape')

      // Open Coordinators -> Agent picker and verify Claude Code (work) is selectable
      const coordAgent = settings.getByRole('button', { name: /^Agent: / }).nth(1)
      await coordAgent.click()
      await page.getByRole('menuitemradio', { name: 'Claude Code (work)', exact: true }).waitFor()
      await page.keyboard.press('Escape')
    } finally {
      await page.close()
    }
  })

  test('appears in Settings -> Models (Quotas, Limits & usage and Summary) as its own single-account row right after Claude Code', async () => {
    const page = await browser?.newPage({ viewport: { width: 1440, height: 900 } })
    if (!page) return
    try {
      await world.act({ type: 'setting', key: 'models.maxAtOnce', value: 'claude-work=2', place: 'm:vm-str' } as never)

      // 1. Settings -> Models -> Limits & usage -> Quotas
      await openSettingsPage(page, 'Models', 'Limits & usage')
      await openQuotaSettings(page)
      const quotas = page.locator('section[aria-label="Quotas"]')
      await quotas.scrollIntoViewIfNeeded()
      const dtLabels = await quotas.locator('dt').allTextContents()
      expect(dtLabels.some((t) => t.includes('Claude Code (work)'))).toBe(true)
      const qClaudeIdx = dtLabels.findIndex((t) => t.includes('Claude Code') && !t.includes('work'))
      const qWorkIdx = dtLabels.findIndex((t) => t.includes('Claude Code (work)'))
      expect(qWorkIdx).toBe(qClaudeIdx + 1)

      const workSwitch = quotas.getByRole('switch', { name: 'Claude Code (work)' })
      expect(await workSwitch.getAttribute('aria-checked')).toBe('true')
      await workSwitch.click()
      await page.waitForFunction(() => document.querySelector('section[aria-label="Quotas"] [role="switch"][aria-label="Claude Code (work)"]')?.getAttribute('aria-checked') === 'false')
      await workSwitch.click()

      // 2. Settings -> Models -> Summary: own single-account row (no [Claude Code (work)] group header)
      await page.getByRole('tab', { name: /^Summary/ }).click()
      const summary = page.locator('section[aria-label="Summary"]')
      await summary.scrollIntoViewIfNeeded()
      const summaryTable = summary.getByRole('table', { name: 'Providers and models' })
      const summaryLabels = await rowLabels(summaryTable)
      expect(summaryLabels).toContain('Claude Code (work)')
      expect(summaryLabels).not.toContain('[Claude Code (work)]')
      expect(at(summaryLabels, 'Claude Code (work)')).toBeGreaterThan(at(summaryLabels, 'Claude Code'))
      expect(at(summaryLabels, 'Claude Code (work)')).toBeLessThan(at(summaryLabels, 'Codex'))

      // 3. Settings -> Models -> Limits & usage: own single-account row right after Claude Code
      await openSettingsPage(page, 'Models', 'Limits & usage')
      const limitsTable = page.getByRole('table', { name: 'Providers and models' })
      await limitsTable.scrollIntoViewIfNeeded()
      await limitsTable.waitFor()
      const limitLabels = await rowLabels(limitsTable)
      expect(limitLabels).toContain('Claude Code (work)')
      expect(limitLabels).not.toContain('[Claude Code (work)]')
      expect(at(limitLabels, 'Claude Code (work)')).toBeGreaterThan(at(limitLabels, 'Claude Code'))
      expect(at(limitLabels, 'Claude Code (work)')).toBeLessThan(at(limitLabels, 'Codex'))
    } finally {
      await world.act({ type: 'setting', key: 'models.maxAtOnce', value: null, place: 'm:vm-str' } as never)
      await page.close()
    }
  })

  test('appears in Restart agent... and Start with... controls right after Claude Code', async () => {
    const page = await browser?.newPage({ viewport: { width: 1440, height: 900 } })
    if (!page) return
    try {
      // Restart agent... on GTM-17
      await page.goto(`http://127.0.0.1:${url().split('/')[2].split(':')[1]}/?place=${encodeURIComponent('p:vm-str:gtm')}`)
      const runningRow = page.locator('section[aria-label="Tasks"] li', { hasText: 'GTM-17' })
      await runningRow.hover()
      await runningRow.getByRole('button', { name: 'More for this task' }).click()
      await page.getByRole('menuitem', { name: 'Restart agent…' }).click()
      const restartSheet = page.getByRole('alertdialog', { name: 'Restart GTM-17 agent?' })
      await restartSheet.locator('[data-restart]').waitFor()
      await restartSheet.getByRole('button', { name: /^Agent: / }).click()
      const restartItems = await page.getByRole('menuitemradio').allTextContents()
      expect(restartItems.indexOf('Claude Code (work)')).toBe(restartItems.indexOf('Claude Code') + 1)
      await page.getByRole('menuitemradio', { name: 'Claude Code (work)', exact: true }).click()
      await restartSheet.getByRole('button', { name: 'Cancel', exact: true }).click()
      await restartSheet.waitFor({ state: 'detached' })

      // Start with... on waiting task HP-203
      await page.goto(`http://127.0.0.1:${url().split('/')[2].split(':')[1]}/?place=${encodeURIComponent('p:vm-str:herdr-projects')}`)
      const waitingRow = page.locator('section[aria-label="Tasks"] li', { hasText: 'HP-203' })
      await waitingRow.hover()
      await waitingRow.getByRole('button', { name: 'More for this task' }).click()
      await page.getByRole('menuitem', { name: 'Start with…' }).click()
      const startSheet = page.getByRole('alertdialog', { name: 'Start HP-203 with?' })
      await startSheet.locator('[data-restart]').waitFor()
      await startSheet.getByRole('button', { name: /^Agent: / }).click()
      const startItems = await page.getByRole('menuitemradio').allTextContents()
      expect(startItems.indexOf('Claude Code (work)')).toBe(startItems.indexOf('Claude Code') + 1)
      await page.getByRole('menuitemradio', { name: 'Claude Code (work)', exact: true }).click()
      await startSheet.getByRole('button', { name: 'Save', exact: true }).click()
      await startSheet.waitFor({ state: 'detached' })
      expect(world.workers.get('HP-203')).toMatchObject({ kind: 'claude-work' })
    } finally {
      world.workers.delete('HP-203')
      await page.close()
    }
  })
})
