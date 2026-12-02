// The evaluation ledger: the evidence that Settings → Models → Ranking weighs, kept in model-eval.json in Shepherdr's home.
// It has two halves. The live one is filled by the usage feed (usage-feed.ts) from the logs of Shepherdr's own agents while
// a chat runs: for each model a chat ran, its tokens, calls, cost, errors and the time its turns were at work, plus how
// often the human wrote to it — that is what tells a task's active time from its wall time. The finished one is what the
// engine writes once a task is merged or closed (recordTask): its rounds, gates, stalls, takeovers, ratings. The backfill
// (backfill) turns the tasks that finished before this file existed into records from what the engine and the gate ledger
// keep, so the first ranking is not an empty one.
//
// Nothing here reads a log, a task or a gate: a count is what the logs said when they were read, a record is what the
// engine said when the task ended. A turn that never ended, or one left open by a crash, is clamped to MAX_TURN_MS so an
// abandoned accumulator can never claim days of work. The seen ids that dedupe a chat's events (a resumed session copies
// the events before it) are bounded, and a chat's accumulator goes when its task is recorded or its record is gone
// (dropChats), so this file stays small next to usage.json. The only writer is save(), debounced as the usage ledger's.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { RankingWeights, TaskRating } from '../../shared/types.ts'
import { home, readJson, writeJson } from '../store.ts'
import type { LogEvent } from './readers/types.ts'
import { modelKey, SAVE_AFTER_MAX, SAVE_AFTER_MIN } from './usage-ledger.ts'

/** model-eval.json's format: 1 */
export const EVAL_VERSION = 1
/** the longest a single turn counts as at work, in ms: an unclosed or abandoned turn never claims more */
export const MAX_TURN_MS = 2 * 60 * 60_000
/** what the human's own preset weighs before they change it: what a balanced view of a model's work counts */
export const DEFAULT_CUSTOM_WEIGHTS: RankingWeights = { delivery: 25, quality: 30, gate: 20, stability: 15, efficiency: 10 }

/** how many event ids one chat's dedupe set keeps before half of the oldest go: bounded, so the file stays small */
const MAX_SEEN = 2000
/** what one rating keeps of its tags and its note */
const TAGS_MAX = 8
const NOTE_MAX = 280

/** one model's numbers inside one chat, as its logs told them */
export interface EvalModelSlice {
  /** the model key (usage-ledger.ts modelKey) */
  key: string
  effort?: string
  tokens: number
  calls: number
  /** pi's own cost estimate, summed over the calls that had one (never 0 for a CLI that gives none) */
  cost?: number
  /** the time its turns were at work, in ms, each turn clamped to MAX_TURN_MS */
  activeMs: number
  errors: number
  /** the first and last log moment of it (ms) */
  firstAt: number
  lastAt: number
}

/** one review round a task ran on a reviewer: `lost` for one given back because its reviewer reviewed nothing */
export interface EvalReviewerRun {
  key: string
  effort?: string
  round: number
  at: number
  lost?: boolean
}

/** one finished task's record: what the model that ran it was judged on */
export interface EvalTaskRecord {
  id: string
  title: string
  /** the space's key */
  space: string
  created: number
  /** when the agent's record says it started, and when it first reported done */
  started?: number
  reportedAt?: number
  doneAt: number
  outcome: 'merged' | 'closed'
  /** the model key the task's agent started on, and its effort */
  primaryKey: string
  primaryEffort?: string
  /** the chat's models as its logs told them (live), when the logs were read for it */
  models: EvalModelSlice[]
  /** a takeover or a backup start ran it on another model */
  switched: boolean
  tookOverFrom?: string
  tookOverWhy?: string
  onBackup?: boolean
  /** the review rounds it used, those taken out of the cap (a rebase's short review, one given back), and one its
   *  coordinator added */
  reviews: number
  rebaseReviews: number
  lostReviews: number
  reviewsAdded: number
  /** it was closed or merged on a final commit no review round saw */
  unreviewed: boolean
  stalled: boolean
  trouble: boolean
  gatePassed: number
  gateRefused: number
  preflightPassed: number
  preflightRefused: number
  advisorCalls: number
  /** how often the human wrote to its agent */
  humanTurns: number
  /** the time its turns were at work, when the logs could say it, and the wall time it took when they started it */
  activeMs?: number
  wallMs?: number
  tokens?: number
  calls?: number
  cost?: number
  reviewerRuns: EvalReviewerRun[]
  rating?: TaskRating
}

