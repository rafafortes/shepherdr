// Settings → Models → Policy on a desktop and on a phone, on the screen: the mode, the demo's proposal of a free model with its why
// and the chain it leaves (the changed position marked), Apply and Undo, Off and Suggest, and on a phone the same card with its
// buttons at least 44 px tall. A dismissal is kept for 30 days and the demo has no way to take it back, so the Dismiss test comes
// after every test that needs the proposal to be there. A raise and a lower card (the view patched with one of each) show their cap
// from its number and no chain after. The chains by group are read back from the view itself: their cards, their side-by-side
// placement, an apply and its undo (which put the demo's chain back), and what the server refuses or allows on a card. The last test
// puts a top-tier model in the demo's chain, to see a Reserve card name the model it takes out; it runs after the others and puts the
// chain back.
import { describe, expect, test } from 'bun:test'
import type { Browser, Locator, Page, Route } from 'playwright-core'
import type { ModelPolicyView, PolicyGroup, Proposal } from '../shared/model-policy.ts'
import { layout, settled, until } from './layout.ts'

const { browser, world, url } = await layout()
/** the file's browser, and a page of it: every test here is skipped where none could start */
const b = browser as Browser
const newPage = (o: Parameters<Browser['newPage']>[0]) => b.newPage(o)

/** the proposal the demo's plan holds: its free model, admitted to the tasks' chain (the demo's own free model, Nova Free) */
const ADMIT = 'Try Nova Free, a free model'

/** the Policy tab of Settings → Models on a desktop, opened from the sidebar: its page, once it has read the policy */
async function openPolicy(page: Page) {
  await page.goto(url())
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const settings = page.getByRole('region', { name: 'Settings' })
  await settings.getByRole('button', { name: 'Models', exact: true }).click()
  await page.getByRole('tab', { name: 'Policy', exact: true }).click()
  // the tab is a lazy chunk, and draws nothing of its own until the policy is read: its page is waited for before anything counts it
  const policy = page.locator('[data-policy]')
  await policy.waitFor()
  await settled(page)
  return policy
}
/** the proposals' list, and the card of the Nova Free proposal in it (the Applied list has a row of the same title, so the two are kept apart) */
const proposals = (policy: Locator) => policy.getByRole('region', { name: 'Proposals' })
const admitCard = (policy: Locator) => proposals(policy).locator('li').filter({ hasText: ADMIT })
const appliedRow = (policy: Locator) => policy.getByRole('region', { name: 'Applied' }).locator('li').filter({ hasText: ADMIT })
/** the chains by group: their section, and each group's card by its id (the card carries it as data-group) */
const groupsOf = (policy: Locator) => policy.getByRole('region', { name: 'Chains by group' })
const groupCard = (policy: Locator, g: PolicyGroup) => policy.locator(`[data-group="${g.id}"]`)
/** the groups the demo's view holds now, read as the page reads them */
const demoGroups = async (): Promise<PolicyGroup[]> => ((await world.act({ type: 'model-policy' })) as ModelPolicyView).groups
/** the first group the demo holds that is not the chain now: the one a test applies or refuses */
const openGroup = (groups: PolicyGroup[]) => groups.find((g) => !g.same) as PolicyGroup

