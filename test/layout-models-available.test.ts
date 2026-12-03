// Settings → Models → Available models: one closed line per CLI with its count, a CLI that opens to a search, All and None and
// a checkbox per model (grouped by provider where its ids carry one), a mark on a model still named somewhere, the list written
// through the setting action, and "Move blocked models here" with its preview. At 1440 px and on a phone (390 px), with no
// sideways scroll and touch targets as the rest of Settings.
import { afterAll, describe, expect, test } from 'bun:test'
import type { Page } from 'playwright-core'
import type { ModelsAvailable } from '../shared/types.ts'
import { setAccountsForTest } from '../server/live/cli-accounts.ts'
import { opencodeList, parseAgy, setModels, setScope } from '../server/live/models.ts'
import { layout, settled, until } from './layout.ts'
import { tmp } from './tmp.ts'
// pi's own settings (enabledModels) are read from a folder of this file's own, never the host's
process.env.PI_CODING_AGENT_DIR = tmp('layout-available-pi-home')

const { browser, world, url } = await layout()
/** the browser, in a test that only runs where there is one */
function chrome() {
  if (!browser) throw new Error('no browser')
  return browser
}
/** a value the test needs to be there */
function must<T>(x: T | undefined | null): T {
  if (x === undefined || x === null) throw new Error('expected a value')
  return x
}

