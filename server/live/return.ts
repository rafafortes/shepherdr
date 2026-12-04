// A model's provider can run out for good: out of allowance, signed out, a model that is not there, a provider that
// refuses it. The backup agent takes that role's agent over (engine.ts cantGoOn, source.ts coordinatorCantGoOn), and
// this is the way back: it remembers, per role and space, what ran out and what took over, and asks the primary now and
// then whether it answers. When it does, each agent still on the backup starts again on what Settings name, once it is
// idle (Settings → Agents → When the primary is back: go back), or a card in those chats says so and how to go
// back (tell me). No setting is ever written and no model chosen on its own: what it goes back to is what Settings name.
//
// It is kept across a restart (returns.json, like retries.json) and it is this machine's own: a machine never asks
// another machine's models, and a CLI Shepherdr has no silent one-shot for is never asked at all. A model and its
// provider are the machine's too, not a space's: one answer for a model frees every space and role waiting on it, and is
// asked once (source.ts returnPass).
import { tmpdir } from 'node:os'
import type { RaisedLevel } from '../../shared/priority.ts'
import { readJson, writeJson } from '../store.ts'
import { agyHeadlessDir, agyModelId, headlessOutcome } from './agy.ts'
import { isClaude, spawnAccountEnv } from './cli-accounts.ts'
import { agyIds } from './models.ts'
import { fitHarness, type Harness, harnessWords, sameHarness } from './restart.ts'
import { CLI_NAME } from './settings.ts'

/** two harnesses name the same CLI and model (ignoring effort and extra flags) */
export const sameModel = (a: Harness, b: Harness) => sameHarness({ kind: a.kind, model: a.model }, { kind: b.kind, model: b.model })

/** the roles a backup takes over from: a task's agent, a space's coordinator, the reviewer a brief names (whose backup
 *  is the backup reviewer, reviewer.fallback) */
export type ReturnRole = 'task' | 'coordinator' | 'reviewer'

/** what happens once a primary answers again (backup.watchReturn): its agents go back to it, a card says so, or nothing
 *  is asked at all */
export type ReturnMode = 'go back' | 'tell me' | 'off'

/** the setting as stored: 'on' was its only other value before going back by itself came, and meant tell me */
export const returnMode = (value: string | undefined): ReturnMode => (value === 'off' ? 'off' : value === 'tell me' || value === 'on' ? 'tell me' : 'go back')

/** a role's primary that ran out, and what took its agents over */
export interface Outage {
  role: ReturnRole
  /** the space it happened in, by the name it was added under ('~' for a home space); '' when there is none */
  space: string
  /** the priority whose own chain this primary is (Settings → Models → Priority): the tasks of that priority go back to it.
   *  None: Normal's chain, which every task whose priority sets none reads, and every record from before priorities has */
  level?: RaisedLevel
  /** the harness Settings named as the primary when the backup went in, and the one that took over */
  primary: Harness
  to: Harness
  /** the provider's reason, in words ("out of allowance until 5pm") */
  why: string
  at: number
  /** the last cut-off of this outage, when: an agent at work on the primary is its answer only once none came for a while */
  lastCut?: number
  /** the chats this outage started again already (or tried to): never twice for one outage */
  moved?: string[]
  /** its backup was cut off too, or it has none: every model of that role ran out, so a new task waits (source.ts
   *  startsWait) until the primary answers */
  allOut?: boolean
  /** probes since, when the last one ran, and when the next may: the wait doubles with each failure */
  tries?: number
  probed?: number
  due?: number
  /** the primary answered, when: nothing more is asked or posted for this one */
  back?: number
  /** the primary answered this probe, when: going back, its chats still busy then follow without asking it again while
   *  this is fresh */
  ok?: number
  /** the reset the provider named when this outage opened (retry.ts resetOf, kept with the run-out in usage.json): the
   *  allowance comes back then, so the mark does not outlive it, whatever the wait to ask the primary has grown to. Only
   *  an outage that is itself a run-out has one — being signed out, or a model that is not there, is no allowance */
  resetAt?: number
  /** how many probes it answered: one that keeps answering while a chat can't go back yet (a pause of days) is asked
   *  again less and less often */
  oks?: number
  /** its agents began going back by themselves, when (once per outage) */
  went?: number
  /** each time this role and space went back by itself, kept across takeovers for a day: past MAX_RETURNS it only tells */
  returned?: number[]
}

/** how long after a takeover its primary is first asked, and how far the wait doubles while it keeps failing: a burst —
 *  a free-usage 429, a provider's hiccup — often clears in minutes, so the first question comes in three (a fifth of it
 *  either way), and a provider that is out for good is asked less and less, up to the longest wait, never hammered */
