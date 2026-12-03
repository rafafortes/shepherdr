// The advisor: a question a task or a coordinator opens for the human goes to another model, when the human asks (Ask
// the advisor on its card) or by itself once it waited (Settings → Agents → Advisor → Answers for you after). A real
// LiveSource, a herdr socket that isn't there, what an agent is sent caught at the one place it goes, and the advisor's
// run stubbed at the one place it runs: no CLI is run, and no model is asked anything.
import { afterAll, afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('advisor')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { adviceArgs, advisorPrompt, parseAdvice, runAdvisor } = await import('../server/live/advisor.ts')
const { keyOf } = await import('../server/live/models-summary.ts')
const { readerFor } = await import('../server/live/readers/index.ts')
const { hidden, stripHidden } = await import('../server/live/agents.ts')
const { fromAgentLine } = await import('../server/live/chatlines.ts')
const { providerOfKey: providerOf } = await import('../shared/model-caps.ts')

const src = new LiveSource()
afterAll(() => src.stop())
// one space that stays, so that a test taking its own away never leaves the list empty (the store keeps a copy of an empty one)
const anchor = tmp('advisor-anchor')
execSync(`git init -q -b main ${anchor}`)
await src.places.add(anchor, 'adv-anchor')
/** the session-only deny rules that keep agy's bypass from freeing worktree writes, URL and MCP tools (SHE-202) */
const REVIEW_SETTINGS = '{"permissions":{"deny":["write_file(.)","read_url(*)","execute_url(*)","download_url(*)","mcp(*)"]}}'
const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'

/** what the advisor was run with, and what it answers next (one per run) */
const runs: { kind: string; model?: string; prompt: string; cwd: string }[] = []
let replies: { ok: boolean; out: string }[] = []
/** what each agent was sent */
let sent: { key: string; text: string }[] = []
let alerts: { title: string; body: string }[] = []
const json = (o: object) => ({ ok: true, out: `I read the code.\n${JSON.stringify(o)}` })

beforeEach(() => {
  runs.length = 0
  replies = []
  sent = []
  alerts = []
  src.engine.installed = () => true
  src.runAdvisor = (async (h: { kind: string; model?: string }, prompt: string, cwd: string) => {
    runs.push({ kind: h.kind, model: h.model, prompt, cwd })
    return replies.shift() ?? { ok: false, out: 'nothing to say' }
  }) as never
  src.agents.send = (async (key: string, text: string) => {
    sent.push({ key, text })
    return {}
  }) as never
  src.alert = ((a: { title: string; body: string }) => alerts.push(a)) as never
})

/** a space with the advisor set (pi, its backup Codex), and a task of it started as a real one is */
async function world(name: string) {
  const dir = tmp('advisor-repo')
  execSync(REPO, { cwd: dir, shell: '/bin/sh' })
  const p = await src.places.add(dir, name)
  for (const [k, v] of [
    ['advisor.agent', 'pi'],
    ['advisor.model', 'opencode-go/deepseek-v4.1-flash'],
    ['advisor.fallback', 'Codex'],
  ])
    expect(src.settings.set(k, v, { space: p.name }).ok).toBe(true)
  const id = `ADV-${Math.random().toString(36).slice(2, 6)}`
  src.engine.tasks.push({
    id,
    n: 1,
    project: placeId.space(p.name),
    base: 'main',
    branch: 'main',
    worktree: dir,
    title: 'Pick a store',
    desc: 'Keep the outbox somewhere.',
    by: 'test',
    created: Date.now(),
    updated: Date.now() - 60 * 60_000,
    told: 'work',
  } as never)
  const key = `${id}/Agent`
  src.agents.records[key] = { key, name: id, kind: 'pi', cwd: dir, workspace: p.name, logs: [], started: Date.now() } as never
  const done = () => {
    for (const k of ['advisor.agent', 'advisor.model', 'advisor.fallback', 'advisor.after']) src.settings.set(k, null, { space: p.name })
    // the world goes: every look at the needs walks every task and space still there, so a long file slows down with each one left
    src.engine.tasks.splice(
      src.engine.tasks.findIndex((t) => t.id === id),
      1,
    )
    src.places.remove(p.name)
  }
  return { p, id, key, dir, coord: placeId.space(p.name), done }
}

/** a choice card the agent asked (shepherdr ask), or a plan it waits on */
function card(key: string, id: string, title: string, labels: string[], kind: 'Form' | 'Plan' = 'Form', at?: number) {
  src.chats.post(key, { id, ...(at !== undefined ? { at } : {}), question: { id, title, kind, choices: labels.map((label) => ({ label })), to: key } } as never)
}

/** what one chat's agent was sent (its coordinator also hears the news of its tasks) */
const to = (key: string) => sent.filter((s) => s.key === key).map((s) => s.text)
const cards = (key: string) =>
  src.chats
    .chat(key)
    .messages.filter((m) => m.card)
    .map((m) => m.card!.text)
const advice = (key: string) => src.chats.chat(key).messages.find((m) => m.question?.id.startsWith('advice:'))?.question

describe('what the advisor is asked, and how it answers', () => {
  test('its prompt names what only the human decides, the question and its options, and the one line it ends with', () => {
    const p = advisorPrompt({
      question: { kind: 'choice', title: 'Which store?', choices: [{ label: 'SQLite', description: 'a file' }, { label: 'Postgres' }] },
      asker: "POL-1's agent",
      brief: 'Keep the outbox.',
      chat: 'agent: which store?',
      folder: '/w',
      human: 'Rafael',
    })
    expect(p).toContain("POL-1's agent is waiting for Rafael's answer")
    expect(p).toContain('read only')
    expect(p).toContain('force-pushing')
    expect(p).toContain('1. SQLite — a file\n2. Postgres')
    expect(p).toContain('"choice": the number of the option you pick')
  })

  test('each CLI runs read only, with no session and no MCP servers', () => {
    expect(adviceArgs({ kind: 'pi', model: 'm' }, 'Q')!.cmd).toEqual(['pi', '-p', '--no-session', '--no-mcp', '--no-skills', '--tools', 'read,grep,find,ls', '--model', 'm', 'Q'])
    const claude = adviceArgs({ kind: 'claude' }, 'Q')!
    expect(claude.cmd).toEqual(expect.arrayContaining(['--allowedTools', 'Read,Grep,Glob', '--no-session-persistence', '--strict-mcp-config']))
    expect(claude.stdin).toBe('Q')
    expect(adviceArgs({ kind: 'codex' }, 'Q')!.cmd).toEqual(expect.arrayContaining(['--sandbox', 'read-only']))
    // OpenCode: its plan agent, read only; its model and effort as one id; the question as the last word
    expect(adviceArgs({ kind: 'opencode', model: 'opencode/minimax-m3.1-flash-free', effort: 'high' }, 'Q')!.cmd).toEqual([
      'opencode',
      'run',
      '--standalone',
      '--agent',
      'plan',
      '--title',
      'shepherdr-advisor',
      '-m',
      'opencode/minimax-m3.1-flash-free#high',
      'Q',
    ])
    expect(adviceArgs({ kind: 'opencode', model: 'default', effort: 'default' }, 'Q')!.cmd).toEqual(['opencode', 'run', '--standalone', '--agent', 'plan', '--title', 'shepherdr-advisor', 'Q'])
    expect(adviceArgs({ kind: 'opencode' }, 'Q')!.stdin).toBeUndefined()
    expect(adviceArgs({ kind: 'gemini' }, 'Q')).toBeUndefined()
    expect(adviceArgs({ kind: 'agy' }, 'Q')?.cmd).toEqual(['agy', '-p', 'Q', '--output-format', 'json', '--mode', 'plan', '--dangerously-skip-permissions', '--settings', REVIEW_SETTINGS])
  })

  test('each of the five CLIs holds its advisor read only, by its own permission flags', () => {
    const args = (kind: string) => {
      const a = adviceArgs({ kind }, 'Q')
      if (!a) throw new Error(`no advisor run for ${kind}`)
      return a.cmd
    }
    const after = (a: string[], flag: string) => a[a.indexOf(flag) + 1] ?? ''
    // Claude: reading tools allowed, every writing tool refused, no session or person's MCP
    const claude = args('claude')
    expect(claude).toContain('--allowedTools')
    expect(after(claude, '--allowedTools')).toBe('Read,Grep,Glob')
    expect(claude).toContain('--disallowedTools')
    expect(after(claude, '--disallowedTools')).toContain('Write')
    expect(claude).toContain('--strict-mcp-config')
    // Codex: its read-only sandbox
    expect(args('codex')).toEqual(expect.arrayContaining(['--sandbox', 'read-only']))
    // pi: a read-tool allowlist, no bash, no edit, no MCP
    const pi = args('pi')
    expect(after(pi, '--tools')).toBe('read,grep,find,ls')
    expect(pi).toContain('--no-mcp')
    expect(pi.join(' ')).not.toContain('bash')
    // OpenCode: its plan agent (the session's permissions deny edits)
    expect(args('opencode')).toContain('plan')
    // agy: its plan prefix, the permission bypass for read-only commands, and session deny rules for write tools
    const agy = args('agy')
    expect(after(agy, '--mode')).toBe('plan')
    expect(agy).toContain('--dangerously-skip-permissions')
    expect(after(agy, '--settings')).toBe(REVIEW_SETTINGS)
  })

  test('its last line of JSON is its answer: a pick in range, several, its own words, or the human', () => {
    const q = { kind: 'choice' as const, title: 'Which?', choices: [{ label: 'A' }, { label: 'B' }] }
    expect(parseAdvice('thinking {"x":1}\n{"decide":"advisor","choice":2,"why":"B is simpler","sure":true}', q)).toEqual({ choice: 1, why: 'B is simpler' })
    expect(parseAdvice('{"decide":"advisor","choice":3,"why":"?","sure":true}', q)).toBeUndefined()
    expect(parseAdvice('{"decide":"advisor","choice":1,"why":"maybe","sure":false}', q)).toEqual({ why: 'maybe', human: 'maybe' })
    expect(parseAdvice('{"decide":"human","why":"it deletes a branch","sure":true}', q)).toEqual({ why: 'it deletes a branch', human: 'it deletes a branch' })
    expect(parseAdvice('{"decide":"advisor","choices":[1,2],"why":"both","sure":true}', { ...q, multi: true })).toEqual({ choice: 0, choices: [0, 1], why: 'both' })
    expect(parseAdvice('{"decide":"advisor","reply":"Use SQLite.","why":"small","sure":true}', { kind: 'words', title: 'Which store?' })).toEqual({ reply: 'Use SQLite.', why: 'small' })
    expect(parseAdvice('no json at all', q)).toBeUndefined()
    // braces that are no JSON are passed over for the last object that is
    expect(parseAdvice('{"decide":"advisor","choice":1,"why":"first","sure":true} then {not json}', q)).toEqual({ choice: 0, why: 'first' })
  })

  test('its own words on a question that takes them: with no pick, a null one, or the slot after the options', () => {
    const q = { kind: 'choice' as const, title: 'What do I record?', choices: [{ label: 'Both' }, { label: 'Aldo only' }, { label: 'Leave it' }], other: true }
    const words = { other: 'Record Aldo now; keep Marisa open until her card is confirmed.', why: 'Only one is proven.', choice: 3 }
    expect(parseAdvice('{"decide":"advisor","other":"Record Aldo now; keep Marisa open until her card is confirmed.","why":"Only one is proven.","sure":true}', q)).toEqual(words)
    expect(parseAdvice('{"decide":"advisor","choice":null,"other":"Record Aldo now; keep Marisa open until her card is confirmed.","why":"Only one is proven.","sure":true}', q)).toEqual(words)
    expect(parseAdvice('{"decide":"advisor","choice":4,"other":"Record Aldo now; keep Marisa open until her card is confirmed.","why":"Only one is proven.","sure":true}', q)).toEqual(words)
    // a number written as JSON words is still a pick
    expect(parseAdvice('{"decide":"advisor","choice":"2","why":"Aldo is proven.","sure":true}', q)).toEqual({ choice: 1, why: 'Aldo is proven.' })
    // words where the question takes none: no answer
    expect(parseAdvice('{"decide":"advisor","choice":null,"other":"x","why":"y","sure":true}', { ...q, other: false })).toBeUndefined()
  })
})

describe('on the human’s word', () => {
  test('Ask the advisor on a card: it answers at once, as the human would, and the chat says it was the advisor', async () => {
    const w = await world('adv-manual')
    try {
      card(w.key, 'ask:m1', 'Which store for the outbox?', ['SQLite', 'Postgres'])
      // the card offers the advisor, where one is set
      expect(src.chat(w.key)!.messages.find((m) => m.question?.id === 'ask:m1')!.question!.advise).toBe(true)
      replies = [json({ decide: 'advisor', choice: 1, why: 'One file, no server: enough for an outbox.', sure: true })]
      expect(await src.act({ type: 'advise', chat: w.key, question: 'ask:m1' })).toEqual({ ok: true })
      // run where the work is, on the space's advisor, read only
      expect(runs.map((r) => [r.kind, r.model, r.cwd])).toEqual([['pi', 'opencode-go/deepseek-v4.1-flash', w.dir]])
      expect(runs[0].prompt).toContain('Which store for the outbox?')
      expect(runs[0].prompt).toContain('Keep the outbox somewhere.')
      // no waiting for its two minutes, and no suggestion to send: the answer goes in now, named as the advisor's
      expect(to(w.key)).toHaveLength(1)
      expect(to(w.key)[0]).toContain('from="The advisor"')
      expect(to(w.key)[0]).toContain('SQLite')
      expect(src.chats.log(w.key).answers['ask:m1']).toBe(0)
      expect(cards(w.key).at(-1)).toContain('The advisor answered as you asked: “SQLite”. One file, no server')
      // the human asked and is looking: no alert
      expect(alerts).toEqual([])
      expect(advice(w.key)).toBeUndefined()
    } finally {
      w.done()
    }
  })

  test('Ask the advisor with a note: the note goes to the advisor, and wins over its own reading', async () => {
    const w = await world('adv-note')
    try {
      card(w.key, 'ask:n1', 'Which store for the outbox?', ['SQLite', 'Postgres'])
      replies = [json({ decide: 'advisor', choice: 2, why: 'You asked for one the other services share.', sure: true })]
      expect(await src.act({ type: 'advise', chat: w.key, question: 'ask:n1', note: '  It has to be shared with the billing service.  ' })).toEqual({ ok: true })
      expect(runs[0].prompt).toContain('with this note for you; where it and your own reading differ, the note wins:\nIt has to be shared with the billing service.')
      expect(to(w.key)[0]).toContain('Postgres')
      // none, or only blanks: no note in the prompt
      card(w.key, 'ask:n2', 'Which queue?', ['Redis', 'SQS'])
      replies = [json({ decide: 'advisor', choice: 1, why: 'Simple.', sure: true })]
      await src.act({ type: 'advise', chat: w.key, question: 'ask:n2', note: '   ' })
      expect(runs[1].prompt).not.toContain('note for you')
    } finally {
      w.done()
    }
  })

  test('its suggestion is the human’s to send: never advised itself, never sent by itself, however long it waits', async () => {
    const w = await world('adv-suggestion')
    try {
      card(w.key, 'plan:s1', 'Plan: split the store', ['Approve', 'Change it'], 'Plan')
      replies = [json({ decide: 'advisor', choice: 1, why: 'Sound.', sure: true })]
      await src.advise(w.key, 'plan:s1')
      const a = advice(w.key)!
      expect(src.chat(w.key)!.messages.find((m) => m.question?.id === a.id)!.question!.advise).toBeUndefined()
      replies = [json({ decide: 'advisor', choice: 1, why: 'Send it.', sure: true })]
      await src.watchAdvice(Date.now() + 3_600_000)
      expect(runs).toHaveLength(1)
      expect(to(w.key)).toEqual([])
    } finally {
      w.done()
    }
  })

  test("the space's copy of a task's question offers the advisor too: its cards and its plain question", async () => {
    const w = await world('adv-copies')
    try {
      const t = src.engine.task(w.id)!
      const settle = (src.engine as unknown as { settle(t: unknown): void }).settle.bind(src.engine)
      card(w.key, 'ask:c1', 'Which store?', ['SQLite', 'Postgres'])
      settle(t)
      const copy = () => src.chat(w.coord)!.messages.findLast((m) => m.card?.task === w.id && m.card.ask)?.card?.ask
      expect(copy()?.questions?.map((q) => [q.id, q.advise])).toEqual([['ask:c1', true]])
      // answered, the copy offers nothing more
      replies = [json({ decide: 'advisor', choice: 1, why: 'Small.', sure: true })]
      await src.act({ type: 'advise', chat: w.key, question: 'ask:c1' })
      expect(copy()?.questions?.[0].advise).toBeUndefined()
    } finally {
      w.done()
    }
  })

  test("a plan's suggestion: Send it answers the plan in the human's name, I'll answer myself leaves it", async () => {
    const w = await world('adv-plan-send')
    try {
      card(w.key, 'plan:d1', 'Plan: retry the sync', ['Approve', 'Change it'], 'Plan')
      replies = [json({ decide: 'advisor', choice: 1, why: 'Sound.', sure: true })]
      await src.advise(w.key, 'plan:d1')
      expect(to(w.key)).toEqual([])
      const a = advice(w.key)!
      expect(a.title).toBe('The advisor suggests: “Approve”')
      expect(a.choices.map((c) => c.label)).toEqual(['Send it', "I'll answer myself"])
      expect(await src.act({ type: 'answer', chat: w.key, question: a.id, choice: 0 })).toEqual({ ok: true })
      expect(to(w.key)).toHaveLength(1)
      expect(to(w.key)[0]).toContain(`from="${src.user}"`)
      expect(src.chats.log(w.key).answers['plan:d1']).toBe(0)
      // another plan, its suggestion declined: nothing goes in, the plan still waits
      card(w.key, 'plan:d2', 'Plan: drop the cache', ['Approve', 'Change it'], 'Plan')
      replies = [json({ decide: 'advisor', choice: 1, why: 'Fine.', sure: true })]
      await src.advise(w.key, 'plan:d2')
      const b = src.chats.chat(w.key).messages.findLast((m) => m.question?.id.startsWith('advice:'))!.question!
      await src.act({ type: 'answer', chat: w.key, question: b.id, choice: 1 })
      expect(to(w.key)).toHaveLength(1)
      expect(src.chats.log(w.key).answers['plan:d2']).toBeUndefined()
    } finally {
      w.done()
    }
  })

  test('a plan only ever gets a suggestion, and a permission is never the advisor’s', async () => {
    const w = await world('adv-plan')
    try {
      card(w.key, 'plan:p1', 'Plan: rewrite the store', ['Approve', 'Change it'], 'Plan')
      // never by itself, however long it waited
      await src.watchAdvice(Date.now() + 3_600_000)
      expect(runs).toEqual([])
      replies = [json({ decide: 'advisor', choice: 1, why: 'Sound.', sure: true })]
      expect(await src.advise(w.key, 'plan:p1')).toEqual({ ok: true })
      expect(to(w.key)).toEqual([])
      expect(advice(w.key)!.title).toContain('Approve')
      // a terminal's menu (a permission): not offered, not taken
      card(w.key, 'menu:x', 'Allow rm -rf?', ['Yes', 'No'])
      expect((await src.advise(w.key, 'menu:x')).ok).toBe(false)
    } finally {
      w.done()
    }
  })
})

describe('by itself, once a question waited', () => {
  test('after its wait a sure answer goes to the agent, the chat says it was the advisor, and an alert goes out', async () => {
    const w = await world('adv-auto')
    try {
      card(w.key, 'ask:a1', 'Which store for the outbox?', ['SQLite', 'Postgres'])
      replies = [json({ decide: 'advisor', choice: 1, why: 'Enough for an outbox.', sure: true })]
      // not before its wait (2 minutes unless set)
      await src.watchAdvice(Date.now() + 60_000)
      expect(runs).toEqual([])
      await src.watchAdvice(Date.now() + 3 * 60_000)
      expect(runs).toHaveLength(1)
      expect(to(w.key)).toHaveLength(1)
      expect(to(w.key)[0]).toContain('from="The advisor"')
      expect(to(w.key)[0]).toContain('SQLite')
      expect(cards(w.key).at(-1)).toContain("The advisor answered for you, as you didn't: “SQLite”. Enough for an outbox.")
      expect(alerts.map((a) => a.title)).toEqual([`The advisor answered ${w.id}`])
      // once: never asked again about it
      await src.watchAdvice(Date.now() + 10 * 60_000)
      expect(runs).toHaveLength(1)
    } finally {
      w.done()
    }
  })

  test('two cards open: the answer to one (the advisor’s or the human’s) leaves the other waiting', async () => {
    const w = await world('adv-two')
    try {
      card(w.key, 'ask:t1', 'Who redraws the art?', ['A follow-up task', 'This task'])
      card(w.key, 'ask:t2', 'What do I record for the voices?', ['Both', 'Aldo only'])
      replies = [json({ decide: 'advisor', choice: 1, why: 'Its own task.', sure: true })]
      await src.watchAdvice(Date.now() + 3 * 60_000)
      expect(src.chats.log(w.key).answers['ask:t1']).toBe(0)
      // the other card still waits for its own answer, where the human sees it
      expect(src.chats.log(w.key).answers['ask:t2']).toBeUndefined()
      expect(
        src
          .snapshot()
          .needs.filter((n) => n.chat === w.key)
          .map((n) => n.question?.id),
      ).toEqual(['ask:t2'])
      // the human's own pick on it answers it, and nothing else
      card(w.key, 'ask:t3', 'And the README?', ['Now', 'Later'])
      expect(await src.act({ type: 'answer', chat: w.key, question: 'ask:t2', choice: 0 })).toEqual({ ok: true })
      expect(src.chats.log(w.key).answers['ask:t3']).toBeUndefined()
      // a message typed answers what is still open
      await src.act({ type: 'send', chat: w.key, text: 'Later is fine.' })
      expect(src.chats.log(w.key).answers['ask:t3']).toBe(-1)
    } finally {
      w.done()
    }
  })

  test('its wait is a setting: off, it never goes by itself', async () => {
    const w = await world('adv-off')
    try {
      expect(src.settings.set('advisor.after', 'off', { space: w.p.name }).ok).toBe(true)
      card(w.key, 'ask:o1', 'Which?', ['A', 'B'])
      await src.watchAdvice(Date.now() + 3_600_000)
      expect(runs).toEqual([])
    } finally {
      w.done()
    }
  })

  test('unsure, or the human’s to decide: a card says so, and nothing is sent', async () => {
    const w = await world('adv-human')
    try {
      card(w.key, 'ask:h1', 'Delete the old branch?', ['Yes', 'No'])
      replies = [json({ decide: 'human', why: 'Deleting a branch is yours to decide.', sure: true })]
      await src.watchAdvice(Date.now() + 3 * 60_000)
      expect(to(w.key)).toEqual([])
      expect(cards(w.key).at(-1)).toContain('The advisor leaves this to you: Deleting a branch is yours to decide.')
      // its note closes nothing: the question still waits, in the task's chat and on its needs-you card
      expect(
        src
          .snapshot()
          .needs.filter((n) => n.chat === w.key)
          .map((n) => n.question?.id),
      ).toEqual(['ask:h1'])
      // and the space's chat, where that card shows, has the note too
      const note = src.chats.chat(w.coord).messages.findLast((m) => m.card)!.card!
      expect(note).toMatchObject({ aside: true, task: w.id, text: 'The advisor leaves this to you: Deleting a branch is yours to decide. (pi (opencode-go/deepseek-v4.1-flash))' })
    } finally {
      w.done()
    }
  })

  test('the advisor can’t answer: its backup does', async () => {
    const w = await world('adv-backup')
    try {
      card(w.key, 'ask:b1', 'Which?', ['A', 'B'])
      replies = [{ ok: false, out: '402 Insufficient account funds' }, json({ decide: 'advisor', choice: 2, why: 'B fits.', sure: true })]
      await src.watchAdvice(Date.now() + 3 * 60_000)
      expect(runs.map((r) => r.kind)).toEqual(['pi', 'codex'])
      expect(to(w.key)[0]).toContain('from="The advisor"')
      expect(cards(w.key).at(-1)).toContain('(Codex')
    } finally {
      w.done()
    }
  })

  test('a chain of advisor backups: each answers in turn where the ones before it can’t; one that is off is passed over', async () => {
    const w = await world('adv-chain')
    try {
      for (const [k, v] of [
        ['advisor.fallback2', 'off'],
        ['advisor.fallback3', 'claude'],
        ['advisor.fallback3Model', 'Haiku 5.5'],
      ])
        expect(src.settings.set(k, v, { space: w.p.name }).ok).toBe(true)
      card(w.key, 'ask:c1', 'Which?', ['A', 'B'])
      replies = [{ ok: false, out: '402 Insufficient account funds' }, { ok: false, out: 'Not logged in' }, json({ decide: 'advisor', choice: 1, why: 'A fits.', sure: true })]
      await src.advise(w.key, 'ask:c1')
      expect(runs.map((r) => [r.kind, r.model])).toEqual([
        ['pi', 'opencode-go/deepseek-v4.1-flash'],
        ['codex', undefined],
        ['claude', 'claude-haiku-5-5'],
      ])
      expect(cards(w.key).at(-1)).toContain('(Claude Code')
      // none of them answers: the human hears it once
      card(w.key, 'ask:c2', 'Which now?', ['A', 'B'])
      replies = []
      expect(await src.advise(w.key, 'ask:c2')).toEqual({ ok: false, error: 'The advisor gave no answer.' })
      expect(runs).toHaveLength(6)
    } finally {
      for (const k of ['advisor.fallback2', 'advisor.fallback3', 'advisor.fallback3Model']) src.settings.set(k, null, { space: w.p.name })
      w.done()
    }
  })

  test('words that give no answer are kept whole, for the day they need explaining', async () => {
    const w = await world('adv-kept')
    try {
      card(w.key, 'ask:k1', 'Which?', ['A', 'B'])
      replies = [{ ok: true, out: 'I looked at it at length.\n{"decide":"advisor","choice":9,"why":"neither","sure":true}' }, json({ decide: 'advisor', choice: 1, why: 'A fits.', sure: true })]
      await src.watchAdvice(Date.now() + 3 * 60_000)
      const dir = join(process.env.SHEPHERDR_HOME!, 'advisor')
      const files = readdirSync(dir).filter((f) => f.includes(w.id))
      expect(files).toHaveLength(1)
      expect(readFileSync(join(dir, files[0]), 'utf8')).toContain('I looked at it at length.')
    } finally {
      w.done()
    }
  })

  test('a plain question in words gets an answer in words', async () => {
    const w = await world('adv-words')
    try {
      const ev = (src.chats as unknown as { events: Map<string, unknown[]> }).events
      ev.set(w.key, [...(ev.get(w.key) ?? []), { kind: 'agent', id: 'w1', at: Date.now(), text: 'The tests pass. Should I keep the old endpoint for one more release, or remove it now?' }])
      replies = [json({ decide: 'advisor', reply: 'Keep it for one more release and mark it deprecated.', why: 'Clients still call it.', sure: true })]
      await src.watchAdvice(Date.now() + 3 * 60_000)
      expect(runs).toHaveLength(1)
      expect(runs[0].prompt).toContain('Should I keep the old endpoint')
      expect(to(w.key)).toEqual([`The advisor, answering for ${src.user} (who left your question to it): Keep it for one more release and mark it deprecated.`])
    } finally {
      w.done()
    }
  })

  test('a coordinator’s question goes too, answered in its own folder', async () => {
    const w = await world('adv-coord')
    try {
      card(w.coord, 'ask:c1', 'Queue the audit tasks now or tonight?', ['Now', 'Tonight'])
      replies = [json({ decide: 'advisor', choice: 2, why: 'The machine is loaded now.', sure: true })]
      await src.watchAdvice(Date.now() + 3 * 60_000)
      expect(runs).toHaveLength(1)
      expect(to(w.coord).filter((t) => t.includes('from="The advisor"'))).toHaveLength(1)
      expect(to(w.coord).find((t) => t.includes('from="The advisor"'))).toContain('Tonight')
    } finally {
      w.done()
    }
  })

  test('where no advisor is set, nothing is offered or asked', async () => {
    const w = await world('adv-none')
    try {
      src.settings.set('advisor.agent', 'off', { space: w.p.name })
      card(w.key, 'ask:n1', 'Which?', ['A', 'B'])
      expect(src.chat(w.key)!.messages.find((m) => m.question?.id === 'ask:n1')!.question!.advise).toBeUndefined()
      await src.watchAdvice(Date.now() + 3_600_000)
      expect(runs).toEqual([])
    } finally {
      w.done()
    }
  })
})

const ASKERS = ['claude', 'codex', 'pi', 'opencode', 'agy']
const events = () => (src.chats as unknown as { events: Map<string, unknown[]> }).events
/** the id a plain question is asked by, `words:<id>`: that of the agent's last words in the chat */
const wordsId = (key: string) => {
  const said = src.chats.chat(key).messages.findLast((m) => m.who === 'agent' && m.text)
  if (!said) throw new Error('the agent has said nothing yet')
  return said.id
}
const reader = (kind: string) => {
  const r = readerFor(kind)
  if (!r) throw new Error(`no log reader for ${kind}`)
  return r
}
type World = Awaited<ReturnType<typeof world>>

/** hold a run open, change the question under it, then let it answer: the check must be made now, not at run start */
async function held(w: World, qid: string, settle: () => void, o: { chat?: string; answer?: object } = {}) {
  let finish: ((r: { ok: boolean; out: string }) => void) | undefined
  src.runAdvisor = (async () =>
    new Promise((resolve) => {
      finish = resolve
    })) as never
  const p = src.advise(o.chat ?? w.key, qid)
  settle()
  if (!finish) throw new Error('the advisor never started its run')
  finish(json(o.answer ?? { decide: 'advisor', choice: 1, why: 'A fits.', sure: true }))
  expect(await p).toEqual({ ok: true })
}

describe('a question settled while the advisor reads (SHE-201)', () => {
  test('a card the coordinator settled is not answered, and the record says why', async () => {
    const w = await world('adv-settled-card')
    try {
      card(w.key, 'ask:set1', 'Add one more review round?', ['Yes', 'No'])
      await held(w, 'ask:set1', () => {
        expect(src.chats.settleAsk(w.key, 'Answered by its coordinator: one more review round added')).toBe(true)
      })
      expect(to(w.key)).toEqual([])
      expect(alerts).toEqual([])
      expect(src.advices.get(w.key, 'ask:set1')).toMatchObject({ state: 'settled', settledWhy: 'the question is no longer open' })
      expect(cards(w.key).at(-1)).toContain('The advisor did not answer: the question is no longer open.')
    } finally {
      w.done()
    }
  })

  test('a newer card its asker posted in a turn since it asked leaves the older one to the human, with no run spent', async () => {
    const w = await world('adv-settled-turn')
    try {
      const t0 = Date.now()
      card(w.key, 'ask:set2', 'Which store?', ['SQLite', 'Postgres'], 'Form', t0)
      // a turn began after it, and in that turn the asker asked again
      events().set(w.key, [{ kind: 'turn-start', id: 'start-after', at: t0 + 1000 }])
      card(w.key, 'ask:set2b', 'Which store, given the billing service?', ['SQLite', 'Postgres'], 'Form', t0 + 1500)
      expect(await src.advise(w.key, 'ask:set2')).toEqual({ ok: true })
      expect(runs).toEqual([])
      expect(to(w.key)).toEqual([])
      // the question still waits, so it is left to the human, not closed for good
      expect(src.advices.get(w.key, 'ask:set2')).toMatchObject({ state: 'human', advice: { human: 'its asker asked something newer since it asked' } })
      expect(cards(w.key).at(-1)).toContain('The advisor leaves this to you: its asker asked something newer since it asked')
      // the card itself stands: the human can still answer it, and Needs you still shows it
      expect(src.snapshot().needs.some((n) => n.chat === w.key && n.question?.id === 'ask:set2')).toBe(true)
      // the newer one is the question it waits on now: that one is the advisor's
      replies = [json({ decide: 'advisor', choice: 2, why: 'Billing runs Postgres.', sure: true })]
      expect(await src.advise(w.key, 'ask:set2b')).toEqual({ ok: true })
      expect(runs).toHaveLength(1)
      expect(src.advices.get(w.key, 'ask:set2b')).toMatchObject({ state: 'sent' })
    } finally {
      w.done()
    }
  })

  test("a coordinator's older card, with a newer one asked in a later turn, is left to the human; the newer one is the advisor's", async () => {
    const w = await world('adv-settled-coord')
    try {
      const t0 = Date.now()
      card(w.coord, 'ask:c1', 'Queue the audit now or tonight?', ['Now', 'Tonight'], 'Form', t0)
      events().set(w.coord, [{ kind: 'turn-start', id: 'start-after', at: t0 + 1000 }])
      card(w.coord, 'ask:c2', 'Queue the audit now, tonight or never?', ['Now', 'Tonight', 'Never'], 'Form', t0 + 1500)
      expect(await src.advise(w.coord, 'ask:c1')).toEqual({ ok: true })
      expect(runs).toEqual([])
      expect(src.advices.get(w.coord, 'ask:c1')).toMatchObject({ state: 'human', advice: { human: 'its asker asked something newer since it asked' } })
      replies = [json({ decide: 'advisor', choice: 2, why: 'The machine is loaded now.', sure: true })]
      expect(await src.advise(w.coord, 'ask:c2')).toEqual({ ok: true })
      expect(runs).toHaveLength(1)
      expect(to(w.coord).filter((t) => t.includes('from="The advisor"') && t.includes('Tonight'))).toHaveLength(1)
    } finally {
      w.done()
    }
  })

  test('a plain question the human wrote to since is left to the human too', async () => {
    const w = await world('adv-settled-words')
    try {
      const t0 = Date.now()
      events().set(w.key, [
        { kind: 'agent', id: 'w9', at: t0, text: 'Which port should it use?' },
        { kind: 'turn-start', id: 'start-after', at: t0 + 1000 },
        { kind: 'user', id: 'u9', at: t0 + 1000, text: 'Use 8080.' },
      ])
      expect(await src.advise(w.key, 'words:w9')).toEqual({ ok: true })
      expect(runs).toEqual([])
      expect(to(w.key)).toEqual([])
      expect(src.advices.get(w.key, 'words:w9')).toMatchObject({ state: 'human', advice: { human: 'its asker was written to since it asked' } })
    } finally {
      w.done()
    }
  })

  // the card, the advisor's check and the merge state read the same log whatever CLI the asker runs on
  for (const kind of ASKERS) {
    test(`a settled card is not answered on ${kind} either`, async () => {
      const w = await world(`adv-settled-${kind}`)
      try {
        const record = src.agents.records[w.key]
        if (!record) throw new Error('the asker has no agent record')
        record.kind = kind
        card(w.key, `ask:set-${kind}`, 'Which store?', ['SQLite', 'Postgres'])
        await held(w, `ask:set-${kind}`, () => {
          expect(src.chats.settleAsk(w.key, 'Answered by its coordinator: one more review round added')).toBe(true)
        })
        expect(to(w.key)).toEqual([])
        expect(src.advices.get(w.key, `ask:set-${kind}`)).toMatchObject({ state: 'settled' })
      } finally {
        w.done()
      }
    })
  }
})

// What a CLI writes down for each kind of message that can reach an agent after it asked: the human's words, another agent's
// relay, Shepherdr's own news and heartbeat (hidden text it types into the agent, which every CLI logs as an ordinary user
// message) and the agent's reply (which ends its turn). Each CLI's lines are in its exact format and are read back through its own reader, so
// the advisor's checks see what they see in a live log.
type Who = 'user' | 'peer' | 'news' | 'wake' | 'agent' | 'sent'
const iso = (at: number) => new Date(at).toISOString()
const LINES: Record<string, (who: Who, text: string, at: number, id: string) => object[]> = {
  claude: (who, text, at, id) => [
    who === 'agent'
      ? {
          type: 'assistant',
          uuid: id,
          timestamp: iso(at),
          isSidechain: false,
          message: { id, role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } },
        }
      : { type: 'user', uuid: id, timestamp: iso(at), isSidechain: false, message: { role: 'user', content: text }, ...(who === 'peer' ? { origin: { kind: 'peer' } } : {}) },
  ],
  codex: (who, text, at, id) => {
    const message = (role: string, content: object[], kinds?: string[]) => ({
      timestamp: iso(at),
      type: 'response_item',
      payload: { type: 'message', id, role, content, internal_chat_message_metadata_passthrough: { turn_id: id, ...(kinds ? { content_item_kinds: kinds } : {}) } },
    })
    return who === 'agent'
      ? [message('assistant', [{ type: 'output_text', text }]), { timestamp: iso(at), type: 'event_msg', payload: { type: 'task_complete', turn_id: id } }]
      : [{ timestamp: iso(at), type: 'event_msg', payload: { type: 'task_started', turn_id: id } }, message('user', [{ type: 'input_text', text }], ['user.text'])]
  },
  pi: (who, text, at, id) => [
    {
      type: 'message',
      id,
      parentId: null,
      timestamp: iso(at),
      message:
        who === 'agent' ? { role: 'assistant', content: [{ type: 'text', text }], usage: {}, stopReason: 'stop', timestamp: at } : { role: 'user', content: [{ type: 'text', text }], timestamp: at },
    },
  ],
  opencode: (who, text, at, id) => [
    who === 'agent'
      ? { id, type: 'assistant', seq: 1, time: at, data: { time: { created: at, completed: at }, content: [{ type: 'text', text }], finish: 'stop' } }
      : { id, type: 'user', seq: 1, time: at, data: { time: { created: at }, text } },
  ],
  agy: (who, text, at, id) => [{ idx: Number(id), at, kind: who === 'agent' ? 'agent' : 'user', text }],
}

