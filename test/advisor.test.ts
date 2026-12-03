// The advisor: a question a task or a coordinator opens for the human goes to another model, when the human asks (Ask
// the advisor on its card) or by itself once it waited (Settings → Agents → Advisor → Answers for you after). A real
// LiveSource, a herdr socket that isn't there, what an agent is sent caught at the one place it goes, and the advisor's
// run stubbed at the one place it runs: no CLI is run, and no model is asked anything.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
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
const { providerOfKey: providerOf } = await import('../shared/model-caps.ts')

const src = new LiveSource()
afterAll(() => src.stop())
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
  }
  return { p, id, key, dir, coord: placeId.space(p.name), done }
}

/** a choice card the agent asked (shepherdr ask), or a plan it waits on */
function card(key: string, id: string, title: string, labels: string[], kind: 'Form' | 'Plan' = 'Form') {
  src.chats.post(key, { id, question: { id, title, kind, choices: labels.map((label) => ({ label })), to: key } } as never)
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

describe('a question settled while the advisor reads (SHE-201)', () => {
  const ASKERS = ['claude', 'codex', 'pi', 'opencode', 'agy']
  /** hold a run open, change the question under it, then let it answer: the check must be made now, not at run start */
  async function held(w: Awaited<ReturnType<typeof world>>, qid: string, settle: () => void) {
    let finish: ((r: { ok: boolean; out: string }) => void) | undefined
    src.runAdvisor = (async () =>
      new Promise((resolve) => {
        finish = resolve
      })) as never
    const p = src.advise(w.key, qid)
    settle()
    if (!finish) throw new Error('the advisor never started its run')
    finish(json({ decide: 'advisor', choice: 1, why: 'A fits.', sure: true }))
    expect(await p).toEqual({ ok: true })
  }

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

  test('a turn the asker had since it asked leaves the card to the human, with no run spent', async () => {
    const w = await world('adv-settled-turn')
    try {
      card(w.key, 'ask:set2', 'Which store?', ['SQLite', 'Postgres'])
      const ev = (src.chats as unknown as { events: Map<string, unknown[]> }).events
      ev.set(w.key, [...(ev.get(w.key) ?? []), { kind: 'turn-start', id: 'start-after', at: Date.now() + 1000 }])
      expect(await src.advise(w.key, 'ask:set2')).toEqual({ ok: true })
      expect(runs).toEqual([])
      expect(to(w.key)).toEqual([])
      // a later turn may be only hidden news: the question still waits, so it is left to the human, not closed for good
      expect(src.advices.get(w.key, 'ask:set2')).toMatchObject({ state: 'human', advice: { human: 'its asker has had a turn since it asked' } })
      expect(cards(w.key).at(-1)).toContain('The advisor leaves this to you: its asker has had a turn since it asked')
      // the card itself stands: the human can still answer it, and Needs you still shows it
      expect(src.chats.openCard(w.key)).toBe('ask')
      expect(src.snapshot().needs.some((n) => n.chat === w.key && n.question?.id === 'ask:set2')).toBe(true)
    } finally {
      w.done()
    }
  })

  test('a plain question whose asker had a later turn is left to the human too', async () => {
    const w = await world('adv-settled-words')
    try {
      const ev = (src.chats as unknown as { events: Map<string, unknown[]> }).events
      ev.set(w.key, [...(ev.get(w.key) ?? []), { kind: 'agent', id: 'w9', at: Date.now(), text: 'Which port should it use?' }])
      ev.set(w.key, [...(ev.get(w.key) ?? []), { kind: 'turn-start', id: 'start-after', at: Date.now() + 1000 }])
      expect(await src.advise(w.key, 'words:w9')).toEqual({ ok: true })
      expect(runs).toEqual([])
      expect(to(w.key)).toEqual([])
      expect(src.advices.get(w.key, 'words:w9')).toMatchObject({ state: 'human', advice: { human: 'its asker has had a turn since it asked' } })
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
      // Settings → Models → Limits & usage lists the question under Waiting now, with the task it is for
      const view = (await src.act({ type: 'limits-view' })) as { waiting: { advisor: { chat: string; task?: string; words: string }[] } }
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
