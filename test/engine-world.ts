// The tasks engine's test world, shared by the engine*.test.ts files: a real git repo, the agents stubbed, herdr a
// stand-in that makes and removes real git worktrees. Each file that imports it gets its own Shepherdr home, and each
// test a folder of its own inside it.
import { execSync } from 'node:child_process'
import { beforeEach } from 'bun:test'
import { join } from 'node:path'
import { tmp } from './tmp.ts'
import type { UsageLedger } from '../server/live/usage-ledger.ts'

process.env.SHEPHERDR_HOME = tmp('engine')
export const { Engine } = await import('../server/live/engine/engine.ts')
export const { Places, placeId } = await import('../server/live/places.ts')
export const { Settings } = await import('../server/live/settings.ts')
export const { settingsBlock } = await import('../server/live/prompts.ts')
const store = await import('../server/store.ts')
export const { fakeHerdr } = await import('./fake-herdr.ts')
export const G = await import('../server/live/engine/git.ts')
export type Said = import('../server/live/readers/hooks.ts').Said

// a git call that stalls may not be waited on until the test's own timeout takes the whole test away with no word on
// which step it was: this one stops at 30 s and names its command (run 42020185856, shard 1, on a runner six times
// slower than the same shard's rerun). A timeout on its own only says "ETIMEDOUT".
export const sh = (cmd: string, cwd: string) => {
  try {
    return execSync(cmd, { cwd, shell: '/bin/sh', encoding: 'utf8', timeout: 30_000 }).trim()
  } catch (e) {
    throw new Error(`\`${cmd}\` in ${cwd}: ${(e as Error).message.trim()}`, { cause: e })
  }
}

/**
 * Every test reads and writes a data folder of its own, and every world it makes keeps that same one: a test builds a
 * world again to see what a restart reads, and that must be what the world before it wrote. Bun does not stop a test
 * that timed out — it goes on running — and what it left must not reach into the folder the next test reads, which is
 * what made one timeout fail the tests after it (run 42020185856, shard 1). Whoever keeps files of its own takes the
 * folder when it is made (store.ts's `dir`), so even the leftovers of a test gone by write into its own folder. Each
 * one goes when this process ends, and test/tmp.ts sweeps any a killed run left (SHE-32).
 */
let base = tmp('test-home-base')
beforeEach(() => {
  base = tmp('test-home-base')
  process.env.SHEPHERDR_HOME = base
})

/** what a test writes itself goes into its own test's folder, whatever a later test points the process at */
export const writeJson = (name: string, value: unknown) => store.writeJson(name, value, base)

export function repo() {
  const dir = tmp('repo')
  sh('git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init', dir)
  return dir
}

/** boot: what herdr says once the agent is ready; any but working leaves its brief waiting to go in. queue: a message to
 *  an agent that is gone waits in the outbox as the real registry's does, its start going on behind it with nobody
 *  waiting on it, and a start that is refused is told (agents.ts unstarted); without it a send starts the agent first
 *  and the text goes in at once */
