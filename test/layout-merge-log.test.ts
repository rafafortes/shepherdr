// The merge log in a phone: the task row's line for the run going on links to it (one tap), the sheet opens with the
// tail, older lines load on demand, and a jump goes back to the end. In a real browser (layout.ts).
import { describe, expect, test } from 'bun:test'
import { layout, until } from './layout.ts'

const { browser, server } = await layout()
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

  test('scrolled up, new lines append below what is held', async () => {
    const b = browser
    if (!b) return
    const page = await b.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    await page.goto(at('?place=vm-str/home&tab=tasks'))
    const line = page.getByRole('button', { name: 'Open the merge log for GTM-18' })
    await line.waitFor()
    await line.click()
    const sheet = page.getByRole('dialog', { name: 'Merge log · GTM-18' })
    await sheet.waitFor()
    const log = sheet.getByRole('log', { name: 'Merge log' })
    await log.waitFor()
    // scroll the log box to the top: the tail stops following
    await page.evaluate(() => {
      const el = document.querySelector('[role=log]')?.parentElement as HTMLElement | null
      if (el) el.scrollTop = 0
    })
    await page.waitForTimeout(300)
    const text = () => log.textContent().then((t) => t ?? '')
    const first = await text()
    // the run’s line grows on its own: more lines appear below what is held
    await until(text, (t) => t !== first && t.length > first.length, 10_000)
    await page.close()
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
