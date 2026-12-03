// The quota switch, the live source's side (source.ts quotaNow, quotas.ts reading): which provider's reading can hold a new start
// off it and for which CLI. Claude Code's /usage (the subscription login only, and per account where accounts.json has several),
// Command Code's account read (pi's commandcode models) and OpenCode Go's estimate (pi's and OpenCode's opencode-go models) have a
// reading; Codex, Antigravity, pi's local servers, OpenCode's Zen models and an API-key Claude login have none, so they are never
// held. A reading that failed, is stale, is switched off or is hinted is not usable (the start is left alone); the threshold is
// off by default and a space may set its own. A finished read, and a change of the keys, make the held tasks decide again.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('quota-switch-source')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN
// a second Claude Code login, as accounts.json declares it (its own config dir and its own /usage)
mkdirSync(join(process.env.SHEPHERDR_HOME, 'work-config'), { recursive: true })
writeFileSync(
  join(process.env.SHEPHERDR_HOME, 'accounts.json'),
  JSON.stringify({ 'claude-work': { base: 'claude', configDir: join(process.env.SHEPHERDR_HOME, 'work-config'), label: 'Claude Code (work)' } }),
)
const { LiveSource } = await import('../server/live/source.ts')
const { Vault } = await import('../server/live/secrets.ts')
const { HOUR } = await import('../server/live/usage-ledger.ts')
const { SECRET } = await import('../server/live/command-code-quota.ts')
const { STALE_AFTER } = await import('../server/live/quota-switch.ts')

const src = new LiveSource()
afterAll(() => src.stop())
src.claudeRead = async () => ({ hint: 'not read in tests' })

const NOW = Date.now()
/** the Claude read a test gives: one 5 h window at a share, refilling in two hours */
const claude = (usedPct: number) => async () => ({ figure: { windows: [{ name: '5 h', usedPct, resetAt: NOW + 2 * HOUR }], source: "from Claude Code's /usage", at: Date.now() } })
const CLAUDE = 'claude/claude-opus-5-5'
const WORK = 'claude-work/claude-opus-5-5'
const COMMANDCODE = 'pi.commandcode/deepseek/deepseek-v4.1-flash'
const OPENCODE_GO = 'pi.opencode-go/deepseek-v4.1-flash'
const NONE = ['codex/gpt-6-sol', 'agy/gemini-4-hydrogen', 'pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold', 'opencode.opencode/hy4-flash-free', 'pi.dell/lfm3-1.7b']
const hold = (key: string, space = '') => src.engine.quotaNow?.(key, space)
/** a refresh of the reads now (a minute after the last, which the on-demand limit allows), and everything it started done */
let clock = NOW
async function refresh() {
  clock += 61_000
  src.quotas.refresh(clock)
  await src.quotas.settled()
}

beforeEach(() => {
  for (const k of ['quota.switchAt', 'quota.switchLast']) for (const l of ['all', 'machine', { space: 'a' }, { space: 'b' }] as const) src.settings.set(k, null, l)
  for (const k of ['quota.claude', 'quota.claude-work', 'quota.commandcode', 'quota.opencodeGo']) src.settings.set(k, null, 'all')
  src.claudeRead = async () => ({ hint: 'not read in tests' })
  for (const p of ['claude', 'claude-work', 'pi.commandcode']) src.usage.setQuota(p, undefined)
})

describe('off by default, and which levels set it', () => {
  test('with the threshold off nothing is held, whatever a reading says', async () => {
    src.claudeRead = claude(99)
    await refresh()
    expect(src.usage.quota('claude')?.windows[0]?.usedPct).toBe(99)
    expect(hold(CLAUDE)).toBeUndefined()
  })

  test('Everywhere, a machine and a space set it, the most specific wins; the keys take percent or off, and the mode its two words', () => {
    expect(src.settings.set('quota.switchAt', '80%', 'all').ok).toBe(true)
    expect(src.settings.set('quota.switchAt', '70%', 'machine').ok).toBe(true)
    expect(src.settings.set('quota.switchAt', '60%', { space: 'a' }).ok).toBe(true)
    expect(src.settings.get('quota.switchAt')).toBe('70%')
    expect(src.settings.get('quota.switchAt', 'a')).toBe('60%')
    expect(src.settings.get('quota.switchAt', 'b')).toBe('70%')
    expect(src.settings.set('quota.switchAt', 'off', { space: 'b' }).ok).toBe(true)
    expect(src.settings.set('quota.switchLast', 'wait for the refill', { space: 'a' }).ok).toBe(true)
    expect(src.settings.get('quota.switchLast', 'a')).toBe('wait for the refill')
    expect(src.settings.get('quota.switchLast', 'b')).toBe('use it anyway')
    expect(src.settings.set('quota.switchLast', 'soon', 'all').ok).toBe(false)
    expect(src.settings.set('quota.switchAt', '5%', 'all').ok).toBe(false)
  })

  test('shepherdr show lists both keys with their value and where it comes from, for a space too', () => {
    const lines = src.settings.lines().split('\n')
    expect(lines.find((l) => l.startsWith('quota.switchAt'))).toMatch(/off\s+\(default\)/)
    expect(lines.find((l) => l.startsWith('quota.switchLast'))).toMatch(/use it anyway\s+\(default\)/)
    src.settings.set('quota.switchAt', '60%', { space: 'a' })
    expect(
      src.settings
        .lines('a')
        .split('\n')
        .find((l) => l.startsWith('quota.switchAt')),
    ).toMatch(/60%\s+\(this space\)/)
  })

  test("a space's own threshold: it leaves the provider at 60% while another space goes on to 90%", async () => {
    src.claudeRead = claude(70)
    await refresh()
    src.settings.set('quota.switchAt', '90%', 'all')
    src.settings.set('quota.switchAt', '60%', { space: 'a' })
    expect(hold(CLAUDE, 'a')).toMatchObject({ provider: 'claude', window: '5 h', share: 70, at: 60 })
    expect(hold(CLAUDE, 'b')).toBeUndefined()
    expect(hold(CLAUDE)).toBeUndefined()
  })
})

