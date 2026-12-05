// Settings → Models → Ranking on a phone, and a finished task's rating in its panel: the same numbers as cards, nothing wider
// than the screen, a card that expands, and Good or Bad with the tags a vote carries (layout.ts).
import { describe, expect, test } from 'bun:test'
import type { Browser, Locator, Page } from 'playwright-core'
import { layout, settled, until } from './layout.ts'

const { browser, world, server, url } = await layout()
/** the file's browser, and a page of it: every test here is skipped where none could start */
const b = browser as Browser
const newPage = (o: Parameters<Browser['newPage']>[0]) => b.newPage(o)

describe.skipIf(!browser)('Settings → Models → Ranking on a phone', () => {
  test('the same numbers as cards, nothing wider than the screen, and a card that expands', async () => {
    const page = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).tap()
      // the seven tabs scroll inside their row on a phone: Ranking, the last, is brought into view by the tap that shows it
      await page.getByRole('tab', { name: 'Ranking', exact: true }).tap()
      // the tab draws nothing of its own until its rows are read: its landmark first, then what it holds is counted
      const s = page.locator('[data-ranking]')
      await s.waitFor()
      await settled(page)
      // cards, not a table
      expect(await s.getByRole('table').count()).toBe(0)
      const cards = s.locator('ul > li')
      expect(await cards.count()).toBe(5)
      const text = (await s.textContent()) ?? ''
      for (const name of ['Opus 5.5', 'GPT-6-Sol', 'qwen3.8-flash-next', 'Stability', 'Usage', 'Details']) expect(text).toContain(name)
      expect(text).toContain('Low sample')
      // nothing slides off the side of the phone
      const over = await s.evaluate((el) => el.scrollWidth - el.clientWidth)
      expect(over).toBeLessThanOrEqual(0)
      // a card opens its details: the parts, the rounds, and the way to Routing
      await s.getByRole('button', { name: 'Details for Opus 5.5', exact: true }).tap()
      await s.getByRole('button', { name: 'Edit in Routing', exact: true }).waitFor()
      expect(await s.getByLabel('Sub-scores').count()).toBe(1)
      expect(await s.getByRole('button', { name: 'Details for Opus 5.5', exact: true }).getAttribute('aria-expanded')).toBe('true')
      // and closes it again
      await s.getByRole('button', { name: 'Details for Opus 5.5', exact: true }).tap()
      expect(
        await until(
          () => s.getByLabel('Sub-scores').count(),
          (n) => n === 0,
        ),
      ).toBe(0)
      // and the filters work here too: a week leaves every model too small a sample
      expect(await s.getByText('Low sample', { exact: true }).count()).toBe(3)
      await s.getByRole('button', { name: '7d', exact: true }).tap()
      expect(
        await until(
          () => s.getByText('Low sample', { exact: true }).count(),
          (n) => n === 5,
        ),
      ).toBe(5)
      expect(await s.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
      // a tap on a fact's name opens what its column says in the card, and sorts nothing
      await s.getByRole('button', { name: 'About Score', exact: true }).first().tap()
      const note = s.getByRole('note', { name: 'Score column' })
      await note.waitFor()
      expect(await note.textContent()).toContain('Weighted mean')
      await s.getByRole('button', { name: 'About Score', exact: true }).first().tap()
      expect(
        await until(
          () => s.getByRole('note').count(),
          (n) => n === 0,
        ),
      ).toBe(0)
      // the place, the model's name and the signal have their own (i) too
      for (const [about, title] of [
        ['#', '# column'],
        ['Model', 'Model column'],
        ['Signal', 'Signal column'],
      ] as const) {
        await s
          .getByRole('button', { name: `About ${about}`, exact: true })
          .first()
          .tap()
        await s.getByRole('note', { name: title }).waitFor()
        await s
          .getByRole('button', { name: `About ${about}`, exact: true })
          .first()
          .tap()
        expect(
          await until(
            () => s.getByRole('note').count(),
            (n) => n === 0,
          ),
        ).toBe(0)
      }
      // Active only and the 1d period are here too
      await s.getByRole('button', { name: '1d', exact: true }).tap()
      expect(await s.getByRole('button', { name: '1d', exact: true }).getAttribute('aria-pressed')).toBe('true')
      await s.getByRole('button', { name: 'Active only', exact: true }).tap()
      expect(await s.getByRole('button', { name: 'Active only', exact: true }).getAttribute('aria-pressed')).toBe('true')
      expect(await s.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)("a finished task's rating", () => {
  /** a done task of the demo, its panel open, and the rating bar in it */
  const open = async (page: Page) => {
    await page.goto(`http://127.0.0.1:${server.port}/?place=vm-str/gtm&task=GTM-12`)
    const bar = page.getByRole('group', { name: 'Rate this task' })
    // the panel is open already after a reload of the screen, and closed on the first visit
    const show = page.getByRole('button', { name: 'Show task panel', exact: true })
    await show.or(bar).first().waitFor()
    if (await show.count()) await show.click()
    await bar.waitFor()
    return bar
  }
  const vote = (bar: Locator, name: string) => bar.getByRole('button', { name, exact: true })

  test('Good and Bad, the tags of a vote, and a click on the vote it has clearing it', async () => {
    const page = await newPage({ viewport: { width: 1600, height: 900 } })
    try {
      const bar = await open(page)
      expect(await bar.locator('[title]').count()).toBe(0)
      const good = vote(bar, 'Good')
      const bad = vote(bar, 'Bad')
      // the demo's own rating of its task: up, and the tags of a vote beside it
      expect(await good.getAttribute('aria-pressed')).toBe('true')
      expect(await bad.getAttribute('aria-pressed')).toBe('false')
      // a click on the vote it has clears it, and its tags go with it
      await good.click()
      expect(
        await until(
          () => good.getAttribute('aria-pressed'),
          (v) => v === 'false',
        ),
      ).toBe('false')
      expect(
        await until(
          () => bar.getByRole('button', { name: 'Clean code', exact: true }).count(),
          (n) => n === 0,
        ),
      ).toBe(0)
      await good.click()
      expect(
        await until(
          () => good.getAttribute('aria-pressed'),
          (v) => v === 'true',
        ),
      ).toBe('true')
      // a tag toggles on the vote, and off again
      const tag = bar.getByRole('button', { name: 'Clean code', exact: true })
      await tag.click()
      expect(
        await until(
          () => tag.getAttribute('aria-pressed'),
          (v) => v === 'true',
        ),
      ).toBe('true')
      // what the server keeps survives a reload of the screen
      await page.reload()
      const again = await open(page)
      expect(
        await until(
          () => again.getByRole('button', { name: 'Clean code', exact: true }).getAttribute('aria-pressed'),
          (v) => v === 'true',
        ),
      ).toBe('true')
      await again.getByRole('button', { name: 'Clean code', exact: true }).click()
      expect(
        await until(
          () => again.getByRole('button', { name: 'Clean code', exact: true }).getAttribute('aria-pressed'),
          (v) => v === 'false',
        ),
      ).toBe('false')
      // the other vote takes over, with its tags, and clears it again
      await vote(again, 'Bad').click()
      expect(
        await until(
          () => vote(again, 'Bad').getAttribute('aria-pressed'),
          (v) => v === 'true',
        ),
      ).toBe('true')
      expect(await vote(again, 'Good').getAttribute('aria-pressed')).toBe('false')
      await vote(again, 'Bad').click()
      expect(
        await until(
          () => vote(again, 'Bad').getAttribute('aria-pressed'),
          (v) => v === 'false',
        ),
      ).toBe('false')
      expect(
        await until(
          () => again.getByRole('button', { name: 'Clean code', exact: true }).count(),
          (n) => n === 0,
        ),
      ).toBe(0)
      // nothing is left on the task
      expect(
        await until(
          () => Promise.resolve(world.snapshot().tasks.find((t) => t.id === 'GTM-12')?.rating),
          (r) => r === undefined,
        ),
      ).toBeUndefined()
    } finally {
      await page.close()
    }
  })
})