/** one chat's log in one CLI's format: each call writes one message at a time, read through the CLI's reader into the chat's events */
function log(kind: string, key: string) {
  const read = reader(kind)
  const file = `/logs/advisor-${kind}-${key.replace(/\W/g, '-')}.jsonl`
  let n = 1000
  return (who: Who, text: string, at: number) => {
    const id = String(++n)
    const wrote =
      who === 'sent'
        ? text
        : who === 'news'
          ? hidden(text, 'news', { task: 'POL-5', event: 'ready' })
          : who === 'wake'
            ? hidden(text, 'heartbeat', { reason: 'run now' })
            : who === 'peer'
              ? fromAgentLine({ name: 'POL-9 coordinator' }, text)
              : text
    const got = read.parse(
      LINES[kind](who === 'news' || who === 'wake' || who === 'sent' ? 'user' : who, wrote, at, id).map((o, i) => ({ text: JSON.stringify(o), offset: n * 10 + i })),
      file,
    )
    events().set(key, [...(events().get(key) ?? []), ...got])
    return got
  }
}

/** the asker's own turn (the brief, then a reply that asks: it hosts a card posted just before it) and Shepherdr's news after
 *  it, each line starting a turn that the agent answers with the words in `replies` (none yet where one is undefined) */
function asked(kind: string, key: string, t0: number, question: string, replies: (string | undefined)[]) {
  const say = log(kind, key)
  say('user', 'Pick a store for the outbox.', t0 - 2000)
  say('agent', question, t0 + 500)
  replies.forEach((r, i) => {
    say('news', 'A task of this space is ready for review.', t0 + 1000 + i * 2000)
    if (r !== undefined) say('agent', r, t0 + 2000 + i * 2000)
  })
  return say
}