describe('Claude Code: its /usage, the subscription login only, per account', () => {
  test('a window at the threshold holds a start off the provider until its refill, said as a time', async () => {
    src.settings.set('quota.switchAt', '80%', 'all')
    src.claudeRead = claude(86)
    await refresh()
    const h = hold(CLAUDE)
    expect(h).toMatchObject({ provider: 'claude', window: '5 h', share: 86, at: 80, resetAt: NOW + 2 * HOUR })
    expect(h?.until).toMatch(/\d/)
    expect(h).not.toHaveProperty('estimate')
    // under the threshold: nothing is held
    src.claudeRead = claude(79)
    await refresh()
    expect(hold(CLAUDE)).toBeUndefined()
    // a fresher reading at it again: held again
    src.claudeRead = claude(80)
    await refresh()
    expect(hold(CLAUDE)?.share).toBe(80)
  })

  test('another login of accounts.json has its own reading, and its own provider', async () => {
    src.settings.set('quota.switchAt', '80%', 'all')
    src.claudeRead = async (_now, opts) => (opts?.label === 'Claude Code (work)' ? claude(95)() : claude(10)())
    await refresh()
    expect(hold(WORK)).toMatchObject({ provider: 'claude-work', share: 95 })
    expect(hold(CLAUDE)).toBeUndefined()
    // its own switch turns its own read off
    src.settings.set('quota.claude-work', 'off', 'all')
    expect(hold(WORK)).toBeUndefined()
  })

  test('an API-key login shows no plan limits: its read is a hint, never a figure, so it is never held', async () => {
    src.settings.set('quota.switchAt', '10%', 'all')
    src.claudeRead = async () => ({ hint: 'Claude Code shows no plan limits here: an API key, or no subscription.' })
    await refresh()
    expect(src.usage.quota('claude')).toBeUndefined()
    expect(hold(CLAUDE)).toBeUndefined()
  })

  test('a read that failed, a switch that is off and a figure that is stale are not usable: the start is left alone (fail open)', async () => {
    src.settings.set('quota.switchAt', '80%', 'all')
    src.claudeRead = claude(95)
    await refresh()
    expect(hold(CLAUDE)).toBeDefined()
    // the last read failed: the figure stays the last good one, and it decides nothing
    src.claudeRead = async () => ({ reason: 'Claude Code took longer than a minute to answer.' })
    await refresh()
    expect(src.usage.quota('claude')?.windows[0]?.usedPct).toBe(95)
    expect(src.quotas.status('claude').failed).toBeDefined()
    expect(hold(CLAUDE)).toBeUndefined()
    // read again: usable again; its switch off: not read
    src.claudeRead = claude(95)
    await refresh()
    expect(hold(CLAUDE)).toBeDefined()
    src.settings.set('quota.claude', 'off', 'all')
    expect(hold(CLAUDE)).toBeUndefined()
    src.settings.set('quota.claude', 'on', 'all')
    // stale: a figure older than two missed reads and a slow one says nothing of now
    const figure = src.usage.quota('claude')
    if (!figure) throw new Error('no figure')
    src.usage.setQuota('claude', { ...figure, at: Date.now() - STALE_AFTER - 60_000 })
    expect(hold(CLAUDE)).toBeUndefined()
    src.usage.setQuota('claude', { ...figure, at: Date.now() - 10 * 60_000 })
    expect(hold(CLAUDE)).toBeDefined()
  })

  test('a window that refilled since its read holds nothing', async () => {
    src.settings.set('quota.switchAt', '80%', 'all')
    src.claudeRead = async () => ({ figure: { windows: [{ name: '5 h', usedPct: 99, resetAt: Date.now() - 1000 }], source: "from Claude Code's /usage", at: Date.now() } })
    await refresh()
    expect(hold(CLAUDE)).toBeUndefined()
  })
})

