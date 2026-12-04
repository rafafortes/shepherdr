// "Priority…" in a task's ⋯ menu (its row's and its chat's): the dialog says the priority the task has, its log, what each of the three
// priorities means and, where a change would move a task that has started onto other models, where, what it waits for and what moving
// it at once costs ("Move it now" is off until it is turned on). The server decides: a move it refuses is said in its own words and
// changes nothing. In a real browser (layout.ts), on the demo world: HP-202 is high with a move waiting, GTM-14 is a normal task.
import { describe, expect, test } from 'bun:test'
import type { Locator, Page } from 'playwright-core'
import type { Action } from '../shared/types.ts'
import { layout } from './layout.ts'

const { browser, world, url } = await layout()
/** the browser, where there is one (the tests below are skipped without it) */
const chrome = () => {
  if (!browser) throw new Error('no browser')
  return browser
}
const sent: Action[] = []
// what a test makes of the server's answers: `refuse` answers an action in its place (nothing reaches the world), `patch` changes a read's answer
let refuse: ((a: Action) => unknown) | undefined
let patch: ((a: Action, r: unknown) => unknown) | undefined
const act = world.act.bind(world)
world.act = async (a: Action) => {
  if (a.type === 'priority-info' || a.type === 'priority-level') sent.push(a)
  const refused = refuse?.(a)
  if (refused) return refused
  const r = await act(a)
  return patch ? patch(a, r) : r
}
/** a task of the demo world */
function taskOf(id: string) {
  const t = world.tasks.find((x) => x.id === id)
  if (!t) throw new Error(`no task ${id}`)
  return t
}
/** where a locator is on the screen: it is there, or the test says so */
async function boxOf(loc: Locator) {
  const b = await loc.boundingBox()
  if (!b) throw new Error('not on the screen')
  return b
}
const GTM = 'p:vm-str:gtm'
const HP = 'p:vm-str:herdr-projects'
const open = (page: Page, place: string, task?: string) => page.goto(`${url().split('?')[0]}?place=${encodeURIComponent(place)}${task ? `&task=${task}` : ''}`)
const dialog = (page: Page, id: string) => page.getByRole('alertdialog', { name: `Priority of ${id}`, exact: true })
/** Priority… from a row's ⋯ */
async function pick(page: Page, id: string) {
  const row = page.locator(`li[data-flip="${id}"]`)
  await row.hover()
  await row.getByRole('button', { name: 'More for this task' }).click()
  await page.getByRole('menuitem', { name: 'Priority…', exact: true }).click()
  return dialog(page, id)
}
/** and the dialog once it has read the task */
async function fromRow(page: Page, id: string) {
  const d = await pick(page, id)
  await d.locator('[data-priority-dialog]').waitFor()
  return d
}
/** a task as the demo made it, and the log it had, to put back after a test changes them */
function keep(id: string) {
  const task = taskOf(id)
  const was = { ...task, agent: task.agent && { ...task.agent } }
  const log = world.priorityLogs[id]
  return () => {
    for (const k of ['priorityLevel', 'priorityMove', 'agent', 'on'] as const) Object.assign(task, { [k]: was[k] })
    world.priorityLogs[id] = log as never
    if (!log) delete world.priorityLogs[id]
    world.emit('snapshot')
  }
}