describe('Shepherdr’s own news is no move-on: its asker still waits on the question', () => {
  const SEE_CARD = 'I need a decision before I go on: see the card.'
  const STILL = ['Noted: it still waits on your answer to my card.', 'Merged, thanks: it still waits on your answer to my card.']
  // news turns that said nothing yet: plain words are the agent's last words only while nothing of its own follows them
  const NOTHING = [undefined, undefined]
  const PORT = 'The tests pass. Which port should the dev server use, 8080 or 3000?'
  const advised = () => alerts.filter((a) => a.title.startsWith('The advisor answered'))
  const said = (key: string, text: string) => to(key).filter((t) => t.includes('from="The advisor"') && t.includes(text))
  const advisor = json({ decide: 'advisor', choice: 1, why: 'It fits.', sure: true })

  for (const kind of ASKERS) {
    test(`${kind}: its log tells Shepherdr's news, which starts a turn and closes nothing, from the human's words and a relay, which close a card`, async () => {
      const w = await world(`adv-kinds-${kind}`)
      try {
        const t0 = Date.now()
        const say = log(kind, w.key)
        say('user', 'Pick a store for the outbox.', t0 - 2000)
        say('agent', 'Which store should it be?', t0)
        // Shepherdr's news and its heartbeat are user lines like any other, and each begins a turn; the words in them are all its own
        for (const [who, at] of [
          ['news', t0 + 1000],
          ['wake', t0 + 3000],
        ] as const) {
          const read = say(who, 'A task of this space is ready for review.', at)
          expect(read.filter((e) => e.kind === 'turn-start')).toHaveLength(1)
          expect(read.filter((e) => e.kind === 'user').map((e) => (e.kind === 'user' ? stripHidden(e.text) : 'not a user line'))).toEqual([''])
          say('agent', 'Noted.', at + 1000)
        }
        expect(src.chats.turnStartedAfter(w.key, t0)).toBe(t0 + 1000)
        expect(src.chats.turnStartedAfter(w.key, t0 + 1500)).toBe(t0 + 3000)
        expect(src.chats.closedSince(w.key, t0)).toBe(false)
        // the human's words close what it asked
        say('user', 'SQLite, please.', t0 + 5000)
        expect(src.chats.closedSince(w.key, t0)).toBe(true)
        expect(src.chats.closedSince(w.key, t0 + 5000)).toBe(false)
        // so does a relay from another agent: Claude Code logs it as an event of its own, the others as a line with an envelope
        const relay = say('peer', 'The proxy expects 8080.', t0 + 7000)
        expect(relay.some((e) => e.kind === 'peer')).toBe(kind === 'claude')
        expect(src.chats.closedSince(w.key, t0 + 6000)).toBe(true)
      } finally {
        w.done()
      }
    })

    test(`${kind}: after its news turns a task's card and a coordinator's card go to the advisor by themselves`, async () => {
      const w = await world(`adv-news-auto-${kind}`)
      try {
        const record = src.agents.records[w.key]
        if (!record) throw new Error('the asker has no agent record')
        record.kind = kind
        const t0 = Date.now()
        card(w.key, 'ask:a1', 'Which store?', ['SQLite', 'Postgres'], 'Form', t0)
        card(w.coord, 'ask:a2', 'Queue the audit now or tonight?', ['Now', 'Tonight'], 'Form', t0)
        // two turns Shepherdr's own news started (a task's card, a merge) since each card was asked
        for (const key of [w.key, w.coord]) asked(kind, key, t0, SEE_CARD, STILL)
        replies = [advisor, advisor]
        // one at a time, oldest first
        await src.watchAdvice(t0 + 3 * 60_000)
        await src.watchAdvice(t0 + 3 * 60_000)
        expect(runs).toHaveLength(2)
        expect(said(w.key, 'SQLite')).toHaveLength(1)
        expect(said(w.coord, 'Now')).toHaveLength(1)
        expect(src.advices.get(w.key, 'ask:a1')).toMatchObject({ state: 'sent', auto: true })
        expect(src.advices.get(w.coord, 'ask:a2')).toMatchObject({ state: 'sent', auto: true })
        expect(advised()).toHaveLength(2)
      } finally {
        w.done()
      }
    })

    test(`${kind}: after its news turns Ask the advisor on a task's card and on a coordinator's card answers too`, async () => {
      const w = await world(`adv-news-manual-${kind}`)
      try {
        const record = src.agents.records[w.key]
        if (!record) throw new Error('the asker has no agent record')
        record.kind = kind
        const t0 = Date.now()
        card(w.key, 'ask:m1', 'Which store?', ['SQLite', 'Postgres'], 'Form', t0)
        card(w.coord, 'ask:m2', 'Queue the audit now or tonight?', ['Now', 'Tonight'], 'Form', t0)
        for (const key of [w.key, w.coord]) asked(kind, key, t0, SEE_CARD, STILL)
        replies = [advisor, advisor]
        expect(await src.act({ type: 'advise', chat: w.key, question: 'ask:m1' })).toEqual({ ok: true })
        expect(await src.act({ type: 'advise', chat: w.coord, question: 'ask:m2' })).toEqual({ ok: true })
        expect(runs).toHaveLength(2)
        expect(said(w.key, 'SQLite')).toHaveLength(1)
        expect(said(w.coord, 'Now')).toHaveLength(1)
        // the human asked and is looking: no alert
        expect(advised()).toEqual([])
      } finally {
        w.done()
      }
    })

    test(`${kind}: a plain question with only news turns since it was asked is answered too`, async () => {
      const w = await world(`adv-news-words-${kind}`)
      try {
        const record = src.agents.records[w.key]
        if (!record) throw new Error('the asker has no agent record')
        record.kind = kind
        const t0 = Date.now()
        asked(kind, w.key, t0, PORT, NOTHING)
        replies = [json({ decide: 'advisor', reply: 'Use 8080.', why: 'The proxy expects it.', sure: true })]
        await src.watchAdvice(t0 + 3 * 60_000)
        expect(runs).toHaveLength(1)
        expect(to(w.key)).toEqual([`The advisor, answering for ${src.user} (who left your question to it): Use 8080.`])
      } finally {
        w.done()
      }
    })

    test(`${kind}: the human's words, a relay from another agent or a newer card after the question leave it to the human, with no run`, async () => {
      // the human's words after plain words
      const a = await world(`adv-moved-words-${kind}`)
      try {
        const t0 = Date.now()
        const say = asked(kind, a.key, t0, PORT, NOTHING)
        const id = wordsId(a.key)
        say('user', 'Use 8080, and write it in the README.', t0 + 5000)
        expect(await src.advise(a.key, `words:${id}`)).toEqual({ ok: true })
        expect(runs).toEqual([])
        expect(src.advices.get(a.key, `words:${id}`)).toMatchObject({ state: 'human', advice: { human: 'its asker was written to since it asked' } })
      } finally {
        a.done()
      }
      // a relay from another agent after plain words
      const b = await world(`adv-moved-relay-${kind}`)
      try {
        const t0 = Date.now()
        const say = asked(kind, b.key, t0, PORT, NOTHING)
        const id = wordsId(b.key)
        say('peer', 'The proxy expects 8080.', t0 + 5000)
        expect(await src.advise(b.key, `words:${id}`)).toEqual({ ok: true })
        expect(runs).toEqual([])
        expect(src.advices.get(b.key, `words:${id}`)).toMatchObject({ state: 'human', advice: { human: 'its asker was written to since it asked' } })
      } finally {
        b.done()
      }
      // a newer card the asker posted in a turn after the first one
      const c = await world(`adv-moved-card-${kind}`)
      try {
        const t0 = Date.now()
        card(c.key, 'ask:v1', 'Which store?', ['SQLite', 'Postgres'], 'Form', t0)
        const say = asked(kind, c.key, t0, SEE_CARD, ['Noted: it still waits on your answer to my card.'])
        say('news', 'A task of this space was merged.', t0 + 3000)
        card(c.key, 'ask:v2', 'Which store, given the billing service?', ['SQLite', 'Postgres'], 'Form', t0 + 3500)
        say('agent', 'Asked again, with the billing service in mind: see the new card.', t0 + 4000)
        expect(await src.advise(c.key, 'ask:v1')).toEqual({ ok: true })
        expect(runs).toEqual([])
        expect(src.advices.get(c.key, 'ask:v1')).toMatchObject({ state: 'human', advice: { human: 'its asker asked something newer since it asked' } })
        // the human's own words close the card (the card-closing rule): the advisor is not offered it at all
        say('user', 'Postgres.', t0 + 6000)
        expect(await src.advise(c.key, 'ask:v2')).toEqual({ ok: false, error: 'This question no longer waits, or no advisor is set for its space.' })
        expect(runs).toEqual([])
      } finally {
        c.done()
      }
    })

    test(`${kind}: while the advisor reads, a news turn does not stop its answer, and the human's words do`, async () => {
      // news during the run: the card is still the asker's question, and the answer goes in
      const a = await world(`adv-during-news-${kind}`)
      try {
        const t0 = Date.now()
        card(a.key, 'ask:d1', 'Which store?', ['SQLite', 'Postgres'], 'Form', t0)
        const say = asked(kind, a.key, t0, SEE_CARD, [])
        await held(a, 'ask:d1', () => {
          say('news', 'A task of this space is ready for review.', t0 + 1000)
          say('agent', STILL[0], t0 + 2000)
        })
        expect(said(a.key, 'SQLite')).toHaveLength(1)
        expect(src.advices.get(a.key, 'ask:d1')).toMatchObject({ state: 'sent' })
      } finally {
        a.done()
      }
      // the human's words during the run on a plain question: it is theirs, nothing is sent
      const b = await world(`adv-during-words-${kind}`)
      try {
        const t0 = Date.now()
        const say = asked(kind, b.key, t0, PORT, [])
        const id = wordsId(b.key)
        await held(b, `words:${id}`, () => say('user', 'Use 3000.', t0 + 1000), { answer: { decide: 'advisor', reply: 'Use 8080.', why: 'The proxy.', sure: true } })
        expect(to(b.key)).toEqual([])
        expect(src.advices.get(b.key, `words:${id}`)).toMatchObject({ state: 'human', advice: { human: 'its asker was written to since it asked' } })
      } finally {
        b.done()
      }
    })
  }

  test('a turn that only background work began is no move-on either', async () => {
    const w = await world('adv-news-bare')
    try {
      const t0 = Date.now()
      card(w.key, 'ask:b1', 'Which store?', ['SQLite', 'Postgres'], 'Form', t0)
      // Claude Code's notice of a finished background job wakes it with no words of anybody's: a turn and nothing else
      const woke = reader('claude').parse(
        [
          {
            text: JSON.stringify({
              type: 'user',
              uuid: 'bg1',
              timestamp: iso(t0 + 1000),
              isSidechain: false,
              origin: { kind: 'task-notification' },
              message: { role: 'user', content: '<task-notification>\n<task-id>abc</task-id>\n</task-notification>' },
            }),
            offset: 0,
          },
        ],
        '/logs/advisor-claude-bg.jsonl',
      )
      expect(woke.map((e) => e.kind)).toContain('turn-start')
      expect(woke.map((e) => e.kind)).not.toContain('user')
      events().set(w.key, woke)
      replies = [advisor]
      expect(await src.advise(w.key, 'ask:b1')).toEqual({ ok: true })
      expect(runs).toHaveLength(1)
      expect(said(w.key, 'SQLite')).toHaveLength(1)
    } finally {
      w.done()
    }
  })

  test('while the advisor reads, the asker saying more after plain words, or asking again, leaves the question to the human', async () => {
    const w = await world('adv-during-more')
    try {
      const t0 = Date.now()
      events().set(w.key, [{ kind: 'agent', id: 'w1', at: t0, text: 'Which port should it use?' }])
      await held(
        w,
        'words:w1',
        () =>
          events().set(w.key, [
            ...(events().get(w.key) ?? []),
            { kind: 'turn-start', id: 's1', at: t0 + 1000 },
            { kind: 'agent', id: 'w2', at: t0 + 2000, text: 'Never mind: I found it in the config.' },
          ]),
        {
          answer: { decide: 'advisor', reply: 'Use 8080.', why: 'The proxy.', sure: true },
        },
      )
      expect(to(w.key)).toEqual([])
      expect(src.advices.get(w.key, 'words:w1')).toMatchObject({ state: 'human', advice: { human: 'its asker said more since it asked' } })
    } finally {
      w.done()
    }
    const c = await world('adv-during-card')
    try {
      const t0 = Date.now()
      card(c.key, 'ask:e1', 'Which store?', ['SQLite', 'Postgres'], 'Form', t0)
      await held(c, 'ask:e1', () => {
        events().set(c.key, [{ kind: 'turn-start', id: 's1', at: t0 + 1000 }])
        card(c.key, 'ask:e2', 'Which store, given billing?', ['SQLite', 'Postgres'], 'Form', t0 + 1500)
      })
      expect(to(c.key)).toEqual([])
      expect(src.advices.get(c.key, 'ask:e1')).toMatchObject({ state: 'human', advice: { human: 'its asker asked something newer since it asked' } })
    } finally {
      c.done()
    }
  })
})