describe('pi: Command Code account read and the OpenCode Go estimate; OpenCode: the estimate; the rest have no reading', () => {
  test("Command Code's account read holds pi's commandcode models only", async () => {
    src.settings.set('quota.switchAt', '20%', 'all')
    src.commandFetch = (async (input: string | URL | Request) => {
      const body = new URL(String(input)).pathname === '/alpha/whoami' ? { org: { id: 'o' } } : { windowLimits: { weekly: { used: 1, cap: 4 } } }
      return new Response(JSON.stringify(body), { status: 200 })
    }) as unknown as typeof fetch
    src.vault = new Vault(tmp('quota-switch-vault'), { all: { [SECRET]: { value: 'cc-test-key', at: NOW } } })
    await refresh()
    expect(hold(COMMANDCODE)).toMatchObject({ provider: 'pi.commandcode', window: 'Week', share: 25, at: 20 })
    // OpenCode Go's models have their own reading; pi's other providers have none
    expect(hold(OPENCODE_GO)).toBeUndefined()
    for (const key of NONE) expect(hold(key)).toBeUndefined()
  })

  test('OpenCode Go has an estimate on both of its rows (pi and OpenCode); it counts, and is said to be an estimate', () => {
    src.settings.set('quota.switchAt', '80%', 'all')
    const estimate = { windows: [{ name: '5 h', used: 183000, cap: 153000, usedPct: 120 }], source: "estimate from Shepherdr's ledger", at: Date.now(), estimate: true as const }
    const figure = src.quotas.figure.bind(src.quotas)
    src.quotas.figure = (provider: string, now?: number) => (provider.endsWith('opencode-go') ? estimate : figure(provider, now))
    try {
      for (const key of [OPENCODE_GO, 'opencode.opencode-go/glm-5.3-flash']) {
        const h = hold(key)
        expect(h).toMatchObject({ window: '5 h', share: 120, estimate: true })
        // an estimate is a sliding window: no refill moment
        expect(h).not.toHaveProperty('resetAt')
      }
      // its switch off: no estimate is built, so none holds
      src.quotas.figure = (provider: string, now?: number) => (provider.endsWith('opencode-go') && src.settings.get('quota.opencodeGo') !== 'off' ? estimate : figure(provider, now))
      src.settings.set('quota.opencodeGo', 'off', 'all')
      expect(hold(OPENCODE_GO)).toBeUndefined()
    } finally {
      src.quotas.figure = figure
    }
  })

  test('Codex, Antigravity, pi local servers and OpenCode Zen have no reading: never held, at any threshold', async () => {
    src.settings.set('quota.switchAt', '10%', 'all')
    src.claudeRead = claude(99)
    await refresh()
    expect(hold(CLAUDE)).toBeDefined()
    for (const key of NONE) expect(hold(key)).toBeUndefined()
  })
})

describe('the held tasks decide again', () => {
  test('a finished read (a figure, a failure or a hint) and a change of the threshold or the mode release the held tasks', async () => {
    let released = 0
    const release = src.engine.release.bind(src.engine)
    src.engine.release = ((now?: number) => {
      released++
      release(now)
    }) as never
    try {
      src.claudeRead = claude(90)
      await refresh()
      const afterRead = released
      expect(afterRead).toBeGreaterThan(0)
      src.claudeRead = async () => ({ reason: 'failed' })
      await refresh()
      expect(released).toBeGreaterThan(afterRead)
      const before = released
      await src.act({ type: 'setting', key: 'quota.switchAt', value: '70%', place: 'all' })
      expect(released).toBeGreaterThan(before)
      const second = released
      await src.act({ type: 'setting', key: 'quota.switchLast', value: 'wait for the refill', place: 'all' })
      expect(released).toBeGreaterThan(second)
    } finally {
      src.engine.release = release as never
    }
  })

  test('nothing is released before the agents were looked at once: a read that ends as the server starts, and a first health tick, leave the held tasks alone', async () => {
    let released = 0
    const release = src.engine.release.bind(src.engine)
    src.engine.release = ((now?: number) => {
      released++
      release(now)
    }) as never
    try {
      // as start() leaves it until herdr has answered or failed to: no agent is known yet, a working one reads gone
      src.agents.looked = false
      src.claudeRead = claude(90)
      await refresh()
      src.claudeRead = async () => ({ hint: 'no key' })
      await refresh()
      src.healthTick()
      expect(released).toBe(0)
      // the look ended: the next read and the next tick release
      src.agents.looked = true
      await refresh()
      const afterRead = released
      expect(afterRead).toBeGreaterThan(0)
      src.healthTick()
      expect(released).toBe(afterRead + 1)
    } finally {
      src.agents.looked = true
      src.engine.release = release as never
    }
  })

  test('the mode a space reads: its own, else the machine, Everywhere, and the default use it anyway', () => {
    expect(src.engine.quotaLast?.('a')).toBe('anyway')
    src.settings.set('quota.switchLast', 'wait for the refill', 'all')
    expect(src.engine.quotaLast?.('a')).toBe('wait')
    src.settings.set('quota.switchLast', 'use it anyway', { space: 'a' })
    expect(src.engine.quotaLast?.('a')).toBe('anyway')
    expect(src.engine.quotaLast?.('b')).toBe('wait')
  })
})
