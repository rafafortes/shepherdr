// The merge log in a phone: the task row's line for the run going on links to it (one tap), the sheet opens with the
// tail, older lines load on demand, and a jump goes back to the end. In a real browser (layout.ts).
import { describe, expect, test } from 'bun:test'
import { layout, until } from './layout.ts'

const { browser, world, server } = await layout()
const at = (q: string) => `http://127.0.0.1:${server?.port}/${q}`

describe.skipIf(!browser)('the merge log in a phone', () => {
  test('one tap from the row to the live log, older lines on demand, a jump back to the end', async () => {
    const b = browser
    if (!b) return
    const page = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await page.goto(at('?place=vm-str/home&tab=tasks'))
    const row = page.getByRole('button', { name: /GTM-18 Rate/ })
    await row.waitFor()
    // the line for the run going on, a link of its own
    const line = page.getByRole('button', { name: 'Open the merge log for GTM-18' })
    await line.waitFor()
    await line.click()
    // the sheet opens over the chat: the log, live, with its tail
    const sheet = page.getByRole('dialog', { name: 'Merge log · GTM-18' })
    await sheet.waitFor()
    const log = sheet.getByRole('log', { name: 'Merge log' })
    await log.waitFor()
    expect(await sheet.getByText('Live', { exact: true }).isVisible()).toBe(true)
    const text = () => log.textContent().then((t) => t ?? '')
    const first = await text()
    expect(first).toContain('tests 4192')
    expect(first).not.toContain('Running the merge gate') // the tail only, not the head
    expect(first).toMatch(/of 108/)
    // the tail follows: the run’s line grows on its own
    await until(text, (t) => t !== first, 6000)
    // the older lines load on demand
    await sheet.getByRole('button', { name: /Load earlier lines/ }).click()
    await until(text, (t) => t.includes('Running the merge gate'), 10_000)
    // a jump takes you back to the end
    await log.evaluate((el) => ((el.parentElement as HTMLElement).scrollTop = 0))
    const jump = sheet.getByRole('button', { name: 'Jump to the end' })
    await jump.waitFor({ state: 'visible', timeout: 10_000 })
    await jump.click()
    await page.waitForFunction(() => {
      const el = document.querySelector('[role=log]')?.parentElement as HTMLElement | null
      return !!el && el.scrollTop + el.clientHeight >= el.scrollHeight - 4
    })
    await page.close()
  }, 40_000)

  test('a task with no run shows the empty log, never an error', async () => {
    const b = browser
    if (!b) return
    const page = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await page.goto(at('?place=vm-str/home&task=GTM-14'))
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: /Merge log/ }).click()
    const sheet = page.getByRole('dialog', { name: /Merge log · GTM-14/ })
    await sheet.waitFor()
    await sheet.getByText('There is no log of this merge.').waitFor()
    await page.close()
  }, 30_000)

  test('scrolled up, a growing small log keeps growing below what is held', async () => {
    const b = browser
    if (!b || !world) return
    // a log that overflows the box but is smaller than the window: scrolled up, the held lines stay and the fresh
    // lines are appended below them. The stub holds its growth until the tail has stopped following (the jump button
    // shows), so the fold appends every run instead of replacing the window with a fresh tail whenever a poll lands first
    const original = world.gateLog.bind(world)
    let total = 51
    let growing = false
    world.gateLog = async () => {
      if (growing) total++
      // once it grows, the tail starts at line 6: a fold that replaced the held window would lose lines 1 to 5
      const from = growing ? 5 : 0
      return { log: 'gtm.GTM-18-1733000000000-a1b2c3d4.log', live: false, total, from, lines: Array.from({ length: total - from }, (_, i) => `line ${from + i + 1} ${'x'.repeat(60)}`) }
    }
    const page = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(at('?place=vm-str/home&tab=tasks'))
      const line = page.getByRole('button', { name: 'Open the merge log for GTM-18' })
      await line.waitFor()
      await line.click()
      const sheet = page.getByRole('dialog', { name: 'Merge log · GTM-18' })
      await sheet.waitFor()
      const log = sheet.getByRole('log', { name: 'Merge log' })
      await log.waitFor()
      // the tail first follows to the end: a scroll-up before its first scroll to the end is no scroll at all (the box
      // is still at the top), and that queued scroll would then carry the box down again
      await page.waitForFunction(() => {
        const el = document.querySelector('[role=log]')?.parentElement as HTMLElement | null
        return !!el && el.scrollTop + el.clientHeight >= el.scrollHeight - 4
      })
      // scroll the log box to the top: the tail stops following, and the jump button shows
      await page.evaluate(() => {
        const el = document.querySelector('[role=log]')?.parentElement as HTMLElement | null
        if (el) el.scrollTop = 0
      })
      const jump = sheet.getByRole('button', { name: 'Jump to the end' })
      await jump.waitFor({ state: 'visible', timeout: 10_000 })
      // two frames on, the box is still where it was left: a scroll to the end that was already queued has run
      await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
      expect(await jump.isVisible()).toBe(true)
      // the run grows: the fresh lines appear below the held ones, and the held ones stay
      growing = true
      await until(
        () => log.textContent().then((t) => t ?? ''),
        (t) => t.includes('line 53 '),
        15_000,
      )
      expect(await log.textContent()).toContain('line 1 ')
    } finally {
      world.gateLog = original
      await page.close()
    }
  }, 40_000)

  test('a failed read shows the error, and Retry reads it again', async () => {
    const b = browser
    if (!b) return
    let fails = true
    const page = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await page.route('**/api/merge-log*', (route) => (fails ? route.abort() : route.continue()))
    await page.goto(at('?place=vm-str/home&tab=tasks'))
    const line = page.getByRole('button', { name: 'Open the merge log for GTM-18' })
    await line.waitFor()
    await line.click()
    const sheet = page.getByRole('dialog', { name: 'Merge log · GTM-18' })
    await sheet.waitFor()
    await page.getByRole('alert').waitFor()
    // Retry goes through: the alert clears and the tail shows
    fails = false
    await page.getByRole('button', { name: /Retry/ }).click()
    const log = sheet.getByRole('log', { name: 'Merge log' })
    await until(
      () => log.textContent().then((t) => t ?? ''),
      (t) => t.includes('tests 4192'),
      10_000,
    )
    await page.close()
  }, 40_000)

  test('a failed earlier-lines load shows the error, and the tail keeps what is held', async () => {
    const b = browser
    if (!b) return
    let failMore = false
    const page = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await page.route('**/api/merge-log*', (route) => {
      const url = new URL(route.request().url())
      return failMore && url.searchParams.get('from') !== null ? route.abort() : route.continue()
    })
    await page.goto(at('?place=vm-str/home&tab=tasks'))
    const line = page.getByRole('button', { name: 'Open the merge log for GTM-18' })
    await line.waitFor()
    await line.click()
    const sheet = page.getByRole('dialog', { name: 'Merge log · GTM-18' })
    await sheet.waitFor()
    const log = sheet.getByRole('log', { name: 'Merge log' })
    await log.waitFor()
    failMore = true
    await sheet.getByRole('button', { name: /Load earlier lines/ }).click()
    await page.getByRole('alert').waitFor()
    // the tail is still on screen, the error is not fatal
    const text = await log.textContent().then((t) => t ?? '')
    expect(text).toContain('tests 4192')
    // the tail polls on (two reads without from answer) and the error stays: a tail read that works does not clear it
    const tailRead = () => page.waitForResponse((r) => /\/api\/merge-log/.test(r.url()) && !new URL(r.url()).searchParams.has('from'))
    await tailRead()
    await tailRead()
    expect(await page.getByRole('alert').isVisible()).toBe(true)
    expect(await log.textContent()).toContain('tests 4192')
    // a load that works clears the error and shows the earlier lines
    failMore = false
    await sheet.getByRole('button', { name: /Load earlier lines/ }).click()
    await until(
      () => log.textContent().then((t) => t ?? ''),
      (t) => t.includes('Running the merge gate'),
      10_000,
    )
    expect(await page.getByRole('alert').count()).toBe(0)
    await page.close()
  }, 40_000)

  test('a merged task shows the finished log, not a live one', async () => {
    const b = browser
    if (!b) return
    const page = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await page.goto(at('?place=vm-str/home&task=GTM-12'))
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: /Merge log/ }).click()
    const sheet = page.getByRole('dialog', { name: /Merge log · GTM-12/ })
    await sheet.waitFor()
    const log = sheet.getByRole('log', { name: 'Merge log' })
    await log.waitFor()
    expect(await sheet.getByText('Live', { exact: true }).count()).toBe(0)
    const text = await log.textContent().then((t) => t ?? '')
    expect(text).toContain('merge gate passed')
    await page.close()
  }, 30_000)
})