const m = (id: string, label = id) => ({ id, label, efforts: [] as string[] })
if (browser) {
  setModels('pi', { models: ['spark/qwen3.8-27b', 'spark/qwen3.8-flash', 'opencode-go/deepseek-v4', 'opencode-go/glm-5'].map((id) => m(id)), efforts: ['off', 'low'] })
  setModels('opencode', opencodeList(['opencode/minimax-m3.1-flash-free', 'opencode/zen-paid', 'opencode-go/longcat-2.5-free', 'nvidia/z-ai/glm-5.3-flash'].map((id) => m(id))))
  setModels(
    'agy',
    parseAgy(['Fetching models...', 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)', 'gemini-3.8-flash-high\tGemini 3.8 Flash (High)', 'claude-opus-5-5-high\tClaude Opus 5.5 (High)'].join('\n')),
  )
}
afterAll(() => {
  for (const kind of ['pi', 'opencode', 'agy']) {
    setModels(kind, undefined)
    setScope(kind, undefined)
  }
})

const MACHINE = 'm:vm-str'
const read = async () => (await world.act({ type: 'models-available' })) as ModelsAvailable
const cli = async (kind: string) => {
  const found = (await read()).clis.find((c) => c.kind === kind)
  if (!found) throw new Error(`no ${kind}`)
  return found
}
const set = (key: string, value: string | null) => world.act({ type: 'setting', key, value, place: MACHINE })

/** Settings → Models, on a desktop or a phone; the Available models section of it */
async function openSection(page: Page, phone = false) {
  await page.goto(url())
  if (phone) await page.getByRole('button', { name: 'Spaces', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: /^Available models/ }).click()
  await settled(page)
  const section = page.locator('section[aria-label="Available models"]')
  await section.waitFor()
  await section.scrollIntoViewIfNeeded()
  return section
}
const line = (section: ReturnType<Page['locator']>, name: string) => section.getByRole('button', { name: new RegExp(`^${name}`) })
/** how far the page and every scroller around the section reaches past its box: none means no sideways scroll */
const sideways = (section: ReturnType<Page['locator']>) =>
  section.evaluate((el) => {
    const out: number[] = [document.documentElement.scrollWidth - document.documentElement.clientWidth]
    for (let n: HTMLElement | null = el.parentElement; n; n = n.parentElement) out.push(n.scrollWidth - n.clientWidth)
    return Math.max(...out)
  })

describe.skipIf(!browser)('Settings → Models → Available models, on a desktop', () => {
  test('it is closed: one line per CLI with how many of its models are available, and the page does not scroll sideways', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const section = await openSection(page)
      await set('claude.models', null)
      for (const name of ['Claude Code', 'Codex', 'pi', 'OpenCode', 'Antigravity']) await line(section, name).waitFor()
      // closed by default: no search box, no checkbox
      expect(await section.getByRole('checkbox').count()).toBe(0)
      expect(await section.getByRole('searchbox').count()).toBe(0)
      expect(await line(section, 'pi').getAttribute('aria-expanded')).toBe('false')
      expect(await line(section, 'pi').textContent()).toMatch(/all 4 available/)
      expect(await line(section, 'Antigravity').textContent()).toMatch(/all 2 available/)
      expect(await sideways(section)).toBeLessThanOrEqual(2)
    } finally {
      await page.close()
    }
  })

  test("unchecking a model writes the CLI's list, the count follows, and checking every one writes all", async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await set('claude.models', null)
      const section = await openSection(page)
      await line(section, 'Claude Code').click()
      expect(await line(section, 'Claude Code').getAttribute('aria-expanded')).toBe('true')
      const boxes = section.getByRole('checkbox')
      expect(await boxes.count()).toBe(4)
      await section.getByRole('checkbox', { name: 'Haiku 5.5' }).uncheck()
      await until(
        async () => (await cli('claude')).text,
        (t) => t === 'claude-fable-5-1, claude-opus-5-5, claude-sonnet-5-5',
      )
      await until(
        async () => (await line(section, 'Claude Code').textContent()) ?? '',
        (t) => /3 of 4 available/.test(t),
      )
      expect((await cli('claude')).models.map((x) => [x.id, x.available])).toEqual([
        ['claude-fable-5-1', true],
        ['claude-opus-5-5', true],
        ['claude-sonnet-5-5', true],
        ['claude-haiku-5-5', false],
      ])
      // every one checked again is `all`, which is what the setting holds by default
      await section.getByRole('checkbox', { name: 'Haiku 5.5' }).check()
      await until(
        async () => (await cli('claude')).text,
        (t) => t === 'all',
      )
      await until(
        async () => (await line(section, 'Claude Code').textContent()) ?? '',
        (t) => /all 4 available/.test(t),
      )
    } finally {
      await set('claude.models', null)
      await page.close()
    }
  })

  test('None saves the word none at once: the CLI offers no model, its line and its panel say so and what still names it, and ticking a model writes that list again', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await set('claude.models', 'claude-opus-*')
      const section = await openSection(page)
      await line(section, 'Claude Code').click()
      await section.getByRole('button', { name: 'None of the Claude Code models', exact: true }).click()
      // saved by itself, no second step; the line counts none, and the old note that asked for one model is gone
      await until(
        async () => (await cli('claude')).text,
        (t) => t === 'none',
      )
      await until(
        async () => (await line(section, 'Claude Code').textContent()) ?? '',
        (t) => /none of 4 available/.test(t),
      )
      expect(await section.getByRole('checkbox', { checked: true }).count()).toBe(0)
      expect(await section.getByText('Nothing is checked').count()).toBe(0)
      // the open CLI says plainly that no new agent starts on it, and what still points at it (the demo's slots on Claude Code)
      const note = section.getByRole('status', { name: 'Claude Code offers no model' })
      await note.waitFor()
      expect(await note.textContent()).toContain('Claude Code offers no model on this machine, its own default included: no new agent starts on it')
      expect(await note.textContent()).toContain('An agent already running on it goes on.')
      const view = await cli('claude')
      expect(view.none).toBe(true)
      expect(view.models.every((x) => !x.available)).toBe(true)
      expect(view.pointing.length).toBeGreaterThan(0)
      expect(await note.textContent()).toContain(`Still named by ${view.pointing.join('; ')}. Those entries are skipped`)
      // the footer says what was written
      await section.getByText(/Written as claude\.models.*: none\./).waitFor()
      // one checked is a list again, and the panel goes
      await section.getByRole('checkbox', { name: 'Sonnet 5.5' }).check()
      await until(
        async () => (await cli('claude')).text,
        (t) => t === 'claude-sonnet-5-5',
      )
      await note.waitFor({ state: 'detached' })
      // unticking the last ticked model is none too
      await section.getByRole('checkbox', { name: 'Sonnet 5.5' }).uncheck()
      await until(
        async () => (await cli('claude')).text,
        (t) => t === 'none',
      )
      await note.waitFor()
      // All takes every model back
      await section.getByRole('button', { name: 'All Claude Code models', exact: true }).click()
      await until(
        async () => (await cli('claude')).text,
        (t) => t === 'all',
      )
      await note.waitFor({ state: 'detached' })
    } finally {
      await set('claude.models', null)
      await page.close()
    }
  })

  test("None shown and a provider's None save none only when they leave nothing checked; a CLI nothing names says so", async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await set('pi.models', null)
      const section = await openSection(page)
      await line(section, 'pi').click()
      const spark = section.getByRole('group', { name: 'pi · spark' })
      const go = section.getByRole('group', { name: 'pi · opencode-go' })
      await spark.getByRole('button', { name: 'None of the spark models', exact: true }).click()
      await until(
        async () => (await cli('pi')).text,
        (t) => t === 'opencode-go/deepseek-v4, opencode-go/glm-5',
      )
      // the last provider's None leaves nothing checked: none
      await go.getByRole('button', { name: 'None of the opencode-go models', exact: true }).click()
      await until(
        async () => (await cli('pi')).text,
        (t) => t === 'none',
      )
      const note = section.getByRole('status', { name: 'pi offers no model' })
      await note.waitFor()
      // nothing in the demo's chains is on pi: it says so
      expect(await note.textContent()).toContain('pi offers no model on this machine')
      expect((await cli('pi')).pointing).toEqual([])
      await note.getByText('Nothing names it now.').waitFor()
      await section.getByRole('checkbox', { name: 'opencode-go/glm-5' }).check()
      await until(
        async () => (await cli('pi')).text,
        (t) => t === 'opencode-go/glm-5',
      )
      await note.waitFor({ state: 'detached' })
      // None shown, with a search, unticks only the models shown: others stay ticked, so it is a list
      await section.getByRole('button', { name: 'All pi models', exact: true }).click()
      await until(
        async () => (await cli('pi')).text,
        (t) => t === 'all',
      )
      await section.getByRole('searchbox', { name: 'Search pi models' }).fill('glm')
      await section.getByRole('button', { name: 'None of the pi models shown', exact: true }).click()
      await until(
        async () => (await cli('pi')).text,
        (t) => t === 'spark/qwen3.8-27b, spark/qwen3.8-flash, opencode-go/deepseek-v4',
      )
      expect(await section.getByRole('status', { name: 'pi offers no model' }).count()).toBe(0)
      // None with no search is the whole CLI
      await section.getByRole('searchbox', { name: 'Search pi models' }).fill('')
      await section.getByRole('button', { name: 'None of the pi models', exact: true }).click()
      await until(
        async () => (await cli('pi')).text,
        (t) => t === 'none',
      )
    } finally {
      await set('pi.models', null)
      await page.close()
    }
  })

  test('pi is grouped by provider: each group has its count, All and None, and a search narrows the models', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await set('pi.models', null)
      const section = await openSection(page)
      await line(section, 'pi').click()
      const spark = section.getByRole('group', { name: 'pi · spark' })
      const go = section.getByRole('group', { name: 'pi · opencode-go' })
      expect(await spark.textContent()).toMatch(/spark\s+2 of 2/)
      expect(await go.textContent()).toMatch(/opencode-go\s+2 of 2/)
      // None on one provider keeps the other's models: the list is the other provider's two
      await go.getByRole('button', { name: 'None of the opencode-go models', exact: true }).click()
      await until(
        async () => (await cli('pi')).text,
        (t) => t === 'spark/qwen3.8-27b, spark/qwen3.8-flash',
      )
      await until(
        async () => (await go.textContent()) ?? '',
        (t) => /opencode-go\s+0 of 2/.test(t),
      )
      await go.getByRole('button', { name: 'All opencode-go models', exact: true }).click()
      await until(
        async () => (await cli('pi')).text,
        (t) => t === 'all',
      )
      // the search matches a model's name or its id; All and None then act on what it shows
      await section.getByRole('searchbox', { name: 'Search pi models' }).fill('glm')
      expect(await section.getByRole('checkbox').count()).toBe(1)
      expect(await spark.count()).toBe(0)
      await section.getByRole('button', { name: 'None of the pi models shown', exact: true }).click()
      await until(
        async () => (await cli('pi')).text,
        (t) => t === 'spark/qwen3.8-27b, spark/qwen3.8-flash, opencode-go/deepseek-v4',
      )
      await section.getByRole('searchbox', { name: 'Search pi models' }).fill('nothing like it')
      await section.getByText('No model matches.').waitFor()
    } finally {
      await set('pi.models', null)
      await page.close()
    }
  })

  test('a model a slot, a cap or a run still names is marked, and can be unchecked all the same', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await set('opencode.models', null)
      await set('models.maxAtOnce', 'opencode.opencode/zen-paid=2')
      const section = await openSection(page)
      await line(section, 'OpenCode').click()
      const zen = section.locator('label', { has: page.getByRole('checkbox', { name: 'opencode/zen-paid' }) })
      await zen.getByText(/In use: .*cap 2 \(this machine\)/).waitFor()
      await zen.getByRole('checkbox').uncheck()
      await zen.getByText(/Still in use, left out: .*cap 2/).waitFor()
      expect((await cli('opencode')).models.find((x) => x.id === 'opencode/zen-paid')?.available).toBe(false)
      // a model nothing names has no mark
      const free = section.locator('label', { has: page.getByRole('checkbox', { name: 'opencode/minimax-m3.1-flash-free' }) })
      expect(await free.textContent()).not.toMatch(/In use/)
    } finally {
      await set('models.maxAtOnce', null)
      await set('opencode.models', null)
      await page.close()
    }
  })

  test('patterns that keep no model say so, with every model offered', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await set('agy.models', 'no-such-*')
      const section = await openSection(page)
      await line(section, 'Antigravity').click()
      await section.getByText(/agy\.models \(no-such-\*\) matches none of these models/).waitFor()
      expect(await section.getByRole('checkbox', { checked: true }).count()).toBe(2)
    } finally {
      await set('agy.models', null)
      await page.close()
    }
  })

  test("a list set Everywhere says so, a write sets this machine's own, and Claude Code's extra accounts are named", async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await world.act({ type: 'setting', key: 'pi.models', value: 'spark/*', place: 'all' })
      setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: '/nowhere/work' }])
      const section = await openSection(page)
      await line(section, 'pi').click()
      await section.getByText(/set Everywhere; saving here sets this machine/).waitFor()
      expect(await line(section, 'pi').textContent()).toMatch(/2 of 4 available/)
      await section.getByRole('checkbox', { name: 'opencode-go/glm-5' }).check()
      await until(
        async () => (await cli('pi')).from,
        (from) => from === 'machine',
      )
      await line(section, 'Claude Code').click()
      await section.getByText(/Also used by Claude Code \(work\)/).waitFor()
    } finally {
      setAccountsForTest(undefined)
      await world.act({ type: 'setting', key: 'pi.models', value: null, place: 'all' })
      await set('pi.models', null)
      await page.close()
    }
  })

  test('a CLI that has not listed its models yet says so, and its line says no models listed', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      setModels('agy', undefined)
      const section = await openSection(page)
      await until(
        async () => (await line(section, 'Antigravity').textContent()) ?? '',
        (t) => /no models listed yet/.test(t),
      )
      await line(section, 'Antigravity').click()
      await section.getByText('Antigravity has not listed its models yet.').waitFor()
      // with no models to tick, a button of its own still offers it no model (the CLI may not be installed on this machine), and back
      await section.getByRole('button', { name: 'Offer no Antigravity model' }).click()
      await until(
        async () => (await cli('agy')).text,
        (t) => t === 'none',
      )
      await section.getByRole('status', { name: 'Antigravity offers no model' }).waitFor()
      await until(
        async () => (await line(section, 'Antigravity').textContent()) ?? '',
        (t) => /Antigravity\s*none$/.test(t),
      )
      await section.getByRole('button', { name: 'Offer every Antigravity model again' }).click()
      await until(
        async () => (await cli('agy')).text,
        (t) => t === 'all',
      )
      await section.getByRole('status', { name: 'Antigravity offers no model' }).waitFor({ state: 'detached' })
      // a write the server refuses is said there too
      const act = world.act.bind(world)
      world.act = async (a) => {
        if (a.type === 'setting' && a.key === 'agy.models') throw new Error('the settings file is read only')
        return act(a)
      }
      try {
        await section.getByRole('button', { name: 'Offer no Antigravity model' }).click()
        await section.getByText(/the settings file is read only/).waitFor()
      } finally {
        world.act = act
      }
    } finally {
      await set('agy.models', null)
      setModels(
        'agy',
        parseAgy(['Fetching models...', 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)', 'gemini-3.8-flash-high\tGemini 3.8 Flash (High)', 'claude-opus-5-5-high\tClaude Opus 5.5 (High)'].join('\n')),
      )
      await page.close()
    }
  })

  test('a write the server refuses is said under the CLI, and the checkbox goes back', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    const act = world.act.bind(world)
    try {
      await set('claude.models', null)
      const section = await openSection(page)
      await line(section, 'Claude Code').click()
      world.act = async (a) => {
        if (a.type === 'setting' && a.key === 'claude.models') throw new Error('the settings file is read only')
        return act(a)
      }
      // a click, not uncheck(): the box goes back the moment the write is refused, which uncheck would call no change
      await section.getByRole('checkbox', { name: 'Haiku 5.5' }).click()
      await section.getByText(/the settings file is read only/).waitFor()
      await section.getByRole('checkbox', { name: 'Haiku 5.5', checked: true }).waitFor()
      expect((await cli('claude')).text).toBe('all')
    } finally {
      world.act = act
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Move blocked models here', () => {
  test('it shows only while a model has a 0, previews the counts per CLI and the entries, changes nothing on Cancel, and moves them on Move', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await set('models.maxAtOnce', null)
      await set('opencode.models', null)
      const section = await openSection(page)
      // no 0 anywhere: no action
      expect(await section.getByRole('button', { name: 'Move blocked models here…' }).count()).toBe(0)
      const caps = 'opencode.opencode/zen-paid=0, opencode.nvidia/z-ai/glm-5.3-flash=0, opencode.nvidia/gone/model-9=0, opencode.opencode-go=0, claude/claude-opus-5-5=3'
      await set('models.maxAtOnce', caps)
      const open = section.getByRole('button', { name: 'Move blocked models here…' })
      await open.waitFor()
      await open.click()
      const dialog = page.getByRole('alertdialog', { name: 'Move blocked models here' })
      await dialog.waitFor()
      await dialog.getByText('OpenCode: 2 models become unavailable').waitFor()
      await dialog.getByText('1 entry names a model no CLI lists any more').waitFor()
      await dialog.getByText('3 entries go in all; 1 other 0 entry stays').waitFor()
      // Cancel changes nothing
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      await dialog.waitFor({ state: 'detached' })
      expect((await read()).move.entries).toHaveLength(3)
      expect((await cli('opencode')).text).toBe('all')
      // Move: the two models leave OpenCode's list, their entries and the gone one's go; the provider's 0 and the cap stay
      await open.click()
      await dialog.getByRole('button', { name: 'Move', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      await section.getByRole('status').filter({ hasText: 'Moved: 2 models left out of its list, 3 entries taken out of the caps.' }).waitFor()
      const after = await cli('opencode')
      expect(after.models.filter((x) => !x.available).map((x) => x.id)).toEqual(['opencode/zen-paid', 'nvidia/z-ai/glm-5.3-flash'])
      expect((await read()).move.entries).toEqual([])
      await open.waitFor({ state: 'detached' })
      await until(
        async () => (await line(section, 'OpenCode').textContent()) ?? '',
        (t) => /2 of 4 available/.test(t),
      )
      // what is left in the caps: the provider's 0 and the cap above 0
      const left = ((await world.act({ type: 'models-summary' })) as { caps: { machine: string } }).caps.machine
      expect(left).toBe('opencode.opencode-go=0, claude/claude-opus-5-5=3')
    } finally {
      await set('models.maxAtOnce', null)
      await set('opencode.models', null)
      await page.close()
    }
  })

  test("the preview says when this machine's caps are left empty and Everywhere's apply here from then on", async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await world.act({ type: 'setting', key: 'models.maxAtOnce', value: 'claude/claude-opus-5-5=4', place: 'all' })
      await set('models.maxAtOnce', 'opencode.opencode/zen-paid=0')
      const section = await openSection(page)
      await section.getByRole('button', { name: 'Move blocked models here…' }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Move blocked models here' })
      await dialog.getByText("This machine's own caps are left empty, so Everywhere's apply here from then on: claude/claude-opus-5-5=4.").waitFor()
      await dialog.getByRole('button', { name: 'Cancel' }).click()
      // a machine that keeps a cap of its own says nothing of it
      await set('models.maxAtOnce', 'opencode.opencode/zen-paid=0, claude/claude-haiku-5-5=2')
      await section.getByRole('button', { name: 'Move blocked models here…' }).click()
      await dialog.getByText('1 entry goes in all').waitFor()
      // the page reads the plan again as the setting lands, so a plan read before it may still be on screen for a moment
      await until(
        () => dialog.getByText(/own caps are left empty/).count(),
        (n) => n === 0,
      )
      await dialog.getByRole('button', { name: 'Cancel' }).click()
    } finally {
      await world.act({ type: 'setting', key: 'models.maxAtOnce', value: null, place: 'all' })
      await set('models.maxAtOnce', null)
      await page.close()
    }
  })

  test('the preview names a model that is left out already; a CLI blocked whole (every model at 0, or its own entry at 0) is set to offer no model, and the move writes it', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await set('opencode.models', '*-free')
      await set(
        'models.maxAtOnce',
        'opencode.opencode/zen-paid=0, claude/claude-fable-5-1=0, claude/claude-opus-5-5=0, claude/claude-sonnet-5-5=0, claude/claude-haiku-5-5=0, agy=0, codex/gpt-6-sol=3',
      )
      const section = await openSection(page)
      await section.getByRole('button', { name: 'Move blocked models here…' }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Move blocked models here' })
      await dialog.getByText("1 entry names a model its CLI's list leaves out already: only that entry goes.").waitFor()
      // Claude Code's four models are at 0, and Antigravity has an entry of its own at 0: both are set to offer no model
      await dialog.getByText('Claude Code offers no model from then on').waitFor()
      await dialog.getByText('Antigravity offers no model from then on').waitFor()
      await dialog.getByText('6 entries go in all.').waitFor()
      const detail = dialog.locator('details', { hasText: 'agy (this machine)' })
      await detail.locator('summary').click()
      await detail.getByText('agy (this machine): the whole CLI').waitFor()
      // Move writes none for both, takes the entries out and leaves the cap above 0
      await dialog.getByRole('button', { name: 'Move', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      await section.getByRole('status').filter({ hasText: 'Moved: Claude Code and Antigravity set to offer no model, 6 entries taken out of the caps.' }).waitFor()
      expect((await cli('claude')).text).toBe('none')
      expect((await cli('agy')).text).toBe('none')
      expect(((await world.act({ type: 'models-summary' })) as { caps: { machine: string } }).caps.machine).toBe('codex/gpt-6-sol=3')
      await until(
        async () => (await line(section, 'Claude Code').textContent()) ?? '',
        (t) => /none of 4 available/.test(t),
      )
    } finally {
      await set('models.maxAtOnce', null)
      await set('opencode.models', null)
      await set('claude.models', null)
      await set('agy.models', null)
      await page.close()
    }
  })

  test('where Claude Code has extra accounts, its entries stay and the preview says why', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    try {
      setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: '/nowhere/work' }])
      await set('models.maxAtOnce', 'claude=0, codex/gpt-6-sol=0, codex/gpt-6-luna=3')
      const section = await openSection(page)
      await section.getByRole('button', { name: 'Move blocked models here…' }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Move blocked models here' })
      await dialog.getByText('Claude Code is blocked whole, but Claude Code (work) follow its list and none would block them too, so it is left as it is.').waitFor()
      await dialog.getByText('1 entry goes in all; 1 other 0 entry stays').waitFor()
      await dialog.getByRole('button', { name: 'Cancel' }).click()
    } finally {
      setAccountsForTest(undefined)
      await set('models.maxAtOnce', null)
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Move blocked models here, when it fails', () => {
  test('a move the server refuses says why in its preview, and nothing is left half done', async () => {
    const page = await chrome().newPage({ viewport: { width: 1440, height: 900 } })
    const act = world.act.bind(world)
    try {
      await set('opencode.models', null)
      await set('models.maxAtOnce', 'opencode.opencode/zen-paid=0')
      const section = await openSection(page)
      await section.getByRole('button', { name: 'Move blocked models here…' }).click()
      const dialog = page.getByRole('alertdialog', { name: 'Move blocked models here' })
      world.act = async (a) => {
        if (a.type === 'models-move-blocked' && a.apply) return { ok: false, error: 'Another change got there first.' }
        return act(a)
      }
      await dialog.getByRole('button', { name: 'Move', exact: true }).click()
      await dialog.getByText('Another change got there first.').waitFor()
      expect((await cli('opencode')).text).toBe('all')
      await dialog.getByRole('button', { name: 'Cancel' }).click()
    } finally {
      world.act = act
      await set('models.maxAtOnce', null)
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Settings → Models → Available models, on a phone', () => {
  test('it is closed with one line per CLI, opens to touch-sized rows, and the page does not scroll sideways', async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await set('claude.models', null)
      await set('models.maxAtOnce', 'opencode.opencode/zen-paid=0')
      const section = await openSection(page, true)
      expect(await sideways(section)).toBeLessThanOrEqual(2)
      const head = await line(section, 'Claude Code').boundingBox()
      expect(must(head).height).toBeGreaterThanOrEqual(44)
      await line(section, 'Claude Code').tap()
      // what the tap opened is still coming in: a box measured while it does is a hair short of its height (43.9999 of 44,
      // seen beside a loaded machine), so each height below is read once what opened has settled
      await section.getByRole('checkbox', { name: 'Opus 5.5' }).waitFor()
      await settled(page)
      const row = await section.locator('label', { has: page.getByRole('checkbox', { name: 'Opus 5.5' }) }).boundingBox()
      expect(must(row).height).toBeGreaterThanOrEqual(44)
      const box = await section.getByRole('checkbox', { name: 'Opus 5.5' }).boundingBox()
      expect(must(box).width).toBeGreaterThanOrEqual(20)
      await section.getByRole('checkbox', { name: 'Haiku 5.5' }).tap()
      await until(
        async () => (await cli('claude')).text,
        (t) => t === 'claude-fable-5-1, claude-opus-5-5, claude-sonnet-5-5',
      )
      // a long id wraps inside the phone, in OpenCode's list too
      await line(section, 'OpenCode').tap()
      await section.getByRole('searchbox', { name: 'Search OpenCode models' }).fill('glm')
      expect(await sideways(section)).toBeLessThanOrEqual(2)
      // the preview is a sheet that fits, with a full-width Move
      await section.getByRole('button', { name: 'Move blocked models here…' }).tap()
      const dialog = page.getByRole('alertdialog', { name: 'Move blocked models here' })
      await dialog.waitFor()
      await settled(page)
      const move = await dialog.getByRole('button', { name: 'Move', exact: true }).boundingBox()
      expect(must(move).height).toBeGreaterThanOrEqual(44)
      expect(must(move).x + must(move).width).toBeLessThanOrEqual(390)
      await dialog.getByRole('button', { name: 'Cancel' }).tap()
    } finally {
      await set('claude.models', null)
      await set('models.maxAtOnce', null)
      await page.close()
    }
  })

  test('a CLI that offers no model reads none, says so in a note that fits the phone, and a tap on a model writes the list again', async () => {
    const page = await chrome().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await set('claude.models', 'none')
      const section = await openSection(page, true)
      await until(
        async () => (await line(section, 'Claude Code').textContent()) ?? '',
        (t) => /none of 4 available/.test(t),
      )
      await line(section, 'Claude Code').tap()
      const note = section.getByRole('status', { name: 'Claude Code offers no model' })
      await note.waitFor()
      await settled(page)
      expect(await sideways(section)).toBeLessThanOrEqual(2)
      expect(must(await note.boundingBox()).x + must(await note.boundingBox()).width).toBeLessThanOrEqual(390)
      await section.getByRole('checkbox', { name: 'Opus 5.5' }).tap()
      await until(
        async () => (await cli('claude')).text,
        (t) => t === 'claude-opus-5-5',
      )
      await note.waitFor({ state: 'detached' })
    } finally {
      await set('claude.models', null)
      await page.close()
    }
  })
})
