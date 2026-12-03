// A message to a parked agent (SHE-72) whose model is full, through the real wiring: a real LiveSource, its real outbox,
// its real events (agents.ts unstarted → engine.startRefused) and the engine's own passes; only the agents' status and
// start, and the CLI's prompt, are stood in for (no herdr, no CLI run). The task waits Queued with its words kept, says
// so in its chat and the log, starts again in turn once its model has room, and a refusal for another reason is said.
// A coordinator's own start (a parked one with a full model) has a wait of its own, and is checked here too.
import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmp } from './tmp.ts'
import type { TaskRec } from '../server/live/engine/engine.ts'

process.env.SHEPHERDR_HOME = tmp('source-parked-wait')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { Agents } = await import('../server/live/agents.ts')
const { herdr } = await import('../server/live/herdr.ts')

const until = async (f: () => boolean, ms = 8000) => {
  const t0 = Date.now()
  while (!f()) {
    if (Date.now() - t0 > ms) throw new Error('timed out')
    await Bun.sleep(20)
  }
}

/** one model of each chat CLI, with the key its runs are counted under (models.maxAtOnce names it) */
const KINDS = [
  { kind: 'claude', model: 'claude-opus-5-5', key: 'claude/claude-opus-5-5' },
  { kind: 'codex', model: 'gpt-5.5', key: 'codex/gpt-5.5' },
  { kind: 'pi', model: 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold', key: 'pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold' },
  { kind: 'opencode', model: 'opencode-go/beam-contributor', key: 'opencode.opencode-go/beam-contributor' },
  { kind: 'agy', model: 'gemini-4-hydrogen', key: 'agy/gemini-4-hydrogen' },
] as const
type Kind = (typeof KINDS)[number]

const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'

const src = new LiveSource()
src.settings.set('machine.startEvery', '0', 'machine')
afterAll(() => src.stop())

/** the agents this source started, in order */
let starts: string[] = []
/** what went in to an agent: the CLI's prompt, by chat key */
let prompts: { key: string; text: string }[] = []
/** the keys the test says are working, and idle (a status the real herdr would report) */
let working = new Set<string>()
let idle = new Set<string>()
/** an error the next starts throw (the test says) */
let refuse: string | undefined
const realStatus = src.agents.status.bind(src.agents)
const spies: { mockRestore(): void }[] = []
let errors: string[] = []
let n = 0

beforeEach(() => {
  starts = []
  prompts = []
  working = new Set()
  idle = new Set()
  refuse = undefined
  errors = []
  src.engine.installed = () => true
  src.engine.tasks.length = 0
  src.agents.outbox = []
  for (const k of Object.keys(src.agents.records)) delete src.agents.records[k]
  src.settings.set('models.maxAtOnce', 'off', 'all')
  src.settings.set('models.maxAtOnce', 'off', 'machine')
  src.agents.reachable = true
  src.agents.status = ((k: string) => (working.has(k) ? 'working' : idle.has(k) ? 'idle' : realStatus(k))) as never
  src.agents.ensure = (async (spec: { key: string; kind: string; model?: string }) => {
    if (refuse) throw new Error(refuse)
    starts.push(spec.key)
    const r = src.agents.records[spec.key]
    src.agents.records[spec.key] = { ...r, key: spec.key, name: spec.key, kind: spec.kind, model: spec.model, logs: [], started: Date.now(), finished: false, parked: undefined } as never
    working.add(spec.key)
    return null
  }) as never
  spies.push(
    spyOn(src.agents, 'refresh').mockResolvedValue(undefined as never),
    spyOn(herdr, 'prompt').mockImplementation((async (name: string, text: string) => {
      prompts.push({ key: Object.values(src.agents.records).find((r) => r.name === name)?.key ?? name, text })
    }) as never),
    spyOn(console, 'error').mockImplementation(((...a: unknown[]) => void errors.push(a.join(' '))) as never),
    spyOn(console, 'info').mockImplementation((() => undefined) as never),
  )
})

afterEach(() => {
  while (spies.length) spies.pop()?.mockRestore()
})

/** a task of its own space with its worktree, its agent closed by the idle sweep: finished and parked, on this model */
async function parkedTask(name: string, h: Kind, o: { running?: boolean } = {}) {
  const dir = tmp(`spw-${name}`)
  execSync(REPO, { cwd: dir, shell: '/bin/sh' })
  const p = await src.places.add(dir, `${name}-${++n}`)
  const t = {
    id: `SPW-${n}`,
    n,
    project: placeId.space(p.name),
    title: name,
    desc: `Add ${name}.txt.`,
    by: 'test',
    created: Date.now(),
    updated: Date.now(),
    worktree: dir,
    branch: `work/${n}-${name}`,
    base: 'main',
    agent: { kind: h.kind, model: h.model },
  } as TaskRec
  src.engine.tasks.push(t)
  const key = `${t.id}/Agent`
  src.agents.records[key] = {
    key,
    name: Agents.nameFor(key),
    kind: h.kind,
    model: h.model,
    cwd: dir,
    workspace: name,
    started: Date.now() - 3_600_000,
    logs: [],
    sessionId: `${key}-sess`,
    ...(o.running ? {} : { finished: true, parked: Date.now() }),
  } as never
  if (o.running) working.add(key)
  return { t, key }
}
type Parked = Awaited<ReturnType<typeof parkedTask>>

const cap = (entries: string) => expect(src.settings.set('models.maxAtOnce', entries, 'machine').ok).toBe(true)
const cards = (key: string) => src.chats.chat(key).messages.flatMap((m) => (m.card ? [m.card.text] : []))
const heard = (key: string) => prompts.filter((p) => p.key === key).map((p) => p.text)
/** the task's run of its model ends: its task is done, its agent idle */
const ends = (x: Parked) => {
  x.t.merged = true
  x.t.doneAt = Date.now()
  working.delete(x.key)
  idle.add(x.key)
}

for (const h of KINDS) {
  describe(`${h.kind}: through the real outbox and events`, () => {
    test('a message to a parked agent whose model is full waits Queued with its words kept, says so once, and starts in turn', async () => {
      cap(`${h.key}=1`)
      const busy = await parkedTask('busy', h, { running: true })
      const a = await parkedTask('park-a', h)
      const b = await parkedTask('park-b', h)
      // the coordinator's tell, and your own words (no screen id), each to a parked agent: both refused, in the log and not in silence
      await src.engine.tell(a.t.id, 'first for a')
      await (src as unknown as { send(key: string, text: string, files: string[]): Promise<unknown> }).send(b.key, 'your words for b', [])
      await until(() => src.engine.statusOf(a.t) === 'queued' && src.engine.statusOf(b.t) === 'queued')
      for (const x of [a, b]) {
        expect(src.engine.subOf(x.t)).toMatch(/^Waiting for a free slot of its model: .+ 1\/1$/)
        expect(cards(x.key).filter((c) => c.startsWith('Waiting for a free slot of its model: '))).toHaveLength(1)
        expect(errors.some((e) => e.includes(`${x.key}'s agent didn't start for what waits for it: Not started: `))).toBe(true)
      }
      // what waits is in the real outbox, in order, and no run of its model's was made of it
      expect(src.agents.waiting(a.key).map((o) => o.text)).toEqual(['first for a'])
      expect(
        src.agents
          .waiting(b.key)
          .map((o) => o.text)
          .join(''),
      ).toContain('your words for b')
      expect(src.engine.runs().filter((r) => r.key === h.key)).toHaveLength(1)
      expect(src.engine.working()).toBe(1)
      // asked again while it waits (news for it): still one card, nothing starts
      await src.agents.send(a.key, 'news', { ensure: (src as unknown as { starter(key: string): () => Promise<unknown> }).starter(a.key) })
      expect(cards(a.key).filter((c) => c.startsWith('Waiting for a free slot of its model: '))).toHaveLength(1)
      expect(starts).toEqual([])
      // the model frees: the one that waited longest starts, with its words in order, the other waits on
      ends(busy)
      src.engine.release()
      await until(() => starts.length === 1)
      expect(starts).toEqual([a.key])
      await until(() => heard(a.key).length === 2)
      expect(heard(a.key)).toEqual(['first for a', 'news'])
      expect(src.engine.statusOf(b.t)).toBe('queued')
      ends(a)
      src.engine.release()
      await until(() => starts.length === 2)
      expect(starts).toEqual([a.key, b.key])
      await until(() => heard(b.key).length === 1)
      expect(heard(b.key)[0]).toContain('your words for b')
      expect(src.agents.waiting(a.key)).toEqual([])
    })

    test('a start that fails is said in the log, the chat and on the task, never as a task at work', async () => {
      const a = await parkedTask('fails-a', h)
      refuse = 'herdr is not answering'
      await src.engine.tell(a.t.id, 'carry on')
      await until(() => a.t.trouble !== undefined)
      expect(errors.some((e) => e.includes(`${a.key}'s agent didn't start for what waits for it: herdr is not answering`))).toBe(true)
      expect(a.t.trouble).toContain("couldn't start: herdr is not answering")
      expect(src.engine.statusOf(a.t)).toBe('need')
      expect(cards(a.key).filter((c) => c.includes("couldn't start: herdr is not answering"))).toHaveLength(1)
      // its words wait for the human's next try: nothing starts it by itself
      expect(src.agents.waiting(a.key)).toHaveLength(1)
      src.engine.wakeWaiting()
      expect(starts).toEqual([])
    })

    test('a parked coordinator whose model is full waits for room in its space, its words kept, and starts once it has some', async () => {
      const dir = tmp(`spw-coord-${h.kind}`)
      execSync(REPO, { cwd: dir, shell: '/bin/sh' })
      const p = await src.places.add(dir, `coord-${h.kind}-${++n}`)
      const id = placeId.space(p.name)
      cap(`${h.key}=1`)
      // another coordinator's agent works on the model
      const busy = `p:busy:${h.kind}`
      src.agents.records[busy] = { key: busy, name: busy, kind: h.kind, model: h.model, logs: [], started: Date.now() } as never
      working.add(busy)
      src.agents.records[id] = { key: id, name: 'coord', kind: h.kind, model: h.model, logs: [], started: Date.now() - 3_600_000, sessionId: 'c-sess', finished: true, parked: Date.now() } as never
      await src.agents.send(id, 'news for the coordinator', { ensure: (src as unknown as { starter(key: string): () => Promise<unknown> }).starter(id) })
      // refused with a card of its own, the wait kept, the words in the outbox, and nothing at work in its name
      expect(cards(id).filter((c) => c.includes('It starts once one has room'))).toHaveLength(1)
      expect((src as unknown as { capWaits: Map<string, unknown> }).capWaits.has(id)).toBe(true)
      expect(src.agents.waiting(id)).toHaveLength(1)
      expect(starts).toEqual([])
      working.delete(busy)
      await src.watchReturns()
      await until(() => starts.includes(id))
      await until(() => heard(id).length === 1)
      expect(heard(id)[0]).toContain('news for the coordinator')
    })
  })
}

describe('a model that is blocked', () => {
  test('is no wait: a parked agent shows why it did not start, and its words stay', async () => {
    cap(`${KINDS[0].key}=0`)
    const a = await parkedTask('blocked-a', KINDS[0])
    await src.engine.tell(a.t.id, 'carry on')
    await until(() => a.t.trouble !== undefined)
    expect(a.t.trouble).toMatch(/couldn't start: Not started: .+ is blocked \(0 allowed\)/)
    expect(src.engine.statusOf(a.t)).toBe('need')
    expect(src.agents.waiting(a.key)).toHaveLength(1)
    expect(starts).toEqual([])
  })
})