describe('the advisor on the caps: a harness with room, a run held as a lease, and a question that waits', () => {
  const OPENCODE = 'opencode-go/deepseek-v4.1-flash'
  /** the key pi's model runs under: pi and its provider in front of the id */
  const KEYO = `pi.${OPENCODE}`
  const CODEX = keyOf('codex')
  /** what the advisor's runs counted toward the caps while each one ran (the lease is held for the whole run) */
  let heldAt: string[][] = []
  beforeEach(() => {
    heldAt = []
    // a test that failed may leave its lease held: none carries over to the next
    ;(src.engine as unknown as { leased: Map<string, unknown> }).leased.clear()
    src.runAdvisor = (async (h: { kind: string; model?: string }, prompt: string, cwd: string) => {
      heldAt.push(
        src.engine
          .runs()
          .filter((r) => r.role === 'advisor')
          .map((r) => r.key),
      )
      runs.push({ kind: h.kind, model: h.model, prompt, cwd })
      return replies.shift() ?? { ok: false, out: 'nothing to say' }
    }) as never
  })
  /** the machine's cap for the models of a test (off after it) */
  const capped = (text: string) => expect(src.settings.set('models.maxAtOnce', text, 'machine').ok).toBe(true)
  /** a run that holds a slot of a model, as another run would (a lease is what a headless run takes) */
  const occupy = (id: string, key: string, space: string) => src.engine.lease(id, 'advisor', key, space)
  const free = (id: string) => src.engine.unlease(id)

  test('the primary has room: it runs the question, held as a lease for the run, and the lease ends with the answer', async () => {
    const w = await world('adv-cap-room')
    try {
      capped(`${KEYO}=1`)
      card(w.key, 'cap:r1', 'Which store?', ['SQLite', 'Postgres'])
      replies = [json({ decide: 'advisor', choice: 1, why: 'Small.', sure: true })]
      expect(await src.advise(w.key, 'cap:r1')).toEqual({ ok: true })
      expect(heldAt).toEqual([[KEYO]])
      expect(src.engine.runs().filter((r) => r.role === 'advisor')).toEqual([])
      expect(src.advices.get(w.key, 'cap:r1')!.state).toBe('sent')
    } finally {
      capped('off')
      w.done()
    }
  })

  test('the primary is full: its backup runs the question, and the run is held as a lease while it runs', async () => {
    const w = await world('adv-cap-backup')
    try {
      capped(`${KEYO}=1`)
      occupy('busy-primary', KEYO, w.p.name)
      card(w.key, 'cap:b1', 'Which?', ['A', 'B'])
      replies = [json({ decide: 'advisor', choice: 2, why: 'B fits.', sure: true })]
      await src.advise(w.key, 'cap:b1')
      expect(runs.map((r) => r.kind)).toEqual(['codex'])
      // the busy primary's lease counts, and the backup's run is held while it runs
      expect(heldAt).toEqual([[KEYO, CODEX]])
      expect(to(w.key)[0]).toContain('from="The advisor"')
      expect(cards(w.key).at(-1)).toContain('(Codex')
      expect(
        src.engine
          .runs()
          .filter((r) => r.role === 'advisor')
          .map((r) => r.id),
      ).toEqual(['busy-primary'])
      free('busy-primary')
    } finally {
      capped('off')
      w.done()
    }
  })

  test('every harness full: nothing runs, the question waits, and its card names each one that is full', async () => {
    const w = await world('adv-cap-wait')
    try {
      capped(`${KEYO}=1, ${CODEX}=1`)
      occupy('busy-a', KEYO, w.p.name)
      occupy('busy-b', CODEX, w.p.name)
      card(w.key, 'cap:w1', 'Which store?', ['SQLite', 'Postgres'])
      expect(await src.advise(w.key, 'cap:w1')).toEqual({ ok: true })
      expect(runs).toEqual([])
      expect(src.advices.get(w.key, 'cap:w1')!.state).toBe('waiting')
      expect(cards(w.key).at(-1)).toBe(`The advisor waits: pi · ${OPENCODE} (1 of 1 at once), Codex (default) (1 of 1 at once)`)
      // on the task's card, in its space's chat too
      expect(src.chats.chat(w.coord).messages.findLast((m) => m.card?.aside)?.card?.text).toContain('The advisor waits:')
      // one card per question: asked again while it still waits, its card is updated, not repeated
      await src.advise(w.key, 'cap:w1')
      expect(cards(w.key).filter((c) => c.startsWith('The advisor waits'))).toHaveLength(1)
      expect(runs).toEqual([])
      // Settings → Models → Queue lists the question under Waiting now, with the task it is for
      const view = (await src.act({ type: 'queue-view' })) as { waiting: { advisor: { chat: string; task?: string; words: string }[] } }
      expect(view.waiting.advisor).toEqual([{ chat: w.key, task: w.key.split('/')[0], words: expect.stringContaining('Which store?') }])
      free('busy-a')
      free('busy-b')
    } finally {
      capped('off')
      w.done()
    }
  })

  test('a slot frees: the waiting question is asked then, once, and answered by the advisor as it would have been', async () => {
    const w = await world('adv-cap-retry')
    try {
      capped(`${KEYO}=1`)
      occupy('busy-r', KEYO, w.p.name)
      src.settings.set('advisor.fallback', 'off', { space: w.p.name })
      card(w.key, 'cap:f1', 'Which store?', ['SQLite', 'Postgres'])
      await src.advise(w.key, 'cap:f1', true)
      expect(runs).toEqual([])
      expect(src.advices.get(w.key, 'cap:f1')).toMatchObject({ state: 'waiting', auto: true })
      // nothing frees, nothing runs
      await src.retryAdvice()
      expect(runs).toEqual([])
      // the slot frees: asked now, by itself, once
      free('busy-r')
      replies = [json({ decide: 'advisor', choice: 1, why: 'Simple.', sure: true })]
      await src.retryAdvice()
      expect(runs.map((r) => r.kind)).toEqual(['pi'])
      expect(to(w.key)[0]).toContain('from="The advisor"')
      expect(cards(w.key).at(-1)).toContain('The advisor answered for you, as you didn')
      expect(src.advices.get(w.key, 'cap:f1')!.state).toBe('sent')
      await src.retryAdvice()
      expect(runs).toHaveLength(1)
    } finally {
      capped('off')
      src.settings.set('advisor.fallback', 'Codex', { space: w.p.name })
      w.done()
    }
  })

  test('a question answered by the human while it waits is never answered by the advisor', async () => {
    const w = await world('adv-cap-answered')
    try {
      capped(`${KEYO}=1, ${CODEX}=1`)
      occupy('busy-x', KEYO, w.p.name)
      occupy('busy-y', CODEX, w.p.name)
      card(w.key, 'cap:x2', 'Which queue?', ['Redis', 'SQS'])
      await src.advise(w.key, 'cap:x2')
      expect(src.advices.get(w.key, 'cap:x2')!.state).toBe('waiting')
      // the human answers it, and the slots free: nothing is asked, the record is closed as the human's
      expect(await src.act({ type: 'answer', chat: w.key, question: 'cap:x2', choice: 0 })).toEqual({ ok: true })
      free('busy-x')
      free('busy-y')
      replies = [json({ decide: 'advisor', choice: 2, why: 'SQS.', sure: true })]
      await src.retryAdvice()
      expect(runs).toEqual([])
      expect(src.advices.get(w.key, 'cap:x2')!.state).toBe('human')
      expect(src.chats.log(w.key).answers['cap:x2']).toBe(0)
    } finally {
      capped('off')
      w.done()
    }
  })

  test('a harness that gave no answer is not run again when the question waits; the one left with room answers it', async () => {
    const w = await world('adv-cap-tried')
    try {
      capped(`${CODEX}=1`)
      occupy('busy-t', CODEX, w.p.name)
      card(w.key, 'cap:t1', 'Which?', ['A', 'B'])
      // the primary answers nothing; the backup is full: the question waits, with the primary tried
      replies = [{ ok: false, out: 'Not logged in' }]
      await src.advise(w.key, 'cap:t1')
      expect(runs.map((r) => r.kind)).toEqual(['pi'])
      expect(src.advices.get(w.key, 'cap:t1')).toMatchObject({ state: 'waiting', tried: [0] })
      expect(cards(w.key).at(-1)).toBe('The advisor waits: Codex (default) (1 of 1 at once)')
      // the slot frees: only the backup runs, the primary is not asked again
      free('busy-t')
      replies = [json({ decide: 'advisor', choice: 1, why: 'A.', sure: true })]
      await src.retryAdvice()
      expect(runs.map((r) => r.kind)).toEqual(['pi', 'codex'])
      expect(src.advices.get(w.key, 'cap:t1')!.state).toBe('sent')
      // its card said it was asked now, where it had waited (and the answer followed)
      expect(cards(w.key)).toContain('The advisor is asking Codex now.')
      expect(cards(w.key).at(-1)).toContain('The advisor answered as you asked')
    } finally {
      capped('off')
      w.done()
    }
  })

  test('a question whose harnesses all gave no answer, or are no longer set, is not waiting any more: it failed', async () => {
    const w = await world('adv-cap-spent')
    try {
      capped(`${CODEX}=1`)
      occupy('busy-s', CODEX, w.p.name)
      card(w.key, 'cap:s1', 'Which?', ['A', 'B'])
      replies = [{ ok: false, out: 'Not logged in' }]
      await src.advise(w.key, 'cap:s1')
      expect(src.advices.get(w.key, 'cap:s1')).toMatchObject({ state: 'waiting', tried: [0] })
      // the backup is taken out of the settings while it waits: nothing is left to ask, so it is not asked again
      src.settings.set('advisor.fallback', 'off', { space: w.p.name })
      free('busy-s')
      await src.retryAdvice()
      expect(runs.map((r) => r.kind)).toEqual(['pi'])
      expect(src.advices.get(w.key, 'cap:s1')!.state).toBe('failed')
    } finally {
      capped('off')
      src.settings.set('advisor.fallback', 'Codex', { space: w.p.name })
      w.done()
    }
  })

  test('a slot that frees while an advisor run goes on asks nothing beside it: one run at a time', async () => {
    const w = await world('adv-cap-one')
    try {
      capped(`${KEYO}=1`)
      card(w.key, 'cap:o1', 'Which?', ['A', 'B'])
      card(w.key, 'cap:o2', 'Which cache?', ['Memory', 'Disk'])
      src.runAdvisor = (async (h: { kind: string; model?: string }, prompt: string, cwd: string) => {
        runs.push({ kind: h.kind, model: h.model, prompt, cwd })
        // another question's room comes in during this run: it is not asked until this one is through
        await src.retryAdvice()
        return json({ decide: 'advisor', choice: 1, why: 'A.', sure: true })
      }) as never
      await src.advise(w.key, 'cap:o1')
      expect(runs).toHaveLength(1)
      expect(src.advices.get(w.key, 'cap:o1')!.state).toBe('sent')
    } finally {
      capped('off')
      w.done()
    }
  })

  test('a run that throws gives its lease back, and the next harness of the chain answers', async () => {
    const w = await world('adv-cap-throw')
    try {
      capped(`${KEYO}=1`)
      src.runAdvisor = (async (h: { kind: string; model?: string }, prompt: string, cwd: string) => {
        runs.push({ kind: h.kind, model: h.model, prompt, cwd })
        if (h.kind === 'pi') throw new Error('spawn exploded')
        return json({ decide: 'advisor', choice: 1, why: 'A.', sure: true })
      }) as never
      card(w.key, 'cap:e1', 'Which?', ['A', 'B'])
      await src.advise(w.key, 'cap:e1')
      expect(runs.map((r) => r.kind)).toEqual(['pi', 'codex'])
      expect(src.engine.runs().filter((r) => r.role === 'advisor')).toEqual([])
      expect(src.advices.get(w.key, 'cap:e1')!.state).toBe('sent')
    } finally {
      capped('off')
      w.done()
    }
  })
})