describe.skipIf(!browser)('Settings → Models → Policy on a desktop', () => {
  test('it opens on Suggest, and the free model is proposed with its why and a changed position in the chain it leaves', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const policy = await openPolicy(page)
      expect(await page.getByRole('tab', { name: 'Policy', exact: true }).getAttribute('aria-selected')).toBe('true')
      expect(await policy.textContent()).toContain("The policy proposes changes to the tasks' chain")
      expect(await policy.getByRole('button', { name: 'Suggest', exact: true }).getAttribute('aria-pressed')).toBe('true')
      expect(await policy.getByRole('button', { name: 'Off', exact: true }).getAttribute('aria-pressed')).toBe('false')
      // the heading with its count, and the card: its kind in words, its title, the why as a line of its own
      expect(
        await proposals(policy)
          .getByRole('heading', { name: /^Proposals/ })
          .textContent(),
      ).toMatch(/^Proposals\s*\d+$/)
      const card = admitCard(policy)
      await card.waitFor()
      expect(await card.getByText('Admit', { exact: true }).count()).toBe(1)
      expect(await card.getByText('It is free by its price.', { exact: true }).count()).toBe(1)
      // the chain after: a numbered list of the on positions, the free model in it, and a position that differs from the chain now marked
      const chain = card.getByRole('list', { name: 'Chain after', exact: true })
      expect(await chain.locator('li').count()).toBeGreaterThan(0)
      expect(await chain.textContent()).toContain('opencode/demo-nova-free')
      expect(await chain.getByRole('img', { name: 'changed', exact: true }).count()).toBeGreaterThan(0)
      expect(await chain.locator('li', { hasText: 'opencode/demo-nova-free' }).getByRole('img', { name: 'changed', exact: true }).count()).toBe(1)
      // each row shows its position among the on positions, as text (a flex row draws no list marker), in order; the free model's row has its own
      const rows = await chain.locator('li').allInnerTexts()
      expect(rows.map((t) => Number(/^(\d+)\./.exec(t)?.[1]))).toEqual(rows.map((_, n) => n + 1))
      const at = rows.findIndex((t) => t.includes('opencode/demo-nova-free'))
      expect(at).toBeGreaterThanOrEqual(0)
      expect(rows[at]).toMatch(new RegExp(`^${at + 1}\\.`))
      expect(await card.getByRole('button', { name: 'Apply', exact: true }).count()).toBe(1)
      expect(await card.getByRole('button', { name: 'Dismiss', exact: true }).count()).toBe(1)
    } finally {
      await page.close()
    }
  })

  test('Apply makes the proposal go and lists the change as applied with its Undo; Undo brings the proposal back and the row reads Undone', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const policy = await openPolicy(page)
      await admitCard(policy).getByRole('button', { name: 'Apply', exact: true }).click()
      expect(
        await until(
          () => admitCard(policy).count(),
          (n) => n === 0,
        ),
      ).toBe(0)
      // the change is listed at the top of Applied, with the time it was applied and its Undo
      const row = appliedRow(policy)
      await row.waitFor()
      expect(await policy.getByRole('region', { name: 'Applied' }).getByRole('heading', { name: 'Applied', exact: true }).count()).toBe(1)
      expect(await row.getByRole('button', { name: 'Undo', exact: true }).count()).toBe(1)
      await row.getByRole('button', { name: 'Undo', exact: true }).click()
      // the proposal is back, and its row reads Undone, with no Undo left on it
      expect(
        await until(
          () => admitCard(policy).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
      expect(
        await until(
          () => row.getByText('Undone', { exact: true }).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
      expect(await row.getByRole('button', { name: 'Undo', exact: true }).count()).toBe(0)
    } finally {
      await page.close()
    }
  })

  test('Off says the policy is off and shows nothing to decide; Suggest brings the proposals back', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const policy = await openPolicy(page)
      await policy.getByRole('button', { name: 'Off', exact: true }).click()
      expect(
        await until(
          () => policy.getByText('The model policy is off.', { exact: true }).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
      expect(await policy.getByRole('button', { name: 'Off', exact: true }).getAttribute('aria-pressed')).toBe('true')
      expect(await proposals(policy).count()).toBe(0)
      expect(await policy.getByRole('button', { name: 'Apply', exact: true }).count()).toBe(0)
      await policy.getByRole('button', { name: 'Suggest', exact: true }).click()
      expect(
        await until(
          () => admitCard(policy).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
      expect(await policy.getByText('The model policy is off.', { exact: true }).count()).toBe(0)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Settings → Models → Policy on a phone', () => {
  test('the proposal is a card with its two buttons at least 44 px tall, and nothing wider than the screen', async () => {
    const page = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).tap()
      // the eight tabs scroll inside their row: Policy, the last, is brought into view by the tap that shows it
      await page.getByRole('tab', { name: 'Policy', exact: true }).tap()
      const policy = page.locator('[data-policy]')
      await policy.waitFor()
      await settled(page)
      const card = admitCard(policy)
      await card.waitFor()
      expect(await card.getByText('Admit', { exact: true }).count()).toBe(1)
      expect(await card.getByRole('list', { name: 'Chain after', exact: true }).getByRole('img', { name: 'changed', exact: true }).count()).toBeGreaterThan(0)
      // every button of the page is a finger's height: the two modes, Apply and Dismiss
      const heights = await policy.getByRole('button').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
      expect(heights.length).toBeGreaterThanOrEqual(4)
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44)
      expect(await card.getByRole('button', { name: 'Apply', exact: true }).evaluate((e) => Math.round(e.getBoundingClientRect().height))).toBeGreaterThanOrEqual(44)
      expect(await card.getByRole('button', { name: 'Dismiss', exact: true }).evaluate((e) => Math.round(e.getBoundingClientRect().height))).toBeGreaterThanOrEqual(44)
      // nothing slides off the side of the phone
      expect(await policy.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await page.close()
    }
  })
})

/** the page's own reads and writes, with the action `mine` names answered by `answer` (a refusal, or a view changed on its way) and
 *  every other action let through to the demo */
async function answerWhen(page: Page, mine: (a: { type?: string; key?: string }) => boolean, answer: (route: Route) => Promise<void>) {
  await page.route('**/api/action', (route) => {
    const a = route.request().postDataJSON() as { type?: string; key?: string }
    return mine(a) ? answer(route) : route.continue()
  })
}

describe.skipIf(!browser)('Settings → Models → Policy: what the server refuses, and an allowance', () => {
  // the demo never refuses a write of its own, and its lists cover every model, so no proposal adds one: each answer here is the
  // server's, replaced on its way to the page, and the page's own error path shows it
  test('a mode the server refuses is said under the modes, and the mode stays as it was', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await answerWhen(
        page,
        (a) => a.type === 'setting' && a.key === 'models.policy',
        (route) => route.fulfill({ json: { ok: false, error: 'The settings file is read only.' } }),
      )
      const policy = await openPolicy(page)
      await policy.getByRole('button', { name: 'Off', exact: true }).click()
      expect(
        await until(
          () => policy.getByText('The settings file is read only.', { exact: true }).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
      // nothing changed: Suggest is still the mode shown, and the proposal is still there
      expect(await policy.getByRole('button', { name: 'Suggest', exact: true }).getAttribute('aria-pressed')).toBe('true')
      expect(await admitCard(policy).count()).toBe(1)
    } finally {
      await page.close()
    }
  })

  test('an apply the server refuses is said on its card, and the card stays with its buttons on again', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await answerWhen(
        page,
        (a) => a.type === 'model-policy-apply',
        (route) => route.fulfill({ json: { ok: false, error: 'Another change got there first.' } }),
      )
      const policy = await openPolicy(page)
      const card = admitCard(policy)
      await card.waitFor()
      await card.getByRole('button', { name: 'Apply', exact: true }).click()
      await card.getByText('Another change got there first.', { exact: true }).waitFor()
      // the card is still there, and both its buttons take a click again
      expect(await card.getByRole('button', { name: 'Apply', exact: true }).isEnabled()).toBe(true)
      expect(await card.getByRole('button', { name: 'Dismiss', exact: true }).isEnabled()).toBe(true)
    } finally {
      await page.close()
    }
  })

  test('a proposal that adds a model to a CLI list says so on its card', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      // the real view, with the admit of the demo's free model also writing its entry in OpenCode's list
      await answerWhen(
        page,
        (a) => a.type === 'model-policy',
        async (route) => {
          const real = await route.fetch()
          const view = (await real.json()) as ModelPolicyView
          const proposals = view.proposals.map((p) => (p.id === 'admit:opencode.opencode/demo-nova-free' ? { ...p, allow: [{ kind: 'opencode', model: 'opencode/demo-nova-free' }] } : p))
          await route.fulfill({ status: real.status(), json: { ...view, proposals } })
        },
      )
      const policy = await openPolicy(page)
      const card = admitCard(policy)
      await card.waitFor()
      expect(await card.getByText('Adds opencode/demo-nova-free to opencode.models', { exact: true }).count()).toBe(1)
    } finally {
      await page.close()
    }
  })

  test('a raise and a lower say the cap they write from its number, and draw no chain after when the chain holds still', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      // the real view, with one raise and one lower added to its proposals: each keeps the chain now and writes one cap
      await answerWhen(
        page,
        (a) => a.type === 'model-policy',
        async (route) => {
          const real = await route.fetch()
          const view = (await real.json()) as ModelPolicyView
          const raise: Proposal = {
            id: 'raise:opencode.opencode/demo-nova-free',
            kind: 'raise',
            key: 'opencode.opencode/demo-nova-free',
            title: "Raise Nova Free's cap from 2 to 4",
            why: ["It was at its cap in 50 % of the last 7 days' checks.", 'It ran 30 tasks and was taken off 1 for a fault of its own (at most 17 % at 95 % confidence).'],
            chain: view.chain,
            caps: [{ key: 'opencode.opencode/demo-nova-free', cap: 4, from: 2 }],
          }
          const lower: Proposal = {
            id: 'lower:claude/claude-opus-5-5',
            kind: 'lower',
            key: 'claude/claude-opus-5-5',
            title: "Lower Opus 5.5's cap from 2 to 1",
            why: ['It was taken off 5 of 20 tasks for a fault of its own (25 %; at least 11 % at 95 % confidence).', 'Fewer at once means fewer tasks cut off while it fails.'],
            chain: view.chain,
            caps: [{ key: 'claude/claude-opus-5-5', cap: 1, from: 2 }],
          }
          await route.fulfill({ status: real.status(), json: { ...view, proposals: [...view.proposals, raise, lower] } })
        },
      )
      const policy = await openPolicy(page)
      const raised = proposals(policy).locator('li').filter({ hasText: "Raise Nova Free's cap from 2 to 4" })
      const lowered = proposals(policy).locator('li').filter({ hasText: "Lower Opus 5.5's cap from 2 to 1" })
      await raised.waitFor()
      await lowered.waitFor()
      for (const [card, chip, cap] of [
        [raised, 'Raise', 'Cap: opencode.opencode/demo-nova-free from 2 to 4'],
        [lowered, 'Lower', 'Cap: claude/claude-opus-5-5 from 2 to 1'],
      ] as const) {
        expect(await card.getByText(chip, { exact: true }).count()).toBe(1)
        expect(await card.getByText(cap, { exact: true }).count()).toBe(1)
        expect(await card.getByText('Chain after', { exact: true }).count()).toBe(0)
        expect(await card.getByRole('list', { name: 'Chain after', exact: true }).count()).toBe(0)
        expect(await card.getByRole('button', { name: 'Apply', exact: true }).count()).toBe(1)
        expect(await card.getByRole('button', { name: 'Dismiss', exact: true }).count()).toBe(1)
      }
      // the demo's own admit card is as it was: its chain after is drawn
      expect(await admitCard(policy).getByRole('list', { name: 'Chain after', exact: true }).count()).toBe(1)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Settings → Models → Policy: chains by group', () => {
  test('each chain by group says what the view says of it: its title, about, chain, what it brings in and takes out, its notes, and its Apply or that it is the chain now', async () => {
    const groups = await demoGroups()
    expect(groups.length).toBeGreaterThan(0)
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const policy = await openPolicy(page)
      const section = groupsOf(policy)
      await section.waitFor()
      expect(await section.getByRole('heading', { name: 'Chains by group', exact: true }).count()).toBe(1)
      expect(await section.locator('[data-group]').count()).toBe(groups.length)
      for (const g of groups) {
        const card = groupCard(policy, g)
        expect(await card.getByText(g.title, { exact: true }).count()).toBe(1)
        expect(await card.getByText(g.about, { exact: true }).count()).toBe(1)
        // one row for each on position of the chain the group makes
        expect(await card.getByRole('list', { name: 'The chain', exact: true }).locator('li').count()).toBe(g.chain.filter((e) => e.cli !== 'off').length)
        if (g.adds.length) expect(await card.getByText(`Brings in: ${g.adds.join(', ')}`, { exact: true }).count()).toBe(1)
        if (g.removes.length) expect(await card.getByText(`Takes out: ${g.removes.join(', ')}`, { exact: true }).count()).toBe(1)
        for (const n of g.notes) expect(await card.getByText(n, { exact: true }).count()).toBe(1)
        expect(await card.getByText('This is the chain now.', { exact: true }).count()).toBe(g.same ? 1 : 0)
        expect(await card.getByRole('button', { name: 'Apply', exact: true }).count()).toBe(g.same ? 0 : 1)
      }
    } finally {
      await page.close()
    }
  })

  test('on a desktop the two chains by group sit side by side, level and of equal width', async () => {
    const groups = await demoGroups()
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const policy = await openPolicy(page)
      await groupsOf(policy).waitFor()
      // a view with one group has no pair to set side by side, so there is nothing to measure then
      if (groups.length > 1) {
        const [left, right] = await groupsOf(policy)
          .locator('[data-group]')
          .evaluateAll((els) =>
            els.map((e) => {
              const r = e.getBoundingClientRect()
              return { x: r.x, y: r.y, width: r.width, right: r.right }
            }),
          )
        expect(Math.abs(left.y - right.y)).toBeLessThan(1)
        expect(Math.abs(left.width - right.width)).toBeLessThan(1)
        expect(left.right).toBeLessThanOrEqual(right.x)
      }
    } finally {
      await page.close()
    }
  })

  test("Apply on a chain by group lists it as applied with its Undo; Undo puts the demo's chain back and the card its Apply", async () => {
    const open = openGroup(await demoGroups())
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const policy = await openPolicy(page)
      const card = groupCard(policy, open)
      await card.waitFor()
      await card.getByRole('button', { name: 'Apply', exact: true }).click()
      // the change is listed in Applied under the group's title, with its Undo
      const row = policy
        .getByRole('region', { name: 'Applied' })
        .locator('li')
        .filter({ hasText: `Tasks' chain: ${open.title}` })
      await row.waitFor()
      expect(await row.getByRole('button', { name: 'Undo', exact: true }).count()).toBe(1)
      await row.getByRole('button', { name: 'Undo', exact: true }).click()
      expect(
        await until(
          () => card.getByRole('button', { name: 'Apply', exact: true }).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
      expect(
        await until(
          () => row.getByText('Undone', { exact: true }).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
    } finally {
      await page.close()
    }
  })

  test('a chain by group the view marks as the chain now says so and has no Apply', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await answerWhen(
        page,
        (a) => a.type === 'model-policy',
        async (route) => {
          const real = await route.fetch()
          const view = (await real.json()) as ModelPolicyView
          await route.fulfill({ status: real.status(), json: { ...view, groups: view.groups.map((g) => ({ ...g, same: true })) } })
        },
      )
      const policy = await openPolicy(page)
      const section = groupsOf(policy)
      await section.waitFor()
      const shown = await section.locator('[data-group]').count()
      expect(shown).toBeGreaterThan(0)
      expect(await section.getByText('This is the chain now.', { exact: true }).count()).toBe(shown)
      expect(await section.getByRole('button', { name: 'Apply', exact: true }).count()).toBe(0)
    } finally {
      await page.close()
    }
  })

  test('a chain by group says the cap it writes and the list it adds a model to', async () => {
    const first = (await demoGroups())[0]
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      // the real view, with the first group given a cap and a list of its own (the demo's groups hold none of either here)
      await answerWhen(
        page,
        (a) => a.type === 'model-policy',
        async (route) => {
          const real = await route.fetch()
          const view = (await real.json()) as ModelPolicyView
          const groups = view.groups.map((g) =>
            g.id === first.id ? { ...g, same: false, caps: [{ key: 'opencode.opencode/demo-nova-free', cap: 1 }], allow: [{ kind: 'opencode', model: 'opencode/demo-nova-free' }] } : g,
          )
          await route.fulfill({ status: real.status(), json: { ...view, groups } })
        },
      )
      const policy = await openPolicy(page)
      const card = groupCard(policy, first)
      await card.waitFor()
      expect(await card.getByText('Cap: opencode.opencode/demo-nova-free = 1', { exact: true }).count()).toBe(1)
      expect(await card.getByText('Adds opencode/demo-nova-free to opencode.models', { exact: true }).count()).toBe(1)
      expect(await card.getByRole('button', { name: 'Apply', exact: true }).count()).toBe(1)
    } finally {
      await page.close()
    }
  })

  test("an apply of a chain by group the server refuses is said on its card, and the card's Apply is on again", async () => {
    const open = openGroup(await demoGroups())
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      await answerWhen(
        page,
        (a) => a.type === 'model-policy-apply',
        (route) => route.fulfill({ json: { ok: false, error: 'Another change got there first.' } }),
      )
      const policy = await openPolicy(page)
      const card = groupCard(policy, open)
      await card.waitFor()
      await card.getByRole('button', { name: 'Apply', exact: true }).click()
      await card.getByText('Another change got there first.', { exact: true }).waitFor()
      expect(await card.getByRole('button', { name: 'Apply', exact: true }).isEnabled()).toBe(true)
    } finally {
      await page.close()
    }
  })

  test('on a phone the chains by group are one under the other, their Apply buttons at least 44 px tall, and nothing wider than the screen', async () => {
    const page = await newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      await page.goto(url())
      await page.getByRole('button', { name: 'Spaces', exact: true }).click()
      await page.getByRole('button', { name: 'Settings', exact: true }).click()
      await page.getByRole('region', { name: 'Settings' }).getByRole('button', { name: 'Models', exact: true }).tap()
      await page.getByRole('tab', { name: 'Policy', exact: true }).tap()
      const policy = page.locator('[data-policy]')
      await policy.waitFor()
      await settled(page)
      const section = groupsOf(policy)
      await section.waitFor()
      const cards = await section.locator('[data-group]').evaluateAll((els) =>
        els.map((e) => {
          const r = e.getBoundingClientRect()
          return { x: r.x, y: r.y, bottom: r.bottom }
        }),
      )
      expect(cards.length).toBeGreaterThan(1)
      for (let i = 1; i < cards.length; i++) {
        expect(cards[i].y).toBeGreaterThanOrEqual(cards[i - 1].bottom)
        expect(Math.abs(cards[i].x - cards[i - 1].x)).toBeLessThan(1)
      }
      const heights = await section.getByRole('button', { name: 'Apply', exact: true }).evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)))
      expect(heights.length).toBeGreaterThan(0)
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44)
      expect(await policy.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    } finally {
      await page.close()
    }
  })

  test('Off takes the chains by group away with the rest of the proposals; Suggest brings them back', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const policy = await openPolicy(page)
      await groupsOf(policy).waitFor()
      await policy.getByRole('button', { name: 'Off', exact: true }).click()
      expect(
        await until(
          () => policy.getByText('The model policy is off.', { exact: true }).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
      expect(await groupsOf(policy).count()).toBe(0)
      await policy.getByRole('button', { name: 'Suggest', exact: true }).click()
      expect(
        await until(
          () => groupsOf(policy).count(),
          (n) => n === 1,
        ),
      ).toBe(1)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Settings → Models → Policy: a dismissal', () => {
  // kept for 30 days in the demo's policy, which has no way to take it back: this runs last in the file
  test('Dismiss hides the proposal and says how many were dismissed', async () => {
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const policy = await openPolicy(page)
      const card = admitCard(policy)
      await card.waitFor()
      await card.getByRole('button', { name: 'Dismiss', exact: true }).click()
      expect(
        await until(
          () => card.count(),
          (n) => n === 0,
        ),
      ).toBe(0)
      expect(await policy.getByText('1 dismissed', { exact: true }).count()).toBe(1)
    } finally {
      await page.close()
    }
  })
})