export const FIRST_WAIT = 3 * 60_000
export const LONGEST_WAIT = 4 * 3_600_000
/** how long one probe may take before it is killed: a provider that answers answers at once */
export const PROBE_TIMEOUT = 45_000
/** how long an answer of the primary counts, going back: its chats still busy then follow once idle, unasked */
export const FRESH = 15 * 60_000
/** how many times a role and space go back by themselves in a day: a primary that keeps running out again leaves the
 *  next return to the human (a card says so), never a loop */
export const MAX_RETURNS = 3
const DAY = 24 * 3_600_000
/** how long without a new cut-off before an agent at work on the primary counts as its answer: a turn already under way
 *  when the provider began refusing may still be working for a while, but a clean one after that is the primary answering
 *  — two minutes, so the machine's own work frees the spaces waiting on it long before a probe would */
export const QUIET = 2 * 60_000
/** a fifth either side of the wait, so two roles rarely fall due together (when they do, the probes are taken one by one) */
const JITTER = 0.2

/** the one line a probe asks: the shortest that proves the provider answers */
const ASK = 'Reply with only the two letters: ok'
/** the little a probe's CLI is told to be: no coding assistant's prompt, nothing to explore, one word out */
const JUST_ASK = 'You answer a health check with exactly: ok'
/** Claude Code's tools, denied: a probe reads a line of its own answer and touches nothing */
const NO_TOOLS = 'Bash,Edit,Write,Read,Glob,Grep,NotebookEdit,WebFetch,WebSearch,Task'

const name = (kind: string) => CLI_NAME[kind] ?? kind

/**
 * A CLI's own one-shot for a probe — the shortest call that proves its provider answers: no tools, no MCP servers, no
 * session kept, its own coding-assistant prompt left out (Claude Code and pi), and nothing for a CLI Shepherdr knows no
 * such call for (those are never asked: it cannot prove them quietly). Codex is run in its read-only sandbox on its own
 * config, and takes an effort there in that config, not as a flag, so a probe asks it on its own.
 */
export function oneShot(h: Harness): string[] | undefined {
  const model = h.model && h.model !== 'default' ? h.model : undefined
  const effort = h.effort && h.effort !== 'default' ? h.effort : undefined
  if (isClaude(h.kind))
    return [
      'claude',
      '-p',
      '--no-session-persistence',
      // the person's own MCP servers and settings stay out: an unattended probe starts nothing
      '--strict-mcp-config',
      '--restricted',
      '--system-prompt',
      JUST_ASK,
      '--disallowedTools',
      NO_TOOLS,
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--effort', effort] : []),
    ]
  if (h.kind === 'codex') return ['codex', 'exec', '--sandbox', 'read-only', '--skip-git-repo-check', ...(model ? ['--model', model] : []), ASK]
  // no flag for a system prompt in `opencode run`: the question alone is the probe; its plan agent is read only
  if (h.kind === 'opencode') return ['opencode', 'run', '--standalone', '--agent', 'plan', '--title', 'shepherdr-probe', ...(model ? ['-m', effort ? `${model}#${effort}` : model] : []), ASK]
  // agy's headless run is plan mode and answers in JSON: its status says whether the provider answered. Unlike the
  // reviewer and advisor (which need the permission bypass for their read-only git commands, SHE-202), a probe runs no
  // tool at all — it asks for two letters — so no command can fail a permission check and nothing needs bypassing
  if (h.kind === 'agy') return ['agy', '-p', ASK, ...(model ? ['--model', agyModelId(model, effort, agyIds())] : []), '--output-format', 'json', '--mode', 'plan']
  if (h.kind === 'pi')
    return [
      'pi',
      '-p',
      '--no-tools',
      '--no-session',
      '--no-mcp',
      '--no-skills',
      // extensions stay on: a provider one of them adds (a pi package) is one of the person's primaries
      '--no-context-files',
      '--system-prompt',
      JUST_ASK,
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--thinking', effort] : []),
      ASK,
    ]
  return undefined
}

/** a CLI Shepherdr can ask silently */
export const canProbe = (kind: string) => !!oneShot({ kind })

export interface Probe {
  /** its provider answered */
  ok: boolean
  /** the CLI's own words, for the log only: nothing of it ever reaches a chat */
  said: string
}

/**
 * Ask one harness one trivial thing: whether its provider answers. It is nobody's turn: no chat line, no herdr pane, no
 * session kept, no agent's secret, no tool, and a hard timeout. Its failure is silent (the caller only backs off).
 */