/** one chat's live accumulator, as the usage feed fills it */
export interface ChatEvalState {
  /** the model the chat is on now: what a turn's time and an error are attributed to */
  currentModel?: string
  /** the effort its CLI last said it runs on, stamped on the slices it makes */
  currentEffort?: string
  /** when the turn going on began */
  turnStart?: number
  /** how many messages the human and other agents typed to it (`humanTurns` is one less: the brief is Shepherdr's) */
  userCount: number
  /** the event ids counted already, so a resumed session's copy of them counts once; bounded to MAX_SEEN */
  seen: Record<string, true>
  byModel: Record<string, EvalModelSlice>
}

/** a chat's live numbers, summed over its models */
export interface ChatEvalActivity {
  models: EvalModelSlice[]
  activeMs: number
  /** the messages the human wrote: all but the brief */
  humanTurns: number
  tokens: number
  calls: number
  cost?: number
}

/** a harness as the backfill reads it */
export interface BackfillHarness {
  kind: string
  model?: string
  effort?: string
}

/** an agent record as the backfill reads it: the model it ran and when it started */
export interface BackfillAgent extends BackfillHarness {
  started?: number
}

/** one recorded review round as the backfill reads it (engine.ts Reviewed) */
export interface BackfillReview {
  round: number
  at: number
  reviewer: BackfillHarness
}

/** a finished task as the backfill reads it: the engine's record cut down to what a model's numbers need */
export interface BackfillTask {
  id: string
  title: string
  space: string
  created: number
  /** the CLI, model and effort its agent started on (`t.agent`): kept after the agent's record is pruned, and the one a
   *  takeover or a restart moved away from. `agents.json` holds the model it ended on */
  agent?: BackfillHarness
  /** when it was merged or closed; one kept from before that falls back to reportedAt, or to its creation */
  doneAt?: number
  /** when its agent first reported done: the wall time a task from before this ledger is judged on */
  reportedAt?: number
  merged?: boolean
  closed?: boolean
  /** review rounds counted, and those taken out of the cap (a rebase's short review, one given back) */
  reviews?: number
  rebaseReviews?: number
  lostReviews?: number
  reviewsAdded?: number
  /** each round recorded, with its reviewer and when */
  reviewed?: BackfillReview[]
  /** the CLI, model and effort its brief named as its reviewer: the one a given-back round was run on */
  reviewer?: BackfillHarness
  unreviewed?: boolean
  stalled?: boolean
  trouble?: string
  /** a backup's takeover, from which CLI and why */
  tookOver?: { from: string; why: string }
  onBackup?: boolean
}

/** one line of the gate ledger the backfill joins (engine/gate-log.ts writes them) */
export interface BackfillGate {
  /** the task whose worktree ran it, or the head of the train it gated */
  task: string
  /** a train's merges, its head included */
  members?: string[]
  kind: 'gate' | 'preflight'
  /** how it ended: passed, refused, moved, stopped or not-started */
  end: string
}

/** what the backfill is given: the tasks that finished before this ledger existed, and where their numbers are */
export interface BackfillInput {
  tasks: BackfillTask[]
  /** the agents still recorded, by chat (`ID/Agent`) */
  agents: Record<string, BackfillAgent>
  /** the gate ledger's lines (readGateLedger) */
  gates: BackfillGate[]
  /** what a chat used, from the usage ledger */
  chatUsage: (chat: string) => { tokens: number; calls: number; cost?: number }
  /** how often the advisor was asked about a chat's questions */
  adviceChats: Record<string, number>
}