describe.skipIf(!browser)('Settings → Models → Policy: a Reserve names what it takes out', () => {
  // the demo's default chain holds no top-tier model the test can name, so this puts Claude Code's Opus first on this machine
  // (a top tier by the default models.tiers) and Codex behind it; it is the last test in the file and takes its settings back
  test('a Reserve card says which model the chain loses, above Chain after', async () => {
    const store = world.stores['vm-str']
    for (const [key, value] of [
      ['task.agent', 'Claude Code'],
      ['task.model', 'Opus 5.5'],
      ['task.fallback', 'Codex'],
    ] as const)
      expect(store.set(key, value, 'machine').ok).toBe(true)
    const page = await newPage({ viewport: { width: 1440, height: 900 } })
    try {
      const policy = await openPolicy(page)
      const card = proposals(policy).locator('li').filter({ hasText: 'Keep Opus 5.5 for review and coordination' })
      await card.waitFor()
      expect(await card.getByText('Reserve', { exact: true }).count()).toBe(1)
      // the model it takes out is named on a line of its own, and the chain after holds only the model that stays
      expect(await card.getByText('Takes out Claude Code · Opus 5.5', { exact: true }).count()).toBe(1)
      const chain = card.getByRole('list', { name: 'Chain after', exact: true })
      expect(await chain.textContent()).toContain('Codex')
      expect(await chain.textContent()).not.toContain('Opus 5.5')
    } finally {
      for (const key of ['task.agent', 'task.model', 'task.fallback']) store.set(key, null, 'machine')
      world.sections = (await import('../server/demo/data.ts')).settings(world.stores)
      world.emit('snapshot')
      await page.close()
    }
  })
})