export async function probeHarness(h: Harness, timeoutMs = PROBE_TIMEOUT): Promise<Probe> {
  // the demo world is a fiction of its own: it never asks a real provider anything
  if (process.env.SHEPHERDR_SOURCE === 'demo') return { ok: false, said: 'the demo world never probes' }
  const cmd = oneShot(h)
  if (!cmd) return { ok: false, said: `no silent one-shot for ${h.kind}` }
  if (!Bun.which(cmd[0])) return { ok: false, said: `${cmd[0]} isn't installed on this machine` }
  // a probe is nobody's turn: nothing of a chat, a pane or a secret goes with it
  const env = Object.fromEntries(Object.entries(spawnAccountEnv(process.env, h.kind)).filter((e): e is [string, string] => e[1] !== undefined && !/^(?:SHEPHERDR_|HERDR_)/.test(e[0])))
  const start = () =>
    Bun.spawn(cmd, {
      cwd: h.kind === 'agy' ? agyHeadlessDir() : tmpdir(),
      // Claude Code takes its prompt on stdin (its tool list is a variadic argument), the others as the last word
      stdin: cmd[0] === 'claude' ? Buffer.from(ASK) : 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
      env,
    })
  let p: ReturnType<typeof start>
  try {
    p = start()
  } catch (e) {
    return { ok: false, said: (e as Error).message }
  }
  // the timeout is the whole call's, not only the CLI's own life: a grandchild holding its pipes open must not keep the
  // watch waiting (and so never dead)
  let late: ReturnType<typeof setTimeout> | undefined
  const timer = setTimeout(() => p.kill(9), timeoutMs)
  const gaveUp = new Promise<undefined>((r) => {
    late = setTimeout(() => r(undefined), timeoutMs + 2_000)
  })
  try {
    const read = (async () => {
      const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
      return { out, err, code: await p.exited }
    })()
    const got = await Promise.race([read.catch((e: Error) => ({ failed: e })), gaveUp])
    if (!got) return { ok: false, said: 'timed out' }
    if ('failed' in got) return { ok: false, said: got.failed.message }
    if (h.kind === 'agy') {
      // killed at its limit: no answer to read, and that is the timeout
      if (p.signalCode) return { ok: false, said: 'timed out' }
      const a = headlessOutcome(got.out, got.code)
      return { ok: a.ok, said: a.said.replace(/\s+/g, ' ').trim().slice(0, 200) }
    }
    return { ok: got.code === 0, said: `${got.out}${got.err}`.replace(/\s+/g, ' ').trim().slice(0, 200) }
  } finally {
    clearTimeout(timer)
    clearTimeout(late)
  }
}

/** a role's own key: the harness each role's agents start with is Settings' own pair, read per space; a priority with a chain of
 *  its own has a primary, and so an outage, of its own (the key of Normal's stays what it was, so what is kept still reads) */
export const keyOf = (role: ReturnRole, space: string, level?: RaisedLevel) => (level ? `${role}:${space}#${level}` : `${role}:${space}`)

/**
 * What ran out, per role and space, until its primary answers again. Written by a lasting takeover (never by one that
 * retries could have waited out), read by the watch that probes; and the models held out for a while after an error that
 * passes by itself handed an agent over (hold).
 */
export class Returns {
  private data = readJson<Record<string, Outage>>('returns.json', {})
  /** the models an error that passes by itself was handed over from, by model key, held out until then (hold) */
  private holds = readJson<Record<string, number>>('holds.json', {})
  /** ask a harness's CLI one trivial thing (a test puts its own here) */
  probe: (h: Harness, timeoutMs?: number) => Promise<Probe> = probeHarness

  list(): Outage[] {
    return Object.values(this.data)
  }

  get(role: ReturnRole, space: string, level?: RaisedLevel): Outage | undefined {
    return this.data[keyOf(role, space, level)]
  }

  /** a task's or a coordinator's agent was handed over from this model for an error that passes by itself (a rate limit,
   *  overloaded): it is held out until then, for every new start and every way back on this machine, whichever space or
   *  role asks (a model is the machine's). Only that model, never its provider: an allowance that ran out is an outage
   *  (note), a hold is a few minutes of the model's own. A later hold of it only ever lengthens this one */
  hold(model: string, until: number, now = Date.now()) {
    if (until <= now) return
    this.holds[model] = Math.max(this.holds[model] ?? 0, until)
    for (const [m, u] of Object.entries(this.holds)) if (u <= now) delete this.holds[m]
    writeJson('holds.json', this.holds)
  }

  /** until when a model is held out (hold), none once it has passed */
  heldUntil(model: string, now = Date.now()): number | undefined {
    const until = this.holds[model]
    return until !== undefined && until > now ? until : undefined
  }