export function world(herdr = fakeHerdr(), o: { boot?: string; usage?: UsageLedger; queue?: boolean } = {}) {
  process.env.SHEPHERDR_HOME = base
  const started: { key: string; first?: string; cwd: string; system?: string; pane?: string; kind: string; model?: string; effort?: string }[] = []
  const status: Record<string, string> = {}
  const sent: { key: string; text: string }[] = []
  const records: Record<string, { kind: string; model?: string; started: number; finished?: boolean; sessionId?: string; logs: string[] }> = {}
  const panes: Record<string, string> = {}
  /** what waits to go in to an agent, as the real registry's outbox keeps it, and what went in (a brief's first words
   *  included), oldest first */
  const outbox: { key: string; text: string; at: number }[] = []
  const delivered: { key: string; text: string }[] = []
  /** work an agent started in the background that still runs: a subagent, or shells */
  const bg: Record<string, string | undefined> = {}
  /** what an agent reports of itself through its hooks */
  const said: Record<string, Said | undefined> = {}
  const routed: Record<string, boolean> = {}
  const agents = {
    routed: (key: string) => routed[key] ?? false,
    // every agent this world has started, by key (the real registry's records: a coordinator's model counts, models.maxAtOnce)
    records,
    ensure: async (s: { key: string; first?: string; cwd: string; kind: string; model?: string; pane?: () => Promise<string> }) => {
      // the real registry finds an agent that runs again, and starts nothing
      if (o.queue && status[s.key] && status[s.key] !== 'gone') return null
      const pane = await s.pane?.()
      if (pane) {
        panes[s.key] = pane
        herdr.agentPanes.add(pane)
      }
      started.push({ ...s, pane })
      // a real start keeps the session its CLI was handed, which its own CLI resumes (agents.ts launch)
      records[s.key] = {
        kind: s.kind,
        ...(s.model && s.model !== 'default' ? { model: s.model } : {}),
        started: Date.now(),
        sessionId: `${s.key}-session`,
        logs: [`/tmp/${s.key}.jsonl`],
      } as (typeof records)[string]
      status[s.key] = o.boot ?? 'working'
      if (o.boot) outbox.push({ key: s.key, text: s.first ?? '', at: Date.now() })
      return null
    },
    send: async (key: string, text: string, so?: { ensure?: () => Promise<unknown> }) => {
      sent.push({ key, text })
      const gone = !status[key] || status[key] === 'gone'
      if (gone && o.queue) {
        // as the real one: the words wait, the start behind them goes on, and a start that is refused is told
        outbox.push({ key, text, at: Date.now() })
        so?.ensure?.().then(
          () => agents.deliver(key),
          (e) => engine.startRefused(key, e),
        )
        return { waiting: true, item: {} }
      }
      // as the real ones: a task with no agent up starts it first, and the text goes in once it is there
      if (gone) await so?.ensure?.().catch(() => undefined)
      return { waiting: false, item: {} }
    },
    /** what waits goes in once its agent is up */
    deliver: async (key: string) => {
      if (status[key] && status[key] !== 'gone') brief(key)
    },
    /** the real registry's drop of what waits for chats that no longer need it */
    dropWaiting: (drop: (key: string) => boolean) => {
      const left = outbox.filter((x) => !drop(x.key))
      const n = outbox.length - left.length
      outbox.splice(0, outbox.length, ...left)
      return n
    },
    status: (key: string) => status[key] ?? 'gone',
    background: (key: string) => bg[key],
    said: (key: string) => said[key],
    record: (key: string) => records[key],
    info: (key: string) => (status[key] && status[key] !== 'gone' && panes[key] ? { pane_id: panes[key] } : undefined),
    waiting: (key: string) => outbox.filter((x) => x.key === key),
    finish: async (key: string) => {
      if (records[key]) records[key].finished = true
      status[key] = 'gone'
      if (panes[key]) await herdr.h.closePane(panes[key])
    },
    interrupt: async () => undefined,
    stopTurn: async (key: string) => void (status[key] === 'working' && stopped.push(key)),
    restart: async (s: { key: string; first?: string; cwd: string; kind: string; pane?: () => Promise<string> }, before?: () => Promise<string | void>) => {
      const first = await before?.()
      // as the real one does: the pane its new run goes in is opened while the run it takes over from still holds its
      // own (agents.ts restart, SHE-166), so herdr never closes the space in between
      const pane = await s.pane?.()
      await agents.finish(s.key)
      return agents.ensure({ ...s, ...(first ? { first } : {}), ...(pane ? { pane: async () => pane } : {}) })
    },
    // the record as it was before a start that failed (agents.ts restore): this stand-in writes only what started
    restore: (key: string, record: Record<string, unknown> | undefined) => {
      if (record) records[key] = record as never
    },
    forget: (key: string) => {
      delete records[key]
      forgot.push(key)
    },
    // the real registry's PERFS-12 pass: drop records no screen can reach, in one batch
    prune: (keep: (key: string) => boolean) => {
      let dropped = 0
      for (const key of Object.keys(records)) {
        if (keep(key)) continue
        delete records[key]
        forgot.push(key)
        dropped++
      }
      pruned.push(dropped)
      return dropped
    },
  }
  const pruned: number[] = []
  const forgot: string[] = []
  /** agents whose turn was interrupted before a restart */
  const stopped: string[] = []
  const posted: { key: string; id: string; question?: { kind: string; steps?: string[] }; card?: { text: string; restart?: boolean } }[] = []
  /** what the agent's chat holds: its last reply, an open card of Shepherdr's, its CLI's own question */
  const chat: { reply?: string; card?: 'plan' | 'ask'; cardTitle?: string; question?: boolean; unseen?: string[]; messages?: { who: string; text?: string; card?: object }[]; askedInTurn?: boolean } =
    { reply: 'Which name do you want?' }
  /** the cards a coordinator settled while granting an extra review round */
  const settled: { key: string; words: string }[] = []
  const chats = {
    post: (key: string, p: { id: string; question?: { kind: string } }) => posted.push({ key, ...p }),
    settleAsk: (key: string, words: string, match?: (q?: { title?: string }) => boolean) => {
      if (chat.card === 'ask' && (!match || match({ title: chat.cardTitle }))) chat.card = undefined
      else return false
      settled.push({ key, words })
      return true
    },
    lastReply: () => chat.reply,
    openQuestion: () => (chat.question ? { id: 'q', items: [{ question: 'Which one?', options: [], multiSelect: false }] } : undefined),
    openCard: () => chat.card,
    // what it waits on was asked in the turn running now, unless a test says it was an older card
    asksInTurn: () => chat.askedInTurn ?? true,
    openCardTitle: () => (chat.card ? chat.cardTitle : undefined),
    unseen: () => chat.unseen ?? [],
    menu: (key: string) => (status[key] === 'blocked' ? { title: 'Allow: rm -rf build' } : undefined),
    // no start of these agents ever stopped on a screen of its own (start.ts)
    startMenuUp: () => false,
    forget: (key: string) => forgot.push(`chat ${key}`),
    chat: () => ({ messages: chat.messages ?? [] }),
  }
  const places = new Places()
  const settings = new Settings()
  // no spacing between starts unless a test asks for one: every start Shepherdr makes by itself follows machine.startEvery
  // (engine.startGate), and its 2 minutes would hold the second task any test starts
  if (settings.pick('machine.startEvery', 'machine').from === 'default') settings.set('machine.startEvery', '0')
  const engine = new Engine(agents as never, chats as never, places, settings, herdr.h as never, o.usage)
  const news: string[] = []
  /** the place each news is for: a project's place id, as its coordinator's chat has it */
  const newsTo: string[] = []
  engine.on('news', (p, text) => (newsTo.push(p), news.push(text)))
  const cards: { task: string; status: string; sub: string }[] = []
  engine.on('card', (t, status, sub) => cards.push({ task: t.id, status, sub }))
  /** herdr says the agent's state changed */
  const agentIs = (key: string, st: string) => {
    status[key] = st
    engine.agentStatus(key)
  }
  /** what waits to go in to it goes in */
  const brief = (key: string) => {
    delivered.push(...outbox.filter((x) => x.key === key))
    outbox.splice(0, outbox.length, ...outbox.filter((x) => x.key !== key))
    engine.sent(key)
  }
  return {
    routed,
    agents,
    engine,
    places,
    settings,
    started,
    sent,
    posted,
    settled,
    status,
    records,
    news,
    newsTo,
    cards,
    agentIs,
    brief,
    herdr,
    chat,
    bg,
    forgot,
    pruned,
    said,
    stopped,
    outbox,
    delivered,
  }
}

export const until = async (f: () => boolean, ms = 8000) => {
  const t0 = Date.now()
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error('timed out')
    await Bun.sleep(20)
  }
}

/** a task whose agent has started in its worktree */
export async function started(w: ReturnType<typeof world>, dir: string, name: string, title = 'Say hello', desc = 'Add hello.txt. Merge when done.') {
  const p = await w.places.add(dir, name)
  const t = w.engine.add({ project: p.name, title, desc, by: 'test' })
  await until(() => w.started.some((s) => s.key === `${t.id}/Agent`))
  return { p, t, key: `${t.id}/Agent` }
}