describe.skipIf(!browser)('Priority… in a task’s ⋯ menu', () => {
  test('the dialog says the level the task has now, the three priorities and what each means, and its log; Cancel changes nothing', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    sent.length = 0
    try {
      await open(page, HP)
      const d = await fromRow(page, 'HP-202')
      expect(await d.getByRole('radio').evaluateAll((els) => els.map((e) => (e as HTMLInputElement).checked))).toEqual([false, true, false])
      expect(await d.getByRole('radio').evaluateAll((els) => els.map((e) => e.closest('label')?.textContent))).toEqual([
        "NormalRuns on Settings' own models, in its place in the line.",
        "HighRuns on the models Settings → Models by priority sets for High; where it sets none, on Normal's.",
        'CriticalThe same for Critical, and first in line as well.',
      ])
      // its level, what a raise left waiting, and its log: when, who, from and to, and why
      const head = await d.locator('[data-priority-dialog] > p').first().textContent()
      expect(head).toContain('It is high now.')
      expect(await d.locator('[data-priority-waiting]').textContent()).toContain("Moves to Claude Code (Opus 5.5, high), its high priority's models")
      expect(await d.getByRole('region', { name: 'Log' }).textContent()).toMatch(/^\d+m ago · the human: Normal → High · The voice call fix gates the release$/)
      await d.getByRole('textbox', { name: 'Reason' }).waitFor()
      // the same level again changes nothing: Set priority is off until the choice differs
      expect(await d.getByRole('button', { name: 'Set priority', exact: true }).isDisabled()).toBe(true)
      await d.getByRole('button', { name: 'Cancel', exact: true }).click()
      await d.waitFor({ state: 'detached' })
      expect(sent.filter((a) => a.type === 'priority-level')).toEqual([])
    } finally {
      await page.close()
    }
  }, 30_000)

  test('a normal task is raised with a reason: the log says the human, the row has its mark and what it will move to, and the dialog shows the command’s words', async () => {
    const restore = keep('GTM-14')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    sent.length = 0
    try {
      await open(page, GTM)
      const d = await fromRow(page, 'GTM-14')
      expect(await d.getByRole('radio', { name: /^Normal/ }).isChecked()).toBe(true)
      expect(await d.getByRole('region', { name: 'Log' }).count()).toBe(0)
      await d.getByRole('radio', { name: /^Critical/ }).check()
      await d.getByRole('textbox', { name: 'Reason' }).fill('  the release waits for it ')
      // a move to the Critical chain is said before it is made, with the cost; nothing is moved until the switch is on (its agent is on
      // Claude Code already, so its session resumes on the new model and effort)
      const move = d.locator('[data-priority-move]')
      await move.waitFor()
      expect(await move.textContent()).toMatch(/^Its agent would move to Claude Code \(Opus 5\.5, xhigh\), critical's models, once you have answered: it asks you something\./)
      expect(await move.textContent()).toContain('its session resumes on the new model and effort')
      expect(await d.getByRole('switch', { name: 'Move it now' }).getAttribute('aria-checked')).toBe('false')
      await d.getByRole('button', { name: 'Set priority', exact: true }).click()
      const said = d.locator('[data-priority-said]')
      await said.waitFor()
      expect(await said.textContent()).toContain("GTM-14's priority is critical now (it was normal).")
      expect(sent.filter((a) => a.type === 'priority-level')).toEqual([{ type: 'priority-level', chat: 'GTM-14/Agent', level: 'critical', why: 'the release waits for it' }])
      expect(world.tasks.find((t) => t.id === 'GTM-14')?.priorityLevel).toBe('critical')
      expect(world.priorityLogs['GTM-14'].at(-1)).toMatchObject({ by: 'the human', from: 'normal', to: 'critical', why: 'the release waits for it' })
      // done: Close, and the row has its mark and the move it waits for
      await d.getByRole('button', { name: 'Close', exact: true }).click()
      await d.waitFor({ state: 'detached' })
      const row = page.locator('li[data-flip="GTM-14"]')
      await row.locator('[data-priority="critical"]').waitFor()
      expect(await row.locator('[data-priority-move]').textContent()).toContain(
        "Moves to Claude Code (Opus 5.5, xhigh), its critical priority's models, once you have answered: it asks you something.",
      )
      // reopened: the level is critical, with its log
      const again = await fromRow(page, 'GTM-14')
      expect(await again.locator('[data-priority-dialog] > p').first().textContent()).toContain('It is critical now.')
      expect(await again.getByRole('region', { name: 'Log' }).textContent()).toContain('the human: Normal → Critical · the release waits for it')
      await again.getByRole('button', { name: 'Cancel', exact: true }).click()
    } finally {
      restore()
      await page.close()
    }
  }, 30_000)

  test('a task that has started: Move it now is off by default and costs are in words; turned on, the agent moves at once and the answer says so', async () => {
    const restore = keep('HP-202')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    sent.length = 0
    try {
      await open(page, HP)
      const d = await fromRow(page, 'HP-202')
      await d.getByRole('radio', { name: /^Critical/ }).check()
      const move = d.locator('[data-priority-move]')
      await move.waitFor()
      expect(await move.locator('p').first().textContent()).toBe("Its agent would start a fresh session on Claude Code (Opus 5.5, xhigh), critical's models, once it is idle: its turn is running.")
      const text = (await move.textContent()) ?? ''
      expect(text).toContain('Move it now. It costs: its working turn is cut short; it starts a fresh session on Claude Code, with the brief, the commits and the recent chat.')
      const now = d.getByRole('switch', { name: 'Move it now' })
      expect(await now.getAttribute('aria-checked')).toBe('false')
      // choosing another priority puts the switch back to off
      await now.click()
      expect(await now.getAttribute('aria-checked')).toBe('true')
      await d.getByRole('radio', { name: /^High/ }).check()
      await d.getByRole('radio', { name: /^Critical/ }).check()
      expect(await d.getByRole('switch', { name: 'Move it now' }).getAttribute('aria-checked')).toBe('false')
      await d.getByRole('switch', { name: 'Move it now' }).click()
      await d.getByRole('button', { name: 'Set priority', exact: true }).click()
      const said = d.locator('[data-priority-said]')
      await said.waitFor()
      expect(await said.textContent()).toContain("HP-202's priority is critical now (it was high). Moved now to Claude Code (Opus 5.5, xhigh), its critical priority's models:")
      expect(sent.filter((a) => a.type === 'priority-level')).toEqual([{ type: 'priority-level', chat: 'HP-202/Agent', level: 'critical', now: true }])
      const task = taskOf('HP-202')
      expect(task.agent?.cli).toBe('Claude Code')
      expect(task.priorityMove).toBeUndefined()
      await d.getByRole('button', { name: 'Close', exact: true }).click()
      const row = page.locator('li[data-flip="HP-202"]')
      await row.locator('[data-priority="critical"]').waitFor()
      expect(await row.locator('[data-priority-move]').count()).toBe(0)
    } finally {
      restore()
      await page.close()
    }
  }, 30_000)

  test('a move the server refuses is said in its own words, offers no switch, and changes nothing; a refusal on the change itself is said and the dialog stays', async () => {
    const restore = keep('HP-202')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    sent.length = 0
    const refusal = 'Not moved: Claude Code is not installed on this machine.'
    // the target is not available: the read says so for Critical, and the change itself is refused when it asks for the move
    patch = (a, r) => {
      if (a.type !== 'priority-info') return r
      const info = r as { moves: Record<string, { refused?: string }> }
      return { ...info, moves: { ...info.moves, critical: { ...info.moves.critical, refused: refusal } } }
    }
    refuse = (a) => (a.type === 'priority-level' && a.now ? { ok: false, error: refusal } : undefined)
    try {
      await open(page, HP)
      const d = await fromRow(page, 'HP-202')
      await d.getByRole('radio', { name: /^Critical/ }).check()
      const refused = d.locator('[data-priority-refused]')
      await refused.waitFor()
      expect(await refused.textContent()).toBe(refusal)
      expect(await d.getByRole('switch', { name: 'Move it now' }).count()).toBe(0)
      // the raise itself is still allowed: it only does not move the agent
      expect(await d.getByRole('button', { name: 'Set priority', exact: true }).isDisabled()).toBe(false)
      // a refusal of the change itself: the dialog says it and stays, nothing changed
      refuse = (a) => (a.type === 'priority-level' ? { ok: false, error: 'This priority is not above the limit.' } : undefined)
      await d.getByRole('button', { name: 'Set priority', exact: true }).click()
      await d.getByRole('alert').filter({ hasText: 'This priority is not above the limit.' }).waitFor()
      expect(world.tasks.find((t) => t.id === 'HP-202')?.priorityLevel).toBe('high')
      expect(await d.getByRole('button', { name: 'Set priority', exact: true }).isDisabled()).toBe(false)
      // choosing again takes the old words away
      await d.getByRole('radio', { name: /^High/ }).check()
      expect(await d.getByRole('alert').count()).toBe(0)
      // a server that does not answer at all is said too, and the dialog stays
      await d.getByRole('radio', { name: /^Critical/ }).check()
      refuse = (a) => {
        if (a.type === 'priority-level') throw new Error('The server did not answer.')
      }
      await d.getByRole('button', { name: 'Set priority', exact: true }).click()
      await d.getByRole('alert').filter({ hasText: 'The server did not answer.' }).waitFor()
      expect(world.tasks.find((t) => t.id === 'HP-202')?.priorityLevel).toBe('high')
    } finally {
      refuse = patch = undefined
      restore()
      await page.close()
    }
  }, 30_000)

  test('the same priority again with a move it left waiting, and Move it now, takes that move; a lowering says what it was', async () => {
    const restore = keep('HP-202')
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    sent.length = 0
    try {
      await open(page, HP)
      const d = await fromRow(page, 'HP-202')
      // high already, its move waiting: the same level is allowed once the move is to be made now
      expect(await d.getByRole('button', { name: 'Set priority', exact: true }).isDisabled()).toBe(true)
      await d.getByRole('switch', { name: 'Move it now' }).click()
      expect(await d.getByRole('button', { name: 'Set priority', exact: true }).isDisabled()).toBe(false)
      await d.getByRole('button', { name: 'Set priority', exact: true }).click()
      await d.locator('[data-priority-said]').waitFor()
      expect(sent.filter((a) => a.type === 'priority-level')).toEqual([{ type: 'priority-level', chat: 'HP-202/Agent', level: 'high', now: true }])
      expect(world.tasks.find((t) => t.id === 'HP-202')?.agent?.cli).toBe('Claude Code')
      await d.getByRole('button', { name: 'Close', exact: true }).click()
      // lowered, with no move to a chain: no switch, and the answer says what it was
      const again = await fromRow(page, 'HP-202')
      await again.getByRole('radio', { name: /^Normal/ }).check()
      expect(await again.locator('[data-priority-move]').count()).toBe(0)
      await again.getByRole('button', { name: 'Set priority', exact: true }).click()
      expect(await again.locator('[data-priority-said]').textContent()).toContain("HP-202's priority is normal now (it was high).")
      await again.getByRole('button', { name: 'Close', exact: true }).click()
      await page.locator('li[data-flip="HP-202"]').locator('[data-priority]').waitFor({ state: 'detached' })
    } finally {
      restore()
      await page.close()
    }
  }, 30_000)

  test('a task the server cannot read says so in place of the choices, and a task that is Done has no Priority… in its menu', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await open(page, GTM)
      const row = page.locator('li[data-flip="GTM-12"]')
      await row.hover()
      await row.getByRole('button', { name: 'More for this task' }).click()
      await page.getByRole('menu').waitFor()
      expect(await page.getByRole('menuitem', { name: 'Priority…', exact: true }).count()).toBe(0)
      await page.keyboard.press('Escape')
      // the server answers with an error: the dialog says it in place of the choices
      refuse = (a) => (a.type === 'priority-info' ? { ok: false, error: 'No such task.' } : undefined)
      const d = await pick(page, 'GTM-14')
      await d.getByText('No such task.').waitFor()
      expect(await d.getByRole('radio').count()).toBe(0)
      await d.getByRole('button', { name: 'Cancel', exact: true }).click()
    } finally {
      refuse = undefined
      await page.close()
    }
  }, 30_000)

  test('a task’s chat has it in its ⋯ too, and on a phone the dialog fits the screen with its buttons in reach', async () => {
    const restore = keep('HP-202')
    const ctx = await chrome().newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const page = await ctx.newPage()
    try {
      await open(page, HP, 'HP-202')
      await page.getByRole('button', { name: 'More', exact: true }).click()
      const menu = page.getByRole('menu', { name: 'More' })
      const items = await menu.getByRole('menuitem').allTextContents()
      expect(items.indexOf('Priority…')).toBe(items.indexOf('Restart agent…') + 1)
      await menu.getByRole('menuitem', { name: 'Priority…', exact: true }).click()
      const d = dialog(page, 'HP-202')
      await d.locator('[data-priority-dialog]').waitFor()
      await d.getByRole('radio', { name: /^Critical/ }).check()
      await d.locator('[data-priority-move]').waitFor()
      const box = await boxOf(d)
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(390)
      expect(box.y + box.height).toBeLessThanOrEqual(844)
      for (const name of ['Set priority', 'Cancel']) {
        const b = await boxOf(d.getByRole('button', { name, exact: true }))
        expect(b.height).toBeGreaterThanOrEqual(44)
        expect(b.y + b.height).toBeLessThanOrEqual(844)
      }
      const sw = await boxOf(d.getByRole('switch', { name: 'Move it now' }))
      expect(sw.x + sw.width).toBeLessThanOrEqual(390)
      await d.getByRole('button', { name: 'Cancel', exact: true }).click()
      await d.waitFor({ state: 'detached' })
    } finally {
      restore()
      await ctx.close()
    }
  }, 30_000)
})