  /** a backup took that role's agent over for a reason waiting can't fix: from now on, until it answers, its primary is
   *  asked now and then whether it is back. A new takeover starts a new count. `also.resetAt`: the reset the provider
   *  named for the run-out that cut it off, kept with the outage */
  note(o: Pick<Outage, 'role' | 'space' | 'primary' | 'to' | 'why' | 'at' | 'level'>, also: { key?: string; allOut?: boolean; resetAt?: number } = {}) {
    const was = this.get(o.role, o.space, o.level)
    // the returns of the day before it stay: a primary that runs out again right after going back counts
    const returned = (was?.returned ?? []).filter((at) => o.at - at < DAY)
    const fresh: Outage = {
      ...o,
      primary: fitHarness(o.primary),
      to: fitHarness(o.to),
      lastCut: o.at,
      tries: 0,
      due: o.at + wait(0),
      ...(returned.length ? { returned } : {}),
      ...(also.allOut ? { allOut: true } : {}),
      ...('resetAt' in also ? { resetAt: also.resetAt } : {}),
    }
    // one more cut-off of an outage still open keeps its schedule: a night of cut-offs never puts its question off
    // again and again (one that answered or is over starts a new count). Its reset is the new takeover's own, given or
    // not: the allowance it named is the one that came back, and a takeover of another kind has none. Only an outage
    // that is still about the model Settings name now: a change of primary model is a new count on the one that took
    // over, and the stale one is forgotten (source.ts reconcileReturns)
    if (was && !was.back && !was.ok && sameModel(was.primary, fresh.primary)) {
      this.data[keyOf(o.role, o.space, o.level)] = {
        ...was,
        // only an effort or flags change may arrive here: keep the outage, on what Settings name now
        primary: fresh.primary,
        to: fresh.to,
        why: o.why,
        lastCut: o.at,
        ...('resetAt' in also ? { resetAt: also.resetAt } : {}),
        allOut: also.allOut ?? was.allOut,
      }
      this.again(was, also.key)
    } else this.data[keyOf(o.role, o.space, o.level)] = fresh
    this.save()
  }

  /** one more agent of that role cut off for good while its outage is open. On the primary (onPrimary), it says the primary
   *  refuses again: its answer is not fresh any more, and an agent at work on it counts only after a quiet while (QUIET);
   *  on the backup it says nothing of the primary. allOut: its backup was cut off too, or it has none */
  cut(role: ReturnRole, space: string, at = Date.now(), also: { key?: string; allOut?: boolean; onPrimary?: boolean; resetAt?: number; level?: RaisedLevel } = {}) {
    const o = this.get(role, space, also.level)
    if (!o || o.back) return
    if (also.onPrimary) {
      o.lastCut = at
      o.ok = undefined
      // the refusal's own reset, given or not: it is what this outage ends at now
      if ('resetAt' in also) o.resetAt = also.resetAt
    }
    if (also.allOut) o.allOut = true
    this.again(o, also.key)
    this.save()
  }

  /** a chat this outage started again was cut off once more: it may be started again when the primary answers next */
  private again(o: Outage, key?: string) {
    if (key && o.moved?.includes(key)) o.moved = o.moved.filter((k) => k !== key)
  }

  /** what this outage started again (or tried to): each chat once */
  moved(role: ReturnRole, space: string, keys: string[], level?: RaisedLevel) {
    const o = this.get(role, space, level)
    if (!o || !keys.length) return
    o.moved = [...new Set([...(o.moved ?? []), ...keys])]
    this.save()
  }

  /** its provider answered a probe: going back, what is still busy follows while the answer is fresh, and the primary is
   *  asked again after that — a quarter of an hour, then twice as long each time it answers, up to the longest wait */
  ok(role: ReturnRole, space: string, at = Date.now(), probed = true, level?: RaisedLevel) {
    const o = this.get(role, space, level)
    if (!o) return
    o.ok = at
    // an agent seen at work on it asked nothing: only a probe that answered makes the next one wait longer
    if (probed) o.oks = (o.oks ?? 0) + 1
    o.due = at + Math.min(FRESH * 2 ** Math.max(0, (o.oks ?? 1) - 1), LONGEST_WAIT)
    this.save()
  }

  /** its agents began going back by themselves: one return of the day, however many chats it took */
  wentBack(role: ReturnRole, space: string, at = Date.now(), level?: RaisedLevel) {
    const o = this.get(role, space, level)
    if (!o || o.went) return
    o.went = at
    o.returned = [...(o.returned ?? []).filter((x) => at - x < DAY), at]
    this.save()
  }