interface Stored {
  version?: number
  chats: Record<string, ChatEvalState>
  tasks: Record<string, EvalTaskRecord>
  /** the ratings of tasks not finished yet: they are kept for the record that comes later */
  ratings: Record<string, TaskRating>
  /** the human's own preset */
  weights?: RankingWeights
}

const fresh = (): Stored => ({ version: EVAL_VERSION, chats: {}, tasks: {}, ratings: {} })

/** a rating as it is kept: tags trimmed, lower case, unique and at most TAGS_MAX; the note trimmed and short; its time */
function cleanRating(rating: TaskRating): TaskRating {
  const tags = [...new Set((rating.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, TAGS_MAX)
  const note = (rating.note ?? '').trim().slice(0, NOTE_MAX)
  return {
    vote: rating.vote,
    ...(tags.length ? { tags } : {}),
    ...(note ? { note } : {}),
    at: Number.isFinite(rating.at) ? rating.at : Date.now(),
  }
}

/** one gate ledger line as a BackfillGate, or none for a line that is not one */
function asGate(entry: unknown): BackfillGate | undefined {
  if (!entry || typeof entry !== 'object') return undefined
  const e = entry as { task?: unknown; members?: unknown; kind?: unknown; end?: unknown }
  if (typeof e.task !== 'string' || !e.task) return undefined
  if (e.kind !== 'gate' && e.kind !== 'preflight') return undefined
  if (typeof e.end !== 'string') return undefined
  const members = Array.isArray(e.members) ? e.members.filter((m): m is string => typeof m === 'string') : undefined
  return { task: e.task, kind: e.kind, end: e.end, ...(members?.length ? { members } : {}) }
}

/** a task's gate runs, split into the four counts a row shows: the engine reads it too, so its record and the backfill
 *  count a gate the same way */
export function gateCounts(id: string, gates: BackfillGate[]): { gatePassed: number; gateRefused: number; preflightPassed: number; preflightRefused: number } {
  const out = { gatePassed: 0, gateRefused: 0, preflightPassed: 0, preflightRefused: 0 }
  for (const g of gates) {
    if (g.task !== id && !g.members?.includes(id)) continue
    if (g.kind === 'preflight') {
      if (g.end === 'passed') out.preflightPassed++
      else if (g.end === 'refused') out.preflightRefused++
    } else if (g.end === 'passed') out.gatePassed++
    else if (g.end === 'refused') out.gateRefused++
  }
  return out
}

export class EvalLedger {
  private data: Stored
  private timer?: ReturnType<typeof setTimeout>
  private dirty = false
  /** the current write delay, grown while events keep arriving and reset after a quiet spell, as usage-ledger.ts's */
  private delay = SAVE_AFTER_MIN
  /** when save() was last called: a gap of at least `delay` says the trickle stopped */
  private lastSave = 0

  /** dir: where model-eval.json is kept (Shepherdr's home by default); memory: nothing is written (the demo's world) */
  constructor(
    private dir: string = home(),
    private memory = false,
  ) {
    this.data = memory ? fresh() : readJson<Stored>('model-eval.json', fresh(), dir)
    this.data.chats ??= {}
    this.data.tasks ??= {}
    this.data.ratings ??= {}
  }

  /**
   * One event of a chat's log (usage-feed.ts): its model, a call it made, a turn's start and end, a message the human
   * typed, or an error. An event counted once is never counted again, whatever file it is read from.
   */
  observe(chat: string, cli: string, e: LogEvent): void {
    let st = this.data.chats[chat]
    if (!st) {
      st = { userCount: 0, seen: {}, byModel: {} }
      this.data.chats[chat] = st
    }
    if (Object.hasOwn(st.seen, e.id)) return
    st.seen[e.id] = true
    if (Object.keys(st.seen).length >= MAX_SEEN) this.trimSeen(st.seen)
    switch (e.kind) {
      case 'runtime':
        if (e.runtime.model) st.currentModel = modelKey(cli, e.runtime.model)
        if (e.runtime.effort) st.currentEffort = e.runtime.effort
        break
      case 'usage': {
        const key = modelKey(cli, e.model)
        st.currentModel = key
        const m = this.slice(st, key, e.at)
        m.tokens += e.tokens
        m.calls += 1
        if (e.cost !== undefined) m.cost = (m.cost ?? 0) + e.cost
        if (e.at < m.firstAt) m.firstAt = e.at
        if (e.at > m.lastAt) m.lastAt = e.at
        break
      }
      case 'turn-start':
        st.turnStart = e.at
        break
      case 'turn-end': {
        const from = st.turnStart
        if (from !== undefined && e.at >= from) {
          const m = this.slice(st, st.currentModel ?? modelKey(cli), from)
          m.activeMs += Math.min(e.at - from, MAX_TURN_MS)
          if (e.at > m.lastAt) m.lastAt = e.at
          delete st.turnStart
        }
        break
      }
      case 'user':
        st.userCount += 1
        break
      case 'error': {
        const m = this.slice(st, st.currentModel ?? modelKey(cli), e.at)
        m.errors += 1
        break
      }
      default:
        break
    }
    this.save()
  }

  /** a chat's live numbers, or none for a chat nothing was read of yet */
  chatActivity(chat: string): ChatEvalActivity | undefined {
    const st = this.data.chats[chat]
    if (!st) return undefined
    const models = Object.values(st.byModel)
    let activeMs = 0
    let tokens = 0
    let calls = 0
    let cost: number | undefined
    for (const m of models) {
      activeMs += m.activeMs
      tokens += m.tokens
      calls += m.calls
      if (m.cost !== undefined) cost = (cost ?? 0) + m.cost
    }
    return { models, activeMs, humanTurns: Math.max(0, st.userCount - 1), tokens, calls, ...(cost !== undefined ? { cost } : {}) }
  }

  /** keeps the accumulators of the chats given, and forgets the rest: their agents are gone (usage-feed.ts). Finished
   *  task records stay */
  dropChats(keep: Set<string>): void {
    const gone = Object.keys(this.data.chats).filter((c) => !keep.has(c))
    if (!gone.length) return
    for (const c of gone) delete this.data.chats[c]
    this.save()
  }

  /** stores a finished task's record, keeping the rating it already had when this one says nothing of it, and dropping
   *  its now-useless live accumulator */
  recordTask(rec: EvalTaskRecord): void {
    const rating = rec.rating ?? this.ratingOf(rec.id)
    const next: EvalTaskRecord = { ...rec }
    if (rating) next.rating = rating
    else delete next.rating
    this.data.tasks[rec.id] = next
    delete this.data.ratings[rec.id]
    delete this.data.chats[`${rec.id}/Agent`]
    this.save()
  }

  /** sets (null clears) the human's rating of a finished task, or of one still on its way: its record takes it when it
   *  is written */
  rateTask(id: string, rating: TaskRating | null): TaskRating | undefined {
    const clean = rating ? cleanRating(rating) : undefined
    const task = this.data.tasks[id]
    if (!clean) {
      if (task) delete task.rating
      delete this.data.ratings[id]
    } else if (task) {
      task.rating = clean
      delete this.data.ratings[id]
    } else {
      this.data.ratings[id] = clean
    }
    this.save()
    return clean
  }

  /** a task's rating, whether its record is written yet or not */
  ratingOf(id: string): TaskRating | undefined {
    return this.data.tasks[id]?.rating ?? this.data.ratings[id]
  }

  /** every finished task's record */
  allTasks(): EvalTaskRecord[] {
    return Object.values(this.data.tasks)
  }

  /** one finished task's record, or none */
  taskOf(id: string): EvalTaskRecord | undefined {
    return this.data.tasks[id]
  }

  /** the human's own preset, as it is kept */
  customWeights(): RankingWeights {
    return { ...(this.data.weights ?? DEFAULT_CUSTOM_WEIGHTS) }
  }

  /** keeps the human's own preset: negative or unknown numbers count as 0, and one that weighs nothing at all falls back
   *  to the defaults */
  setCustomWeights(w: RankingWeights): RankingWeights {
    const clamp = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0)
    const next: RankingWeights = { delivery: clamp(w.delivery), quality: clamp(w.quality), gate: clamp(w.gate), stability: clamp(w.stability), efficiency: clamp(w.efficiency) }
    const owes = next.delivery + next.quality + next.gate + next.stability + next.efficiency
    this.data.weights = owes > 0 ? next : { ...DEFAULT_CUSTOM_WEIGHTS }
    this.save()
    return { ...this.data.weights }
  }

  /** turns the tasks that finished before this ledger existed into records, from what the engine, the gate ledger and
   *  the usage ledger keep; a task already recorded is left as it is, so it is safe on every start. Returns how many it
   *  added */
  backfill(input: BackfillInput): number {
    let added = 0
    for (const t of input.tasks) {
      if (this.data.tasks[t.id]) continue
      if (!t.merged && !t.closed) continue
      const chat = `${t.id}/Agent`
      // the model it started on is the task's own when its agent's record was pruned; that record holds the model it
      // ended on, after a takeover or a restart
      const liveAgent = input.agents[chat]
      const startedHarness = t.agent ?? liveAgent
      if (!startedHarness) continue
      const primaryKey = modelKey(startedHarness.kind, startedHarness.model)
      const primaryEffort = startedHarness.effort ?? liveAgent?.effort
      const started = liveAgent?.started
      // a task that ended on another model than the one it started on switched, whether or not the record says why
      const finishedKey = liveAgent ? modelKey(liveAgent.kind, liveAgent.model) : primaryKey
      const live = this.chatActivity(chat)
      const usage = input.chatUsage(chat)
      // a usage.json pruned after KEEP_USAGE counts nothing: no numbers at all, never a zero that would skew a median
      const called = live && live.calls > 0 ? live : usage.calls > 0 ? usage : undefined
      const doneAt = t.doneAt ?? t.reportedAt ?? t.created
      const reviewCount = t.reviews ?? 0
      const lostReviews = t.lostReviews ?? 0
      const reviewerRuns: EvalReviewerRun[] = (t.reviewed ?? []).map((r) => ({
        key: modelKey(r.reviewer.kind, r.reviewer.model),
        ...(r.reviewer.effort ? { effort: r.reviewer.effort } : {}),
        round: r.round,
        at: r.at,
      }))
      // a given-back round's own number is not kept: the last counted round stands for it, on the reviewer the task names
      if (t.reviewer) {
        for (let i = 0; i < lostReviews; i++)
          reviewerRuns.push({
            key: modelKey(t.reviewer.kind, t.reviewer.model),
            ...(t.reviewer.effort ? { effort: t.reviewer.effort } : {}),
            round: reviewCount,
            at: doneAt,
            lost: true,
          })
      }
      const gates = gateCounts(t.id, input.gates)
      const rating = this.ratingOf(t.id)
      const wallMs = t.reportedAt !== undefined && started !== undefined && t.reportedAt >= started ? t.reportedAt - started : undefined
      const rec: EvalTaskRecord = {
        id: t.id,
        title: t.title,
        space: t.space,
        created: t.created,
        ...(started !== undefined ? { started } : {}),
        ...(t.reportedAt !== undefined ? { reportedAt: t.reportedAt } : {}),
        doneAt,
        outcome: t.merged ? 'merged' : 'closed',
        primaryKey,
        ...(primaryEffort ? { primaryEffort } : {}),
        models: live?.models ?? [],
        switched: !!t.tookOver || !!t.onBackup || finishedKey !== primaryKey,
        // the takeover is laid at the model that fell off, never at the backup that rescued the task
        ...(t.tookOver ? { tookOverFrom: primaryKey, tookOverWhy: t.tookOver.why } : {}),
        onBackup: !!t.onBackup,
        reviews: Math.max(0, reviewCount - (t.rebaseReviews ?? 0) - lostReviews),
        rebaseReviews: t.rebaseReviews ?? 0,
        lostReviews,
        reviewsAdded: t.reviewsAdded ?? 0,
        unreviewed: !!t.unreviewed,
        stalled: !!t.stalled,
        trouble: !!t.trouble,
        ...gates,
        advisorCalls: input.adviceChats[chat] ?? 0,
        humanTurns: live?.humanTurns ?? 0,
        ...(live && live.activeMs > 0 ? { activeMs: live.activeMs } : {}),
        ...(wallMs !== undefined ? { wallMs } : {}),
        ...(called ? { tokens: called.tokens, calls: called.calls } : {}),
        ...(called?.cost !== undefined ? { cost: called.cost } : {}),
        reviewerRuns,
        ...(rating ? { rating } : {}),
      }
      this.data.tasks[t.id] = rec
      delete this.data.ratings[t.id]
      added++
    }
    if (added) this.save()
    return added
  }

  /** the gate ledger of a folder (`<home>/gates`): its lines, the rotated one first, as far as they read as one. A
   *  missing file, or a line that is not a gate line, is skipped */
  readGateLedger(gatesDir: string): BackfillGate[] {
    const out: BackfillGate[] = []
    for (const name of ['ledger.jsonl.1', 'ledger.jsonl']) {
      const file = join(gatesDir, name)
      if (!existsSync(file)) continue
      let text: string
      try {
        text = readFileSync(file, 'utf8')
      } catch {
        continue
      }
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        let entry: unknown
        try {
          entry = JSON.parse(line)
        } catch {
          continue
        }
        const gate = asGate(entry)
        if (gate) out.push(gate)
      }
    }
    return out
  }

  /** writes what changed, now (a test, the end of a run) or with the next save; compact JSON, as usage.json */
  flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    if (!this.dirty || this.memory) return
    this.dirty = false
    this.data.version = EVAL_VERSION
    writeJson('model-eval.json', this.data, this.dir, true)
  }

  stop() {
    this.flush()
  }

  /** one model's slice of a chat, made on its first event */
  private slice(st: ChatEvalState, key: string, at: number): EvalModelSlice {
    let m = st.byModel[key]
    if (!m) {
      m = { key, ...(st.currentEffort ? { effort: st.currentEffort } : {}), tokens: 0, calls: 0, activeMs: 0, errors: 0, firstAt: at, lastAt: at }
      st.byModel[key] = m
    }
    return m
  }

  /** keeps a chat's dedupe set bounded: the oldest half goes (a record's keys keep their insertion order) */
  private trimSeen(seen: Record<string, true>): void {
    const ids = Object.keys(seen)
    for (const id of ids.slice(0, Math.max(1, ids.length >> 1))) delete seen[id]
  }

  private save() {
    const now = Date.now()
    // a quiet spell (no event for a whole delay) ends the grown window: a one-off change is durable soon again
    if (now - this.lastSave >= this.delay) this.delay = SAVE_AFTER_MIN
    this.dirty = true
    this.lastSave = now
    if (this.memory || this.timer) return
    this.timer = setTimeout(() => {
      this.timer = undefined
      const at = Date.now()
      // events still arriving through the window: hold the next write longer while the trickle lasts
      const busy = at - this.lastSave < this.delay
      this.flush()
      if (busy) this.delay = Math.min(this.delay * 2, SAVE_AFTER_MAX)
    }, this.delay)
    this.timer.unref?.()
  }
}