describe('the advisor run itself: one process group for all five CLIs', () => {
  /** the five CLIs adviceArgs makes a run for: the group kill lives in runAdvisor, shared by all of them */
  const KINDS = ['claude', 'codex', 'pi', 'opencode', 'agy']
  const cwd = process.env.SHEPHERDR_HOME!

  /** a fake CLI script standing in for one kind's command; {pid} is where its child writes its pid */
  async function withFakeCli(name: string, body: string, run: (pidFile: string) => Promise<void>) {
    const dir = tmp(`advisor-cli-${name}`)
    const file = join(dir, name)
    const pidFile = join(dir, 'child.pid')
    writeFileSync(file, `#!/bin/sh\n${body.replaceAll('{pid}', JSON.stringify(pidFile))}\n`, { mode: 0o755 })
    const which = Bun.which
    const spawn = Bun.spawn as (cmd: unknown, opts?: unknown) => unknown
    const bun = Bun as unknown as { which: (cmd: string) => string | null; spawn: typeof spawn }
    bun.which = (cmd) => (cmd === name ? file : which(cmd))
    bun.spawn = (cmd, opts) => spawn(Array.isArray(cmd) && cmd[0] === name ? [file, ...cmd.slice(1)] : cmd, opts)
    try {
      await run(pidFile)
    } finally {
      bun.which = which
      bun.spawn = spawn
    }
  }

  /** whether a pid still names a process that runs (a zombie is already gone for the child we killed) */
  const running = (pid: number) => {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
      return !['Z', 'X'].includes(stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3))
    } catch {
      return false
    }
  }
  async function until(what: string, f: () => boolean, ms = 5000) {
    const end = performance.now() + ms
    while (!f()) {
      if (performance.now() > end) throw new Error(`timed out waiting: ${what}`)
      await Bun.sleep(20)
    }
  }

  test('a clean run answers as before for every CLI: its words and exit code, no child left', async () => {
    for (const kind of KINDS) {
      const body = kind === 'agy' ? `printf '%s' '{"status":"SUCCESS","response":"advisor said this"}'` : `printf '%s' 'advisor said this'`
      await withFakeCli(kind, body, async () => {
        expect(await runAdvisor({ kind } as never, 'Q', cwd)).toEqual({ ok: true, out: 'advisor said this' })
      })
    }
  })

  test('a timeout kills the whole group for every CLI: a child holding stdout cannot survive', async () => {
    for (const kind of KINDS) {
      await withFakeCli(kind, `sleep 12 & echo $! > {pid}; wait`, async (pidFile) => {
        expect((await runAdvisor({ kind } as never, 'Q', cwd, 250)).ok).toBe(false)
        const child = Number(readFileSync(pidFile, 'utf8').trim())
        await until(`the ${kind} child holding stdout to be gone`, () => !running(child))
      })
    }
  })
})