  /** it went back by itself MAX_RETURNS times in the last day and ran out again each time: the human decides now */
  tooOften(o: Outage, now = Date.now()) {
    return !o.went && (o.returned ?? []).filter((at) => now - at < DAY).length >= MAX_RETURNS
  }

  /** its provider answered: nothing more is asked or posted for it (a new takeover notes it again) */
  answered(role: ReturnRole, space: string, at = Date.now(), level?: RaisedLevel) {
    const o = this.get(role, space, level)
    if (!o) return
    o.back = at
    o.due = undefined
    o.ok = undefined
    this.save()
  }

  /** what it would come back to, set again while it has not answered yet (no new card by that alone) */
  retarget(role: ReturnRole, space: string, primary: Harness, level?: RaisedLevel) {
    const o = this.get(role, space, level)
    if (!o || o.back) return
    o.primary = fitHarness(primary)
    this.save()
  }

  /** it didn't answer: it is asked again later, the wait doubling until the longest one */
  failed(role: ReturnRole, space: string, at = Date.now(), level?: RaisedLevel) {
    const o = this.get(role, space, level)
    if (!o) return
    o.tries = (o.tries ?? 0) + 1
    o.probed = at
    o.due = at + wait(o.tries)
    this.save()
  }

  /** nothing is on that backup any more: it is over, though a role that went back by itself today keeps its count (as
   *  answered) for the next takeover to read */
  over(role: ReturnRole, space: string, at = Date.now(), level?: RaisedLevel) {
    const o = this.get(role, space, level)
    if (!o) return
    if ((o.returned ?? []).some((x) => at - x < DAY)) return this.answered(role, space, at, level)
    this.forget(role, space, level)
  }

  /** nothing is on that backup any more (or the human set the watch off): there is nothing to come back to */
  forget(role: ReturnRole, space: string, level?: RaisedLevel) {
    const k = keyOf(role, space, level)
    if (!(k in this.data)) return
    delete this.data[k]
    this.save()
  }

  save() {
    writeJson('returns.json', this.data)
  }
}

/** how long until the next probe after `tries` failures: doubling from the first wait, up to the longest, a fifth of it
 *  either way at random */
export function wait(tries: number, random = Math.random()): number {
  const base = Math.min(FIRST_WAIT * 2 ** Math.max(0, tries), LONGEST_WAIT)
  return Math.round(base * (1 - JITTER + random * 2 * JITTER))
}

/**
 * What a chat's card says when its primary answers again: the role in plain words and the way back for it, and nothing
 * else. A task and a coordinator go back with a restart; a reviewer, which Shepherdr never starts, with its Settings
 * key. `space` is the space's name, `task` the task's id.
 */
export function backCard(o: { role: ReturnRole; primary: Harness; to: Harness; task?: string; space?: string; often?: boolean; stuck?: boolean }): string {
  // it went back by itself as often as it may in a day and ran out again each time: this one is the human's
  const back = `The primary model answers again: ${harnessWords(o.primary)}.${o.often ? ` It went back by itself ${MAX_RETURNS} times today and ran out again each time, so this time it waits for you.` : ''}`
  // cut off on the primary itself (no backup, or one that couldn't go in): it waits, on the model that answers again
  if (o.stuck && o.role === 'task')
    return `${back} ${o.task} was cut off and waits for you: restart it to carry on — shepherdr restart ${o.task}, or ⋯ → Restart agent in its chat. Nothing was restarted.`
  if (o.stuck && o.role === 'coordinator')
    return `${back} ${o.space}'s coordinator was cut off and waits for you: restart it to carry on — shepherdr restart ${o.space}, or ⋯ → Restart agent in its chat. Nothing was restarted.`
  if (o.role === 'task')
    return `${back} ${o.task} still runs on its backup (${name(o.to.kind)}): restart it to go back — shepherdr restart ${o.task}, or ⋯ → Restart agent in its chat. Nothing was switched.`
  if (o.role === 'coordinator')
    return `${back} ${o.space}'s coordinator still runs on its backup (${name(o.to.kind)}): restart it to go back — shepherdr restart ${o.space}, or ⋯ → Restart agent in its chat. Nothing was switched.`
  const model = o.primary.model && o.primary.model !== 'default' ? o.primary.model : 'default'
  // the space's own, never Everywhere's: a plain set would change every space's reviewer
  const where = o.space ? ` --space ${o.space}` : ''
  return `${back} Reviews still fall back to ${name(o.to.kind)} (the backup reviewer: reviewer.fallback on reviewer.fallbackModel), and nothing switches by itself: go back with shepherdr set reviewer.model ${model}${where} (Settings → How tasks work → Reviewer → Model).`
}