// shepherdr advise: a space's coordinator consults the advisor itself. The advisor ran only on the human's tap (Ask the
// advisor on a card) or by itself on a question that waited, so a coordinator the human told "ask the advisor what it
// recommends" had no way to. The consult is asynchronous: the command returns at once, the advisor runs through the same
// chain, caps and one-at-a-time lock as any other question, and its answer comes back as a card the human sees and as
// Shepherdr's hidden news to the coordinator. It is a recommendation: it never answers a card, and a card is never closed
// by it.
describe('shepherdr advise: a coordinator consults the advisor itself', () => {
  const OPENCODE = 'opencode-go/deepseek-v4.1-flash'
  const KEYO = `pi.${OPENCODE}`
  const CODEX = keyOf('codex')
  const BY = `pi (${OPENCODE})`
  const STORE = {
    kind: 'choice' as const,
    title: 'Which store for the outbox?',
    choices: [{ label: 'SQLite', description: 'a file' }, { label: 'Postgres' }],
  }
  const ASKED = 'The advisor is asked; its answer comes to you as news and shows in your chat.'
  const soon = async (f: () => boolean, ms = 5000) => {
    const end = performance.now() + ms
    while (!f()) {
      if (performance.now() > end) throw new Error('timed out waiting for the consult')
      await Bun.sleep(10)
    }
  }
  /** what the coordinator was told as Shepherdr's hidden news of the advisor */
  const news = (key: string) => to(key).filter((t) => t.startsWith('<shepherdr><news event="advice">'))
  const consults = (key: string) => src.advices.consults(key)
  /** the consult a coordinator ran, ended */
  async function consult(w: World, q: Parameters<typeof src.consult>[1], note?: string) {
    const r = src.consult(w.coord, q, note)
    await r.done
    return r
  }
  /** a coordinator's agent of one CLI, as a launch records it */
  const coordinator = (w: World, kind: string) => {
    src.agents.records[w.coord] = { key: w.coord, name: `shep-${w.p.name}`, kind, cwd: w.dir, workspace: w.p.name, logs: [], started: Date.now() } as never
  }
  const capped = (text: string) => expect(src.settings.set('models.maxAtOnce', text, 'machine').ok).toBe(true)
  beforeEach(() => {
    ;(src.engine as unknown as { leased: Map<string, unknown> }).leased.clear()
  })

  describe('the command', () => {
    /** consult() stands in: what the words came to, and what it was told */
    let got: { chat: string; q: unknown; note?: string }[] = []
    beforeEach(() => {
      got = []
      src.consult = ((chat: string, q: unknown, note?: string) => {
        got.push({ chat, q, note })
        return { text: 'Stub.' }
      }) as never
    })
    afterEach(() => {
      delete (src as { consult?: unknown }).consult
    })
    const run = (...args: string[]) => src.cli(['advise', ...args], { chat: placeId.space('some-space') })

    test('a question in words, its unquoted words one question', async () => {
      expect(await run('Should I keep the old endpoint?')).toEqual({ out: 'Stub.\n', code: 0 })
      expect(got).toEqual([{ chat: placeId.space('some-space'), q: { kind: 'words', title: 'Should I keep the old endpoint?' }, note: undefined }])
      await run('Should', 'I', 'keep', 'it?')
      expect(got.at(-1)?.q).toEqual({ kind: 'words', title: 'Should I keep it?' })
    })

    test('choices as ask takes them: their lines (the whole line, an = inside it too), multi, other and the human’s note', async () => {
      await run('Which store?', '--choice', 'SQLite', '--choice', 'Postgres', '--desc', 'SQLite=a file', '--desc', 'Postgres=a server, x=1 ok')
      expect(got.at(-1)).toEqual({
        chat: placeId.space('some-space'),
        q: {
          kind: 'choice',
          title: 'Which store?',
          choices: [
            { label: 'SQLite', description: 'a file' },
            { label: 'Postgres', description: 'a server, x=1 ok' },
          ],
        },
        note: undefined,
      })
      await run('Which stores?', '--choice', 'A', '--choice', 'B', '--choice', 'C', '--multi', '--other', '--note', '  It has to be shared with billing.  ')
      expect(got.at(-1)).toEqual({
        chat: placeId.space('some-space'),
        q: { kind: 'choice', title: 'Which stores?', choices: [{ label: 'A' }, { label: 'B' }, { label: 'C' }], multi: true, other: true },
        note: 'It has to be shared with billing.',
      })
      // a note of blanks is no note
      await run('Q?', '--note', '   ')
      expect(got.at(-1)?.note).toBeUndefined()
    })

    test('what it refuses to take: no question, one choice, options with no choice, a note with no words', async () => {
      const bad = async (words: string[], said: string) => {
        const r = await run(...words)
        expect(r.code).toBe(1)
        expect(r.out).toContain(said)
      }
      await bad([], 'shepherdr advise "<question>"')
      await bad(['Which?', '--choice', 'Only one'], 'at least two')
      await bad(['Which?', '--multi'], 'go with --choice')
      await bad(['Which?', '--other'], 'go with --choice')
      await bad(['Which?', '--desc', 'A=b'], 'go with --choice')
      await bad(['Which?', '--note'], '--note needs')
      expect(got).toEqual([])
    })

    test('ask still takes the same lines, now the whole of one with an = in it', async () => {
      delete (src as { consult?: unknown }).consult
      const w = await world('adv-consult-ask')
      try {
        await src.cli(['ask', 'Which store?', '--choice', 'SQLite', '--choice', 'Postgres', '--desc', 'Postgres=a server, x=1 ok'], { chat: w.coord })
        const q = src.chats.chat(w.coord).messages.find((m) => m.question?.title === 'Which store?')?.question
        expect(q?.choices).toEqual([{ label: 'SQLite' }, { label: 'Postgres', description: 'a server, x=1 ok' }])
      } finally {
        w.done()
      }
    })
  })

  describe('who may run it', () => {
    test('only a space’s coordinator: not a task’s agent or reviewer, whichever CLI it runs, nor you at a terminal, nor a chat of no coordinator', async () => {
      const w = await world('adv-consult-refuse')
      try {
        for (const kind of ASKERS) {
          src.agents.records[w.key].kind = kind
          const r = await src.cli(['advise', 'Which?'], { chat: w.key })
          expect(r).toEqual({ out: "A task's agent doesn't consult the advisor: only a space's coordinator does, when the human asks for its view or to bring them a decision.\n", code: 1 })
        }
        expect((await src.cli(['advise', 'Which?'], { chat: `${w.id}/Reviewer` })).code).toBe(1)
        expect(await src.cli(['advise', 'Which?'], {})).toEqual({ out: "shepherdr advise works from a space's coordinator Shepherdr started\n", code: 1 })
        expect(await src.cli(['advise', 'Which?'], { chat: placeId.space('no-such-space') })).toEqual({ out: "Only a space's coordinator consults the advisor.\n", code: 1 })
        expect(runs).toEqual([])
        expect(consults(w.coord)).toEqual([])
      } finally {
        w.done()
      }
    })

    test('where the space has no advisor, it says where to set one and asks nothing', async () => {
      const w = await world('adv-consult-none')
      try {
        src.settings.set('advisor.agent', 'off', { space: w.p.name })
        const r = await src.cli(['advise', 'Which?'], { chat: w.coord })
        expect(r.code).toBe(1)
        expect(r.out).toBe('No advisor is set for adv-consult-none: the human sets one in Settings → Agents → Advisor (advisor.agent), for this space, this machine or Everywhere.\n')
        expect(runs).toEqual([])
        expect(consults(w.coord)).toEqual([])
      } finally {
        w.done()
      }
    })

    test('where no CLI of the advisor’s chain can run here, it says so instead of waiting for ever', async () => {
      const w = await world('adv-consult-absent')
      try {
        src.engine.installed = () => false
        const r = await src.cli(['advise', 'Which?'], { chat: w.coord })
        expect(r.code).toBe(1)
        expect(r.out).toBe("The advisor of adv-consult-absent can't run on this machine: none of its CLIs is installed (Settings → Agents → Advisor).\n")
        expect(consults(w.coord)).toEqual([])
      } finally {
        w.done()
      }
    })
  })

  describe('the answer', () => {
    test('from the command to the chat: it returns at once, the advisor reads the space’s folder, and its pick comes as a card and as news', async () => {
      const w = await world('adv-consult-cli')
      try {
        const t0 = Date.now()
        const say = log('claude', w.coord)
        say('user', 'Ask the advisor what it recommends for the outbox store.', t0 - 3000)
        say('agent', 'Which store for the outbox: SQLite or Postgres?', t0 - 2000)
        let finish!: (r: { ok: boolean; out: string }) => void
        src.runAdvisor = (async (h: { kind: string; model?: string }, prompt: string, cwd: string) => {
          runs.push({ kind: h.kind, model: h.model, prompt, cwd })
          return new Promise((resolve) => {
            finish = resolve
          })
        }) as never
        const r = await src.cli(['advise', 'Which store for the outbox?', '--choice', 'SQLite', '--choice', 'Postgres', '--desc', 'SQLite=a file', '--note', 'It has to be shared with billing.'], {
          chat: w.coord,
        })
        // at once, with the run begun and not ended: nothing is said to anybody yet
        expect(r.code).toBe(0)
        expect(r.out).toContain(ASKED)
        expect(runs.map((x) => [x.kind, x.model, x.cwd])).toEqual([['pi', OPENCODE, w.dir]])
        expect(consults(w.coord)).toMatchObject([{ state: 'asking' }])
        expect(cards(w.coord)).toEqual([])
        expect(to(w.coord)).toEqual([])
        // the prompt: whose question, no task brief, the coordinator's own chat, the options, the human's note
        const prompt = runs[0].prompt
        expect(prompt).toContain(`the coordinator of ${src.places.nameOf(w.coord)} asks for your recommendation on the question below`)
        expect(prompt).not.toContain('is waiting for')
        expect(prompt).not.toContain('The brief:')
        expect(prompt).toContain('Human: Ask the advisor what it recommends for the outbox store.')
        expect(prompt).toContain('1. SQLite — a file\n2. Postgres')
        expect(prompt).toContain('with this note for you; where it and your own reading differ, the note wins:\nIt has to be shared with billing.')
        finish(json({ decide: 'advisor', choice: 2, why: 'Billing already runs Postgres.', sure: true }))
        await soon(() => news(w.coord).length === 1)
        // the human's card, and the same words for the coordinator, said to be a recommendation
        expect(cards(w.coord)).toEqual([`The advisor recommends: “Postgres”. Billing already runs Postgres. (${BY})`])
        const told = news(w.coord)[0]
        expect(told).toContain('“Which store for the outbox?”')
        expect(told).toContain(`It recommends “Postgres”. Billing already runs Postgres. (${BY}).`)
        expect(told).toContain('This is a recommendation, not the human’s decision: the human decides, unless they told you to follow the advisor.')
        expect(stripHidden(told)).toBe('')
        expect(consults(w.coord)).toMatchObject([{ state: 'sent', chat: w.coord, advice: { choice: 1, by: BY }, consult: { question: { kind: 'choice' }, note: 'It has to be shared with billing.' } }])
        expect(consults(w.coord)[0].question).toMatch(/^consult:[0-9a-f]{8}$/)
        // it is an advisor run like the others: it counts in the model's row (Settings → Models → Ranking), and alerts nobody
        expect(src.advices.countOf(w.coord)).toBe(1)
        expect(alerts).toEqual([])
      } finally {
        w.done()
      }
    })

    test('a question in words gets its words; several picks get their labels; its own words stand where a choice takes them', async () => {
      const w = await world('adv-consult-shapes')
      try {
        replies = [json({ decide: 'advisor', reply: 'Keep it for one more release and mark it deprecated.', why: 'Clients still call it.', sure: true })]
        await consult(w, { kind: 'words', title: 'Keep the old endpoint, or remove it now?' })
        expect(cards(w.coord).at(-1)).toBe(`The advisor recommends: “Keep it for one more release and mark it deprecated.”. Clients still call it. (${BY})`)
        expect(news(w.coord).at(-1)).toContain('“Keep the old endpoint, or remove it now?”')
        expect(news(w.coord).at(-1)).toContain('It recommends “Keep it for one more release and mark it deprecated.”.')
        replies = [json({ decide: 'advisor', choices: [1, 3], why: 'Both are cheap.', sure: true })]
        await consult(w, { kind: 'choice', title: 'Which checks?', choices: [{ label: 'Lint' }, { label: 'Types' }, { label: 'E2E' }], multi: true })
        expect(cards(w.coord).at(-1)).toBe(`The advisor recommends: “Lint, E2E”. Both are cheap. (${BY})`)
        replies = [json({ decide: 'advisor', other: 'Record Aldo now; keep Marisa open.', why: 'Only one is proven.', sure: true })]
        await consult(w, { kind: 'choice', title: 'What do I record?', choices: [{ label: 'Both' }, { label: 'Neither' }], other: true })
        expect(cards(w.coord).at(-1)).toBe(`The advisor recommends: “Record Aldo now; keep Marisa open.”. Only one is proven. (${BY})`)
        expect(consults(w.coord).map((r) => r.state)).toEqual(['sent', 'sent', 'sent'])
        // no reason given: no blank in the card
        replies = [json({ decide: 'advisor', choice: 1, sure: true })]
        await consult(w, STORE)
        expect(cards(w.coord).at(-1)).toBe(`The advisor recommends: “SQLite”. (${BY})`)
      } finally {
        w.done()
      }
    })

    test('unsure, or the human’s to decide: no recommendation, the card and the news say so, and nothing is decided', async () => {
      const w = await world('adv-consult-human')
      try {
        replies = [json({ decide: 'advisor', choice: 1, why: 'It depends on a number I cannot see.', sure: false })]
        await consult(w, STORE)
        expect(cards(w.coord).at(-1)).toBe(`The advisor leaves this to you: It depends on a number I cannot see. (${BY}).`)
        expect(news(w.coord)[0]).toContain(`It leaves this to the human: It depends on a number I cannot see. (${BY}). It gives no recommendation.`)
        expect(news(w.coord)[0]).toContain('the human decides')
        replies = [json({ decide: 'human', why: 'It deletes a branch.', sure: true })]
        await consult(w, { kind: 'words', title: 'Delete the stale branch?' })
        expect(cards(w.coord).at(-1)).toBe(`The advisor leaves this to you: It deletes a branch. (${BY}).`)
        expect(consults(w.coord).map((r) => [r.state, r.advice?.human])).toEqual([
          ['human', 'It depends on a number I cannot see.'],
          ['human', 'It deletes a branch.'],
        ])
      } finally {
        w.done()
      }
    })

    test('a run that gives no answer: its backup answers; with none left the human and the coordinator hear it could not', async () => {
      const w = await world('adv-consult-failed')
      try {
        // the primary can't answer: its backup does
        replies = [{ ok: false, out: '402 Insufficient account funds' }, json({ decide: 'advisor', choice: 2, why: 'B fits.', sure: true })]
        await consult(w, STORE)
        expect(runs.map((r) => r.kind)).toEqual(['pi', 'codex'])
        expect(cards(w.coord).at(-1)).toContain('The advisor recommends: “Postgres”. B fits. (Codex')
        expect(consults(w.coord)).toMatchObject([{ state: 'sent' }])
        // neither does
        runs.length = 0
        replies = [
          { ok: false, out: '402 Insufficient account funds' },
          { ok: true, out: 'I looked at it.\n{"decide":"advisor","choice":9,"why":"neither","sure":true}' },
        ]
        await consult(w, STORE)
        expect(runs.map((r) => r.kind)).toEqual(['pi', 'codex'])
        expect(cards(w.coord).at(-1)).toContain('The advisor could not answer: I looked at it.')
        expect(news(w.coord).at(-1)).toContain('It could not answer: I looked at it.')
        expect(news(w.coord).at(-1)).toContain('Tell the human')
        expect(consults(w.coord).map((r) => r.state)).toEqual(['sent', 'failed'])
        // nothing it said at all
        replies = []
        await consult(w, STORE)
        expect(cards(w.coord).at(-1)).toBe('The advisor could not answer: nothing to say')
      } finally {
        w.done()
      }
    })

    test('a run that throws gives its slot back, and the next harness of the chain answers', async () => {
      const w = await world('adv-consult-throw')
      try {
        capped(`${KEYO}=1`)
        src.runAdvisor = (async (h: { kind: string; model?: string }, prompt: string, cwd: string) => {
          runs.push({ kind: h.kind, model: h.model, prompt, cwd })
          if (h.kind === 'pi') throw new Error('spawn exploded')
          return json({ decide: 'advisor', choice: 1, why: 'A.', sure: true })
        }) as never
        await consult(w, STORE)
        expect(runs.map((r) => r.kind)).toEqual(['pi', 'codex'])
        expect(src.engine.runs().filter((r) => r.role === 'advisor')).toEqual([])
        expect(consults(w.coord)[0].state).toBe('sent')
      } finally {
        capped('off')
        w.done()
      }
    })
  })

  describe('it answers nothing, and closes nothing', () => {
    test('a card still open in the coordinator’s chat, and one in a task’s, stay as they were: the consult never sends an answer', async () => {
      const w = await world('adv-consult-open')
      try {
        card(w.coord, 'ask:open1', 'Queue the audit now or tonight?', ['Now', 'Tonight'])
        card(w.key, 'ask:open2', 'Which cache?', ['Memory', 'Disk'])
        replies = [json({ decide: 'advisor', choice: 1, why: 'Now.', sure: true })]
        await consult(w, { kind: 'choice', title: 'Queue the audit now or tonight?', choices: [{ label: 'Now' }, { label: 'Tonight' }] })
        for (const [key, id] of [
          [w.coord, 'ask:open1'],
          [w.key, 'ask:open2'],
        ]) {
          expect(src.chats.log(key).answers[id]).toBeUndefined()
          expect(src.advices.get(key, id)).toBeUndefined()
          expect(src.chats.openCardsQuick(key).map((m) => m.question.id)).toEqual([id])
        }
        // the only thing sent to anybody is the news to the coordinator
        expect(sent.map((s) => s.key)).toEqual([w.coord])
        expect(news(w.coord)).toHaveLength(1)
        expect(sent.filter((s) => s.text.includes('from="The advisor"'))).toEqual([])
      } finally {
        w.done()
      }
    })

    for (const kind of ASKERS) {
      test(`${kind}: its log tells the news, which starts a turn of its own and closes nothing, from the human’s words, which close a card`, async () => {
        const w = await world(`adv-consult-log-${kind}`)
        try {
          coordinator(w, kind)
          const t0 = Date.now()
          const say = log(kind, w.coord)
          say('user', 'Pick a store for the outbox.', t0 - 2000)
          card(w.coord, 'ask:cd1', 'Which store for the outbox?', ['SQLite', 'Postgres'], 'Form', t0)
          say('agent', 'Which store should it be? See the card.', t0 + 500)
          replies = [json({ decide: 'advisor', choice: 2, why: 'Billing already runs Postgres.', sure: true })]
          await consult(w, STORE)
          expect(news(w.coord)).toHaveLength(1)
          // what this CLI logs for it: a user line in Shepherdr's tag, which begins a turn and is no word of the human's
          const read = say('sent', news(w.coord)[0], t0 + 1000)
          expect(read.filter((e) => e.kind === 'turn-start')).toHaveLength(1)
          expect(read.filter((e) => e.kind === 'user').map((e) => (e.kind === 'user' ? stripHidden(e.text) : 'not a user line'))).toEqual([''])
          say('agent', 'The advisor recommends Postgres: billing already runs it. Shall I go with it?', t0 + 2000)
          // the card it was asked beside waits on, as before: the consult is no answer and no move-on
          expect(src.chats.closedSince(w.coord, t0)).toBe(false)
          expect(src.chats.openCardsQuick(w.coord).map((m) => m.question.id)).toEqual(['ask:cd1'])
          expect(src.chats.log(w.coord).answers['ask:cd1']).toBeUndefined()
          expect(src.advices.get(w.coord, 'ask:cd1')).toBeUndefined()
          expect(
            src
              .chat(w.coord)
              ?.messages.filter((m) => m.who === 'you')
              .map((m) => m.text),
          ).toEqual(['Pick a store for the outbox.'])
          expect(cards(w.coord)).toEqual([`The advisor recommends: “Postgres”. Billing already runs Postgres. (${BY})`])
          // the human's own words do close it
          say('user', 'Postgres, then.', t0 + 5000)
          expect(src.chats.closedSince(w.coord, t0)).toBe(true)
          expect(src.chats.openCardsQuick(w.coord)).toEqual([])
        } finally {
          w.done()
        }
      })

      test(`${kind}: the human's words closed the card it was about, and the coordinator can still consult the advisor on it`, async () => {
        const w = await world(`adv-consult-closed-${kind}`)
        try {
          coordinator(w, kind)
          const t0 = Date.now()
          const say = log(kind, w.coord)
          say('user', 'Pick a store for the outbox.', t0 - 2000)
          card(w.coord, 'ask:cd2', 'Which store for the outbox?', ['SQLite', 'Postgres'], 'Form', t0)
          say('agent', 'Which store should it be? See the card.', t0 + 500)
          // "Ask the advisor what it recommends": those words close the card, and with it the Ask the advisor button
          say('user', 'Ask the advisor what it recommends.', t0 + 1000)
          expect(src.chats.openCardsQuick(w.coord)).toEqual([])
          expect(await src.act({ type: 'advise', chat: w.coord, question: 'ask:cd2' })).toMatchObject({ ok: false })
          // the command needs no card
          replies = [json({ decide: 'advisor', choice: 1, why: 'A file is enough.', sure: true })]
          const r = await src.cli(['advise', 'Which store for the outbox?', '--choice', 'SQLite', '--choice', 'Postgres'], { chat: w.coord })
          expect(r.code).toBe(0)
          await soon(() => news(w.coord).length === 1)
          expect(runs[0].prompt).toContain('Human: Ask the advisor what it recommends.')
          expect(cards(w.coord).at(-1)).toBe(`The advisor recommends: “SQLite”. A file is enough. (${BY})`)
        } finally {
          w.done()
        }
      })
    }

    for (const kind of ASKERS) {
      test(`${kind} as the advisor: the consult runs on it, and it is a CLI that runs read only`, async () => {
        const w = await world(`adv-consult-as-${kind}`)
        try {
          for (const [k, v] of [
            ['advisor.model', null],
            ['advisor.fallback', 'off'],
            ['advisor.agent', kind],
          ] as [string, string | null][])
            expect(src.settings.set(k, v, { space: w.p.name }).ok).toBe(true)
          replies = [json({ decide: 'advisor', choice: 2, why: 'B.', sure: true })]
          await consult(w, STORE)
          expect(runs.map((r) => r.kind)).toEqual([kind])
          expect(adviceArgs({ kind }, runs[0].prompt)?.cmd[0]).toBe(kind)
          expect(cards(w.coord).at(-1)).toContain('The advisor recommends: “Postgres”. B.')
          expect(news(w.coord)).toHaveLength(1)
        } finally {
          w.done()
        }
      })
    }
  })

  describe('one at a time, on the caps', () => {
    test('every harness full: it waits and its card names each one; a slot frees and it is asked then, once', async () => {
      const w = await world('adv-consult-wait')
      try {
        capped(`${KEYO}=1, ${CODEX}=1`)
        src.engine.lease('busy-a', 'advisor', KEYO, w.p.name)
        src.engine.lease('busy-b', 'advisor', CODEX, w.p.name)
        const r = await consult(w, STORE)
        expect(r.text).toContain(ASKED)
        expect(runs).toEqual([])
        expect(consults(w.coord)).toMatchObject([{ state: 'waiting', consult: { question: { title: STORE.title } } }])
        expect(cards(w.coord).at(-1)).toBe(`The advisor waits: pi · ${OPENCODE} (1 of 1 at once), Codex (default) (1 of 1 at once)`)
        expect(news(w.coord)).toEqual([])
        // Settings → Models → Queue lists it with the questions that wait for a harness
        const view = (await src.act({ type: 'queue-view' })) as { waiting: { advisor: { chat: string; words: string }[] } }
        expect(view.waiting.advisor).toEqual([{ chat: w.coord, words: `the coordinator of ${src.places.nameOf(w.coord)} asks: ${STORE.title}` }])
        // nothing frees, nothing runs
        await src.retryAdvice()
        expect(runs).toEqual([])
        // the primary's slot frees: it is asked now, as it would have been, and told so on its card
        src.engine.unlease('busy-a')
        replies = [json({ decide: 'advisor', choice: 1, why: 'Simple.', sure: true })]
        await src.retryAdvice()
        expect(runs.map((x) => x.kind)).toEqual(['pi'])
        expect(cards(w.coord)).toEqual([`The advisor is asking ${BY} now.`, `The advisor recommends: “SQLite”. Simple. (${BY})`])
        expect(news(w.coord)).toHaveLength(1)
        expect(consults(w.coord)).toMatchObject([{ state: 'sent' }])
        expect(src.advices.waiting()).toEqual([])
        await src.retryAdvice()
        expect(runs).toHaveLength(1)
        src.engine.unlease('busy-b')
      } finally {
        capped('off')
        w.done()
      }
    })

    test('every model blocked by the limits (0 allowed): it is not asked, and its card says the limits block it', async () => {
      const w = await world('adv-consult-blocked')
      try {
        capped(`opencode-go=0, ${CODEX}=0`)
        await consult(w, STORE)
        expect(runs).toEqual([])
        expect(consults(w.coord)).toMatchObject([{ state: 'waiting' }])
        expect(cards(w.coord).at(-1)).toBe('The advisor is blocked by the limits: every model it may use is blocked (0 allowed): change its agent or a limit in Settings → Models → Limits & usage.')
        expect(news(w.coord)).toEqual([])
      } finally {
        capped('off')
        w.done()
      }
    })

    test('a harness that gave no answer is not run again while it waits: the one left with room answers it', async () => {
      const w = await world('adv-consult-tried')
      try {
        capped(`${CODEX}=1`)
        src.engine.lease('busy-c', 'advisor', CODEX, w.p.name)
        // the primary runs and gives nothing; its backup is full
        replies = [{ ok: false, out: 'Not logged in' }]
        await consult(w, STORE)
        expect(runs.map((r) => r.kind)).toEqual(['pi'])
        expect(consults(w.coord)).toMatchObject([{ state: 'waiting', tried: [0] }])
        src.engine.unlease('busy-c')
        replies = [json({ decide: 'advisor', choice: 2, why: 'B.', sure: true })]
        await src.retryAdvice()
        expect(runs.map((r) => r.kind)).toEqual(['pi', 'codex'])
        expect(consults(w.coord)).toMatchObject([{ state: 'sent' }])
      } finally {
        capped('off')
        w.done()
      }
    })

    test('while it waits, the advisor turned off, or every harness left tried, or its space gone: it is over, and the coordinator is told where it can be', async () => {
      const w = await world('adv-consult-over')
      try {
        capped(`${KEYO}=1, ${CODEX}=1`)
        src.engine.lease('busy-d', 'advisor', KEYO, w.p.name)
        src.engine.lease('busy-e', 'advisor', CODEX, w.p.name)
        // the advisor is turned off meanwhile
        await consult(w, STORE)
        expect(consults(w.coord)[0].state).toBe('waiting')
        src.settings.set('advisor.agent', 'off', { space: w.p.name })
        await src.retryAdvice()
        expect(consults(w.coord).map((r) => r.state)).toEqual(['failed'])
        expect(cards(w.coord).at(-1)).toBe('The advisor could not answer: it is no longer set for this space.')
        expect(news(w.coord)).toHaveLength(1)
        expect(news(w.coord)[0]).toContain('It could not answer: it is no longer set for this space.')
        // every harness left was tried: nothing is left to ask
        src.settings.set('advisor.agent', 'pi', { space: w.p.name })
        src.engine.unlease('busy-d')
        replies = [{ ok: false, out: 'Not logged in' }]
        await consult(w, STORE)
        expect(consults(w.coord).at(-1)).toMatchObject({ state: 'waiting', tried: [0] })
        src.settings.set('advisor.fallback', 'off', { space: w.p.name })
        await src.retryAdvice()
        expect(consults(w.coord).map((r) => r.state)).toEqual(['failed', 'failed'])
        expect(cards(w.coord).at(-1)).toBe('The advisor could not answer: no model of its chain is left to ask.')
        expect(news(w.coord)).toHaveLength(2)
        // its space is removed meanwhile: there is nobody to tell
        src.settings.set('advisor.fallback', 'Codex', { space: w.p.name })
        await consult(w, STORE)
        expect(consults(w.coord).at(-1)).toMatchObject({ state: 'waiting' })
        const before = sent.length
        src.places.remove(w.p.name)
        await src.retryAdvice()
        expect(consults(w.coord).map((r) => r.state)).toEqual(['failed', 'failed', 'failed'])
        expect(sent).toHaveLength(before)
        src.engine.unlease('busy-e')
      } finally {
        capped('off')
        w.done()
      }
    })

    test('while another question is advised it waits its turn, and goes on when that run ends', async () => {
      const w = await world('adv-consult-queue')
      try {
        card(w.key, 'ask:q1', 'Which cache?', ['Memory', 'Disk'])
        let finish!: (r: { ok: boolean; out: string }) => void
        src.runAdvisor = (async (h: { kind: string; model?: string }, prompt: string, cwd: string) => {
          runs.push({ kind: h.kind, model: h.model, prompt, cwd })
          return runs.length === 1
            ? new Promise((resolve) => {
                finish = resolve
              })
            : (replies.shift() ?? { ok: false, out: 'nothing to say' })
        }) as never
        const first = src.advise(w.key, 'ask:q1')
        const r = src.consult(w.coord, STORE)
        // queued, not refused: its own words say so, it has no run yet and its card says whose turn it is
        expect(r.text).toBe(`${ASKED} It is answering another question first; yours is next.`)
        expect(r.done).toBeUndefined()
        expect(runs).toHaveLength(1)
        expect(consults(w.coord)).toMatchObject([{ state: 'waiting' }])
        expect(cards(w.coord)).toEqual(['The advisor is answering another question first; yours is next.'])
        replies = [json({ decide: 'advisor', choice: 2, why: 'B.', sure: true })]
        finish(json({ decide: 'advisor', choice: 1, why: 'Memory is enough.', sure: true }))
        expect(await first).toEqual({ ok: true })
        await soon(() => news(w.coord).length === 1)
        // the first question was answered first, the consult after it, each on its own run
        expect(runs.map((x) => (x.prompt.includes('Which cache?') ? 'the card' : 'the consult'))).toEqual(['the card', 'the consult'])
        expect(to(w.key).filter((t) => t.includes('from="The advisor"'))).toHaveLength(1)
        expect(consults(w.coord)).toMatchObject([{ state: 'sent' }])
        expect(cards(w.coord).at(-1)).toContain('The advisor recommends: “Postgres”. B.')
      } finally {
        w.done()
      }
    })

    test('several wait in the order they were asked; three at a time are open, and a fourth is refused until one ends', async () => {
      const w = await world('adv-consult-cap')
      try {
        let finish!: (r: { ok: boolean; out: string }) => void
        const order: string[] = []
        src.runAdvisor = (async (h: { kind: string; model?: string }, prompt: string, cwd: string) => {
          runs.push({ kind: h.kind, model: h.model, prompt, cwd })
          order.push(/Q-[ABCDE]/.exec(prompt)?.[0] ?? '')
          return runs.length === 1
            ? new Promise((resolve) => {
                finish = resolve
              })
            : json({ decide: 'advisor', choice: 1, why: 'First.', sure: true })
        }) as never
        const ask = (q: string) => ({ kind: 'choice' as const, title: q, choices: [{ label: 'One' }, { label: 'Two' }] })
        expect(src.consult(w.coord, ask('Q-A')).done).toBeDefined()
        // asked together while the first runs: queued behind it, in order
        expect(src.consult(w.coord, ask('Q-B')).done).toBeUndefined()
        expect(src.consult(w.coord, ask('Q-C')).done).toBeUndefined()
        expect(() => src.consult(w.coord, ask('Q-D'))).toThrow('3 of your questions to the advisor are still open: wait for their answers (they come as news) before you ask more.')
        expect(consults(w.coord).map((r) => r.state)).toEqual(['asking', 'waiting', 'waiting'])
        finish(json({ decide: 'advisor', choice: 1, why: 'First.', sure: true }))
        await soon(() => news(w.coord).length === 3)
        expect(order).toEqual(['Q-A', 'Q-B', 'Q-C'])
        expect(consults(w.coord).map((r) => r.state)).toEqual(['sent', 'sent', 'sent'])
        // each answered: room for another
        expect(src.consult(w.coord, ask('Q-E')).done).toBeDefined()
        await soon(() => news(w.coord).length === 4)
      } finally {
        w.done()
      }
    })
  })

  test('its prompt says the coordinator asks for a recommendation that the human decides, where an ordinary question says it waits for an answer', () => {
    const o = { question: STORE, asker: 'the coordinator of shop', chat: '', folder: '/w', human: 'Rafael' }
    const p = advisorPrompt({ ...o, consult: true })
    expect(p).toContain('the coordinator of shop asks for your recommendation on the question below: it will tell Rafael, who decides.')
    expect(p).not.toContain('is waiting for')
    expect(advisorPrompt(o)).toContain("the coordinator of shop is waiting for Rafael's answer to the question below.")
  })
})
